import crypto from 'node:crypto';
import { getDb, ObjectId } from '../../db/index.js';
import { hashPassword, verifyPassword } from '../../db/seed.js';
import { config } from '../../config/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors, HttpError } from '../../utils/HttpError.js';
import { verifyGoogleIdToken } from '../../utils/googleAuth.js';
import { sendMail } from '../../utils/mailer.js';
import { verificationEmail, resetEmail } from './emailTemplates.js';
import { issueCode, consumeCode, cooldownSeconds, PURPOSES } from './authCodes.js';
import { setSessionCookie, clearSessionCookie, extractAuthToken } from '../../middlewares/userAuth.js';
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

/**
 * Issue a fresh one-time code and email it to the user.
 * Throws ServiceUnavailable (503) when the mail provider rejects the send so
 * the client can tell the user to retry — a failed send must never be silent.
 */
export async function sendAuthCode(db, user, purpose) {
  const code = await issueCode(db, { email: user.email, purpose });
  const tpl = purpose === PURPOSES.RESET_PASSWORD
    ? resetEmail({ email: user.email, firstName: user.first_name, code, expiryMinutes: config.authCodeTtlMinutes })
    : verificationEmail({ email: user.email, firstName: user.first_name, code, expiryMinutes: config.authCodeTtlMinutes });
  const sent = await sendMail({ to: user.email, subject: tpl.subject, html: tpl.html, text: tpl.text });
  if (!sent.delivered) {
    throw Errors.ServiceUnavailable(
      'We could not send the code right now. Please try again in a few seconds.',
      { reason: sent.error },
    );
  }
  return code;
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
  const normalizedEmail = email.toLowerCase();

  const existing = await db.collection('users').findOne({ email: normalizedEmail });
  if (existing) {
    // Recovery: the account exists but was never verified — the first email
    // was lost, expired, or went to spam. A bare 409 dead-ends the user here
    // (retrying signup can never succeed), so resend a fresh code and tell
    // the client to continue on the verify screen instead.
    // (409 already discloses existence, so this leaks nothing new.)
    if (existing.email_verified === false) {
      const wait = await cooldownSeconds(db, { email: normalizedEmail, purpose: PURPOSES.VERIFY_EMAIL });
      if (wait > 0) {
        throw Errors.TooMany(`Please wait ${wait}s before requesting a new code.`);
      }
      await sendAuthCode(db, existing, PURPOSES.VERIFY_EMAIL);
      throw new HttpError(
        409,
        'EMAIL_NOT_VERIFIED',
        'This email is already registered but not verified. We have sent a fresh verification code — check your inbox and spam folder.',
      );
    }
    throw Errors.Conflict('An account with that email already exists. Please sign in instead.');
  }

  const now = new Date();
  const name = `${first_name} ${last_name}`.trim();
  const insert = await db.collection('users').insertOne({
    email: normalizedEmail,
    password_hash: hashPassword(password),
    name,
    first_name,
    last_name,
    email_verified: false,
    plan: 'free',
    plan_expires_at: null,
    stripe_customer_id: null,
    notifications: defaultNotifications(),
    created_at: now,
    updated_at: now,
  });

  const user = await db.collection('users').findOne({ _id: insert.insertedId });

  // SECURITY: no session token for unverified accounts. The user must verify
  // their email (code below) and then sign in.
  let email_delivered = false;
  let email_warning = null;
  try {
    const code = await issueCode(db, { email: normalizedEmail, purpose: PURPOSES.VERIFY_EMAIL });
    const tpl = verificationEmail({ email: normalizedEmail, firstName: first_name, code, expiryMinutes: config.authCodeTtlMinutes });
    const sent = await sendMail({ to: normalizedEmail, subject: tpl.subject, html: tpl.html, text: tpl.text });
    email_delivered = sent.delivered;
    if (!sent.delivered) {
      email_warning = 'We could not send your verification email right now. Use "Resend code" on the next screen.';
    }
  } catch (err) {
    // A code/send failure must not fail the signup itself — the account exists
    // and the user can recover via "Resend code" on the verify screen.
    logger.error({ err: err.message, email: normalizedEmail }, 'signup: failed to issue/send verification code');
    email_warning = 'We could not send your verification email right now. Use "Resend code" on the next screen.';
  }

  res.status(201).json({
    success: true,
    data: {
      user: publicUserShape(user),
      verification_required: true,
      email_delivered,
      email_warning,
    },
  });
});

