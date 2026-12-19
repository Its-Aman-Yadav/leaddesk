import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/auth';
import { CSV_EXPORT_MAX_ROWS } from '@/lib/constants';
import { getIstDateString } from '@/lib/dates';
import { getDb } from '@/lib/db';
import { leadsToCsv, queryLeads } from '@/lib/leads';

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

  try {
    const db = getDb();
    const leads = await queryLeads(db, {
      q,
      budget,
      status,
      limit: CSV_EXPORT_MAX_ROWS,
    });

    const csv = leadsToCsv(leads);
    const filename = `leaddesk-leads-${getIstDateString()}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[GET /api/admin/leads/export] Export failed:', err);
    return NextResponse.json(
      { ok: false, error: 'Could not export CSV right now.' },
      { status: 500 }
    );
  }
}
