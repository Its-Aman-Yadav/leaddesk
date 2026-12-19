import crypto from 'node:crypto';
import type { Db } from 'mongodb';

interface RateLimitDoc {
  _id: string;
  count: number;
  expiresAt: Date;
}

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
 * One-way HMAC hash of the caller IP so raw IP addresses are not stored in MongoDB.
 */
export function hashClientIp(ip: string): string {
  const salt =
    process.env.RATE_LIMIT_SALT?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    'leaddesk-dev-salt';
  return crypto.createHmac('sha256', salt).update(ip, 'utf8').digest('hex').slice(0, 32);
}

/**
 * Atomic MongoDB-backed fixed-window rate limiter.
 * Works reliably across Vercel serverless cold starts and multiple instances;
 * MongoDB's TTL index automatically deletes expired buckets.
 */
export async function consumeRateLimit(
  db: Db,
  namespace: string,
  identifierHash: string,
  limit: number,
  windowMs: number,
  nowMs: number = Date.now()
): Promise<RateLimitResult> {
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const resetAt = new Date(windowStartMs + windowMs);
  const key = `${namespace}:${identifierHash}:${windowStartMs}`;

  const collection = db.collection<RateLimitDoc>('rate_limits');
  const updated = await collection.findOneAndUpdate(
    { _id: key },
    {
      $inc: { count: 1 },
      $setOnInsert: { expiresAt: new Date(resetAt.getTime() + 60_000) },
    },
    { upsert: true, returnDocument: 'after' }
  );

  const count = updated?.count ?? 1;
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
