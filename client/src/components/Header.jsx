import { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useCart } from '../context/CartContext.jsx';

export default function Header() {
  const { user, logout } = useAuth();
  const { count } = useCart();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const close = () => setOpen(false);

  // Shop links differ only by query string, which NavLink ignores: match it explicitly.
  const shopLink = (search) => () =>
    location.pathname === '/shop' && new URLSearchParams(location.search).toString() === new URLSearchParams(search).toString() ? 'active' : '';

  async function onLogout() {
    close();
    await logout();
    navigate('/');
  }

  return (
    <header className="site-header">
      <div className="site-header__inner">
        <Link to="/" className="wordmark" onClick={close}>
          Kit<span>Vault</span>
        </Link>
        <button
          type="button"
          className="menu-toggle"
          aria-expanded={open}
          aria-controls="site-nav"
          onClick={() => setOpen((o) => !o)}
        >
          Menu
        </button>
        <nav id="site-nav" className={`site-nav${open ? ' is-open' : ''}`} aria-label="Main">
          <NavLink to="/shop" className={shopLink('')} onClick={close}>Shop all</NavLink>
          <NavLink to="/shop?era=vintage" className={shopLink('era=vintage')} onClick={close}>Vintage vault</NavLink>
          <NavLink to="/shop?sport=football" className={shopLink('sport=football')} onClick={close}>Football</NavLink>
          <NavLink to="/shop?sport=basketball" className={shopLink('sport=basketball')} onClick={close}>Basketball</NavLink>
          <span className="site-nav__spacer" />
          {user ? (
            <>
              {user.role === 'admin' && <NavLink to="/admin" onClick={close}>Admin</NavLink>}
              <NavLink to="/orders" onClick={close}>Orders</NavLink>
              <NavLink to="/profile" onClick={close}>Profile</NavLink>
              <button type="button" className="linklike" onClick={onLogout}>Log out</button>
            </>
          ) : (
            <>
              <NavLink to="/login" onClick={close}>Log in</NavLink>
              <NavLink to="/register" onClick={close}>Create account</NavLink>
            </>
          )}
          <NavLink to="/cart" className="cart-link" onClick={close} aria-label={`Cart, ${count} items`}>
            Cart <span className="cart-link__count">{count}</span>
          </NavLink>
        </nav>
      </div>
    </header>
  );
}
