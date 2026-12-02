import { getDb, ObjectId } from '../../db/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { getMailStatus } from '../../utils/mailer.js';
import { jobStore } from '../../core/jobStore.js';
import downloadQueue from '../../queue/index.js';
import { formatBytes } from '../../utils/format.js';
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
    downloadsStatusAgg,
    topPlatformsAgg,
    recentDownloadsRaw,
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
    db.collection('downloads').aggregate([
      { $group: { _id: '$status', count: { $sum: 1 }, bytes: { $sum: { $ifNull: ['$size', 0] } } } },
    ]).toArray(),
    db.collection('downloads').aggregate([
      {
        $group: {
          _id: { $ifNull: ['$platform', 'generic'] },
          count: { $sum: 1 },
          completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
        },
      },
      { $sort: { count: -1 } },
      { $limit: 8 },
    ]).toArray(),
    db.collection('downloads').find({}).sort({ created_at: -1 }).limit(10).toArray(),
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

  let dlStarted = 0;
  let dlCompleted = 0;
  let dlFailed = 0;
  let dlBytes = 0;
  for (const row of downloadsStatusAgg) {
    dlBytes += row.bytes || 0;
    if (row._id === 'started') dlStarted = row.count;
    else if (row._id === 'completed') dlCompleted = row.count;
    else if (row._id === 'failed') dlFailed = row.count;
  }
  const finishedDl = dlCompleted + dlFailed;
  const dlSuccessRate = finishedDl > 0 ? Math.round((dlCompleted / finishedDl) * 100) : 100;

  // Resolve emails for recent downloads
  const dlUserIds = [...new Set(recentDownloadsRaw.map((d) => d.user_id?.toString?.()).filter(Boolean))];
  const dlUserMap = new Map();
  if (dlUserIds.length > 0) {
    const oids = dlUserIds.map((id) => {
      try { return new ObjectId(id); } catch { return null; }
    }).filter(Boolean);
    if (oids.length > 0) {
      const uRows = await db.collection('users').find({ _id: { $in: oids } }, { projection: { email: 1, plan: 1 } }).toArray();
      for (const u of uRows) dlUserMap.set(u._id.toString(), { email: u.email, plan: u.plan || 'free' });
    }
  }

  // Live in-memory job summary + currently running items
  const allLive = jobStore.list();
  const liveCounts = { active: 0, queued: 0, downloading: 0, processing: 0, completed: 0, failed: 0 };
  for (const j of allLive) {
    if (j.status in liveCounts) liveCounts[j.status] += 1;
  }
  liveCounts.active = liveCounts.queued + liveCounts.downloading + liveCounts.processing;
  const activeItems = allLive
    .filter((j) => j.status === 'queued' || j.status === 'downloading' || j.status === 'processing')
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 6)
    .map((j) => ({
      id: j.id,
      type: j.type || 'video',
      platform: j.platform || 'generic',
      status: j.status,
      progress: j.progress ?? 0,
      speed: j.speed || null,
      eta: j.eta ?? null,
      title: j.title || j.url || 'Untitled',
      url: j.url || null,
      startedAt: j.startedAt || j.createdAt || null,
    }));

  res.json({
    success: true,
    data: {
      users: { total: usersTotal, by_plan: byPlan, new_7d: new7d, unverified, disabled },
      downloads: {
        total: downloadsTotal,
        last_24h: downloads24h,
        started: dlStarted,
        completed: dlCompleted,
        failed: dlFailed,
        success_rate: dlSuccessRate,
        total_bytes: dlBytes,
      },
      live_jobs: {
        ...liveCounts,
        is_paused: Boolean(downloadQueue.isPaused),
        items: activeItems,
      },
      top_platforms: topPlatformsAgg.map((p) => ({
        platform: p._id,
        count: p.count,
        completed: p.completed,
        failed: p.failed,
      })),
      recent_downloads: recentDownloadsRaw.map((d) => {
        const uMeta = d.user_id ? dlUserMap.get(d.user_id.toString()) : null;
        return {
          id: d._id.toString(),
          job_id: d.job_id || null,
          platform: d.platform || 'generic',
          type: d.type || 'video',
          title: d.title || d.filename || d.source_url || 'Untitled',
          source_url: d.source_url || null,
          format_label: d.format_label || null,
          size: d.size || 0,
          size_str: d.size ? formatBytes(d.size) : null,
          status: d.status || 'completed',
          error: d.error || null,
          user_email: uMeta?.email || null,
          user_plan: uMeta?.plan || null,
          is_anonymous: !d.user_id,
          created_at: d.created_at || null,
          completed_at: d.completed_at || null,
        };
      }),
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
