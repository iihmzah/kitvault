# Security evidence map

Every security requirement (design spec §7) and STRIDE row (spec §8), and the automated tests
that prove it. Test names are quoted exactly as they appear in the files, so they can be found
with a search and pointed at in the report and the demo.

- Server tests (Jest + Supertest over real HTTPS, test database `kitvault_test`):
  `npm test`. Files are in `server/tests/`.
- Browser tests (Playwright, real server + browser, database `kitvault_e2e`):
  `npm run test:e2e` and `npm run test:e2e:prod`. Files are in `client/e2e/` and `client/e2e-prod/`.
- Manual / screenshot evidence: Postman collection `postman/KitVault.postman_collection.json`
  (folder numbers below), OWASP ZAP (`docs/zap-guide.md`).

## 1. STRIDE threats → mitigation → test

| STRIDE | Threat | Mitigation (code) | Automated test (file › name) | Postman |
|---|---|---|---|---|
| Spoofing | Brute force | bcrypt cost 12; login rate limit 5 failed / 15 min per IP+email (`middleware/rateLimits.js`); lockout after 5 consecutive failures (`routes/auth.js`) | auth › "rate limit: the 6th attempt for one IP+email within 15 min -> 429"; auth › "5 failures lock the account for 15 min; the 6th with the CORRECT password -> 423"; auth › "successful logins do not use up the limit (a user may log in and out repeatedly)" | 7 |
| Spoofing | Credential stuffing | detector rule 2 (`security/detector.js`) | auth › "rule 2: failures on 5 different emails from one IP -> credential_stuffing alert" | – |
| Spoofing | Session hijack / fixation | cookie HttpOnly + Secure + SameSite=Strict; id regenerated on login and password change; 30 min idle, 8 h absolute (`middleware/session.js`) | app › "kv.sid is HttpOnly, Secure, SameSite=Strict, Path=/"; auth › "success regenerates the session id and deletes the old session row"; app › "idle timeout is 30 minutes and rolls forward on each request"; app › "a session older than 8 hours is destroyed even if it was active"; e2e foundation › "Review Focus 1: login through the Vite proxy sets a Secure, HttpOnly, SameSite=Strict cookie that works" | – |
| Tampering | Price / quantity tampering | prices only from the DB; zod strips unknown fields; totals recomputed in fils (`services/checkoutService.js`) | cart › "price/unitPrice/subtotal in the body are ignored: totals come from the DB"; checkout › "client-sent prices/totals in the checkout body are ignored"; cart › "Review Focus 5: stock 1, add 2 -> 409 \"Only 1 left in stock\", nothing written" | 6 |
| Tampering | Race on the last item | transaction + `SELECT … FOR UPDATE` in variant-id order + guarded `UPDATE … AND stock >= ?` | checkout › "race: stock 1, two users check out concurrently -> exactly one 201 and one 409, stock 0"; checkout › "findVariantForUpdate really locks the row: a second writer must wait" | – |
| Tampering | SQL injection | `pool.execute` with `?` everywhere; sort allow-list; LIKE escaping | products › "q \"' OR 1=1 --\" is just text: 200 with 0 items"; products › "sort outside the allow-list -> 400 (sort=id;DROP TABLE)"; products › "a sort key outside the allow-list never reaches SQL: falls back to newest"; products › "% in q is literal, not a wildcard"; auth › "SQL injection in the email never logs anyone in" | 1 |
| Tampering | CSRF | synchronizer token in `X-CSRF-Token`, constant-time compare (`security/csrf.js`); SameSite=Strict | app › "POST without a token is rejected with 403 and logged as CSRF_REJECTED"; auth › "logout without the CSRF token -> 403 and the session survives"; auth › "login issues a fresh CSRF token; the pre-login token no longer works" | 3 |
| Tampering | Mass assignment (role, email) | zod schemas strip unknown keys | auth › "extra fields such as role are ignored (no mass assignment)"; profile › "email and role cannot be changed through the profile (mass assignment)" | – |
| Repudiation | Admin denies an action | ADMIN_ACTION log with admin id, IP, before/after (`security/logger.js`) | admin › "create -> 201, visible in the shop, ADMIN_ACTION logged with admin id"; admin › "update: fields and variants change, before/after logged"; e2e admin › "admin journey: … → security logs" | – |
| Info disclosure | DB leak exposes PII / payment data | AES-256-GCM `v1:` fields (phone, address, card last4, cardholder); bcrypt; no PAN / CVV / expiry anywhere | checkout › "personal and card data is encrypted at rest (v1:)"; checkout › "scan of every table (encrypted fields decrypted) after approved, declined, invalid and rejected chec[kouts]"; profile › "Arabic name and address round-trip; phone and address are ciphertext in the DB"; unit › "tampering with one character of the ciphertext throws" | – |
| Info disclosure | XSS | React escaping; `react/no-danger` lint error; strict CSP; outbox shows mail as text | app › "responses carry the exact CSP, DENY framing, HSTS and nosniff, and no X-Powered-By"; profile › "<script> in fullName is stored and returned as literal text (no 500)"; e2e account › journey step "profile update round-trips Arabic text; <script> stays text"; e2e admin › "outbox shows hostile email HTML as inert text"; e2e-prod › "production build: … no CSP violations" | 2 |
| Info disclosure | IDOR | `WHERE user_id = ?` in every cart / order query | checkout › "user B cannot read A's order -> 404; malformed number -> 400"; cart › "Bob cannot PATCH or DELETE Alice's item: 404 and the item is unchanged"; cart › "a cart line can never be created for another user via the body" | 4 |
| Info disclosure | Account enumeration | generic errors; bcrypt against a dummy hash | auth › "wrong password and unknown email return the identical generic 401"; auth › "unknown email still pays the bcrypt cost (timing does not reveal accounts)"; auth › "duplicate of a VERIFIED account -> same 201 message, nothing sent, account untouched" | 1 |
| DoS | Floods, huge bodies | global limit 300 / 15 min; register limit 5 / h; 100 kb JSON limit; 2 MB upload limit | app › "a 200kb JSON body is rejected with 413"; auth › "register limit: 5 per hour per IP, the 6th -> 429"; middleware › "login: 5 FAILED attempts per IP+email per 15 min, then 429 and RATE_LIMITED log"; admin › "3 MB file -> 413"; db › "global rate limit defaults to the spec value 300 and can be raised by env" | 7 |
| Elevation | User calls the admin API | `requireRole('admin')` on the whole admin router; ACCESS_DENIED log; detector rule 4 | admin › "normal user -> 403 on every admin route, each logged as ACCESS_DENIED"; admin › "guest -> 401 on every admin route"; admin › "detector rule 4: 3 denied admin requests in 10 minutes flag the user (one alert)"; e2e admin › "a normal user cannot reach the admin console (UI redirect + server 403 logged)" | 5 |
| Elevation | Malicious file upload | magic-byte check, 2 MB, random name, nosniff (`middleware/upload.js`) | admin › "PHP code renamed .png -> 400 (magic bytes, not the extension)"; admin › "real PNG -> 200, stored under a random name, served with nosniff"; e2e admin journey step "add a product … upload its image" | – |

