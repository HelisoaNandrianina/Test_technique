// The scenarios of section 7 of the assessment, without any real Genesys or network access.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/db.js';
import { createEventProcessor } from '../server/events.js';
import { createGenesysClient } from '../server/genesys.js';
import { createGeolocator, selectIp } from '../server/geo.js';
import { createNotificationService } from '../server/notifications.js';

const A = { id: 'agent-a', name: 'Alice', email: 'a@example.com' };
const B = { id: 'agent-b', name: 'Bruno', email: 'b@example.com' };

const notification = (agent, { id, ip = ['192.0.2.10'], time = '2025-04-10T14:00:00Z', code = 'USER_AUTH_SUCCESS' }) =>
  JSON.stringify({
    topicName: `v2.audits.entitytype.AuthUser.entityid.${agent.id}`,
    eventBody: {
      id, userId: agent.id, remoteIp: ip, eventTime: time, action: 'Authenticate',
      message: { localizableMessageCode: code }, entity: { id: agent.id, name: agent.email },
    },
  });

function setup(path = ':memory:', locate = createGeolocator()) {
  const db = openDatabase(path);
  db.setMonitoredAgents([A, B]);
  return { db, processor: createEventProcessor({ db, locate, retryDelayMs: 1 }) };
}
const latest = (db, id) => db.dashboard().find((a) => a.id === id);

test('successful logins update the right agent with the latest location', async () => {
  const { db, processor } = setup();
  await processor.handle(notification(A, { id: '1' }));
  await processor.handle(notification(B, { id: '2', ip: ['198.51.100.7'] }));
  assert.equal(latest(db, A.id).city, 'London');
  assert.equal(latest(db, B.id).city, 'Paris');

  await processor.handle(notification(A, { id: '3', ip: ['203.0.113.5'], time: '2025-04-11T09:00:00Z' }));
  await processor.handle(notification(A, { id: '4', time: '2025-04-01T09:00:00Z' })); // late, older
  assert.equal(latest(db, A.id).city, 'Antananarivo');
  assert.equal(db.history({ agentId: A.id }).total, 3);
});

test('the same event received twice is stored once', async () => {
  const { db, processor } = setup();
  const raw = notification(A, { id: '1' });
  const [first, second] = await Promise.all([processor.handle(raw), processor.handle(raw)]);
  assert.deepEqual([first.outcome, second.outcome].sort(), ['duplicate', 'saved']);
  assert.equal((await processor.handle(raw)).outcome, 'duplicate');
  assert.equal(db.history({}).total, 1);
});

test('unrelated and malformed messages are not stored', async () => {
  const { db, processor } = setup();
  const outcomes = [];
  for (const raw of [
    notification(A, { id: '1', code: 'USER_AUTH_FAILURE' }),
    JSON.stringify({ topicName: 'channel.metadata', eventBody: { message: 'WebSocket Heartbeat' } }),
    '{not json',
    'null',
    JSON.stringify({ topicName: `v2.audits.entitytype.AuthUser.entityid.${A.id}` }),
    notification(A, { id: '2', time: 'yesterday' }),
  ]) outcomes.push((await processor.handle(raw)).outcome);
  assert.deepEqual(outcomes, ['ignored', 'heartbeat', 'invalid', 'ignored', 'invalid', 'invalid']);
  assert.equal(db.history({}).total, 0);
});

test('IP selection handles missing, invalid, private and multiple addresses', () => {
  assert.equal(selectIp(undefined).status, 'missing_ip');
  assert.equal(selectIp([]).status, 'missing_ip');
  assert.equal(selectIp(['abc']).status, 'invalid_ip');
  assert.equal(selectIp(['192.168.1.4']).status, 'private_ip');
  assert.equal(selectIp(['fd00::1']).status, 'private_ip');
  assert.deepEqual(selectIp(['10.0.0.1', '8.8.8.8']), { ip: '8.8.8.8', status: 'ok' });
});

test('geolocation failure and rate limit never stop processing, and are retried', async () => {
  let online = false;
  let calls = 0;
  const locate = createGeolocator({
    fetchFn: async () => {
      calls++;
      if (!online) throw new Error('network down');
      return Response.json({ success: true, country: 'France', city: 'Lyon' });
    },
  });
  const { db, processor } = setup(':memory:', locate);
  const result = await processor.handle(notification(A, { id: '1', ip: ['8.8.8.8'] }));
  assert.equal(result.geoStatus, 'unavailable');
  assert.equal(latest(db, A.id).country, null);

  online = true;
  await processor.retryGeolocations();
  assert.equal(latest(db, A.id).city, 'Lyon');
  assert.equal(calls, 2);

  const limited = createGeolocator({ fetchFn: async () => new Response('', { status: 429 }) });
  assert.equal((await limited('8.8.4.4')).status, 'rate_limited');
});

test('history survives a restart and filters work', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'geo-'));
  const path = join(dir, 'app.db');
  const first = setup(path);
  await first.processor.handle(notification(A, { id: '1' }));
  await first.processor.handle(notification(B, { id: '2', ip: ['198.51.100.7'], time: '2025-05-01T00:00:00Z' }));
  first.db.close();

  const db = openDatabase(path);
  assert.equal(db.history({}).items[0].eventId, '2'); // newest first
  assert.equal(db.history({ name: 'ali' }).total, 1);
  assert.equal(db.history({ country: 'france' }).total, 1);
  assert.equal(db.history({ to: '2025-04-30T23:59:59.999Z' }).total, 1);
  assert.equal(db.history({ name: '%' }).total, 0);
  db.close();
  rmSync(dir, { recursive: true });
});

test('a new token is obtained when expired or rejected', async () => {
  let time = 0;
  let issued = 0;
  let rejectOnce = false;
  const fetchFn = async (url, options) => {
    if (url.endsWith('/oauth/token')) return Response.json({ access_token: `t${++issued}`, expires_in: 3600 });
    if (rejectOnce) { rejectOnce = false; return new Response('', { status: 401 }); }
    return Response.json({ id: options.headers.Authorization });
  };
  const client = createGenesysClient({ clientId: 'i', clientSecret: 's', loginUrl: 'https://l', apiUrl: 'https://a' },
    { fetchFn, now: () => time });

  assert.equal((await client.createChannel()).id, 'Bearer t1');
  assert.equal((await client.createChannel()).id, 'Bearer t1');
  time = 3600 * 1000;
  assert.equal((await client.createChannel()).id, 'Bearer t2');
  rejectOnce = true;
  assert.equal((await client.createChannel()).id, 'Bearer t3');
});

test('one WebSocket for all agents, reconnected after a disconnection', async () => {
  const sockets = [];
  class FakeSocket {
    constructor() { sockets.push(this); setImmediate(() => this.onopen()); }
    close() {}
  }
  const subscriptions = [];
  const service = createNotificationService({
    client: {
      createChannel: async () => ({ id: 'c1', connectUri: 'wss://example.test' }),
      setSubscriptions: async (_, ids) => subscriptions.push(ids),
    },
    getAgentIds: () => [A.id, B.id],
    onMessage: () => {},
    WebSocketImpl: FakeSocket,
    baseBackoff: 5,
  });

  await service.refresh();
  assert.equal(service.status, 'connected');
  assert.equal(sockets.length, 1);

  sockets[0].onclose();
  assert.equal(service.status, 'reconnecting');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(service.status, 'connected');
  assert.equal(sockets.length, 2);
  assert.deepEqual(subscriptions.at(-1), [A.id, B.id]);
  service.stop();
});
