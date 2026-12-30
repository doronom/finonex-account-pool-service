import { buildAccounts, MINUTE, startPool, type TestPool } from './helpers/testPool';

describe('Restart', () => {
  test('N02: leases survive a restart, and those that expired meanwhile are freed', async () => {
    const pool = await startPool({ standard: 1, premium: 1 });
    const expiring = await pool.lease({ standard: 1 });
    pool.advanceTime(3 * MINUTE);
    const valid = await pool.lease({ premium: 1 });

    await pool.stop();
    pool.advanceTime(2 * MINUTE);
    await pool.start();

    expect((await pool.requestLease({ premium: 1 })).status).toBe(409);
    expect((await pool.renew(valid.leaseId)).status).toBe(200);
    await pool.lease({ standard: 1 });
    expect((await pool.renew(expiring.leaseId)).status).toBe(410);
  });
});

describe('Faults', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  function failOnInsert(pool: TestPool, table: 'lease_accounts' | 'accounts', accountId: string) {
    pool.db.exec(`
      CREATE TRIGGER deliberate_fault BEFORE INSERT ON ${table} WHEN NEW.account_id = '${accountId}'
      BEGIN SELECT RAISE(ABORT, 'deliberate fault'); END`);
  }

  function storedRows(pool: TestPool) {
    return ['inventories', 'accounts', 'leases', 'lease_accounts'].map((table) =>
      pool.db.prepare(`SELECT * FROM ${table}`).all(),
    );
  }

  test('N03: a fault in the middle of an allocation leaves nothing behind', async () => {
    const pool = await startPool({ standard: 5 });
    await pool.lease({ standard: 1 });
    const before = storedRows(pool);
    failOnInsert(pool, 'lease_accounts', 'standard-3');

    expect(await pool.requestLease({ standard: 3 })).toMatchObject({
      status: 500,
      body: { error: { code: 'INTERNAL_ERROR' } },
    });

    expect(storedRows(pool)).toEqual(before);
    pool.db.exec('DROP TRIGGER deliberate_fault');
    await pool.lease({ standard: 4 });
  });

  test('N03: a fault in the middle of a replacement keeps the old inventory and leases', async () => {
    const pool = await startPool({ standard: 5 });
    const lease = await pool.lease({ standard: 1 });
    const before = storedRows(pool);
    failOnInsert(pool, 'accounts', 'new-standard-3');
    const replace = () => pool.replaceInventory('inventory-2', buildAccounts({ standard: 5 }, 'new-'));

    expect((await replace()).status).toBe(500);

    expect(storedRows(pool)).toEqual(before);
    expect((await pool.renew(lease.leaseId)).status).toBe(200);
    pool.db.exec('DROP TRIGGER deliberate_fault');
    expect((await replace()).body.replaced).toBe(true);
  });
});
