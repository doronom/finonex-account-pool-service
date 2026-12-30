import { accountIds, buildAccounts, startPool } from './helpers/testPool';

const REPLACED = { status: 410, body: { error: { code: 'INVENTORY_REPLACED' } } };

describe('Inventory replacement', () => {
  test('F10: only accounts of the new inventory are leased', async () => {
    const pool = await startPool({ standard: 5 });

    const response = await pool.replaceInventory('inventory-2', buildAccounts({ standard: 3 }, 'new-'));

    expect(response).toEqual({ status: 200, body: { replacementId: 'inventory-2', replaced: true } });
    expect((await pool.status()).types.standard).toMatchObject({ total: 3, free: 3 });
    const lease = await pool.lease({ standard: 3 });
    expect(accountIds(lease)).toEqual(['new-standard-1', 'new-standard-2', 'new-standard-3']);
  });

  test('F11: replacement ends every active lease', async () => {
    const pool = await startPool({ standard: 1, shared: 1 });
    const exclusive = await pool.lease({ standard: 1 });
    const shared = await pool.lease({ shared: 1 });

    await pool.replaceInventory('inventory-2', buildAccounts({ standard: 1, shared: 1 }, 'new-'));

    expect(await pool.renew(exclusive.leaseId)).toMatchObject(REPLACED);
    expect(await pool.renew(shared.leaseId)).toMatchObject(REPLACED);
    expect((await pool.status()).activeLeases).toBe(0);
  });

  test('E13: releasing an old lease does not free a new account with the same ID', async () => {
    const pool = await startPool({ standard: 1 });
    const old = await pool.lease({ standard: 1 });
    await pool.replaceInventory('inventory-2', buildAccounts({ standard: 1 }));
    const current = await pool.lease({ standard: 1 });
    expect(accountIds(current)).toEqual(accountIds(old));

    expect(await pool.release(old.leaseId)).toMatchObject(REPLACED);

    expect((await pool.requestLease({ standard: 1 })).status).toBe(409);
    expect((await pool.renew(current.leaseId)).status).toBe(200);
  });

  const [valid] = buildAccounts({ standard: 1 }, 'new-');
  test.each([
    ['is empty', []],
    ['has a duplicate ID', [valid, valid]],
    ['has an unknown type', [valid, { ...valid, id: 'other', type: 'unknown' }]],
    ['has an account without credentials', [valid, { id: 'other', type: 'standard' }]],
  ])('E14: an inventory that %s is rejected as a whole', async (_name, accounts) => {
    const pool = await startPool({ standard: 2 });
    const lease = await pool.lease({ standard: 1 });
    const before = await pool.status();

    expect(await pool.replaceInventory('inventory-2', accounts)).toMatchObject({
      status: 400,
      body: { error: { code: 'INVALID_REQUEST' } },
    });

    expect(await pool.status()).toEqual(before);
    expect((await pool.renew(lease.leaseId)).status).toBe(200);
  });

  test('E15: a repeated replacement changes nothing', async () => {
    const pool = await startPool({ standard: 1 });
    const lease = await pool.lease({ standard: 1 });

    const response = await pool.replaceInventory('inventory-1', buildAccounts({ standard: 1 }));

    expect(response).toEqual({ status: 200, body: { replacementId: 'inventory-1', replaced: false } });
    expect((await pool.renew(lease.leaseId)).status).toBe(200);
  });

  test('E15: a late repeat of an older replacement does not bring it back', async () => {
    const pool = await startPool({ standard: 1 });
    await pool.replaceInventory('inventory-2', buildAccounts({ standard: 1 }, 'new-'));

    const response = await pool.replaceInventory('inventory-1', buildAccounts({ standard: 1 }));

    expect(response.body.replaced).toBe(false);
    expect((await pool.status()).replacementId).toBe('inventory-2');
  });
});
