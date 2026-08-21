import crypto from 'node:crypto';
import { getDb, ObjectId } from '../../db/index.js';
import { hashPassword, verifyPassword } from '../../db/seed.js';
import { config } from '../../config/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';
import { verifyGoogleIdToken } from '../../utils/googleAuth.js';
import logger from '../../utils/logger.js';

function generateToken() {
  return crypto.randomUUID();
}

function sessionTtl() {
  return config.userSessionTtlHours * 60 * 60 * 1000;
}

function defaultNotifications() {
  return {
    email_completed: true,
    weekly_summary: true,
    product_updates: false,
    billing_reminders: true,
  };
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
    email_verified: user.email_verified ?? true,
    notifications: user.notifications || defaultNotifications(),
    created_at: user.created_at || null,
  };
}

async function issueSession(db, user) {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + sessionTtl());
  await db.collection('user_sessions').insertOne({
    id: token,
    user_id: user._id,
    expires_at: expiresAt,
    created_at: new Date(),
  });
  return { token, expiresAt };
}

export const register = wrapAsync(async (req, res) => {
  const { first_name, last_name, email, password } = req.validated;
  const db = getDb();

  const existing = await db.collection('users').findOne({ email: email.toLowerCase() });
  if (existing) throw Errors.Conflict('An account with that email already exists');

  const now = new Date();
  const name = `${first_name} ${last_name}`.trim();
  const insert = await db.collection('users').insertOne({
    email: email.toLowerCase(),
    password_hash: hashPassword(password),
    name,
    first_name,
    last_name,
    plan: 'free',
    plan_expires_at: null,
    stripe_customer_id: null,
    notifications: defaultNotifications(),
    created_at: now,
    updated_at: now,
  });

  const user = await db.collection('users').findOne({ _id: insert.insertedId });
  const { token, expiresAt } = await issueSession(db, user);

  res.status(201).json({
    success: true,
    data: {
      token,
      expires_at: expiresAt,
      user: publicUserShape(user),
    },
  });
});

export const login = wrapAsync(async (req, res) => {
  const { email, password } = req.validated;
  const db = getDb();

  const user = await db.collection('users').findOne({ email: email.toLowerCase() });
  if (!user) throw Errors.Unauthorized('Invalid email or password');
  if (!user.password_hash) {
    throw Errors.Unauthorized('This account uses Google Sign-In. Please sign in with Google or set a password in account settings.');
  }
  if (!verifyPassword(password, user.password_hash)) {
    throw Errors.Unauthorized('Invalid email or password');
  }

  const { token, expiresAt } = await issueSession(db, user);

  res.json({
    success: true,
    data: {
      token,
      expires_at: expiresAt,
      user: publicUserShape(user),
    },
  });
});

export const logout = wrapAsync(async (req, res) => {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const token = header.slice(7);
    await getDb().collection('user_sessions').deleteOne({ id: token });
  }
  res.json({ success: true, data: { message: 'Logged out' } });
});

export const getMe = wrapAsync(async (req, res) => {
  res.json({ success: true, data: { user: req.user } });
});

export const changePassword = wrapAsync(async (req, res) => {
  const { currentPassword, newPassword } = req.validated;
  const db = getDb();

  const user = await db.collection('users').findOne({ _id: new ObjectId(req.user.id) });
  if (!user) throw Errors.Unauthorized('Authentication required');

  // Google-only accounts may not have a password yet — allow setting without current check
  if (user.password_hash) {
    if (!currentPassword) {
      throw Errors.BadRequest('Current password is required');
    }
    if (!verifyPassword(currentPassword, user.password_hash)) {
      throw Errors.BadRequest('Current password is incorrect');
    }
  } else {
    // For Google-only users, currentPassword is ignored but we still require newPassword validation via schema
    logger.info({ userId: user._id.toString() }, 'setting initial password for google user');
  }

  const updateSet = { password_hash: hashPassword(newPassword), updated_at: new Date() };
  // If Google-only user sets a password, mark provider as linked
  if (!user.password_hash && user.provider === 'google') {
    updateSet.provider = 'both';
  }
  await db.collection('users').updateOne(
    { _id: user._id },
    { $set: updateSet },
  );

  // Invalidate all other sessions for this user (keep the current one).
  const currentToken = req.headers.authorization?.slice(7);
  await db.collection('user_sessions').deleteMany({
    user_id: user._id,
    ...(currentToken ? { id: { $ne: currentToken } } : {}),
  });

  res.json({ success: true, data: { message: 'Password changed' } });
});

