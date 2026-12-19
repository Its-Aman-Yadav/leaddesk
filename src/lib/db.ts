import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { getFirebaseAdminApp } from './firebase-admin';

const globalForFirestore = globalThis as typeof globalThis & {
  __leaddeskFirestore?: Firestore;
  __leaddeskFirestoreSettingsApplied?: boolean;
};

/**
 * Returns the cached Cloud Firestore Admin instance (shared across warm serverless invocations).
 * Supports an optional FIRESTORE_DATABASE_ID (defaults to "(default)").
 */
export function getDb(): Firestore {
  if (!globalForFirestore.__leaddeskFirestore) {
    const app = getFirebaseAdminApp();
    const databaseId = process.env.FIRESTORE_DATABASE_ID?.trim();
    const db = databaseId && databaseId !== '(default)'
      ? getFirestore(app, databaseId)
      : getFirestore(app);

    if (!globalForFirestore.__leaddeskFirestoreSettingsApplied) {
      db.settings({ ignoreUndefinedProperties: true });
      globalForFirestore.__leaddeskFirestoreSettingsApplied = true;
    }

    globalForFirestore.__leaddeskFirestore = db;
  }
  return globalForFirestore.__leaddeskFirestore;
}

/**
 * Converts a Firestore Timestamp, Date, or ISO string to an ISO-8601 UTC string.
 */
export function toIsoString(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date(0).toISOString();
}

/**
 * Converts a Firestore Timestamp, Date, or ISO string to a JS Date.
 */
export function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') return new Date(value);
  return new Date(0);
}
