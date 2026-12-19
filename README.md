# LeadDesk

A lightweight, full-stack lead manager built with **Next.js (App Router + TypeScript)** and **MongoDB** for the Cybersync Technologies Software Development Internship assessment.

- **Live link:** `<add deployed Vercel/Render URL before submitting>`
- **GitHub repo:** `<add public repo URL or invite reviewer before submitting>`
- **Admin password:** *Sent separately in the submission email (never committed to this repository).*

## What's Included

- **Public enquiry page (`/`)**: Name, email, Indian 10-digit mobile number, optional company, budget dropdown, and message.
- **Browser + server validation**: Shared `zod` schema (`src/lib/validation.ts`) enforces rules on both the client (accessible post-interaction `:user-invalid` + ARIA sync) and `POST /api/leads` (rejects bad payloads even if the form is bypassed). Progressive HTML form fallback also works without JavaScript.
- **24-hour deduplication**: Re-submitting with the same email (case-insensitive) or normalized 10-digit phone within 24 hours updates the existing enquiry and increments `submissionCount` instead of creating a duplicate.
- **Spam protection**: Hidden honeypot field (`website`, silently dropped) **and** an atomic MongoDB-backed rate limit of **5 submissions per IP per hour** (survives serverless cold starts, returns HTTP `429` with `Retry-After`).
- **Admin dashboard (`/admin`)**: Password-protected login (`/admin/login`) using constant-time verification and HMAC-SHA256 signed `HttpOnly`, `SameSite=Lax` session cookies (`__Host-` prefixed over HTTPS). Lists leads newest first, searches by name/email/phone (regex-safe), filters by budget or status, records a timestamped history of every status change (with optional note), and exports the currently filtered list as formula-injection-safe CSV (with UTF-8 BOM so `₹` renders properly in Excel).
- **Part X3 automated operations**:
  - Outbound `POST` JSON webhook with exponential backoff retries when a lead transitions to `qualified`, plus delivery log and one-click **Retry** inside `/admin`.
  - Secret-protected `GET /api/cron/daily` endpoint returning yesterday's IST counts by status and budget, plus `cron_runs` heartbeat tracking (`vercel.json` scheduled for 08:30 IST).
  - Plain-English non-developer runbook in [`OPERATIONS.md`](./OPERATIONS.md).
- **Additional assessment docs**:
  - [`BUG_HUNT.md`](./BUG_HUNT.md) — Part 3 line-by-line bug hunt & fixed Express login handler.
  - [`PART_X.md`](./PART_X.md) — SOP-07 update (X1), recurring task automation design + flowchart (X2), and X3 summary.

## Quick Start

### Option A: With MongoDB Atlas or local MongoDB
```bash
npm install
cp .env.example .env.local   # fill in values below
npm run dev
```
Open `http://localhost:3000` (enquiry form) and `http://localhost:3000/admin` (dashboard).

### Option B: Instant local preview (no MongoDB setup required)
```bash
npm install
npm run dev:demo
```
`scripts/dev-demo.mjs` launches a temporary in-memory MongoDB server, seeds 5 sample leads, and prints the demo admin password and cron secret in your terminal. (Production and `npm run dev` always require a real `MONGODB_URI`.)

### Run checks & automated tests
```bash
npm run typecheck   # TypeScript strict check
npm test            # 14 Vitest tests against real mongodb-memory-server
npm run build       # Production Next.js build
```

## Environment Variables

See [`.env.example`](./.env.example). No real values are stored in the repo.

| Variable | Required | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | Yes | MongoDB connection string (Atlas M0 free tier or local `mongod`). |
| `MONGODB_DB_NAME` | No | Overrides database name parsed from URI (defaults to `leaddesk`). |
| `ADMIN_PASSWORD` | Yes | Password required to sign in at `/admin/login`. |
| `SESSION_SECRET` | Yes | Random 16+ char secret (32 bytes recommended) used to sign session cookies via HMAC-SHA256. |
| `RATE_LIMIT_SALT` | No | Optional separate salt for hashing IP addresses before storage (defaults to `SESSION_SECRET`). |
| `CRON_SECRET` | Yes (for X3) | Shared secret required by `GET /api/cron/daily` via `x-cron-secret` or `Authorization: Bearer`. |
| `QUALIFIED_WEBHOOK_URL` | No | HTTPS endpoint that receives `POST` JSON alerts when a lead becomes `qualified` (`http://localhost` allowed in dev/test). |
| `WEBHOOK_SECRET` | No | Optional secret used to send HMAC-SHA256 `X-LeadDesk-Signature` on outbound webhooks. |

