import { useEffect, useState } from 'react';
import Agent from './Agent.jsx';
import Pagination from './Pagination.jsx';
import { api, formatDate, GEO_LABELS } from './api.js';

export default function History({ agent, version, onClearAgent }) {
  const [filters, setFilters] = useState({ name: '', country: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ page, name: filters.name, country: filters.country });
      if (agent) params.set('agentId', agent.id);
      // Days are chosen in the administrator's time zone and sent as UTC instants.
      if (filters.from) params.set('from', new Date(`${filters.from}T00:00:00`).toISOString());
      if (filters.to) params.set('to', new Date(`${filters.to}T23:59:59.999`).toISOString());
      api(`/history?${params}`)
        .then((r) => { if (!stale) { setResult(r); setError(''); } })
        .catch((e) => { if (!stale) setError(e.message); });
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [agent, filters, page, version]);

  const field = (name, label, type = 'text') => (
    <label>{label}
      <input type={type} value={filters[name]}
        onChange={(e) => { setFilters({ ...filters, [name]: e.target.value }); setPage(1); }} />
    </label>
  );

  return (
    <section className="card scroll">
      {agent && (
        <div className="card-header">
          <div>
            <Agent name={agent.name} />
            <small>{agent.email}</small>
          </div>
          <button onClick={onClearAgent}>← All agents</button>
        </div>
      )}
      <div className="row">
        {!agent && field('name', 'Agent name')}
        {field('country', 'Country')}
        {field('from', 'From', 'date')}
        {field('to', 'To', 'date')}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!result ? <p>Loading…</p> : result.total === 0 ? <p className="empty">No authentication event matches.</p> : (
        <>
          <table>
            <thead><tr><th>Date</th><th>Agent</th><th>Email</th><th>IP</th><th>Country</th><th>Region</th><th>City</th><th>Coordinates</th></tr></thead>
            <tbody>
              {result.items.map((e) => (
                <tr key={e.eventId}>
                  <td>{formatDate(e.loginDateTime)}</td>
                  <td><Agent name={e.agentName} /></td>
                  <td>{e.email}</td>
                  <td className="mono">{e.ipAddress ?? '—'}</td>
                  <td>
                    <span className="stack">
                      {e.country ?? <span className="badge">Unknown</span>}
                      {GEO_LABELS[e.geoStatus] && <small className="badge warn">{GEO_LABELS[e.geoStatus]}</small>}
                    </span>
                  </td>
                  <td>{e.region ?? '—'}</td>
                  <td>{e.city ?? '—'}</td>
                  <td>{e.latitude != null ? `${e.latitude}, ${e.longitude}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} pageSize={result.pageSize} total={result.total} label="events" onChange={setPage} />
        </>
      )}
    </section>
  );
}
