import { logger } from './logger.js';

const CHANNEL_MAX_AGE = 23 * 3600 * 1000;
const SILENCE_LIMIT = 90 * 1000;
const MAX_BACKOFF = 60 * 1000;

export function createNotificationService({
  client, getAgentIds, onMessage, onStatus = () => {},
  WebSocketImpl = WebSocket, now = Date.now, baseBackoff = 1000,
}) {
  let channel = null;
  let socket = null;
  let status = 'idle';
  let attempts = 0;
  let retryTimer, silenceTimer, renewTimer;
  let queue = Promise.resolve();

  const setStatus = (value) => { if (status !== value) { status = value; onStatus(value); } };
  const serialize = (task) => (queue = queue.then(task).catch((error) => {
    logger.error('Notification service error', error);
    scheduleReconnect();
  }));

  function disconnect() {
    clearTimeout(retryTimer);
    clearTimeout(silenceTimer);
    clearTimeout(renewTimer);
    retryTimer = null;
    const old = socket;
    socket = null;
    old?.close();
  }

  function scheduleReconnect() {
    disconnect();
    setStatus('reconnecting');
    const delay = Math.min(baseBackoff * 2 ** attempts++, MAX_BACKOFF);
    retryTimer = setTimeout(() => serialize(connect), delay);
  }

  function watchSilence() {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => {
      logger.warn('No heartbeat received, reconnecting');
      scheduleReconnect();
    }, SILENCE_LIMIT);
  }

  function open(uri) {
    if (!uri.startsWith('wss://')) throw new Error('Refusing a non-secure WebSocket URI');
    return new Promise((resolve, reject) => {
      const ws = new WebSocketImpl(uri);
      socket = ws;
      const timeout = setTimeout(() => { reject(new Error('WebSocket connection timeout')); ws.close(); }, 15000);
      ws.onopen = () => { clearTimeout(timeout); resolve(); };
      ws.onerror = () => { clearTimeout(timeout); reject(new Error('WebSocket connection failed')); };
      ws.onclose = () => {
        clearTimeout(timeout);
        reject(new Error('WebSocket closed during connection'));
        if (socket === ws && status === 'connected') {
          logger.warn('WebSocket disconnected, reconnecting');
          scheduleReconnect();
        }
      };
      ws.onmessage = ({ data }) => {
        if (socket !== ws) return;
        watchSilence();
        Promise.resolve(onMessage(data))
          .then((result) => {
            if (result?.outcome === 'closing' && socket === ws) {
              channel = null;
              scheduleReconnect();
            }
          })
          .catch((error) => logger.error('Notification processing failed', error));
      };
    });
  }

  async function connect() {
    disconnect();
    const ids = getAgentIds();
    if (!ids.length) { attempts = 0; return setStatus('idle'); }
    if (status !== 'reconnecting') setStatus('connecting');

    if (!channel || now() - channel.createdAt > CHANNEL_MAX_AGE) {
      channel = { ...(await client.createChannel()), createdAt: now() };
    }
    try {
      await open(channel.connectUri);
      await client.setSubscriptions(channel.id, getAgentIds());
    } catch (error) {
      channel = null;
      throw error;
    }
    attempts = 0;
    watchSilence();
    renewTimer = setTimeout(() => { channel = null; serialize(connect); },
      Math.max(CHANNEL_MAX_AGE - (now() - channel.createdAt), 0));
    setStatus('connected');
    logger.info(`Subscribed to ${ids.length} agent(s)`);
  }

  return {
    get status() { return status; },
    refresh: () => serialize(connect),
    stop() { disconnect(); setStatus('idle'); },
  };
}
