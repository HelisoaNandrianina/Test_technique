// IP geolocation with ipwho.is (HTTPS, no API key). Never throws: the result carries a status.
import { BlockList, isIP } from 'node:net';
import { logger } from './logger.js';

const privateRanges = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) {
  privateRanges.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
  privateRanges.addSubnet(net, bits, 'ipv6');
}

// Addresses reserved for documentation: answered by the simulated service.
const SIMULATED = [
  ['192.0.2.', { country: 'United Kingdom', region: 'England', city: 'London', latitude: 51.5074, longitude: -0.1278 }],
  ['198.51.100.', { country: 'France', region: 'Île-de-France', city: 'Paris', latitude: 48.8566, longitude: 2.3522 }],
  ['203.0.113.', { country: 'Madagascar', region: 'Analamanga', city: 'Antananarivo', latitude: -18.8792, longitude: 47.5079 }],
];
// Special test addresses that reproduce provider failures.
const SIMULATED_FAILURES = { '203.0.113.250': 'unavailable', '203.0.113.251': 'rate_limited' };

const NO_LOCATION = { country: null, region: null, city: null, latitude: null, longitude: null };
const result = (status, location = NO_LOCATION) => ({ ...location, status });

const isPrivate = (ip) => privateRanges.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6');

// remoteIp may be a list, a string or absent. We keep the first public address,
// otherwise the first private one, so that the reason is visible.
export function selectIp(remoteIp) {
  const values = [remoteIp].flat()
    .flatMap((v) => String(v ?? '').split(','))
    .map((v) => v.trim().replace(/^::ffff:(?=\d+\.)/i, ''))
    .filter(Boolean);
  if (!values.length) return { ip: null, status: 'missing_ip' };

  const valid = values.filter((v) => isIP(v));
  if (!valid.length) return { ip: values[0].slice(0, 64), status: 'invalid_ip' };

  const publicIp = valid.find((v) => !isPrivate(v));
  return publicIp ? { ip: publicIp, status: 'ok' } : { ip: valid[0], status: 'private_ip' };
}

export function createGeolocator({ fetchFn = fetch, now = Date.now } = {}) {
  const cache = new Map(); // successful lookups only, to save quota
  let blockedUntil = 0; // set after a rate limit answer

  return async function locate(ip) {
    if (SIMULATED_FAILURES[ip]) return result(SIMULATED_FAILURES[ip]);
    const simulated = SIMULATED.find(([prefix]) => ip.startsWith(prefix));
    if (simulated) return result('ok', simulated[1]);

    if (cache.has(ip)) return cache.get(ip);
    if (now() < blockedUntil) return result('rate_limited');

    try {
      const response = await fetchFn(`https://ipwho.is/${encodeURIComponent(ip)}`, { signal: AbortSignal.timeout(5000) });
      if (response.status === 429) {
        blockedUntil = now() + (Number(response.headers.get('retry-after')) || 60) * 1000;
        logger.warn('Geolocation rate limit reached');
        return result('rate_limited');
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      if (!body.success) return result('not_found');

      const found = result('ok', {
        country: body.country || null,
        region: body.region || null,
        city: body.city || null,
        latitude: body.latitude ?? null,
        longitude: body.longitude ?? null,
      });
      if (cache.size >= 1000) cache.clear();
      cache.set(ip, found);
      return found;
    } catch (error) {
      logger.warn('Geolocation service unavailable', error);
      return result('unavailable');
    }
  };
}
