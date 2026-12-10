'use strict';

// Runs once before the whole test suite.
// Creates a throwaway self-signed TLS certificate so tests talk to a REAL HTTPS server:
// the session cookie is marked Secure, and browsers/agents only send Secure cookies over
// HTTPS, so testing over plain HTTP would hide cookie bugs.

const fs = require('fs');
const path = require('path');
const selfsigned = require('selfsigned');

const CERT_DIR = path.join(__dirname, '.certs');

module.exports = async () => {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  const keyFile = path.join(CERT_DIR, 'key.pem');
  const certFile = path.join(CERT_DIR, 'cert.pem');
  if (fs.existsSync(keyFile) && fs.existsSync(certFile)) return;

  // Test-only certificate for "localhost"; never used outside the test run (folder is git-ignored).
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
    keySize: 2048,
    days: 30,
  });
  fs.writeFileSync(keyFile, pems.private);
  fs.writeFileSync(certFile, pems.cert);
};

module.exports.CERT_DIR = CERT_DIR;
