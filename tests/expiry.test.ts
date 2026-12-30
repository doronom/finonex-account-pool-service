import { accountIds, MINUTE, startPool } from './helpers/testPool';

const EXPIRED = { status: 410, body: { error: { code: 'LEASE_EXPIRED' } } };

describe('Lease expiry and crash recovery', () => {
  test('F07: a renewed lease stays active after its original expiry time', async () => {
    const pool = await startPool({ standard: 1 });
    const { leaseId } = await pool.lease({ standard: 1 });

    pool.advanceTime(4 * MINUTE);
    const renewal = await pool.renew(leaseId);
    expect(renewal).toEqual({
      status: 200,
      body: { leaseId, expiresAt: new Date(pool.now() + 5 * MINUTE).toISOString() },
    });

    pool.advanceTime(2 * MINUTE);
    expect((await pool.requestLease({ standard: 1 })).status).toBe(409);
    expect((await pool.renew(leaseId)).status).toBe(200);
  });

  test('F08: all accounts of a crashed suite can be leased again after expiry', async () => {
    const pool = await startPool({ standard: 60, premium: 40 });
    const everything = { standard: 60, premium: 40 };
    const crashed = await pool.lease(everything);
    expect((await pool.requestLease(everything)).status).toBe(409);

    pool.advanceTime(5 * MINUTE);

    const next = await pool.lease(everything);
    expect(accountIds(next)).toEqual(accountIds(crashed));
  });

  test('F09: when one holder of a Shared account crashes, the other keeps its lease', async () => {
    const pool = await startPool({ shared: 1 });
    const crashed = await pool.lease({ shared: 1 });
    const healthy = await pool.lease({ shared: 1 });

    pool.advanceTime(4 * MINUTE);
    await pool.renew(healthy.leaseId);
    pool.advanceTime(MINUTE);

    expect(await pool.renew(crashed.leaseId)).toMatchObject(EXPIRED);
    expect((await pool.renew(healthy.leaseId)).status).toBe(200);
  });

  test('E07: a lease can be renewed one millisecond before it expires', async () => {
    const pool = await startPool({ standard: 1 });
    const { leaseId } = await pool.lease({ standard: 1 });

    pool.advanceTime(5 * MINUTE - 1);

    expect((await pool.renew(leaseId)).status).toBe(200);
  });

  test('E07: a lease is over exactly at its expiry time', async () => {
    const pool = await startPool({ standard: 1 });
    const { leaseId } = await pool.lease({ standard: 1 });

    pool.advanceTime(5 * MINUTE);

    expect(await pool.renew(leaseId)).toMatchObject(EXPIRED);
    await pool.lease({ standard: 1 });
  });

  test('E08: a late release gets 410 and does not affect the new holder', async () => {
    const pool = await startPool({ standard: 1 });
    const a = await pool.lease({ standard: 1 });
    pool.advanceTime(5 * MINUTE);
    const b = await pool.lease({ standard: 1 });

    expect(await pool.release(a.leaseId)).toMatchObject(EXPIRED);

    expect((await pool.requestLease({ standard: 1 })).status).toBe(409);
    expect((await pool.renew(b.leaseId)).status).toBe(200);
  });
});
