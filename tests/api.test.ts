import crypto from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getLeads } from '@/app/api/admin/leads/route';
import { PATCH as patchLead } from '@/app/api/admin/leads/[id]/route';
import { GET as exportLeadsCsv } from '@/app/api/admin/leads/export/route';
import { POST as login } from '@/app/api/auth/login/route';
import { GET as dailyCron } from '@/app/api/cron/daily/route';
import { POST as submitLead } from '@/app/api/leads/route';
import { closeDb, getDb } from '@/lib/db';
import { sendQualifiedWebhook } from '@/lib/webhook';
import type { LeadDTO } from '@/lib/types';

let mongod: MongoMemoryServer;
const TEST_ADMIN_PASSWORD = 'super-strong-test-password-123';
const TEST_SESSION_SECRET = 'test-session-secret-at-least-32-chars-long';
const TEST_CRON_SECRET = 'test-cron-secret-value-456';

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
  const res = await login(makePostRequest('/api/auth/login', { password: TEST_ADMIN_PASSWORD }, '198.51.100.1'));
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie');
  expect(setCookie).toBeTruthy();
  expect(setCookie?.toLowerCase()).toContain('httponly');
  expect(setCookie?.toLowerCase()).toContain('samesite=lax');
  return setCookie!.split(';')[0];
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri('leaddesk_test');
  process.env.MONGODB_DB_NAME = 'leaddesk_test';
  process.env.ADMIN_PASSWORD = TEST_ADMIN_PASSWORD;
  process.env.SESSION_SECRET = TEST_SESSION_SECRET;
  process.env.CRON_SECRET = TEST_CRON_SECRET;
  delete process.env.QUALIFIED_WEBHOOK_URL;
  delete process.env.WEBHOOK_SECRET;
});

beforeEach(async () => {
  const db = await getDb();
  await Promise.all([
    db.collection('leads').deleteMany({}),
    db.collection('rate_limits').deleteMany({}),
    db.collection('webhook_deliveries').deleteMany({}),
    db.collection('cron_runs').deleteMany({}),
  ]);
});

afterAll(async () => {
  await closeDb();
  await mongod.stop();
});

describe('POST /api/leads — validation, spam protection, and deduplication', () => {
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

    const db = await getDb();
    expect(await db.collection('leads').countDocuments()).toBe(0);
  });

  it('silently ignores submissions that fill the honeypot field', async () => {
    const res = await submitLead(
      makePostRequest('/api/leads', validPayload({ website: 'https://spam-bot.example' }))
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.id).toBeNull();

    const db = await getDb();
    expect(await db.collection('leads').countDocuments()).toBe(0);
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

    const db = await getDb();
    const docs = await db.collection('leads').find({}).toArray();
    expect(docs).toHaveLength(1);
    expect(docs[0].submissionCount).toBe(2);
    expect(docs[0].phone).toBe('9988776655');
    expect(docs[0].message).toContain('Updated message');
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

    const db = await getDb();
    expect(await db.collection('leads').countDocuments()).toBe(1);
  });

  it('creates a new lead when the previous matching enquiry is older than 24 hours', async () => {
    const db = await getDb();
    const twentySixHoursAgo = new Date(Date.now() - 26 * 60 * 60 * 1000);
    await db.collection('leads').insertOne({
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
    expect(await db.collection('leads').countDocuments()).toBe(2);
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

    // 6th submission from the same IP must be blocked.
    const blocked = await submitLead(
      makePostRequest(
        '/api/leads',
        validPayload({ email: 'user6@example.in', phone: '9876543216' }),
        sameIp
      )
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);

    // A different IP must still be allowed.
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

describe('Admin auth, filtering, status history, CSV export, and Part X3 ops', () => {
  it('blocks unauthenticated admin requests and tampered session cookies', async () => {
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

    const wrongLogin = await login(
      makePostRequest('/api/auth/login', { password: 'wrong-password' }, '198.51.100.2')
    );
    expect(wrongLogin.status).toBe(401);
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

    // Update status and verify timestamped history entry is recorded.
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

    // Filter by budget.
    const filteredRes = await getLeads(
      new Request(
        `http://localhost:3000/api/admin/leads?budget=${encodeURIComponent('Above ₹5,00,000')}`,
        { headers: { cookie } }
      )
    );
    const filteredJson = await filteredRes.json();
    expect(filteredJson.leads).toHaveLength(1);
    expect(filteredJson.leads[0].email).toBe('alpha@corp.in');

    // CSV export applies the same filter and neutralizes formula injection.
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
    const db = await getDb();
    const lead: LeadDTO = {
      id: '507f1f77bcf86cd799439011',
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

    const delivery = await sendQualifiedWebhook(db, lead, {
      webhookUrl: 'https://hooks.example.com/qualified?token=secret-should-not-log',
      webhookSecret: secret,
      baseDelayMs: 5,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(delivery.status).toBe('delivered');
    expect(delivery.attempts).toBe(3);
    expect(delivery.lastHttpStatus).toBe(200);
    // Query token must be stripped from stored log label.
    expect(delivery.target).toBe('https://hooks.example.com/qualified');
    const expectedSig =
      'sha256=' + crypto.createHmac('sha256', secret).update(capturedBody, 'utf8').digest('hex');
    expect(capturedSig).toBe(expectedSig);
  });

  it('protects /api/cron/daily with secret header and returns yesterday counts by status and budget', async () => {
    const unauthorized = await dailyCron(new Request('http://localhost:3000/api/cron/daily'));
    expect(unauthorized.status).toBe(401);

    const db = await getDb();
    // Yesterday date explicitly queried: 2026-12-18 IST = [2026-12-17T18:30Z, 2026-12-18T18:30Z)
    await db.collection('leads').insertMany([
      {
        ...validPayload({ email: 'a@x.in', phone: '9000000001', budget: 'Under ₹50,000' }),
        status: 'new',
        statusHistory: [],
        submissionCount: 1,
        createdAt: new Date('2026-12-18T05:00:00.000Z'),
        updatedAt: new Date('2026-12-18T05:00:00.000Z'),
        lastIpHash: 't1',
      },
      {
        ...validPayload({ email: 'b@x.in', phone: '9000000002', budget: 'Above ₹5,00,000' }),
        status: 'qualified',
        statusHistory: [],
        submissionCount: 1,
        createdAt: new Date('2026-12-18T18:29:00.000Z'), // still 2026-12-18 23:59 IST
        updatedAt: new Date('2026-12-18T18:29:00.000Z'),
        lastIpHash: 't2',
      },
      {
        ...validPayload({ email: 'c@x.in', phone: '9000000003', budget: 'Above ₹5,00,000' }),
        status: 'lost',
        statusHistory: [],
        submissionCount: 1,
        createdAt: new Date('2026-12-18T18:31:00.000Z'), // already 2026-12-19 00:01 IST (excluded)
        updatedAt: new Date('2026-12-18T18:31:00.000Z'),
        lastIpHash: 't3',
      },
    ]);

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

    // Heartbeat must be recorded.
    expect(await db.collection('cron_runs').countDocuments()).toBe(1);
  });
});
