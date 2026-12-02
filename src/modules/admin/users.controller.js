import { getDb, ObjectId } from '../../db/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';
import { notifyPlanChanged, createNotification } from '../../core/notify.js';
import { sendAuthCode } from '../auth/auth.controller.js';
import { PURPOSES } from '../auth/authCodes.js';
import { logAdminAction } from './audit.js';
import logger from '../../utils/logger.js';

function toObjectId(id) {
  try {
    return new ObjectId(id);
  } catch {
    throw Errors.BadRequest('Invalid user id');
  }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Public-safe user shape for the admin panel (never leaks hashes/keys). */
function adminUserShape(u) {
  return {
    id: u._id.toString(),
    email: u.email,
    name: u.name,
    first_name: u.first_name || null,
    last_name: u.last_name || null,
    plan: u.plan || 'free',
    plan_expires_at: u.plan_expires_at || null,
    email_verified: u.email_verified ?? null,
    disabled: Boolean(u.disabled),
    provider: u.provider || (u.google_id ? 'google' : 'local'),
    avatar_url: u.avatar_url || null,
    created_at: u.created_at || null,
  };
}

/** GET /api/admin/users?search=&plan=&page=&limit= */
export const adminListUsers = wrapAsync(async (req, res) => {
  const db = getDb();
  const q = {};
  if (typeof req.query.plan === 'string' && req.query.plan) q.plan = req.query.plan;
  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    const rx = new RegExp(escapeRegex(req.query.search.trim()), 'i');
    q.$or = [{ email: rx }, { name: rx }];
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit || '20', 10) || 20, 1), 100);
  const page = Math.max(parseInt(req.query.page || '1', 10) || 1, 1);
  const [rows, total] = await Promise.all([
    db.collection('users').find(q).sort({ created_at: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    db.collection('users').countDocuments(q),
  ]);
  res.json({ success: true, data: { users: rows.map(adminUserShape), total, page, limit } });
});

/** GET /api/admin/users/:id — profile + usage stats. */
export const adminGetUser = wrapAsync(async (req, res) => {
  const db = getDb();
  const user = await db.collection('users').findOne({ _id: toObjectId(req.params.id) });
  if (!user) throw Errors.NotFound('User not found');
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const [dlCount, dlCompleted, dlFailed, dlStarted, recentDownloads, usageMonth, sessions, keys, recentInvoices] = await Promise.all([
    db.collection('downloads').countDocuments({ user_id: user._id }),
    db.collection('downloads').countDocuments({ user_id: user._id, status: 'completed' }),
    db.collection('downloads').countDocuments({ user_id: user._id, status: 'failed' }),
    db.collection('downloads').countDocuments({ user_id: user._id, status: 'started' }),
    db.collection('downloads').find({ user_id: user._id }).sort({ created_at: -1 }).limit(10).toArray(),
    db.collection('usage_events').countDocuments({ user_id: user._id, created_at: { $gte: monthStart } }),
    db.collection('user_sessions').countDocuments({ user_id: user._id, expires_at: { $gt: new Date() } }),
    db.collection('api_keys').countDocuments({ user_id: user._id, revoked: { $ne: true } }),
    db.collection('invoices').find({ user_id: user._id }).sort({ created_at: -1 }).limit(5).toArray(),
  ]);
  res.json({
    success: true,
    data: {
      user: adminUserShape(user),
      stats: {
        downloads_total: dlCount,
        downloads_completed: dlCompleted,
        downloads_failed: dlFailed,
        downloads_started: dlStarted,
        requests_this_month: usageMonth,
        active_sessions: sessions,
        api_keys: keys,
        recent_downloads: recentDownloads.map((d) => ({
          id: d._id.toString(),
          title: d.title || d.filename || d.source_url || 'Untitled',
          platform: d.platform || 'generic',
          type: d.type || 'video',
          format_label: d.format_label || null,
          size: d.size || 0,
          status: d.status || 'completed',
          error: d.error || null,
          source_url: d.source_url || null,
          created_at: d.created_at || null,
        })),
        recent_invoices: recentInvoices.map((inv) => ({
          number: inv.number,
          amount: inv.amount,
          currency: inv.currency || 'usd',
          status: inv.status,
          created_at: inv.created_at,
        })),
      },
    },
  });
});

/**
 * POST /api/admin/users/:id { plan?, email_verified?, disabled? }
 * Grant/change plan, verify, or ban. Disabling wipes sessions immediately.
 */
