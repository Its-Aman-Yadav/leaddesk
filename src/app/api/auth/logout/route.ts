import { NextResponse } from 'next/server';
import { buildSessionCookieOptions } from '@/lib/auth';

export const runtime = 'nodejs';

export async function POST() {
  const res = NextResponse.json({ ok: true }, { status: 200 });
  res.cookies.set({ ...buildSessionCookieOptions(true, 0), value: '' });
  res.cookies.set({ ...buildSessionCookieOptions(false, 0), value: '' });
  res.headers.set('Clear-Site-Data', '"cookies", "storage", "cache"');
  return res;
}
