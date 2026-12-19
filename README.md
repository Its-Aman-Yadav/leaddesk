# LeadDesk

A lightweight, full-stack lead manager built with **Next.js (App Router + TypeScript)**, **Firebase Authentication**, and **Cloud Firestore** for the Cybersync Technologies Software Development Internship assessment.

- **Live link:** `<add deployed Vercel/Render URL before submitting>`
- **GitHub repo:** [https://github.com/Its-Aman-Yadav/leaddesk](https://github.com/Its-Aman-Yadav/leaddesk)
- **Admin login:** *Sent separately in the submission email (never committed to this repository).*

## What's Included

- **Public enquiry page (`/`)**: Name, email, Indian 10-digit mobile number, optional company, budget dropdown, and message.
- **Browser + server validation**: Shared `zod` schema (`src/lib/validation.ts`) enforces rules on both the client (accessible post-interaction `:user-invalid` + ARIA sync) and `POST /api/leads` (rejects bad payloads even if the form is bypassed). Progressive HTML form fallback also works without JavaScript.
- **24-hour deduplication**: Re-submitting with the same email (case-insensitive) or normalized 10-digit phone within 24 hours updates the existing enquiry and increments `submissionCount` instead of creating a duplicate.
- **Spam protection**: Hidden honeypot field (`website`, silently dropped) **and** a Firestore transaction-backed rate limit of **5 submissions per IP per hour** (survives serverless cold starts, returns HTTP `429` with `Retry-After`).
- **Admin dashboard (`/admin`)**: Protected with **Firebase Authentication** (email + password sign-in at `/admin/login` and anti-enumeration **Forgot Password** reset flow at `/admin/forgot-password`). Firebase ID tokens are exchanged at `POST /api/auth/session` for server-verified `HttpOnly`, `SameSite=Lax` Firebase session cookies (`__Host-` prefixed over HTTPS) and gated by an `ADMIN_EMAILS` allowlist. *(Upgrades the assessment's env-password baseline so password hashing, brute-force protection, and email reset flows are delegated to Firebase Auth.)* Lists leads newest first, searches by name/email/phone, filters by budget or status, records a timestamped history of every status change (with optional note), and exports the currently filtered list as formula-injection-safe CSV (with UTF-8 BOM so `₹` renders properly in Excel).
- **Server-only Cloud Firestore security**: All reads and writes go through Next.js API routes using `firebase-admin/firestore`. [`firestore.rules`](./firestore.rules) enforces a default-deny (`allow read, write: if false;`) policy for all direct client requests, and [`firestore.indexes.json`](./firestore.indexes.json) defines the composite indexes.
- **Part X3 automated operations**:
  - Outbound `POST` JSON webhook with exponential backoff retries when a lead transitions to `qualified`, plus delivery log and one-click **Retry** inside `/admin`.
  - Secret-protected `GET /api/cron/daily` endpoint returning yesterday's IST counts by status and budget, plus `cron_runs` heartbeat tracking (`vercel.json` scheduled for 08:30 IST).
  - Plain-English non-developer runbook in [`OPERATIONS.md`](./OPERATIONS.md).
- **Additional assessment docs**:
  - [`BUG_HUNT.md`](./BUG_HUNT.md) — Part 3 line-by-line bug hunt & fixed Express login handler.
  - [`PART_X.md`](./PART_X.md) — SOP-07 update (X1), recurring task automation design + flowchart (X2), and X3 summary.

## Quick Start

```bash
npm install
cp .env.example .env.local   # fill in your Firebase values below
npm run dev
```

Open `http://localhost:3000` (enquiry form), `http://localhost:3000/admin` (dashboard), and `http://localhost:3000/admin/forgot-password` (reset flow).

### Run checks & automated tests
```bash
npm run typecheck   # TypeScript strict check
npm test            # 15 Vitest tests (validation, dedupe, rate limit, auth, CSV, webhooks, cron, security)
npm run build       # Production Next.js build
```

## Environment Variables

See [`.env.example`](./.env.example). No real secrets are committed to the repo.

| Variable | Required | Purpose |
| --- | --- | --- |
| `ADMIN_EMAILS` | Yes | Comma-separated allowlist of Firebase email addresses permitted to enter `/admin` (fails closed if empty). |
| `FIREBASE_REQUIRE_VERIFIED_EMAIL` | No | Set to `true` to require verified Firebase email addresses before creating an admin session (default `false` so console-created test users work immediately). |
| `FIREBASE_PROJECT_ID` | Yes | Firebase project ID for `firebase-admin` (Auth + Cloud Firestore). |
| `FIREBASE_CLIENT_EMAIL` | Yes | Service account email from Firebase Console → Project settings → Service accounts. |
| `FIREBASE_PRIVATE_KEY` | Yes | Service account private key (escaped `\n` sequences are automatically restored). |
| `FIRESTORE_DATABASE_ID` | No | Named Cloud Firestore database ID (defaults to `(default)`). |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Yes | Firebase Web SDK API key (for client sign-in & Forgot Password email). |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Yes | Firebase Web SDK auth domain (e.g. `<project>.firebaseapp.com`). |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Yes | Firebase Web SDK project ID. |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Yes | Firebase Web SDK app ID. |
| `NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST` | No | Local Firebase Auth Emulator host (dev only, e.g. `127.0.0.1:9099`). |
| `FIREBASE_AUTH_EMULATOR_HOST` | No | Server-side Firebase Auth Emulator host (dev/tests only). |
| `FIRESTORE_EMULATOR_HOST` | No | Server-side Firestore Emulator host (dev/tests only). |
| `RATE_LIMIT_SALT` | Yes | Random 32+ char secret for HMAC-hashing IP addresses before storing rate-limit buckets. |
| `CRON_SECRET` | Yes (for X3) | Shared secret required by `GET /api/cron/daily` via `x-cron-secret` or `Authorization: Bearer`. |
| `QUALIFIED_WEBHOOK_URL` | No | HTTPS endpoint that receives `POST` JSON alerts when a lead becomes `qualified` (`http://localhost` allowed in dev/test). |
| `WEBHOOK_SECRET` | No | Optional secret used to send HMAC-SHA256 `X-LeadDesk-Signature` on outbound webhooks. |

### Firebase Setup Checklist
1. Create a Firebase project at [console.firebase.google.com](https://console.firebase.google.com) (using `leadesk-assessment` or your own).
2. Enable **Authentication → Sign-in method → Email/Password**, and create a test admin user under **Authentication → Users**. Put that email in `ADMIN_EMAILS`.
3. Enable **Firestore Database** and deploy rules + composite indexes:
   ```bash
   npx -y firebase-tools@latest deploy --only auth,firestore:rules,firestore:indexes
   ```
   *(Optionally enable a Firestore TTL policy on `rate_limits.expiresAt` in Firebase Console so expired rate-limit buckets auto-delete.)*
4. Add your deployed hostname (e.g. `your-app.vercel.app`, **without** `https://` or port) under **Authentication → Settings → Authorized domains**.
5. Copy the Web App config into `NEXT_PUBLIC_FIREBASE_*` and generate a Service Account key for `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`.

## Code Map (for the walkthrough call)

| File | Responsibility |
| --- | --- |
| `src/lib/validation.ts` | Shared Zod schemas, Indian phone normalizer, safe regex escaper, CSV injection guard |
| `src/lib/firebase-client.ts` | Lazy Firebase Web SDK initializer (email/password sign-in, Forgot Password, optional emulator) |
| `src/lib/firebase-admin.ts` | Shared Firebase Admin App singleton (Auth + Firestore) and `ADMIN_EMAILS` allowlist check |
| `src/lib/db.ts` | Cached Cloud Firestore Admin instance and `Timestamp` / `Date` helpers |
| `src/lib/auth.ts` | Firebase session cookie verification (`verifySessionCookie`), hardened `__Host-` cookie helpers, constant-time cron check |
| `src/lib/rate-limit.ts` | Transactional Cloud Firestore fixed-window IP rate limiter (HMAC-hashed IPs) |
| `src/lib/webhook.ts` | Qualified webhook sender with timeout, exponential backoff retries, signature header, delivery log |
| `src/lib/dates.ts` | Exact `Asia/Kolkata` (IST, UTC+05:30) day-boundary calculations and formatting |
| `src/lib/leads.ts` | Firestore query filters, `count()` aggregations, CSV formatter, daily summary rollup |
| `src/app/api/leads/route.ts` | Public lead capture (rate limit → honeypot → validation → 24h email/phone dedupe) |
| `src/app/api/auth/session/route.ts` | Exchanges verified Firebase ID tokens for `HttpOnly` Firebase session cookies |
| `src/app/admin/forgot-password/page.tsx` | Anti-enumeration Forgot Password page using Firebase `sendPasswordResetEmail` |
| `src/app/api/admin/leads/route.ts` | Protected list/search/filter + operational health snapshot |
| `src/app/api/admin/leads/[id]/route.ts` | Protected transactional status update, history append, inline qualified webhook trigger |
| `src/app/api/admin/leads/export/route.ts` | Protected filtered CSV download |
| `src/app/api/cron/daily/route.ts` | Secret-protected daily IST summary + heartbeat |
| `src/components/LeadForm.tsx` | Accessible enquiry form with post-interaction validation & ARIA sync |
| `src/components/AdminDashboard.tsx` | Responsive admin table, filters, status history dialog, webhook log & retry UI |
| `firestore.rules` | Default-deny client Security Rules (all access mediated by server Admin SDK) |
| `firestore.indexes.json` | Composite indexes for dedupe, filtering, and daily cron queries |

## Part 4 — Design Question (max 200 words)

At 50,000 leads/day (~0.6/sec average, bursts of 50–150/sec from ad campaigns, ~18M leads/year), four things break first:

1. **In-app substring search & read costs:** Firestore lacks native infix/OR search, so fetching up to 1,000–10,000 docs to filter `name`, `email`, and `phone` in Node wastes read quota, memory, and latency.
2. **Unbounded CSV exports:** Loading 10,000 documents into serverless RAM risks timeouts during concurrent downloads.
3. **Inline webhook retries:** Calling external webhooks with backoff inside `PATCH /api/admin/leads/[id]` ties up serverless execution time and drops alerts if a destination stays down.
4. **Hot documents & unbounded arrays:** Single-field `rate_limits` bursts, growing `statusHistory` arrays (1 MB Firestore doc limit), and scanning a whole day's leads in `/api/cron/daily` increase read/write contention.

**What I would change:** Index leads into **Typesense/Algolia** for instant search and add **cursor pagination**. Stream CSV exports (or generate asynchronously to Cloud Storage with a signed link). Move webhooks to a **durable queue** (Cloud Tasks, Pub/Sub, or Inngest) with exponential backoff and a dead-letter queue. Shift IP rate limiting to **Redis/Upstash** at the edge, move `statusHistory` into a `status_events` subcollection, maintain sharded daily counters, and add per-staff RBAC audit logs.

## What I'd Improve With 2 More Days

1. **Full Firestore Emulator E2E & Playwright suite** testing real composite indexes, security rules, Forgot Password, and responsive UI in a real browser.
2. **Durable background queue** for webhooks (Cloud Tasks / Inngest / Upstash QStash) with dead-letter alerts to Slack/email.
3. **Dedicated search index** (Typesense/Algolia) so substring search never pulls extra Firestore reads.
4. **Role-based staff accounts & per-user audit trails** (custom Firebase claims for `admin` vs `sales`, lead assignment, and `revokeRefreshTokens` on password reset).
5. **Strict per-request nonce CSP** via Next.js middleware (removing `'unsafe-inline'` from `script-src`) plus CSRF origin checks on mutating routes.

## AI Tool Usage

AI coding assistance (Antigravity) was used to scaffold the Next.js project structure, migrate auth and persistence from the initial prototype to Firebase Authentication + Cloud Firestore, style the UI (accessible forms, responsive table, Apple-inspired minimalist chrome), write `tests/api.test.ts` + `tests/helpers/fake-firestore.ts`, author `firestore.rules` (via specialist rules workflow), and draft the markdown docs (`README.md`, `BUG_HUNT.md`, `OPERATIONS.md`, `PART_X.md`). Every requirement, edge case (IST boundaries, transactional rate limiting, CSV formula neutralization, webhook retry rules, and default-deny Firestore rules) should be reviewed locally so I can explain any line and make live edits on the call.
