import crypto from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeFirestore, makeIncrement } from './helpers/fake-firestore';

const fakeDb = new FakeFirestore();
const mockVerifyIdToken = vi.fn();
const mockCreateSessionCookie = vi.fn();
const mockVerifySessionCookie = vi.fn();

vi.mock('firebase-admin/firestore', () => {
  class FakeTimestamp {
    private readonly ms: number;
    constructor(ms: number) {
      this.ms = ms;
    }
    toMillis() {
      return this.ms;
    }
    toDate() {
      return new Date(this.ms);
    }
    static now() {
      return new FakeTimestamp(Date.now());
    }
    static fromDate(date: Date) {
      return new FakeTimestamp(date.getTime());
    }
    static fromMillis(ms: number) {
      return new FakeTimestamp(ms);
    }
  }

  return {
    Timestamp: FakeTimestamp,
    FieldValue: {
      increment: (n: number) => makeIncrement(n),
    },
    getFirestore: () => fakeDb,
  };
});

vi.mock('@/lib/firebase-admin', () => ({
  isFirebaseAdminConfigured: () => true,
  getFirebaseAdminApp: () => ({}),
  getAllowedAdminEmails: () => ['admin@cybersync-test.in'],
  isAdminEmailAllowed: (email: string | undefined | null) =>
    Boolean(email && email.trim().toLowerCase() === 'admin@cybersync-test.in'),
  isEmailVerificationRequired: () => false,
  getFirebaseAdminAuth: () => ({
    verifyIdToken: mockVerifyIdToken,
    createSessionCookie: mockCreateSessionCookie,
    verifySessionCookie: mockVerifySessionCookie,
  }),
}));

vi.mock('@/lib/db', () => ({
  getDb: () => fakeDb,
  toIsoString: (value: unknown) => {
    if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
      return (value as { toDate: () => Date }).toDate().toISOString();
    }
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'string') return value;
    return new Date(0).toISOString();
  },
  toDate: (value: unknown) => {
    if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
      return (value as { toDate: () => Date }).toDate();
    }
    if (value instanceof Date) return value;
    if (typeof value === 'string' || typeof value === 'number') return new Date(value);
    return new Date(0);
  },
}));

import { GET as getLeads } from '@/app/api/admin/leads/route';
import { PATCH as patchLead } from '@/app/api/admin/leads/[id]/route';
import { GET as exportLeadsCsv } from '@/app/api/admin/leads/export/route';
import { POST as createSession } from '@/app/api/auth/session/route';
import { GET as dailyCron } from '@/app/api/cron/daily/route';
import { POST as submitLead } from '@/app/api/leads/route';
import { parseWebhookUrl, sendQualifiedWebhook } from '@/lib/webhook';
import { isSameOriginRequest, isValidFirestoreDocId } from '@/lib/auth';
import type { LeadDTO } from '@/lib/types';

const TEST_CRON_SECRET = 'test-cron-secret-value-456';
const VALID_SESSION_COOKIE_VALUE = 'fb-session-cookie-verified-token';

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Neha Verma',
    email: 'neha@vermatech.in',
    phone: '9876543210',
    company: 'Verma Tech',
    budget: '₹1,00,000 – ₹3,00,000',
    message: 'We need a custom lead tracking web app with CSV export.',
    website: '',
    ...overrides,
  };
}

