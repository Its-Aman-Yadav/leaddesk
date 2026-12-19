import { Timestamp, type Firestore, type Query } from 'firebase-admin/firestore';
import {
  BUDGET_OPTIONS,
  CSV_EXPORT_MAX_ROWS,
  LEAD_STATUSES,
  type BudgetOption,
  type LeadStatus,
} from './constants';
import { getIstDayBounds } from './dates';
import { toIsoString } from './db';
import type {
  DailySummaryResponse,
  LeadDocument,
  LeadDTO,
} from './types';
import { normalizeIndianPhone, sanitizeCsvCell } from './validation';

export function mapLeadDoc(id: string, doc: Partial<LeadDocument>): LeadDTO {
  return {
    id,
    name: doc.name ?? '',
    email: doc.email ?? '',
    phone: doc.phone ?? '',
    company: doc.company ?? '',
    budget: doc.budget as BudgetOption,
    message: doc.message ?? '',
    status: (doc.status ?? 'new') as LeadStatus,
    statusHistory: (doc.statusHistory ?? []).map((entry) => ({
      status: entry.status,
      changedAt: toIsoString(entry.changedAt),
      ...(entry.note ? { note: entry.note } : {}),
    })),
    submissionCount: doc.submissionCount ?? 1,
    createdAt: toIsoString(doc.createdAt),
    updatedAt: toIsoString(doc.updatedAt),
  };
}

export interface LeadFilterParams {
  q?: string | null;
  budget?: string | null;
  status?: string | null;
  limit?: number;
}

function matchesSearchQuery(lead: LeadDTO, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (lead.name.toLowerCase().includes(q)) return true;
  if (lead.email.toLowerCase().includes(q)) return true;
  if (lead.phone.toLowerCase().includes(q)) return true;

  const digits = normalizeIndianPhone(rawQuery);
  if (digits && /^\d+$/.test(digits) && lead.phone.includes(digits)) {
    return true;
  }
  return false;
}

/**
 * Queries Firestore `leads` sorted newest first.
 * Budget and status filters execute in Firestore; case-insensitive substring search across
 * name/email/phone runs safely in Node because Firestore does not support native infix/OR search.
 */
export async function queryLeads(
  db: Firestore,
  params: LeadFilterParams
): Promise<LeadDTO[]> {
  const limit = params.limit ?? 100;
  let ref: Query = db.collection('leads');

  const budget = params.budget?.trim();
  if (budget && (BUDGET_OPTIONS as readonly string[]).includes(budget)) {
    ref = ref.where('budget', '==', budget);
  }

  const status = params.status?.trim();
  if (status && (LEAD_STATUSES as readonly string[]).includes(status)) {
    ref = ref.where('status', '==', status);
  }

  ref = ref.orderBy('createdAt', 'desc');

  const q = params.q?.trim() ?? '';
  const fetchLimit = q ? Math.min(CSV_EXPORT_MAX_ROWS, Math.max(limit * 5, 1000)) : limit;
  const snapshot = await ref.limit(fetchLimit).get();

  const mapped = snapshot.docs.map((doc) =>
    mapLeadDoc(doc.id, doc.data() as Partial<LeadDocument>)
  );

  if (!q) return mapped;
  return mapped.filter((lead) => matchesSearchQuery(lead, q)).slice(0, limit);
}

/**
 * Computes per-status lead totals using Firestore server-side count() aggregations.
 */
export async function getStatusCounts(
  db: Firestore
): Promise<{ total: number } & Record<LeadStatus, number>> {
  const collection = db.collection('leads');
  const results = await Promise.all(
    LEAD_STATUSES.map(async (st) => {
      const snap = await collection.where('status', '==', st).count().get();
      return [st, snap.data().count] as const;
    })
  );

  const counts: { total: number } & Record<LeadStatus, number> = {
    total: 0,
    new: 0,
    contacted: 0,
    qualified: 0,
    lost: 0,
  };

  for (const [st, count] of results) {
    counts[st] = count;
    counts.total += count;
  }
  return counts;
}

/**
 * Generates CSV text for a list of leads with formula-injection protection.
 */
export function leadsToCsv(leads: LeadDTO[]): string {
  const headers = [
    'ID',
    'Name',
    'Email',
    'Phone',
    'Company',
    'Budget',
    'Status',
    'Submissions',
    'Created At (UTC)',
    'Updated At (UTC)',
    'Last Status Change (UTC)',
    'Message',
  ];

  const lines = [headers.map(sanitizeCsvCell).join(',')];

  for (const lead of leads) {
    const lastChange = lead.statusHistory.at(-1)?.changedAt ?? lead.updatedAt;
    const row = [
      lead.id,
      lead.name,
      lead.email,
      lead.phone,
      lead.company,
      lead.budget,
      lead.status,
      lead.submissionCount,
      lead.createdAt,
      lead.updatedAt,
      lastChange,
      lead.message,
    ];
    lines.push(row.map(sanitizeCsvCell).join(','));
  }

  // Prefix UTF-8 BOM so Excel renders Indian Rupee symbol (₹) cleanly.
  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Counts leads created during a single IST calendar date grouped by status and budget.
 * Used by GET /api/cron/daily.
 */
export async function buildDailySummary(
  db: Firestore,
  dateStr: string
): Promise<DailySummaryResponse> {
  const { start, end } = getIstDayBounds(dateStr);
  const startTs = Timestamp.fromDate(start);
  const endTs = Timestamp.fromDate(end);

  const [leadsSnap, failedSnap] = await Promise.all([
    db
      .collection('leads')
      .where('createdAt', '>=', startTs)
      .where('createdAt', '<', endTs)
      .get(),
    db
      .collection('webhook_deliveries')
      .where('status', '==', 'failed')
      .where('createdAt', '>=', startTs)
      .where('createdAt', '<', endTs)
      .count()
      .get(),
  ]);

  const byStatus: Record<LeadStatus, number> = {
    new: 0,
    contacted: 0,
    qualified: 0,
    lost: 0,
  };
  const byBudget = Object.fromEntries(
    BUDGET_OPTIONS.map((tier) => [tier, 0])
  ) as Record<BudgetOption, number>;

  for (const doc of leadsSnap.docs) {
    const data = doc.data() as Partial<LeadDocument>;
    if (data.status && (LEAD_STATUSES as readonly string[]).includes(data.status)) {
      byStatus[data.status] += 1;
    }
    if (data.budget && (BUDGET_OPTIONS as readonly string[]).includes(data.budget)) {
      byBudget[data.budget] += 1;
    }
  }

  return {
    date: dateStr,
    timezone: 'Asia/Kolkata',
    rangeStartUtc: start.toISOString(),
    rangeEndUtc: end.toISOString(),
    total: leadsSnap.docs.length,
    byStatus,
    byBudget,
    failedWebhooks: failedSnap.data().count,
    generatedAt: new Date().toISOString(),
  };
}
