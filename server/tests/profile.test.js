'use strict';

// Task 7: profile management and password change (spec §6 users/addresses, §7.2, §7.3,
// Review Focus 2: Arabic text survives encrypt -> DB -> decrypt).

const { ipKeyGenerator } = require('express-rate-limit');
const { resetDb, startServer, createUser, login } = require('./helpers');
const { pool } = require('../src/db/pool');
const { globalLimiter, loginLimiter } = require('../src/middleware/rateLimits');

const PW = 'Vintage#Kit2017';
const NEW_PW = 'Golden#Era1998';
let srv;
let seq = 0;

async function member() {
  seq += 1;
  const email = `member${seq}@kitvault.test`;
  const { id } = await createUser({ email, password: PW, fullName: 'Member' });
  const agent = srv.agent();
  expect((await login(agent, email, PW)).status).toBe(200);
  return { agent, id, email };
}

async function userRow(id) {
  const [[u]] = await pool.execute('SELECT * FROM users WHERE id = ?', [id]);
  return u;
}

beforeAll(async () => {
  await resetDb();
  srv = await startServer();
});

afterAll(async () => {
  await srv.close();
  await pool.end();
});

beforeEach(async () => {
  await globalLimiter.resetKey(ipKeyGenerator('127.0.0.1'));
  for (let i = 1; i <= seq + 1; i += 1) await loginLimiter.resetKey(`${ipKeyGenerator('127.0.0.1')}|member${i}@kitvault.test`);
});

