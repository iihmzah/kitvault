import { defineConfig, devices } from '@playwright/test';

// Production smoke test: the BUILT client served by Express itself (npm start), one HTTPS
// origin, no Vite. Proves the strict CSP holds for the real bundle and deep links work.
// Run with:  npm run test:e2e:prod   (builds first)
const PORT = 9543;
export const BASE_URL = `https://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e-prod',
  globalSetup: './e2e/global-setup.js',
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { baseURL: BASE_URL, ignoreHTTPSErrors: true, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'production', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node ../scripts/start.js',
    url: `${BASE_URL}/api/health`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 60_000,
    env: { DB_NAME: 'kitvault_e2e', HTTPS_PORT: String(PORT), HTTP_PORT: '9180', APP_URL: BASE_URL, GLOBAL_RATE_LIMIT: '5000' },
  },
});
