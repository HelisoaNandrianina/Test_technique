// All settings come from environment variables: nothing sensitive is hardcoded.

// Only known regions are accepted, so a typo can never send the secret to another host.
export const REGIONS = {
  us_east_1: 'mypurecloud.com',
  us_east_2: 'use2.us-gov-pure.cloud',
  us_west_2: 'usw2.pure.cloud',
  ca_central_1: 'cac1.pure.cloud',
  sa_east_1: 'sae1.pure.cloud',
  eu_central_1: 'mypurecloud.de',
  eu_central_2: 'euc2.pure.cloud',
  eu_west_1: 'mypurecloud.ie',
  eu_west_2: 'euw2.pure.cloud',
  me_central_1: 'mec1.pure.cloud',
  ap_south_1: 'aps1.pure.cloud',
  ap_northeast_1: 'mypurecloud.jp',
  ap_northeast_2: 'apne2.pure.cloud',
  ap_northeast_3: 'apne3.pure.cloud',
  ap_southeast_2: 'mypurecloud.com.au',
};

export function loadConfig(env = process.env) {
  const region = env.GENESYS_REGION || 'eu_west_2';
  const domain = REGIONS[region];
  if (!domain) throw new Error(`Unknown GENESYS_REGION "${region}". Use one of: ${Object.keys(REGIONS).join(', ')}`);
  if ((env.ADMIN_PASSWORD || '').length < 8) {
    throw new Error('ADMIN_PASSWORD must be set (8 characters minimum). See .env.example.');
  }
  const clientId = env.GENESYS_CLIENT_ID || '';
  const clientSecret = env.GENESYS_CLIENT_SECRET || '';

  return {
    region,
    clientId,
    clientSecret,
    simulation: !clientId || !clientSecret,
    apiUrl: `https://api.${domain}`,
    loginUrl: `https://login.${domain}`,
    adminUsername: env.ADMIN_USERNAME || 'admin',
    adminPassword: env.ADMIN_PASSWORD,
    sessionSecret: env.SESSION_SECRET || '',
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT) || 3000,
    cookieSecure: env.COOKIE_SECURE === 'true',
    simulatorEnabled: env.ENABLE_SIMULATOR === 'true',
    databasePath: env.DATABASE_PATH || 'data/app.db',
  };
}
