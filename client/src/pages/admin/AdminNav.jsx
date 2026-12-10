import { NavLink } from 'react-router-dom';

export default function AdminNav({ alerts = 0 }) {
  return (
    <nav className="admin-nav" aria-label="Admin">
      <NavLink to="/admin" end>Dashboard{alerts > 0 && <span className="admin-nav__alert" aria-label={`${alerts} alerts`}>{alerts}</span>}</NavLink>
      <NavLink to="/admin/products">Products</NavLink>
      <NavLink to="/admin/users">Users</NavLink>
      <NavLink to="/admin/logs">Security logs</NavLink>
      <NavLink to="/admin/outbox">Mail outbox</NavLink>
    </nav>
  );
}
