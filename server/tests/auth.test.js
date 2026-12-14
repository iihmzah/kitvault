'use strict';

// Task 3: registration, email verification, login, logout, lockout, rate limiting and the
// login-related suspicious-activity detector rules (spec §7.2, §7.3, §7.7, §7.10).

const crypto = require('crypto');
const { ipKeyGenerator } = require('express-rate-limit');
const { resetDb, startServer, createUser, login } = require('./helpers');
const { pool } = require('../src/db/pool');
const { loginLimiter, registerLimiter, globalLimiter } = require('../src/middleware/rateLimits');
const { logEvent } = require('../src/security/logger');

const GOOD_PW = 'Vintage#Kit2017';
const GENERIC = { error: 'Invalid email or password' };
// The test server listens on 127.0.0.1, so every request comes from this IP.
const TEST_IP = '127.0.0.1';

let srv;
const usedEmails = new Set();

beforeAll(async () => {
  await resetDb();
  srv = await startServer();
});

afterAll(async () => {
  await srv.close();
  await pool.end();
});

// Each test starts with empty security logs (the detector looks at recent logs) and fresh
// rate-limit counters, so tests cannot trip each other's limits or detector rules.
beforeEach(async () => {
  await pool.execute('DELETE FROM security_logs');
  for (const email of usedEmails) await loginLimiter.resetKey(`${ipKeyGenerator(TEST_IP)}|${email}`);
  await registerLimiter.resetKey(ipKeyGenerator(TEST_IP));
  await globalLimiter.resetKey(ipKeyGenerator(TEST_IP));
});

let counter = 0;
/** A fresh, unique email for each test (and remembered so its limiter key is reset). */
function email(prefix = 'fan') {
  counter += 1;
  const e = `${prefix}${counter}@kitvault.test`;
  usedEmails.add(e);
  return e;
}

async function userRow(mail) {
  const [rows] = await pool.execute('SELECT * FROM users WHERE email = ?', [mail]);
  return rows[0];
}

async function logs(type) {
  const [rows] = await pool.execute('SELECT * FROM security_logs WHERE event_type = ? ORDER BY id', [type]);
  return rows.map((r) => ({ ...r, details: JSON.parse(r.details) }));
}

async function outboxFor(mail) {
  const [rows] = await pool.execute('SELECT * FROM mail_outbox WHERE to_email = ? ORDER BY id', [mail]);
  return rows;
}

function tokenFromMail(mail) {
  const m = /token=([A-Za-z0-9_-]{43})/.exec(mail.body_html);
  return m && m[1];
}

/** Reads the session id out of a signed kv.sid Set-Cookie header ("s:<id>.<signature>"). */
function sidFrom(res) {
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('kv.sid='));
  if (!cookie) return null;
  const value = decodeURIComponent(cookie.split(';')[0].slice('kv.sid='.length));
  return value.slice(2, value.lastIndexOf('.'));
}

async function sessionRow(sid) {
  const [rows] = await pool.execute('SELECT * FROM sessions WHERE session_id = ?', [sid]);
  return rows[0];
}

async function register(agent, body) {
  if (!agent.csrfToken) await agent.csrf();
  return agent.post('/api/auth/register').send(body);
}

/** Awaits a request and asserts its status (the helpers are async, so .expect() is not available). */
async function status(promise, code) {
  const res = await promise;
  expect(res.status).toBe(code);
  return res;
}

/** Fake request for calling logEvent directly (as the login route would). */
function fakeReq(ip) {
  return { ip, get: () => 'jest', session: {} };
}

