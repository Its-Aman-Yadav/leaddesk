import { NextResponse } from 'next/server';
import {
  buildSessionCookieOptions,
  isAdminAuthConfigured,
  isRequestSecure,
  signSessionToken,
  verifyAdminPassword,
} from '@/lib/auth';
import {
  LOGIN_RATE_LIMIT_MAX,
  LOGIN_RATE_LIMIT_WINDOW_MS,
  SESSION_TTL_MS,
} from '@/lib/constants';
import { getDb } from '@/lib/db';
import { readJsonBody } from '@/lib/http';
import { consumeRateLimit, getClientIp, hashClientIp } from '@/lib/rate-limit';
import { loginSchema } from '@/lib/validation';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  if (!isAdminAuthConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'Admin login is not configured on this server.' },
      { status: 503 }
    );
  }

  let db;
  try {
    db = await getDb();
  } catch (err) {
    console.error('[POST /api/auth/login] Database error:', err);
    return NextResponse.json(
      { ok: false, error: 'Authentication service is temporarily unavailable.' },
      { status: 503 }
    );
  }

  const ipHash = hashClientIp(getClientIp(req));
  const rateLimit = await consumeRateLimit(
    db,
    'admin_login',
    ipHash,
    LOGIN_RATE_LIMIT_MAX,
    LOGIN_RATE_LIMIT_WINDOW_MS
  );

  if (!rateLimit.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Too many sign-in attempts. Please wait a few minutes and try again.' },
      {
        status: 429,
        headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) },
      }
    );
  }

  const body = await readJsonBody(req);
  if (!body.ok) {
    return NextResponse.json({ ok: false, error: body.error }, { status: body.status });
  }

  const validated = loginSchema.safeParse(body.data);
  if (!validated.success) {
    return NextResponse.json(
      { ok: false, error: 'Please enter the admin password.' },
      { status: 400 }
    );
  }

  const matches = verifyAdminPassword(validated.data.password);
  if (!matches) {
    return NextResponse.json(
      { ok: false, error: 'Incorrect password. Please try again.' },
      { status: 401 }
    );
  }

  const token = signSessionToken();
  const isSecure = isRequestSecure(req);
  const res = NextResponse.json({ ok: true }, { status: 200 });
  res.cookies.set({
    ...buildSessionCookieOptions(isSecure, Math.floor(SESSION_TTL_MS / 1000)),
    value: token,
  });
  return res;
}
