import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config';
import { startPool } from './helpers/testPool';

const item = (type: unknown, quantity: unknown) => ({ accounts: [{ type, quantity }] });

describe('Invalid requests', () => {
  test.each([
    ['broken JSON', '{"accounts": [', 'JSON'],
    ['no body', undefined, 'accounts'],
    ['a missing accounts field', {}, 'accounts'],
    ['an empty accounts list', { accounts: [] }, 'accounts'],
    ['a missing quantity', { accounts: [{ type: 'standard' }] }, 'quantity'],
    ['a missing type', { accounts: [{ quantity: 1 }] }, 'type'],
    ['quantity 0', item('standard', 0), 'quantity'],
    ['a negative quantity', item('standard', -1), 'quantity'],
    ['a fractional quantity', item('standard', 1.5), 'quantity'],
    ['a text quantity', item('standard', '1'), 'quantity'],
    ['an unknown type', item('gold', 1), 'gold'],
    [
      'the same type twice',
      { accounts: [{ type: 'standard', quantity: 1 }, { type: 'standard', quantity: 1 }] },
      'more than once',
    ],
  ])('F13: %s gets 400 with an explanation', async (_name, body, explanation) => {
    const pool = await startPool({ standard: 5 });
    const before = await pool.status();

    const raw = typeof body === 'string' || body === undefined ? body : JSON.stringify(body);
    const response = await pool.sendRaw('POST', '/leases', raw);

    expect(response).toMatchObject({ status: 400, body: { error: { code: 'INVALID_REQUEST' } } });
    expect(response.body.error.message).toContain(explanation);
    expect(await pool.status()).toEqual(before);
  });
});

describe('Pool configuration', () => {
  test.each([
    ['no mode', { accountTypes: { standard: {} } }],
    ['an unknown mode', { accountTypes: { standard: { mode: 'sometimes' } } }],
  ])('F14: a type with %s is rejected with a clear error', (_name, config) => {
    expect(() => parseConfig(config)).toThrow(/Invalid pool configuration[\s\S]*standard\.mode/);
  });

  test('F14: the service process exits with an error instead of starting', () => {
    const directory = mkdtempSync(join(tmpdir(), 'account-pool-config-'));
    try {
      const configPath = join(directory, 'pool.json');
      writeFileSync(configPath, JSON.stringify({ accountTypes: { standard: {} } }));

      const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
        env: { ...process.env, CONFIG_PATH: configPath, DB_PATH: ':memory:', PORT: '0' },
        encoding: 'utf8',
        timeout: 20_000,
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Invalid pool configuration');
      expect(result.stderr).toContain('standard.mode');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 25_000);
});
