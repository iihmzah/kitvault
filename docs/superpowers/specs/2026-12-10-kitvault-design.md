# KitVault — Secure Jersey Store: Design

Status: draft for approval · Date: 2026-12-10
Course: 40543206 Secure Electronic Commerce, Amman Arab University (Dr. Tariq Bishtawi) · 25 marks

## 1. Intent and why

The student needs to deliver the course project (all four phases) and wants it done at a
professional level. The store is the student's own business idea: an online shop for club
jerseys, both current-season kits (e.g. 2026) and vintage/retro kits (e.g. Real Madrid 2017),
for football and basketball, plus related gear. Long term the student may turn it into a real
business; that is a later, separate request. Now the target is the university version.

What success looks like:
- Every functional and security requirement in the assignment is implemented and visibly
  demonstrable (each control is a line of code the student can point at in the discussion).
- The four deliverables (Phase 1 PDF, Phase 2 design doc, Phase 3 code zip + DB script +
  README + security report, Phase 4 presentation) are produced and consistent with each other.
- The code is clean and explainable: the discussion (3 marks) asks about the code itself.
- The architecture is a real one the business could later grow from (swap simulated payment
  for a real gateway, deploy to a server) without a rewrite.

## 2. Goals, non-goals, anti-goals

Goals
- Full user flow: register (with email verification), log in, browse/search/filter, cart,
  checkout with simulated payment, order confirmation (on page + email), order history,
  profile update, password change.
- Full admin flow: product CRUD with image upload, user list, deactivate/reactivate and
  unflag accounts, security-log monitoring page with suspicious-activity flags.
- All required AND all optional security controls from the assignment.
- Automated security tests (Jest + Supertest) as evidence for the report, plus a Postman
  collection and a step-by-step OWASP ZAP guide the student runs locally.

Non-goals (university version)
- Real payments, real card numbers, real customer data (forbidden by submission rules 6–7).
- Live hosting is not required (local HTTPS is enough); a deploy guide may be added later.
- Multi-language UI, coupons, reviews, wishlists, shipping integrations.

Anti-goals (would be a failure even if it "works")
- Security controls hidden inside a framework so the student cannot show where they are.
- Any real club crest/logo images or copied product photos (trademark/copyright). Club names
  appear only as text; product images are generic jersey illustrations in team colours.
- Storing a full card number or CVV anywhere, even encrypted.
- Code the student cannot explain: no clever abstractions, no ORM magic for queries.

## 3. Constraints

- Stack must sit inside the course's suggested technologies: React front-end, Node.js
  back-end, MySQL database, bcrypt, HTTPS/SSL; testing with OWASP ZAP / Burp / Postman;
  local server (XAMPP MySQL) deployment.
- Submission: one .zip with source, database script (schema + seed), README with setup steps
  and test accounts, `.env.example` only — no real secrets.
- Documents in English (course language). Phase 2 as PDF/Word, report 6–10 pages PDF/Word,
  presentation .pptx/.pdf.
- Must run on the student's own computer (Windows assumed, XAMPP or MySQL 8 + Node 20 LTS).

## 4. Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. React (Vite) SPA + Node/Express REST API + MySQL** | Matches the course table exactly; every control is an explicit middleware or function; standard architecture that scales to a real business | **Chosen by the student** |
| B. Next.js full-stack | Modern, easy Vercel deploy, but CSRF/session/escaping are partly implicit — harder to demonstrate in the discussion | Rejected |
| C. Shopify / WooCommerce | Fastest real store, but no own code to show; fails the assignment | Rejected |

## 5. Architecture

```
Browser (React SPA)
   │  HTTPS (TLS 1.2+, local cert via mkcert / self-signed)
   ▼
Express server (single origin, port 8443; port 8080 only redirects to HTTPS)
   ├── serves built React app (static) — same origin ⇒ strict cookies + strict CSP
   ├── /api/*  middleware chain:
   │     helmet (CSP, HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy)
   │     → express.json (size limit 100kb)
   │     → session (express-session + MySQL store)
   │     → CSRF check (state-changing methods)
   │     → rate limiters (login/register/global)
   │     → zod input validation per route
   │     → requireAuth / requireRole('admin')
   │     → route handler → service → repository (mysql2 prepared statements)
   ├── crypto module (AES-256-GCM field encryption, key from env)
   ├── security logger (DB table security_logs) + suspicious-activity detector
   └── mailer (nodemailer; dev transport writes emails to a local "outbox" viewable in admin)
MySQL 8 (XAMPP)
```