// ---------------------------------------------------------------------------
describe('register', () => {
  test('weak password -> 400 with the policy errors, no account created', async () => {
    const mail = email();
    const res = await register(srv.agent(), { email: mail, password: 'alllowercase1!', fullName: 'Weak' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.fields.password).toMatch(/upper-case/);
    expect(await userRow(mail)).toBeUndefined();
  });

  test('password containing the email name is rejected', async () => {
    const res = await register(srv.agent(), {
      email: 'ahmad@kitvault.test',
      password: 'ahmad.Strong#2026',
      fullName: 'Ahmad',
    });
    expect(res.status).toBe(400);
    expect(res.body.fields.password).toMatch(/email name/);
  });

  test('success -> 201, bcrypt cost-12 hash, unverified, verify mail in outbox', async () => {
    const mail = email();
    const res = await register(srv.agent(), { email: mail.toUpperCase(), password: GOOD_PW, fullName: 'Lina Haddad' });
    expect(res.status).toBe(201);
    expect(typeof res.body.message).toBe('string');

    // Email stored lower-cased so "A@x" and "a@x" cannot become two accounts.
    const user = await userRow(mail);
    expect(user.password_hash).toMatch(/^\$2b\$12\$/);
    expect(user.password_hash).not.toContain(GOOD_PW);
    expect(user.is_verified).toBe(0);
    expect(user.role).toBe('user');

    const mails = await outboxFor(mail);
    expect(mails).toHaveLength(1);
    expect(tokenFromMail(mails[0])).toBeTruthy();
  });

  test('only the SHA-256 of the 32-byte token is stored, expiring in 24 h', async () => {
    const mail = email();
    await status(register(srv.agent(), { email: mail, password: GOOD_PW, fullName: 'Token Check' }), 201);
    const raw = tokenFromMail((await outboxFor(mail))[0]);
    // 43 base64url chars = 32 random bytes.
    expect(Buffer.from(raw, 'base64url')).toHaveLength(32);

    const user = await userRow(mail);
    const [tokens] = await pool.execute('SELECT * FROM email_tokens WHERE user_id = ?', [user.id]);
    expect(tokens).toHaveLength(1);
    expect(tokens[0].token_hash).toBe(crypto.createHash('sha256').update(raw).digest('hex'));
    expect(tokens[0].token_hash).not.toContain(raw);
    expect(tokens[0].used_at).toBeNull();
    const hours = (tokens[0].expires_at.getTime() - Date.now()) / 3600e3;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24.01);
  });

  test('duplicate of a VERIFIED account -> same 201 message, nothing sent, account untouched', async () => {
    const mail = email();
    const first = await register(srv.agent(), { email: mail, password: GOOD_PW, fullName: 'Original' });
    await pool.execute('UPDATE users SET is_verified = 1 WHERE email = ?', [mail]);
    const before = await userRow(mail);

    const second = await register(srv.agent(), { email: mail, password: 'Other#Secret2026', fullName: 'Attacker' });
    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);

    expect(await outboxFor(mail)).toHaveLength(1);
    const after = await userRow(mail);
    expect(after.password_hash).toBe(before.password_hash);
    expect(after.full_name).toBe('Original');
  });

  test('duplicate of an UNVERIFIED account -> same 201, a fresh link to the owner; password and name untouched', async () => {
    const mail = email();
    const first = await register(srv.agent(), { email: mail, password: GOOD_PW, fullName: 'Original' });
    // The first link expired (the owner came back after 24 h).
    await pool.execute(
      "UPDATE email_tokens t JOIN users u ON u.id = t.user_id SET t.expires_at = NOW() - INTERVAL 1 HOUR WHERE u.email = ?",
      [mail]
    );
    const before = await userRow(mail);

    const second = await register(srv.agent(), { email: mail, password: 'Other#Secret2026', fullName: 'Someone Else' });
    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);

    const mails = await outboxFor(mail);
    expect(mails).toHaveLength(2);
    // The stranger's typed name never reaches the owner's inbox.
    expect(mails[1].body_html).not.toContain('Someone Else');
    const after = await userRow(mail);
    expect(after.password_hash).toBe(before.password_hash);
    expect(after.full_name).toBe('Original');
    // The new link works, and the account then logs in with the ORIGINAL password only.
    await status(srv.agent().get('/api/auth/verify').query({ token: tokenFromMail(mails[1]) }), 200);
    expect((await login(srv.agent(), mail, GOOD_PW)).status).toBe(200);
    expect((await login(srv.agent(), mail, 'Other#Secret2026')).status).toBe(401);
  });

  test('a fresh link replaces older unused ones (only the newest link works)', async () => {
    const mail = email();
    await register(srv.agent(), { email: mail, password: GOOD_PW, fullName: 'Original' });
    await register(srv.agent(), { email: mail, password: GOOD_PW, fullName: 'Original' });
    const [oldMail, newMail] = await outboxFor(mail);
    await status(srv.agent().get('/api/auth/verify').query({ token: tokenFromMail(oldMail) }), 400);
    await status(srv.agent().get('/api/auth/verify').query({ token: tokenFromMail(newMail) }), 200);
  });

  test('extra fields such as role are ignored (no mass assignment)', async () => {
    const mail = email();
    await status(register(srv.agent(), { email: mail, password: GOOD_PW, fullName: 'Sneaky', role: 'admin', is_verified: 1 }), 201);
    const user = await userRow(mail);
    expect(user.role).toBe('user');
    expect(user.is_verified).toBe(0);
  });

  test('invalid email -> 400', async () => {
    const res = await register(srv.agent(), { email: 'not-an-email', password: GOOD_PW, fullName: 'X' });
    expect(res.status).toBe(400);
    expect(res.body.fields.email).toBeTruthy();
  });

  test('register limit: 5 per hour per IP, the 6th -> 429', async () => {
    const a = srv.agent();
    for (let i = 0; i < 5; i += 1) {
      const res = await register(a, { email: email('lim'), password: GOOD_PW, fullName: 'Limit' });
      expect(res.status).toBe(201);
    }
    const res = await register(a, { email: email('lim'), password: GOOD_PW, fullName: 'Limit' });
    expect(res.status).toBe(429);
  });
});