export const login = wrapAsync(async (req, res) => {
  const { email, password } = req.validated;
  const db = getDb();

  const user = await db.collection('users').findOne({ email: email.toLowerCase() });
  if (!user) throw Errors.Unauthorized('Invalid email or password');
  if (!user.password_hash) {
    throw Errors.Unauthorized('Invalid email or password');
  }
  if (!verifyPassword(password, user.password_hash)) {
    throw Errors.Unauthorized('Invalid email or password');
  }
  if (user.disabled === true) {
    throw new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been disabled. Contact support.');
  }

  // Unverified accounts cannot get a session. Best effort: (re)issue and send
  // a fresh verification code so the user can finish verification immediately
  // (covers the "my code expired" case without another resend click).
  if (user.email_verified === false) {
    await sendAuthCode(db, user, PURPOSES.VERIFY_EMAIL)
      .catch((err) => logger.warn({ err: err.message, email: user.email }, 'login: could not resend verification code'));
    throw new HttpError(
      401,
      'EMAIL_NOT_VERIFIED',
      'Please verify your email address first. We have (re)sent your verification code — check your inbox and spam folder.',
    );
  }

  const { token, expiresAt } = await issueSession(db, user);
  setSessionCookie(res, token, config.userSessionTtlHours * 3600);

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
  const token = extractAuthToken(req);
  if (token) {
    await getDb().collection('user_sessions').deleteOne({ id: token });
  }
  clearSessionCookie(res);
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
  const currentToken = extractAuthToken(req);
  await db.collection('user_sessions').deleteMany({
    user_id: user._id,
    ...(currentToken ? { id: { $ne: currentToken } } : {}),
  });
  await db.collection('api_keys').updateMany({ user_id: user._id }, { $set: { revoked: true } });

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

  if (user.disabled === true) {
    throw new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been disabled. Contact support.');
  }

  const { token, expiresAt } = await issueSession(db, user);
  setSessionCookie(res, token, config.userSessionTtlHours * 3600);

  res.json({
    success: true,
    data: {
      token,
      expires_at: expiresAt,
      user: publicUserShape(user),
    },
  });
});

/**
 * Verify email with the one-time code from the verification email.
 * Idempotent: an already-verified email just succeeds.
 */
export const verifyEmail = wrapAsync(async (req, res) => {
  const { email, code } = req.validated;
  const db = getDb();
  const normalizedEmail = email.toLowerCase();

  const user = await db.collection('users').findOne({ email: normalizedEmail });
  if (!user) throw Errors.NotFound('No account found for that email');
  if (user.email_verified) {
    return res.json({ success: true, data: { message: 'Email is already verified.' } });
  }

  const result = await consumeCode(db, { email: normalizedEmail, purpose: PURPOSES.VERIFY_EMAIL, code });
  if (!result.ok) {
    if (result.reason === 'attempts_exceeded') {
      throw Errors.TooMany('Too many incorrect codes. Request a new code and try again.');
    }
    throw Errors.BadRequest('Invalid or expired code. Check the email and try again, or request a new code.');
  }

  await db.collection('users').updateOne(
    { _id: user._id },
    { $set: { email_verified: true, updated_at: new Date() } },
  );
  logger.info({ email: normalizedEmail }, 'email verified');
  res.json({ success: true, data: { message: 'Email verified. You can now sign in.' } });
});

