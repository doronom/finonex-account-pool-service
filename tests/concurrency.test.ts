import type { Lease } from '../src/poolService';
import { accountIds, buildAccounts, startPool } from './helpers/testPool';

describe('Concurrent requests', () => {
  test('E01: only one of 20 parallel requests gets the last Exclusive account', async () => {
    const pool = await startPool({ standard: 1 });
    await pool.openConnections(20);

    const responses = await Promise.all(
      Array.from({ length: 20 }, () => pool.requestLease({ standard: 1 })),
    );

    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 409)).toHaveLength(19);
    expect((await pool.status()).activeLeases).toBe(1);
  });

  test('E02: two parallel requests for 60 of 100 accounts are not both served', async () => {
    const pool = await startPool({ standard: 100 });
    await pool.openConnections(2);

    const responses = await Promise.all([
      pool.requestLease({ standard: 60 }),
      pool.requestLease({ standard: 60 }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect((await pool.status()).types.standard).toMatchObject({ allocated: 60, free: 40 });
  });

  test('E16: a lease never mixes inventories, and none stays active on the old one', async () => {
    const pool = await startPool({ standard: 100 });
    await pool.openConnections(21);
    const requestLeases = () => Array.from({ length: 10 }, () => pool.requestLease({ standard: 2 }));

    const before = requestLeases();
    const replacement = pool.replaceInventory('inventory-2', buildAccounts({ standard: 100 }, 'new-'));
    const after = requestLeases();
    const responses = await Promise.all([...before, ...after]);
    expect((await replacement).body.replaced).toBe(true);

    expect(responses.every((response) => response.status === 201)).toBe(true);
    const leases = responses.map((response) => response.body as Lease);
    let activeOnNew = 0;
    for (const lease of leases) {
      const fromNew = accountIds(lease).filter((id) => id.startsWith('new-')).length;
      expect([0, 2]).toContain(fromNew);
      expect((await pool.renew(lease.leaseId)).status).toBe(fromNew === 2 ? 200 : 410);
      if (fromNew === 2) activeOnNew++;
    }
    expect((await pool.status()).activeLeases).toBe(activeOnNew);
  });
});
