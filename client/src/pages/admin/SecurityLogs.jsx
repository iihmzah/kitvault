import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { http } from '../../api/http.js';
import { dateTime } from '../../utils/format.js';

const TYPES = ['LOGIN_SUCCESS', 'LOGIN_FAILED', 'ACCOUNT_LOCKED', 'LOGOUT', 'PASSWORD_CHANGED', 'CSRF_REJECTED', 'ACCESS_DENIED',
  'RATE_LIMITED', 'VALIDATION_REJECTED', 'SUSPICIOUS_FLAGGED', 'ADMIN_ACTION', 'ORDER_PLACED', 'PAYMENT_DECLINED'];
const KEYS = ['type', 'severity', 'userId', 'from', 'to', 'page'];

export default function SecurityLogs() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const qs = KEYS.filter((k) => params.get(k)).map((k) => `${k}=${encodeURIComponent(params.get(k))}`).join('&');

  useEffect(() => {
    let live = true;
    setError('');
    http.get(`/api/admin/logs?limit=50&${qs}`)
      .then((d) => live && setData(d))
      .catch((err) => {
        if (!live) return;
        setData({ items: [], total: 0, page: 1, pages: 0 });
        setError(err.status === 400 ? 'Some filters are not valid.' : err.message);
      });
    return () => {
      live = false;
    };
  }, [qs]);

  function update(k, v) {
    // Live URL, not the last render's params (see Shop.jsx): quick filter changes must not undo each other.
    const next = new URLSearchParams(window.location.search);
    if (v) next.set(k, v); else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next);
  }
  const page = Number(params.get('page') || 1);

  return (
    <>
      <h1 className="display">Security logs</h1>
      <form className="log-filters" onSubmit={(e) => e.preventDefault()}>
        <div className="field">
          <label htmlFor="lf-type">Event</label>
          <select id="lf-type" value={params.get('type') || ''} onChange={(e) => update('type', e.target.value)}>
            <option value="">All events</option>
            {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="lf-sev">Severity</label>
          <select id="lf-sev" value={params.get('severity') || ''} onChange={(e) => update('severity', e.target.value)}>
            <option value="">All</option><option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="lf-user">User id</label>
          <input id="lf-user" type="number" min="1" value={params.get('userId') || ''} onChange={(e) => update('userId', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="lf-from">From</label>
          <input id="lf-from" type="date" value={params.get('from') || ''} onChange={(e) => update('from', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="lf-to">To</label>
          <input id="lf-to" type="date" value={params.get('to') || ''} onChange={(e) => update('to', e.target.value)} />
        </div>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!data ? <p className="loading">Loading…</p> : (
        <>
          <p className="muted">{data.total} events</p>
          <div className="table-wrap">
            <table className="table logs">
              <thead><tr><th>Time</th><th>Severity</th><th>Event</th><th>User</th><th>IP</th><th>Details</th></tr></thead>
              <tbody>
                {data.items.map((l) => (
                  <tr key={l.id} className={`sev--${l.severity}`}>
                    <td>{dateTime(l.createdAt)}</td>
                    <td><span className={`badge sev-badge sev-badge--${l.severity}`}>{l.severity}</span></td>
                    <td>{l.type}</td>
                    <td>{l.userEmail || (l.userId ? `#${l.userId}` : '')}{l.adminId ? <><br /><span className="muted">by admin #{l.adminId}</span></> : null}</td>
                    <td>{l.ip}</td>
                    {/* Details are shown as JSON TEXT: React escapes it, so logged attack strings cannot run here. */}
                    <td><code className="logs__details">{JSON.stringify(l.details)}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.pages > 1 && (
            <nav className="pager" aria-label="Pages">
              <button type="button" className="btn btn--small" disabled={page <= 1} onClick={() => update('page', String(page - 1))}>Previous</button>
              <span>Page {data.page} of {data.pages}</span>
              <button type="button" className="btn btn--small" disabled={page >= data.pages} onClick={() => update('page', String(page + 1))}>Next</button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
