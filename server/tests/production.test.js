'use strict';

// Task 14: production mode - Express serves the built React app from the same HTTPS origin.

const fs = require('fs');
const os = require('os');
const path = require('path');
const supertest = require('supertest');
const { pool } = require('../src/db/pool');
const { createApp } = require('../src/app');

let dist;

beforeAll(() => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), 'kv-dist-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>KitVault</title><div id="root"></div>');
  fs.writeFileSync(path.join(dist, 'assets', 'index-abc123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dist, '.secret'), 'nope');
});

afterAll(async () => {
  fs.rmSync(dist, { recursive: true, force: true });
  await pool.end();
});

describe('with a built client (production)', () => {
  let app;
  beforeAll(() => {
    app = createApp({ clientDist: dist });
  });

  test('GET / serves index.html with the strict CSP and security headers', async () => {
    const res = await supertest(app).get('/').expect(200);
    expect(res.text).toContain('<div id="root">');
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  test('deep links fall back to index.html (client-side routing)', async () => {
    const res = await supertest(app).get('/shop?era=vintage').expect(200);
    expect(res.text).toContain('<div id="root">');
    await supertest(app).get('/orders/KV-ABCDEFGHJK').expect(200);
  });

  test('hashed assets are served with long-lived immutable caching', async () => {
    const res = await supertest(app).get('/assets/index-abc123.js').expect(200);
    expect(res.headers['cache-control']).toMatch(/immutable/);
  });

  test('unknown /api and /uploads paths stay JSON 404s, never the HTML page', async () => {
    const api = await supertest(app).get('/api/nope').expect(404);
    expect(api.body).toEqual({ error: 'Not found' });
    const up = await supertest(app).get('/uploads/products/missing.png').expect(404);
    expect(up.headers['content-type']).toMatch(/json/);
  });

  test('missing asset files are 404, not index.html', async () => {
    await supertest(app).get('/assets/missing.js').expect(404);
  });

  test('dotfiles and path traversal are refused', async () => {
    const dot = await supertest(app).get('/.secret');
    expect(dot.text).not.toContain('nope');
    const trav = await supertest(app).get('/%2e%2e/%2e%2e/.env');
    expect(trav.text).not.toMatch(/SESSION_SECRET|DATA_ENCRYPTION_KEY/);
  });

  test('non-GET requests are not answered with the page', async () => {
    const res = await supertest(app).post('/shop').send({});
    expect(res.status).not.toBe(200);
  });
});

describe('without a built client (development)', () => {
  test('page paths are plain 404s: Vite serves the client in development', async () => {
    const res = await supertest(createApp()).get('/shop').expect(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});
