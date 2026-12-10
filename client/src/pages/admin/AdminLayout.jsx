import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { http } from '../../api/http.js';
import AdminNav from './AdminNav.jsx';

/** Shell for admin pages. Every /api/admin call is re-checked by the server (requireRole). */
export default function AdminLayout() {
  const [stats, setStats] = useState(null);
  const location = useLocation();
  // Refresh the alert badge on every admin page change.
  useEffect(() => {
    http.get('/api/admin/dashboard').then(setStats).catch(() => setStats(null));
  }, [location.pathname]);
  const alerts = stats ? stats.flaggedUsers + stats.criticalEvents24h : 0;
  return (
    <div className="page admin">
      <AdminNav alerts={alerts} />
      <Outlet context={{ stats }} />
    </div>
  );
}
