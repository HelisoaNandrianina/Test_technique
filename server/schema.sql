-- Executed at every start (idempotent).
CREATE TABLE IF NOT EXISTS monitored_agents (
  agent_id TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  email    TEXT NOT NULL
);

-- One row per authentication event. The primary key on event_id prevents duplicates.
CREATE TABLE IF NOT EXISTS auth_events (
  event_id   TEXT PRIMARY KEY,
  agent_id   TEXT NOT NULL,
  agent_name TEXT NOT NULL,
  email      TEXT NOT NULL,
  ip_address TEXT,
  country    TEXT,
  region     TEXT,
  city       TEXT,
  latitude   REAL,
  longitude  REAL,
  geo_status TEXT NOT NULL,
  login_at   TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_agent_date ON auth_events (agent_id, login_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_date ON auth_events (login_at DESC);