Folder layout (my call):
```
kitvault/
  server/  src/{app.js, server.js, config/, middleware/, routes/, services/, repositories/,
                security/{crypto.js, password.js, csrf.js, logger.js, detector.js}, utils/}
           tests/  (Jest + Supertest)
  client/  src/{pages/, components/, api/, context/, styles/}
  database/ schema.sql, seed.sql
  certs/   (generated locally, git-ignored)
  docs/    design + report sources
  postman/ KitVault.postman_collection.json
  README.md, .env.example
```

Development: Vite dev server proxies `/api` to Express so the browser still sees one origin.
Demo/submission: `npm run build` then Express serves everything over HTTPS.

## 6. Data model (ERD summary)

Legend: 🔒H = hashed (bcrypt) · 🔒E = encrypted AES-256-GCM · 🔒T = SHA-256 hash of a token

- **users**: id, email (unique, lower-cased, plaintext — needed for login lookup), password_hash 🔒H,
  full_name, phone_enc 🔒E, role ENUM('user','admin'), is_active, is_verified, is_flagged,
  flag_reason, failed_login_count, locked_until, last_login_at, last_login_ip, created_at, updated_at
- **addresses** (one default per user is enough): id, user_id, line1_enc 🔒E, city_enc 🔒E, country, postal_enc 🔒E
- **email_tokens**: id, user_id, token_hash 🔒T, purpose ENUM('verify'), expires_at, used_at
- **products**: id, name, slug, sport ENUM('football','basketball'), category ENUM('jersey','shorts',
  'socks','ball','scarf','accessory'), club, league, season (e.g. '2017/18'), era ENUM('current','vintage'),
  kit_type ENUM('home','away','third','gk','other'), description, price (DECIMAL 10,2), image_path,
  is_active, created_at, updated_at
- **product_variants**: id, product_id, size ENUM('XS','S','M','L','XL','XXL','ONE'), stock (INT ≥ 0)
  — vintage items typically stock 1–3 ("limited pieces").
- **cart_items**: id, user_id, variant_id, quantity (1–10), unique(user_id, variant_id). Cart is
  server-side and requires login (my call: simpler and more secure than a guest cart).
- **orders**: id, user_id, order_number (random, non-sequential), status ENUM('paid','cancelled'),
  subtotal, shipping, total, ship_name, ship_phone_enc 🔒E, ship_address_enc 🔒E, created_at
- **order_items**: id, order_id, variant_id, product_name, size, unit_price, quantity (price snapshot)
- **payments**: id, order_id, provider ('simulated'), sim_token, card_brand, card_last4_enc 🔒E,
  cardholder_enc 🔒E, status, created_at — **no PAN, no CVV, no expiry stored**
- **sessions**: express-mysql-session table (session id, expires, data)
- **security_logs**: id, event_type (LOGIN_SUCCESS, LOGIN_FAILED, ACCOUNT_LOCKED, LOGOUT,
  PASSWORD_CHANGED, CSRF_REJECTED, ACCESS_DENIED, RATE_LIMITED, VALIDATION_REJECTED,
  SUSPICIOUS_FLAGGED, ADMIN_ACTION, ORDER_PLACED), severity ENUM('info','warning','critical'),
  user_id (nullable), actor_admin_id (nullable), ip, user_agent, details JSON, created_at
- **mail_outbox** (dev only): id, to_email, subject, body_html, created_at

Encryption format: `v1:base64(iv 12B):base64(authTag 16B):base64(ciphertext)` with a key version
prefix so keys can be rotated later. Key = 32 random bytes in `DATA_ENCRYPTION_KEY` (env).

## 7. Security model

### 7.1 Access-control matrix

| Resource / action | Guest | User | Admin |
|---|---|---|---|
| Browse / search products | ✓ | ✓ | ✓ |
| Register, log in, verify email | ✓ | – | – |
| Cart, checkout, own orders | – | ✓ (own only) | ✓ (own only) |
| View/update own profile, change password | – | ✓ | ✓ |
| Product create/edit/delete, image upload | – | – | ✓ |
| List users, deactivate/reactivate, clear flag | – | – | ✓ (cannot deactivate self) |
| Security logs / monitoring page, mail outbox | – | – | ✓ |

Enforced server-side by `requireAuth` and `requireRole('admin')`; ownership checks in every
query (`WHERE user_id = ?`) to prevent IDOR. The React UI hides admin links, but the server is
the authority.

### 7.2 Password policy
- 10–128 characters; at least one upper, lower, digit and symbol; must not contain the email
  local-part; rejected if in a bundled list of common passwords (top 10k).
- bcrypt, cost factor 12 (bcrypt generates and embeds a per-password salt).
- Live strength meter in the UI; the server is the authority.
- Login errors are generic ("Invalid email or password") to prevent account enumeration;
  bcrypt compare runs against a dummy hash for unknown emails to equalise timing.

