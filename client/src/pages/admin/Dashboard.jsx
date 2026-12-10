import { Link, useOutletContext } from 'react-router-dom';

export default function Dashboard() {
  const { stats } = useOutletContext();
  if (!stats) return <p className="loading">Loading…</p>;
  const alert = stats.flaggedUsers > 0 || stats.criticalEvents24h > 0;
  return (
    <>
      <h1 className="display">Dashboard</h1>
      {alert ? (
        <div className="alert-banner" role="alert">
          <p className="h3">Suspicious activity needs a look</p>
          <p>
            {stats.flaggedUsers} flagged {stats.flaggedUsers === 1 ? 'account' : 'accounts'} and {stats.criticalEvents24h} critical
            {stats.criticalEvents24h === 1 ? ' event' : ' events'} in the last 24 hours.
          </p>
          <div className="alert-banner__actions">
            <Link className="btn btn--small" to="/admin/users?flagged=1">Review flagged accounts</Link>
            <Link className="btn btn--small" to="/admin/logs?severity=critical">See critical events</Link>
          </div>
        </div>
      ) : (
        <p className="form-note">No flagged accounts and no critical events in the last 24 hours.</p>
      )}
      <dl className="stats">
        <div><dt>Active products</dt><dd>{stats.products}</dd></div>
        <div><dt>Accounts</dt><dd>{stats.users}</dd></div>
        <div><dt>Orders</dt><dd>{stats.orders}</dd></div>
        <div className={stats.flaggedUsers ? 'is-alert' : ''}><dt>Flagged accounts</dt><dd>{stats.flaggedUsers}</dd></div>
        <div className={stats.criticalEvents24h ? 'is-alert' : ''}><dt>Critical events, 24 h</dt><dd>{stats.criticalEvents24h}</dd></div>
      </dl>
    </>
  );
}
