import { test as base } from '@playwright/test';
import type { Account } from '../src/poolService';
import { type AccountRequest, LeaseLostError, PoolClient } from './poolClient';

const pool = new PoolClient(process.env.POOL_URL ?? 'http://127.0.0.1:3000');

interface AccountFixtures {
  accountRequest: AccountRequest;
  renewEveryMs: number;
  accounts: Account[];
}

export const test = base.extend<AccountFixtures>({
  accountRequest: [{ standard: 1 }, { option: true }],
  renewEveryMs: [60_000, { option: true }],

  accounts: async ({ accountRequest, renewEveryMs }, use) => {
    const lease = await pool.acquire(accountRequest);
    let renewal = Promise.resolve();
    const timer = setInterval(() => {
      renewal = renewOrAbort(lease.leaseId);
    }, renewEveryMs);

    await use(lease.accounts);

    clearInterval(timer);
    await renewal;
    await pool.release(lease.leaseId);
  },
});

async function renewOrAbort(leaseId: string): Promise<void> {
  try {
    await pool.renew(leaseId);
  } catch (error) {
    if (error instanceof LeaseLostError) test.abort(error.message);
    console.warn(error);
  }
}

export { expect } from '@playwright/test';
