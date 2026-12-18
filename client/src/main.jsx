import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api.js';
import Agents from './Agents.jsx';
import Dashboard from './Dashboard.jsx';
import History from './History.jsx';
import Icon from './Icon.jsx';
import './style.css';

function Login({ onLogin }) {
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    try {
      await api('/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      onLogin();
    } catch (err) {
      setError(err.message);
    }
  }
  return (
    <form className="card login" onSubmit={submit}>
      <h1>Agent login locations</h1>
      <label>Username<input name="username" autoComplete="username" required /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary">Sign in</button>
    </form>
  );
}

const SUBTITLES = {
  Dashboard: 'Last known login location of each monitored agent',
  Agents: 'Choose the agents to monitor',
  History: 'Previous authentication events',
};
const TABS = Object.keys(SUBTITLES);

function App() {
  const [signedIn, setSignedIn] = useState(null); // null = checking
  const [tab, setTab] = useState('Dashboard');
  const [data, setData] = useState(null);
  const [version, setVersion] = useState(0); // bumped on each server update
  const [historyAgent, setHistoryAgent] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api('/dashboard'));
      setSignedIn(true);
      setError('');
    } catch (err) {
      if (err.name !== 'Error') return;
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    const onUnauthorized = () => setSignedIn(false);
    window.addEventListener('unauthorized', onUnauthorized);
    load();
    return () => window.removeEventListener('unauthorized', onUnauthorized);
  }, [load]);

  // Live updates. Data is reloaded on every message and after every reconnection.
  useEffect(() => {
    if (!signedIn) return;
    const refresh = () => { load(); setVersion((v) => v + 1); };
    const source = new EventSource('/api/stream');
    source.onmessage = refresh;
    source.onopen = refresh;
    source.onerror = () => load(); // detects an expired session
    return () => source.close();
  }, [signedIn, load]);

  if (signedIn === false) return <Login onLogin={load} />;
  if (!data) return <p className="card">{error || 'Loading…'}</p>;

  const showHistory = (agent) => { setHistoryAgent(agent); setTab('History'); };

  return (
    <div className="layout">
      <aside>
        <div className="brand">Login Locations</div>
        <nav>
          {TABS.map((t) => (
            <button key={t} className={t === tab ? 'active' : ''}
              onClick={() => { setHistoryAgent(null); setTab(t); }}><Icon name={t} />{t}</button>
          ))}
        </nav>
        <button className="signout" onClick={() => api('/logout', { method: 'POST' }).then(() => setSignedIn(false))}>
          <Icon name="logout" />Sign out
        </button>
      </aside>
      <main>
        <div className="title">
          <h1>{tab}</h1>
          <p>{SUBTITLES[tab]}</p>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {tab === 'Dashboard' && <Dashboard data={data} onSelect={showHistory} />}
        {tab === 'Agents' && <Agents onSaved={() => { load(); setTab('Dashboard'); }} />}
        {tab === 'History' && (
          <History key={historyAgent?.id ?? 'all'} agent={historyAgent} version={version}
            onClearAgent={() => setHistoryAgent(null)} />
        )}
        <p className="note">
          IP geolocation is approximate: it may show a VPN, proxy or internet provider rather than the agent's physical location.
        </p>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
