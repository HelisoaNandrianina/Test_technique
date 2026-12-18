import { useState } from 'react';
import Agent from './Agent.jsx';
import { api, formatDate, GEO_LABELS } from './api.js';

export default function Dashboard({ data, onSelect }) {
  return (
    <>
      <section className="stats">
        <Stat label="Monitored agents">{data.totalMonitored}</Stat>
        <Stat label="With a detected location">{data.withLocation}</Stat>
        <Stat label="Notification service">
          <span className={`badge dot ${data.connectionStatus}`}>{data.connectionStatus}</span>
        </Stat>
      </section>

      <section className="card scroll">
        {data.agents.length === 0 ? <p className="empty">No agent is monitored yet. Choose some in the Agents tab.</p> : (
          <table className="cards">
            <thead>
              <tr><th>Agent</th><th>Email</th><th>Last IP</th><th>Country</th><th>City</th><th>Last authentication</th><th /></tr>
            </thead>
            <tbody>
              {data.agents.map((a) => (
                <tr key={a.id}>
                  <td data-label="Agent"><Agent name={a.name} /></td>
                  <td data-label="Email">{a.email}</td>
                  <td data-label="Last IP" className="mono">{a.ipAddress ?? '—'}</td>
                  <td data-label="Country">
                    <span className="stack">
                      {a.country ?? <span className="badge">Unknown</span>}
                      {GEO_LABELS[a.geoStatus] && <small className="badge warn">{GEO_LABELS[a.geoStatus]}</small>}
                    </span>
                  </td>
                  <td data-label="City">{a.city ?? <span className="badge">Unknown</span>}</td>
                  <td data-label="Last authentication">{formatDate(a.loginDateTime)}</td>
                  <td><button onClick={() => onSelect(a)}>History</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {data.simulatorEnabled && data.agents.length > 0 && <Simulator agents={data.agents} />}
    </>
  );
}

function Stat({ label, children }) {
  return (
    <div className="card stat">
      <div><span>{label}</span><strong>{children}</strong></div>
    </div>
  );
}

function Simulator({ agents }) {
  const [result, setResult] = useState('');
  const [lastEventId, setLastEventId] = useState('');

  async function submit(e) {
    e.preventDefault();
    const { agentId, ip, scenario } = Object.fromEntries(new FormData(e.target));
    try {
      const response = await api('/simulate', {
        method: 'POST',
        body: { agentId, ip, scenario, eventId: scenario === 'duplicate' ? lastEventId : undefined },
      });
      if (response.outcome === 'saved') setLastEventId(response.eventId);
      setResult(`Result: ${response.outcome}${response.reason ? ` (${response.reason})` : ''}`);
    } catch (err) {
      setResult(err.message);
    }
  }

  return (
    <section className="card tool">
      <h2>Simulate an authentication notification <span className="badge warn">Test tool</span></h2>
      <form className="form-grid" onSubmit={submit}>
        <label>Agent
          <select name="agentId">{agents.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.email})</option>)}</select>
        </label>
        <label>Remote IP(s), comma separated
          <input name="ip" defaultValue="192.0.2.10" list="ips" />
          <datalist id="ips">
            <option value="192.0.2.10">London (simulated)</option>
            <option value="198.51.100.7">Paris (simulated)</option>
            <option value="203.0.113.5">Antananarivo (simulated)</option>
            <option value="8.8.8.8">Real provider lookup</option>
            <option value="192.168.1.10">Private address</option>
            <option value="not-an-ip">Invalid address</option>
            <option value="203.0.113.250">Service unavailable</option>
            <option value="203.0.113.251">Rate limit exceeded</option>
          </datalist>
        </label>
        <label>Scenario
          <select name="scenario">
            <option value="success">Successful authentication</option>
            <option value="duplicate">Resend the last saved event</option>
            <option value="unrelated">Unrelated event</option>
            <option value="invalid_json">Invalid JSON</option>
          </select>
        </label>
        <button className="primary">Send</button>
      </form>
      <p role="status">{result}</p>
    </section>
  );
}
