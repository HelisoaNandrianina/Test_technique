// From a raw WebSocket message to a stored authentication event.
import { selectIp } from './geo.js';
import { logger } from './logger.js';

const AUDIT_TOPIC = /^v2\.audits\.entitytype\.AuthUser\.entityid\.([\w-]+)$/;

// A real notification wraps the event: { topicName, eventBody: {...}, metadata, version }.
export function parseNotification(raw) {
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return { type: 'invalid', reason: 'invalid JSON' };
  }
  const topic = message?.topicName;
  if (topic === 'channel.metadata') return { type: 'heartbeat' };
  if (topic === 'v2.system.socket_closing') return { type: 'closing' };

  const topicAgentId = typeof topic === 'string' ? topic.match(AUDIT_TOPIC)?.[1] : null;
  if (!topicAgentId) return { type: 'ignored', reason: 'unrelated topic' };

  const body = message.eventBody;
  if (!body || typeof body !== 'object') return { type: 'invalid', reason: 'missing eventBody' };
  if (body.action !== 'Authenticate' || body.message?.localizableMessageCode !== 'USER_AUTH_SUCCESS') {
    return { type: 'ignored', reason: 'not a successful authentication' };
  }

  // The agent is the audited entity; userId and the topic are fallbacks.
  const agentId = body.entity?.id || body.userId?.id || body.userId || topicAgentId;
  const time = new Date(body.eventTime ?? NaN);
  if (!body.id || typeof agentId !== 'string') return { type: 'invalid', reason: 'missing event id or agent id' };
  if (Number.isNaN(time.getTime())) return { type: 'invalid', reason: 'missing or invalid eventTime' };

  return {
    type: 'auth',
    event: {
      eventId: String(body.id),
      agentId,
      entityName: body.entity?.name || '',
      remoteIp: body.remoteIp,
      loginDateTime: time.toISOString(),
    },
  };
}

export function createEventProcessor({ db, locate, onChange = () => {}, retryDelayMs = 2000 }) {
  async function save(event) {
    const agent = db.monitoredAgent(event.agentId);
    if (!agent) return { outcome: 'ignored', reason: 'agent is not monitored' };
    // Checked before geolocating, so a repeated event costs no lookup.
    if (db.hasEvent(event.eventId)) return { outcome: 'duplicate' };

    const { ip, status } = selectIp(event.remoteIp);
    const geo = status === 'ok' ? await locate(ip) : { status };
    const inserted = db.insertEvent({
      eventId: event.eventId,
      agentId: agent.id,
      agentName: agent.name,
      email: agent.email || event.entityName,
      ipAddress: ip,
      country: geo.country ?? null,
      region: geo.region ?? null,
      city: geo.city ?? null,
      latitude: geo.latitude ?? null,
      longitude: geo.longitude ?? null,
      geoStatus: geo.status,
      loginDateTime: event.loginDateTime,
    });
    if (!inserted) return { outcome: 'duplicate' };
    onChange();
    return { outcome: 'saved', geoStatus: geo.status };
  }

  return {
    async handle(raw) {
      const parsed = parseNotification(raw);
      if (parsed.type !== 'auth') {
        if (parsed.type === 'invalid') logger.warn(`Notification rejected: ${parsed.reason}`);
        return { outcome: parsed.type, reason: parsed.reason };
      }
      for (let attempt = 1; ; attempt++) {
        try {
          return await save(parsed.event);
        } catch (error) {
          logger.error(`Could not store event ${parsed.event.eventId} (attempt ${attempt}/3)`, error);
          if (attempt === 3) return { outcome: 'error', reason: 'database error' };
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
        }
      }
    },

    // Called periodically to complete events saved while the geolocation provider was failing.
    async retryGeolocations() {
      for (const event of db.pendingGeolocations()) {
        const geo = await locate(event.ipAddress);
        if (geo.status === 'unavailable' || geo.status === 'rate_limited') return;
        db.updateLocation(event.eventId, geo);
        onChange();
      }
    },
  };
}
