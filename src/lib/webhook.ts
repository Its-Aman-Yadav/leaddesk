import crypto from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { toIsoString } from './db';
import type { LeadDTO, WebhookDeliveryDocument, WebhookDeliveryDTO } from './types';

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 400;
const REQUEST_TIMEOUT_MS = 5000;

export interface WebhookOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  webhookUrl?: string;
  webhookSecret?: string;
}

/**
 * Validates that the configured webhook URL uses https (or http only on loopback for dev/tests).
 */
export function parseWebhookUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  const isLoopback =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '::1';

  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && isLoopback) return url;
  throw new Error('QUALIFIED_WEBHOOK_URL must use https:// (http:// is allowed only for localhost).');
}

function sanitizeTargetLabel(url: URL): string {
  // Omit query strings/fragments so tokens placed in query params never land in admin logs.
  return `${url.origin}${url.pathname}`;
}

export function signWebhookBody(body: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function mapWebhookDeliveryDoc(
  id: string,
  doc: Partial<WebhookDeliveryDocument>
): WebhookDeliveryDTO {
  return {
    id,
    deliveryId: doc.deliveryId ?? id,
    leadId: doc.leadId ?? '',
    leadName: doc.leadName ?? '',
    leadEmail: doc.leadEmail ?? '',
    event: 'lead.qualified',
    target: doc.target ?? '',
    status: doc.status ?? 'failed',
    attempts: doc.attempts ?? 0,
    lastHttpStatus: doc.lastHttpStatus ?? null,
    lastError: doc.lastError ?? null,
    durationMs: doc.durationMs ?? 0,
    createdAt: toIsoString(doc.createdAt),
  };
}

/**
 * Sends a POST JSON webhook when a lead becomes "qualified", with exponential backoff retries
 * for timeouts, network failures, 408, 429, and 5xx responses.
 * Always writes a delivery record to Firestore `webhook_deliveries` so operators can spot failures in /admin.
 */
export async function sendQualifiedWebhook(
  db: Firestore,
  lead: LeadDTO,
  options: WebhookOptions = {}
): Promise<WebhookDeliveryDTO> {
  const rawUrl = (options.webhookUrl ?? process.env.QUALIFIED_WEBHOOK_URL ?? '').trim();
  const secret = (options.webhookSecret ?? process.env.WEBHOOK_SECRET ?? '').trim();
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const fetchFn = options.fetchImpl ?? fetch;

  const deliveryId = crypto.randomUUID();
  const startedAt = Date.now();
  const collection = db.collection('webhook_deliveries');

  if (!rawUrl) {
    const entry: WebhookDeliveryDocument = {
      deliveryId,
      leadId: lead.id,
      leadName: lead.name,
      leadEmail: lead.email,
      event: 'lead.qualified',
      target: 'Not configured',
      status: 'skipped',
      attempts: 0,
      lastHttpStatus: null,
      lastError: 'QUALIFIED_WEBHOOK_URL environment variable is empty.',
      durationMs: 0,
      createdAt: Timestamp.now(),
    };
    const ref = await collection.add(entry);
    return mapWebhookDeliveryDoc(ref.id, entry);
  }

  let parsedUrl: URL;
  try {
    parsedUrl = parseWebhookUrl(rawUrl);
  } catch (err) {
    const entry: WebhookDeliveryDocument = {
      deliveryId,
      leadId: lead.id,
      leadName: lead.name,
      leadEmail: lead.email,
      event: 'lead.qualified',
      target: 'Invalid URL',
      status: 'failed',
      attempts: 0,
      lastHttpStatus: null,
      lastError: err instanceof Error ? err.message : 'Invalid webhook URL.',
      durationMs: Date.now() - startedAt,
      createdAt: Timestamp.now(),
    };
    const ref = await collection.add(entry);
    return mapWebhookDeliveryDoc(ref.id, entry);
  }

  const payload = {
    event: 'lead.qualified',
    deliveryId,
    triggeredAt: new Date().toISOString(),
    lead: {
      id: lead.id,
      name: lead.name,
      email: lead.email,
      phone: lead.phone,
      company: lead.company,
      budget: lead.budget,
      message: lead.message,
      status: lead.status,
      submissionCount: lead.submissionCount,
      createdAt: lead.createdAt,
      updatedAt: lead.updatedAt,
    },
  };
  const body = JSON.stringify(payload);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'LeadDesk-Webhook/1.0',
    'X-LeadDesk-Event': 'lead.qualified',
    'X-LeadDesk-Delivery-Id': deliveryId,
  };
  if (secret) {
    headers['X-LeadDesk-Signature'] = signWebhookBody(body, secret);
  }

  let attempts = 0;
  let lastHttpStatus: number | null = null;
  let lastError: string | null = null;
  let delivered = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    attempts = attempt;
    try {
      const response = await fetchFn(parsedUrl.toString(), {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      lastHttpStatus = response.status;

      if (response.ok) {
        delivered = true;
        lastError = null;
        break;
      }

      lastError = `Webhook responded with HTTP ${response.status}.`;
      if (!isRetryableStatus(response.status)) {
        break;
      }
    } catch (err) {
      lastHttpStatus = null;
      lastError = err instanceof Error ? err.message : 'Network request failed.';
    }

    if (attempt < maxAttempts) {
      const delay = baseDelayMs * Math.pow(3, attempt - 1);
      await sleep(delay);
    }
  }

  const entry: WebhookDeliveryDocument = {
    deliveryId,
    leadId: lead.id,
    leadName: lead.name,
    leadEmail: lead.email,
    event: 'lead.qualified',
    target: sanitizeTargetLabel(parsedUrl),
    status: delivered ? 'delivered' : 'failed',
    attempts,
    lastHttpStatus,
    lastError,
    durationMs: Date.now() - startedAt,
    createdAt: Timestamp.now(),
  };

  const ref = await collection.add(entry);
  return mapWebhookDeliveryDoc(ref.id, entry);
}
