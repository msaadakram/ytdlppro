import { getDb, ObjectId } from '../db/index.js';
import { getPlan } from '../config/billing.js';
import { Errors, HttpError } from '../utils/HttpError.js';
import { logUsage } from '../core/usage.js';
import { ensureQueueRoom } from '../queue/index.js';

const KIND_RE = /\/(info|download|audio|transcribe|thumbnail)\/?$/;
const MONTH_CACHE_MS = 60_000;

const minuteWindows = new Map(); // userId -> { start, count }
const monthCache = new Map(); // userId -> { monthKey, count, at }
const anonWindows = new Map(); // ip -> { start, count } — anonymous abuse backstop

function monthStart(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function monthResetDate(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 1);
}

/** Metered requests this calendar month (all kinds). 60s cache per user. */
export async function monthlyUsage(db, userId) {
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${now.getMonth()}`;
  const cached = monthCache.get(userId);
  if (cached && cached.monthKey === monthKey && now.getTime() - cached.at < MONTH_CACHE_MS) {
    return cached.count;
  }
  const count = await db.collection('usage_events').countDocuments({
    user_id: new ObjectId(userId),
    created_at: { $gte: monthStart(now) },
  });
  if (monthCache.size > 5000) monthCache.clear();
  monthCache.set(userId, { monthKey, count, at: now.getTime() });
  return count;
}

function minuteCheck(userId, limit) {
  const now = Date.now();
  let w = minuteWindows.get(userId);
  if (!w || now - w.start >= 60_000) {
    w = { start: now, count: 0 };
    minuteWindows.set(userId, w);
  }
  if (minuteWindows.size > 10000) {
    for (const [k, v] of minuteWindows) {
      if (now - v.start >= 60_000) minuteWindows.delete(k);
    }
  }
  w.count += 1;
  return w.count <= limit;
}

function anonMinuteCheck(ip, bucket, limit) {
  const now = Date.now();
  const key = `ip:${ip || 'unknown'}:${bucket}`;
  let w = anonWindows.get(key);
  if (!w || now - w.start >= 60_000) {
    w = { start: now, count: 0 };
    anonWindows.set(key, w);
  }
  if (anonWindows.size > 10000) {
    for (const [k, v] of anonWindows) {
      if (now - v.start >= 60_000) anonWindows.delete(k);
    }
  }
  w.count += 1;
  return w.count <= limit;
}

/** Snapshot for GET /api/billing/quota. */
export async function quotaState(db, userId) {
  const user = await db.collection('users').findOne({ _id: new ObjectId(userId) });
  const plan = getPlan(user?.plan);
  const used = await monthlyUsage(db, userId);
  return {
    plan: plan.id,
    name: plan.name,
    per_minute: plan.ratePerMinute,
    monthly_quota: plan.monthlyQuota,
    used_this_month: used,
    remaining: Math.max(0, plan.monthlyQuota - used),
    resets_at: monthResetDate().toISOString(),
  };
}

/**
 * Per-plan metering for info/download/audio/transcribe.
 * Mounted per platform router (after optionalAuth, so req.user is set).
 * Anonymous users skip (IP limiters apply); quota rejections never consume
 * quota themselves. With { log:false } only enforces (used where controllers
 * already log usage with richer labels, e.g. universal auto-detect).
 */
export function metered(platform, { log = true } = {}) {
  return async (req, res, next) => {
    try {
      if (req.method !== 'POST') return next();
      // req.path loses the router mount prefix — include baseUrl so the
      // kind matcher works when mounted per-platform (e.g. /api/youtube/info).
      const fullPath = `${req.baseUrl || ''}${req.path || ''}`;
      const m = fullPath.match(KIND_RE);
      if (!m) return next();
      const kind = m[1];
      // Queue bound applies to EVERYONE (authed + anonymous) — single choke
      // point so burst anonymous jobs can't exhaust disk/RAM.
      try {
        ensureQueueRoom();
      } catch (qErr) {
        throw new HttpError(429, 'QUEUE_FULL', qErr.message);
      }
      if (!req.user) {
        // Anonymous backstop: IP rate-limits already apply at the router
        // layer, but expensive yt-dlp jobs need a tighter per-IP minute
        // budget here (info is cheap, download/audio/transcribe are not),
        // kept in separate buckets so previewing links never blocks downloads.
        const anonBucket = kind === 'info' ? 'info' : 'job';
        const anonLimit = kind === 'info' ? 30 : 10;
        if (!anonMinuteCheck(req.ip, anonBucket, anonLimit)) {
          throw new HttpError(
            429,
            'ANON_RATE_LIMIT',
            `Too many anonymous ${kind} requests — sign in for higher limits, or try again shortly.`,
          );
        }
        return next();
      }
      const plan = getPlan(req.user.plan);

      if (!minuteCheck(req.user.id, plan.ratePerMinute)) {
        throw Errors.TooMany(
          `Too many requests — your ${plan.name} plan allows ${plan.ratePerMinute}/min. Slow down and try again shortly.`,
        );
      }

      const db = getDb();
      const used = await monthlyUsage(db, req.user.id);
      if (used >= plan.monthlyQuota) {
        throw new HttpError(
          429,
          'QUOTA_EXCEEDED',
          `Monthly request limit reached (${plan.monthlyQuota.toLocaleString()} on ${plan.name}). Upgrade for a higher quota — usage resets on ${monthResetDate().toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.`,
          { plan: plan.id, quota: plan.monthlyQuota, used },
        );
      }

      // Await the usage write so the monthly count can't overshoot by a full
      // cache window under burst concurrency. Failures never block downloads.
      if (log) {
        try {
          await logUsage(req.user, kind, { platform });
        } catch {
          /* usage logging is best-effort */
        }
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
