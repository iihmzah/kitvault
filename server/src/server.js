'use strict';

// Entry point: HTTPS on HTTPS_PORT (8443) serving the app, plus a tiny HTTP server on
// HTTP_PORT (8080) whose ONLY job is to send browsers to HTTPS (spec §7.4).

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const express = require('express');
const config = require('./config');

const CERT_DIR = path.resolve(__dirname, '../../certs');

/** Reads key.pem + cert.pem, or throws a message telling the developer how to create them. */
function loadCerts(dir = CERT_DIR) {
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  if (!fs.existsSync(keyFile) || !fs.existsSync(certFile)) {
    throw new Error(
      `TLS certificate not found in ${dir} (need key.pem and cert.pem).\n` +
        'Create a local development certificate with:  npm run cert\n' +
        '(run it from the project root, then start the server again).'
    );
  }
  return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
}

/** HTTP app that answers every request with a 301 to the same path on the HTTPS origin. */
function createRedirectApp() {
  const app = express();
  // Do not advertise the framework/version to scanners.
  app.disable('x-powered-by');
  // The target origin comes from config (APP_URL), NEVER from the Host header: trusting
  // Host would let an attacker craft links that redirect victims to their own site.
  const origin = new URL(config.appUrl).origin;
  app.use((req, res) => {
    // Collapse leading slashes so "//evil.example" stays a path on our origin.
    const pathAndQuery = '/' + req.originalUrl.replace(/^\/+/, '');
    res.redirect(301, origin + pathAndQuery);
  });
  return app;
}

/** Starts listening; a busy port becomes a readable error instead of a crash with a stack trace. */
function listen(server, port, envName) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err.code === 'EADDRINUSE') {
        reject(
          new Error(
            `port ${port} is already in use by another program.\n` +
              `Stop that program, or choose a free port with ${envName}=<port> in .env.`
          )
        );
      } else {
        reject(err);
      }
    };
    server.once('error', onError);
    server.listen(port, () => {
      server.removeListener('error', onError);
      resolve();
    });
  });
}

async function main() {
  let tls;
  try {
    tls = loadCerts();
  } catch (err) {
    console.error(`\n[kitvault] ${err.message}\n`);
    process.exit(1);
  }

  const { createApp } = require('./app');
  // Production: serve the built React app (npm run build) from this same HTTPS origin.
  let clientDist = null;
  if (config.env === 'production') {
    clientDist = path.resolve(__dirname, '../../client/dist');
    if (!fs.existsSync(path.join(clientDist, 'index.html'))) {
      console.error('\n[kitvault] client/dist is missing. Build the client first with:  npm run build\n');
      process.exit(1);
    }
  }
  // TLS 1.2 is the floor: older protocol versions have known weaknesses (POODLE, BEAST).
  const httpsServer = https.createServer({ ...tls, minVersion: 'TLSv1.2' }, createApp({ clientDist }));
  try {
    await listen(httpsServer, config.httpsPort, 'HTTPS_PORT');
  } catch (err) {
    // The HTTPS server IS the app: without it there is nothing to run.
    console.error(`\n[kitvault] Cannot start HTTPS: ${err.message}\n`);
    process.exit(1);
  }
  console.log(`[kitvault] HTTPS listening on https://localhost:${config.httpsPort} (${config.env})`);

  const httpServer = http.createServer(createRedirectApp());
  try {
    await listen(httpServer, config.httpPort, 'HTTP_PORT');
    console.log(`[kitvault] HTTP  listening on http://localhost:${config.httpPort} (301 -> HTTPS only)`);
  } catch (err) {
    // The redirect is a convenience; the app stays HTTPS-only either way, so keep running.
    console.warn(`[kitvault] WARNING: HTTP->HTTPS redirect not started: ${err.message}`);
  }

  // Close cleanly on Ctrl+C so in-flight requests finish and the DB pool is released.
  const shutdown = () => {
    httpServer.close();
    httpsServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) main();

module.exports = { main, loadCerts, createRedirectApp, listen, CERT_DIR };
