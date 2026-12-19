import { NextResponse } from 'next/server';
import {
  DUPLICATE_WINDOW_MS,
  LEAD_RATE_LIMIT_MAX,
  LEAD_RATE_LIMIT_WINDOW_MS,
} from '@/lib/constants';
import { getDb } from '@/lib/db';
import { readJsonBody } from '@/lib/http';
import { consumeRateLimit, getClientIp, hashClientIp } from '@/lib/rate-limit';
import type { LeadDocument } from '@/lib/types';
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
    db = await getDb();
  } catch (err) {
    console.error('[POST /api/leads] Database connection error:', err);
    return NextResponse.json(
      { ok: false, error: 'Service is temporarily unavailable. Please try again soon.' },
      { status: 503 }
    );
  }

  const ipHash = hashClientIp(getClientIp(req));
  const rateLimit = await consumeRateLimit(
    db,
    'lead_submit',
    ipHash,
    LEAD_RATE_LIMIT_MAX,
    LEAD_RATE_LIMIT_WINDOW_MS
  );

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
  const cutoff = new Date(now.getTime() - DUPLICATE_WINDOW_MS);
  const leads = db.collection<LeadDocument>('leads');

  try {
    // Duplicate rule: same normalized email OR phone within 24 hours updates existing lead.
    const existing = await leads.findOne(
      {
        $or: [{ email: data.email }, { phone: data.phone }],
        updatedAt: { $gte: cutoff },
      },
      { sort: { updatedAt: -1 } }
    );

    if (existing) {
      await leads.updateOne(
        { _id: existing._id },
        {
          $set: {
            name: data.name,
            email: data.email,
            phone: data.phone,
            company: data.company,
            budget: data.budget,
            message: data.message,
            updatedAt: now,
            lastIpHash: ipHash,
          },
          $inc: { submissionCount: 1 },
        }
      );

      if (parsedBody.isHtmlForm) {
        return NextResponse.redirect(new URL('/?submitted=updated', req.url), 303);
      }

      return NextResponse.json(
        {
          ok: true,
          id: existing._id.toString(),
          duplicate: true,
          message:
            'We updated your recent enquiry so nothing gets lost. Our team will get back to you shortly.',
        },
        { status: 200, headers: rateHeaders }
      );
    }

    const insertResult = await leads.insertOne({
      name: data.name,
      email: data.email,
      phone: data.phone,
      company: data.company,
      budget: data.budget,
      message: data.message,
      status: 'new',
      statusHistory: [{ status: 'new', changedAt: now }],
      submissionCount: 1,
      createdAt: now,
      updatedAt: now,
      lastIpHash: ipHash,
    } as LeadDocument);

    if (parsedBody.isHtmlForm) {
      return NextResponse.redirect(new URL('/?submitted=new', req.url), 303);
    }

    return NextResponse.json(
      {
        ok: true,
        id: insertResult.insertedId.toString(),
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
