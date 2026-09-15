import { getDb } from '../../db/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { getMailStatus } from '../../utils/mailer.js';
import { adminUserShape } from './users.controller.js';
import { publicBtcInvoice } from '../billing/btc.controller.js';

function dayStart(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

const ALL_PLATFORMS = [
  'youtube', 'tiktok', 'instagram', 'facebook', 'vimeo',
  'twitch', 'dailymotion', 'reddit', 'soundcloud',
  'kick', 'snapchat', 'linkedin', 'pinterest', 'niconico',
];

/**
 * GET /api/admin/overview — everything the admin dashboard needs in one call:
 * users, plans, downloads, usage, BTC revenue, inbox, mail health, cookies,
 * pending invoices, recent activity.
 */
export const adminOverview = wrapAsync(async (req, res) => {
  const db = getDb();
  const now = new Date();
  const today = dayStart(now);
  const weekAgo = new Date(now.getTime() - 7 * 864e5);
  const dayAgo = new Date(now.getTime() - 24 * 3600e3);

  const [
    usersTotal,
    planAgg,
    new7d,
    unverified,
    disabled,
    downloadsTotal,
    downloads24h,
    usageToday,
    revenueAgg,
    pendingBtc,
    contactUnread,
    newsletterTotal,
    cookieCount,
    recentUsers,
    recentBtc,
    recentActions,
  ] = await Promise.all([
    db.collection('users').estimatedDocumentCount(),
    db.collection('users').aggregate([{ $group: { _id: '$plan', n: { $sum: 1 } } }]).toArray(),
    db.collection('users').countDocuments({ created_at: { $gte: weekAgo } }),
    db.collection('users').countDocuments({ email_verified: false }),
    db.collection('users').countDocuments({ disabled: true }),
    db.collection('downloads').estimatedDocumentCount(),
    db.collection('downloads').countDocuments({ created_at: { $gte: dayAgo } }),
    db.collection('usage_events').countDocuments({ created_at: { $gte: today } }),
    db.collection('btc_invoices').aggregate([
      { $match: { status: 'confirmed' } },
      { $group: { _id: null, usd: { $sum: '$usd_amount' }, n: { $sum: 1 } } },
    ]).toArray(),
    db.collection('btc_invoices').countDocuments({ status: { $in: ['pending', 'confirming', 'underpaid'] } }),
    db.collection('contact_messages').countDocuments({ read: false }),
    db.collection('newsletter_subscribers').estimatedDocumentCount(),
    db.collection('platform_cookies').estimatedDocumentCount(),
    db.collection('users').find({}).sort({ created_at: -1 }).limit(5).toArray(),
    db.collection('btc_invoices').find({ status: { $in: ['pending', 'confirming', 'underpaid'] } }).sort({ created_at: -1 }).limit(5).toArray(),
    db.collection('admin_actions').find({}).sort({ created_at: -1 }).limit(10).toArray(),
  ]);

  const byPlan = { free: 0, starter: 0, pro: 0 };
  for (const row of planAgg) {
    if (row._id in byPlan) byPlan[row._id] = row.n;
    else byPlan.free += row.n || 0;
  }
  const revenue = revenueAgg[0] || { usd: 0, n: 0 };

  res.json({
    success: true,
    data: {
      users: { total: usersTotal, by_plan: byPlan, new_7d: new7d, unverified, disabled },
      downloads: { total: downloadsTotal, last_24h: downloads24h },
      usage_today: usageToday,
      revenue_btc: { usd_total: revenue.usd, invoices_paid: revenue.n, pending_invoices: pendingBtc },
      inbox_unread: contactUnread,
      newsletter_total: newsletterTotal,
      cookies_set: cookieCount,
      cookie_platforms: ALL_PLATFORMS.length,
      mail: getMailStatus(),
      recent_users: recentUsers.map(adminUserShape),
      pending_btc: recentBtc.map(publicBtcInvoice),
      recent_activity: recentActions.map((a) => ({
        action: a.action,
        target: a.target || null,
        detail: a.detail || null,
        admin_email: a.admin_email || null,
        created_at: a.created_at,
      })),
    },
  });
});
