// Live checklist mirroring the server's password policy (spec §7.2). Only a guide: the
// server checks again (including the common-password list) and has the final word.

export function passwordChecks(password, email) {
  const local = (email || '').split('@')[0].toLowerCase();
  const chars = [...password];
  return [
    { id: 'length', label: '10 to 128 characters', ok: chars.length >= 10 && chars.length <= 128 },
    { id: 'upper', label: 'An upper-case letter', ok: /\p{Lu}/u.test(password) },
    { id: 'lower', label: 'A lower-case letter', ok: /\p{Ll}/u.test(password) },
    { id: 'digit', label: 'A number', ok: /\p{Nd}/u.test(password) },
    { id: 'symbol', label: 'A symbol such as # or !', ok: /[^\p{L}\p{N}\s]/u.test(password) },
    {
      id: 'email',
      label: 'Does not contain your email name',
      ok: local.length < 3 || !password.toLowerCase().includes(local),
    },
  ];
}

export default function PasswordStrength({ password, email }) {
  const checks = passwordChecks(password, email);
  const passed = checks.filter((c) => c.ok).length;
  const level = passed === checks.length ? 'strong' : passed >= 4 ? 'fair' : 'weak';
  return (
    <div className="pw-strength" aria-live="polite">
      <div className={`pw-strength__bar pw-strength__bar--${level}`}>
        <span className="pw-strength__fill" data-score={passed} />
      </div>
      <ul className="pw-strength__list">
        {checks.map((c) => (
          <li key={c.id} className={c.ok ? 'is-ok' : ''}>
            <span aria-hidden="true">{c.ok ? '✓' : '○'}</span> {c.label}
          </li>
        ))}
      </ul>
      <p className="pw-strength__note">Common passwords are refused when you submit.</p>
    </div>
  );
}
