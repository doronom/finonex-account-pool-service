import { test } from '../../example/accountsFixture';

test.use({ renewEveryMs: 50 });

test('loses its lease while running', async ({ accounts }) => {
  await fetch(`${process.env.POOL_URL}/inventory`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ replacementId: 'inventory-2', accounts }),
  });
  await new Promise(() => {});
});
