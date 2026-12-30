import { test as base } from '@playwright/test';
import type { Account } from '../src/poolService';
import { type AccountRequest, PoolClient } from './poolClient';

const RENEW_EVERY_MS = 60_000;

const pool = new PoolClient(process.env.POOL_URL ?? 'http://127.0.0.1:3000');

interface AccountFixtures {
  accountRequest: AccountRequest;
  accounts: Account[];
}

export const test = base.extend<AccountFixtures>({
  accountRequest: [{ standard: 1 }, { option: true }],

  accounts: async ({ accountRequest }, use) => {
    const lease = await pool.acquire(accountRequest);
    const renewal = setInterval(() => {
      pool.renew(lease.leaseId).catch((error: Error) => console.warn(error.message));
    }, RENEW_EVERY_MS);

    await use(lease.accounts);

    clearInterval(renewal);
    await pool.release(lease.leaseId);
  },
});

export { expect } from '@playwright/test';