function makePostRequest(
  path: string,
  body: unknown,
  ip = '203.0.113.10',
  extraHeaders: Record<string, string> = {}
) {
  return new Request(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': ip,
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

async function getAdminCookie(): Promise<string> {
  mockVerifyIdToken.mockResolvedValueOnce({
    uid: 'uid-admin-1',
    email: 'admin@cybersync-test.in',
    email_verified: true,
    auth_time: Math.floor(Date.now() / 1000),
  });
  mockCreateSessionCookie.mockResolvedValueOnce(VALID_SESSION_COOKIE_VALUE);

  const res = await createSession(
    makePostRequest('/api/auth/session', { idToken: 'valid-firebase-id-token-payload' }, '198.51.100.1')
  );
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie');
  expect(setCookie).toBeTruthy();
  expect(setCookie?.toLowerCase()).toContain('httponly');
  expect(setCookie?.toLowerCase()).toContain('samesite=lax');
  return setCookie!.split(';')[0];
}

beforeAll(() => {
  process.env.CRON_SECRET = TEST_CRON_SECRET;
  process.env.RATE_LIMIT_SALT = 'test-rate-limit-salt-32-chars-min';
  delete process.env.QUALIFIED_WEBHOOK_URL;
  delete process.env.WEBHOOK_SECRET;
});

beforeEach(() => {
  fakeDb.reset();
  mockVerifyIdToken.mockReset();
  mockCreateSessionCookie.mockReset();
  mockVerifySessionCookie.mockReset();
  mockVerifySessionCookie.mockImplementation(async (cookie: string) => {
    if (cookie === VALID_SESSION_COOKIE_VALUE) {
      return {
        uid: 'uid-admin-1',
        email: 'admin@cybersync-test.in',
        email_verified: true,
      };
    }
    throw new Error('Invalid session cookie');
  });
});

describe('POST /api/leads — validation, spam protection, and deduplication (Firestore)', () => {
  it('rejects bad payloads on the server even when bypassing browser validation', async () => {
    const res = await submitLead(
      makePostRequest('/api/leads', {
        name: 'X',
        email: 'not-an-email',
        phone: '12345',
        budget: 'Invalid Tier',
        message: 'Short',
      })
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.ok).toBe(false);
    expect(json.fieldErrors.name).toBeTruthy();
    expect(json.fieldErrors.email).toBeTruthy();
    expect(json.fieldErrors.phone).toBeTruthy();
    expect(json.fieldErrors.budget).toBeTruthy();
    expect(json.fieldErrors.message).toBeTruthy();

    expect((await fakeDb.collection('leads').get()).size).toBe(0);
  });

  it('silently ignores submissions that fill the honeypot field', async () => {
    const res = await submitLead(
      makePostRequest('/api/leads', validPayload({ website: 'https://spam-bot.example' }))
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.id).toBeNull();
    expect((await fakeDb.collection('leads').get()).size).toBe(0);
  });

  it('updates existing lead when same email (case-insensitive) submits within 24 hours', async () => {
    const firstRes = await submitLead(
      makePostRequest('/api/leads', validPayload(), '203.0.113.11')
    );
    expect(firstRes.status).toBe(201);
    const firstJson = await firstRes.json();
    expect(firstJson.duplicate).toBe(false);

    const secondRes = await submitLead(
      makePostRequest(
        '/api/leads',
        validPayload({
          email: 'NEHA@VERMATECH.IN',
          phone: '9988776655',
          message: 'Updated message with extra scope details for our portal.',
        }),
        '203.0.113.12'
      )
    );
    expect(secondRes.status).toBe(200);
    const secondJson = await secondRes.json();
    expect(secondJson.duplicate).toBe(true);
    expect(secondJson.id).toBe(firstJson.id);

    const snap = await fakeDb.collection('leads').get();
    expect(snap.size).toBe(1);
    const doc = snap.docs[0].data()!;
    expect(doc.submissionCount).toBe(2);
    expect(doc.phone).toBe('9988776655');
    expect(String(doc.message)).toContain('Updated message');
  });

  it('updates existing lead when same phone (different formatting) submits within 24 hours', async () => {
    const firstRes = await submitLead(
      makePostRequest('/api/leads', validPayload(), '203.0.113.21')
    );
    const firstJson = await firstRes.json();

    const secondRes = await submitLead(
      makePostRequest(
        '/api/leads',
        validPayload({
          email: 'different@othercompany.in',
          phone: '+91 98765-43210',
          company: 'Updated Corp',
        }),
        '203.0.113.22'
      )
    );
    expect(secondRes.status).toBe(200);
    const secondJson = await secondRes.json();
    expect(secondJson.duplicate).toBe(true);
    expect(secondJson.id).toBe(firstJson.id);
    expect((await fakeDb.collection('leads').get()).size).toBe(1);
  });

  it('creates a new lead when the previous matching enquiry is older than 24 hours', async () => {
    const twentySixHoursAgo = new Date(Date.now() - 26 * 60 * 60 * 1000);
    await fakeDb.collection('leads').add({
      ...validPayload(),
      status: 'contacted',
      statusHistory: [{ status: 'new', changedAt: twentySixHoursAgo }],
      submissionCount: 1,
      createdAt: twentySixHoursAgo,
      updatedAt: twentySixHoursAgo,
      lastIpHash: 'old',
    });

    const res = await submitLead(makePostRequest('/api/leads', validPayload(), '203.0.113.30'));
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.duplicate).toBe(false);
    expect((await fakeDb.collection('leads').get()).size).toBe(2);
  });

  it('enforces 5 submissions per IP per hour and returns 429 with Retry-After', async () => {
    const sameIp = '203.0.113.99';
    for (let i = 1; i <= 5; i++) {
      const res = await submitLead(
        makePostRequest(
          '/api/leads',
          validPayload({
            email: `user${i}@example.in`,
            phone: `987654321${i}`,
          }),
          sameIp
        )
      );
      expect(res.status).toBe(201);
    }

    const blocked = await submitLead(
      makePostRequest(
        '/api/leads',
        validPayload({ email: 'user6@example.in', phone: '9876543216' }),
        sameIp
      )
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);

    const otherIp = await submitLead(
      makePostRequest(
        '/api/leads',
        validPayload({ email: 'fresh@example.in', phone: '9123456789' }),
        '203.0.113.100'
      )
    );
    expect(otherIp.status).toBe(201);
  });
});

describe('Firebase session auth, filtering, status history, CSV export, and Part X3 ops', () => {
  it('blocks unauthenticated requests, invalid cookies, and non-allowlisted Firebase emails', async () => {
    expect((await getLeads(new Request('http://localhost:3000/api/admin/leads'))).status).toBe(401);
    expect(
      (
        await getLeads(
          new Request('http://localhost:3000/api/admin/leads', {
            headers: { cookie: 'leaddesk_session=fake.tampered' },
          })
        )
      ).status
    ).toBe(401);
    expect(
      (await exportLeadsCsv(new Request('http://localhost:3000/api/admin/leads/export'))).status
    ).toBe(401);

    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'uid-stranger',
      email: 'stranger@gmail.com',
      email_verified: true,
      auth_time: Math.floor(Date.now() / 1000),
    });
    const forbidden = await createSession(
      makePostRequest('/api/auth/session', { idToken: 'valid-non-admin-id-token-payload' }, '198.51.100.2')
    );
    expect(forbidden.status).toBe(403);
    expect(mockCreateSessionCookie).not.toHaveBeenCalled();

    mockVerifyIdToken.mockRejectedValueOnce(new Error('Token expired'));
    const expired = await createSession(
      makePostRequest('/api/auth/session', { idToken: 'expired-firebase-id-token-payload' }, '198.51.100.3')
    );
    expect(expired.status).toBe(401);
  });

  it('supports search, budget filter, CSV export neutralization, and timestamped status changes', async () => {
    const cookie = await getAdminCookie();

    await submitLead(
      makePostRequest(
        '/api/leads',
        validPayload({
          name: '=CMD|calc',
          email: 'alpha@corp.in',
          phone: '9811111111',
          budget: 'Above ₹5,00,000',
        }),
        '203.0.113.41'
      )
    );
    const secondRes = await submitLead(
      makePostRequest(
        '/api/leads',
        validPayload({
          name: 'Riya Kapoor',
          email: 'riya@studio.in',
          phone: '9822222222',
          budget: 'Under ₹50,000',
        }),
        '203.0.113.42'
      )
    );
    const { id: secondId } = await secondRes.json();

    const patchRes = await patchLead(
      new Request(`http://localhost:3000/api/admin/leads/${secondId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ status: 'contacted', note: 'Spoke on phone' }),
      }),
      { params: Promise.resolve({ id: secondId }) }
    );
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.lead.status).toBe('contacted');
    expect(patched.lead.statusHistory).toHaveLength(2);
    expect(patched.lead.statusHistory[1].note).toBe('Spoke on phone');
    expect(patched.lead.statusHistory[1].changedAt).toBeTruthy();

    const filteredRes = await getLeads(
      new Request(
        `http://localhost:3000/api/admin/leads?budget=${encodeURIComponent('Above ₹5,00,000')}`,
        { headers: { cookie } }
      )
    );
    const filteredJson = await filteredRes.json();
    expect(filteredJson.leads).toHaveLength(1);
    expect(filteredJson.leads[0].email).toBe('alpha@corp.in');

    const searchRes = await getLeads(
      new Request('http://localhost:3000/api/admin/leads?q=riya', { headers: { cookie } })
    );
    const searchJson = await searchRes.json();
    expect(searchJson.leads).toHaveLength(1);
    expect(searchJson.leads[0].email).toBe('riya@studio.in');

    const csvRes = await exportLeadsCsv(
      new Request(
        `http://localhost:3000/api/admin/leads/export?budget=${encodeURIComponent('Above ₹5,00,000')}`,
        { headers: { cookie } }
      )
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain("'=CMD|calc");
    expect(csvText).not.toContain('riya@studio.in');
  });

  it('sends signed webhook with retries when marking a lead qualified', async () => {
    const lead: LeadDTO = {
      id: 'lead-qualified-1',
      name: 'Karan Mehta',
      email: 'karan@mehta.in',
      phone: '9876500000',
      company: 'Mehta Ventures',
      budget: 'Above ₹5,00,000',
      message: 'Need enterprise onboarding tool.',
      status: 'qualified',
      statusHistory: [{ status: 'qualified', changedAt: new Date().toISOString() }],
      submissionCount: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const secret = 'webhook-hmac-secret-test';
    let capturedSig = '';
    let capturedBody = '';
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('Server error', { status: 500 }))
      .mockRejectedValueOnce(new Error('Temporary DNS timeout'))
      .mockImplementationOnce(async (_url, init) => {
        capturedBody = String(init?.body ?? '');
        const headers = new Headers(init?.headers);
        capturedSig = headers.get('x-leaddesk-signature') ?? '';
        return new Response('ok', { status: 200 });
      });

    const delivery = await sendQualifiedWebhook(fakeDb as unknown as Parameters<typeof sendQualifiedWebhook>[0], lead, {
      webhookUrl: 'https://hooks.example.com/qualified?token=secret-should-not-log',
      webhookSecret: secret,
      baseDelayMs: 5,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(delivery.status).toBe('delivered');
    expect(delivery.attempts).toBe(3);
    expect(delivery.lastHttpStatus).toBe(200);
    expect(delivery.target).toBe('https://hooks.example.com/qualified');
    const expectedSig =
      'sha256=' + crypto.createHmac('sha256', secret).update(capturedBody, 'utf8').digest('hex');
    expect(capturedSig).toBe(expectedSig);
  });

  it('protects /api/cron/daily with secret header and returns yesterday counts by status and budget', async () => {
    const unauthorized = await dailyCron(new Request('http://localhost:3000/api/cron/daily'));
    expect(unauthorized.status).toBe(401);

    await fakeDb.collection('leads').add({
      ...validPayload({ email: 'a@x.in', phone: '9000000001', budget: 'Under ₹50,000' }),
      status: 'new',
      statusHistory: [],
      submissionCount: 1,
      createdAt: new Date('2026-12-18T05:00:00.000Z'),
      updatedAt: new Date('2026-12-18T05:00:00.000Z'),
      lastIpHash: 't1',
    });
    await fakeDb.collection('leads').add({
      ...validPayload({ email: 'b@x.in', phone: '9000000002', budget: 'Above ₹5,00,000' }),
      status: 'qualified',
      statusHistory: [],
      submissionCount: 1,
      createdAt: new Date('2026-12-18T18:29:00.000Z'),
      updatedAt: new Date('2026-12-18T18:29:00.000Z'),
      lastIpHash: 't2',
    });
    await fakeDb.collection('leads').add({
      ...validPayload({ email: 'c@x.in', phone: '9000000003', budget: 'Above ₹5,00,000' }),
      status: 'lost',
      statusHistory: [],
      submissionCount: 1,
      createdAt: new Date('2026-12-18T18:31:00.000Z'),
      updatedAt: new Date('2026-12-18T18:31:00.000Z'),
      lastIpHash: 't3',
    });

    const res = await dailyCron(
      new Request('http://localhost:3000/api/cron/daily?date=2026-12-18', {
        headers: { 'x-cron-secret': TEST_CRON_SECRET },
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.date).toBe('2026-12-18');
    expect(json.total).toBe(2);
    expect(json.byStatus).toEqual({ new: 1, contacted: 0, qualified: 1, lost: 0 });
    expect(json.byBudget['Under ₹50,000']).toBe(1);
    expect(json.byBudget['Above ₹5,00,000']).toBe(1);
    expect(json.byBudget['Not sure yet']).toBe(0);
    expect((await fakeDb.collection('cron_runs').get()).size).toBe(1);
  });

  it('blocks SSRF webhook targets, cross-site mutations, and reserved Firestore doc IDs', async () => {
    expect(() => parseWebhookUrl('http://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => parseWebhookUrl('https://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => parseWebhookUrl('https://10.0.0.5/hook')).toThrow();
    expect(() => parseWebhookUrl('https://192.168.1.1/hook')).toThrow();
    expect(() => parseWebhookUrl('https://user:pass@hooks.example.com/hook')).toThrow();
    expect(() => parseWebhookUrl('http://hooks.example.com/hook')).toThrow();
    expect(parseWebhookUrl('https://hooks.example.com/hook').hostname).toBe('hooks.example.com');

    expect(isValidFirestoreDocId('__bad__')).toBe(false);
    expect(isValidFirestoreDocId('..')).toBe(false);
    expect(isValidFirestoreDocId('a/b')).toBe(false);
    expect(isValidFirestoreDocId('abc123XYZ')).toBe(true);

    const crossSiteReq = new Request('https://leaddesk.vercel.app/api/auth/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        origin: 'https://evil.example',
        'sec-fetch-site': 'cross-site',
        host: 'leaddesk.vercel.app',
      },
      body: JSON.stringify({ idToken: 'valid-firebase-id-token-payload' }),
    });
    expect(isSameOriginRequest(crossSiteReq)).toBe(false);
    expect((await createSession(crossSiteReq)).status).toBe(403);

    const sameSiteReq = new Request('https://leaddesk.vercel.app/api/auth/session', {
      method: 'POST',
      headers: {
        origin: 'https://leaddesk.vercel.app',
        'sec-fetch-site': 'same-origin',
        host: 'leaddesk.vercel.app',
      },
    });
    expect(isSameOriginRequest(sameSiteReq)).toBe(true);

    const badPatch = await patchLead(
      new Request('http://localhost:3000/api/admin/leads/__reserved__', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: await getAdminCookie(),
        },
        body: JSON.stringify({ status: 'contacted' }),
      }),
      { params: Promise.resolve({ id: '__reserved__' }) }
    );
    expect(badPatch.status).toBe(400);
  });
});