/**
 * Re-issue + send a verification code.
 *  - Unknown email: generic 200 (anti-enumeration).
 *  - Cooldown active: 429 with "Please wait Ns..." (frontend parses N).
 *  - Provider failure: 503 so the UI can show a retryable error.
 */
export const resendVerification = wrapAsync(async (req, res) => {
  const { email } = req.validated;
  const db = getDb();
  const normalizedEmail = email.toLowerCase();

  const user = await db.collection('users').findOne({ email: normalizedEmail });
  if (!user) {
    return res.json({ success: true, data: { message: 'If that email is registered, a verification code has been sent.' } });
  }
  if (user.email_verified) {
    return res.json({ success: true, data: { message: 'Email is already verified. You can sign in.' } });
  }

  const wait = await cooldownSeconds(db, { email: normalizedEmail, purpose: PURPOSES.VERIFY_EMAIL });
  if (wait > 0) {
    throw Errors.TooMany(`Please wait ${wait}s before requesting a new code.`);
  }

  await sendAuthCode(db, user, PURPOSES.VERIFY_EMAIL);
  res.json({ success: true, data: { message: 'Verification code sent. Check your inbox (and spam folder).' } });
});

/**
 * Start a password reset: issue + email a one-time code.
 * Always answers with the same generic message whether or not the account
 * exists (anti-enumeration) — except for real provider failures (503) and
 * cooldown (429), which are safe to surface.
 */
export const forgotPassword = wrapAsync(async (req, res) => {
  const { email } = req.validated;
  const db = getDb();
  const normalizedEmail = email.toLowerCase();

  const user = await db.collection('users').findOne({ email: normalizedEmail });
  if (!user) {
    return res.json({ success: true, data: { message: 'If that email is registered, a password reset code has been sent.' } });
  }

  const wait = await cooldownSeconds(db, { email: normalizedEmail, purpose: PURPOSES.RESET_PASSWORD });
  if (wait > 0) {
    throw Errors.TooMany(`Please wait ${wait}s before requesting a new code.`);
  }

  await sendAuthCode(db, user, PURPOSES.RESET_PASSWORD);
  res.json({ success: true, data: { message: 'If that email is registered, a password reset code has been sent.' } });
});

/**
 * Complete a password reset with the one-time code.
 * - Unknown email gets the SAME error as a bad code (no enumeration).
 * - Success: new password, email marked verified (possession of the mailbox
 *   proves ownership), and ALL sessions for the user are invalidated.
 */
export const resetPassword = wrapAsync(async (req, res) => {
  const { email, code, newPassword } = req.validated;
  const db = getDb();
  const normalizedEmail = email.toLowerCase();

  const user = await db.collection('users').findOne({ email: normalizedEmail });
  if (!user) {
    throw Errors.BadRequest('Invalid or expired code. Request a new reset code and try again.');
  }

  const result = await consumeCode(db, { email: normalizedEmail, purpose: PURPOSES.RESET_PASSWORD, code });
  if (!result.ok) {
    if (result.reason === 'attempts_exceeded') {
      throw Errors.TooMany('Too many incorrect codes. Request a new code and try again.');
    }
    throw Errors.BadRequest('Invalid or expired code. Request a new reset code and try again.');
  }

  const now = new Date();
  await db.collection('users').updateOne(
    { _id: user._id },
    {
      $set: {
        password_hash: hashPassword(newPassword),
        email_verified: true,
        provider: user.provider === 'google' ? 'both' : (user.provider || 'local'),
        updated_at: now,
      },
    },
  );
  // Password changed — every existing session is now suspect.
  await db.collection('user_sessions').deleteMany({ user_id: user._id });
  await db.collection('api_keys').updateMany({ user_id: user._id }, { $set: { revoked: true } });
  logger.info({ email: normalizedEmail }, 'password reset via email code');
  res.json({ success: true, data: { message: 'Password updated. You can now sign in with your new password.' } });
});

