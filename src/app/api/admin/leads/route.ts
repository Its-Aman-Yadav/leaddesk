import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/auth';
import { getDb, toIsoString } from '@/lib/db';
import { getStatusCounts, queryLeads } from '@/lib/leads';
import type { CronRunDocument, WebhookDeliveryDocument } from '@/lib/types';
import { mapWebhookDeliveryDoc } from '@/lib/webhook';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const session = await getAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const q = searchParams.get('q');
  const budget = searchParams.get('budget');
  const status = searchParams.get('status');
  const rawLimit = Number(searchParams.get('limit') ?? '100');
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), 500)
    : 100;

  try {
    const db = getDb();

    const [leads, counts, webhookSnap, failedWebhookSnap, lastCronSnap] = await Promise.all([
      queryLeads(db, { q, budget, status, limit }),
      getStatusCounts(db),
      db.collection('webhook_deliveries').orderBy('createdAt', 'desc').limit(15).get(),
      db.collection('webhook_deliveries').where('status', '==', 'failed').count().get(),
      db.collection('cron_runs').orderBy('ranAt', 'desc').limit(1).get(),
    ]);

    const lastCronDoc = lastCronSnap.docs[0]?.data() as Partial<CronRunDocument> | undefined;

    return NextResponse.json(
      {
        ok: true,
        leads,
        counts,
        ops: {
          webhookConfigured: Boolean(process.env.QUALIFIED_WEBHOOK_URL?.trim()),
          failedWebhookCount: failedWebhookSnap.data().count,
          recentWebhooks: webhookSnap.docs.map((doc) =>
            mapWebhookDeliveryDoc(doc.id, doc.data() as Partial<WebhookDeliveryDocument>)
          ),
          lastCronRun: lastCronDoc
            ? {
                targetDate: lastCronDoc.targetDate ?? '',
                totalLeads: lastCronDoc.totalLeads ?? 0,
                failedWebhooks: lastCronDoc.failedWebhooks ?? 0,
                ranAt: toIsoString(lastCronDoc.ranAt),
              }
            : null,
        },
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[GET /api/admin/leads] Query failed:', err);
    return NextResponse.json(
      { ok: false, error: 'Could not load leads right now.' },
      { status: 500 }
    );
  }
}
