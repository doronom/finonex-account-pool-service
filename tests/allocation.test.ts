import { accountIds, buildAccounts, startPool } from './helpers/testPool';

describe('Allocation and release', () => {
  test('F01: one account is returned with a lease ID and an expiry time', async () => {
    const pool = await startPool({ standard: 1, premium: 1 });

    const response = await pool.requestLease({ premium: 1 });

    expect(response).toEqual({
      status: 201,
      body: {
        leaseId: expect.any(String),
        expiresAt: new Date(pool.now() + 5 * 60_000).toISOString(),
        accounts: buildAccounts({ premium: 1 }),
      },
    });
  });

  test('F02: 100 different accounts of the right type come from the current inventory', async () => {
    const pool = await startPool({ standard: 150 });
    await pool.replaceInventory('inventory-2', buildAccounts({ standard: 150, premium: 50 }, 'new-'));

    const lease = await pool.lease({ standard: 100 });

    expect(new Set(accountIds(lease)).size).toBe(100);
    expect(accountIds(lease).every((id) => id.startsWith('new-standard-'))).toBe(true);
  });

  test('F03: a request for several types returns the exact quantity of each', async () => {
    const pool = await startPool({ standard: 10, premium: 10, shared: 10 });

    const lease = await pool.lease({ standard: 4, premium: 2, shared: 3 });

    const types = lease.accounts.map((account) => account.type);
    expect(types.filter((type) => type === 'standard')).toHaveLength(4);
    expect(types.filter((type) => type === 'premium')).toHaveLength(2);
    expect(types.filter((type) => type === 'shared')).toHaveLength(3);
    expect(types).toHaveLength(9);
  });

  test('F04: an Exclusive account is unavailable until it is released', async () => {
    const pool = await startPool({ standard: 1 });
    const leaseA = await pool.lease({ standard: 1 });

    expect(await pool.requestLease({ standard: 1 })).toMatchObject({
      status: 409,
      body: { error: { code: 'INSUFFICIENT_ACCOUNTS' } },
    });

    expect((await pool.release(leaseA.leaseId)).status).toBe(204);
    const leaseB = await pool.lease({ standard: 1 });
    expect(accountIds(leaseB)).toEqual(accountIds(leaseA));
  });

  test('F05: a Shared account is leased to several suites at once', async () => {
    const pool = await startPool({ shared: 1 });

    const leases = [
      await pool.lease({ shared: 1 }),
      await pool.lease({ shared: 1 }),
      await pool.lease({ shared: 1 }),
    ];

    expect(leases.map(accountIds)).toEqual([['shared-1'], ['shared-1'], ['shared-1']]);
    expect(new Set(leases.map((lease) => lease.leaseId)).size).toBe(3);
  });

  test('F06: releasing a Shared account does not affect its other holders', async () => {
    const pool = await startPool({ shared: 1 });
    const a = await pool.lease({ shared: 1 });
    const b = await pool.lease({ shared: 1 });
    const c = await pool.lease({ shared: 1 });

    await pool.release(a.leaseId);

    expect((await pool.renew(b.leaseId)).status).toBe(200);
    expect((await pool.renew(c.leaseId)).status).toBe(200);
    expect((await pool.status()).activeLeases).toBe(2);
  });

  test('Shared accounts with the fewest holders are leased first', async () => {
    const pool = await startPool({ shared: 3 });

    const ids = [];
    for (let i = 0; i < 6; i++) ids.push(...accountIds(await pool.lease({ shared: 1 })));

    expect(ids).toEqual(['shared-1', 'shared-2', 'shared-3', 'shared-1', 'shared-2', 'shared-3']);
  });

  test('E03: when one type is short, nothing of the other type is taken', async () => {
    const pool = await startPool({ standard: 5, premium: 1 });
    await pool.lease({ premium: 1 });

    const response = await pool.requestLease({ standard: 3, premium: 1 });

    expect(response.status).toBe(409);
    const status = await pool.status();
    expect(status.types.standard).toMatchObject({ allocated: 0, free: 5 });
    expect(status.activeLeases).toBe(1);
  });

  test('E04: a request larger than the whole inventory gets 422, not 409', async () => {
    const pool = await startPool({ standard: 2 });

    expect(await pool.requestLease({ standard: 3 })).toMatchObject({
      status: 422,
      body: { error: { code: 'EXCEEDS_INVENTORY' } },
    });
  });

  test('E05: 100 accounts are allowed', async () => {
    const pool = await startPool({ standard: 100, premium: 100 });
    expect((await pool.lease({ standard: 60, premium: 40 })).accounts).toHaveLength(100);
  });

  test.each([
    ['one type', { standard: 101 }],
    ['two types together', { standard: 60, premium: 41 }],
  ])('E05: 101 accounts of %s are rejected', async (_name, quantities) => {
    const pool = await startPool({ standard: 150, premium: 150 });

    expect(await pool.requestLease(quantities)).toMatchObject({
      status: 400,
      body: { error: { code: 'INVALID_REQUEST', message: expect.stringContaining('100') } },
    });
    expect((await pool.status()).activeLeases).toBe(0);
  });

  test('E06: several Shared accounts in one lease are different accounts', async () => {
    const pool = await startPool({ shared: 3 });
    expect(new Set(accountIds(await pool.lease({ shared: 3 }))).size).toBe(3);
  });

  test('E06: a request for more Shared accounts than exist gets 422', async () => {
    const pool = await startPool({ shared: 2 });
    expect((await pool.requestLease({ shared: 3 })).status).toBe(422);
  });

  test('E09: a repeated release succeeds and does not affect the new holder', async () => {
    const pool = await startPool({ standard: 1 });
    const a = await pool.lease({ standard: 1 });
    await pool.release(a.leaseId);
    const b = await pool.lease({ standard: 1 });

    expect((await pool.release(a.leaseId)).status).toBe(204);

    expect((await pool.requestLease({ standard: 1 })).status).toBe(409);
    expect((await pool.renew(b.leaseId)).status).toBe(200);
  });

  test('E10: renewing or releasing an unknown lease gets 404', async () => {
    const pool = await startPool({ standard: 1 });
    const notFound = { status: 404, body: { error: { code: 'LEASE_NOT_FOUND' } } };

    expect(await pool.renew('no-such-lease')).toMatchObject(notFound);
    expect(await pool.release('no-such-lease')).toMatchObject(notFound);
  });

  test('F12: status is correct after allocation, release and expiry', async () => {
    const pool = await startPool({ standard: 5, shared: 2 });
    const expectStatus = async (standard: object, shared: object, activeLeases: number) =>
      expect(await pool.status()).toEqual({
        replacementId: 'inventory-1',
        activeLeases,
        types: {
          standard: { mode: 'exclusive', total: 5, ...standard },
          premium: { mode: 'exclusive', total: 0, allocated: 0, free: 0 },
          shared: { mode: 'shared', total: 2, ...shared },
        },
      });

    await expectStatus({ allocated: 0, free: 5 }, { allocated: 0, free: 2 }, 0);

    const lease = await pool.lease({ standard: 2 });
    await pool.lease({ standard: 1, shared: 1 });
    await expectStatus({ allocated: 3, free: 2 }, { allocated: 1, free: 2 }, 2);

    await pool.release(lease.leaseId);
    await expectStatus({ allocated: 1, free: 4 }, { allocated: 1, free: 2 }, 1);

    pool.advanceTime(5 * 60_000);
    await expectStatus({ allocated: 0, free: 5 }, { allocated: 0, free: 2 }, 0);
  });
});
