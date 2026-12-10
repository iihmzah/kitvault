import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { http } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useCart } from '../context/CartContext.jsx';
import { useToast } from '../components/Toast.jsx';
import { jod } from '../utils/format.js';

const KIT_LABEL = { home: 'Home', away: 'Away', third: 'Third', gk: 'Goalkeeper', other: null };

export default function Product() {
  const { slug } = useParams();
  const { user } = useAuth();
  const { setCart } = useCart();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [product, setProduct] = useState(undefined);
  const [variantId, setVariantId] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setProduct(undefined);
    http
      .get(`/api/products/${encodeURIComponent(slug)}`)
      .then((p) => {
        if (!live) return;
        setProduct(p);
        const first = p.variants.find((v) => v.stock > 0);
        setVariantId(first ? first.id : null);
      })
      .catch(() => live && setProduct(null));
    return () => {
      live = false;
    };
  }, [slug]);

  if (product === undefined) return <p className="loading">Loading…</p>;
  if (product === null) {
    return (
      <section className="page page--narrow empty">
        <h1 className="display">Not on the rail</h1>
        <p>This kit is not available any more.</p>
        <Link to="/shop" className="btn btn--primary">Browse the shop</Link>
      </section>
    );
  }

  const variant = product.variants.find((v) => v.id === variantId);
  const maxQty = variant ? Math.min(10, variant.stock) : 1;

  async function addToCart(e) {
    e.preventDefault();
    setError('');
    if (!user) {
      // The cart lives on the server and needs an account (spec §6).
      navigate(`/login?next=${encodeURIComponent(location.pathname)}`);
      return;
    }
    setBusy(true);
    try {
      // Only the variant and quantity are sent: the price always comes from the server.
      const cart = await http.post('/api/cart', { variantId, quantity: Number(quantity) });
      setCart(cart);
      toast.show(`Added to cart: ${product.name}, size ${variant.size}`, 'success');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page product">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/shop">Shop</Link> / <Link to={`/shop?sport=${product.sport}`}>{product.sport === 'football' ? 'Football' : 'Basketball'}</Link>
      </nav>
      <div className="product__layout">
        <div className="product__image">
          {product.era === 'vintage' && <span className="stamp">Vintage</span>}
          {product.imagePath && <img src={product.imagePath} alt={`${product.name} illustration`} width="400" height="400" />}
        </div>
        <div className="product__info">
          <p className="product__club">{product.club || 'KitVault'}{product.league ? `, ${product.league}` : ''}</p>
          <h1 className="h2">{product.name}</h1>
          <div className="product__badges">
            {product.season && <span className="badge">Season {product.season}</span>}
            <span className={`badge ${product.era === 'vintage' ? 'badge--red' : ''}`}>{product.era === 'vintage' ? 'Vintage' : 'Current'}</span>
            {KIT_LABEL[product.kitType] && <span className="badge">{KIT_LABEL[product.kitType]} kit</span>}
          </div>
          <p className="product__price">{jod(product.price)}</p>
          {product.description && <p className="product__desc">{product.description}</p>}

          <form className="form" onSubmit={addToCart}>
            <fieldset className="sizes">
              <legend>Size</legend>
              <div className="sizes__options">
                {product.variants.map((v) => (
                  <label key={v.id} className={`size${v.stock === 0 ? ' size--out' : ''}`}>
                    <input
                      type="radio"
                      name="size"
                      value={v.id}
                      checked={variantId === v.id}
                      disabled={v.stock === 0}
                      onChange={() => {
                        setVariantId(v.id);
                        setQuantity(1);
                      }}
                    />
                    <span>{v.size === 'ONE' ? 'One size' : v.size}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {variant && variant.stock <= 3 && (
              <p className="low-stock" role="status">Only {variant.stock} left in this size</p>
            )}
            {!variant && <p className="low-stock">Sold out in every size</p>}
            <div className="product__buy">
              <div className="field">
                <label htmlFor="qty">Quantity</label>
                <select id="qty" value={quantity} onChange={(e) => setQuantity(e.target.value)} disabled={!variant}>
                  {Array.from({ length: maxQty }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </div>
              <button type="submit" className="btn btn--primary" disabled={!variant || busy}>
                {user ? 'Add to cart' : 'Log in to add to cart'}
              </button>
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
          </form>
        </div>
      </div>
    </div>
  );
}
