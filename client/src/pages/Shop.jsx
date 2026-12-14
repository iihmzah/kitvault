import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { http } from '../api/http.js';
import ProductCard from '../components/ProductCard.jsx';

// The URL is the single source of truth for filters, so results can be bookmarked/shared.
// Values are passed to the API as query parameters; the server validates every one of them.
const FILTER_KEYS = ['q', 'sport', 'category', 'era', 'club', 'season', 'minPrice', 'maxPrice', 'sort', 'page'];

const SPORTS = [['', 'All sports'], ['football', 'Football'], ['basketball', 'Basketball']];
const CATEGORIES = [['', 'Everything'], ['jersey', 'Shirts and jerseys'], ['shorts', 'Shorts'], ['socks', 'Socks'], ['ball', 'Balls'], ['scarf', 'Scarves'], ['accessory', 'Accessories']];
const ERAS = [['', 'Current and vintage'], ['current', 'Current season'], ['vintage', 'Vintage']];
const SORTS = [['newest', 'Newest first'], ['price_asc', 'Price, low to high'], ['price_desc', 'Price, high to low'], ['name', 'Name, A to Z']];

function Select({ label, name, value, options, onChange }) {
  return (
    <div className="field">
      <label htmlFor={`f-${name}`}>{label}</label>
      <select id={`f-${name}`} name={name} value={value} onChange={(e) => onChange(name, e.target.value)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>{text}</option>
        ))}
      </select>
    </div>
  );
}

export default function Shop() {
  const [params, setParams] = useSearchParams();
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [options, setOptions] = useState({ clubs: [], seasons: [] });
  const [q, setQ] = useState(params.get('q') || '');
  const [price, setPrice] = useState({ minPrice: params.get('minPrice') || '', maxPrice: params.get('maxPrice') || '' });

  const get = (k) => params.get(k) || '';
  const queryString = FILTER_KEYS.filter((k) => params.get(k)).map((k) => `${k}=${encodeURIComponent(params.get(k))}`).join('&');

  useEffect(() => {
    http.get('/api/products/filters').then(setOptions).catch(() => {});
  }, []);

  useEffect(() => {
    let live = true;
    setError('');
    http
      .get(`/api/products?limit=12&${queryString}`)
      .then((d) => live && setResult(d))
      .catch((err) => {
        if (!live) return;
        setResult({ items: [], total: 0, page: 1, pages: 0 });
        setError(err.status === 400 ? 'Some filters are not valid. Check the price range and try again.' : err.message);
      });
    return () => {
      live = false;
    };
  }, [queryString]);

  function update(changes) {
    // Start from the LIVE URL, not the `params` of the last render: navigations are applied in a
    // React transition, so a quick second change (e.g. "Clear all filters" then picking an era)
    // could otherwise rebuild the URL from stale params and bring back a cleared search.
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(changes)) {
      if (v === '' || v === undefined || v === null) next.delete(k);
      else next.set(k, v);
    }
    // Any filter change starts again at page 1.
    if (!('page' in changes)) next.delete('page');
    setParams(next);
  }

  const onSelect = (name, value) => update({ [name]: value });
  const page = Number(get('page') || 1);

  return (
    <div className="page shop">
      <div className="page__head">
        <div>
          <h1 className="display">{get('era') === 'vintage' ? 'Vintage vault' : 'The shop'}</h1>
          <p className="muted" aria-live="polite">
            {result ? `${result.total} ${result.total === 1 ? 'item' : 'items'}` : 'Loading…'}
          </p>
        </div>
        <form
          className="search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            update({ q: q.trim() });
          }}
        >
          <label htmlFor="shop-q" className="visually-hidden">Search clubs and kits</label>
          <input id="shop-q" type="search" value={q} maxLength={100} placeholder="Search a club or kit" onChange={(e) => setQ(e.target.value)} />
          <button type="submit" className="btn btn--dark">Search</button>
        </form>
      </div>

      <div className="shop__layout">
        <details className="filters" open>
          <summary>Filters</summary>
          <div className="filters__body">
            <Select label="Sport" name="sport" value={get('sport')} options={SPORTS} onChange={onSelect} />
            <Select label="Category" name="category" value={get('category')} options={CATEGORIES} onChange={onSelect} />
            <Select label="Era" name="era" value={get('era')} options={ERAS} onChange={onSelect} />
            <Select label="Club" name="club" value={get('club')} options={[['', 'All clubs'], ...options.clubs.map((c) => [c, c])]} onChange={onSelect} />
            <Select label="Season" name="season" value={get('season')} options={[['', 'All seasons'], ...options.seasons.map((s) => [s, s])]} onChange={onSelect} />
            <form
              className="filters__price"
              onSubmit={(e) => {
                e.preventDefault();
                update(price);
              }}
            >
              <div className="field">
                <label htmlFor="f-min">Min price (JOD)</label>
                <input id="f-min" type="number" min="0" step="1" inputMode="decimal" value={price.minPrice} onChange={(e) => setPrice({ ...price, minPrice: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="f-max">Max price (JOD)</label>
                <input id="f-max" type="number" min="0" step="1" inputMode="decimal" value={price.maxPrice} onChange={(e) => setPrice({ ...price, maxPrice: e.target.value })} />
              </div>
              <button type="submit" className="btn btn--small">Apply price</button>
            </form>
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                setQ('');
                setPrice({ minPrice: '', maxPrice: '' });
                setParams(new URLSearchParams());
              }}
            >
              Clear all filters
            </button>
          </div>
        </details>

        <section className="shop__results" aria-label="Results">
          <div className="shop__sort">
            <Select label="Sort by" name="sort" value={get('sort') || 'newest'} options={SORTS} onChange={onSelect} />
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          {result && result.items.length === 0 && !error && (
            <div className="empty panel">
              <h2 className="h3">Nothing on this rail</h2>
              <p>No kits match these filters. Remove a filter or search for another club.</p>
            </div>
          )}
          {result && result.items.length > 0 && (
            <div className="grid">
              {result.items.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          )}
          {result && result.pages > 1 && (
            <nav className="pager" aria-label="Pages">
              <button type="button" className="btn btn--small" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
                Previous
              </button>
              <span>
                Page {result.page} of {result.pages}
              </span>
              <button type="button" className="btn btn--small" disabled={page >= result.pages} onClick={() => update({ page: String(page + 1) })}>
                Next
              </button>
            </nav>
          )}
        </section>
      </div>
    </div>
  );
}
