import { NextResponse } from 'next/server';
import { buildSessionCookieOptions, isSameOriginRequest } from '@/lib/auth';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, error: 'Cross-site request rejected.' }, { status: 403 });
  }
  const res = NextResponse.json({ ok: true }, { status: 200 });
  res.cookies.set({ ...buildSessionCookieOptions(true, 0), value: '' });
  res.cookies.set({ ...buildSessionCookieOptions(false, 0), value: '' });
  res.headers.set('Clear-Site-Data', '"cookies", "storage", "cache"');
  return res;
}
