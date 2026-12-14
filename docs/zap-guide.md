# OWASP ZAP scan guide

This guide covers a passive baseline scan and an authenticated active scan of KitVault with
OWASP ZAP (2.15 or newer), what results to expect, and which screenshots to take for the report.

> Scan only your own local copy. Active scanning sends attack traffic. Never point it at a site
> you do not own.

## 1. Prepare the target

Scan **production mode**: one HTTPS origin serving the built React app and the API. This is
what you hand in. The Vite dev server (port 5173) adds its own scripts and headers, which would
give misleading alerts.

```
npm run build
npm start                     # https://localhost:8443  (8080 redirects to it)
```

Two protections would stop the scan itself before it reaches the application code:

| Protection | Effect on ZAP | What to do for the scan |
|---|---|---|
| Global rate limit, 300 requests / 15 min per IP | after ~300 requests every answer is 429, so the scan tests nothing | for the active scan only, start with a higher limit (below) |
| Login lockout, 5 failures per account | ZAP's attacks on the login form lock the account it is logged in with | use a separate scan account, or exclude `/api/auth/login` (step 4) |

PowerShell, for the scan run only:

```
$env:GLOBAL_RATE_LIMIT = "100000"; npm start
```

cmd: `set GLOBAL_RATE_LIMIT=100000 && npm start`. Close that window afterwards. The normal
limit (300) applies again on the next `npm start`.

Say this in the report: the limit was raised **so the scanner could test the application
logic**. Then show the limiter itself with step 6.

## 2. Baseline (passive) scan

1. Open ZAP → **Automated Scan**.
2. URL to attack: `https://localhost:8443`. Tick **Use traditional spider** and **Use ajax spider**
   (KitVault is a single-page app, so the ajax spider finds the client routes). Untick **Attack mode**
   if your ZAP version offers it.
3. Start. When the spiders finish, open the **Alerts** tab.

Screenshot 1: the **Alerts** tree after the baseline scan.

## 3. Log in through ZAP

The API needs a session cookie and an `X-CSRF-Token` header. The simplest reliable way is to
let ZAP record a real browser session:

1. **Quick Start → Manual Explore**, URL `https://localhost:8443`, browser Firefox or Chrome →
   **Launch Browser**. The browser goes through ZAP, and ZAP's certificate is already trusted.
2. Log in as `user@kitvault.test` / `Retro#Jersey2017`. Browse the shop, add an item to the cart,
   open Checkout, Orders and Profile. Every request now appears in the **Sites** tree.
3. Log out and log in as `admin@kitvault.test` / `Vault#Keeper2026`. Open Dashboard, Products,
   Users, Security logs and Mail outbox, so the admin API is in the Sites tree too.
4. In the **HTTP Sessions** tab, mark the current `kv.sid` session as **active**.

ZAP replays the recorded `X-CSRF-Token` header. The token is valid for the whole session, so
replayed state-changing requests are accepted while the session lives. A logout or a password
change during the scan ends that session: avoid them, or log in again.

## 4. Active scan

1. In the **Sites** tree, right-click `https://localhost:8443` → **Attack → Active Scan**.
2. Policy: **Default Policy**.
3. Optional but recommended: **Advanced options → Exclude**. Add `https://localhost:8443/api/auth/logout`
   (otherwise the scan logs itself out) and `https://localhost:8443/api/auth/login` (otherwise
   the scan account locks).
4. Start. A full scan takes roughly 10–30 minutes.

Screenshot 2: the **Active Scan** tab at 100 % with the request count.
Screenshot 3: the **Alerts** tree after the active scan.
Then **Report → Generate Report → Traditional HTML report**, and attach the HTML file to the submission.

## 5. What to expect, and how to explain it

| ZAP alert (risk) | Expected? | Explanation for the report |
|---|---|---|
| SQL Injection (High) | **should not appear** | Every query is a mysql2 prepared statement with `?` placeholders. Sort uses an allow-list (`server/src/repositories/productRepo.js`). |
| Cross Site Scripting, reflected or persistent (High) | **should not appear** | React escapes output, `dangerouslySetInnerHTML` is banned by lint, and the CSP is `script-src 'self'`. |
| Path Traversal (High) | **should not appear** | `express.static` rejects `..`, and dotfiles are denied (`tests/production.test.js`). |
| Content Security Policy header not set | **should not appear** | helmet sends the CSP on every response, including 404s and the SPA page. |
| Absence of Anti-CSRF Tokens (Medium/Low) | may appear | **False positive.** ZAP looks for a hidden token inside HTML `<form>` tags. KitVault is a SPA: the token travels in the `X-CSRF-Token` header and is checked server-side; a request without it gets 403 (`tests/app.test.js`, Postman folder 3). SameSite=Strict is a second layer. |
| Strict-Transport-Security header not set (Low) | may appear, for `http://localhost:8080` only | Port 8080 only sends a 301 to HTTPS. HSTS is only meaningful (and only allowed) over HTTPS, where it is sent with max-age = 1 year. |
| Information Disclosure: Suspicious Comments (Info) | may appear | Comment-like strings inside the minified React bundle (library code). No secrets. |
| Timestamp Disclosure (Info) | may appear | Order and log dates returned by the API on purpose. |
| Modern Web Application (Info) | appears | Informational: ZAP noticed a single-page app and recommends the ajax spider. |
| Re-examine Cache-control Directives (Info) | may appear | Hashed `/assets/*` files are cached for one year by design (their names change on every build). |
| Rate-limit 429 answers in the scan log | yes, if the limit was not raised | Shows the global rate limit working. See section 1. |

If ZAP reports anything **not** in this table, look at the request and response in the alert
detail. Write up what it is and whether it is a real issue. Do not just delete it.

## 6. Show the rate limit and lockout separately

Restart with the normal limit (`npm start` in a new window, no `GLOBAL_RATE_LIMIT`). Then use
**Fuzzer** on a `POST /api/auth/login` request (right-click it in the History → **Attack → Fuzz**).
Use a payload list of 10 wrong passwords for `victim@kitvault.test`.

Expected: 401 for attempts 1–5, then 429. **Admin → Security logs** shows LOGIN_FAILED and
RATE_LIMITED. Screenshot 4: the fuzzer results with the status column. Screenshot 5: the
security log page.

The Postman collection (`postman/KitVault.postman_collection.json`, folder 7) shows the same
thing with the Collection Runner.
