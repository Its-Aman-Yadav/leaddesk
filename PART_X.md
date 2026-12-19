# Part X — Automated Operations

## X1. SOP-07 Daily End-of-Day Update

Posted at **18:30 IST** as a **single message** in the team channel in the exact required format (edit items/hours to match your actual day before sending; if blocked for >4 hours, also tag your **backup**, not the founder):

```text
Done: Built LeadDesk enquiry form, Cloud Firestore dedupe & rate limiting; Added Firebase Auth + Forgot Password admin dashboard with status history, CSV export & webhooks; Wrote 14 automated tests plus Bug Hunt & Operations docs | Blocked: none | Next: Deploy to Vercel, enable Firestore + Auth rules, and run live smoke checks | Hours: 8.5
```

> **Note on escalation rule:** `Blocked` is `none`, so no backup tag is required. If deployment or Atlas access ever stayed blocked for more than 4 hours, append `@<backup-handle>` (never the founder).

---

## X2. Automating a Recurring Role Task

**Chosen task:** Weekly **CI/Build Health, Dependency Audit & Stale PR Triage Digest** (every Monday morning for the Software Development team).

### Overview
- **Trigger:** Scheduled cron every **Monday at 09:00 IST** (via GitHub Actions `schedule` or n8n/Zapier Cron).
- **Tools:** GitHub Actions / n8n (or Zapier), GitHub REST API, `npm audit`, Google Sheets (weekly trend log), Slack/Email (team digest), optional AI summarizer step (Claude/Gemini API) to group dependency advisories into plain-English priority bullets.

### Ordered Steps
1. **Schedule triggers** the workflow at Monday 09:00 IST.
2. **Fetch repo signals** from the GitHub API: failed CI runs from the past 7 days, open PRs untouched for >3 days, and open `bug` issues without an assignee.
3. **Run `npm audit --json`** on the default branch to pull high/critical dependency vulnerabilities.
4. **Summarize & classify** via a small script (plus optional AI step) into three buckets: *Fix today* (CI broken / critical vuln), *Review soon* (stale PRs >3 days), and *Track* (moderate/low advisories).
5. **Append one summary row** (date, failed CI count, stale PR count, high/critical vuln count) to a **Google Sheet** so the team can see week-over-week trends.
6. **Post one concise message** to `#eng-updates` on Slack (and email if CI has been red for >24 hours) linking directly to each PR/run.
7. **Ping a dead-man's-switch heartbeat** (e.g., Healthchecks.io) once step 6 returns HTTP `200`.

### Flowchart

```mermaid
flowchart TD
    A["Trigger: Monday 09:00 IST (Cron)"] --> B["Fetch 7d failed CI runs, stale PRs (>3d) & unassigned bugs"]
    B --> C["Run npm audit --json"]
    C --> D["Classify into Fix Today / Review Soon / Track"]
    D --> E["Append weekly trend row to Google Sheet"]
    E --> F["Post single digest message to #eng-updates"]
    F --> G["Ping Healthchecks.io heartbeat"]
    G --> H{"Heartbeat received by 09:30 IST?"}
    H -- "Yes" --> I["Done: Engineer reviews top 3 items"]
    H -- "No" --> J["Alert engineering backup via email/Slack"]
```

### Plain-text numbered flow (for email clients)
1. Monday 09:00 IST trigger starts the job.
2. Pull failed CI runs, stale PRs, unassigned bugs, and `npm audit` findings.
3. Group findings by severity and age.
4. Log metrics row to Google Sheets.
5. Post one digest message to Slack (or email).
6. Ping heartbeat URL; if silent past 09:30 IST, alert the engineering backup.

### What a human still checks
- Whether a flagged `npm audit` advisory is actually reachable in production (avoiding blind `npm audit fix --force` breaking upgrades).
- Whether a stale PR is genuinely abandoned or intentionally waiting on a product decision.
- Final merge/close decisions — the automation **never** auto-merges code or closes issues.

### How you would know if the automation broke
- **Dead-man's switch:** Healthchecks.io expects the heartbeat every Monday by 09:30 IST; if missed (expired GitHub token, Slack webhook rotated, or script crash), it sends an immediate failure email/Slack alert to the developer backup.
- **Google Sheet gap:** A missing Monday row is immediately visible alongside previous weeks.
- **CI failure email:** GitHub Actions automatically notifies the repo owner if the workflow exits non-zero.

---

## X3. Implemented in LeadDesk

1. **Qualified webhook with retries (`src/lib/webhook.ts`)**
   - Fires automatically when `PATCH /api/admin/leads/[id]` transitions a lead's status **to `qualified`**.
   - Sends JSON payload (`event`, `deliveryId`, `triggeredAt`, `lead`) via `POST` to `QUALIFIED_WEBHOOK_URL`.
   - Adds optional HMAC-SHA256 signature header (`X-LeadDesk-Signature: sha256=...`) when `WEBHOOK_SECRET` is configured.
   - Retries up to **3 attempts** with exponential backoff (`400ms`, `1200ms`) on timeouts (`5s`), network errors, `408`, `429`, and `5xx` responses; skips retries on permanent `4xx` responses.
   - Writes every outcome (`delivered`, `failed`, `skipped`) to `webhook_deliveries` in Cloud Firestore (stripping URL query tokens) and surfaces them in `/admin` with a one-click **Retry webhook** button.

2. **Daily summary endpoint (`GET /api/cron/daily`)**
   - Protected by secret header: accepts `x-cron-secret: <CRON_SECRET>` or `Authorization: Bearer <CRON_SECRET>` (for native Vercel Cron compatibility), checked via SHA-256 + `crypto.timingSafeEqual`.
   - Defaults to **yesterday's IST calendar day** (`Asia/Kolkata`, UTC+05:30). Also supports optional `?date=YYYY-MM-DD` for testing or backfills.
   - Returns JSON containing `total`, `byStatus` (all 4 statuses zero-filled), `byBudget` (all 6 tiers zero-filled), and `failedWebhooks`.
   - Records a heartbeat in `cron_runs`, displayed in the `/admin` Automation Status strip.
   - Scheduled in `vercel.json` at `0 3 * * *` UTC (`08:30 IST`).

   Example request:
   ```bash
   curl -H "x-cron-secret: $CRON_SECRET" https://<your-app>/api/cron/daily
   ```

3. **Non-developer runbook (`OPERATIONS.md`)**
   - Plain-English guide covering what runs automatically, how to spot failures in `/admin`, and step-by-step recovery actions before escalating.
