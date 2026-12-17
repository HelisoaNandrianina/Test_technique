// Single administrator account, signed HttpOnly session cookie.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const SESSION_MS = 8 * 3600 * 1000;
const COOKIE = 'session';

const same = (a, b) => {
  const hash = (v) => createHash('sha256').update(String(v)).digest();
  return timingSafeEqual(hash(a), hash(b));
};

export function createAuth(config) {
  const secret = config.sessionSecret || randomBytes(32).toString('hex');
  const sign = (value) => createHmac('sha256', secret).update(value).digest('base64url');
  const failures = new Map(); // ip -> { count, until }

  const isValid = (req) => {
    const cookie = req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
    const [expires, signature] = cookie?.slice(COOKIE.length + 1).split('.') ?? [];
    return !!signature && same(signature, sign(expires)) && Number(expires) > Date.now();
  };

  const options = { httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, path: '/' };

  return {
    login(req, res) {
      const entry = failures.get(req.ip);
      if (entry && entry.count >= 5 && Date.now() < entry.until) {
        return res.status(429).json({ error: 'Too many attempts, try again in a few minutes' });
      }
      const { username = '', password = '' } = req.body ?? {};
      const userOk = same(username, config.adminUsername);
      const passwordOk = same(password, config.adminPassword);
      if (!userOk || !passwordOk) {
        const count = entry && Date.now() < entry.until ? entry.count + 1 : 1;
        failures.set(req.ip, { count, until: Date.now() + 5 * 60 * 1000 });
        return res.status(401).json({ error: 'Invalid username or password' });
      }
      failures.delete(req.ip);
      const expires = String(Date.now() + SESSION_MS);
      res.cookie(COOKIE, `${expires}.${sign(expires)}`, { ...options, maxAge: SESSION_MS });
      res.status(204).end();
    },
    logout(req, res) {
      res.clearCookie(COOKIE, options).status(204).end();
    },
    require(req, res, next) {
      if (isValid(req)) return next();
      res.status(401).json({ error: 'Authentication required' });
    },
  };
}
