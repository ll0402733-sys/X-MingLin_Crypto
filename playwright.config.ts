import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  testMatch: 'free-shop.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 180000,
  use: {
    actionTimeout: 15000,
    locale: 'zh-CN',
    channel: 'chromium',
    trace: 'off',
  },
  reporter: 'list',
});
