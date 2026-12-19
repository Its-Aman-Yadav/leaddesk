import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Local demo script ONLY: starts an in-memory MongoDB server, seeds sample Indian B2B leads,
// and boots `next dev` so you can preview LeadDesk without setting up MongoDB Atlas first.
// Production (`npm run dev` / `npm start`) always requires a real MONGODB_URI.

async function main() {
  const port = process.env.PORT ?? '3000';
  const adminPassword = process.env.ADMIN_PASSWORD ?? 'LeadDesk-Demo-2026!';
  const sessionSecret = process.env.SESSION_SECRET ?? crypto.randomBytes(32).toString('base64url');
  const cronSecret = process.env.CRON_SECRET ?? 'demo-cron-secret-change-me';

  console.log('[dev:demo] Starting local in-memory MongoDB...');
  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('leaddesk');

  const client = await MongoClient.connect(uri);
  const db = client.db('leaddesk');
  const now = Date.now();
  const hoursAgo = (h) => new Date(now - h * 60 * 60 * 1000);

  await db.collection('leads').insertMany([
    {
      name: 'Priya Sharma',
      email: 'priya@vermalogistics.in',
      phone: '9876543210',
      company: 'Verma Logistics',
      budget: '₹3,00,000 – ₹5,00,000',
      message: 'We need a fleet dispatch dashboard with live driver status updates and automated WhatsApp alerts.',
      status: 'qualified',
      statusHistory: [
        { status: 'new', changedAt: hoursAgo(30) },
        { status: 'contacted', changedAt: hoursAgo(20), note: 'Intro discovery call completed' },
        { status: 'qualified', changedAt: hoursAgo(4), note: 'Approved budget; proposal due Monday' },
      ],
      submissionCount: 2,
      createdAt: hoursAgo(30),
      updatedAt: hoursAgo(4),
      lastIpHash: 'seed-1',
    },
    {
      name: 'Rohan Kulkarni',
      email: 'rohan@kulkarnidigital.co.in',
      phone: '9820123456',
      company: 'Kulkarni Digital',
      budget: '₹1,00,000 – ₹3,00,000',
      message: 'Looking to rebuild our marketing site and integrate a CRM enquiry pipeline.',
      status: 'contacted',
      statusHistory: [
        { status: 'new', changedAt: hoursAgo(18) },
        { status: 'contacted', changedAt: hoursAgo(10), note: 'Sent calendar link' },
      ],
      submissionCount: 1,
      createdAt: hoursAgo(18),
      updatedAt: hoursAgo(10),
      lastIpHash: 'seed-2',
    },
    {
      name: 'Ananya Nair',
      email: 'ananya@malabarfoods.in',
      phone: '9447112233',
      company: 'Malabar Foods Pvt. Ltd.',
      budget: 'Above ₹5,00,000',
      message: 'We want a B2B distributor ordering portal supporting GST invoicing and regional pricing tiers.',
      status: 'new',
      statusHistory: [{ status: 'new', changedAt: hoursAgo(2) }],
      submissionCount: 1,
      createdAt: hoursAgo(2),
      updatedAt: hoursAgo(2),
      lastIpHash: 'seed-3',
    },
    {
      name: 'Vikram Deshmukh',
      email: 'vikram@deshmukhstudio.in',
      phone: '7798001122',
      company: '',
      budget: 'Under ₹50,000',
      message: 'Need a simple landing page for an architecture portfolio with contact form.',
      status: 'lost',
      statusHistory: [
        { status: 'new', changedAt: hoursAgo(52) },
        { status: 'lost', changedAt: hoursAgo(26), note: 'Client paused project until Q2' },
      ],
      submissionCount: 1,
      createdAt: hoursAgo(52),
      updatedAt: hoursAgo(26),
      lastIpHash: 'seed-4',
    },
    {
      name: 'Meera Iyer',
      email: 'meera@brightpath.edu.in',
      phone: '8056778899',
      company: 'BrightPath Academy',
      budget: '₹50,000 – ₹1,00,000',
      message: 'Admission enquiry tracker for counselors with CSV export and daily summary email.',
      status: 'new',
      statusHistory: [{ status: 'new', changedAt: hoursAgo(1) }],
      submissionCount: 1,
      createdAt: hoursAgo(1),
      updatedAt: hoursAgo(1),
      lastIpHash: 'seed-5',
    },
  ]);

  await db.collection('webhook_deliveries').insertOne({
    deliveryId: crypto.randomUUID(),
    leadId: 'seed-demo-lead',
    leadName: 'Priya Sharma',
    leadEmail: 'priya@vermalogistics.in',
    event: 'lead.qualified',
    target: 'https://hooks.example.com/leaddesk',
    status: 'delivered',
    attempts: 1,
    lastHttpStatus: 200,
    lastError: null,
    durationMs: 184,
    createdAt: hoursAgo(4),
  });

  await db.collection('cron_runs').insertOne({
    job: 'daily-summary',
    targetDate: new Date(now - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    totalLeads: 2,
    failedWebhooks: 0,
    ranAt: hoursAgo(6),
  });

  await client.close();

  console.log(`[dev:demo] Seeded sample leads.`);
  console.log(`[dev:demo] URL: http://localhost:${port}`);
  console.log(`[dev:demo] Demo admin password: ${adminPassword}`);
  console.log(`[dev:demo] Demo cron secret header x-cron-secret: ${cronSecret}`);

  const child = spawn('npx', ['next', 'dev', '-p', port], {
    stdio: 'inherit',
    env: {
      ...process.env,
      MONGODB_URI: uri,
      MONGODB_DB_NAME: 'leaddesk',
      ADMIN_PASSWORD: adminPassword,
      SESSION_SECRET: sessionSecret,
      CRON_SECRET: cronSecret,
    },
  });

  const cleanup = async () => {
    child.kill('SIGTERM');
    await mongod.stop();
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  child.on('exit', async (code) => {
    await mongod.stop();
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error('[dev:demo] Failed to start:', err);
  process.exit(1);
});
