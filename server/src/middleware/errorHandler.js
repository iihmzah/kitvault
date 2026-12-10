'use strict';

// Central error handling: clients get a short JSON message, never a stack trace,
// SQL error or file path (information disclosure helps attackers map the system).

function notFound(req, res) {
  res.status(404).json({ error: 'Not found' });
}

// eslint-disable-next-line no-unused-vars -- Express recognises error handlers by their 4 arguments.
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  // Body larger than the 100kb JSON limit: stops memory-exhaustion via huge payloads.
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
  // Broken JSON: generic message, without the parser's description of our internals.
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON' });

  const status = err.status || err.statusCode;
  if (status >= 400 && status < 500) return res.status(status).json({ error: 'Bad request' });

  // Full details go to the server console only (path without query string, which may hold tokens).
  console.error(`[error] ${req.method} ${req.originalUrl.split('?')[0]}:`, err);
  return res.status(500).json({ error: 'Internal server error' });
}

module.exports = { notFound, errorHandler };
