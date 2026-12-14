'use strict';

// Task 2: security building blocks tested in isolation: logger, detector,
// requireAuth / requireRole, rate limiters, HTTP->HTTPS redirect, cert loading.

const path = require('path');
const os = require('os');
const express = require('express');
const supertest = require('supertest');
const { resetDb, createUser } = require('./helpers');
const { pool } = require('../src/db/pool');
const { logEvent } = require('../src/security/logger');
const detector = require('../src/security/detector');
const { requireAuth, requireRole } = require('../src/middleware/auth');
const { loginLimiter, registerLimiter, globalLimiter } = require('../src/middleware/rateLimits');
const { createRedirectApp, loadCerts, listen } = require('../src/server');

beforeAll(async () => {
  await resetDb();
});

afterAll(async () => {
  await pool.end();
});

async function lastLog(type) {
  const [rows] = await pool.execute(
    'SELECT * FROM security_logs WHERE event_type = ? ORDER BY id DESC LIMIT 1',
    [type]
  );
  return rows[0];
}

/** Minimal app with a fake session object so the guards can be tested alone. */
function appWithSession(sessionData, ...guards) {
  const state = {};
  const app = express();
  app.use((req, res, next) => {
    req.session = {
      ...sessionData,
      destroy(cb) {
        state.destroyed = true;
        if (cb) cb();
      },
    };
    next();
  });
  app.get('/x', ...guards, (req, res) => res.json({ user: req.user }));
  return { app, state };
}

describe('logger', () => {
  const fakeReq = { ip: '203.0.113.7', get: (h) => (h === 'user-agent' ? 'jest-agent' : undefined) };

  test('writes type, severity, ip, user agent and details', async () => {
    await logEvent({ type: 'TEST_EVENT', severity: 'warning', req: fakeReq, details: { path: '/api/x' } });
    const row = await lastLog('TEST_EVENT');
    expect(row.severity).toBe('warning');
    expect(row.ip).toBe('203.0.113.7');
    expect(row.user_agent).toBe('jest-agent');
    expect(JSON.parse(row.details)).toEqual({ path: '/api/x' });
  });

  test('userId omitted -> the logged-in user; userId: null -> nobody (not the session user)', async () => {
    const [r] = await pool.execute(
      "INSERT INTO users (email, password_hash, full_name) VALUES ('owner.test@kitvault.test', 'x', 'Owner')"
    );
    const sessionReq = { ...fakeReq, session: { userId: r.insertId } };
    await logEvent({ type: 'TEST_OWNER_DEFAULT', req: sessionReq });
    expect((await lastLog('TEST_OWNER_DEFAULT')).user_id).toBe(r.insertId);
    // A failed login for an UNKNOWN email typed in a logged-in browser belongs to no account:
    // filing it under the session user would let detector rule 1 flag the wrong person.
    await logEvent({ type: 'TEST_OWNER_NONE', req: sessionReq, userId: null });
    expect((await lastLog('TEST_OWNER_NONE')).user_id).toBeNull();
  });

  test('never stores passwords, tokens, card data or session ids', async () => {
    const secrets = {
      password: 'Hunter#2Secret!',
      newPassword: 'Another#Secret9',
      csrfToken: 'tok-abc-123',
      token: 'raw-verify-token',
      cardNumber: '4242424242424242',
      cvv: '123',
      sessionId: 'sess-xyz',
      sid: 'sid-xyz',
      cookie: 'kv.sid=s%3Aabc',
      nested: { authorization: 'Bearer zzz', apiKey: 'k-1', secret: 's-1' },
      note: 'paid with 4000000000000002 today',
      email: 'buyer@x.test',
    };
    await logEvent({ type: 'REDACT_TEST', req: fakeReq, details: secrets });
    const raw = (await lastLog('REDACT_TEST')).details;
    for (const value of [
      'Hunter#2Secret!', 'Another#Secret9', 'tok-abc-123', 'raw-verify-token', '4242424242424242',
      'sess-xyz', 'sid-xyz', 's%3Aabc', 'Bearer zzz', 'k-1', 's-1', '4000000000000002',
    ]) {
      expect(raw).not.toContain(value);
    }
    expect(raw).not.toMatch(/"cvv":"123"/);
    // Non-sensitive context is kept, so the log stays useful.
    expect(JSON.parse(raw).email).toBe('buyer@x.test');
  });

  test('uses the session user when no userId is given', async () => {
    const { id } = await createUser({ email: 'logger-user@x.test', password: 'Vintage#Kit2017' });
    await logEvent({ type: 'SESSION_USER_TEST', req: { ...fakeReq, session: { userId: id } } });
    expect((await lastLog('SESSION_USER_TEST')).user_id).toBe(id);
  });

  test('passes every event to the detector', async () => {
    const seen = [];
    const rule = async (evt) => seen.push(evt.type);
    detector.rules.push(rule);
    try {
      await logEvent({ type: 'DETECTOR_TEST', req: fakeReq });
    } finally {
      detector.rules.splice(detector.rules.indexOf(rule), 1);
    }
    expect(seen).toEqual(['DETECTOR_TEST']);
  });

  test('a failing detector rule does not break logging', async () => {
    const rule = async () => {
      throw new Error('boom');
    };
    detector.rules.push(rule);
    try {
      await expect(logEvent({ type: 'DETECTOR_FAIL_TEST', req: fakeReq })).resolves.toBeUndefined();
    } finally {
      detector.rules.splice(detector.rules.indexOf(rule), 1);
    }
    expect(await lastLog('DETECTOR_FAIL_TEST')).toBeDefined();
  });
});

