'use strict';

// Reusable zod building blocks for user-entered text (spec §7.5).

const { z } = require('zod');

/**
 * Free text: control characters stripped (they have no place in names or addresses and can
 * break logs/terminals), trimmed, then min/max length checked. HTML characters are kept as
 * text: React escapes them on output, so "<script>" is shown, never run.
 */
const cleanText = (min, max) =>
  z.string().max(max * 3).transform((s) => s.replace(/\p{Cc}/gu, '').trim()).pipe(z.string().min(min).max(max));

// Phone numbers: digits, spaces, + ( ) - only.
const phone = z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/);

// Postal codes: letters, digits, space, dash. "" counts as not given.
const postal = z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().regex(/^[A-Za-z0-9 -]{2,12}$/).optional());

module.exports = { cleanText, phone, postal };
