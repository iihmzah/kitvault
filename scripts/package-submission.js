'use strict';

// Usage:  npm run package -- "Student Name" 20231234
// Builds dist/<Name>-<No>-Phase3.zip from the COMMITTED project (git archive HEAD).
//
// Why git archive: it only contains tracked files, and .gitignore keeps .env, certs/,
// node_modules/ and user uploads out of git. On top of that, every path is checked against a
// deny-list below, so a secret committed by mistake stops the packaging instead of being shipped.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// Each rule: [regex on the repo-relative path, reason]. Paths use forward slashes.
const DENY = [
  // Secrets: real keys live only in each machine's .env (the .env.example template is fine).
  [/(^|\/)\.env(?!\.example$)(\..*)?$/, 'environment file with secrets'],
  // TLS private keys and certificates are generated per machine.
  [/(^|\/)\.?certs\//, 'certificate folder'],
  [/\.(pem|key|p12|pfx)$/i, 'key or certificate file'],
  // Dependencies are reinstalled with npm install; they would make the zip huge.
  [/(^|\/)node_modules\//, 'node_modules'],
  // Uploaded files are user content; only the generated seed artwork belongs in the project.
  [/^server\/uploads\/(?!seed\/)/, 'uploaded file (only uploads/seed is shipped)'],
  // Build output and old zips are regenerated.
  [/(^|\/)dist\//, 'build output'],
  // Builder notes are not part of the submission.
  [/^\.superpowers\//, 'builder notes'],
];

/** Returns why a path must not be shipped, or null when it is allowed. */
function forbiddenReason(p) {
  const rel = p.replace(/\\/g, '/');
  for (const [re, reason] of DENY) if (re.test(rel)) return reason;
  return null;
}

/** Course rule: StudentName-StudentNo-Phase3.zip. Only letters/digits/dashes, so no path tricks. */
function zipName(name = 'StudentName', number = 'StudentNo') {
  const clean = String(name).replace(/\s+/g, '');
  const no = String(number);
  if (!/^[\p{L}\d-]{1,60}$/u.test(clean) || !/^[A-Za-z0-9-]{1,30}$/.test(no)) {
    throw new Error('Name and number may only contain letters, digits and dashes.');
  }
  return `${clean}-${no}-Phase3.zip`;
}

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

function main() {
  const [name, number] = process.argv.slice(2);
  const file = zipName(name, number);

  if (git(['status', '--porcelain']).trim()) {
    console.warn('[package] Warning: you have uncommitted changes. The zip contains the last COMMIT only.');
  }

  const files = git(['ls-tree', '-r', '--name-only', 'HEAD']).split('\n').filter(Boolean);
  const bad = files.map((f) => [f, forbiddenReason(f)]).filter(([, r]) => r);
  if (bad.length) {
    console.error('[package] Refusing to package; these committed files must not be shipped:');
    for (const [f, r] of bad) console.error(`  ${f}  (${r})`);
    process.exit(1);
  }

  fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
  const out = path.join(ROOT, 'dist', file);
  const prefix = file.replace(/\.zip$/, '') + '/';
  git(['archive', '--format=zip', `--prefix=${prefix}`, '-o', out, 'HEAD']);
  const kb = Math.round(fs.statSync(out).size / 1024);
  console.log(`[package] ${files.length} files -> dist/${file} (${kb} KB)`);
  console.log('[package] Not included (by design): .env, certs/, node_modules/, uploaded images. See README "Setup".');
}

if (require.main === module) main();

module.exports = { forbiddenReason, zipName, DENY };
