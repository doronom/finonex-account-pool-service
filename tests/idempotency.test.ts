import { MINUTE, startPool } from './helpers/testPool';

describe('Idempotency key', () => {
  test('E11: a repeated request returns the same lease', async () => {
    const pool = await startPool({ standard: 5, shared: 5 });

    const first = await pool.lease({ standard: 2, shared: 1 }, 'key-1');
    const second = await pool.lease({ shared: 1, standard: 2 }, 'key-1');

    expect(second).toEqual(first);
    expect((await pool.status()).types.standard).toMatchObject({ allocated: 2 });
  });

  test('E11: parallel requests with one key create one lease', async () => {
    const pool = await startPool({ standard: 10 });
    await pool.openConnections(5);

    const leases = await Promise.all(
      Array.from({ length: 5 }, () => pool.lease({ standard: 2 }, 'key-1')),
    );

    expect(new Set(leases.map((lease) => lease.leaseId)).size).toBe(1);
    expect((await pool.status()).types.standard).toMatchObject({ allocated: 2 });
  });

  test('E12: the same key with different content gets 422', async () => {
    const pool = await startPool({ standard: 5 });
    await pool.lease({ standard: 1 }, 'key-1');

    expect(await pool.requestLease({ standard: 2 }, 'key-1')).toMatchObject({
      status: 422,
      body: { error: { code: 'IDEMPOTENCY_KEY_REUSED' } },
    });
    expect((await pool.status()).types.standard).toMatchObject({ allocated: 1 });
  });

  test('a key whose lease has ended gets 410, not accounts that may belong to someone else', async () => {
    const pool = await startPool({ standard: 1 });
    await pool.lease({ standard: 1 }, 'key-1');
    pool.advanceTime(5 * MINUTE);

    expect(await pool.requestLease({ standard: 1 }, 'key-1')).toMatchObject({
      status: 410,
      body: { error: { code: 'LEASE_EXPIRED' } },
    });
  });

  test('a request that got 409 can be retried with the same key', async () => {
    const pool = await startPool({ standard: 1 });
    const holder = await pool.lease({ standard: 1 });
    expect((await pool.requestLease({ standard: 1 }, 'key-1')).status).toBe(409);

    await pool.release(holder.leaseId);

    await pool.lease({ standard: 1 }, 'key-1');
  });
});