## 2. Other requirements → test

| Requirement (spec) | Test |
|---|---|
| §7.1 Deactivated user is rejected on every request | admin › "Review Focus 4: deactivated user with a live session gets 401 on the next request"; middleware › "deactivated user -> 401 and the session is destroyed"; e2e admin step "Review Focus 4: deactivating a user ends their live session" |
| §7.1 Admin cannot deactivate themselves | admin › "admin cannot change their own account -> 400" |
| §7.2 Password policy (length, classes, common list, email local-part) | unit › password policy tests (e.g. "local-part check is case-insensitive"); profile › "weak new password -> 400 with policy errors" |
| §7.2 bcrypt cost 12 | unit › "hash uses bcrypt $2b$ with cost 12"; seed › "seed password hashes are bcrypt cost 12" |
| §7.3 Password change ends other sessions | profile › "success: other sessions die, this one continues on a new id, PASSWORD_CHANGED logged, new password w[orks]"; e2e account journey (second browser logged out) |
| §7.3 Logout destroys the server session | auth › "logout -> 204, session row deleted, cookie cleared, /me -> 401, LOGOUT logged" |
| §7.4 HTTP → HTTPS, no open redirect | middleware › "HTTP app 301-redirects to the HTTPS origin, keeping path and query"; middleware › "the redirect ignores the Host header (no open redirect)"; middleware › "a protocol-relative path cannot redirect off-site" |
| §7.5 / OWASP A01 Open redirect: login `?next=` cannot leave the site | e2e account › "login ignores an external ?next= (no open redirect)" |
| §7.5 Validation failures logged | app › "invalid input returns 400 with field errors and a VALIDATION_REJECTED log" |
| §7.8 Simulated payment: test cards only | checkout › paymentSimulator tests (e.g. "4242... approved, returns brand, last4 and a random sim_ token only") |
| §7.8 Declined payment leaves nothing behind | checkout › "declined card -> 402, nothing written (stock, cart, orders unchanged), PAYMENT_DECLINED logged" |
| §7.10 Detector rules 1–4 | auth › "rule 1: 5 failed logins for one account flag it, SUSPICIOUS_FLAGGED critical"; auth › rule 2 tests; checkout › "detector rule 3: 3 declines within 10 minutes flag the user (critical alert)"; admin › "detector rule 4: …" |
| §7.1 / §7.8 Admin save cannot resurrect stock sold meanwhile | admin › "an untouched size keeps its live stock (price fix after a sale)"; admin › "a changed size whose stock moved meanwhile -> 409 and nothing saved"; admin › "replaceVariants locks the sizes: a sale must wait until the admin save commits" |
| §7.2 Expired verification link can be renewed without enumeration or takeover | auth › "duplicate of an UNVERIFIED account -> same 201, a fresh link to the owner; password and name untouched"; auth › "a fresh link replaces older unused ones (only the newest link works)" |
| §7.10 Events are filed under the right account | middleware › "userId omitted -> the logged-in user; userId: null -> nobody (not the session user)" |
| §7.3 An ended session is noticed by the client | e2e account › "an ended session is noticed: the next API call sends the user to log in, not a blank page" |
| §7.10 Logging never breaks a request | middleware › "a failing detector rule does not break logging" |
| §7.11 Secrets checked at start-up | db › "config rejects short key"; db › "config rejects short session secret"; db › "config refuses to run tests against the main database" |
| Production serving: no secrets, no traversal | production › "dotfiles and path traversal are refused"; production › "unknown /api and /uploads paths stay JSON 404s, never the HTML page" |
| Submission zip has no secrets | packaging › ".env is refused", "certs/key.pem is refused", "node_modules/… is refused" |
| Seed art has no crests / logos / scripts | seed › "every product has a generated SVG that exists and holds no script, link, image or logo" |

