import { MAX_REQUEST_BODY_BYTES } from './constants';

/**
 * Safely parses a JSON request body while rejecting oversized payloads and non-object JSON.
 */
export async function readJsonBody(
  req: Request
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: 400 | 413; error: string }
> {
  const contentLength = Number(req.headers.get('content-length') ?? '0');
  if (contentLength > MAX_REQUEST_BODY_BYTES) {
    return { ok: false, status: 413, error: 'Request payload is too large.' };
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return { ok: false, status: 400, error: 'Could not read request body.' };
  }

  if (Buffer.byteLength(rawText, 'utf8') > MAX_REQUEST_BODY_BYTES) {
    return { ok: false, status: 413, error: 'Request payload is too large.' };
  }

  if (!rawText.trim()) {
    return { ok: false, status: 400, error: 'Request body cannot be empty.' };
  }

  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON payload.' };
  }
}
