import { defineConfig, devices } from '@playwright/test';

// End-to-end smoke tests against the REAL stack: Express over HTTPS (its own e2e database
// and ports, so dev data and dev ports are untouched) + the Vite dev server and its proxy
// (the same path a developer uses - covers Review Focus 1: Secure cookie through the proxy).
const API_PORT = 9443;
const CLIENT_PORT = 5174;
export const BASE_URL = `https://localhost:${CLIENT_PORT}`;

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.js',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    // Local self-signed development certificates.
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node ../server/src/server.js',
      url: `https://localhost:${API_PORT}/api/health`,
      ignoreHTTPSErrors: true,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: 'development',
        DB_NAME: 'kitvault_e2e',
        HTTPS_PORT: String(API_PORT),
        HTTP_PORT: '9080',
        APP_URL: BASE_URL,
        // The whole e2e run comes from one IP and makes far more than 300 API calls.
        GLOBAL_RATE_LIMIT: '5000',
      },
    },
    {
      command: `npx vite --port ${CLIENT_PORT} --strictPort`,
      url: BASE_URL,
      ignoreHTTPSErrors: true,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { KV_API_TARGET: `https://localhost:${API_PORT}`, KV_CLIENT_PORT: String(CLIENT_PORT) },
    },
  ],
});
