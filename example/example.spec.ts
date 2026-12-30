import { expect, test } from './accountsFixture';

async function signIn(credentials: Record<string, string>) {
  return { signedInAs: credentials.username };
}

test('a user can sign in', async ({ accounts }) => {
  const [account] = accounts;
  const session = await signIn(account!.credentials);
  expect(session.signedInAs).toBe(account!.credentials.username);
});

test.describe('transfer between users', () => {
  test.use({ accountRequest: { premium: 2, 'read-only': 1 } });

  test('sender, receiver and auditor are three different accounts', async ({ accounts }) => {
    const sessions = await Promise.all(accounts.map((account) => signIn(account.credentials)));
    expect(new Set(sessions.map((session) => session.signedInAs)).size).toBe(3);
  });
});
