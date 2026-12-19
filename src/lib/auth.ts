import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import {
  getFirebaseAdminAuth,
  isAdminEmailAllowed,
  isEmailVerificationRequired,
  isFirebaseAdminConfigured,
} from './firebase-admin';

const COOKIE_BASE_NAME = 'leaddesk_session';

export interface AdminSession {
  uid: string;
  email: string;
}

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
 * (enforced by browsers: Secure, Path=/, no Domain attribute).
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
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

/**
 * Rejects cross-site browser mutations as defense-in-depth alongside SameSite=Lax cookies.
 * Allows requests without Origin/Sec-Fetch-Site headers (e.g. non-browser API tests/curl).
 */
export function isSameOriginRequest(req: Request): boolean {
  const fetchSite = req.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite && fetchSite === 'cross-site') {
    return false;
  }

  const origin = req.headers.get('origin')?.trim();
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      return false;
    }

    const requestHost = (
      req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
      req.headers.get('host')?.trim() ||
      (() => {
        try {
          return new URL(req.url).host;
        } catch {
          return '';
        }
      })()
    ).toLowerCase();

    if (!requestHost || originHost !== requestHost) {
      return false;
    }
  }

  return true;
}

/**
 * Validates that a dynamic Firestore document ID cannot traverse paths or match reserved names.
 */
export function isValidFirestoreDocId(id: string): boolean {
  if (!id || id.length > 128) return false;
  if (id === '.' || id === '..') return false;
  if (id.includes('/')) return false;
  if (/^__.*__$/.test(id)) return false;
  return true;
}

export function readSessionTokenFromRequest(req: Request): string | undefined {
  const parsed = parseCookieHeader(req.headers.get('cookie'));
  // In production HTTPS, trust only the __Host- prefixed cookie to resist subdomain cookie tossing.
  if (isRequestSecure(req) && process.env.NODE_ENV === 'production') {
    return parsed[`__Host-${COOKIE_BASE_NAME}`];
  }
  return parsed[`__Host-${COOKIE_BASE_NAME}`] ?? parsed[COOKIE_BASE_NAME];
}

/**
 * Verifies a Firebase session cookie server-side (signature, expiry, revocation)
 * and enforces the ADMIN_EMAILS allowlist.
 */
export async function verifySessionCookieValue(
  sessionCookie: string | undefined | null
): Promise<AdminSession | null> {
  if (!sessionCookie || typeof sessionCookie !== 'string') return null;
  if (!isFirebaseAdminConfigured()) return null;

  try {
    const decoded = await getFirebaseAdminAuth().verifySessionCookie(sessionCookie, true);
    if (!decoded.email || !isAdminEmailAllowed(decoded.email)) {
      return null;
    }
    if (isEmailVerificationRequired() && !decoded.email_verified) {
      return null;
    }
    return { uid: decoded.uid, email: decoded.email.toLowerCase() };
  } catch {
    return null;
  }
}

export async function getAdminSession(req: Request): Promise<AdminSession | null> {
  return verifySessionCookieValue(readSessionTokenFromRequest(req));
}

export async function getAdminSessionServer(): Promise<AdminSession | null> {
  const jar = await cookies();
  const token =
    jar.get(`__Host-${COOKIE_BASE_NAME}`)?.value ?? jar.get(COOKIE_BASE_NAME)?.value;
  return verifySessionCookieValue(token);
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
