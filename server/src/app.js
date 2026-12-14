'use strict';

// Builds the Express application (no listen: server.js and the tests attach it to HTTPS).

const path = require('path');
const express = require('express');
const config = require('./config');
const helmet = require('helmet');
const { globalLimiter } = require('./middleware/rateLimits');
const { createSessionMiddleware, enforceAbsoluteLifetime } = require('./middleware/session');
const { csrfProtect, csrfTokenRoute } = require('./security/csrf');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/auth');
const productRoutes = require('./routes/products');
const cartRoutes = require('./routes/cart');
const orderRoutes = require('./routes/orders');
const profileRoutes = require('./routes/profile');
const adminRoutes = require('./routes/admin');

/**
 * createApp({ clientDist }) - clientDist is the folder of the built React app (client/dist).
 * Given in production only: Express then serves the SPA from the SAME HTTPS origin as the API,
 * so cookies stay first-party (SameSite=Strict works) and one strict CSP covers everything.
 * In development Vite serves the client and proxies /api here.
 */
function createApp({ clientDist = null } = {}) {
  const app = express();

  // Hide "X-Powered-By: Express": no free framework fingerprint for attackers.
  app.disable('x-powered-by');

  app.use(
    helmet({
      // Strict CSP (spec §7.5): scripts, styles and everything else load only from our
      // own origin, so injected <script> tags or inline handlers do not run (XSS defence).
      contentSecurityPolicy: {
        // No helmet defaults: the policy is exactly the one in the spec, nothing added.
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          // data: allows small inline images (e.g. generated placeholders), nothing remote.
          imgSrc: ["'self'", 'data:'],
          // No Flash/Java plugins.
          objectSrc: ["'none'"],
          // Nobody may frame us (clickjacking); modern replacement for X-Frame-Options.
          frameAncestors: ["'none'"],
          // Stops an injected <base> tag from redirecting relative URLs to another site.
          baseUri: ["'self'"],
          // Forms can only submit to us, so injected forms cannot post data elsewhere.
          formAction: ["'self'"],
        },
      },
      // Clickjacking defence for older browsers that ignore frame-ancestors.
      xFrameOptions: { action: 'deny' },
      // HSTS: for 1 year the browser uses HTTPS only for this host, defeating SSL-stripping.
      strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
      // Do not leak our URLs (which may contain ids or tokens) to other sites.
      referrerPolicy: { policy: 'no-referrer' },
      // X-Content-Type-Options: nosniff is on by default: browsers must not guess content types
      // (an uploaded "image" can never be run as a script).
    })
  );

  // Product images (seed artwork + admin uploads). Static files only: express.static never
  // executes anything, helmet's nosniff stops browsers from treating an image as a script,
  // dotfiles are refused, and no directory listings are served.
  // Seed artwork is committed with the code (server/uploads/seed) and always served from there.
  app.use('/uploads/seed', express.static(path.join(__dirname, '..', 'uploads', 'seed'), { dotfiles: 'deny', index: false }));
  app.use('/uploads', express.static(config.uploadDir, { dotfiles: 'deny', index: false }));

  if (clientDist) {
    // Vite puts a content hash in every asset file name, so they can be cached "forever".
    app.use('/assets', express.static(path.join(clientDist, 'assets'), { immutable: true, maxAge: '1y', dotfiles: 'deny' }));
    // Other build files (favicon, index.html). dotfiles: 'deny' - nothing hidden is ever served;
    // express.static also rejects "../" path traversal out of the folder.
    app.use(express.static(clientDist, { dotfiles: 'deny', index: 'index.html' }));
    // SPA fallback: a deep link such as /shop?era=vintage is a client-side route, so the
    // browser gets index.html. Only for GET page requests - never for /api or /uploads, which
    // must keep answering JSON 404s instead of HTML.
    app.get(/^(?!\/api\/|\/api$|\/uploads\/|\/assets\/).*/, (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  // Rate limit first, so floods are stopped before we parse bodies or touch the session store.
  app.use('/api', globalLimiter);

  // Only JSON bodies up to 100kb: larger payloads are rejected with 413 before parsing
  // (protects memory and CPU from oversized requests).
  app.use(express.json({ limit: '100kb' }));

  app.use(createSessionMiddleware());
  app.use(enforceAbsoluteLifetime);

  // Token endpoint is a GET (safe method), so it is reachable before the CSRF check.
  app.get('/api/csrf-token', csrfTokenRoute);
  // Every state-changing request below this line needs a valid CSRF token.
  app.use(csrfProtect);

  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/products', productRoutes);
  app.use('/api/cart', cartRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/profile', profileRoutes);
  app.use('/api/admin', adminRoutes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
