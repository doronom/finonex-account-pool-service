import { accountIds, buildAccounts, MINUTE, type Quantities, startPool } from './helpers/testPool';

const SEED = 20261231;
const OPERATIONS = 500;
const INVENTORY: Quantities = { standard: 8, premium: 4, shared: 3 };

function createRandom(seed: number) {
  return (limit: number): number => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
}

test(`N01: ${OPERATIONS} random operations keep the pool consistent (seed ${SEED})`, async () => {
  const random = createRandom(SEED);
  const pool = await startPool(INVENTORY);
  let inventoryNumber = 1;
  let active: { leaseId: string; accounts: string[]; expiresAt: number }[] = [];

  for (let i = 0; i < OPERATIONS; i++) {
    const action = random(100);
    const target = active[random(active.length)];

    if (action < 45) {
      const type = Object.keys(INVENTORY)[random(3)]!;
      const response = await pool.requestLease({ [type]: 1 + random(3) });
      if (response.status === 201) {
        const { leaseId, expiresAt } = response.body;
        active.push({ leaseId, accounts: accountIds(response.body), expiresAt: Date.parse(expiresAt) });
      } else {
        expect(response.status).toBe(409);
      }
    } else if (action < 65 && target) {
      expect((await pool.renew(target.leaseId)).status).toBe(200);
      target.expiresAt = pool.now() + 5 * MINUTE;
    } else if (action < 80 && target) {
      expect((await pool.release(target.leaseId)).status).toBe(204);
      active = active.filter((lease) => lease !== target);
    } else if (action < 97) {
      pool.advanceTime(random(2 * MINUTE));
      active = active.filter((lease) => lease.expiresAt > pool.now());
    } else {
      await pool.replaceInventory(`inventory-${++inventoryNumber}`, buildAccounts(INVENTORY));
      active = [];
    }

    const held = active.flatMap((lease) => lease.accounts);
    const exclusive = held.filter((id) => !id.startsWith('shared'));
    expect(new Set(exclusive).size).toBe(exclusive.length);

    const status = await pool.status();
    expect(status.activeLeases).toBe(active.length);
    for (const [type, total] of Object.entries(INVENTORY)) {
      const allocated = new Set(held.filter((id) => id.startsWith(type))).size;
      const free = type === 'shared' ? total : total - allocated;
      expect(status.types[type]).toMatchObject({ total, allocated, free });
    }
    const activeOnOldInventory = pool.db
      .prepare(`SELECT COUNT(*) FROM leases WHERE status = 'active' AND inventory_id <> ?`)
      .pluck()
      .get(`inventory-${inventoryNumber}`);
    expect(activeOnOldInventory).toBe(0);
  }
}, 30_000);
