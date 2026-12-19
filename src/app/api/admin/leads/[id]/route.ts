import { ObjectId } from 'mongodb';
import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { readJsonBody } from '@/lib/http';
import { mapLeadToDto } from '@/lib/leads';
import type { LeadDocument } from '@/lib/types';
import { statusUpdateSchema, toFieldErrors } from '@/lib/validation';
import { sendQualifiedWebhook } from '@/lib/webhook';

export const runtime = 'nodejs';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }

  const { id } = await context.params;
  if (!ObjectId.isValid(id)) {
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
    const db = await getDb();
    const leads = db.collection<LeadDocument>('leads');
    const objectId = new ObjectId(id);

    const existing = await leads.findOne({ _id: objectId });
    if (!existing) {
      return NextResponse.json({ ok: false, error: 'Lead not found.' }, { status: 404 });
    }

    const nextStatus = validated.data.status;
    const note = validated.data.note;
    const statusChanged = existing.status !== nextStatus;

    if (!statusChanged && !note) {
      return NextResponse.json(
        { ok: true, lead: mapLeadToDto(existing), webhook: null },
        { status: 200 }
      );
    }

    const now = new Date();
    const historyEntry = {
      status: nextStatus,
      changedAt: now,
      ...(note ? { note } : {}),
    };

    const updatedDoc = await leads.findOneAndUpdate(
      { _id: objectId },
      {
        $set: { status: nextStatus, updatedAt: now },
        $push: { statusHistory: historyEntry },
      },
      { returnDocument: 'after' }
    );

    if (!updatedDoc) {
      return NextResponse.json({ ok: false, error: 'Lead not found.' }, { status: 404 });
    }

    const leadDto = mapLeadToDto(updatedDoc);

    // Fire the qualified webhook inline so serverless runtimes do not cancel the request after responding.
    let webhook = null;
    if (statusChanged && nextStatus === 'qualified') {
      webhook = await sendQualifiedWebhook(db, leadDto);
    }

    return NextResponse.json(
      { ok: true, lead: leadDto, webhook },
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