### 7.3 Sessions (chosen over JWT — stated rationale for the report)
- Server-side sessions in MySQL so an admin deactivation or a password change takes effect
  immediately (JWTs cannot be revoked before expiry without extra machinery).
- Cookie `kv.sid`: HttpOnly, Secure, SameSite=Strict, Path=/.
- Idle timeout 30 min (rolling), absolute lifetime 8 h.
- Session ID regenerated on login and on privilege change (prevents session fixation).
- Logout destroys the server session and clears the cookie.
- Password change destroys all of that user's other sessions.
- Deactivated users are rejected on every request (checked in `requireAuth`).

### 7.4 HTTPS / TLS
- Express runs `https.createServer` with a locally trusted certificate (mkcert, documented;
  fallback: OpenSSL self-signed script). Port 8080 → 301 redirect to 8443.
- HSTS max-age 1 year (sent only over HTTPS). MySQL is on localhost; noted as a limitation
  that production would use TLS to the DB as well.

### 7.5 Input validation, SQLi, XSS
- Every request body/query/param validated with zod schemas (types, lengths, enums, regex);
  unknown fields stripped. Rejections logged as VALIDATION_REJECTED.
- All SQL through mysql2 `execute()` with `?` placeholders; ORDER BY / sort fields only from
  an allow-list. No string-built SQL anywhere.
- React escapes output by default; `dangerouslySetInnerHTML` is banned (lint rule). Product
  descriptions stored as plain text. Server also trims and strips control characters.
- Strict CSP: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:;
  object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`.

### 7.6 CSRF
- Synchronizer token stored in the session, fetched by the SPA from `GET /api/csrf-token`,
  sent in `X-CSRF-Token` header on POST/PUT/PATCH/DELETE; compared in constant time.
  SameSite=Strict is a second layer. Failures → 403 + CSRF_REJECTED log.

### 7.7 Rate limiting and lockout
- Login: 5 attempts / 15 min per IP+email key (express-rate-limit), plus per-account lockout:
  5 consecutive failures → `locked_until = now + 15 min`, ACCOUNT_LOCKED log (warning).
- Register: 5 / hour per IP. Global API: 300 / 15 min per IP.

### 7.8 Simulated payment
- Checkout form takes cardholder, card number, expiry, CVV. Server validates format, Luhn
  check, future expiry; accepts only documented test numbers (e.g. 4242 4242 4242 4242 = success,
  4000 0000 0000 0002 = declined). Real-looking non-test numbers are rejected with a message.
- Only brand + last 4 (encrypted) + a random `sim_` token are stored. CVV never stored or logged.
- Totals are recomputed on the server from DB prices — client-sent prices are ignored.
- Stock reserved inside a DB transaction with `SELECT … FOR UPDATE` so two buyers cannot both
  get the last vintage piece (integrity + race condition).

### 7.9 File upload (admin product images)
- multer, max 2 MB, only PNG/JPEG/WEBP verified by magic bytes (not just extension), random
  file name, stored outside source tree under `server/uploads/`, served with nosniff.

### 7.10 Logging and suspicious-activity detection
- Every event in §6 security_logs list is written with IP and user agent; never passwords,
  tokens, card data.
- Detector rules (run on each relevant event):
  1. ≥5 failed logins for one account within 15 min → flag account, severity critical.
  2. Failed logins for ≥5 different accounts from one IP within 15 min → credential-stuffing
     alert (critical).
  3. ≥3 declined simulated payments by one user within 10 min → flag account.
  4. Repeated ACCESS_DENIED on admin routes by a non-admin (≥3 / 10 min) → flag account.
- Flags surface in the admin dashboard (badge count + list) — this is the "alert".
- Admin monitoring page: filter logs by type, severity, user, date; flagged-users list with
  one-click deactivate.

### 7.11 Secrets and config
- `.env` (git-ignored): SESSION_SECRET, DATA_ENCRYPTION_KEY, DB credentials. `.env.example`
  with placeholders. A `npm run gen:secrets` script generates random values.

## 8. Threat model (STRIDE) — summary for Phase 2

Data-flow diagram elements: User browser, Admin browser, Express API, MySQL, Mail outbox;
trust boundaries: Internet↔server, server↔DB.

| STRIDE | Threat | Mitigation | Test |
|---|---|---|---|
| Spoofing | Brute force / credential stuffing | bcrypt, rate limit, lockout, detector rule 1–2 | test: 6th attempt 429/locked |
| Spoofing | Session hijack / fixation | HttpOnly+Secure+SameSite cookie, regenerate on login, timeouts | test: session id changes after login |
| Tampering | Price/quantity tampering in checkout | server-side recompute, zod bounds | test: send price=0 → ignored |
| Tampering | SQL injection | prepared statements, allow-listed sort | test: `' OR 1=1--` in search/login |
| Tampering | CSRF on state changes | token + SameSite | test: POST without token → 403 |
| Repudiation | Admin denies an action | ADMIN_ACTION log with admin id, ip, before/after | test: log row exists |
| Info disclosure | DB leak exposes PII/payment | AES-GCM fields, no PAN/CVV, bcrypt | test: DB row is ciphertext |
| Info disclosure | XSS steals data | React escaping, CSP, validation | test: `<script>` in name rendered as text, CSP header present |
| Info disclosure | IDOR on orders | ownership in every query | test: user A reads B's order → 404 |
| Info disclosure | Account enumeration | generic errors, dummy hash timing | test: same message both cases |
| DoS | Login flood / big payloads | rate limits, body size limit | test: 413 on large body |
| Elevation | User calls admin API | requireRole server-side, log ACCESS_DENIED | test: 403 + log |
| Elevation | Malicious file upload | magic-byte check, size limit, random names | test: .php renamed .png rejected |

