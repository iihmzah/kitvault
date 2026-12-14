'use strict';

// `npm run dev`: the browser uses the Vite origin, so links in emails (APP_URL) must point
// there, and Vite must proxy to whatever HTTPS port the API really uses.
const { devEnv } = require('../../scripts/dev');

test('defaults: links go to Vite on 5173, Vite proxies to the API on 8443', () => {
  expect(devEnv({})).toEqual({
    server: { APP_URL: 'https://localhost:5173' },
    client: { KV_API_TARGET: 'https://localhost:8443' },
  });
});

test('follows HTTPS_PORT and KV_CLIENT_PORT from .env', () => {
  expect(devEnv({ HTTPS_PORT: '8444', KV_CLIENT_PORT: '5175' })).toEqual({
    server: { APP_URL: 'https://localhost:5175' },
    client: { KV_API_TARGET: 'https://localhost:8444' },
  });
});
