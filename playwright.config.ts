import { defineConfig, devices } from '@playwright/test';

const e2ePort = 18787;
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${e2ePort}`;
const proxyServer = process.env.E2E_BASE_URL
  ? (process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY)
  : undefined;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL,
    channel: process.env.E2E_CHANNEL,
    proxy: proxyServer ? { server: proxyServer } : undefined,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `pnpm build && cd apps/web && pnpm exec wrangler pages dev dist --ip 127.0.0.1 --port ${e2ePort}`,
        url: `http://127.0.0.1:${e2ePort}/api/research/health`,
        reuseExistingServer: false,
        timeout: 120_000,
      },
});
