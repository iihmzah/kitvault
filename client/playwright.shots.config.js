import { defineConfig, devices } from '@playwright/test';

// README screenshots: the production build served by Express (npm start), fresh seed data.
// Run with:  npm run screenshots   (from client/; builds first). Output: docs/screenshots/*.png
const PORT = 9543;
const BASE_URL = `https://localhost:${PORT}`;

export default defineConfig({
  testDir: './screenshots',
  globalSetup: './e2e/global-setup.js',
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    ignoreHTTPSErrors: true,
  },
  webServer: {
    command: 'node ../scripts/start.js',
    url: `${BASE_URL}/api/health`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 60_000,
    env: { DB_NAME: 'kitvault_e2e', HTTPS_PORT: String(PORT), HTTP_PORT: '9180', APP_URL: BASE_URL, GLOBAL_RATE_LIMIT: '5000' },
  },
});
