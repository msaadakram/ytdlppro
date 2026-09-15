import crypto from 'node:crypto';
import { config } from '../../config/index.js';

/**
 * Single-purpose 6-digit auth codes (email verification, password reset).
 *
 * Security model:
 *  - Codes are stored as sha256(email|purpose|code) — a DB compromise does not
 *    leak usable codes, and the hash bounds offline brute force of history.
 *  - Only ONE active code per (email, purpose): issuing a new code invalidates
 *    the previous one immediately.
 *  - Failed verification attempts are counted; exceeding the budget invalidates
 *    the code to bound online brute force (10^6 space).
 *  - TTL via expires_at + Mongo TTL index (auto-cleanup, no cron needed).
 *
 * All functions take the db handle as first arg (testable without a live Mongo).
 */

const COLLECTION = 'auth_codes';

export const PURPOSES = {
  VERIFY_EMAIL: 'verify_email',
  RESET_PASSWORD: 'reset_password',
};

/** Minimum gap between two code issuances for the same (email, purpose). */
export const CODE_ISSUE_COOLDOWN_MS = 45 * 1000;

export async function ensureCodeIndexes(db) {
  const col = db.collection(COLLECTION);
  await col.createIndex({ email: 1, purpose: 1, used: 1 });
  await col.createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });
}

function ttlMs() {
  return config.authCodeTtlMinutes * 60 * 1000;
}

function maxAttempts() {
  return config.authCodeAttempts;
}

function hashCode(email, purpose, code) {
  return crypto.createHash('sha256').update(`${email}|${purpose}|${code}`).digest('hex');
}

function generateCode() {
  // 6 digits, leading zeros allowed — uniform 1,000,000 space.
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

function activeQuery(email, purpose) {
  return {
    email,
    purpose,
    used: { $ne: true },
    expires_at: { $gt: new Date() },
  };
}

/**
 * Issue a fresh code for (email, purpose), invalidating any previous active
 * code. Returns the plaintext code — send it, never store it.
 */
export async function issueCode(db, { email, purpose }) {
  const col = db.collection(COLLECTION);
  const code = generateCode();
  const now = new Date();
  await col.deleteMany({ email, purpose, used: { $ne: true } });
  await col.insertOne({
    email,
    purpose,
    code_hash: hashCode(email, purpose, code),
    attempts: 0,
    expires_at: new Date(now.getTime() + ttlMs()),
    created_at: now,
  });
  return code;
}

/**
 * Verify + consume a code. Returns { ok, reason? } where reason is one of:
 * 'not_found' | 'bad_code' | 'attempts_exceeded'.
 * Never throws on business-logic failures.
 */
export async function consumeCode(db, { email, purpose, code }) {
  const col = db.collection(COLLECTION);

  const active = await col.findOne(activeQuery(email, purpose));
  if (!active) return { ok: false, reason: 'not_found' };

  if (hashCode(email, purpose, code) !== active.code_hash) {
    // Atomic $inc (not read-then-write): parallel guesses can't both read
    // attempts=N and write back N+1, which would bypass the attempt budget.
    // (mongodb v6+ returns the document directly, or null on no match.)
    const bumped = await col.findOneAndUpdate(
      { _id: active._id, used: { $ne: true } },
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    );
    const doc = bumped && bumped._id ? bumped : bumped?.value;
    const attempts = doc?.attempts ?? (active.attempts || 0) + 1;
    if (attempts >= maxAttempts()) {
      await col.updateOne({ _id: active._id }, { $set: { used: true, used_at: new Date() } });
      return { ok: false, reason: 'attempts_exceeded' };
    }
    return { ok: false, reason: 'bad_code' };
  }

  // Consume atomically — only the first winner proceeds.
  const result = await col.updateOne(
    { _id: active._id, used: { $ne: true } },
    { $set: { used: true, used_at: new Date() } },
  );
  if (result.modifiedCount !== 1) return { ok: false, reason: 'not_found' };
  return { ok: true };
}

/**
 * Whole seconds until the next code may be issued for (email, purpose).
 * 0 means "issue now". Used to tell the user "please wait Ns" instead of
 * hammering the mail provider (frontend parses "<N>s" from the message).
 */
export async function cooldownSeconds(db, { email, purpose }) {
  const active = await db.collection(COLLECTION).findOne(activeQuery(email, purpose));
  if (!active) return 0;
  const elapsed = Date.now() - active.created_at.getTime();
  if (elapsed >= CODE_ISSUE_COOLDOWN_MS) return 0;
  return Math.ceil((CODE_ISSUE_COOLDOWN_MS - elapsed) / 1000);
}

export default { ensureCodeIndexes, issueCode, consumeCode, cooldownSeconds, PURPOSES };
