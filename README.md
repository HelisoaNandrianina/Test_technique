# Genesys Cloud – Agent Login Location Monitoring

Web application that shows the approximate last known login location of contact centre agents.

**Stack:** Node.js + Express, React (Vite), SQLite, native `WebSocket`, Server-Sent Events.

## Technology choices

The assessment recommends C# / ASP.NET Core and accepts alternatives that are justified.

| Choice | Justification |
|---|---|
| Node.js + Express instead of C# | React/Node.js was proposed in the invitation to this test. The application is mostly network I/O (REST calls, one WebSocket), which suits Node's asynchronous model, and uses one language on both sides. |
| React + Vite | One of the recommended frontends. The dashboard updates without reloading the page. |
| SQLite (`node:sqlite`) | One of the recommended databases. No server to install and no native module to compile. |
| Native `WebSocket`, `fetch`, `node:test` | Built into Node, so Express is the only runtime dependency. |
| Server-Sent Events | Browser updates only go from server to client, and the browser reconnects by itself. |
| ipwho.is | HTTPS, no API key, returns all required fields. It is isolated in `server/geo.js`, so it can be replaced by an approved provider. |

## Quick start

Requirements: Node.js 22.13 or newer.

```bash
npm install
cp .env.example .env      # then set ADMIN_PASSWORD (8 characters minimum)
npm run build
npm start                 # http://127.0.0.1:3000
npm test
```

Development: run `npm run dev` and `npm run dev:client` in two terminals.

## Configuration

See [.env.example](.env.example).

| Variable | Description |
|---|---|
| `GENESYS_CLIENT_ID`, `GENESYS_CLIENT_SECRET` | OAuth Client Credentials. **If empty, the application runs in simulation mode.** |
| `GENESYS_REGION` | `eu_west_2` by default. The list of regions is in [server/config.js](server/config.js). |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Dashboard administrator. |
| `SESSION_SECRET` | Signs the session cookie. Random at each start if empty. |
| `ENABLE_SIMULATOR` | Shows the notification simulator. Set to `false` in production. |
| `COOKIE_SECURE` | Set to `true` behind HTTPS. |

With real credentials, the OAuth client needs a role that allows reading users and receiving audit notifications.

## Architecture

```mermaid
flowchart LR
  UI[React dashboard] -- REST + session cookie --> API[Express API]
  API -- Server-Sent Events --> UI
  API --> DB[(SQLite)]
  NS[Notification service<br/>one channel, one WebSocket] -- OAuth + REST --> GC[Genesys Cloud]
  GC -- wss notifications --> NS
  NS --> EP[Event processor<br/>filter, validate, deduplicate]
  SIM[Simulator] --> EP
  EP --> GEO[Geolocation<br/>ipwho.is / simulated]
  EP --> DB
  EP -- change --> API
```

| File | Responsibility |
|---|---|
| `server/genesys.js` | Token cache and renewal, retries, users (all pages), channel, subscriptions |
| `server/notifications.js` | WebSocket lifecycle and recovery |
| `server/events.js` | Parsing, filtering, deduplication, storage |
| `server/geo.js` | IP selection and geolocation |
| `server/db.js`, `server/schema.sql` | Database (the schema is applied at startup) |
| `server/app.js`, `server/auth.js` | HTTP API and administrator authentication |

## Main design decisions

- **One WebSocket for all agents.** The subscription list is replaced (`PUT`) when the selection changes.
- **Recovery.** Exponential backoff (1 s to 60 s); reconnection on close, on 90 s without heartbeat and on `v2.system.socket_closing`; the channel is renewed after 23 h.
- **Tokens.** Renewed 60 s before expiry; one retry with a new token after a 401.
- **Duplicates.** `event_id` is the primary key; history rows are never overwritten.
- **Last known location** is based on the authentication date, so a late notification does not replace a newer one.
- **Multiple IPs.** The first public address is used.
- **Geolocation failures.** The event is stored anyway and the lookup is retried every minute.
- **SQLite through `node:sqlite`**, so there is no native module to compile.
- **Server-Sent Events** for the browser: updates only go one way.

## Security

The client secret and access token stay on the server. External calls use HTTPS / WSS only. The dashboard requires a login
(signed, HttpOnly, SameSite=Strict cookie; attempts are limited). The server listens on `127.0.0.1` by default:
put it behind an HTTPS reverse proxy before exposing it. The database contains personal data and is not committed.

## Testing without Genesys Cloud

In **Agents**, select some agents, then use the simulator at the bottom of the **Dashboard**. It builds a notification
shaped like the real one and sends it through the same processing code.

`192.0.2.x`, `198.51.100.x` and `203.0.113.x` are answered by the simulated geolocation service.
`203.0.113.250` simulates an outage and `203.0.113.251` a rate limit.

| Scenario | How to demonstrate |
|---|---|
| Successful authentication | Send `192.0.2.10` |
| Login from another IP | Send `198.51.100.7` for the same agent |
| Multiple agents | Send events for different agents |
| Same event twice | Scenario "Resend the last saved event" |
| Missing / invalid / private IP | Empty field / `not-an-ip` / `192.168.1.10` |
| Geolocation failure | `203.0.113.250` |
| Unrelated event, invalid JSON | Matching scenario |
| Application restart | Restart, then open History |
| WebSocket disconnection, expired token | `npm test` |

## Known limitations

- **Not yet run against a real Genesys Cloud organisation** (no credentials provided). API calls follow the documentation
  and are tested with stand-ins.
- The real notification may not contain `remoteIp`. The event is then stored with an unknown location. A possible
  improvement is to fetch it from the audit query API.
- Events emitted while the WebSocket is disconnected are not recovered.
- One administrator account and a single server instance.
- ipwho.is is a free service: check its terms, or replace it in `server/geo.js`, before production use.
