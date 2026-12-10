'use strict';

// Simulated card payment (spec §7.8). No real money and no real cards: only documented test
// numbers are accepted. The result carries brand, last 4 digits and a random token - the
// card number, CVV and expiry are used for the checks below and then simply forgotten
// (never returned, stored or logged), as a real gateway integration would do (PCI DSS).

const crypto = require('crypto');

/** An error whose message is safe to show the user; status is the HTTP status. */
class PaymentError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'PaymentError';
    this.status = status;
  }
}

// The ONLY numbers this simulator will charge (Stripe-style test cards, see README).
const TEST_CARDS = Object.freeze({
  '4242424242424242': 'approved',
  '4000000000000002': 'declined',
});

/** Luhn checksum: catches typos and random digit strings, as real card forms do. */
function luhnValid(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function brandOf(digits) {
  if (digits.startsWith('4')) return 'Visa';
  if (/^5[1-5]/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'Amex';
  return 'Card';
}

/** A card is valid up to the END of its expiry month (UTC). */
function notExpired(month, year) {
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) return false;
  const now = new Date();
  return year > now.getUTCFullYear() || (year === now.getUTCFullYear() && month >= now.getUTCMonth() + 1);
}

/**
 * charge({ cardNumber, expMonth, expYear, cvv, cardholder, amountFils })
 *   -> { status: 'approved'|'declined', brand, last4, simToken }
 * Throws PaymentError(422) for invalid data or a non-test card.
 */
function charge({ cardNumber, expMonth, expYear, cvv }) {
  const digits = String(cardNumber).replace(/[ -]/g, '');
  if (!/^\d{12,19}$/.test(digits) || !luhnValid(digits)) throw new PaymentError(422, 'Invalid card number');
  if (!notExpired(expMonth, expYear)) throw new PaymentError(422, 'Card has expired');
  // CVV is only checked for format; it is never kept (not even here: no variable outlives this call).
  if (!/^\d{3,4}$/.test(String(cvv))) throw new PaymentError(422, 'Invalid CVV');
  // A real-looking card that is not a documented test card is refused: this demo must never
  // be used with real card data (submission rules 6-7).
  const outcome = TEST_CARDS[digits];
  if (!outcome) throw new PaymentError(422, 'Use a test card');

  return {
    status: outcome,
    brand: brandOf(digits),
    last4: digits.slice(-4),
    // Random reference standing in for a gateway token: unguessable, reveals nothing about the card.
    simToken: `sim_${crypto.randomBytes(16).toString('hex')}`,
  };
}

module.exports = { charge, PaymentError, luhnValid };
