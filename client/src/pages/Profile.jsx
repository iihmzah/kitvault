import { useEffect, useState } from 'react';
import { http } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import FormField from '../components/FormField.jsx';
import PasswordStrength, { passwordChecks } from '../components/PasswordStrength.jsx';

const EMPTY_PW = { currentPassword: '', newPassword: '', confirm: '' };

export default function Profile() {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [pw, setPw] = useState(EMPTY_PW);
  const [pwErrors, setPwErrors] = useState({});
  const [busy, setBusy] = useState('');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    // Ignore a response that arrives after this effect was cleaned up (StrictMode runs effects
    // twice in development): a late reply must never overwrite what the user is typing.
    let live = true;
    http.get('/api/profile').then((p) => {
      if (!live) return;
      setProfile(p);
      setForm({
        fullName: p.fullName,
        phone: p.phone || '',
        line1: p.address?.line1 || '',
        city: p.address?.city || '',
        country: p.address?.country || '',
        postal: p.address?.postal || '',
      });
    }).catch((err) => {
      // A 401 is handled globally (back to log in); anything else is shown instead of "Loading…" forever.
      if (live && err.status !== 401) setLoadError(err.message);
    });
    return () => {
      live = false;
    };
  }, []);

  if (loadError) return <p className="form-error" role="alert">Could not load your profile: {loadError}</p>;
  if (!form) return <p className="loading">Loading…</p>;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function saveProfile(e) {
    e.preventDefault();
    setErrors({});
    setBusy('profile');
    const hasAddress = form.line1 || form.city || form.country || form.postal;
    try {
      const saved = await http.put('/api/profile', {
        fullName: form.fullName,
        phone: form.phone.trim() ? form.phone : null,
        address: hasAddress ? { line1: form.line1, city: form.city, country: form.country, postal: form.postal } : null,
      });
      setProfile(saved);
      await refresh();
      toast.show('Profile saved', 'success');
    } catch (err) {
      const fields = {};
      for (const [k, v] of Object.entries(err.fields || {})) fields[k.replace(/^address\./, '')] = v;
      setErrors({ ...fields, form: Object.keys(fields).length ? '' : err.message });
    } finally {
      setBusy('');
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    const local = {};
    if (!passwordChecks(pw.newPassword, user.email).every((c) => c.ok)) local.newPassword = 'The new password does not meet every rule yet.';
    if (pw.newPassword !== pw.confirm) local.confirm = 'The two passwords do not match.';
    setPwErrors(local);
    if (Object.keys(local).length) return;
    setBusy('password');
    try {
      // The server starts a new session and returns a new CSRF token (http.js stores it).
      await http.post('/api/profile/password', { currentPassword: pw.currentPassword, newPassword: pw.newPassword });
      setPw(EMPTY_PW);
      toast.show('Password changed. You were logged out on every other device.', 'success');
    } catch (err) {
      setPwErrors({ ...err.fields, form: Object.keys(err.fields || {}).length ? '' : err.message });
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="page page--medium">
      <h1 className="display">Profile</h1>
      <p className="muted">Signed in as {profile.email}. Your phone number and address are stored encrypted.</p>

      <form className="panel form" onSubmit={saveProfile} noValidate>
        <h2 className="h3">Your details</h2>
        {errors.form && <p className="form-error" role="alert">{errors.form}</p>}
        <FormField label="Full name" autoComplete="name" maxLength={100} value={form.fullName} onChange={set('fullName')} error={errors.fullName} />
        <FormField label="Phone" type="tel" autoComplete="tel" maxLength={20} value={form.phone} onChange={set('phone')} error={errors.phone} />
        <FormField label="Street address" autoComplete="street-address" maxLength={200} value={form.line1} onChange={set('line1')} error={errors.line1} />
        <div className="form-row">
          <FormField label="City" autoComplete="address-level2" maxLength={100} value={form.city} onChange={set('city')} error={errors.city} />
          <FormField label="Postal code" autoComplete="postal-code" maxLength={12} value={form.postal} onChange={set('postal')} error={errors.postal} />
        </div>
        <FormField label="Country" autoComplete="country-name" maxLength={64} value={form.country} onChange={set('country')} error={errors.country} />
        <button type="submit" className="btn btn--dark" disabled={busy === 'profile'}>Save details</button>
      </form>

      <form className="panel form profile__password" onSubmit={changePassword} noValidate>
        <h2 className="h3">Change password</h2>
        {pwErrors.form && <p className="form-error" role="alert">{pwErrors.form}</p>}
        <FormField label="Current password" type="password" autoComplete="current-password" maxLength={128}
          value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} error={pwErrors.currentPassword} />
        <FormField label="New password" type="password" autoComplete="new-password" maxLength={128}
          value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} error={pwErrors.newPassword} />
        <PasswordStrength password={pw.newPassword} email={user.email} />
        <FormField label="Repeat new password" type="password" autoComplete="new-password" maxLength={128}
          value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} error={pwErrors.confirm} />
        <button type="submit" className="btn btn--dark" disabled={busy === 'password'}>Change password</button>
      </form>
    </div>
  );
}
