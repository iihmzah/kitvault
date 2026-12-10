'use strict';

// Money helpers. Amounts are DECIMAL strings from MySQL ("79.00"); all arithmetic happens in
// integer fils (1 JOD = 1000 fils) so JavaScript floating point can never round a total wrongly.

/** "79.5" / "79.00" -> 79500 (fils). Parses the string digit by digit, no float maths. */
function toFils(decimal) {
  const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(String(decimal));
  if (!m) throw new Error('Invalid money amount');
  return Number(m[1]) * 1000 + Number((m[2] || '').padEnd(3, '0'));
}

/** 79500 -> "79.500" (JOD is shown with 3 decimals). */
function formatJod(fils) {
  return `${Math.floor(fils / 1000)}.${String(fils % 1000).padStart(3, '0')}`;
}

module.exports = { toFils, formatJod };
