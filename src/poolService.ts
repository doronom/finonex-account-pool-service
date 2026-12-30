import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import type { AccountTypes, Mode } from './config';
import { PoolError } from './errors';
import type { Inventory, LeaseRequest } from './validation';

export const LEASE_DURATION_MS = 5 * 60 * 1000;

export type Clock = () => number;

export interface Account {
  id: string;
  type: string;
  credentials: Record<string, string>;
}

export interface Lease {
  leaseId: string;
  expiresAt: string;
  accounts: Account[];
}

export interface TypeStatus {
  mode: Mode;
  total: number;
  allocated: number;
  free: number;
}

export interface PoolStatus {
  replacementId: string | null;
  activeLeases: number;
  types: Record<string, TypeStatus>;
}

interface LeaseRow {
  id: string;
  inventory_id: string;
  status: 'active' | 'ended';
  end_reason: 'released' | 'expired' | 'replaced' | null;
  expires_at: number;
  request: string;
}

export class PoolService {
  constructor(
    private readonly db: Database,
    private readonly accountTypes: AccountTypes,
    private readonly now: Clock,
  ) {}

  createLease({ accounts: items, idempotencyKey }: LeaseRequest): Lease {
    const request = JSON.stringify(items.map((item) => [item.type, item.quantity]).sort());

    return this.transaction((now) => {
      const existing = idempotencyKey && this.findLeaseByKey(idempotencyKey);
      if (existing) return this.replayLease(existing, request);

      const inventoryId = this.currentInventoryId();
      const accountIds = items.flatMap(({ type, quantity }) =>
        this.selectAccounts(inventoryId, type, quantity),
      );

      const leaseId = randomUUID();
      const expiresAt = now + LEASE_DURATION_MS;
      this.db
        .prepare(
          `INSERT INTO leases (id, inventory_id, status, expires_at, idempotency_key, request)
           VALUES (?, ?, 'active', ?, ?, ?)`,
        )
        .run(leaseId, inventoryId, expiresAt, idempotencyKey, request);

      const addAccount = this.db.prepare(
        'INSERT INTO lease_accounts (lease_id, inventory_id, account_id) VALUES (?, ?, ?)',
      );
      for (const accountId of accountIds) addAccount.run(leaseId, inventoryId, accountId);

      return this.toLease(leaseId, expiresAt);
    });
  }

  renewLease(leaseId: string): { leaseId: string; expiresAt: string } {
    return this.transaction((now) => {
      const lease = this.findLease(leaseId);
      if (lease.status === 'ended') throw leaseEnded(lease);

      const expiresAt = now + LEASE_DURATION_MS;
      this.db.prepare('UPDATE leases SET expires_at = ? WHERE id = ?').run(expiresAt, leaseId);
      return { leaseId, expiresAt: toIso(expiresAt) };
    });
  }

  releaseLease(leaseId: string): void {
    this.transaction(() => {
      const lease = this.findLease(leaseId);
      if (lease.end_reason === 'released') return;
      if (lease.status === 'ended') throw leaseEnded(lease);

      this.db
        .prepare(`UPDATE leases SET status = 'ended', end_reason = 'released' WHERE id = ?`)
        .run(leaseId);
    });
  }

  replaceInventory({ replacementId, accounts }: Inventory): boolean {
    return this.transaction(() => {
      const alreadyLoaded = this.db.prepare('SELECT 1 FROM inventories WHERE id = ?').get(replacementId);
      if (alreadyLoaded) return false;

      this.db.exec(`
        UPDATE leases SET status = 'ended', end_reason = 'replaced' WHERE status = 'active';
        UPDATE inventories SET is_current = 0;
      `);
      this.db.prepare('INSERT INTO inventories (id, is_current) VALUES (?, 1)').run(replacementId);

      const addAccount = this.db.prepare(
        'INSERT INTO accounts (inventory_id, account_id, type, credentials) VALUES (?, ?, ?, ?)',
      );
      for (const { id, type, credentials } of accounts) {
        addAccount.run(replacementId, id, type, JSON.stringify(credentials));
      }
      return true;
    });
  }

  getStatus(): PoolStatus {
    return this.transaction(() => {
      const inventoryId = this.currentInventoryId();
      const types: Record<string, TypeStatus> = {};
      for (const [type, mode] of this.accountTypes) {
        const total = this.countAccounts(inventoryId, type);
        const allocated = this.countAllocated(type);
        types[type] = { mode, total, allocated, free: mode === 'exclusive' ? total - allocated : total };
      }
      const activeLeases = this.db
        .prepare(`SELECT COUNT(*) FROM leases WHERE status = 'active'`)
        .pluck()
        .get() as number;
      return { replacementId: inventoryId, activeLeases, types };
    });
  }

