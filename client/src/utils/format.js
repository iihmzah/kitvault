/** "79.000" -> "79.000 JOD" (prices come from the server as exact strings; no float maths here). */
export const jod = (amount) => `${amount} JOD`;

export const dateTime = (iso) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** "79.500" -> 79500 fils (integer maths for display totals; the server is the authority). */
export function toFils(amount) {
  const [whole, frac = ''] = String(amount).split('.');
  return Number(whole) * 1000 + Number(frac.padEnd(3, '0').slice(0, 3));
}

export const formatFils = (fils) => `${Math.floor(fils / 1000)}.${String(fils % 1000).padStart(3, '0')}`;

// Mirrors the server rule (Global Constraints): 3.000 JOD, free from 50.000 JOD.
export const SHIPPING_FILS = 3000;
export const FREE_SHIPPING_FROM_FILS = 50000;
export const shippingFor = (subtotalFils) => (subtotalFils >= FREE_SHIPPING_FROM_FILS ? 0 : SHIPPING_FILS);