## 3. Mutation testing

The key controls were also checked by **mutation testing**. Each control was broken on purpose,
the tests were run to confirm at least one fails, and the code was restored. When a mutation
survived, that showed a missing test, which was added. Every mutation in this table is caught:

| Area | Controls broken on purpose | Caught |
|---|---|---|
| Product catalogue | sort allow-list removed; LIKE escaping removed; inactive products shown; repo sort fallback | 14 / 14 |
| Cart | `WHERE user_id = ?` removed (each repository function); client price used; stock / max-10 checks | 19 / 19 |
| Checkout | `FOR UPDATE` removed; lock order; guarded stock decrement; decline rollback; card data stored; prices from body | 22 / 22 |
| Profile / password | current-password check; session regenerate; other sessions kept; mass assignment | 9 / 9 |
| Admin | role check; self-deactivation; magic bytes; upload size; ACCESS_DENIED log; detector rule 4 threshold | 22 / 22 |
| Login limiter | successful logins counted again; failures skipped instead | 2 / 2 |
| Production / packaging | SPA fallback catching `/api`; dotfiles served; deny-list rules (.env, certs, keys, uploads); zip name check | 8 / 8 |
| Review fixes | stock overwrite on admin save (incl. `FOR UPDATE`); resend of verification link; log attribution | 11 / 11 |

