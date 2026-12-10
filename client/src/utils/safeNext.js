// Where to go after login. Only same-site paths are accepted: "//evil.com", "/\\evil.com"
// or "https://evil.com" in ?next= would otherwise turn our login page into an open redirect.
export function safeNext(value, fallback = '/') {
  if (typeof value !== 'string') return fallback;
  if (!value.startsWith('/') || value.startsWith('//') || /[\\\s]/.test(value)) return fallback;
  return value;
}
