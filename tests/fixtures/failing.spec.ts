import { expect, test } from '../../example/accountsFixture';

test.use({ accountRequest: { standard: 2 } });

test('fails on purpose', async ({ accounts }) => {
  expect(accounts).toHaveLength(2);
  throw new Error('deliberate test failure');
});
