import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const EVENT_COLUMNS = `event_id AS eventId, agent_id AS agentId, agent_name AS agentName, email,
  ip_address AS ipAddress, country, region, city, latitude, longitude,
  geo_status AS geoStatus, login_at AS loginDateTime, created_at AS createdAt`;

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));

  return {
    close: () => db.close(),

    monitoredAgents: () =>
      db.prepare('SELECT agent_id AS id, name, email FROM monitored_agents ORDER BY name').all(),

    monitoredAgent: (id) =>
      db.prepare('SELECT agent_id AS id, name, email FROM monitored_agents WHERE agent_id = ?').get(id),

    // Replaces the whole selection. History is kept for agents that are removed.
    setMonitoredAgents(agents) {
      db.exec('BEGIN');
      try {
        db.exec('DELETE FROM monitored_agents');
        const insert = db.prepare('INSERT OR IGNORE INTO monitored_agents VALUES (?, ?, ?)');
        for (const a of agents) insert.run(a.id, a.name, a.email);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    hasEvent: (eventId) => !!db.prepare('SELECT 1 FROM auth_events WHERE event_id = ?').get(eventId),

    // Returns false when the event already exists (nothing is overwritten).
    insertEvent: (e) =>
      db.prepare(`INSERT OR IGNORE INTO auth_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        e.eventId, e.agentId, e.agentName, e.email, e.ipAddress, e.country, e.region, e.city,
        e.latitude, e.longitude, e.geoStatus, e.loginDateTime, new Date().toISOString(),
      ).changes === 1,

    // Events whose lookup failed temporarily, to be retried later.
    pendingGeolocations: (limit = 10) =>
      db.prepare(`SELECT ${EVENT_COLUMNS} FROM auth_events
        WHERE geo_status IN ('unavailable', 'rate_limited') ORDER BY created_at DESC LIMIT ?`).all(limit),

    updateLocation: (eventId, g) =>
      db.prepare(`UPDATE auth_events SET country = ?, region = ?, city = ?, latitude = ?, longitude = ?,
        geo_status = ? WHERE event_id = ?`).run(g.country, g.region, g.city, g.latitude, g.longitude, g.status, eventId),

    // Last known location = most recent LOGIN date (not most recently received notification).
    dashboard: () =>
      db.prepare(`SELECT m.agent_id AS id, m.name, m.email, e.ip_address AS ipAddress, e.country, e.city,
          e.geo_status AS geoStatus, e.login_at AS loginDateTime
        FROM monitored_agents m
        LEFT JOIN auth_events e ON e.event_id = (
          SELECT event_id FROM auth_events WHERE agent_id = m.agent_id ORDER BY login_at DESC LIMIT 1)
        ORDER BY m.name`).all(),

    history({ agentId, name, country, from, to, page = 1, pageSize = 25 }) {
      const where = [];
      const params = [];
      const add = (sql, value) => { where.push(sql); params.push(value); };
      // instr() keeps the search literal: "%" or "_" typed by the user are not wildcards.
      if (agentId) add('agent_id = ?', agentId);
      if (name) add('instr(lower(agent_name), lower(?)) > 0', name);
      if (country) add('instr(lower(country), lower(?)) > 0', country);
      if (from) add('login_at >= ?', from);
      if (to) add('login_at <= ?', to);
      const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';

      const { total } = db.prepare(`SELECT COUNT(*) AS total FROM auth_events ${filter}`).get(...params);
      const items = db.prepare(`SELECT ${EVENT_COLUMNS} FROM auth_events ${filter}
        ORDER BY login_at DESC LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize);
      return { items, total, page, pageSize };
    },
  };
}
