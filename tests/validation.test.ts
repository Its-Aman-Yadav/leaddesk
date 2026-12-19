import { describe, expect, it } from 'vitest';
import { getIstDayBounds, getYesterdayIstDateString } from '@/lib/dates';
import {
  escapeRegex,
  isValidDateString,
  leadInputSchema,
  normalizeIndianPhone,
  sanitizeCsvCell,
} from '@/lib/validation';

describe('Validation & helper utilities', () => {
  it('normalizes valid Indian mobile formats and rejects invalid numbers', () => {
    expect(normalizeIndianPhone('9876543210')).toBe('9876543210');
    expect(normalizeIndianPhone('+91 98765 43210')).toBe('9876543210');
    expect(normalizeIndianPhone('098765-43210')).toBe('9876543210');

    const base = {
      name: 'Aarav Patel',
      email: 'aarav@example.in',
      company: 'Patel Tech',
      budget: '₹1,00,000 – ₹3,00,000',
      message: 'We want to build an internal lead tracker.',
    };

    expect(leadInputSchema.safeParse({ ...base, phone: '+91 98765 43210' }).success).toBe(true);
    expect(leadInputSchema.safeParse({ ...base, phone: '1234567890' }).success).toBe(false);
    expect(leadInputSchema.safeParse({ ...base, phone: '98765' }).success).toBe(false);
    expect(leadInputSchema.safeParse({ ...base, phone: '98765432101' }).success).toBe(false);
    expect(leadInputSchema.safeParse({ ...base, phone: '98abc43210' }).success).toBe(false);
  });

  it('rejects bad email, unknown budget tier, and too-short message', () => {
    const bad = leadInputSchema.safeParse({
      name: 'A',
      email: 'user@localserver',
      phone: '9876543210',
      budget: '₹10',
      message: 'Hi',
    });

    expect(bad.success).toBe(false);
    if (!bad.success) {
      const fields = bad.error.issues.map((i) => i.path[0]);
      expect(fields).toContain('name');
      expect(fields).toContain('email');
      expect(fields).toContain('budget');
      expect(fields).toContain('message');
    }
  });

  it('neutralizes CSV formula injection and escapes special regex characters', () => {
    expect(sanitizeCsvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"');
    expect(sanitizeCsvCell('+123')).toBe("'+123");
    expect(sanitizeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(sanitizeCsvCell('Normal, text')).toBe('"Normal, text"');
    expect(escapeRegex('a+b*(c)?[d]')).toBe('a\\+b\\*\\(c\\)\\?\\[d\\]');
  });

  it('computes exact IST calendar day bounds (UTC+05:30)', () => {
    expect(isValidDateString('2026-12-18')).toBe(true);
    expect(isValidDateString('2026-02-30')).toBe(false);

    const bounds = getIstDayBounds('2026-12-18');
    // 2026-12-18 00:00:00 IST == 2026-12-17 18:30:00 UTC
    expect(bounds.start.toISOString()).toBe('2026-12-17T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-12-18T18:30:00.000Z');

    // At 2026-12-19 02:00 IST (2026-12-18 20:30 UTC), yesterday in IST is 2026-12-18
    expect(getYesterdayIstDateString(new Date('2026-12-18T20:30:00.000Z'))).toBe('2026-12-18');
  });
});