export const adminUpdateUser = wrapAsync(async (req, res) => {
  const db = getDb();
  const { plan, email_verified, disabled } = req.validated;
  if (plan === undefined && email_verified === undefined && disabled === undefined) {
    throw Errors.BadRequest('Nothing to update');
  }
  const user = await db.collection('users').findOne({ _id: toObjectId(req.params.id) });
  if (!user) throw Errors.NotFound('User not found');

  const set = { updated_at: new Date() };
  if (plan !== undefined) {
    set.plan = plan;
    if (plan === 'free') {
      set.plan_expires_at = null;
    } else if (user.plan_expires_at) {
      set.plan_expires_at = user.plan_expires_at;
    } else {
      // Granting a paid plan with no expiry: default to 30 days from now.
      set.plan_expires_at = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    }
  }
  if (email_verified !== undefined) set.email_verified = email_verified;
  if (disabled !== undefined) set.disabled = disabled;

  await db.collection('users').updateOne({ _id: user._id }, { $set: set });
  if (disabled === true) {
    await db.collection('user_sessions').deleteMany({ user_id: user._id });
  }
  if (plan !== undefined && plan !== user.plan) {
    notifyPlanChanged(user._id.toString(), plan).catch(() => {});
  }
  await logAdminAction({
    admin: req.admin,
    action: 'user.update',
    target: user.email,
    detail: { plan, email_verified, disabled },
  });
  const updated = await db.collection('users').findOne({ _id: user._id });
  res.json({ success: true, data: { user: adminUserShape(updated) } });
});

/** DELETE /api/admin/users/:id — scrub account (sessions, keys, notifications, codes, download + usage rows). Billing history is kept. */
export const adminDeleteUser = wrapAsync(async (req, res) => {
  const db = getDb();
  const user = await db.collection('users').findOne({ _id: toObjectId(req.params.id) });
  if (!user) throw Errors.NotFound('User not found');
  await Promise.all([
    db.collection('user_sessions').deleteMany({ user_id: user._id }),
    db.collection('api_keys').deleteMany({ user_id: user._id }),
    db.collection('notifications').deleteMany({ user_id: user._id }),
    db.collection('auth_codes').deleteMany({ email: user.email }),
    db.collection('downloads').deleteMany({ user_id: user._id }),
    db.collection('usage_events').deleteMany({ user_id: user._id }),
    db.collection('users').deleteOne({ _id: user._id }),
  ]);
  await logAdminAction({ admin: req.admin, action: 'user.delete', target: user.email });
  logger.info({ email: user.email, admin: req.admin?.email }, 'admin: user deleted');
  res.json({ success: true, data: { message: 'User deleted' } });
});

/** POST /api/admin/users/:id/reset-password — email the user a reset code. */
export const adminResetPassword = wrapAsync(async (req, res) => {
  const db = getDb();
  const user = await db.collection('users').findOne({ _id: toObjectId(req.params.id) });
  if (!user) throw Errors.NotFound('User not found');
  await sendAuthCode(db, user, PURPOSES.RESET_PASSWORD);
  await logAdminAction({ admin: req.admin, action: 'user.reset_password', target: user.email });
  res.json({ success: true, data: { message: `Reset code sent to ${user.email}` } });
});

/** POST /api/admin/users/:id/revoke-sessions — wipe sessions + revoke API keys. */
export const revokeUserSessions = wrapAsync(async (req, res) => {
  const db = getDb();
  const userId = toObjectId(req.params.id);
  const user = await db.collection('users').findOne({ _id: userId });
  if (!user) throw Errors.NotFound('User not found');
  const [sessions, keys] = await Promise.all([
    db.collection('user_sessions').deleteMany({ user_id: user._id }),
    db.collection('api_keys').updateMany({ user_id: user._id }, { $set: { revoked: true } }),
  ]);
  await logAdminAction({
    admin: req.admin,
    action: 'user.revoke_sessions',
    target: user.email,
    detail: { sessions_revoked: sessions.deletedCount || 0, keys_revoked: keys.modifiedCount || 0 },
  });
  res.json({
    success: true,
    data: { sessions_revoked: sessions.deletedCount || 0, keys_revoked: keys.modifiedCount || 0 },
  });
});

/** Re-exported for the overview (keeps shapes consistent). */
export { adminUserShape };

export default { adminListUsers, adminGetUser, adminUpdateUser, adminDeleteUser, adminResetPassword, revokeUserSessions };