describe('GET/PUT /api/profile', () => {
  test('guest -> 401', async () => {
    await srv.agent().get('/api/profile').expect(401);
  });

  test('new account: email and name, no phone or address yet', async () => {
    const { agent, email } = await member();
    const res = await agent.get('/api/profile').expect(200);
    expect(res.body).toEqual({ email, fullName: 'Member', phone: null, address: null });
  });

  test('Arabic name and address round-trip; phone and address are ciphertext in the DB', async () => {
    const { agent, id } = await member();
    const update = {
      fullName: 'أحمد العبادي',
      phone: '+962 79 555 0101',
      address: { line1: 'شارع الملكة رانيا 45', city: 'عمّان ✓', country: 'الأردن', postal: '11941' },
    };
    const put = await agent.put('/api/profile').send(update).expect(200);
    expect(put.body).toMatchObject(update);
    const res = await agent.get('/api/profile').expect(200);
    expect(res.body).toMatchObject(update);

    const u = await userRow(id);
    expect(u.full_name).toBe('أحمد العبادي');
    expect(u.phone_enc).toMatch(/^v1:/);
    expect(u.phone_enc).not.toContain('555');
    const [[a]] = await pool.execute('SELECT * FROM addresses WHERE user_id = ?', [id]);
    expect(a.line1_enc).toMatch(/^v1:/);
    expect(a.city_enc).toMatch(/^v1:/);
    expect(a.postal_enc).toMatch(/^v1:/);
    expect(JSON.stringify(a)).not.toContain('رانيا');
  });

  test('second PUT updates the same address row; null phone/address clears them', async () => {
    const { agent, id } = await member();
    const address = { line1: 'A', city: 'Irbid', country: 'Jordan', postal: '' };
    await agent.put('/api/profile').send({ fullName: 'One', phone: '0790000000', address }).expect(200);
    await agent.put('/api/profile').send({ fullName: 'Two', phone: '0790000001', address: { ...address, city: 'Zarqa' } }).expect(200);
    const [rows] = await pool.execute('SELECT id FROM addresses WHERE user_id = ?', [id]);
    expect(rows).toHaveLength(1);
    expect((await agent.get('/api/profile').expect(200)).body).toMatchObject({ fullName: 'Two', address: { city: 'Zarqa', postal: null } });

    const cleared = await agent.put('/api/profile').send({ fullName: 'Two', phone: null, address: null }).expect(200);
    expect(cleared.body).toMatchObject({ phone: null, address: null });
    expect((await userRow(id)).phone_enc).toBeNull();
  });

  test('<script> in fullName is stored and returned as literal text (no 500)', async () => {
    const { agent, id } = await member();
    const xss = '<script>alert(1)</script>';
    const res = await agent.put('/api/profile').send({ fullName: xss }).expect(200);
    expect(res.body.fullName).toBe(xss);
    expect((await userRow(id)).full_name).toBe(xss);
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  test('email and role cannot be changed through the profile (mass assignment)', async () => {
    const { agent, id, email } = await member();
    await agent.put('/api/profile').send({ fullName: 'Sneaky', email: 'boss@kitvault.test', role: 'admin', is_active: 1 }).expect(200);
    const u = await userRow(id);
    expect(u.email).toBe(email);
    expect(u.role).toBe('user');
  });

  test.each([
    ['empty name', { fullName: '' }],
    ['name too long', { fullName: 'x'.repeat(101) }],
    ['phone letters', { fullName: 'A', phone: 'abc' }],
    ['address without city', { fullName: 'A', address: { line1: 'x', country: 'Jordan' } }],
  ])('%s -> 400', async (_, body) => {
    const { agent } = await member();
    await agent.put('/api/profile').send(body).expect(400);
  });
});

describe('POST /api/profile/password', () => {
  test('wrong current password -> 400, password unchanged', async () => {
    const { agent, id } = await member();
    const before = (await userRow(id)).password_hash;
    const res = await agent.post('/api/profile/password').send({ currentPassword: 'Wrong#Pass2026', newPassword: NEW_PW }).expect(400);
    expect(res.body.fields).toHaveProperty('currentPassword');
    expect((await userRow(id)).password_hash).toBe(before);
  });

  test('weak new password -> 400 with policy errors', async () => {
    const { agent } = await member();
    const res = await agent.post('/api/profile/password').send({ currentPassword: PW, newPassword: 'password1' }).expect(400);
    expect(res.body.fields).toHaveProperty('newPassword');
  });

  test('new password equal to the current one -> 400', async () => {
    const { agent } = await member();
    await agent.post('/api/profile/password').send({ currentPassword: PW, newPassword: PW }).expect(400);
  });

  test('success: other sessions die, this one continues on a new id, PASSWORD_CHANGED logged, new password works', async () => {
    const { agent, id, email } = await member();
    const other = srv.agent();
    expect((await login(other, email, PW)).status).toBe(200);
    await other.get('/api/profile').expect(200);
    const sessionsOf = async () => (await pool.execute("SELECT session_id FROM sessions WHERE JSON_EXTRACT(data, '$.userId') = ?", [id]))[0].map((r) => r.session_id);
    const before = await sessionsOf();
    expect(before).toHaveLength(2);

    const res = await agent.post('/api/profile/password').send({ currentPassword: PW, newPassword: NEW_PW }).expect(200);
    // regenerate() killed the old CSRF token; a fresh one comes back (like login).
    expect(res.body.csrfToken).toEqual(expect.any(String));
    // A new session id is issued for this browser.
    expect((res.headers['set-cookie'] || []).join(';')).toContain('kv.sid=');
    agent.set('X-CSRF-Token', res.body.csrfToken);

    await other.get('/api/profile').expect(401);
    await agent.get('/api/profile').expect(200);
    await agent.put('/api/profile').send({ fullName: 'Still here' }).expect(200);
    // Exactly one session of this user is left in the store: the regenerated one.
    // ... and it is a NEW id (session fixation defence), not one of the old two.
    const after = await sessionsOf();
    expect(after).toHaveLength(1);
    expect(before).not.toContain(after[0]);

    expect((await userRow(id)).password_hash).toMatch(/^\$2b\$12\$/);
    const [logs] = await pool.execute("SELECT * FROM security_logs WHERE event_type = 'PASSWORD_CHANGED' AND user_id = ?", [id]);
    expect(logs).toHaveLength(1);
    expect(logs[0].details).not.toContain(NEW_PW);

    expect((await login(srv.agent(), email, PW)).status).toBe(401);
    expect((await login(srv.agent(), email, NEW_PW)).status).toBe(200);
  });

  test("another user's sessions are not touched", async () => {
    const a = await member();
    const b = await member();
    await a.agent.post('/api/profile/password').send({ currentPassword: PW, newPassword: NEW_PW }).expect(200);
    await b.agent.get('/api/profile').expect(200);
  });

  test('guest -> 401', async () => {
    const guest = srv.agent();
    await guest.csrf();
    await guest.post('/api/profile/password').send({ currentPassword: PW, newPassword: NEW_PW }).expect(401);
  });
});
