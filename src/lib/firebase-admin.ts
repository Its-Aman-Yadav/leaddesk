import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';

function getPrivateKey(): string | undefined {
  const raw = process.env.FIREBASE_PRIVATE_KEY;
  if (!raw) return undefined;
  return raw.replace(/\\n/g, '\n');
}

export function isFirebaseAdminConfigured(): boolean {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  if (!projectId) return false;
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim()) return true;
  return Boolean(process.env.FIREBASE_CLIENT_EMAIL?.trim() && getPrivateKey());
}

/**
 * Returns the lazily initialized Firebase Admin Auth instance.
 * Supports service-account env vars (production) or FIREBASE_AUTH_EMULATOR_HOST (local tests/dev).
 */
export function getFirebaseAdminAuth(): Auth {
  if (!isFirebaseAdminConfigured()) {
    throw new Error(
      'Firebase Admin is not configured. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY.'
    );
  }

  let app: App;
  if (getApps().length > 0) {
    app = getApp();
  } else if (process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim()) {
    app = initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID!.trim() });
  } else {
    app = initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID!.trim(),
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL!.trim(),
        privateKey: getPrivateKey()!,
      }),
    });
  }

  return getAuth(app);
}

/**
 * Parses ADMIN_EMAILS (comma-separated allowlist). Fails closed when unset/empty
 * so arbitrary Firebase users can never access /admin.
 */
export function getAllowedAdminEmails(): string[] {
  const raw = process.env.ADMIN_EMAILS?.trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdminEmailAllowed(email: string | undefined | null): boolean {
  if (!email) return false;
  const allowlist = getAllowedAdminEmails();
  if (allowlist.length === 0) return false;
  return allowlist.includes(email.trim().toLowerCase());
}

export function isEmailVerificationRequired(): boolean {
  return process.env.FIREBASE_REQUIRE_VERIFIED_EMAIL?.trim().toLowerCase() === 'true';
}
