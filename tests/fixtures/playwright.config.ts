import { defineConfig } from '@playwright/test';

export default defineConfig({ testDir: '.', testMatch: 'failing.spec.ts', reporter: 'line' });
