# LeadDesk Operations Guide (For Non-Developers)

This guide explains what LeadDesk handles automatically, how to spot a problem, and what to do before calling a developer.

## What runs automatically

| Automation | When it runs | What it does |
| --- | --- | --- |
| **Duplicate enquiry merge** | Whenever someone submits the public form | If the same email or phone number was submitted in the last 24 hours, LeadDesk updates the existing lead instead of creating a duplicate row. |
| **Spam blocker** | Whenever someone submits the public form | Silently drops bots that fill the hidden trap field, and blocks any single internet connection after 5 submissions in one hour. |
| **Qualified lead alert (Webhook)** | When staff change a lead's status to **Qualified** | Sends the lead's details automatically to the connected destination app (e.g., Slack/Zapier/CRM). If the first try fails, it retries up to 3 times automatically. |
| **Daily summary report** | Every morning at **08:30 IST** (via scheduled call to `/api/cron/daily`) | Counts yesterday's enquiries by status and budget range, plus any failed webhook alerts, and records a timestamp showing the report ran. |

---

## How to tell if something failed

Sign in at **`/admin`** and look at the **Automation Status** strip near the top of the page:

1. **Qualified lead alert failed**
   - The status bar border turns **amber** and says `Qualified webhook: 1 failed delivery(ies)` (or more).
   - You may also see a warning banner right after marking a lead **Qualified**.
   - Click **Webhook log** to see which lead failed, when it happened, and the plain error message (for example, `HTTP 500` or `fetch failed`).

2. **Qualified lead alert says "Not configured"**
   - The destination URL (`QUALIFIED_WEBHOOK_URL`) has not been entered in the hosting settings yet. Leads are still saved safely inside LeadDesk; only the automatic external alert is paused.

3. **Daily summary report did not run**
   - Look at `Daily summary: Last ran for <date>`.
   - If the date is more than **1 day old**, the morning schedule did not call LeadDesk.

4. **Customers say they cannot submit the form**
   - If a single customer tried more than 5 times in an hour, they will see a polite wait message — that is normal spam protection.
   - If everyone sees *"Service is temporarily unavailable"*, the database or server needs attention.

---

## What to do when something fails

### If a webhook alert failed
1. Click **Webhook log** in `/admin`.
2. Find the highlighted red entry and click **Retry webhook**.
   - Many failures are temporary outages in the receiving app (Slack, Zapier, Make, CRM) and succeed on retry.
3. If the retry **still fails**, check whether the receiving app (e.g., Zapier scenario or CRM endpoint) is turned **On** and accepting requests.
4. Still failing? Take a screenshot of the error line inside **Webhook log** and send it to the developer on call. **Do not delete or recreate the lead** — the lead data is already safely stored.

### If the daily summary date is stale (older than yesterday)
1. Check the scheduler dashboard (Vercel Cron / GitHub Actions / cron-job.org) to see if the daily job is paused or failed with an `Unauthorized (401)` error.
2. An `Unauthorized (401)` error usually means the `CRON_SECRET` value in the scheduler does not match the one saved in the hosting settings.
3. Message the developer to re-sync the secret header — no lead data is lost because the summary reads directly from stored enquiries.

### If the enquiry form is completely down
1. Confirm your own internet connection and refresh once.
2. Check the hosting status page (Vercel/Render) and the [Firebase Status Dashboard](https://status.firebase.google.com/) (Authentication & Cloud Firestore).
3. Notify the developer immediately (and tag your designated backup if urgent and unresolved after 4 hours, per team SOP).
