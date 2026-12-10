import { useState } from 'react';
import { Link } from 'react-router-dom';
import { http } from '../api/http.js';
import { useCart } from '../context/CartContext.jsx';
import { useToast } from '../components/Toast.jsx';
import { formatFils, jod, shippingFor, toFils, FREE_SHIPPING_FROM_FILS } from '../utils/format.js';

export default function Cart() {
  const { cart, setCart, refreshCart } = useCart();
  const toast = useToast();
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  async function changeQty(item, quantity) {
    setBusyId(item.id);
    setError('');
    try {
      setCart(await http.patch(`/api/cart/${item.id}`, { quantity: Number(quantity) }));
    } catch (err) {
      setError(`${item.productName}: ${err.message}`);
      await refreshCart();
    } finally {
      setBusyId(null);
    }
  }

  async function remove(item) {
    setBusyId(item.id);
    setError('');
    try {
      await http.del(`/api/cart/${item.id}`);
      await refreshCart();
      toast.show(`Removed ${item.productName}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  if (cart.items.length === 0) {
    return (
      <section className="page page--narrow empty">
        <h1 className="display">Your cart is empty</h1>
        <p>Pick a kit from the shop and it will wait for you here.</p>
        <Link to="/shop" className="btn btn--primary">Browse the shop</Link>
      </section>
    );
  }

  // Display estimate only; the server recomputes everything from DB prices at checkout.
  const subtotal = toFils(cart.subtotal);
  const shipping = shippingFor(subtotal);
  const missing = FREE_SHIPPING_FROM_FILS - subtotal;

  return (
    <div className="page page--medium">
      <h1 className="display">Your cart</h1>
      {error && <p className="form-error" role="alert">{error}</p>}
      <ul className="cart-lines">
        {cart.items.map((item) => (
          <li key={item.id} className="cart-line">
            <div className="cart-line__main">
              <p className="cart-line__name">{item.productName}</p>
              <p className="muted small">
                Size {item.size === 'ONE' ? 'one size' : item.size}, {jod(item.unitPrice)} each
                {item.stock <= 3 && <span className="low-stock-inline"> Only {item.stock} left.</span>}
              </p>
            </div>
            <div className="field cart-line__qty">
              <label htmlFor={`qty-${item.id}`}>Quantity</label>
              <select
                id={`qty-${item.id}`}
                value={item.quantity}
                disabled={busyId === item.id}
                onChange={(e) => changeQty(item, e.target.value)}
              >
                {Array.from({ length: Math.max(item.quantity, Math.min(10, item.stock)) }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>
            <p className="cart-line__total">{jod(item.lineTotal)}</p>
            <button type="button" className="btn btn--small btn--danger" disabled={busyId === item.id} onClick={() => remove(item)}>
              Remove
            </button>
          </li>
        ))}
      </ul>

      <div className="summary panel">
        <dl>
          <div><dt>Subtotal</dt><dd data-testid="subtotal">{jod(cart.subtotal)}</dd></div>
          <div><dt>Shipping</dt><dd>{shipping === 0 ? 'Free' : jod(formatFils(shipping))}</dd></div>
          <div className="summary__total"><dt>Estimated total</dt><dd>{jod(formatFils(subtotal + shipping))}</dd></div>
        </dl>
        <p className="muted small">
          {shipping === 0
            ? 'Shipping is free on orders from 50.000 JOD.'
            : `Shipping is 3.000 JOD. Add ${formatFils(missing)} JOD more for free shipping.`}
        </p>
        <Link to="/checkout" className="btn btn--primary btn--block">Go to checkout</Link>
      </div>
    </div>
  );
}
