import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

/**
 * Hides admin pages from non-admins. This is NOT the security control - every /api/admin
 * request is checked by requireRole('admin') on the server, whatever the browser shows.
 */
export default function AdminRoute() {
  const { user, loading } = useAuth();
  if (loading) return <p className="loading">Loading…</p>;
  if (!user) return <Navigate to="/login?next=%2Fadmin" replace />;
  if (user.role !== 'admin') return <Navigate to="/" replace />;
  return <Outlet />;
}
