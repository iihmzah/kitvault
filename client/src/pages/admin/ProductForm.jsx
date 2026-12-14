import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { http } from '../../api/http.js';
import { useToast } from '../../components/Toast.jsx';
import FormField from '../../components/FormField.jsx';

const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'ONE'];
const EMPTY = {
  name: '', slug: '', sport: 'football', category: 'jersey', club: '', league: '', season: '', era: 'current',
  kitType: 'home', description: '', price: '', isActive: true, variants: [{ size: 'M', stock: 5 }],
};

export default function ProductForm() {
  const { id } = useParams();
  const isNew = id === undefined;
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState(isNew ? EMPTY : null);
  const [imagePath, setImagePath] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState(null);

  useEffect(() => {
    if (isNew) return undefined;
    let live = true;
    http.get(`/api/admin/products/${id}`).then((p) => {
      if (!live) return;
      setImagePath(p.imagePath);
      setForm({
        name: p.name, slug: p.slug, sport: p.sport, category: p.category, club: p.club || '', league: p.league || '',
        season: p.season || '', era: p.era, kitType: p.kitType, description: p.description || '',
        price: p.price.replace(/0$/, ''), isActive: p.isActive,
        // loadedStock lets the server spot a sale made while this form is open (no resurrected stock).
        variants: p.variants.map((v) => ({ size: v.size, stock: v.stock, loadedStock: v.stock })),
      });
    }).catch(() => live && setForm(false));
    return () => {
      live = false;
    };
  }, [id, isNew]);

  if (form === null) return <p className="loading">Loading…</p>;
  if (form === false) return <p className="form-error">Product not found.</p>;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const setVariant = (i, k, v) => setForm({ ...form, variants: form.variants.map((row, j) => (j === i ? { ...row, [k]: v } : row)) });
  const unusedSize = SIZES.find((s) => !form.variants.some((v) => v.size === s));

  async function onSubmit(e) {
    e.preventDefault();
    setErrors({});
    setBusy(true);
    const body = {
      ...form,
      slug: form.slug || undefined,
      variants: form.variants.map((v) => ({ size: v.size, stock: Number(v.stock), ...(v.loadedStock !== undefined ? { loadedStock: v.loadedStock } : {}) })),
    };
    try {
      const saved = isNew ? await http.post('/api/admin/products', body) : await http.put(`/api/admin/products/${id}`, body);
      toast.show(isNew ? `Product added: ${saved.name}` : `Product saved: ${saved.name}`, 'success');
      // After creating, continue on the edit page so an image can be uploaded.
      if (isNew) navigate(`/admin/products/${saved.id}`, { replace: true });
      // Show the stock as saved (untouched sizes keep their live value) and compare against it next time.
      else setForm((f) => ({ ...f, variants: saved.variants.map((v) => ({ size: v.size, stock: v.stock, loadedStock: v.stock })) }));
    } catch (err) {
      setErrors({ ...err.fields, form: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function upload(e) {
    e.preventDefault();
    if (!file) return;
    const data = new FormData();
    data.append('image', file);
    setBusy(true);
    try {
      // The server checks size (2 MB) and the real file type (magic bytes), and renames it.
      const res = await http.upload(`/api/admin/products/${id}/image`, data);
      setImagePath(res.imagePath);
      setFile(null);
      e.target.reset();
      toast.show('Image uploaded', 'success');
    } catch (err) {
      toast.show(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb"><Link to="/admin/products">Products</Link></nav>
      <h1 className="display">{isNew ? 'Add product' : form.name}</h1>
      <div className="product-form">
        <form className="panel form" onSubmit={onSubmit} noValidate>
          {errors.form && <p className="form-error" role="alert">{errors.form}</p>}
          <FormField label="Name" maxLength={150} value={form.name} onChange={set('name')} error={errors.name} />
          <FormField label="Slug (optional)" hint="Lower-case letters, digits and dashes. Made from the name if empty." maxLength={160} value={form.slug} onChange={set('slug')} error={errors.slug} />
          <div className="form-row">
            <FormField as="select" label="Sport" value={form.sport} onChange={set('sport')} error={errors.sport}>
              <option value="football">Football</option><option value="basketball">Basketball</option>
            </FormField>
            <FormField as="select" label="Category" value={form.category} onChange={set('category')} error={errors.category}>
              {['jersey', 'shorts', 'socks', 'ball', 'scarf', 'accessory'].map((c) => <option key={c} value={c}>{c}</option>)}
            </FormField>
            <FormField as="select" label="Era" value={form.era} onChange={set('era')} error={errors.era}>
              <option value="current">Current</option><option value="vintage">Vintage</option>
            </FormField>
            <FormField as="select" label="Kit type" value={form.kitType} onChange={set('kitType')} error={errors.kitType}>
              {['home', 'away', 'third', 'gk', 'other'].map((k) => <option key={k} value={k}>{k}</option>)}
            </FormField>
          </div>
          <div className="form-row">
            <FormField label="Club" maxLength={100} value={form.club} onChange={set('club')} error={errors.club} />
            <FormField label="League" maxLength={100} value={form.league} onChange={set('league')} error={errors.league} />
            <FormField label="Season" hint="For example 2017/18" maxLength={7} value={form.season} onChange={set('season')} error={errors.season} />
            <FormField label="Price (JOD)" inputMode="decimal" maxLength={11} value={form.price} onChange={set('price')} error={errors.price} />
          </div>
          <FormField as="textarea" label="Description (plain text)" maxLength={5000} value={form.description} onChange={set('description')} error={errors.description} />

          <fieldset className="variants">
            <legend>Sizes and stock</legend>
            {errors.variants && <p className="field__error">{errors.variants}</p>}
            {form.variants.map((v, i) => (
              <div className="variants__row" key={i}>
                <div className="field">
                  <label htmlFor={`size-${i}`}>Size</label>
                  <select id={`size-${i}`} value={v.size} onChange={(e) => setVariant(i, 'size', e.target.value)}>
                    {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`stock-${i}`}>Stock</label>
                  <input id={`stock-${i}`} type="number" min="0" max="100000" value={v.stock} onChange={(e) => setVariant(i, 'stock', e.target.value)} />
                </div>
                <button type="button" className="btn btn--small btn--danger" onClick={() => setForm({ ...form, variants: form.variants.filter((_, j) => j !== i) })}>
                  Remove size
                </button>
              </div>
            ))}
            {unusedSize && (
              <button type="button" className="btn btn--small" onClick={() => setForm({ ...form, variants: [...form.variants, { size: unusedSize, stock: 0 }] })}>
                Add a size
              </button>
            )}
          </fieldset>
          <label className="check">
            <input type="checkbox" checked={form.isActive} onChange={set('isActive')} /> Show in the shop
          </label>
          <button type="submit" className="btn btn--primary" disabled={busy}>{isNew ? 'Add product' : 'Save product'}</button>
        </form>

        {!isNew && (
          <form className="panel form product-form__image" onSubmit={upload}>
            <h2 className="h3">Image</h2>
            {imagePath ? <img src={imagePath} alt="" width="240" height="240" /> : <p className="muted">No image yet.</p>}
            <div className="field">
              <label htmlFor="image">Upload PNG, JPEG or WEBP, up to 2 MB</label>
              <input id="image" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files[0] || null)} />
            </div>
            <button type="submit" className="btn btn--dark" disabled={!file || busy}>Upload image</button>
          </form>
        )}
      </div>
    </>
  );
}
