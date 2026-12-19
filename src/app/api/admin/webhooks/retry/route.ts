import { ObjectId } from 'mongodb';
import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { readJsonBody } from '@/lib/http';
import { mapLeadToDto } from '@/lib/leads';
import type { LeadDocument } from '@/lib/types';
import { sendQualifiedWebhook } from '@/lib/webhook';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const session = await getAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }

  const body = await readJsonBody(req);
  if (!body.ok) {
    return NextResponse.json({ ok: false, error: body.error }, { status: body.status });
  }

  const leadId = typeof body.data.leadId === 'string' ? body.data.leadId.trim() : '';
  if (!ObjectId.isValid(leadId)) {
    return NextResponse.json({ ok: false, error: 'Invalid leadId.' }, { status: 400 });
  }

  try {
    const db = await getDb();
    const doc = await db.collection<LeadDocument>('leads').findOne({ _id: new ObjectId(leadId) });
    if (!doc) {
      return NextResponse.json({ ok: false, error: 'Lead not found.' }, { status: 404 });
    }

    const webhook = await sendQualifiedWebhook(db, mapLeadToDto(doc));
    return NextResponse.json({ ok: true, webhook }, { status: 200 });
  } catch (err) {
    console.error('[POST /api/admin/webhooks/retry] Retry failed:', err);
    return NextResponse.json(
      { ok: false, error: 'Could not retry webhook right now.' },
      { status: 500 }
    );
  }
}