## Code Map (for the walkthrough call)

| File | Responsibility |
| --- | --- |
| `src/lib/validation.ts` | Shared Zod schemas, Indian phone normalizer, safe regex escaper, CSV injection guard |
| `src/lib/db.ts` | Cached MongoDB client and idempotent index setup (including TTL index for `rate_limits`) |
| `src/lib/auth.ts` | Constant-time comparisons, HMAC-SHA256 session cookie signing/verification, cron header check |
| `src/lib/rate-limit.ts` | Atomic MongoDB fixed-window IP rate limiter (HMAC-hashed IPs) |
| `src/lib/webhook.ts` | Qualified webhook sender with timeout, exponential backoff retries, signature header, delivery log |
| `src/lib/dates.ts` | Exact `Asia/Kolkata` (IST, UTC+05:30) day-boundary calculations and formatting |
| `src/lib/leads.ts` | MongoDB query filters, DTO mapping, CSV formatter, daily summary aggregation pipeline |
| `src/app/api/leads/route.ts` | Public lead capture (rate limit → honeypot → validation → 24h dedupe) |
| `src/app/api/auth/login/route.ts` | Admin login with login rate limit and secure cookie |
| `src/app/api/admin/leads/route.ts` | Protected list/search/filter + operational health snapshot |
| `src/app/api/admin/leads/[id]/route.ts` | Protected status update, history append, inline qualified webhook trigger |
| `src/app/api/admin/leads/export/route.ts` | Protected filtered CSV download |
| `src/app/api/cron/daily/route.ts` | Secret-protected daily IST summary + heartbeat |
| `src/components/LeadForm.tsx` | Accessible enquiry form with post-interaction validation & ARIA sync |
| `src/components/AdminDashboard.tsx` | Responsive admin table, filters, status history dialog, webhook log & retry UI |

## Part 4 — Design Question (max 200 words)

At 50,000 leads/day (~0.6/sec average, but spiky bursts of 50–150/sec from ad campaigns, ~18M leads/year), four things break first:

1. **Unindexed regex search:** Case-insensitive substring `$regex` queries across `name`, `email`, and `phone` force full-collection scans, spiking MongoDB CPU and stalling admin searches.
2. **Unbounded CSV exports:** Loading up to 10,000 rows into serverless memory risks RAM spikes and request timeouts during concurrent downloads.
3. **Inline webhook retries:** Calling external webhooks with backoff inside `PATCH /api/admin/leads/[id]` ties up serverless execution time and silently drops alerts if the destination stays down.
4. **Write contention & connections:** Shared-tier MongoDB connection limits, the `rate_limits` collection, and unbounded `statusHistory` arrays grow hot under bursts.

**What I would change:** Replace `$regex` with **Atlas Search** or text/prefix indexes and add **cursor pagination**. Stream CSV exports (or generate them asynchronously to object storage with a signed link). Move webhooks to a **durable queue** (SQS, BullMQ, or Inngest) with exponential backoff and a dead-letter queue. Shift IP rate limiting to **Redis/Upstash** at the edge, move `statusHistory` into an indexed `lead_events` collection, add read replicas/pooling, and introduce individual staff accounts with RBAC and audit logs.

## What I'd Improve With 2 More Days

1. **Individual staff accounts & RBAC** (with bcrypt/argon2 hashes in DB, lead assignment, and per-user audit trails instead of a shared password).
2. **Durable background queue** for webhooks (Inngest / Upstash QStash / BullMQ) with dead-letter alerts to Slack/email so retries survive even long destination outages.
3. **End-to-end Playwright tests** exercising the enquiry form, honeypot, keyboard accessibility, login, filters, CSV download, and webhook retry UI in a real browser.
4. **Strict per-request nonce CSP** via Next.js middleware (removing `'unsafe-inline'` from `script-src`) plus CSRF origin checks on mutating routes.
5. **Email/WhatsApp notifications** when a new high-budget enquiry arrives or when the daily summary runs.

## AI Tool Usage

AI coding assistance (Antigravity) was used to scaffold the Next.js project structure, draft the UI components and CSS styling (applying accessible form and responsive table patterns), generate the initial Vitest test suite and `scripts/dev-demo.mjs`, and help draft the markdown documentation (`README.md`, `BUG_HUNT.md`, `OPERATIONS.md`, `PART_X.md`). Every requirement, edge case (IST boundaries, serverless rate limiting, CSV formula neutralization, constant-time auth, webhook retry rules), and code module should be reviewed locally so I can walk through any line and make live edits during the call.
