'use strict';

// npm run dev: starts the API (https://localhost:8443) and the Vite dev server
// (https://localhost:5173, proxying /api to the API). Ctrl+C stops both.

const { spawn } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
const procs = [
  spawn('npm', ['run', 'dev', '--prefix', 'server'], { cwd: root, stdio: 'inherit', shell: true }),
  spawn('npm', ['run', 'dev', '--prefix', 'client'], { cwd: root, stdio: 'inherit', shell: true }),
];

function stopAll() {
  for (const p of procs) if (!p.killed) p.kill();
}
for (const p of procs) p.on('exit', (code) => { if (code) stopAll(); });
process.on('SIGINT', () => { stopAll(); process.exit(0); });
