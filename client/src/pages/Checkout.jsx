import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { http } from '../api/http.js';
import { useCart } from '../context/CartContext.jsx';
import FormField from '../components/FormField.jsx';
import { formatFils, jod, shippingFor, toFils } from '../utils/format.js';

const EMPTY_CARD = { cardholder: '', cardNumber: '', expMonth: '', expYear: '', cvv: '' };
const thisYear = new Date().getFullYear();

export default function Checkout() {
  const { cart, refreshCart } = useCart();
  const navigate = useNavigate();
  const [shipping, setShipping] = useState({ fullName: '', phone: '', line1: '', city: '', country: 'Jordan', postal: '' });
  const [card, setCard] = useState(EMPTY_CARD);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Pre-fill delivery details from the saved profile (decrypted by the server for its owner).
  // Only EMPTY fields are filled, so a late response never overwrites what the user typed.
  useEffect(() => {
    let live = true;
    http
      .get('/api/profile')
      .then((p) => {
        if (!live) return;
        const saved = {
          fullName: p.fullName || '',
          phone: p.phone || '',
          ...(p.address ? { line1: p.address.line1, city: p.address.city, country: p.address.country, postal: p.address.postal || '' } : {}),
        };
        setShipping((s) => {
          const next = { ...s };
          for (const [k, v] of Object.entries(saved)) if (!s[k] || (k === 'country' && s[k] === 'Jordan')) next[k] = v || s[k];
          return next;
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (cart.items.length === 0) {
    return (
      <section className="page page--narrow empty">
        <h1 className="display">Nothing to check out</h1>
        <p>Your cart is empty.</p>
        <Link to="/shop" className="btn btn--primary">Browse the shop</Link>
      </section>
    );
  }

  const subtotal = toFils(cart.subtotal);
  const ship = shippingFor(subtotal);
  const setS = (k) => (e) => setShipping({ ...shipping, [k]: e.target.value });
  const setC = (k) => (e) => setCard({ ...card, [k]: e.target.value });

  async function onSubmit(e) {
    e.preventDefault();
    setError('');
    setErrors({});
    setBusy(true);
    // Card data lives only in this one request: it is cleared from state right away,
    // whatever the outcome, so it never lingers in memory or in React dev tools.
    const payload = {
      shipping: { ...shipping, postal: shipping.postal || undefined },
      card: {
        cardholder: card.cardholder,
        cardNumber: card.cardNumber,
        expMonth: Number(card.expMonth),
        expYear: Number(card.expYear),
        cvv: card.cvv,
      },
    };
    setCard(EMPTY_CARD);
    try {
      // No prices are sent: the server computes the total from its own database.
      const order = await http.post('/api/orders/checkout', payload);
      await refreshCart();
      navigate(`/orders/${order.orderNumber}/confirmation`, { replace: true });
    } catch (err) {
      const fields = {};
      for (const [k, v] of Object.entries(err.fields || {})) fields[k.replace(/^(shipping|card)\./, '')] = v;
      setErrors(fields);
      if (err.status === 400 && Object.keys(fields).length) setError('Check the highlighted fields. Card details need to be entered again.');
      else if (err.status === 402) setError('The card was declined. No money was taken and your cart is unchanged.');
      else setError(err.message);
      if (err.status === 409) await refreshCart();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page checkout">
      <h1 className="display">Checkout</h1>
      <form className="checkout__layout" onSubmit={onSubmit} noValidate>
        <div className="form">
          {error && <p className="form-error" role="alert">{error}</p>}
          <fieldset className="panel form">
            <legend className="h3">Delivery</legend>
            <FormField label="Full name" autoComplete="name" maxLength={100} value={shipping.fullName} onChange={setS('fullName')} error={errors.fullName} />
            <FormField label="Phone" type="tel" autoComplete="tel" maxLength={20} value={shipping.phone} onChange={setS('phone')} error={errors.phone} />
            <FormField label="Street address" autoComplete="street-address" maxLength={200} value={shipping.line1} onChange={setS('line1')} error={errors.line1} />
            <div className="form-row">
              <FormField label="City" autoComplete="address-level2" maxLength={100} value={shipping.city} onChange={setS('city')} error={errors.city} />
              <FormField label="Postal code (optional)" autoComplete="postal-code" maxLength={12} value={shipping.postal} onChange={setS('postal')} error={errors.postal} />
            </div>
            <FormField label="Country" autoComplete="country-name" maxLength={64} value={shipping.country} onChange={setS('country')} error={errors.country} />
          </fieldset>

          <fieldset className="panel form">
            <legend className="h3">Payment</legend>
            <p className="form-note">
              Test mode: no real payment is made. Use 4242 4242 4242 4242 for a successful payment, or 4000 0000 0000
              0002 to see a decline. Real card numbers are refused.
            </p>
            <FormField label="Name on card" autoComplete="cc-name" maxLength={100} value={card.cardholder} onChange={setC('cardholder')} error={errors.cardholder} />
            <FormField label="Card number" inputMode="numeric" autoComplete="cc-number" maxLength={23} value={card.cardNumber} onChange={setC('cardNumber')} error={errors.cardNumber} />
            <div className="form-row">
              <FormField as="select" label="Expiry month" autoComplete="cc-exp-month" value={card.expMonth} onChange={setC('expMonth')} error={errors.expMonth}>
                <option value="">Month</option>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>{String(m).padStart(2, '0')}</option>
                ))}
              </FormField>
              <FormField as="select" label="Expiry year" autoComplete="cc-exp-year" value={card.expYear} onChange={setC('expYear')} error={errors.expYear}>
                <option value="">Year</option>
                {Array.from({ length: 12 }, (_, i) => thisYear + i).map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </FormField>
              <FormField label="Security code" type="password" inputMode="numeric" autoComplete="cc-csc" maxLength={4} value={card.cvv} onChange={setC('cvv')} error={errors.cvv} />
            </div>
          </fieldset>
        </div>

        <aside className="summary panel checkout__summary">
          <h2 className="h3">Your order</h2>
          <ul className="summary__items">
            {cart.items.map((i) => (
              <li key={i.id}>
                <span>{i.quantity} × {i.productName} ({i.size === 'ONE' ? 'one size' : i.size})</span>
                <span>{jod(i.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <dl>
            <div><dt>Subtotal</dt><dd>{jod(cart.subtotal)}</dd></div>
            <div><dt>Shipping</dt><dd>{ship === 0 ? 'Free' : jod(formatFils(ship))}</dd></div>
            <div className="summary__total"><dt>Total</dt><dd>{jod(formatFils(subtotal + ship))}</dd></div>
          </dl>
          <button type="submit" className="btn btn--primary btn--block" disabled={busy}>
            {busy ? 'Placing order…' : 'Pay and place order'}
          </button>
        </aside>
      </form>
    </div>
  );
}
