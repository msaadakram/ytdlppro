import { MongoClient, ObjectId } from 'mongodb';
import { config, ROOT_DIR } from '../config/index.js';
import logger from '../utils/logger.js';

const URI = process.env.MONGODB_URI || 'mongodb://localhost:27017';
const DB_NAME = process.env.MONGODB_DB || 'downforge';

let client;
let db;

export async function connectDb() {
  if (db) return db;

  client = new MongoClient(URI, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  db = client.db(DB_NAME);

  await db.collection('admins').createIndex({ email: 1 }, { unique: true });
  await db.collection('platform_cookies').createIndex({ platform: 1 }, { unique: true });

  // User + dashboard collections
  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  await db.collection('users').createIndex({ google_id: 1 }, { sparse: true });
  await db.collection('user_sessions').createIndex({ id: 1 }, { unique: true });
  await db.collection('user_sessions').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });
  await db.collection('api_keys').createIndex({ user_id: 1 });
  await db.collection('api_keys').createIndex({ key_hash: 1 }, { unique: true });
  await db.collection('downloads').createIndex({ user_id: 1, created_at: -1 });
  await db.collection('invoices').createIndex({ user_id: 1, created_at: -1 });
  await db.collection('usage_events').createIndex({ user_id: 1, created_at: -1 });
  await db.collection('notifications').createIndex({ user_id: 1, created_at: -1 });

  // One-time auth codes (email verification, password reset).
  // The TTL index auto-deletes expired codes — no cleanup job needed.
  await db.collection('auth_codes').createIndex({ email: 1, purpose: 1, used: 1 });
  await db.collection('auth_codes').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });

  // Bitcoin invoices (history is kept forever; expiry only flips status).
  await db.collection('btc_invoices').createIndex({ user_id: 1, created_at: -1 });
  await db.collection('btc_invoices').createIndex({ status: 1, expires_at: 1 });
  await db.collection('btc_invoices').createIndex({ user_id: 1, status: 1, expires_at: 1 });
  await db.collection('btc_invoices').createIndex({ txid: 1 }, { sparse: true });
  // One live pending invoice per user — backs the double-submit race guard.
  // Self-healing: pre-fix double-submits may have left duplicate pendings,
  // which would make a unique index throw and crash the boot loop. Dedupe
  // first (keep newest, cancel the rest), and never let this index kill boot.
  await dedupePendingInvoices(db);
  try {
    await db.collection('btc_invoices').createIndex(
      { user_id: 1, status: 1 },
      { unique: true, partialFilterExpression: { status: 'pending' } },
    );
  } catch (err) {
    logger.error({ err: err.message }, 'btc: pending-unique index failed — double-submits possible until resolved');
  }

  // Contact messages + newsletter subscribers.
  await db.collection('contact_messages').createIndex({ created_at: -1 });
  await db.collection('contact_messages').createIndex({ read: 1, created_at: -1 });
  await db.collection('contact_messages').createIndex({ fingerprint: 1 });
  await db.collection('contact_messages').createIndex({ fingerprint: 1, created_at: 1 });
  await db.collection('newsletter_subscribers').createIndex({ email: 1 }, { unique: true });

  // Admin sessions expire (24h tokens) — no manual cleanup needed.
  await db.collection('sessions').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });

  // Admin audit trail + broadcasts.
  await db.collection('admin_actions').createIndex({ created_at: -1 });
  await db.collection('broadcasts').createIndex({ created_at: -1 });

  logger.info({ uri: URI, db: DB_NAME }, 'mongodb connected');
  return db;
}

async function dedupePendingInvoices(db) {
  try {
    const groups = await db.collection('btc_invoices').aggregate([
      { $match: { status: 'pending' } },
      { $sort: { created_at: -1 } },
      { $group: { _id: '$user_id', ids: { $push: '$_id' } } },
      { $match: { 'ids.1': { $exists: true } } },
    ]).toArray();
    for (const g of groups) {
      const [, ...extra] = g.ids; // keep newest
      if (extra.length) {
        await db.collection('btc_invoices').updateMany(
          { _id: { $in: extra } },
          { $set: { status: 'cancelled' } },
        );
      }
    }
    if (groups.length) logger.info({ users: groups.length }, 'btc: deduped parallel pending invoices');
  } catch (err) {
    logger.warn({ err: err.message }, 'btc: pending dedupe failed');
  }
}

export function getDb() {
  if (!db) {
    throw new Error('Database not connected. Call connectDb() during boot.');
  }
  return db;
}

export function getClient() {
  return client;
}

export function closeDb() {
  if (client) {
    return client.close().then(() => {
      client = null;
      db = null;
    });
  }
}

export { ObjectId };
