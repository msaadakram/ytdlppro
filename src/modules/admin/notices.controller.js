import crypto from 'node:crypto';
import { getDb } from '../../db/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { logAdminAction } from './audit.js';
import logger from '../../utils/logger.js';

const MAX_RECIPIENTS = 5000;

/**
 * POST /api/admin/notifications/broadcast { title, body, audience? }
 * Sends an in-app notice to many users at once (e.g. downtime, new plans,
 * payment reminders). Records a broadcast row for history.
 */
export const adminBroadcast = wrapAsync(async (req, res) => {
  const db = getDb();
  const { title, body, audience } = req.validated;

  const q = { disabled: { $ne: true } };
  if (audience !== 'all') q.plan = audience;
  const users = await db.collection('users')
    .find(q, { projection: { _id: 1 } })
    .limit(MAX_RECIPIENTS)
    .toArray();

  const broadcastId = crypto.randomUUID();
  const now = new Date();
  if (users.length) {
    await db.collection('notifications').insertMany(users.map((u) => ({
      user_id: u._id,
      type: 'admin_broadcast',
      title: title.trim(),
      body: body.trim(),
      data: { broadcast_id: broadcastId, audience },
      read: false,
      created_at: now,
    })), { ordered: false });
  }
  await db.collection('broadcasts').insertOne({
    broadcast_id: broadcastId,
    title: title.trim(),
    body: body.trim(),
    audience,
    count: users.length,
    by: req.admin?.email || null,
    created_at: now,
  });

  await logAdminAction({
    admin: req.admin,
    action: 'notice.broadcast',
    detail: { audience, count: users.length, title: title.trim() },
  });
  logger.info({ audience, count: users.length, admin: req.admin?.email }, 'admin: broadcast sent');
  res.status(201).json({ success: true, data: { broadcast_id: broadcastId, count: users.length } });
});

/** GET /api/admin/notifications/broadcasts — recent broadcasts. */
export const adminListBroadcasts = wrapAsync(async (req, res) => {
  const db = getDb();
  const limit = Math.min(Math.max(parseInt(req.query.limit || '20', 10) || 20, 1), 50);
  const rows = await db.collection('broadcasts').find({}).sort({ created_at: -1 }).limit(limit).toArray();
  res.json({
    success: true,
    data: {
      broadcasts: rows.map((b) => ({
        id: b.broadcast_id,
        title: b.title,
        body: b.body,
        audience: b.audience,
        count: b.count,
        by: b.by,
        created_at: b.created_at,
      })),
    },
  });
});