/**
 * Google OAuth — verify id_token, find or create user, issue session.
 * Handles both sign-in and sign-up via Google. Idempotent.
 */
export const googleAuth = wrapAsync(async (req, res) => {
  const { id_token } = req.validated;
  const db = getDb();

  let payload;
  try {
    payload = await verifyGoogleIdToken(id_token);
  } catch (err) {
    // Map verification errors to HttpError
    if (err.statusCode) {
      throw new Errors.Unauthorized(err.message);
    }
    throw err;
  }

  const { email, given_name, family_name, name, picture, sub } = payload;
  const normalizedEmail = email.toLowerCase();

  // Try to find by google_id first, then by email
  let user = await db.collection('users').findOne({ google_id: sub });
  if (!user) {
    user = await db.collection('users').findOne({ email: normalizedEmail });
  }

  const now = new Date();

  if (user) {
    // Link Google account if not already linked
    const updates = { updated_at: now };
    let needsUpdate = false;

    if (!user.google_id) {
      updates.google_id = sub;
      needsUpdate = true;
    }
    if (!user.avatar_url && picture) {
      updates.avatar_url = picture;
      needsUpdate = true;
    }
    if (picture && user.avatar_url !== picture) {
      // Keep avatar in sync (optional — lightweight)
      updates.avatar_url = picture;
      needsUpdate = true;
    }
    // Ensure provider reflects linked state
    if (!user.provider) {
      updates.provider = user.password_hash ? 'both' : 'google';
      needsUpdate = true;
    } else if (user.provider === 'local' && user.google_id) {
      updates.provider = 'both';
      needsUpdate = true;
    } else if (user.provider === 'google' && user.password_hash) {
      updates.provider = 'both';
      needsUpdate = true;
    }

    // Backfill names if missing
    if (!user.first_name && given_name) { updates.first_name = given_name; needsUpdate = true; }
    if (!user.last_name && family_name) { updates.last_name = family_name; needsUpdate = true; }
    if (!user.name && name) { updates.name = name; needsUpdate = true; }
    if (user.email_verified === undefined) { updates.email_verified = true; needsUpdate = true; }

    if (needsUpdate) {
      await db.collection('users').updateOne({ _id: user._id }, { $set: updates });
      user = await db.collection('users').findOne({ _id: user._id });
    }
  } else {
    // Create new Google user
    const first_name = given_name || name?.split(' ')[0] || '';
    const last_name = family_name || name?.split(' ').slice(1).join(' ') || '';
    const displayName = (name || `${first_name} ${last_name}`.trim() || normalizedEmail.split('@')[0]);

    const insert = await db.collection('users').insertOne({
      email: normalizedEmail,
      password_hash: null, // Google-only, password can be set later via changePassword
      name: displayName,
      first_name,
      last_name,
      avatar_url: picture || null,
      google_id: sub,
      provider: 'google',
      email_verified: true,
      plan: 'free',
      plan_expires_at: null,
      stripe_customer_id: null,
      notifications: defaultNotifications(),
      created_at: now,
      updated_at: now,
    });
    user = await db.collection('users').findOne({ _id: insert.insertedId });
    logger.info({ email: normalizedEmail, googleId: sub }, 'google user created');
  }

  const { token, expiresAt } = await issueSession(db, user);

  res.json({
    success: true,
    data: {
      token,
      expires_at: expiresAt,
      user: publicUserShape(user),
    },
  });
});
