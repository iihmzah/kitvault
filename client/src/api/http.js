// Small fetch wrapper for the KitVault API.
// - credentials 'same-origin': the session cookie goes only to our own origin.
// - every state-changing request carries the CSRF token in X-CSRF-Token (spec §7.6).
// - errors become ApiError { status, message, fields } with a message safe to show.

let csrfToken = null;

export class ApiError extends Error {
  constructor(status, message, fields = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

// Clear, actionable text for statuses whose server message is generic.
const STATUS_MESSAGES = {
  401: 'Please log in to continue.',
  403: 'You do not have access to this.',
  413: 'That file or request is too large.',
  423: 'This account is temporarily locked after too many failed attempts. Try again in 15 minutes.',
  429: 'Too many attempts. Wait a few minutes, then try again.',
  500: 'Something went wrong on our side. Please try again.',
};

/** Use a token the server handed out (login and password change start a new session). */
export function setCsrfToken(token) {
  csrfToken = token;
}

async function fetchCsrfToken() {
  const res = await fetch('/api/csrf-token', { credentials: 'same-origin' });
  if (!res.ok) throw new ApiError(res.status, STATUS_MESSAGES[res.status] || 'Could not reach the server.');
  csrfToken = (await res.json()).csrfToken;
}

async function request(method, path, body, isRetry = false) {
  const headers = { Accept: 'application/json' };
  const options = { method, credentials: 'same-origin', headers };
  if (body instanceof FormData) {
    // The browser sets the multipart boundary itself.
    options.body = body;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  if (method !== 'GET') {
    if (!csrfToken) await fetchCsrfToken();
    headers['X-CSRF-Token'] = csrfToken;
  }

  let res;
  try {
    res = await fetch(path, options);
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
  let data = null;
  if (res.status !== 204) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }

  // The token belongs to the session; after a timeout or a new session it is stale.
  // Fetch a fresh one and retry ONCE (never loop).
  if (res.status === 403 && data && data.error === 'Invalid CSRF token' && !isRetry) {
    csrfToken = null;
    return request(method, path, body, true);
  }
  // 401 = the server has no (valid) session for us any more: idle timeout, 8 h limit,
  // deactivation or a password change elsewhere. Tell the app so it stops showing a logged-in
  // user. Login (wrong password) and /me (the check itself) answer 401 by design.
  if (res.status === 401 && unauthorizedHandler && path !== '/api/auth/login' && path !== '/api/auth/me') {
    csrfToken = null;
    unauthorizedHandler();
  }
  if (!res.ok) {
    const generic = !data || !data.error || data.error === 'Bad request';
    const message = res.status === 423 || res.status === 429 || generic ? STATUS_MESSAGES[res.status] || 'Request failed.' : data.error;
    throw new ApiError(res.status, message, (data && data.fields) || {});
  }
  if (data && typeof data.csrfToken === 'string') csrfToken = data.csrfToken;
  return data;
}

let unauthorizedHandler = null;
/** AuthContext registers what to do when the server says the session has ended. */
export function onUnauthorized(fn) {
  unauthorizedHandler = fn;
}

export const http = {
  get: (path) => request('GET', path),
  post: (path, body) => request('POST', path, body ?? {}),
  put: (path, body) => request('PUT', path, body ?? {}),
  patch: (path, body) => request('PATCH', path, body ?? {}),
  del: (path) => request('DELETE', path),
  upload: (path, formData) => request('POST', path, formData),
};
