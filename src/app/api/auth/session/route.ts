import { NextResponse } from 'next/server';
import { buildSessionCookieOptions, isRequestSecure, isSameOriginRequest } from '@/lib/auth';
import {
  LOGIN_RATE_LIMIT_MAX,
  LOGIN_RATE_LIMIT_WINDOW_MS,
  SESSION_TTL_MS,
} from '@/lib/constants';
import { getDb } from '@/lib/db';
import {
  getAllowedAdminEmails,
  getFirebaseAdminAuth,
  isAdminEmailAllowed,
  isEmailVerificationRequired,
  isFirebaseAdminConfigured,
} from '@/lib/firebase-admin';
import { readJsonBody } from '@/lib/http';
import { consumeRateLimit, getClientIp, hashClientIp } from '@/lib/rate-limit';
import { firebaseSessionSchema } from '@/lib/validation';

export const runtime = 'nodejs';

const MAX_RECENT_AUTH_SECONDS = 5 * 60;

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, error: 'Cross-site request rejected.' }, { status: 403 });
  }

  if (!isFirebaseAdminConfigured() || getAllowedAdminEmails().length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Firebase Authentication is not fully configured on the server yet. Set the Firebase variables and ADMIN_EMAILS.',
      },
      { status: 503 }
    );
  }

  let db;
  try {
    db = getDb();
  } catch (err) {
    console.error('[POST /api/auth/session] Database error:', err);
    return NextResponse.json(
      { ok: false, error: 'Authentication service is temporarily unavailable.' },
      { status: 503 }
    );
  }

  let ipHash;
  let rateLimit;
  try {
    ipHash = hashClientIp(getClientIp(req));
    rateLimit = await consumeRateLimit(
      db,
      'admin_login',
      ipHash,
      LOGIN_RATE_LIMIT_MAX,
      LOGIN_RATE_LIMIT_WINDOW_MS
    );
  } catch (err) {
    console.error('[POST /api/auth/session] Rate limit error:', err);
    return NextResponse.json(
      { ok: false, error: 'Authentication service is temporarily unavailable.' },
      { status: 503 }
    );
  }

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

  const validated = firebaseSessionSchema.safeParse(body.data);
  if (!validated.success) {
    return NextResponse.json(
      { ok: false, error: 'Invalid authentication token.' },
      { status: 400 }
    );
  }

  try {
    const adminAuth = getFirebaseAdminAuth();
    const decoded = await adminAuth.verifyIdToken(validated.data.idToken, true);

    if (!decoded.email || !isAdminEmailAllowed(decoded.email)) {
      return NextResponse.json(
        { ok: false, error: 'This account is not authorized to access LeadDesk.' },
        { status: 403 }
      );
    }

    if (isEmailVerificationRequired() && !decoded.email_verified) {
      return NextResponse.json(
        { ok: false, error: 'Please verify your email address before signing in.' },
        { status: 403 }
      );
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof decoded.auth_time === 'number' && nowSec - decoded.auth_time > MAX_RECENT_AUTH_SECONDS) {
      return NextResponse.json(
        { ok: false, error: 'Please sign in again to refresh your session.' },
        { status: 401 }
      );
    }

    const sessionCookie = await adminAuth.createSessionCookie(validated.data.idToken, {
      expiresIn: SESSION_TTL_MS,
    });

    const isSecure = isRequestSecure(req);
    const res = NextResponse.json(
      { ok: true, email: decoded.email.toLowerCase() },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
    res.cookies.set({
      ...buildSessionCookieOptions(isSecure, Math.floor(SESSION_TTL_MS / 1000)),
      value: sessionCookie,
    });
    return res;
  } catch (err) {
    console.error('[POST /api/auth/session] Token verification failed:', err);
    return NextResponse.json(
      { ok: false, error: 'Invalid or expired sign-in token. Please try again.' },
      { status: 401 }
    );
  }
}
