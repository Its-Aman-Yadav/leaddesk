export const BUDGET_OPTIONS = [
  'Under ₹50,000',
  '₹50,000 – ₹1,00,000',
  '₹1,00,000 – ₹3,00,000',
  '₹3,00,000 – ₹5,00,000',
  'Above ₹5,00,000',
  'Not sure yet',
] as const;

export type BudgetOption = (typeof BUDGET_OPTIONS)[number];

export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'lost'] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const STATUS_LABELS: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  lost: 'Lost',
};

export const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

export const LEAD_RATE_LIMIT_MAX = 5;
export const LEAD_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export const LOGIN_RATE_LIMIT_MAX = 10;
export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const MAX_REQUEST_BODY_BYTES = 16 * 1024;
export const CSV_EXPORT_MAX_ROWS = 10_000;
