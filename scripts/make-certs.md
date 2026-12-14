# HTTPS certificate for localhost

KitVault only runs over HTTPS (https://localhost:8443). The server reads two files:

```
certs/key.pem    private key   (never commit or share it)
certs/cert.pem   certificate
```

`certs/` is git-ignored and is left out of the submission zip. Every machine makes its own.

## Option A: quick self-signed certificate (no extra software)

From the project root:

```
npm run cert
```

This writes a SHA-256, 2048-bit RSA certificate for `localhost` and `127.0.0.1`, valid for one
year. No trusted authority signed it, so the browser warns the first time:

- Chrome / Edge: **Advanced → Continue to localhost (unsafe)**.
- Firefox: **Advanced → Accept the Risk and Continue**.

The connection is still encrypted. The warning only means the browser cannot check who issued
the certificate. Run `npm run cert -- --force` to replace an existing one.

## Option B: trusted certificate with mkcert (no browser warning)

[mkcert](https://github.com/FiloSottile/mkcert) creates a small local certificate authority and
adds it to Windows' trusted store, so browsers trust certificates it signs on this machine only.

1. Install it (pick one):
   - `winget install FiloSottile.mkcert`
   - `choco install mkcert`
   - or download `mkcert-vX.Y.Z-windows-amd64.exe` from the GitHub releases page and rename it to `mkcert.exe`.
2. Install the local CA once (Windows asks for confirmation):
   ```
   mkcert -install
   ```
3. From the project root, create the folder, then the certificate where the server looks for it:
   ```
   mkdir certs
   mkcert -key-file certs/key.pem -cert-file certs/cert.pem localhost 127.0.0.1 ::1
   ```
4. Restart the server. Firefox uses its own store: close and reopen it after `mkcert -install`.

With a trusted certificate, the browser keeps the server's HSTS setting for `localhost`, so plain
`http://localhost/...` (for example XAMPP's phpMyAdmin) is upgraded to HTTPS for a year.
Open phpMyAdmin as `http://127.0.0.1/phpmyadmin`, or remove `localhost` at `chrome://net-internals/#hsts`.

The mkcert CA key (`mkcert -CAROOT` shows where) can sign certificates your browser trusts.
Never share it. Run `mkcert -uninstall` when you no longer need it.

## Postman and ZAP

- Postman: either turn off **Settings → SSL certificate verification**, or (with mkcert) add
  `rootCA.pem` from `mkcert -CAROOT` under **Settings → Certificates → CA certificates**.
- OWASP ZAP proxies HTTPS with its own certificate, so it works with either option. See `docs/zap-guide.md`.
