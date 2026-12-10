/** "79.000" -> "79.000 JOD" (prices come from the server as exact strings; no float maths here). */
export const jod = (amount) => `${amount} JOD`;

export const dateTime = (iso) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
