import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { http } from '../../api/http.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../components/Toast.jsx';
import { dateTime } from '../../utils/format.js';

export default function Users() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const flagged = params.get('flagged') === '1';
  const page = Number(params.get('page') || 1);
  const [data, setData] = useState(null);

  const load = useCallback(() => {
    http.get(`/api/admin/users?limit=50&page=${page}${flagged ? '&flagged=1' : ''}`).then(setData).catch(() => setData({ items: [] }));
  }, [flagged, page]);
  const goTo = (n) => setParams({ ...(flagged ? { flagged: '1' } : {}), ...(n > 1 ? { page: String(n) } : {}) });
  useEffect(load, [load]);

  async function change(u, body, done) {
    try {
      await http.patch(`/api/admin/users/${u.id}`, body);
      toast.show(done, 'success');
      load();
    } catch (err) {
      toast.show(err.message, 'error');
    }
  }

  return (
    <>
      <div className="page__head">
        <h1 className="display">Users</h1>
        <label className="check">
          <input type="checkbox" checked={flagged} onChange={(e) => setParams(e.target.checked ? { flagged: '1' } : {})} /> Flagged accounts only
        </label>
      </div>
      {!data ? <p className="loading">Loading…</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Account</th><th>Role</th><th>Status</th><th>Flag</th><th>Last login</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((u) => (
                <tr key={u.id} className={u.isFlagged ? 'row--flagged' : ''}>
                  <td><strong>{u.fullName}</strong><br /><span className="muted">{u.email}</span></td>
                  <td>{u.role}</td>
                  <td>
                    {u.isActive ? <span className="badge badge--green">Active</span> : <span className="badge badge--red">Deactivated</span>}
                    {!u.isVerified && <> <span className="badge">Unverified</span></>}
                  </td>
                  <td>{u.isFlagged ? <span className="badge badge--red" title={u.flagReason}>Flagged: {u.flagReason}</span> : ''}</td>
                  <td>{u.lastLoginAt ? `${dateTime(u.lastLoginAt)} from ${u.lastLoginIp}` : 'Never'}</td>
                  <td className="table__actions">
                    {u.id === me.id ? <span className="muted">You</span> : (
                      <>
                        {u.isActive ? (
                          <button type="button" className="btn btn--small btn--danger" onClick={() => change(u, { isActive: false }, `Deactivated ${u.email}`)}>Deactivate</button>
                        ) : (
                          <button type="button" className="btn btn--small" onClick={() => change(u, { isActive: true }, `Reactivated ${u.email}`)}>Reactivate</button>
                        )}
                        {u.isFlagged && (
                          <button type="button" className="btn btn--small" onClick={() => change(u, { clearFlag: true }, `Flag cleared for ${u.email}`)}>Clear flag</button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.pages > 1 && (
            <nav className="pager" aria-label="Pages">
              <button type="button" className="btn btn--small" disabled={page <= 1} onClick={() => goTo(page - 1)}>Previous</button>
              <span>Page {data.page} of {data.pages}</span>
              <button type="button" className="btn btn--small" disabled={page >= data.pages} onClick={() => goTo(page + 1)}>Next</button>
            </nav>
          )}
        </div>
      )}
    </>
  );
}
