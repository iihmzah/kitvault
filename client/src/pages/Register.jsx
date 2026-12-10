import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import FormField from '../components/FormField.jsx';
import PasswordStrength, { passwordChecks } from '../components/PasswordStrength.jsx';

export default function Register() {
  const { register } = useAuth();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function onSubmit(e) {
    e.preventDefault();
    const local = {};
    if (!form.fullName.trim()) local.fullName = 'Enter your name.';
    if (!passwordChecks(form.password, form.email).every((c) => c.ok)) local.password = 'The password does not meet every rule yet.';
    if (form.password !== form.confirm) local.confirm = 'The two passwords do not match.';
    setErrors(local);
    if (Object.keys(local).length) return;

    setBusy(true);
    try {
      const res = await register({ fullName: form.fullName, email: form.email.trim(), password: form.password });
      setMessage(res.message);
    } catch (err) {
      // The server is the authority: show its per-field messages (e.g. a common password).
      setErrors({ ...err.fields, form: Object.keys(err.fields || {}).length ? '' : err.message });
    } finally {
      setBusy(false);
    }
  }

  if (message) {
    return (
      <section className="page page--narrow">
        <h1 className="display">Check your email</h1>
        <p className="lede">{message}</p>
        <p className="form-note">
          This demo store does not send real email. The verification message is stored in the mail outbox, which an
          admin can open from the admin console.
        </p>
        <Link to="/login" className="btn btn--primary">Go to log in</Link>
      </section>
    );
  }

  return (
    <section className="page page--narrow">
      <h1 className="display">Create an account</h1>
      <p className="lede">You need an account to keep a cart and order kits.</p>
      <form className="form panel" onSubmit={onSubmit} noValidate>
        {errors.form && <p className="form-error" role="alert">{errors.form}</p>}
        <FormField label="Full name" autoComplete="name" maxLength={100} value={form.fullName} onChange={set('fullName')} error={errors.fullName} />
        <FormField label="Email" type="email" autoComplete="email" maxLength={254} value={form.email} onChange={set('email')} error={errors.email} />
        <FormField label="Password" type="password" autoComplete="new-password" maxLength={128} value={form.password} onChange={set('password')} error={errors.password} />
        <PasswordStrength password={form.password} email={form.email} />
        <FormField label="Repeat password" type="password" autoComplete="new-password" maxLength={128} value={form.confirm} onChange={set('confirm')} error={errors.confirm} />
        <button type="submit" className="btn btn--primary btn--block" disabled={busy}>Create account</button>
        <p className="small muted">Already have an account? <Link to="/login">Log in</Link></p>
      </form>
    </section>
  );
}
