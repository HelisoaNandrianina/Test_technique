import { useEffect, useState } from 'react';
import Agent from './Agent.jsx';
import { api } from './api.js';

export default function Agents({ onSaved }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null); // Set of agent ids, kept across pages
  const [error, setError] = useState('');

  useEffect(() => {
    api('/monitored').then((list) => setSelected(new Set(list.map((a) => a.id)))).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      api(`/users?${new URLSearchParams({ search, page })}`)
        .then((r) => { if (!stale) { setResult(r); setError(''); } })
        .catch((e) => { if (!stale) setError(e.message); });
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [search, page]);

  if (!result || !selected) return <p className="card">{error || 'Loading agents…'}</p>;

  const pages = Math.max(Math.ceil(result.total / result.pageSize), 1);
  const toggle = (id) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };
  const save = () =>
    api('/monitored', { method: 'PUT', body: { agentIds: [...selected] } }).then(onSaved).catch((e) => setError(e.message));

  return (
    <section className="card scroll">
      <div className="row">
        <label>Search by name, email or ID
          <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </label>
        <button className="primary" onClick={save}>Monitor {selected.size} agent(s)</button>
        <button onClick={() => setSelected(new Set())}>Clear selection</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <table>
        <thead><tr><th /><th>Name</th><th>Email</th><th>Agent ID</th></tr></thead>
        <tbody>
          {result.items.map((u) => (
            <tr key={u.id}>
              <td><input type="checkbox" aria-label={`Monitor ${u.name}`} checked={selected.has(u.id)} onChange={() => toggle(u.id)} /></td>
              <td><Agent name={u.name} /></td>
              <td>{u.email}</td>
              <td><code>{u.id}</code></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} / {pages} — {result.total} agent(s)</span>
        <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </section>
  );
}
