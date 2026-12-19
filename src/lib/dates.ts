import { isValidDateString } from './validation';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST, fixed UTC+05:30 with no DST).
 */
export function getIstDateString(date: Date = new Date()): string {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns yesterday's calendar date in Asia/Kolkata as YYYY-MM-DD.
 */
export function getYesterdayIstDateString(now: Date = new Date()): string {
  const todayIst = getIstDateString(now);
  const { start } = getIstDayBounds(todayIst);
  return getIstDateString(new Date(start.getTime() - 1));
}

/**
 * Converts a YYYY-MM-DD IST calendar date into its exact UTC [start, end) Date bounds.
 */
export function getIstDayBounds(dateStr: string): { start: Date; end: Date } {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Invalid date string: ${dateStr}`);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const startUtcMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - IST_OFFSET_MS;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
  return {
    start: new Date(startUtcMs),
    end: new Date(endUtcMs),
  };
}

/**
 * Formats a Date or ISO string for display in Indian Standard Time.
 */
export function formatIstTimestamp(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return 'Invalid date';
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date) + ' IST'
  );
}
