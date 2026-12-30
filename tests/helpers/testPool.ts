import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Database } from 'better-sqlite3';
import { createApp } from '../../src/app';
import { parseConfig } from '../../src/config';
import { openDatabase } from '../../src/database';
import { type Lease, PoolService, type PoolStatus } from '../../src/poolService';

export const MINUTE = 60_000;

const accountTypes = parseConfig({
  accountTypes: {
    standard: { mode: 'exclusive' },
    premium: { mode: 'exclusive' },
    shared: { mode: 'shared' },
  },
});

export type Quantities = Record<string, number>;

export interface ApiResponse {
  status: number;
  body: any;
}

const running: TestPool[] = [];

afterEach(async () => {
  for (const pool of running.splice(0)) await pool.destroy();
});

export async function startPool(inventory: Quantities): Promise<TestPool> {
  const pool = new TestPool();
  running.push(pool);
  await pool.start();
  const response = await pool.replaceInventory('inventory-1', buildAccounts(inventory));
  expect(response.status).toBe(200);
  return pool;
}

export function buildAccounts(quantities: Quantities, prefix = '') {
  return Object.entries(quantities).flatMap(([type, count]) =>
    Array.from({ length: count }, (_, i) => {
      const id = `${prefix}${type}-${i + 1}`;
      return { id, type, credentials: { username: `user-${id}`, password: 'secret' } };
    }),
  );
}

export function accountIds(lease: Lease): string[] {
  return lease.accounts.map((account) => account.id);
}

export class TestPool {
  db!: Database;
  url!: string;

  private time = Date.parse('2026-01-01T00:00:00Z');
  private server!: Server;
  private readonly directory = mkdtempSync(join(tmpdir(), 'account-pool-'));

  async start(): Promise<void> {
    this.db = openDatabase(join(this.directory, 'pool.db'));
    const app = createApp(new PoolService(this.db, accountTypes, () => this.time), accountTypes);
    this.server = await new Promise<Server>((resolve, reject) => {
      const server = app.listen(0, '127.0.0.1', (error) => (error ? reject(error) : resolve(server)));
    });
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => {
      this.server.close(resolve);
      this.server.closeAllConnections();
    });
    this.db.close();
  }

  async destroy(): Promise<void> {
    await this.stop();
    rmSync(this.directory, { recursive: true, force: true });
  }

  now(): number {
    return this.time;
  }

  advanceTime(ms: number): void {
    this.time += ms;
  }

  async openConnections(count: number): Promise<void> {
    await Promise.all(Array.from({ length: count }, () => this.status()));
  }

  requestLease(quantities: Quantities, idempotencyKey?: string): Promise<ApiResponse> {
    const accounts = Object.entries(quantities).map(([type, quantity]) => ({ type, quantity }));
    return this.send('POST', '/leases', { accounts, idempotencyKey });
  }

  async lease(quantities: Quantities, idempotencyKey?: string): Promise<Lease> {
    const response = await this.requestLease(quantities, idempotencyKey);
    expect(response).toMatchObject({ status: 201 });
    return response.body;
  }

  renew(leaseId: string): Promise<ApiResponse> {
    return this.send('POST', `/leases/${leaseId}/renew`);
  }

  release(leaseId: string): Promise<ApiResponse> {
    return this.send('DELETE', `/leases/${leaseId}`);
  }

  replaceInventory(replacementId: string, accounts: unknown[]): Promise<ApiResponse> {
    return this.send('PUT', '/inventory', { replacementId, accounts });
  }

  async status(): Promise<PoolStatus> {
    return (await this.send('GET', '/status')).body;
  }

  send(method: string, path: string, body?: unknown): Promise<ApiResponse> {
    return this.sendRaw(method, path, JSON.stringify(body));
  }

  async sendRaw(method: string, path: string, body?: string): Promise<ApiResponse> {
    const response = await fetch(this.url + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body,
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : undefined };
  }
}
