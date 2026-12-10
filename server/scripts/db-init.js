'use strict';

// Usage: npm run db:init
// Creates the main and test databases (if missing) and (re)creates all tables from
// database/schema.sql. WARNING: existing tables are dropped - this resets the data.
// (Task 9 extends this to also load database/seed.sql into the main database.)

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const SCHEMA_FILE = path.resolve(__dirname, '../../database/schema.sql');

function connectionSettings() {
  // Read the DB settings straight from .env so this script also works before secrets exist.
  require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number.parseInt(process.env.DB_PORT || '3306', 10),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
  };
}

/**
 * Creates database `dbName` if needed and runs schema.sql inside it.
 */
async function applySchema(dbName) {
  // A database name cannot be passed as a "?" parameter, so it is put into the SQL text.
  // To make that safe we allow only letters, digits and underscore - nothing that could
  // break out of the `backtick` quoting and inject SQL.
  if (!/^[A-Za-z0-9_]{1,64}$/.test(dbName)) {
    throw new Error(`Unsafe database name: ${dbName}`);
  }
  const conn = await mysql.createConnection({
    ...connectionSettings(),
    charset: 'utf8mb4',
    // multipleStatements is enabled ONLY here, for this trusted admin script that runs our own
    // schema file. The application pool keeps it disabled (see src/db/pool.js).
    multipleStatements: true,
  });
  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(`USE \`${dbName}\``);
    await conn.query(fs.readFileSync(SCHEMA_FILE, 'utf8'));
  } finally {
    await conn.end();
  }
}

async function main() {
  connectionSettings();
  const mainDb = process.env.DB_NAME || 'kitvault';
  const testDb = process.env.DB_NAME_TEST || 'kitvault_test';
  for (const db of [mainDb, testDb]) {
    await applySchema(db);
    console.log(`Schema applied to database "${db}"`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    // Print only the message: a full error object could include connection details.
    console.error('db:init failed:', err.message);
    process.exit(1);
  });
}

module.exports = { applySchema };
