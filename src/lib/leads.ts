import type { Db, Filter } from 'mongodb';
import {
  BUDGET_OPTIONS,
  LEAD_STATUSES,
  type BudgetOption,
  type LeadStatus,
} from './constants';
import { getIstDayBounds } from './dates';
import type {
  DailySummaryResponse,
  LeadDocument,
  LeadDTO,
} from './types';
import { escapeRegex, normalizeIndianPhone, sanitizeCsvCell } from './validation';

export function mapLeadToDto(doc: LeadDocument): LeadDTO {
  return {
    id: doc._id.toString(),
    name: doc.name,
    email: doc.email,
    phone: doc.phone,
    company: doc.company ?? '',
    budget: doc.budget,
    message: doc.message,
    status: doc.status,
    statusHistory: (doc.statusHistory ?? []).map((entry) => ({
      status: entry.status,
      changedAt:
        entry.changedAt instanceof Date
          ? entry.changedAt.toISOString()
          : String(entry.changedAt),
      ...(entry.note ? { note: entry.note } : {}),
    })),
    submissionCount: doc.submissionCount ?? 1,
    createdAt:
      doc.createdAt instanceof Date
        ? doc.createdAt.toISOString()
        : String(doc.createdAt),
    updatedAt:
      doc.updatedAt instanceof Date
        ? doc.updatedAt.toISOString()
        : String(doc.updatedAt),
  };
}

export interface LeadFilterParams {
  q?: string | null;
  budget?: string | null;
  status?: string | null;
}

/**
 * Builds a safe MongoDB filter query for admin search and dropdown filters.
 * Escapes all regex characters so user input cannot execute regex injection or ReDoS.
 */
export function buildLeadFilter(params: LeadFilterParams): Filter<LeadDocument> {
  const filter: Filter<LeadDocument> = {};
  const q = params.q?.trim();
  if (q) {
    const safePattern = new RegExp(escapeRegex(q), 'i');
    const normalizedDigits = normalizeIndianPhone(q);
    const orClauses: Filter<LeadDocument>[] = [
      { name: safePattern },
      { email: safePattern },
      { phone: safePattern },
    ];
    if (normalizedDigits && normalizedDigits !== q && /^\d+$/.test(normalizedDigits)) {
      orClauses.push({ phone: new RegExp(escapeRegex(normalizedDigits)) });
    }
    filter.$or = orClauses;
  }

  const budget = params.budget?.trim();
  if (budget && (BUDGET_OPTIONS as readonly string[]).includes(budget)) {
    filter.budget = budget as BudgetOption;
  }

  const status = params.status?.trim();
  if (status && (LEAD_STATUSES as readonly string[]).includes(status)) {
    filter.status = status as LeadStatus;
  }

  return filter;
}

export async function getStatusCounts(
  db: Db
): Promise<{ total: number } & Record<LeadStatus, number>> {
  const rows = await db
    .collection<LeadDocument>('leads')
    .aggregate<{ _id: LeadStatus; count: number }>([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ])
    .toArray();

  const counts: { total: number } & Record<LeadStatus, number> = {
    total: 0,
    new: 0,
    contacted: 0,
    qualified: 0,
    lost: 0,
  };

  for (const row of rows) {
    if ((LEAD_STATUSES as readonly string[]).includes(row._id)) {
      counts[row._id] = row.count;
      counts.total += row.count;
    }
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
 * Aggregates lead counts by status and budget for a single IST calendar date.
 * Used by GET /api/cron/daily.
 */
export async function buildDailySummary(
  db: Db,
  dateStr: string
): Promise<DailySummaryResponse> {
  const { start, end } = getIstDayBounds(dateStr);

  const [facetResult] = await db
    .collection<LeadDocument>('leads')
    .aggregate<{
      total: Array<{ count: number }>;
      byStatus: Array<{ _id: LeadStatus; count: number }>;
      byBudget: Array<{ _id: BudgetOption; count: number }>;
    }>([
      { $match: { createdAt: { $gte: start, $lt: end } } },
      {
        $facet: {
          total: [{ $count: 'count' }],
          byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
          byBudget: [{ $group: { _id: '$budget', count: { $sum: 1 } } }],
        },
      },
    ])
    .toArray();

  const byStatus: Record<LeadStatus, number> = {
    new: 0,
    contacted: 0,
    qualified: 0,
    lost: 0,
  };
  for (const row of facetResult?.byStatus ?? []) {
    if ((LEAD_STATUSES as readonly string[]).includes(row._id)) {
      byStatus[row._id] = row.count;
    }
  }

  const byBudget = Object.fromEntries(
    BUDGET_OPTIONS.map((tier) => [tier, 0])
  ) as Record<BudgetOption, number>;
  for (const row of facetResult?.byBudget ?? []) {
    if ((BUDGET_OPTIONS as readonly string[]).includes(row._id)) {
      byBudget[row._id] = row.count;
    }
  }

  const failedWebhooks = await db.collection('webhook_deliveries').countDocuments({
    status: 'failed',
    createdAt: { $gte: start, $lt: end },
  });

  return {
    date: dateStr,
    timezone: 'Asia/Kolkata',
    rangeStartUtc: start.toISOString(),
    rangeEndUtc: end.toISOString(),
    total: facetResult?.total?.[0]?.count ?? 0,
    byStatus,
    byBudget,
    failedWebhooks,
    generatedAt: new Date().toISOString(),
  };
}
