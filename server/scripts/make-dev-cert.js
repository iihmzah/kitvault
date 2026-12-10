'use strict';

// Creates a self-signed TLS certificate for https://localhost in <repo>/certs/.
// Development only: the browser will warn because no trusted CA signed it (mkcert gives a
// locally trusted one - see Task 14 docs). certs/ is git-ignored: a private key must never be committed.
//
// Usage: npm run cert            (keeps an existing certificate)
//        npm run cert -- --force (replaces it)

const fs = require('fs');
const path = require('path');
const selfsigned = require('selfsigned');

const CERT_DIR = path.resolve(__dirname, '../../certs');

async function main() {
  const keyFile = path.join(CERT_DIR, 'key.pem');
  const certFile = path.join(CERT_DIR, 'cert.pem');
  if (fs.existsSync(keyFile) && fs.existsSync(certFile) && !process.argv.includes('--force')) {
    console.log(`Certificate already exists in ${CERT_DIR} (use --force to replace it).`);
    return;
  }
  fs.mkdirSync(CERT_DIR, { recursive: true });

  const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
    keySize: 2048,
    // selfsigned defaults to SHA-1, which browsers reject as broken: force SHA-256.
    algorithm: 'sha256',
    // Short validity limits how long a leaked dev key is useful.
    notAfterDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      // Browsers match the host against SAN only (not CN).
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          { type: 7, ip: '127.0.0.1' },
          { type: 7, ip: '::1' },
        ],
      },
    ],
  });

  // 0o600: only the current user can read the private key (ignored on Windows, harmless).
  fs.writeFileSync(keyFile, pems.private, { mode: 0o600 });
  fs.writeFileSync(certFile, pems.cert);
  console.log(`Wrote ${keyFile} and ${certFile} (self-signed, localhost, 1 year).`);
}

main().catch((err) => {
  console.error(`Could not create certificate: ${err.message}`);
  process.exit(1);
});
