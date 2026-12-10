'use strict';

// Task 2: the app skeleton over a REAL HTTPS server: security headers, CSRF,
// body size limit, session cookie flags, idle and absolute session lifetime.

const { resetDb, startServer } = require('./helpers');
const { pool } = require('../src/db/pool');

const EXACT_CSP =
  "default-src 'self';script-src 'self';style-src 'self';img-src 'self' data:;" +
  "object-src 'none';frame-ancestors 'none';base-uri 'self';form-action 'self'";

let srv;

beforeAll(async () => {
  await resetDb();
  srv = await startServer();
});

afterAll(async () => {
  await srv.close();
  await pool.end();
});

/** Reads the session id out of a signed kv.sid cookie value ("s:<id>.<signature>"). */
function sidFromSetCookie(setCookie) {
  const cookie = setCookie.find((c) => c.startsWith('kv.sid='));
  const value = decodeURIComponent(cookie.split(';')[0].slice('kv.sid='.length));
  return value.slice(2, value.lastIndexOf('.'));
}

async function logRows(type) {
  const [rows] = await pool.execute('SELECT * FROM security_logs WHERE event_type = ? ORDER BY id', [type]);
  return rows;
}

describe('health and security headers', () => {
  test('GET /api/health returns 200', async () => {
    const res = await srv.agent().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  test('responses carry the exact CSP, DENY framing, HSTS and nosniff, and no X-Powered-By', async () => {
    const res = await srv.agent().get('/api/health');
    expect(res.headers['content-security-policy']).toBe(EXACT_CSP);
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['strict-transport-security']).toMatch(/max-age=31536000/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  test('unknown API routes return JSON 404, not an HTML stack page', async () => {
    const res = await srv.agent().get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});

describe('CSRF', () => {
  test('POST without a token is rejected with 403 and logged as CSRF_REJECTED', async () => {
    const before = (await logRows('CSRF_REJECTED')).length;
    const res = await srv.agent().post('/api/health/echo').send({ message: 'hi' });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Invalid CSRF token' });
    const rows = await logRows('CSRF_REJECTED');
    expect(rows.length).toBe(before + 1);
    expect(rows[rows.length - 1].severity).toBe('warning');
  });

  test('POST with a wrong token of the same length is rejected', async () => {
    const a = srv.agent();
    const token = await a.csrf();
    const wrong = (token[0] === 'A' ? 'B' : 'A') + token.slice(1);
    const res = await a.post('/api/health/echo').set('X-CSRF-Token', wrong).send({ message: 'hi' });
    expect(res.status).toBe(403);
  });

  test('a token from another session is rejected', async () => {
    const victim = srv.agent();
    const attacker = srv.agent();
    const victimToken = await victim.csrf();
    await attacker.csrf();
    const res = await attacker.post('/api/health/echo').set('X-CSRF-Token', victimToken).send({ message: 'hi' });
    expect(res.status).toBe(403);
  });

  test('POST with the session token succeeds', async () => {
    const a = srv.agent();
    await a.csrf();
    const res = await a.post('/api/health/echo').send({ message: 'hi' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'hi' });
  });

  test('the token is stable within a session', async () => {
    const a = srv.agent();
    const first = await a.csrf();
    const second = await a.csrf();
    expect(second).toBe(first);
  });
});

describe('request body limits and validation', () => {
  test('a 200kb JSON body is rejected with 413', async () => {
    const a = srv.agent();
    await a.csrf();
    const res = await a.post('/api/health/echo').send({ message: 'x'.repeat(200 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'Request body too large' });
  });

  test('malformed JSON returns 400 without leaking parser details', async () => {
    const a = srv.agent();
    await a.csrf();
    const res = await a.post('/api/health/echo').set('Content-Type', 'application/json').send('{"message":');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Malformed JSON' });
  });

  test('invalid input returns 400 with field errors and a VALIDATION_REJECTED log', async () => {
    const a = srv.agent();
    await a.csrf();
    const before = (await logRows('VALIDATION_REJECTED')).length;
    const res = await a.post('/api/health/echo').send({ message: 42 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(Object.keys(res.body.fields)).toEqual(['message']);
    expect((await logRows('VALIDATION_REJECTED')).length).toBe(before + 1);
  });

  test('unknown fields are stripped by validation', async () => {
    const a = srv.agent();
    await a.csrf();
    const res = await a.post('/api/health/echo').send({ message: 'hi', isAdmin: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'hi' });
  });
});

describe('session cookie', () => {
  test('kv.sid is HttpOnly, Secure, SameSite=Strict, Path=/', async () => {
    const res = await srv.agent().get('/api/csrf-token');
    const cookie = res.headers['set-cookie'].find((c) => c.startsWith('kv.sid='));
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/;\s*HttpOnly/i);
    expect(cookie).toMatch(/;\s*Secure/i);
    expect(cookie).toMatch(/;\s*SameSite=Strict/i);
    expect(cookie).toMatch(/;\s*Path=\/(;|$)/);
  });

  test('anonymous requests that store nothing get no session cookie', async () => {
    const res = await srv.agent().get('/api/health');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  test('idle timeout is 30 minutes and rolls forward on each request', async () => {
    const a = srv.agent();
    const first = await a.get('/api/csrf-token');
    const expires = (r) => {
      const c = r.headers['set-cookie'].find((x) => x.startsWith('kv.sid='));
      return Date.parse(/Expires=([^;]+)/i.exec(c)[1]);
    };
    const thirtyMin = 30 * 60 * 1000;
    expect(Math.abs(expires(first) - (Date.now() + thirtyMin))).toBeLessThan(5000);
    // rolling: the next request re-issues the cookie with a fresh 30-minute expiry.
    const second = await a.get('/api/health');
    expect(second.headers['set-cookie']).toBeDefined();
    expect(expires(second)).toBeGreaterThanOrEqual(expires(first));
  });

  test('a session older than 8 hours is destroyed even if it was active', async () => {
    const a = srv.agent();
    const res = await a.get('/api/csrf-token');
    const oldToken = res.body.csrfToken;
    const sid = sidFromSetCookie(res.headers['set-cookie']);

    // Fake a session created 8h01m ago (still inside its idle window).
    const [[row]] = await pool.execute('SELECT data FROM sessions WHERE session_id = ?', [sid]);
    const data = JSON.parse(row.data);
    data.createdAt = Date.now() - (8 * 60 + 1) * 60 * 1000;
    await pool.execute('UPDATE sessions SET data = ? WHERE session_id = ?', [JSON.stringify(data), sid]);

    await a.get('/api/health').expect(200);

    const [rows] = await pool.execute('SELECT session_id FROM sessions WHERE session_id = ?', [sid]);
    expect(rows).toHaveLength(0);
    // The CSRF token bound to the dead session no longer works.
    const post = await a.post('/api/health/echo').set('X-CSRF-Token', oldToken).send({ message: 'hi' });
    expect(post.status).toBe(403);
  });

  test('a session younger than 8 hours survives', async () => {
    const a = srv.agent();
    const res = await a.get('/api/csrf-token');
    const sid = sidFromSetCookie(res.headers['set-cookie']);
    await a.get('/api/health').expect(200);
    const [rows] = await pool.execute('SELECT session_id FROM sessions WHERE session_id = ?', [sid]);
    expect(rows).toHaveLength(1);
  });
});
