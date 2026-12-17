import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createAuth } from './auth.js';
import { logger } from './logger.js';

const DIST = fileURLToPath(new URL('../client/dist', import.meta.url));
const USERS_CACHE_MS = 5 * 60 * 1000;
const MAX_AGENTS = 1000; // Genesys limit of topics per channel

export function createApp({ config, db, client, processor, notifications, stream }) {
  const app = express();
  const auth = createAuth(config);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '200kb' }));

  app.post('/api/login', auth.login);
  app.post('/api/logout', auth.logout);
  app.use('/api', auth.require); // everything below is restricted

  let cache = { users: null, at: 0 };
  async function allUsers(force) {
    if (force || !cache.users || Date.now() - cache.at > USERS_CACHE_MS) {
      cache = { users: await client.listUsers(), at: Date.now() };
    }
    return cache.users;
  }

  app.get('/api/users', async (req, res) => {
    const search = String(req.query.search ?? '').toLowerCase();
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const pageSize = 20;
    const users = (await allUsers(req.query.refresh === 'true')).filter((u) =>
      `${u.name} ${u.email} ${u.id}`.toLowerCase().includes(search));
    res.json({ items: users.slice((page - 1) * pageSize, page * pageSize), total: users.length, page, pageSize });
  });

  app.get('/api/monitored', (req, res) => res.json(db.monitoredAgents()));

  app.put('/api/monitored', async (req, res) => {
    const ids = req.body?.agentIds;
    if (!Array.isArray(ids) || ids.length > MAX_AGENTS) {
      return res.status(400).json({ error: `agentIds must be a list of ${MAX_AGENTS} ids at most` });
    }
    // Names and emails come from the server side directory, never from the browser.
    const known = new Map([...db.monitoredAgents(), ...(await allUsers())].map((u) => [u.id, u]));
    db.setMonitoredAgents(ids.map((id) => known.get(id)).filter(Boolean));
    notifications?.refresh();
    stream.send();
    res.json(db.monitoredAgents());
  });

  app.get('/api/dashboard', (req, res) => {
    const agents = db.dashboard();
    res.json({
      connectionStatus: notifications ? notifications.status : 'simulation',
      region: config.region,
      simulatorEnabled: config.simulatorEnabled,
      totalMonitored: agents.length,
      withLocation: agents.filter((a) => a.country).length,
      agents,
    });
  });

  app.get('/api/history', (req, res) => {
    const text = (v) => (typeof v === 'string' && v ? v : undefined);
    const date = (v) => (text(v) && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);
    const { agentId, name, country, from, to, page } = req.query;
    res.json(db.history({
      agentId: text(agentId), name: text(name), country: text(country),
      from: date(from), to: date(to), page: Math.max(parseInt(page, 10) || 1, 1),
    }));
  });

  // Server-Sent Events: tells the browser to reload its data.
  app.get('/api/stream', (req, res) => stream.add(req, res));

  // Builds a notification shaped like the real one and sends it through the same code path.
  app.post('/api/simulate', async (req, res) => {
    if (!config.simulatorEnabled) return res.status(404).json({ error: 'Simulator disabled' });
    const { agentId, ip = '', scenario = 'success', eventId } = req.body ?? {};
    if (typeof agentId !== 'string' || !/^[\w-]+$/.test(agentId)) {
      return res.status(400).json({ error: 'agentId is required' });
    }
    const id = typeof eventId === 'string' && eventId ? eventId : randomUUID();
    const failed = scenario === 'unrelated';
    const raw = scenario === 'invalid_json' ? '{"topicName": ' : JSON.stringify({
      topicName: `v2.audits.entitytype.AuthUser.entityid.${agentId}`,
      version: '2',
      eventBody: {
        id,
        userId: agentId,
        remoteIp: String(ip).split(',').map((v) => v.trim()).filter(Boolean),
        serviceName: 'PeoplePermissions',
        level: 'USER',
        eventTime: new Date().toISOString(),
        message: { localizableMessageCode: failed ? 'USER_AUTH_FAILURE' : 'USER_AUTH_SUCCESS' },
        action: 'Authenticate',
        entityType: 'AuthUser',
        entity: { id: agentId, name: db.monitoredAgent(agentId)?.email ?? '' },
      },
    });
    res.json({ eventId: id, ...(await processor.handle(raw)) });
  });

  if (existsSync(DIST)) app.use(express.static(DIST));

  // Express 5 forwards rejected promises here. No internal detail is sent to the browser.
  app.use((error, req, res, next) => {
    logger.error(`${req.method} ${req.path}`, error);
    if (res.headersSent) return next(error);
    if (error.name === 'GenesysError') return res.status(502).json({ error: 'Genesys Cloud request failed, please retry' });
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    res.status(status).json({ error: status === 500 ? 'Internal server error' : 'Invalid request' });
  });

  return app;
}

export function createStream() {
  const clients = new Set();
  return {
    add(req, res) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      res.write('retry: 3000\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
    },
    send() { for (const res of clients) res.write('data: update\n\n'); },
  };
}
