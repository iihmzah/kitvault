import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { http } from '../api/http.js';
import { dateTime, jod } from '../utils/format.js';

export default function Orders() {
  const [orders, setOrders] = useState(null);
  useEffect(() => {
    http.get('/api/orders').then((d) => setOrders(d.orders)).catch(() => setOrders([]));
  }, []);

  if (orders === null) return <p className="loading">Loading…</p>;
  return (
    <div className="page page--medium">
      <h1 className="display">Your orders</h1>
      {orders.length === 0 ? (
        <div className="empty">
          <p>You have not ordered anything yet.</p>
          <Link to="/shop" className="btn btn--primary">Browse the shop</Link>
        </div>
      ) : (
        <ul className="order-list">
          {orders.map((o) => (
            <li key={o.orderNumber}>
              <Link to={`/orders/${o.orderNumber}`} className="order-row">
                <span className="order-row__number">{o.orderNumber}</span>
                <span className="muted">{dateTime(o.createdAt)}</span>
                <span>{o.itemCount} {o.itemCount === 1 ? 'item' : 'items'}</span>
                <span className="order-row__total">{jod(o.total)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
