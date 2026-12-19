import crypto from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetAt: Date;
}

/**
 * Extracts the client IP address from standard proxy headers.
 * Behind Vercel/Render, the platform overwrites/prepends the caller IP in x-forwarded-for.
 */
export function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'unknown';
}

/**
 * One-way HMAC hash of the caller IP so raw IP addresses are not stored in Firestore.
 * Fails closed in production if RATE_LIMIT_SALT is missing or weak.
 */
export function hashClientIp(ip: string): string {
  const configured = process.env.RATE_LIMIT_SALT?.trim();
  if (!configured || configured.length < 16) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('RATE_LIMIT_SALT must be set to at least 16 random characters in production.');
    }
    return crypto
      .createHmac('sha256', 'leaddesk-dev-salt')
      .update(ip, 'utf8')
      .digest('hex')
      .slice(0, 32);
  }
  return crypto.createHmac('sha256', configured).update(ip, 'utf8').digest('hex').slice(0, 32);
}

/**
 * Atomic Cloud Firestore transaction-backed fixed-window rate limiter.
 * Works reliably across Vercel serverless cold starts and multiple instances.
 * Enable a Firestore TTL policy on `rate_limits.expiresAt` to auto-delete expired buckets.
 */
export async function consumeRateLimit(
  db: Firestore,
  namespace: string,
  identifierHash: string,
  limit: number,
  windowMs: number,
  nowMs: number = Date.now()
): Promise<RateLimitResult> {
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const resetAt = new Date(windowStartMs + windowMs);
  const docId = `${namespace}_${identifierHash}_${windowStartMs}`;
  const docRef = db.collection('rate_limits').doc(docId);

  const count = await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const currentCount = snap.exists ? Number(snap.data()?.count ?? 0) : 0;
    const nextCount = currentCount + 1;
    tx.set(docRef, {
      count: nextCount,
      expiresAt: Timestamp.fromMillis(resetAt.getTime() + 60_000),
    });
    return nextCount;
  });

  const allowed = count <= limit;
  const remaining = Math.max(0, limit - count);
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAt.getTime() - nowMs) / 1000));

  return {
    allowed,
    count,
    limit,
    remaining,
    retryAfterSeconds,
    resetAt,
  };
}
