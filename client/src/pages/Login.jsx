import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import FormField from '../components/FormField.jsx';
import { safeNext } from '../utils/safeNext.js';

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Only internal paths are followed after login (no open redirect via ?next=).
  const next = safeNext(params.get('next'));
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={next} replace />;

  async function onSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(form.email.trim(), form.password);
      navigate(next, { replace: true });
    } catch (err) {
      // 401 is deliberately vague ("Invalid email or password"); 423 / 429 / 403 explain what to do.
      setError(err.message);
      setForm((f) => ({ ...f, password: '' }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page page--narrow">
      <h1 className="display">Log in</h1>
      <p className="lede">Your cart, orders and profile are waiting.</p>
      <form className="form panel" onSubmit={onSubmit} noValidate>
        {error && <p className="form-error" role="alert">{error}</p>}
        <FormField label="Email" type="email" autoComplete="email" required maxLength={254}
          value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <FormField label="Password" type="password" autoComplete="current-password" required maxLength={128}
          value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <button type="submit" className="btn btn--primary btn--block" disabled={busy}>Log in</button>
        <p className="small muted">New to KitVault? <Link to="/register">Create an account</Link></p>
      </form>
    </section>
  );
}
