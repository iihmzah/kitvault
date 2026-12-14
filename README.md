# KitVault: secure jersey store

[![CI](https://github.com/YOUR_GITHUB_USERNAME/kitvault/actions/workflows/ci.yml/badge.svg)](https://github.com/YOUR_GITHUB_USERNAME/kitvault/actions/workflows/ci.yml)
![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)

KitVault is a full-stack online store for current and vintage football and basketball
jerseys, built security-first. Every layer was designed against a written STRIDE threat model:
- passwords and personal data are protected at rest;
- every request is validated, authorised and CSRF-checked;
- checkout is race-safe, so two buyers can never both get the last vintage shirt;
- suspicious activity (brute force, credential stuffing, card testing, admin probing) raises
  alerts on an admin monitoring console.

Each security claim is backed by an automated test, and the tests themselves were checked with
mutation testing.

> Built for the **Secure Electronic Commerce** course at **Amman Arab University**.
> Payments are **simulated**: no real card is ever charged, and only documented test cards are accepted.

![Home page: kit rail hero](docs/screenshots/home.png)

## Security highlights

- **Passwords:** bcrypt (cost 12) and a strength policy (length, character classes, top-10k
  common list, no email name). Login errors are generic and take equal time, so accounts
  cannot be enumerated.
- **Encryption at rest:** AES-256-GCM field encryption for phone numbers, addresses,
  cardholder names and card last-4. The card number, CVV and expiry are never stored or logged,
  which a test verifies across every table.
- **Sessions:** server-side sessions in MySQL; cookie HttpOnly + Secure + SameSite=Strict;
  id regenerated at login and password change; 30 min idle and 8 h absolute timeouts;
  deactivation takes effect on the next request.
- **CSRF protection:** a synchronizer token in a header, compared in constant time, plus
  SameSite=Strict.
- **Strict Content-Security-Policy** (`script-src 'self'`, no inline script), HSTS, nosniff and
  frame denial. React escaping, with `dangerouslySetInnerHTML` banned by lint.
- **Injection-proof data access:** prepared statements only, an allow-list for sort columns,
  escaped LIKE wildcards, and zod validation on every input (unknown fields dropped, so there
  is no mass assignment).
- **Rate limiting + lockout:** 5 failed logins per 15 min per IP+email, account lockout after 5
  consecutive failures, sign-up and global API limits.
- **Suspicious-activity detection:** 4 rules (brute force, credential stuffing, repeated
  payment declines, admin-route probing) flag accounts and raise critical alerts.
- **Race-safe checkout:** prices recomputed on the server in integer fils, stock locked with
  `SELECT … FOR UPDATE` in a transaction. A concurrency test proves only one buyer gets the
  last item.
- **Access control:** server-side role checks and an owner check in every cart and order query
  (IDOR-safe); admin actions audit-logged with before/after values.
- **Safe uploads:** file type checked by magic bytes, 2 MB limit, random file names.
- **STRIDE threat model:** every threat is mapped to its control and the test that proves it,
  in [docs/security-evidence.md](docs/security-evidence.md).
- **295 server tests + 15 browser tests:** Jest + Supertest against a real HTTPS server and
  database, and Playwright end-to-end tests. Mutation testing confirmed that breaking any
  security control makes a test fail.

## Screenshots

| Shop with filters | Product page with stock warning |
|---|---|
| ![Shop](docs/screenshots/shop.png) | ![Product](docs/screenshots/product.png) |
| **Checkout (simulated payment)** | **Admin dashboard with a live alert** |
| ![Checkout](docs/screenshots/checkout.png) | ![Admin dashboard](docs/screenshots/admin-dashboard.png) |

**Security logs.** A credential-stuffing attempt (one IP, five accounts) is detected and
flagged as critical:

![Security logs](docs/screenshots/security-logs.png)

To regenerate the screenshots, run `npm run screenshots` in `client/`. It builds the app, starts
the production server with fresh seed data and captures every page.

## Tech stack

| Layer | Technology |
|---|---|
| Client | React 18, React Router 7, Vite 8, plain CSS design system (no UI framework) |
| API | Node.js 22, Express 4 over HTTPS, express-session (MySQL store), helmet, express-rate-limit, zod, multer |
| Data | MySQL 8 / MariaDB 10.4+, mysql2 prepared statements |
| Security | bcrypt, Node `crypto` (AES-256-GCM, CSPRNG tokens) |
| Testing | Jest + Supertest, Playwright, mutation testing, OWASP ZAP guide, Postman attack collection |
| CI | GitHub Actions: Node 22 + MySQL 8 service container |

The folder layout is in [Project structure](#8-project-structure) below.

---

## 1. Prerequisites (Windows)

| Software | Version | Notes |
|---|---|---|
| Node.js | 22 LTS or newer | https://nodejs.org: the installer includes npm. Check with `node -v`. Node 20 is not supported (helmet 9 needs 22). |
| XAMPP | any version with MariaDB 10.4+ | Only **MySQL** is needed. MySQL 8 also works. |
| Git | optional | only to clone; the zip works without it |

In the **XAMPP Control Panel**, start **MySQL**. Leave **Tomcat stopped**.

> **Port 8080:** KitVault uses 8443 (HTTPS) and 8080 (redirect to HTTPS). XAMPP's **Tomcat**
> and some other programs also use 8080. Either stop Tomcat, or pick another port in `.env`,
> e.g. `HTTP_PORT=8081`. If a port is busy, the server says so and names the setting to change.
> If you change `HTTPS_PORT`, change the port in `APP_URL` to match (e.g. `HTTPS_PORT=8444` and
> `APP_URL=https://localhost:8444`): links and the HTTP redirect are built from `APP_URL`.
> Apache (80/443) does not conflict.

XAMPP's MySQL user is `root` with an **empty password** by default, which matches `.env.example`.
If you set a password, put it in `DB_PASSWORD` in `.env`.

## 2. Setup (once), in this order

Open a terminal (PowerShell or cmd) in the project folder:

```
npm run setup          # 1. installs server and client packages
npm run gen:secrets    # 2. creates .env with a random SESSION_SECRET and DATA_ENCRYPTION_KEY
npm run cert           # 3. creates a localhost HTTPS certificate in certs/
npm run db:init        # 4. creates the databases kitvault + kitvault_test, tables and seed data
```

- Step 2 never overwrites existing secrets. Losing `DATA_ENCRYPTION_KEY` makes the encrypted
  data (phones, addresses, card last-4) unreadable, so keep `.env` safe and never share it.
- Step 3 makes a self-signed certificate, and the browser warns once. For a trusted certificate
  with no warning, see `scripts/make-certs.md` (mkcert).
- Step 4 **drops and recreates** the tables, so run it again any time you want a fresh store.

## 3. Run the store

**Production mode** (what to demo, hand in and scan):

```
npm run build          # builds the React app into client/dist
npm start              # https://localhost:8443
```

Open **https://localhost:8443**. `http://localhost:8080` redirects there.

**Development mode** (live reload while editing code):

```
npm run dev            # API on https://localhost:8443, client on https://localhost:5173
```

Open **https://localhost:5173**. Ctrl+C stops both. In this mode, links in emails (e.g. verification)
point at port 5173, where the pages are.

## 4. Test accounts and test cards

| Role | Email | Password |
|---|---|---|
| Admin | `admin@kitvault.test` | `Vault#Keeper2026` |
| Customer | `user@kitvault.test` | `Retro#Jersey2017` |

New accounts must verify their email. Mail is not really sent: it is stored in the database.
Log in as admin and open **Admin → Mail outbox** to find the verification link. The link is
valid for 24 hours. To get a new one, register again with the same email: the existing,
unverified account gets a fresh link, and its password stays unchanged.

| Card number | Result |
|---|---|
| `4242 4242 4242 4242` | approved |
| `4000 0000 0000 0002` | declined (402); 3 declines in 10 min flag the account |
| any other number | refused: "Use a test card" |

Use any future expiry date, any 3-digit CVV and any cardholder name. Shipping costs 3.000 JOD
and is free from 50.000 JOD.

## 5. Tests

```
npm test               # server: Jest + Supertest over HTTPS against kitvault_test
npm run test:e2e       # browser: Playwright, full shopper and admin journeys (dev mode)
npm run test:e2e:prod  # browser: builds the client, then tests production mode
npm run lint           # client lint (includes react/no-danger: no dangerouslySetInnerHTML)
```

GitHub Actions (`.github/workflows/ci.yml`) runs the same commands on every push and pull
request, against a MySQL 8 service container.

- Run `npm run db:init` once first (it creates `kitvault_test`). The server tests rebuild
  their own tables.
- The first Playwright run needs a browser: `cd client`, then `npx playwright install chromium`, then `cd ..`.
- Playwright uses its own database (`kitvault_e2e`, recreated on every run) and its own ports
  (9443, 9080, 5174, 9543, 9180), so your data and a running dev server are not touched.
- `docs/security-evidence.md` maps every security requirement and STRIDE threat to the test
  that proves it.

## 6. Security testing tools

- **Postman:** import `postman/KitVault.postman_collection.json`. It has SQL injection, XSS,
  CSRF, IDOR, admin-as-user, price tampering and brute-force requests, each with its expected
  result. Turn off Settings → SSL certificate verification (self-signed certificate). Run
  folder "0 Setup" first.
- **OWASP ZAP:** follow `docs/zap-guide.md` (baseline scan, authenticated active scan,
  expected alerts and how to explain them).

## 7. Security features

| Area | What KitVault does |
|---|---|
| Transport | HTTPS only (TLS 1.2+), HTTP → 301 to HTTPS, HSTS 1 year |
| Passwords | bcrypt cost 12; 10–128 chars with upper, lower, digit and symbol; no common passwords; must not contain the email name; live strength meter |
| Login | generic errors (no account enumeration) with equal timing; 5 failed attempts / 15 min per IP+email → 429; 5 consecutive failures → account locked 15 min |
| Sessions | server-side in MySQL; cookie HttpOnly + Secure + SameSite=Strict; id regenerated at login; 30 min idle and 8 h absolute timeout; password change ends other sessions; deactivated users rejected on the next request |
| Access control | `requireAuth` / `requireRole('admin')` on the server; owner check (`WHERE user_id = ?`) in every cart and order query |
| Input | zod validation on every body, query and parameter (unknown fields dropped); prepared statements only; sort allow-list; LIKE wildcards escaped |
| Output | React escaping, `dangerouslySetInnerHTML` banned by lint, strict Content-Security-Policy, X-Frame-Options DENY, nosniff |
| CSRF | per-session token in the `X-CSRF-Token` header, constant-time compare, plus SameSite=Strict |
| Data at rest | AES-256-GCM for phone, address, cardholder and card last-4; no card number, CVV or expiry is ever stored or logged |
| Checkout | prices and totals computed on the server from the DB; stock locked in a transaction (`SELECT … FOR UPDATE`), so two buyers cannot both get the last item |
| Uploads | admin only; PNG/JPEG/WEBP checked by file content (magic bytes), 2 MB max, random file names |
| Rate limits | login 5 failed / 15 min; register 5 / hour; API 300 / 15 min per IP |
| Monitoring | security log of logins, lockouts, CSRF / access denials, rate limits, admin actions and payments, with IP and user agent; 4 detection rules flag accounts and raise critical alerts on the admin dashboard |
| Secrets | in `.env` only (git-ignored); the server refuses to start with weak or missing keys |

## 8. Project structure

```
client/                 React app (Vite)
  src/api/http.js         fetch wrapper: CSRF header, errors
  src/context/            auth and cart state
  src/pages/              shop, account and checkout pages; pages/admin/ = admin console
  e2e/, e2e-prod/         Playwright tests
  screenshots/            Playwright script that captures the README screenshots
server/
  src/app.js              Express app: security headers, sessions, CSRF, routes
  src/server.js           HTTPS server + HTTP→HTTPS redirect
  src/config/             settings from .env, checked at start-up
  src/middleware/         auth, rate limits, validation, upload, errors
  src/routes/             API routes (auth, products, cart, orders, profile, admin/*)
  src/repositories/       all SQL (prepared statements)
  src/services/           checkout and simulated payment
  src/security/           crypto, CSRF, logger, suspicious-activity detector
  scripts/                db-init, gen-secrets, make-dev-cert, seed builders
  tests/                  Jest tests
  uploads/seed/           generated jersey artwork (club colours only, no crests or logos)
database/               schema.sql, seed.sql
docs/                   design spec, plan, ZAP guide, security evidence map, screenshots/
postman/                attack request collection
scripts/                dev / start runners, packaging, certificate guide
.github/workflows/       CI: server tests, lint and Playwright against MySQL 8
```

## 9. Dependency audit

`npm audit --omit=dev` in `server/` and `npm audit` in `client/` report **0 vulnerabilities**.
An npm `overrides` entry in `server/package.json` makes `express-mysql-session` use the same
patched `mysql2` as the app. Its bundled older copy had a high-severity advisory.

`npm audit` in `server/` still lists moderate advisories in `glob` / `minimatch`. These come
from **Jest**, the test runner, and are dev-only: they never run in the store. The "fix" npm
offers downgrades Jest, so it was not applied.

## 10. Packaging the submission

```
git add -A
git commit -m "final"                          # the zip contains the last commit
npm run package -- "Student Name" 20231234     # -> dist/StudentName-20231234-Phase3.zip
```

The zip never contains `.env`, `certs/`, `node_modules/` or uploaded images: the script refuses
to run if any of them were committed. Whoever unzips it follows sections 1–3.

## 11. Known limitations and accepted risks

- **Lockout can be abused:** anyone who knows an email address can keep that account locked
  by sending 5 wrong passwords every 15 minutes. The lock also shows that the address has an
  account (423 instead of 401). This trade-off is accepted because it stops password guessing.
  A real store would add a CAPTCHA or an unlock email.
- **Re-authentication:** wrong current passwords on the password-change form are limited only
  by the global API limit. The user must already be logged in.
- **Rate-limit log rows:** every rejected request (429) writes one log row, so a flood still
  costs one database insert per request.
- **Replaced product images:** when an image is replaced, the old file stays on disk.
- **HSTS on localhost:** with a trusted (mkcert) certificate, Chrome and Edge remember HTTPS
  for `localhost` for a year, so `http://localhost/phpmyadmin` (XAMPP) is forced to HTTPS. Use
  `http://127.0.0.1/phpmyadmin` instead, or delete `localhost` at `chrome://net-internals/#hsts`.

- Rate-limit counters are kept in memory, so they reset on restart. More than one server
  would need a shared store (e.g. Redis).
- The database connection is plain TCP on localhost. A real deployment would use TLS to the
  database and a non-root database user.
- Mail goes to the outbox table, not a real mail server.
- Payments are simulated. A real store would use a PCI-compliant provider's hosted fields,
  so card data never reaches this server at all.

## License

[MIT](LICENSE) © 2026 HAMZA ABDALLAH ALABBADEI
