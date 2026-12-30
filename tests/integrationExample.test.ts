import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PoolClient } from '../example/poolClient';
import { startPool } from './helpers/testPool';

describe('Integration example', () => {
  test('F15: the fixture releases the accounts when the test that uses them fails', async () => {
    const pool = await startPool({ standard: 2 });

    const { exitCode, output } = await runSuite('failing.spec.ts', pool.url);

    expect(output).toContain('Error: deliberate test failure');
    expect(exitCode).toBe(1);
    const leases = pool.db.prepare('SELECT status, end_reason FROM leases').all();
    expect(leases).toEqual([{ status: 'ended', end_reason: 'released' }]);
  }, 60_000);

  test('E17: a test stops as soon as a renewal shows that its lease is lost', async () => {
    const pool = await startPool({ standard: 1 });

    const { exitCode, output } = await runSuite('lostLease.spec.ts', pool.url);

    expect(output).toContain('Test aborted: Account pool answered 410');
    expect(output).not.toContain('Test timeout');
    expect(exitCode).toBe(1);
  }, 60_000);

  test('the client waits for accounts that are busy', async () => {
    const pool = await startPool({ standard: 1 });
    const client = new PoolClient(pool.url);
    const holder = await client.acquire({ standard: 1 });

    const waiting = client.acquire({ standard: 1 }, 10_000, 20);
    await client.release(holder.leaseId);

    expect((await waiting).accounts).toEqual(holder.accounts);
  });

  test('the client gives up after its timeout, and at once when waiting cannot help', async () => {
    const pool = await startPool({ standard: 1 });
    const client = new PoolClient(pool.url);
    await client.acquire({ standard: 1 });

    await expect(client.acquire({ standard: 1 }, 50, 10)).rejects.toThrow('No accounts were available');
    await expect(client.acquire({ standard: 2 }, 60_000)).rejects.toThrow('EXCEEDS_INVENTORY');
  });

  test('the client gives up after its timeout when the service never answers', async () => {
    const server = createServer(() => {}).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const client = new PoolClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);

    await expect(client.acquire({ standard: 1 }, 100)).rejects.toThrow('No accounts were available');

    server.closeAllConnections();
    server.close();
  });
});

async function runSuite(
  file: string,
  poolUrl: string,
): Promise<{ exitCode: number | null; output: string }> {
  const outputDirectory = mkdtempSync(join(tmpdir(), 'account-pool-playwright-'));
  try {
    const child = spawn(
      process.execPath,
      [
        require.resolve('@playwright/test/cli'),
        'test',
        file,
        '--config=tests/fixtures/playwright.config.ts',
        `--output=${outputDirectory}`,
      ],
      { env: { ...process.env, POOL_URL: poolUrl, JEST_WORKER_ID: undefined } },
    );
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    return { exitCode, output };
  } finally {
    rmSync(outputDirectory, { recursive: true, force: true });
  }
}