describe('requireAuth / requireRole', () => {
  let activeUser;
  let inactiveUser;
  let admin;

  beforeAll(async () => {
    activeUser = await createUser({ email: 'active@x.test', password: 'Vintage#Kit2017' });
    inactiveUser = await createUser({ email: 'inactive@x.test', password: 'Vintage#Kit2017' });
    await pool.execute('UPDATE users SET is_active = 0 WHERE id = ?', [inactiveUser.id]);
    admin = await createUser({ email: 'boss@x.test', password: 'Vintage#Kit2017', role: 'admin' });
  });

  test('no session user -> 401', async () => {
    const { app } = appWithSession({}, requireAuth);
    const res = await supertest(app).get('/x');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Authentication required' });
  });

  test('active user -> req.user is {id, email, role}', async () => {
    const { app } = appWithSession({ userId: activeUser.id }, requireAuth);
    const res = await supertest(app).get('/x');
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: activeUser.id, email: 'active@x.test', role: 'user' });
  });

  test('deactivated user -> 401 and the session is destroyed', async () => {
    const { app, state } = appWithSession({ userId: inactiveUser.id }, requireAuth);
    const res = await supertest(app).get('/x');
    expect(res.status).toBe(401);
    expect(state.destroyed).toBe(true);
  });

  test('session pointing at a deleted user -> 401 and the session is destroyed', async () => {
    const { app, state } = appWithSession({ userId: 999999 }, requireAuth);
    const res = await supertest(app).get('/x');
    expect(res.status).toBe(401);
    expect(state.destroyed).toBe(true);
  });

  test('user on an admin route -> 403 and ACCESS_DENIED log', async () => {
    const { app } = appWithSession({ userId: activeUser.id }, requireAuth, requireRole('admin'));
    const res = await supertest(app).get('/x');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
    const row = await lastLog('ACCESS_DENIED');
    expect(row.user_id).toBe(activeUser.id);
    expect(row.severity).toBe('warning');
  });

  test('admin on an admin route -> 200', async () => {
    const { app } = appWithSession({ userId: admin.id }, requireAuth, requireRole('admin'));
    const res = await supertest(app).get('/x');
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('admin');
  });
});

describe('rate limiters', () => {
  function limitedApp(limiter, status = 200) {
    const app = express();
    app.use(express.json());
    app.post('/x', limiter, (req, res) => res.status(status).json({ ok: status < 400 }));
    return app;
  }

  test('login: 5 FAILED attempts per IP+email per 15 min, then 429 and RATE_LIMITED log', async () => {
    // The stand-in handler answers 401 like a wrong password (successful logins are not counted).
    const app = limitedApp(loginLimiter, 401);
    for (let i = 0; i < 5; i += 1) {
      await supertest(app).post('/x').send({ email: 'victim@x.test' }).expect(401);
    }
    const res = await supertest(app).post('/x').send({ email: 'victim@x.test' });
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: 'Too many requests, please try again later' });
    expect(res.headers['ratelimit-policy']).toBe('5;w=900');
    const row = await lastLog('RATE_LIMITED');
    expect(row.severity).toBe('warning');
    expect(JSON.parse(row.details).limiter).toBe('login');
    // Key includes the email (case-insensitive): another account from the same IP is not blocked (its attempt reaches the handler)...
    await supertest(app).post('/x').send({ email: 'other@x.test' }).expect(401);
    // ...but changing case does not get around the limit.
    await supertest(app).post('/x').send({ email: 'VICTIM@x.test' }).expect(429);
  });

  test('register: 5 per hour per IP', async () => {
    const res = await supertest(limitedApp(registerLimiter)).post('/x').send({});
    expect(res.headers['ratelimit-policy']).toBe('5;w=3600');
  });

  test('global: 300 per 15 min per IP', async () => {
    const res = await supertest(limitedApp(globalLimiter)).post('/x').send({});
    expect(res.headers['ratelimit-policy']).toBe('300;w=900');
  });
});

describe('server bootstrap', () => {
  // The HTTPS origin comes from APP_URL in .env (default https://localhost:8443), so these tests
  // also pass on a machine where the port was changed because 8443 was busy.
  const ORIGIN = new URL(require('../src/config').appUrl).origin;

  test('HTTP app 301-redirects to the HTTPS origin, keeping path and query', async () => {
    const res = await supertest(createRedirectApp()).get('/api/health?x=1');
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe(`${ORIGIN}/api/health?x=1`);
  });

  test('the redirect ignores the Host header (no open redirect)', async () => {
    const res = await supertest(createRedirectApp()).get('/login').set('Host', 'evil.example');
    expect(res.headers.location).toBe(`${ORIGIN}/login`);
    expect(res.headers.location).not.toContain('evil.example');
  });

  test('a protocol-relative path cannot redirect off-site', async () => {
    const res = await supertest(createRedirectApp()).get('//evil.example/x');
    expect(res.headers.location).toBe(`${ORIGIN}/evil.example/x`);
  });

  test('a busy port gives a clear message naming the port and its .env setting', async () => {
    const net = require('net');
    const http = require('http');
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(0, resolve));
    const busyPort = blocker.address().port;
    try {
      await expect(listen(http.createServer(), busyPort, 'HTTP_PORT')).rejects.toThrow(
        new RegExp(`port ${busyPort} is already in use.*HTTP_PORT`, 's')
      );
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });

  test('missing certificates give a clear message naming the cert script', () => {
    const empty = path.join(os.tmpdir(), `kv-no-certs-${process.pid}`);
    expect(() => loadCerts(empty)).toThrow(/npm run cert/);
  });
});
