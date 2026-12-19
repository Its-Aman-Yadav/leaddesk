import { Timestamp } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { getAdminSession, isSameOriginRequest, isValidFirestoreDocId } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { readJsonBody } from '@/lib/http';
import { mapLeadDoc } from '@/lib/leads';
import type { LeadDocument } from '@/lib/types';
import { statusUpdateSchema, toFieldErrors } from '@/lib/validation';
import { sendQualifiedWebhook } from '@/lib/webhook';

export const runtime = 'nodejs';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, error: 'Cross-site request rejected.' }, { status: 403 });
  }

  const session = await getAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }

  const { id } = await context.params;
  if (!isValidFirestoreDocId(id)) {
    return NextResponse.json({ ok: false, error: 'Invalid lead ID.' }, { status: 400 });
  }

  const body = await readJsonBody(req);
  if (!body.ok) {
    return NextResponse.json({ ok: false, error: body.error }, { status: body.status });
  }

  const validated = statusUpdateSchema.safeParse(body.data);
  if (!validated.success) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Invalid status update.',
        fieldErrors: toFieldErrors(validated.error),
      },
      { status: 400 }
    );
  }

  try {
    const db = getDb();
    const docRef = db.collection('leads').doc(id);
    const nextStatus = validated.data.status;
    const note = validated.data.note;

    const txResult = await db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        return { kind: 'not_found' as const };
      }

      const existing = snap.data() as Partial<LeadDocument>;
      const statusChanged = existing.status !== nextStatus;

      if (!statusChanged && !note) {
        return {
          kind: 'unchanged' as const,
          lead: mapLeadDoc(snap.id, existing),
        };
      }

      const nowTs = Timestamp.now();
      const historyEntry = {
        status: nextStatus,
        changedAt: nowTs,
        ...(note ? { note } : {}),
      };
      const nextHistory = [...(existing.statusHistory ?? []), historyEntry];

      tx.update(docRef, {
        status: nextStatus,
        updatedAt: nowTs,
        statusHistory: nextHistory,
      });

      const updatedDoc: Partial<LeadDocument> = {
        ...existing,
        status: nextStatus,
        updatedAt: nowTs,
        statusHistory: nextHistory,
      };

      return {
        kind: 'updated' as const,
        statusChanged,
        lead: mapLeadDoc(snap.id, updatedDoc),
      };
    });

    if (txResult.kind === 'not_found') {
      return NextResponse.json({ ok: false, error: 'Lead not found.' }, { status: 404 });
    }

    if (txResult.kind === 'unchanged') {
      return NextResponse.json(
        { ok: true, lead: txResult.lead, webhook: null },
        { status: 200 }
      );
    }

    // Fire the qualified webhook inline so serverless runtimes do not cancel the request after responding.
    let webhook = null;
    if (txResult.statusChanged && nextStatus === 'qualified') {
      webhook = await sendQualifiedWebhook(db, txResult.lead);
    }

    return NextResponse.json(
      { ok: true, lead: txResult.lead, webhook },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[PATCH /api/admin/leads/[id]] Update failed:', err);
    return NextResponse.json(
      { ok: false, error: 'Could not update lead status right now.' },
      { status: 500 }
    );
  }
}
