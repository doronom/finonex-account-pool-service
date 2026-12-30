import { defineConfig } from '@playwright/test';

const PORT = '3100';
process.env.POOL_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: '.',
  fullyParallel: true,
  webServer: {
    command: 'npm start',
    cwd: '..',
    url: `${process.env.POOL_URL}/status`,
    env: { PORT, DB_PATH: ':memory:' },
  },
  globalSetup: './loadInventory.ts',
});
