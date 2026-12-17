export class UnauthorizedError extends Error {}

export async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401 && path !== '/login') {
    window.dispatchEvent(new Event('unauthorized'));
    throw new UnauthorizedError();
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data;
}

export const formatDate = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

export const GEO_LABELS = {
  missing_ip: 'No IP address',
  invalid_ip: 'Invalid IP',
  private_ip: 'Private IP',
  not_found: 'Not found',
  unavailable: 'Lookup pending (service unavailable)',
  rate_limited: 'Lookup pending (rate limit)',
};
