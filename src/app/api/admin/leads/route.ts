import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { buildLeadFilter, getStatusCounts, mapLeadToDto } from '@/lib/leads';
import type {
  CronRunDocument,
  LeadDocument,
  WebhookDeliveryDocument,
} from '@/lib/types';
import { mapWebhookDeliveryDto } from '@/lib/webhook';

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
    const db = await getDb();
    const filter = buildLeadFilter({ q, budget, status });

    const [docs, counts, webhookDocs, failedWebhookCount, lastCronDoc] = await Promise.all([
      db
        .collection<LeadDocument>('leads')
        .find(filter)
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray(),
      getStatusCounts(db),
      db
        .collection<WebhookDeliveryDocument>('webhook_deliveries')
        .find({})
        .sort({ createdAt: -1 })
        .limit(15)
        .toArray(),
      db.collection('webhook_deliveries').countDocuments({ status: 'failed' }),
      db.collection<CronRunDocument>('cron_runs').findOne({}, { sort: { ranAt: -1 } }),
    ]);

    return NextResponse.json(
      {
        ok: true,
        leads: docs.map(mapLeadToDto),
        counts,
        ops: {
          webhookConfigured: Boolean(process.env.QUALIFIED_WEBHOOK_URL?.trim()),
          failedWebhookCount,
          recentWebhooks: webhookDocs.map(mapWebhookDeliveryDto),
          lastCronRun: lastCronDoc
            ? {
                targetDate: lastCronDoc.targetDate,
                totalLeads: lastCronDoc.totalLeads,
                failedWebhooks: lastCronDoc.failedWebhooks,
                ranAt: lastCronDoc.ranAt.toISOString(),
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
