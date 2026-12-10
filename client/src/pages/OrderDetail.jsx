import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { http } from '../api/http.js';
import { dateTime, jod } from '../utils/format.js';

/** Order detail; with confirmation=true it is the "thank you" page shown right after paying. */
export default function OrderDetail({ confirmation = false }) {
  const { orderNumber } = useParams();
  const [order, setOrder] = useState(undefined);

  useEffect(() => {
    // The server only returns the order if it belongs to the logged-in user (404 otherwise).
    http.get(`/api/orders/${encodeURIComponent(orderNumber)}`).then(setOrder).catch(() => setOrder(null));
  }, [orderNumber]);

  if (order === undefined) return <p className="loading">Loading…</p>;
  if (order === null) {
    return (
      <section className="page page--narrow empty">
        <h1 className="display">Order not found</h1>
        <p>Check the order number, or open the list of your orders.</p>
        <Link to="/orders" className="btn btn--primary">Your orders</Link>
      </section>
    );
  }

  const a = order.shipTo;
  return (
    <div className="page page--medium order">
      {confirmation ? (
        <div className="ticket">
          <p className="ticket__label">Order placed</p>
          <h1 className="display">Thank you, {a.fullName}.</h1>
          <p className="lede">
            Your order <strong data-testid="order-number">{order.orderNumber}</strong> is paid. A confirmation email is
            on its way.
          </p>
        </div>
      ) : (
        <>
          <nav className="crumbs" aria-label="Breadcrumb"><Link to="/orders">Your orders</Link></nav>
          <h1 className="display" data-testid="order-number">{order.orderNumber}</h1>
          <p className="muted">Placed {dateTime(order.createdAt)}</p>
        </>
      )}

      <div className="order__grid">
        <section className="panel">
          <h2 className="h3">Items</h2>
          <ul className="summary__items">
            {order.items.map((i, idx) => (
              <li key={idx}>
                <span>{i.quantity} × {i.productName} ({i.size === 'ONE' ? 'one size' : i.size})</span>
                <span>{jod(i.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <dl className="summary">
            <div><dt>Subtotal</dt><dd>{jod(order.subtotal)}</dd></div>
            <div><dt>Shipping</dt><dd>{order.shipping === '0.000' ? 'Free' : jod(order.shipping)}</dd></div>
            <div className="summary__total"><dt>Total paid</dt><dd>{jod(order.total)}</dd></div>
          </dl>
        </section>
        <section className="panel">
          <h2 className="h3">Delivery to</h2>
          <address className="order__address">
            {a.fullName}<br />{a.line1}<br />{a.city}{a.postal ? ` ${a.postal}` : ''}<br />{a.country}<br />{a.phone}
          </address>
          {order.payment && (
            <>
              <h2 className="h3">Payment</h2>
              <p>{order.payment.brand} {order.payment.card}, {order.payment.status}</p>
            </>
          )}
        </section>
      </div>
      {confirmation && <Link to="/shop" className="btn">Keep shopping</Link>}
    </div>
  );
}