// ---------------------------------------------------------------------------
describe('email verification', () => {
  async function registered() {
    const mail = email();
    await status(register(srv.agent(), { email: mail, password: GOOD_PW, fullName: 'Verify Me' }), 201);
    return { mail, token: tokenFromMail((await outboxFor(mail))[0]) };
  }

  test('token from the email verifies the account; reusing it -> 400', async () => {
    const { mail, token } = await registered();
    const ok = await srv.agent().get('/api/auth/verify').query({ token });
    expect(ok.status).toBe(200);
    expect((await userRow(mail)).is_verified).toBe(1);

    const again = await srv.agent().get('/api/auth/verify').query({ token });
    expect(again.status).toBe(400);
  });

  test('expired token -> 400 and the account stays unverified', async () => {
    const { mail, token } = await registered();
    await pool.execute('UPDATE email_tokens SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE user_id = ?', [
      (await userRow(mail)).id,
    ]);
    const res = await srv.agent().get('/api/auth/verify').query({ token });
    expect(res.status).toBe(400);
    expect((await userRow(mail)).is_verified).toBe(0);
  });

  test('unknown or malformed token -> 400', async () => {
    const random = crypto.randomBytes(32).toString('base64url');
    expect((await srv.agent().get('/api/auth/verify').query({ token: random })).status).toBe(400);
    expect((await srv.agent().get('/api/auth/verify').query({ token: "' OR 1=1 -- " })).status).toBe(400);
    expect((await srv.agent().get('/api/auth/verify')).status).toBe(400);
  });

  test('the stored hash itself does not work as a token', async () => {
    const { mail } = await registered();
    const [[tok]] = await pool.execute('SELECT token_hash FROM email_tokens WHERE user_id = ?', [(await userRow(mail)).id]);
    const res = await srv.agent().get('/api/auth/verify').query({ token: tok.token_hash });
    expect(res.status).toBe(400);
    expect((await userRow(mail)).is_verified).toBe(0);
  });

  test('unverified user with the correct password -> 403 "Please verify your email"', async () => {
    const { mail } = await registered();
    const res = await login(srv.agent(), mail, GOOD_PW);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Please verify your email' });
  });

  test('unverified user with a WRONG password gets the generic 401 (no state leak)', async () => {
    const { mail } = await registered();
    const res = await login(srv.agent(), mail, 'Wrong#Password99');
    expect(res.status).toBe(401);
    expect(res.body).toEqual(GENERIC);
  });
});

