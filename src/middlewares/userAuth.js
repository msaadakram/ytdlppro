import crypto from 'node:crypto';
import { getDb } from '../db/index.js';
import { Errors, HttpError } from '../utils/HttpError.js';

/** Hash an API key for storage/lookup using sha256 (plaintext is shown only once). */
export function hashApiKey(key) {
  return crypto.createHash('sha256').update(key).digest('hex');
}

export const API_KEY_PREFIX = 'df_live_';
export const SESSION_COOKIE_NAME = 'downforge_session';

/** Generate a new full API key: df_live_<32 hex>. */
export function generateApiKey() {
  return `${API_KEY_PREFIX}${crypto.randomBytes(16).toString('hex')}`;
}

function parseCookies(req) {
  const header = req.headers?.cookie;
  if (!header) return {};
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

/** Prefer Authorization Bearer, fall back to httpOnly session cookie. */
export function extractAuthToken(req) {
  const header = req.headers?.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7);
  const cookies = parseCookies(req);
  const c = cookies[SESSION_COOKIE_NAME];
  return c ? c : null;
}

export function setSessionCookie(res, token, maxAgeSec) {
  try {
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    const maxAge = maxAgeSec ? `; Max-Age=${maxAgeSec}` : '';
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${secure}${maxAge}`,
    );
  } catch { /* cookie is best-effort; Bearer still works */ }
}

export function clearSessionCookie(res) {
  try {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}; Max-Age=0`);
  } catch { /* ignore */ }
}

/**
 * Resolve a Bearer token to a user session (UUID-based, mirrors admin auth).
 * Returns the user document shape or null.
 */
async function resolveUserSession(db, token) {
  const session = await db.collection('user_sessions').aggregate([
    { $match: { id: token, expires_at: { $gt: new Date() } } },
    {
      $lookup: {
        from: 'users',
        localField: 'user_id',
        foreignField: '_id',
        as: 'user',
      },
    },
    { $unwind: { path: '$user', preserveNullAndEmptyArrays: false } },
  ]).next();

  if (!session) return null;
  return session.user;
}

/** Resolve an API key (df_live_…) to a user. Updates last_used_at. Returns null if not found/revoked. */
async function resolveApiKey(db, key) {
  if (!key || !key.startsWith(API_KEY_PREFIX)) return null;
  const keyHash = hashApiKey(key);
  const apiKey = await db.collection('api_keys').findOne(
    { key_hash: keyHash, revoked: { $ne: true } },
  );
  if (!apiKey) return null;

  const user = await db.collection('users').findOne({ _id: apiKey.user_id });
  if (!user) return null;

  // Fire-and-forget usage bump; do not block the request on it.
  db.collection('api_keys').updateOne(
    { _id: apiKey._id },
    { $set: { last_used_at: new Date() } },
  ).catch(() => {});

  return user;
}

function publicUserShape(user) {
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    first_name: user.first_name || null,
    last_name: user.last_name || null,
    plan: user.plan || 'free',
    plan_expires_at: user.plan_expires_at || null,
    avatar_url: user.avatar_url || null,
    provider: user.provider || (user.google_id ? 'google' : 'local'),
    google_id: user.google_id || null,
    email_verified: user.email_verified ?? null,
    has_password: Boolean(user.password_hash),
    notifications: user.notifications || null,
    created_at: user.created_at || null,
  };
}

/** Strict user auth — rejects 401 if no valid user token (Bearer or httpOnly cookie). */
export async function requireUser(req, _res, next) {
  const token = extractAuthToken(req);
  if (!token) {
    return next(Errors.Unauthorized('Authentication required'));
  }

  try {
    const db = getDb();
    let user = null;

    if (!token.startsWith(API_KEY_PREFIX)) {
      user = await resolveUserSession(db, token);
    } else {
      user = await resolveApiKey(db, token);
    }

    if (!user) {
      return next(Errors.Unauthorized('Invalid or expired session'));
    }

    // Defense in depth: a token belonging to an unverified account must not
    // access protected routes (register no longer issues sessions for them,
    // but stale/legacy tokens may exist).
    if (user.email_verified === false) {
      return next(new HttpError(401, 'EMAIL_NOT_VERIFIED', 'Please verify your email address first.'));
    }

    // Banned/deleted-by-admin accounts lose API access immediately, even with
    // a still-valid token (disabling also wipes their sessions).
    if (user.disabled === true) {
      return next(new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been disabled. Contact support.'));
    }

    req.user = publicUserShape(user);
    req.authMethod = token.startsWith(API_KEY_PREFIX) ? 'api_key' : 'session';
    next();
  } catch (err) {
    next(err);
  }
}

/** Optional auth — attaches req.user when a valid token/key is present, else req.user = null and continues. */
export async function optionalAuth(req, _res, next) {
  const token = extractAuthToken(req);
  const header = req.headers.authorization;
  if (!token) {
    req.user = null;
    req.authMethod = 'anonymous';
    return next();
  }

  try {
    const db = getDb();
    let user = null;
    if (token.startsWith(API_KEY_PREFIX)) {
      user = await resolveApiKey(db, token);
    } else {
      user = await resolveUserSession(db, token);
    }
    // Disabled accounts are rejected outright — degrading them to anonymous
    // would let a ban be bypassed via the IP limiters on platform routes.
    if (user?.disabled === true) {
      return next(new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been disabled. Contact support.'));
    }
    req.user = user ? publicUserShape(user) : null;
    req.authMethod = user ? (token.startsWith(API_KEY_PREFIX) ? 'api_key' : 'session') : 'anonymous';
    next();
  } catch (err) {
    // Fail closed when the caller presented credentials: a DB outage must
    // not silently downgrade an authenticated request to anonymous (that
    // would bypass per-user quota and attribution). No token → anonymous.
    if (token) {
      return next(new HttpError(503, 'AUTH_UNAVAILABLE', 'Authentication service is temporarily unavailable. Try again shortly.'));
    }
    req.user = null;
    req.authMethod = 'anonymous';
    next();
  }
}
