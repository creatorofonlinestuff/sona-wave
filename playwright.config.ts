import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4197',
    channel: 'msedge',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'off',
  },
  webServer: {
    command: 'npm run preview -- --port 4197 --strictPort',
    url: 'http://localhost:4197',
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    {
      name: 'desktop-1440x900',
      use: { ...devices['Desktop Chrome'], channel: 'msedge', viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mobile-390x844',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'msedge',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
      },
    },
    {
      name: 'mobile-360x800',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'msedge',
        viewport: { width: 360, height: 800 },
        hasTouch: true,
      },
    },
  ],
});
