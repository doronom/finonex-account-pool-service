import { buildAccounts, startPool } from './helpers/testPool';

const LIMIT_MS = 2_000;

test('N04: 5,000 accounts with 300 allocated: allocate 100 and replace the inventory', async () => {
  const pool = await startPool({ standard: 4_000, shared: 1_000 });
  for (let i = 0; i < 3; i++) await pool.lease({ standard: 100 });

  const allocation = await measure(() => pool.lease({ standard: 100 }));
  const newAccounts = buildAccounts({ standard: 4_000, shared: 1_000 }, 'new-');
  const replacement = await measure(() => pool.replaceInventory('inventory-2', newAccounts));

  process.stdout.write(
    `N04: allocate 100: ${allocation.toFixed(0)} ms, replace 5,000: ${replacement.toFixed(0)} ms\n`,
  );
  expect((await pool.status()).types.standard).toMatchObject({ total: 4_000, allocated: 0 });
  expect(allocation).toBeLessThan(LIMIT_MS);
  expect(replacement).toBeLessThan(LIMIT_MS);
}, 30_000);

async function measure(operation: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  await operation();
  return performance.now() - start;
}
