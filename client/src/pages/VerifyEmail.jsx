import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { http } from '../api/http.js';

export default function VerifyEmail() {
  const [params] = useSearchParams();
  const [state, setState] = useState({ status: 'working', message: '' });
  // The token is single-use. React StrictMode runs effects twice in development, so make
  // sure it is sent only once (a second send would report "invalid or expired").
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    const token = params.get('token') || '';
    http
      .get(`/api/auth/verify?token=${encodeURIComponent(token)}`)
      .then((d) => setState({ status: 'ok', message: d.message }))
      .catch((err) => setState({ status: 'error', message: err.status === 400 ? 'This verification link is invalid, expired or already used.' : err.message }));
  }, [params]);

  return (
    <section className="page page--narrow">
      {state.status === 'working' && <p className="loading">Checking your link…</p>}
      {state.status === 'ok' && (
        <>
          <h1 className="display">Email verified</h1>
          <p className="lede">{state.message}</p>
          <Link to="/login" className="btn btn--primary">Log in</Link>
        </>
      )}
      {state.status === 'error' && (
        <>
          <h1 className="display">Link not valid</h1>
          <p className="form-error" role="alert">{state.message}</p>
          <p>If you already verified your email, you can simply log in.</p>
          <Link to="/login" className="btn">Go to log in</Link>
        </>
      )}
    </section>
  );
}