  private transaction<T>(operation: (now: number) => T): T {
    return this.db
      .transaction(() => {
        const now = this.now();
        this.expireOverdueLeases(now);
        return operation(now);
      })
      .immediate();
  }

  private expireOverdueLeases(now: number): void {
    this.db
      .prepare(
        `UPDATE leases SET status = 'ended', end_reason = 'expired'
         WHERE status = 'active' AND expires_at <= ?`,
      )
      .run(now);
  }

  private selectAccounts(inventoryId: string | null, type: string, quantity: number): string[] {
    const total = this.countAccounts(inventoryId, type);
    if (quantity > total) {
      throw new PoolError(
        422,
        'EXCEEDS_INVENTORY',
        `Requested ${quantity} "${type}" accounts, but the inventory holds only ${total}`,
      );
    }

    const maxHolders = this.accountTypes.get(type) === 'exclusive' ? 0 : Number.MAX_SAFE_INTEGER;
    const accountIds = this.db
      .prepare(
        `WITH holders AS (
           SELECT la.account_id, COUNT(*) AS count
           FROM leases l JOIN lease_accounts la ON la.lease_id = l.id
           WHERE l.status = 'active'
           GROUP BY la.account_id
         )
         SELECT a.account_id
         FROM accounts a LEFT JOIN holders h ON h.account_id = a.account_id
         WHERE a.inventory_id = ? AND a.type = ? AND COALESCE(h.count, 0) <= ?
         ORDER BY COALESCE(h.count, 0), a.account_id
         LIMIT ?`,
      )
      .pluck()
      .all(inventoryId, type, maxHolders, quantity) as string[];

    if (accountIds.length < quantity) {
      throw new PoolError(
        409,
        'INSUFFICIENT_ACCOUNTS',
        `Requested ${quantity} "${type}" accounts, but only ${accountIds.length} are free now. Retry later`,
      );
    }
    return accountIds;
  }

  private replayLease(lease: LeaseRow, request: string): Lease {
    if (lease.request !== request) {
      throw new PoolError(
        422,
        'IDEMPOTENCY_KEY_REUSED',
        'This idempotency key was already used for a different request',
      );
    }
    if (lease.status === 'ended') throw leaseEnded(lease);
    return this.toLease(lease.id, lease.expires_at);
  }

  private toLease(leaseId: string, expiresAt: number): Lease {
    const rows = this.db
      .prepare(
        `SELECT a.account_id AS id, a.type, a.credentials
         FROM lease_accounts la
         JOIN accounts a ON a.inventory_id = la.inventory_id AND a.account_id = la.account_id
         WHERE la.lease_id = ?
         ORDER BY a.type, a.account_id`,
      )
      .all(leaseId) as { id: string; type: string; credentials: string }[];
    const accounts = rows.map((row) => ({ ...row, credentials: JSON.parse(row.credentials) }));
    return { leaseId, expiresAt: toIso(expiresAt), accounts };
  }

  private findLease(leaseId: string): LeaseRow {
    const lease = this.db.prepare('SELECT * FROM leases WHERE id = ?').get(leaseId);
    if (!lease) throw new PoolError(404, 'LEASE_NOT_FOUND', `Lease "${leaseId}" does not exist`);
    return lease as LeaseRow;
  }

  private findLeaseByKey(key: string): LeaseRow | undefined {
    return this.db.prepare('SELECT * FROM leases WHERE idempotency_key = ?').get(key) as
      | LeaseRow
      | undefined;
  }

  private currentInventoryId(): string | null {
    const id = this.db.prepare('SELECT id FROM inventories WHERE is_current = 1').pluck().get();
    return (id as string | undefined) ?? null;
  }

  private countAccounts(inventoryId: string | null, type: string): number {
    return this.db
      .prepare('SELECT COUNT(*) FROM accounts WHERE inventory_id = ? AND type = ?')
      .pluck()
      .get(inventoryId, type) as number;
  }

  private countAllocated(type: string): number {
    return this.db
      .prepare(
        `SELECT COUNT(DISTINCT la.account_id)
         FROM leases l
         JOIN lease_accounts la ON la.lease_id = l.id
         JOIN accounts a ON a.inventory_id = la.inventory_id AND a.account_id = la.account_id
         WHERE l.status = 'active' AND a.type = ?`,
      )
      .pluck()
      .get(type) as number;
  }
}

function leaseEnded(lease: LeaseRow): PoolError {
  if (lease.end_reason === 'expired') {
    return new PoolError(410, 'LEASE_EXPIRED', 'The lease expired and its accounts returned to the pool');
  }
  if (lease.end_reason === 'replaced') {
    return new PoolError(410, 'INVENTORY_REPLACED', 'The lease ended because the inventory was replaced');
  }
  return new PoolError(410, 'LEASE_RELEASED', 'The lease was already released');
}

function toIso(time: number): string {
  return new Date(time).toISOString();
}
