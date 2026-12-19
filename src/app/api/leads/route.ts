import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import {
  DUPLICATE_WINDOW_MS,
  LEAD_RATE_LIMIT_MAX,
  LEAD_RATE_LIMIT_WINDOW_MS,
} from '@/lib/constants';
import { getDb, toDate } from '@/lib/db';
import { readJsonBody } from '@/lib/http';
import { consumeRateLimit, getClientIp, hashClientIp } from '@/lib/rate-limit';
import { leadInputSchema, toFieldErrors } from '@/lib/validation';

export const runtime = 'nodejs';

async function parseLeadSubmission(req: Request): Promise<
  | { ok: true; data: Record<string, unknown>; isHtmlForm: boolean }
  | { ok: false; status: 400 | 413; error: string }
> {
  const contentType = req.headers.get('content-type') ?? '';
  if (
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data')
  ) {
    try {
      const formData = await req.formData();
      const data: Record<string, unknown> = {};
      for (const [key, value] of formData.entries()) {
        if (typeof value === 'string') data[key] = value;
      }
      return { ok: true, data, isHtmlForm: true };
    } catch {
      return { ok: false, status: 400, error: 'Could not read form submission.' };
    }
  }

  const jsonResult = await readJsonBody(req);
  if (!jsonResult.ok) return jsonResult;
  return { ok: true, data: jsonResult.data, isHtmlForm: false };
}

export async function POST(req: Request) {
  let db;
  try {
    db = getDb();
  } catch (err) {
    console.error('[POST /api/leads] Firestore initialization error:', err);
    return NextResponse.json(
      { ok: false, error: 'Service is temporarily unavailable. Please try again soon.' },
      { status: 503 }
    );
  }

  let ipHash;
  let rateLimit;
  try {
    ipHash = hashClientIp(getClientIp(req));
    rateLimit = await consumeRateLimit(
      db,
      'lead_submit',
      ipHash,
      LEAD_RATE_LIMIT_MAX,
      LEAD_RATE_LIMIT_WINDOW_MS
    );
  } catch (err) {
    console.error('[POST /api/leads] Rate limit transaction failed:', err);
    return NextResponse.json(
      { ok: false, error: 'Service is temporarily unavailable. Please try again soon.' },
      { status: 503 }
    );
  }

  const rateHeaders = {
    'X-RateLimit-Limit': String(rateLimit.limit),
    'X-RateLimit-Remaining': String(rateLimit.remaining),
    'X-RateLimit-Reset': rateLimit.resetAt.toISOString(),
  };

  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: `Too many enquiries from your connection. Please wait about ${Math.ceil(
          rateLimit.retryAfterSeconds / 60
        )} minute(s) and try again.`,
      },
      {
        status: 429,
        headers: {
          ...rateHeaders,
          'Retry-After': String(rateLimit.retryAfterSeconds),
        },
      }
    );
  }

  const parsedBody = await parseLeadSubmission(req);
  if (!parsedBody.ok) {
    return NextResponse.json(
      { ok: false, error: parsedBody.error },
      { status: parsedBody.status, headers: rateHeaders }
    );
  }

  // Honeypot check: silently accept and discard bots so they do not adapt.
  const rawWebsite = parsedBody.data.website;
  if (typeof rawWebsite === 'string' && rawWebsite.trim().length > 0) {
    return NextResponse.json(
      {
        ok: true,
        id: null,
        duplicate: false,
        message: 'Thank you! Your enquiry has been received.',
      },
      { status: 200, headers: rateHeaders }
    );
  }

  const validated = leadInputSchema.safeParse(parsedBody.data);
  if (!validated.success) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Please check the highlighted fields and try again.',
        fieldErrors: toFieldErrors(validated.error),
      },
      { status: 400, headers: rateHeaders }
    );
  }

  const data = validated.data;
  const now = new Date();
  const nowTs = Timestamp.fromDate(now);
  const cutoffTs = Timestamp.fromMillis(now.getTime() - DUPLICATE_WINDOW_MS);
  const leads = db.collection('leads');

  try {
    // Firestore has no native cross-field OR with range+orderBy, so query email and phone in parallel.
    const [emailMatchSnap, phoneMatchSnap] = await Promise.all([
      leads
        .where('email', '==', data.email)
        .where('updatedAt', '>=', cutoffTs)
        .orderBy('updatedAt', 'desc')
        .limit(1)
        .get(),
      leads
        .where('phone', '==', data.phone)
        .where('updatedAt', '>=', cutoffTs)
        .orderBy('updatedAt', 'desc')
        .limit(1)
        .get(),
    ]);

    const candidates = [emailMatchSnap.docs[0], phoneMatchSnap.docs[0]].filter(Boolean);
    candidates.sort(
      (a, b) => toDate(b.data().updatedAt).getTime() - toDate(a.data().updatedAt).getTime()
    );
    const existing = candidates[0];

    if (existing) {
      await existing.ref.update({
        name: data.name,
        email: data.email,
        phone: data.phone,
        company: data.company,
        budget: data.budget,
        message: data.message,
        updatedAt: nowTs,
        lastIpHash: ipHash,
        submissionCount: FieldValue.increment(1),
      });

      if (parsedBody.isHtmlForm) {
        return NextResponse.redirect(new URL('/?submitted=updated', req.url), 303);
      }

      return NextResponse.json(
        {
          ok: true,
          id: existing.id,
          duplicate: true,
          message:
            'We updated your recent enquiry so nothing gets lost. Our team will get back to you shortly.',
        },
        { status: 200, headers: rateHeaders }
      );
    }

    const docRef = await leads.add({
      name: data.name,
      email: data.email,
      phone: data.phone,
      company: data.company,
      budget: data.budget,
      message: data.message,
      status: 'new',
      statusHistory: [{ status: 'new', changedAt: nowTs }],
      submissionCount: 1,
      createdAt: nowTs,
      updatedAt: nowTs,
      lastIpHash: ipHash,
    });

    if (parsedBody.isHtmlForm) {
      return NextResponse.redirect(new URL('/?submitted=new', req.url), 303);
    }

    return NextResponse.json(
      {
        ok: true,
        id: docRef.id,
        duplicate: false,
        message:
          'Thank you! Your enquiry has been received. Our team will reply within one business day.',
      },
      { status: 201, headers: rateHeaders }
    );
  } catch (err) {
    console.error('[POST /api/leads] Failed to persist lead:', err);
    return NextResponse.json(
      { ok: false, error: 'Could not save your enquiry right now. Please try again.' },
      { status: 500, headers: rateHeaders }
    );
  }
}
