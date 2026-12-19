import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { SESSION_TTL_MS } from './constants';

const COOKIE_BASE_NAME = 'leaddesk_session';

/**
 * Constant-time string comparison.
 * Both inputs are hashed with SHA-256 first so buffer lengths always match and
 * timing cannot leak either the length or prefix of a secret.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new Error('SESSION_SECRET must be set to a random string of at least 16 characters.');
  }
  return secret;
}

export function isAdminAuthConfigured(): boolean {
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.SESSION_SECRET;
  return Boolean(password && password.length > 0 && secret && secret.length >= 16);
}

export function verifyAdminPassword(candidate: string): boolean {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) {
    throw new Error('ADMIN_PASSWORD environment variable is not configured.');
  }
  return constantTimeEqual(candidate, expected);
}

interface SessionPayload {
  sub: 'admin';
  iat: number;
  exp: number;
  jti: string;
}

function computeSignature(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(encodedPayload, 'utf8')
    .digest('base64url');
}

/**
 * Creates an HMAC-SHA256 signed session cookie token.
 * Stores no password or sensitive data — only role, issued/expiry timestamps, and a random ID.
 */
export function signSessionToken(now: number = Date.now()): string {
  const secret = getSessionSecret();
  const payload: SessionPayload = {
    sub: 'admin',
    iat: now,
    exp: now + SESSION_TTL_MS,
    jti: crypto.randomBytes(16).toString('base64url'),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = computeSignature(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(
  token: string | undefined | null,
  now: number = Date.now()
): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return false;

  let secret: string;
  try {
    secret = getSessionSecret();
  } catch {
    return false;
  }

  const expectedSig = computeSignature(encodedPayload, secret);
  if (!constantTimeEqual(providedSig, expectedSig)) return false;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as Partial<SessionPayload>;
    if (parsed.sub !== 'admin') return false;
    if (typeof parsed.exp !== 'number' || parsed.exp <= now) return false;
    if (typeof parsed.iat !== 'number' || parsed.iat > now + 60_000) return false;
    return true;
  } catch {
    return false;
  }
}

export function isRequestSecure(req: Request): boolean {
  const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (forwardedProto === 'https') return true;
  if (forwardedProto === 'http') return false;
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return process.env.NODE_ENV === 'production';
  }
}

/**
 * Uses the hardened __Host- prefix whenever cookies are sent over HTTPS
 * (which browsers enforce: Secure, Path=/, no Domain attribute).
 */
export function getSessionCookieName(isSecure: boolean): string {
  return isSecure ? `__Host-${COOKIE_BASE_NAME}` : COOKIE_BASE_NAME;
}

export function buildSessionCookieOptions(isSecure: boolean, maxAgeSeconds: number) {
  return {
    name: getSessionCookieName(isSecure),
    httpOnly: true,
    secure: isSecure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

function parseCookieHeader(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function readSessionTokenFromRequest(req: Request): string | undefined {
  const parsed = parseCookieHeader(req.headers.get('cookie'));
  return parsed[`__Host-${COOKIE_BASE_NAME}`] ?? parsed[COOKIE_BASE_NAME];
}

export function hasValidAdminSession(req: Request): boolean {
  return verifySessionToken(readSessionTokenFromRequest(req));
}

export async function hasValidAdminSessionServer(): Promise<boolean> {
  const jar = await cookies();
  const token =
    jar.get(`__Host-${COOKIE_BASE_NAME}`)?.value ?? jar.get(COOKIE_BASE_NAME)?.value;
  return verifySessionToken(token);
}

/**
 * Verifies the shared secret header for automated cron invocations.
 * Accepts either `x-cron-secret: <secret>` or `Authorization: Bearer <secret>` (used by Vercel Cron).
 */
export function verifyCronSecret(
  req: Request
): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'CRON_SECRET is not configured on the server.',
    };
  }

  const customHeader = req.headers.get('x-cron-secret')?.trim();
  const authHeader = req.headers.get('authorization')?.trim();
  const bearerToken = authHeader?.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : undefined;

  const candidate = customHeader || bearerToken;
  if (!candidate || !constantTimeEqual(candidate, expected)) {
    return {
      ok: false,
      status: 401,
      error: 'Missing or invalid cron secret.',
    };
  }

  return { ok: true };
}
