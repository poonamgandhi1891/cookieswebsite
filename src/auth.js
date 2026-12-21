import crypto from 'node:crypto';

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_PASSWORD = 'admin123';

function adminPassword() {
  return (process.env.ADMIN_PASSWORD || '').trim() || DEFAULT_PASSWORD;
}

function signingSecret() {
  return process.env.ADMIN_SESSION_SECRET || crypto
    .createHash('sha256')
    .update(`cake-cart-session::${adminPassword()}`)
    .digest('hex');
}

export function usingDefaultPassword() {
  return !(process.env.ADMIN_PASSWORD || '').trim();
}

const sha = (value) => crypto.createHash('sha256').update(String(value)).digest();

export function checkPassword(candidate) {
  const a = sha(candidate ?? '');
  const b = sha(adminPassword());
  return crypto.timingSafeEqual(a, b);
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

export function issueToken() {
  const payload = b64url(JSON.stringify({ role: 'admin', exp: Date.now() + TOKEN_TTL_MS }));
  const sig = crypto.createHmac('sha256', signingSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', signingSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.role !== 'admin' || !data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export function requireAdmin(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!verifyToken(token)) {
    res.status(401).json({ error: 'Please sign in to the admin panel' });
    return;
  }
  next();
}
