import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { http } from '../../api/http.js';
import { useToast } from '../../components/Toast.jsx';
import { jod } from '../../utils/format.js';

export default function Products() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');

  const load = useCallback(() => {
    http.get(`/api/admin/products?limit=100${query ? `&q=${encodeURIComponent(query)}` : ''}`).then(setData).catch(() => setData({ items: [] }));
  }, [query]);
  useEffect(load, [load]);

  async function remove(p) {
    if (!window.confirm(`Hide "${p.name}" from the shop? Past orders keep it.`)) return;
    try {
      await http.del(`/api/admin/products/${p.id}`);
      toast.show(`Hidden from the shop: ${p.name}`, 'success');
      load();
    } catch (err) {
      toast.show(err.message, 'error');
    }
  }

  return (
    <>
      <div className="page__head">
        <h1 className="display">Products</h1>
        <Link to="/admin/products/new" className="btn btn--primary">Add product</Link>
      </div>
      <form className="search admin-search" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
        <label htmlFor="admin-q" className="visually-hidden">Search products</label>
        <input id="admin-q" type="search" value={q} maxLength={100} placeholder="Search name or club" onChange={(e) => setQ(e.target.value)} />
        <button className="btn btn--dark" type="submit">Search</button>
      </form>
      {!data ? <p className="loading">Loading…</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Product</th><th>Season</th><th>Price</th><th>Stock</th><th>Status</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong><br /><span className="muted">{p.club || 'No club'}, {p.era}</span></td>
                  <td>{p.season}</td>
                  <td>{jod(p.price)}</td>
                  <td>{p.totalStock}</td>
                  <td>{p.isActive ? <span className="badge badge--green">In shop</span> : <span className="badge">Hidden</span>}</td>
                  <td className="table__actions">
                    <Link className="btn btn--small" to={`/admin/products/${p.id}`}>Edit</Link>
                    {p.isActive && <button type="button" className="btn btn--small btn--danger" onClick={() => remove(p)}>Hide</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
