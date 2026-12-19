import { MongoClient, type Db } from 'mongodb';

interface CachedMongo {
  client: MongoClient | null;
  db: Db | null;
  promise: Promise<{ client: MongoClient; db: Db }> | null;
  uri: string | null;
  indexesReady: boolean;
}

const globalForMongo = globalThis as typeof globalThis & {
  __leaddeskMongo?: CachedMongo;
};

const cache: CachedMongo = (globalForMongo.__leaddeskMongo ??= {
  client: null,
  db: null,
  promise: null,
  uri: null,
  indexesReady: false,
});

function getDatabaseName(uri: string): string {
  if (process.env.MONGODB_DB_NAME?.trim()) {
    return process.env.MONGODB_DB_NAME.trim();
  }
  try {
    const parsed = new URL(uri);
    const dbFromPath = parsed.pathname.replace(/^\//, '').trim();
    if (dbFromPath) return dbFromPath;
  } catch {
    // Fallback if URI cannot be parsed by standard URL constructor
  }
  return 'leaddesk';
}

export async function ensureIndexes(db: Db): Promise<void> {
  await Promise.all([
    db.collection('leads').createIndex({ createdAt: -1 }),
    db.collection('leads').createIndex({ email: 1, updatedAt: -1 }),
    db.collection('leads').createIndex({ phone: 1, updatedAt: -1 }),
    db.collection('leads').createIndex({ budget: 1, createdAt: -1 }),
    db.collection('leads').createIndex({ status: 1, createdAt: -1 }),
    db
      .collection('rate_limits')
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('webhook_deliveries').createIndex({ createdAt: -1 }),
    db.collection('webhook_deliveries').createIndex({ leadId: 1, createdAt: -1 }),
    db.collection('cron_runs').createIndex({ ranAt: -1 }),
  ]);
}

/**
 * Returns a cached MongoDB Db instance (safe across Next.js hot reloads and warm serverless invocations).
 * Fails loudly when MONGODB_URI is not configured so production never silently falls back to ephemeral memory.
 */
export async function getDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error('MONGODB_URI environment variable is not configured.');
  }

  // Reconnect if test suite swapped the URI.
  if (cache.db && cache.uri === uri) {
    if (!cache.indexesReady) {
      await ensureIndexes(cache.db);
      cache.indexesReady = true;
    }
    return cache.db;
  }

  if (cache.client && cache.uri !== uri) {
    await cache.client.close();
    cache.client = null;
    cache.db = null;
    cache.promise = null;
    cache.indexesReady = false;
  }

  if (!cache.promise) {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
    });
    cache.uri = uri;
    cache.promise = client.connect().then(async (connected) => {
      const db = connected.db(getDatabaseName(uri));
      await ensureIndexes(db);
      cache.client = connected;
      cache.db = db;
      cache.indexesReady = true;
      return { client: connected, db };
    });
  }

  try {
    const { db } = await cache.promise;
    return db;
  } catch (err) {
    cache.promise = null;
    cache.client = null;
    cache.db = null;
    cache.uri = null;
    cache.indexesReady = false;
    throw err;
  }
}

/**
 * Closes and clears the cached MongoDB connection (used by automated tests on teardown).
 */
export async function closeDb(): Promise<void> {
  if (cache.client) {
    await cache.client.close();
  }
  cache.client = null;
  cache.db = null;
  cache.promise = null;
  cache.uri = null;
  cache.indexesReady = false;
}