Phase 2 also gets a requirement → control → test traceability table built from this.

## 9. Front-end (UI)

- React 18 + Vite + React Router; plain CSS with a small design system (my call, no Bootstrap,
  for a distinctive store look; guided by the frontend-design skill).
- English UI (course language); structured so Arabic/RTL can be added for the real business.
- Pages: Home (featured current + vintage rails), Shop (search + filters: sport, club, era,
  season, category, price; sort), Product (size picker, stock / "only 1 left"), Cart, Checkout
  (shipping + simulated card, test-card hint), Order confirmation, Orders, Profile/Security
  (edit info, change password), Login, Register (strength meter), Verify email;
  Admin: Dashboard (counts, flagged alerts), Products, Product form, Users, Security logs, Mail outbox.
- Product images: generated SVG jersey illustrations in club colours, no crests or logos.
- Seed catalogue: ~40 products across football/basketball, current and vintage, plus gear.

## 10. Testing and evidence

- Jest + Supertest suite against a test database covering each row of the STRIDE table and
  each requirement (RBAC, hashing, encryption at rest, SQLi, XSS, CSRF, rate limit, lockout,
  IDOR, upload, price tampering, race on last stock item).
- Postman collection with the attack requests (for screenshots).
- OWASP ZAP guide: baseline + active scan against https://localhost:8443, how to log in ZAP,
  which alerts to expect, how to screenshot. The student runs it; results go into the report.
- Before submission: `npm audit` clean or documented.

## 11. Deliverables and order of work

1. Phase 1 document (title, team, idea, requirements incl. chosen optionals, stack) → Docs artifact, exported PDF.
2. Phase 2 System Design Document (architecture diagram, ERD with hashed/encrypted fields,
   access matrix, password/session/TLS design, DFD + STRIDE, traceability table) → Docs artifact → PDF/Word.
3. Phase 3 code: database → server security core → APIs → client → admin → tests → README,
   `.env.example`, DB script, zip named per rule 4.
4. Phase 3 Security report (6–10 pages) with test evidence; ZAP screenshots added after the
   student runs ZAP.
5. Phase 4 presentation (Slides artifact → .pptx) + demo script + likely discussion Q&A sheet.

## 12. Decided by the student
- Store concept: current + vintage club jerseys, football and basketball, plus gear.
- Approach A (React + Node/Express + MySQL).
- University version now; real-business conversion is a later, separate request.

- Nothing has been submitted yet; the student asked not to plan around deadlines, so full
  scope is kept and all phases are produced in order.

## 13. My calls (student can override)
- Database: schema written to run on both MariaDB 10.4+ (what XAMPP ships) and MySQL 8 —
  no reliance on CHECK constraints (validated in app), JSON stored as LONGTEXT-compatible type.
- Written deliverables are produced as complete drafts; the student reviews and adapts them
  into their own words (rule 8). A per-member code walkthrough / Q&A sheet is included to
  prepare for the discussion.
- Name "KitVault" and English UI.
- Server sessions instead of JWT (revocation), with rationale in the report.
- Login required for cart; no guest checkout.
- All optional security controls included.
- Generic jersey illustrations instead of real photos/crests.
- Dev mail outbox instead of a real SMTP account.
- Team names / IDs left as placeholders until provided.

## 14. Left to the builder
- Exact visual design, component structure, copy text.
- Exact seed product list and prices (JOD).
- Exact test-file organisation.
