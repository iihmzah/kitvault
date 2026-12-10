'use strict';

// Shared helpers for the server test suite.
// Modules from later tasks (app, password hashing) are required lazily inside the
// functions, so this file can be loaded before those modules exist.

const fs = require('fs');
const path = require('path');
const https = require('https');
const supertest = require('supertest');
const config = require('../src/config');
const { applySchema } = require('../scripts/db-init');
const { CERT_DIR } = require('./globalSetup');

/** Drops and recreates every table in the TEST database. */
async function resetDb() {
  // Safety net: never wipe anything except the test database.
  if (config.env !== 'test') {
    throw new Error('resetDb() may only run with NODE_ENV=test');
  }
  await applySchema(config.db.database);
}

/**
 * Starts the real app on an HTTPS server on a random free port.
 * agent() returns a supertest agent that keeps cookies between requests, with
 * certificate checks disabled for the self-signed test certificate.
 */
async function startServer() {
  const { createApp } = require('../src/app');
  const server = https.createServer(
    {
      key: fs.readFileSync(path.join(CERT_DIR, 'key.pem')),
      cert: fs.readFileSync(path.join(CERT_DIR, 'cert.pem')),
    },
    createApp()
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  function agent() {
    // HTTPS so the Secure session cookie is really sent back, as a browser would.
    const a = supertest.agent(server).disableTLSCerts();
    a.csrfToken = null;
    // Fetches a CSRF token for this agent's session and sends it on every later request.
    a.csrf = async () => {
      const res = await a.get('/api/csrf-token').expect(200);
      a.csrfToken = res.body.csrfToken;
      a.set('X-CSRF-Token', a.csrfToken);
      return a.csrfToken;
    };
    return a;
  }

  const close = () => new Promise((resolve) => server.close(resolve));
  return { server, agent, close };
}

/** Inserts a user directly into the test DB (bcrypt-hashed password). */
async function createUser({ email, password, role = 'user', verified = true, fullName = 'Test User' }) {
  const { hashPassword } = require('../src/security/password');
  const { pool } = require('../src/db/pool');
  const hash = await hashPassword(password);
  const [result] = await pool.execute(
    'INSERT INTO users (email, password_hash, full_name, role, is_verified) VALUES (?, ?, ?, ?, ?)',
    [email.toLowerCase(), hash, fullName, role, verified ? 1 : 0]
  );
  return { id: result.insertId };
}

/**
 * Logs an agent in (fetching a CSRF token first if needed). Returns the response.
 * Login issues a NEW CSRF token for the new session; the agent switches to it.
 */
async function login(agent, email, password) {
  if (!agent.csrfToken) await agent.csrf();
  const res = await agent.post('/api/auth/login').send({ email, password });
  if (res.status === 200 && res.body.csrfToken) {
    agent.csrfToken = res.body.csrfToken;
    agent.set('X-CSRF-Token', agent.csrfToken);
  }
  return res;
}

module.exports = { resetDb, startServer, createUser, login };
