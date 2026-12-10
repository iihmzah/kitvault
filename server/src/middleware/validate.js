'use strict';

// Input validation with zod (spec §7.5). Every route declares what it accepts; anything
// else is rejected before it reaches a service or SQL query. Allow-listing is safer than
// trying to spot "bad" input.

const { logEvent } = require('../security/logger');

const LOCATIONS = ['params', 'query', 'body'];

/**
 * validate({ body?, query?, params? }) -> middleware.
 * On success the parsed values REPLACE req.body/query/params, so unknown fields are
 * stripped (zod objects drop unlisted keys) and handlers never see unexpected data
 * such as an injected "role": "admin" (mass assignment).
 * On failure: 400 { error: 'Validation failed', fields: { name: message } }.
 */
function validate(schemas) {
  return async function validator(req, res, next) {
    const fields = {};
    const parsed = {};
    for (const loc of LOCATIONS) {
      const schema = schemas[loc];
      if (!schema) continue;
      const result = schema.safeParse(req[loc] ?? {});
      if (result.success) {
        parsed[loc] = result.data;
      } else {
        for (const issue of result.error.issues) {
          const key = issue.path.length ? issue.path.join('.') : loc;
          // zod messages describe the rule broken, never echo the submitted value.
          if (!fields[key]) fields[key] = issue.message;
        }
      }
    }

    if (Object.keys(fields).length) {
      // Field NAMES only: values may be passwords or attack payloads.
      await logEvent({
        type: 'VALIDATION_REJECTED',
        severity: 'info',
        req,
        details: { method: req.method, path: req.originalUrl.split('?')[0], fields: Object.keys(fields) },
      });
      return res.status(400).json({ error: 'Validation failed', fields });
    }
    for (const loc of Object.keys(parsed)) req[loc] = parsed[loc];
    return next();
  };
}

module.exports = { validate };
