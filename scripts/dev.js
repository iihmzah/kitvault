'use strict';

// npm run dev: starts the API (https://localhost:8443) and the Vite dev server
// (https://localhost:5173, proxying /api to the API). Ctrl+C stops both.

const { spawn } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');

/**
 * Extra environment for the two dev processes. In development the browser talks to Vite, so
 * links the server builds (e.g. the email verification link) must use the Vite origin, and Vite
 * must proxy to the HTTPS port the API really listens on (HTTPS_PORT may differ from 8443).
 */
function devEnv(env) {
  const apiPort = env.HTTPS_PORT || '8443';
  const clientPort = env.KV_CLIENT_PORT || '5173';
  return {
    server: { APP_URL: `https://localhost:${clientPort}` },
    client: { KV_API_TARGET: `https://localhost:${apiPort}` },
  };
}

function main() {
  // Read .env (HTTPS_PORT etc.) with the server's dotenv; values already in the environment win.
  require(path.join(root, 'server/node_modules/dotenv')).config({ path: path.join(root, '.env') });
  const extra = devEnv(process.env);
  const procs = [
    spawn('npm', ['run', 'dev', '--prefix', 'server'], { cwd: root, stdio: 'inherit', shell: true, env: { ...process.env, ...extra.server } }),
    spawn('npm', ['run', 'dev', '--prefix', 'client'], { cwd: root, stdio: 'inherit', shell: true, env: { ...process.env, ...extra.client } }),
  ];
  const stopAll = () => {
    for (const p of procs) if (!p.killed) p.kill();
  };
  for (const p of procs) p.on('exit', (code) => { if (code) stopAll(); });
  process.on('SIGINT', () => { stopAll(); process.exit(0); });
}

// Only start servers when run as `node scripts/dev.js`, never when required (e.g. by a test).
if (require.main === module) main();

module.exports = { devEnv };
