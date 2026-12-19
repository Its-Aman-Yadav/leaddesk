import { NextResponse } from 'next/server';
import { getAdminSession, isSameOriginRequest, isValidFirestoreDocId } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { readJsonBody } from '@/lib/http';
import { mapLeadDoc } from '@/lib/leads';
import type { LeadDocument } from '@/lib/types';
import { sendQualifiedWebhook } from '@/lib/webhook';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, error: 'Cross-site request rejected.' }, { status: 403 });
  }

  const session = await getAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }

  const body = await readJsonBody(req);
  if (!body.ok) {
    return NextResponse.json({ ok: false, error: body.error }, { status: body.status });
  }

  const leadId = typeof body.data.leadId === 'string' ? body.data.leadId.trim() : '';
  if (!isValidFirestoreDocId(leadId)) {
    return NextResponse.json({ ok: false, error: 'Invalid leadId.' }, { status: 400 });
  }

  try {
    const db = getDb();
    const snap = await db.collection('leads').doc(leadId).get();
    if (!snap.exists) {
      return NextResponse.json({ ok: false, error: 'Lead not found.' }, { status: 404 });
    }

    const webhook = await sendQualifiedWebhook(
      db,
      mapLeadDoc(snap.id, snap.data() as Partial<LeadDocument>)
    );
    return NextResponse.json(
      { ok: true, webhook },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[POST /api/admin/webhooks/retry] Retry failed:', err);
    return NextResponse.json(
      { ok: false, error: 'Could not retry webhook right now.' },
      { status: 500 }
    );
  }
}
