// Genesys Cloud REST client: OAuth 2.0 Client Credentials, token renewal, retries.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class GenesysError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function createGenesysClient(config, { fetchFn = fetch, now = Date.now, wait = sleep } = {}) {
  let token = null; // { value, expiresAt }
  let pending = null; // shared by concurrent callers so only one token is requested

  async function requestToken() {
    const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
    const response = await fetchFn(`${config.loginUrl}/oauth/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new GenesysError(`Token request failed (HTTP ${response.status})`, response.status);
    const body = await response.json();
    // Renewed 60 s before the real expiry.
    token = { value: body.access_token, expiresAt: now() + (body.expires_in - 60) * 1000 };
    return token.value;
  }

  async function getToken() {
    if (token && now() < token.expiresAt) return token.value;
    pending ??= requestToken().finally(() => { pending = null; });
    return pending;
  }

  // Retries: once with a new token on 401, up to 3 times on 429 / 5xx.
  async function api(method, path, body) {
    let renewed = false;
    for (let attempt = 1; ; attempt++) {
      const response = await fetchFn(`${config.apiUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok) return response.status === 204 ? null : response.json();

      if (response.status === 401 && !renewed) {
        token = null;
        renewed = true;
      } else if ((response.status === 429 || response.status >= 500) && attempt < 3) {
        await wait((Number(response.headers.get('retry-after')) || attempt) * 1000);
      } else {
        throw new GenesysError(`Genesys API ${method} ${path} failed (HTTP ${response.status})`, response.status);
      }
    }
  }

  return {
    async listUsers() {
      const users = [];
      for (let page = 1, pageCount = 1; page <= pageCount; page++) {
        const data = await api('GET', `/api/v2/users?pageSize=100&pageNumber=${page}&state=active`);
        users.push(...data.entities.map((u) => ({ id: u.id, name: u.name || '', email: u.email || '' })));
        pageCount = data.pageCount ?? 1;
      }
      return users;
    },
    createChannel: () => api('POST', '/api/v2/notifications/channels'),
    // PUT replaces the whole list, so removed agents are unsubscribed too.
    setSubscriptions: (channelId, agentIds) =>
      api('PUT', `/api/v2/notifications/channels/${channelId}/subscriptions`,
        agentIds.map((id) => ({ id: `v2.audits.entitytype.AuthUser.entityid.${id}` }))),
  };
}

// Demo directory used when no credentials are configured.
export function createSimulatedClient() {
  const first = ['Alice', 'Bruno', 'Chloé', 'David', 'Emma', 'Faly', 'George', 'Hanta', 'Isaac', 'Julie'];
  const last = ['Martin', 'Rakoto', 'Smith', 'Dubois', 'Andria', 'Taylor'];
  const users = Array.from({ length: 60 }, (_, i) => {
    const name = `${first[i % 10]} ${last[i % 6]}`;
    const n = String(i + 1).padStart(12, '0');
    return { id: `00000000-0000-4000-8000-${n}`, name, email: `agent${i + 1}@example.com` };
  });
  return { listUsers: async () => users };
}
