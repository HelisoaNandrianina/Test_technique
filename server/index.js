import { existsSync } from 'node:fs';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { createApp, createStream } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { createEventProcessor } from './events.js';
import { createGenesysClient, createSimulatedClient } from './genesys.js';
import { createGeolocator } from './geo.js';
import { logger } from './logger.js';
import { createNotificationService } from './notifications.js';

// Node gives each IPv4/IPv6 address only 250 ms by default: too short on slower networks.
setDefaultAutoSelectFamilyAttemptTimeout(2000);

if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();
const db = openDatabase(config.databasePath);
const stream = createStream();
const processor = createEventProcessor({ db, locate: createGeolocator(), onChange: stream.send });
const client = config.simulation ? createSimulatedClient() : createGenesysClient(config);

const notifications = config.simulation ? null : createNotificationService({
  client,
  getAgentIds: () => db.monitoredAgents().map((a) => a.id),
  onMessage: (raw) => processor.handle(raw),
  onStatus: stream.send,
});

const app = createApp({ config, db, client, processor, notifications, stream });
app.listen(config.port, config.host, (error) => {
  if (error) throw error;
  logger.info(`Listening on http://${config.host}:${config.port} (${config.simulation ? 'SIMULATION' : config.region})`);
  notifications?.refresh();
});

setInterval(() => {
  processor.retryGeolocations().catch((error) => logger.error('Geolocation retry failed', error));
}, 60_000);
