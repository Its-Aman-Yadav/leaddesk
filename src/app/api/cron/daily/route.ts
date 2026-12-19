import { NextResponse } from 'next/server';
import { verifyCronSecret } from '@/lib/auth';
import { getYesterdayIstDateString } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { buildDailySummary } from '@/lib/leads';
import type { CronRunDocument } from '@/lib/types';
import { isValidDateString } from '@/lib/validation';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = verifyCronSecret(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(req.url);
  const requestedDate = searchParams.get('date')?.trim();
  const targetDate = requestedDate || getYesterdayIstDateString();

  if (!isValidDateString(targetDate)) {
    return NextResponse.json(
      { ok: false, error: 'Invalid date parameter. Use YYYY-MM-DD.' },
      { status: 400 }
    );
  }

  try {
    const db = await getDb();
    const summary = await buildDailySummary(db, targetDate);

    await db.collection<Omit<CronRunDocument, '_id'>>('cron_runs').insertOne({
      job: 'daily-summary',
      targetDate: summary.date,
      totalLeads: summary.total,
      failedWebhooks: summary.failedWebhooks,
      ranAt: new Date(),
    });

    return NextResponse.json(
      { ok: true, ...summary },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[GET /api/cron/daily] Failed to generate daily summary:', err);
    return NextResponse.json(
      { ok: false, error: 'Could not generate daily summary.' },
      { status: 500 }
    );
  }
}