// ---------------------------------------------------------------------------
describe('login', () => {
  test('wrong password and unknown email return the identical generic 401', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    const wrong = await login(srv.agent(), mail, 'Wrong#Password99');
    const unknown = await login(srv.agent(), email('ghost'), 'Wrong#Password99');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(GENERIC);
    expect(unknown.body).toEqual(GENERIC);
  });

  test('unknown email still pays the bcrypt cost (timing does not reveal accounts)', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    const time = async (m) => {
      const a = srv.agent();
      await a.csrf();
      const t = process.hrtime.bigint();
      await a.post('/api/auth/login').send({ email: m, password: 'Wrong#Password99' });
      return Number(process.hrtime.bigint() - t) / 1e6;
    };
    const known = await time(mail);
    const unknown = await time(email('ghost'));
    // A bcrypt cost-12 compare is ~100+ ms; skipping it would make the unknown case ~50x faster.
    expect(unknown).toBeGreaterThan(known * 0.5);
  });

  test('success -> 200 with the public user fields only', async () => {
    const mail = email();
    const { id } = await createUser({ email: mail, password: GOOD_PW, fullName: 'Omar Fan' });
    const res = await login(srv.agent(), mail.toUpperCase(), GOOD_PW);
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id, email: mail, fullName: 'Omar Fan', role: 'user' });
    expect(JSON.stringify(res.body)).not.toMatch(/\$2b\$/);
  });

  test('success regenerates the session id and deletes the old session row', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    const a = srv.agent();
    const pre = await a.get('/api/csrf-token');
    const oldSid = sidFrom(pre);
    a.set('X-CSRF-Token', pre.body.csrfToken);
    a.csrfToken = pre.body.csrfToken;
    expect(await sessionRow(oldSid)).toBeTruthy();

    const res = await a.post('/api/auth/login').send({ email: mail, password: GOOD_PW }).expect(200);
    const newSid = sidFrom(res);
    expect(newSid).toBeTruthy();
    expect(newSid).not.toBe(oldSid);
    // Session fixation: a session id the attacker planted before login is worthless after it.
    expect(await sessionRow(oldSid)).toBeUndefined();
  });

  test('the new session records a fresh start time (8 h absolute limit keeps working)', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    const a = srv.agent();
    const pre = await a.get('/api/csrf-token');
    a.csrfToken = pre.body.csrfToken;
    a.set('X-CSRF-Token', a.csrfToken);
    // Age the anonymous pre-login session to 7 h: the logged-in session must not inherit it.
    const oldSid = sidFrom(pre);
    const old = JSON.parse((await sessionRow(oldSid)).data);
    old.createdAt = Date.now() - 7 * 3600e3;
    await pool.execute('UPDATE sessions SET data = ? WHERE session_id = ?', [JSON.stringify(old), oldSid]);

    const res = await a.post('/api/auth/login').send({ email: mail, password: GOOD_PW });
    expect(res.status).toBe(200);
    const newSid = sidFrom(res);
    expect(newSid).not.toBe(oldSid);
    const data = JSON.parse((await sessionRow(newSid)).data);
    expect(typeof data.createdAt).toBe('number');
    expect(Date.now() - data.createdAt).toBeLessThan(60e3);
    // Without a start time the absolute-lifetime check fails closed and logs the user out.
    expect((await a.get('/api/auth/me')).status).toBe(200);
  });

  test('login issues a fresh CSRF token; the pre-login token no longer works', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    const a = srv.agent();
    const oldToken = await a.csrf();
    const res = await a.post('/api/auth/login').send({ email: mail, password: GOOD_PW }).expect(200);
    expect(typeof res.body.csrfToken).toBe('string');
    expect(res.body.csrfToken).not.toBe(oldToken);

    const rejected = await a.post('/api/auth/logout').set('X-CSRF-Token', oldToken);
    expect(rejected.status).toBe(403);
    const fresh = await a.get('/api/csrf-token');
    expect(fresh.body.csrfToken).toBe(res.body.csrfToken);
    await a.post('/api/auth/logout').set('X-CSRF-Token', res.body.csrfToken).expect(204);
  });

  test('success resets the failure counter and records last login time and IP', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    for (let i = 0; i < 3; i += 1) await status(login(srv.agent(), mail, 'Wrong#Password99'), 401);
    expect((await userRow(mail)).failed_login_count).toBe(3);

    await status(login(srv.agent(), mail, GOOD_PW), 200);
    const user = await userRow(mail);
    expect(user.failed_login_count).toBe(0);
    expect(user.locked_until).toBeNull();
    expect(Math.abs(user.last_login_at.getTime() - Date.now())).toBeLessThan(60e3);
    expect(user.last_login_ip).toMatch(/127\.0\.0\.1/);
    const [success] = await logs('LOGIN_SUCCESS');
    expect(success.user_id).toBe(user.id);
  });

  test('failures are counted CONSECUTIVELY: a success in between prevents the lock', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    for (let i = 0; i < 3; i += 1) await status(login(srv.agent(), mail, 'Wrong#Password99'), 401);
    await status(login(srv.agent(), mail, GOOD_PW), 200);
    await loginLimiter.resetKey(`${ipKeyGenerator(TEST_IP)}|${mail}`);
    for (let i = 0; i < 4; i += 1) await status(login(srv.agent(), mail, 'Wrong#Password99'), 401);
    expect((await userRow(mail)).locked_until).toBeNull();
  });

  test('SQL injection in the email never logs anyone in', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    for (const payload of ["' OR 1=1 -- ", `${mail}' -- `, "admin@kitvault.test' OR '1'='1"]) {
      const res = await login(srv.agent(), payload, 'anything');
      expect([400, 401]).toContain(res.status);
    }
    const res = await login(srv.agent(), mail, "' OR '1'='1");
    expect(res.status).toBe(401);
  });

  test('deactivated account cannot log in', async () => {
    const mail = email();
    const { id } = await createUser({ email: mail, password: GOOD_PW });
    await pool.execute('UPDATE users SET is_active = 0 WHERE id = ?', [id]);
    const res = await login(srv.agent(), mail, GOOD_PW);
    expect(res.status).toBe(403);
    expect(res.body.user).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe('lockout and rate limiting', () => {
  test('5 failures lock the account for 15 min; the 6th with the CORRECT password -> 423', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    for (let i = 0; i < 5; i += 1) {
      const res = await login(srv.agent(), mail, 'Wrong#Password99');
      expect(res.status).toBe(401);
      expect(res.body).toEqual(GENERIC);
    }
    const user = await userRow(mail);
    expect(user.locked_until).not.toBeNull();
    const minutes = (user.locked_until.getTime() - Date.now()) / 60e3;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15.05);

    const [locked] = await logs('ACCOUNT_LOCKED');
    expect(locked.user_id).toBe(user.id);
    expect(locked.severity).toBe('warning');

    // The IP+email rate limit (5 / 15 min) would answer 429 first. Reset it to show that the
    // account lock holds on its own, e.g. against an attacker who switches IP address.
    await loginLimiter.resetKey(`${ipKeyGenerator(TEST_IP)}|${mail}`);
    const a = srv.agent();
    const res = await login(a, mail, GOOD_PW);
    expect(res.status).toBe(423);
    expect(res.body).toEqual({ error: 'Account temporarily locked' });
    expect((await a.get('/api/auth/me')).status).toBe(401);
  });

  test('4 failures do not lock', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    for (let i = 0; i < 4; i += 1) await status(login(srv.agent(), mail, 'Wrong#Password99'), 401);
    expect((await userRow(mail)).locked_until).toBeNull();
    await status(login(srv.agent(), mail, GOOD_PW), 200);
  });

  test('after the lock expires the correct password works again', async () => {
    const mail = email();
    const { id } = await createUser({ email: mail, password: GOOD_PW });
    await pool.execute('UPDATE users SET locked_until = NOW() - INTERVAL 1 SECOND WHERE id = ?', [id]);
    const res = await login(srv.agent(), mail, GOOD_PW);
    expect(res.status).toBe(200);
    expect((await userRow(mail)).locked_until).toBeNull();
  });

  test('rate limit: the 6th attempt for one IP+email within 15 min -> 429', async () => {
    const mail = email('ghost');
    for (let i = 0; i < 5; i += 1) await status(login(srv.agent(), mail, 'Wrong#Password99'), 401);
    const res = await login(srv.agent(), mail, 'Wrong#Password99');
    expect(res.status).toBe(429);
    const [limited] = await logs('RATE_LIMITED');
    expect(limited.details.limiter).toBe('login');
  });

  test('successful logins do not use up the limit (a user may log in and out repeatedly)', async () => {
    const mail = email('regular');
    await createUser({ email: mail, password: GOOD_PW });
    for (let i = 0; i < 7; i += 1) await status(login(srv.agent(), mail, GOOD_PW), 200);
  });

  test('failures still count after successes: 5 failures -> the next attempt is 429', async () => {
    const mail = email('mixed');
    await createUser({ email: mail, password: GOOD_PW });
    await status(login(srv.agent(), mail, GOOD_PW), 200);
    for (let i = 0; i < 4; i += 1) await status(login(srv.agent(), mail, 'Wrong#Password99'), 401);
    // 5th failure locks the account (423 is not a success either) ...
    await login(srv.agent(), mail, 'Wrong#Password99');
    // ... and the 6th attempt is stopped by the rate limiter before it reaches the password check.
    expect((await login(srv.agent(), mail, GOOD_PW)).status).toBe(429);
  });
});

