'use strict';

// Task 14: the submission zip must never contain secrets, certificates, dependencies or user uploads.
const { forbiddenReason, zipName } = require('../../scripts/package-submission');

describe('package-submission deny-list', () => {
  test.each([
    ['.env'],
    ['server/.env'],
    ['.env.local'],
    ['certs/key.pem'],
    ['certs/cert.pem'],
    // Anything in the folder, not only .pem files (e.g. a mkcert CA serial file).
    ['certs/rootCA.srl'],
    ['server/tests/.certs/key.pem'],
    ['some/where/private.key'],
    ['node_modules/express/index.js'],
    ['client/node_modules/react/index.js'],
    ['server/uploads/products/1a2b.png'],
    ['client/dist/index.html'],
    ['dist/old.zip'],
    ['.superpowers/sdd/notes.md'],
  ])('%s is refused', (p) => {
    expect(forbiddenReason(p)).toBeTruthy();
  });

  test.each([
    ['.env.example'],
    ['README.md'],
    ['server/uploads/seed/real-madrid-home-2026.svg'],
    ['server/src/app.js'],
    ['database/schema.sql'],
    ['client/src/main.jsx'],
  ])('%s is allowed', (p) => {
    expect(forbiddenReason(p)).toBeNull();
  });

  test('zip name follows the course rule and rejects unsafe names', () => {
    expect(zipName('Sami Haddad', '20231234')).toBe('SamiHaddad-20231234-Phase3.zip');
    expect(() => zipName('../evil', '1')).toThrow();
    expect(zipName()).toBe('StudentName-StudentNo-Phase3.zip');
  });
});
