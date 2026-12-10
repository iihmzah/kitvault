'use strict';

// Shared MySQL/MariaDB connection pool. All queries in the app go through this pool
// using pool.execute(sql, params) with "?" placeholders (prepared statements).

const mysql = require('mysql2/promise');
const config = require('../config');

const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  // utf8mb4 = full Unicode (Arabic names, emoji) without corrupting data.
  charset: 'utf8mb4',
  // Security: only ONE SQL statement per query. Even if an injection bug slipped in,
  // an attacker could not append "; DROP TABLE users" as a second statement.
  multipleStatements: false,
  // Store and read DATETIMEs as UTC so lockout/expiry comparisons are unambiguous.
  timezone: 'Z',
  // Return DECIMAL prices as strings so money is never rounded by JavaScript floats.
  decimalNumbers: false,
  waitForConnections: true,
  connectionLimit: 10,
});

// Make the DATABASE clock UTC too (CURRENT_TIMESTAMP, NOW()), matching timezone: 'Z' above,
// so "locked_until > NOW()" and token expiry checks compare like with like.
pool.on('connection', (conn) => {
  conn.query("SET time_zone = '+00:00'");
});

/**
 * Runs fn(conn) inside a database transaction.
 * Commits if fn succeeds, rolls back if it throws, and always releases the connection.
 * Security/integrity: checkout uses this so stock, order and payment rows are written
 * all-or-nothing - a crash halfway can never leave a paid order without stock decremented.
 */
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { pool, withTransaction };
