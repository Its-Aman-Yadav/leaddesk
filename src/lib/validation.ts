import { z } from 'zod';
import { BUDGET_OPTIONS, LEAD_STATUSES } from './constants';

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const EMAIL_STRICT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;

function cleanText(value: string): string {
  return value.replace(CONTROL_CHARS_RE, '').trim();
}

/**
 * Normalizes common Indian phone entry formats into a bare 10-digit mobile string.
 * Accepts e.g. "9876543210", "98765 43210", "+91-9876543210", "09876543210".
 * Any invalid prefix or length is returned as digits so the strict regex rejects it.
 */
export function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/[\s\-().+]/g, '');
  if (/^\d+$/.test(digits)) {
    if (digits.length === 12 && digits.startsWith('91')) {
      return digits.slice(2);
    }
    if (digits.length === 11 && digits.startsWith('0')) {
      return digits.slice(1);
    }
  }
  return digits;
}

export function isValidIndianPhone(digits: string): boolean {
  return INDIAN_MOBILE_RE.test(digits);
}

export const leadInputSchema = z.object({
  name: z
    .string({ required_error: 'Please enter your full name.' })
    .transform(cleanText)
    .pipe(
      z
        .string()
        .min(2, 'Name must be at least 2 characters.')
        .max(100, 'Name must be 100 characters or fewer.')
    ),
  email: z
    .string({ required_error: 'Please enter your email address.' })
    .transform((v) => cleanText(v).toLowerCase())
    .pipe(
      z
        .string()
        .min(1, 'Please enter your email address.')
        .max(160, 'Email must be 160 characters or fewer.')
        .refine((v) => EMAIL_STRICT_RE.test(v), {
          message: 'Enter a valid email address (for example you@company.com).',
        })
    ),
  phone: z
    .string({ required_error: 'Please enter your 10-digit mobile number.' })
    .transform((v) => normalizeIndianPhone(cleanText(v)))
    .pipe(
      z.string().refine(isValidIndianPhone, {
        message: 'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
      })
    ),
  company: z
    .string()
    .optional()
    .default('')
    .transform(cleanText)
    .pipe(z.string().max(120, 'Company name must be 120 characters or fewer.')),
  budget: z.enum(BUDGET_OPTIONS, {
    errorMap: () => ({ message: 'Please choose a budget range from the list.' }),
  }),
  message: z
    .string({ required_error: 'Please tell us briefly about your project.' })
    .transform(cleanText)
    .pipe(
      z
        .string()
        .min(10, 'Message must be at least 10 characters.')
        .max(2000, 'Message must be 2,000 characters or fewer.')
    ),
  // Honeypot field: real users never see or fill this.
  website: z.string().max(500).optional().default(''),
});

export type LeadInput = z.infer<typeof leadInputSchema>;

export const statusUpdateSchema = z.object({
  status: z.enum(LEAD_STATUSES, {
    errorMap: () => ({ message: 'Invalid status. Choose new, contacted, qualified, or lost.' }),
  }),
  note: z
    .string()
    .optional()
    .transform((v) => (v ? cleanText(v) : undefined))
    .pipe(z.string().max(300, 'Note must be 300 characters or fewer.').optional()),
});

export const firebaseSessionSchema = z.object({
  idToken: z
    .string({ required_error: 'Authentication token is required.' })
    .min(20, 'Invalid authentication token.')
    .max(8192, 'Authentication token is too large.'),
});

export const emailSchema = z
  .string({ required_error: 'Please enter your email address.' })
  .transform((v) => cleanText(v).toLowerCase())
  .pipe(
    z
      .string()
      .min(1, 'Please enter your email address.')
      .max(160, 'Email must be 160 characters or fewer.')
      .refine((v) => EMAIL_STRICT_RE.test(v), {
        message: 'Enter a valid email address (for example you@company.com).',
      })
  );

export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Flattens Zod validation errors into a field -> first message dictionary.
 */
export function toFieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path[0] ? String(issue.path[0]) : 'form';
    if (!out[key]) {
      out[key] = issue.message;
    }
  }
  return out;
}

/**
 * Escapes regex metacharacters so user search input cannot cause ReDoS or regex injection.
 */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Escapes a single CSV cell and guards against spreadsheet formula injection
 * (cells starting with =, +, -, @, tab, or CR are prefixed with a single quote).
 */
export function sanitizeCsvCell(value: unknown): string {
  let str = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