// ---------------------------------------------------------------------------
describe('detector rules 1 and 2', () => {
  test('rule 1: 5 failed logins for one account flag it, SUSPICIOUS_FLAGGED critical', async () => {
    const mail = email();
    const { id } = await createUser({ email: mail, password: GOOD_PW });
    for (let i = 0; i < 5; i += 1) await login(srv.agent(), mail, 'Wrong#Password99');

    const user = await userRow(mail);
    expect(user.is_flagged).toBe(1);
    expect(user.flag_reason).toMatch(/failed login/i);
    const flags = (await logs('SUSPICIOUS_FLAGGED')).filter((r) => r.details.rule === 'failed_logins');
    expect(flags).toHaveLength(1);
    expect(flags[0].user_id).toBe(id);
    expect(flags[0].severity).toBe('critical');
  });

  test('rule 1: 4 failures do not flag', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    for (let i = 0; i < 4; i += 1) await login(srv.agent(), mail, 'Wrong#Password99');
    expect((await userRow(mail)).is_flagged).toBe(0);
    expect(await logs('SUSPICIOUS_FLAGGED')).toHaveLength(0);
  });

  test('rule 1: an unverified user retrying the CORRECT password is not treated as brute force', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW, verified: false });
    for (let i = 0; i < 5; i += 1) await status(login(srv.agent(), mail, GOOD_PW), 403);
    expect((await userRow(mail)).is_flagged).toBe(0);
    expect(await logs('SUSPICIOUS_FLAGGED')).toHaveLength(0);
  });

  test('rule 1: a continuing burst does not flag the same user twice', async () => {
    const mail = email();
    const { id } = await createUser({ email: mail, password: GOOD_PW });
    for (let i = 0; i < 9; i += 1) {
      await logEvent({ type: 'LOGIN_FAILED', severity: 'warning', req: fakeReq('10.9.9.9'), userId: id, details: { email: mail, reason: 'bad_password' } });
    }
    const flags = (await logs('SUSPICIOUS_FLAGGED')).filter((r) => r.details.rule === 'failed_logins');
    expect(flags).toHaveLength(1);
  });

  test('rule 2: failures on 5 different emails from one IP -> credential_stuffing alert', async () => {
    const known = email();
    const { id } = await createUser({ email: known, password: GOOD_PW });
    await login(srv.agent(), known, 'Wrong#Password99');
    for (let i = 0; i < 4; i += 1) await login(srv.agent(), email('stuff'), 'Wrong#Password99');

    const alerts = (await logs('SUSPICIOUS_FLAGGED')).filter((r) => r.details.rule === 'credential_stuffing');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].severity).toBe('critical');
    expect(alerts[0].ip).toMatch(/127\.0\.0\.1/);
    expect(alerts[0].details.accounts).toBe(5);
    // The existing account that was targeted is flagged for the admin.
    const user = await userRow(known);
    expect(user.is_flagged).toBe(1);
    expect(user.flag_reason).toMatch(/credential stuffing/i);
    expect(user.id).toBe(id);
  });

  test('rule 2: 4 different emails do not alert', async () => {
    for (let i = 0; i < 4; i += 1) await login(srv.agent(), email('stuff'), 'Wrong#Password99');
    expect(await logs('SUSPICIOUS_FLAGGED')).toHaveLength(0);
  });

  test('rule 2: a continuing burst from the same IP alerts once and flags each user once', async () => {
    const victims = [];
    for (let i = 0; i < 7; i += 1) {
      const mail = email('victim');
      victims.push((await createUser({ email: mail, password: GOOD_PW })).id);
      await logEvent({ type: 'LOGIN_FAILED', severity: 'warning', req: fakeReq('10.7.7.7'), userId: victims[i], details: { email: mail, reason: 'bad_password' } });
    }
    // Extra failures for already-seen accounts in the same burst.
    await logEvent({ type: 'LOGIN_FAILED', severity: 'warning', req: fakeReq('10.7.7.7'), userId: victims[0], details: { email: 'x', reason: 'bad_password' } });
    const alerts = (await logs('SUSPICIOUS_FLAGGED')).filter((r) => r.details.rule === 'credential_stuffing');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].details.ip).toBe('10.7.7.7');
  });

  test('rule 2: different IPs are counted separately', async () => {
    for (let i = 0; i < 4; i += 1) {
      await logEvent({ type: 'LOGIN_FAILED', severity: 'warning', req: fakeReq('10.1.1.1'), details: { email: email('a'), reason: 'unknown_email' } });
      await logEvent({ type: 'LOGIN_FAILED', severity: 'warning', req: fakeReq('10.2.2.2'), details: { email: email('b'), reason: 'unknown_email' } });
    }
    expect(await logs('SUSPICIOUS_FLAGGED')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
describe('me and logout', () => {
  test('GET /me as a guest -> 401', async () => {
    expect((await srv.agent().get('/api/auth/me')).status).toBe(401);
  });

  test('GET /me after login -> the user', async () => {
    const mail = email();
    const { id } = await createUser({ email: mail, password: GOOD_PW, fullName: 'Me Myself' });
    const a = srv.agent();
    await status(login(a, mail, GOOD_PW), 200);
    const res = await a.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id, email: mail, fullName: 'Me Myself', role: 'user' });
  });

  test('logout -> 204, session row deleted, cookie cleared, /me -> 401, LOGOUT logged', async () => {
    const mail = email();
    const { id } = await createUser({ email: mail, password: GOOD_PW });
    const a = srv.agent();
    const res = await status(login(a, mail, GOOD_PW), 200);
    const sid = sidFrom(res);

    const out = await a.post('/api/auth/logout');
    expect(out.status).toBe(204);
    expect(await sessionRow(sid)).toBeUndefined();
    expect((out.headers['set-cookie'] || []).join(';')).toMatch(/kv\.sid=;/);
    expect((await a.get('/api/auth/me')).status).toBe(401);
    const [logout] = await logs('LOGOUT');
    expect(logout.user_id).toBe(id);
  });

  test('logout without the CSRF token -> 403 and the session survives', async () => {
    const mail = email();
    await createUser({ email: mail, password: GOOD_PW });
    const a = srv.agent();
    await status(login(a, mail, GOOD_PW), 200);
    const res = await a.post('/api/auth/logout').set('X-CSRF-Token', '');
    expect(res.status).toBe(403);
    a.set('X-CSRF-Token', a.csrfToken);
    expect((await a.get('/api/auth/me')).status).toBe(200);
  });
});
