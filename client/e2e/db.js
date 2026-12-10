// Direct access to the e2e database for test setup and assertions (e.g. reading the
// verification link from mail_outbox). Uses the server's own dependencies and .env.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { applySchema, applySeed } = require('../../server/scripts/db-init.js');
const mysql = require('../../server/node_modules/mysql2/promise');

export const E2E_DB = 'kitvault_e2e';

export async function resetE2eDb() {
  await applySchema(E2E_DB);
  await applySeed(E2E_DB);
}

export async function query(sql, params = []) {
  // db-init already loaded ../.env into process.env.
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: E2E_DB,
    charset: 'utf8mb4',
  });
  try {
    const [rows] = await conn.execute(sql, params);
    return rows;
  } finally {
    await conn.end();
  }
}
