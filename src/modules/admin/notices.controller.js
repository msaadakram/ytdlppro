import crypto from 'node:crypto';
import { getDb, ObjectId } from '../../db/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { logAdminAction } from './audit.js';
import logger from '../../utils/logger.js';

const BATCH_SIZE = 500;
const HARD_CAP = 50000;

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

  // Batched fan-out over the audience cursor: no silent truncation, and a
  // partial batch failure still records history with failed counts.
  const broadcastId = crypto.randomUUID();
  const now = new Date();
  let inserted = 0;
  let failed = 0;
  let truncated = false;
  let lastId = null;
  for (;;) {
    const batch = await db.collection('users')
      .find({ ...q, ...(lastId ? { _id: { $gt: lastId } } : {}) }, { projection: { _id: 1 } })
      .sort({ _id: 1 })
      .limit(BATCH_SIZE)
      .toArray();
    if (!batch.length) break;
    try {
      const r = await db.collection('notifications').insertMany(batch.map((u) => ({
        user_id: u._id,
        type: 'admin_broadcast',
        title: title.trim(),
        body: body.trim(),
        data: { broadcast_id: broadcastId, audience },
        read: false,
        created_at: now,
      })), { ordered: false });
      inserted += r?.insertedCount ?? batch.length;
    } catch (err) {
      const okCount = err?.result?.insertedCount ?? 0;
      inserted += okCount;
      failed += batch.length - okCount;
    }
    lastId = batch[batch.length - 1]._id;
    if (inserted + failed >= HARD_CAP) {
      truncated = true;
      break;
    }
    if (batch.length < BATCH_SIZE) break;
  }
  await db.collection('broadcasts').insertOne({
    broadcast_id: broadcastId,
    title: title.trim(),
    body: body.trim(),
    audience,
    count: inserted,
    failed,
    truncated,
    by: req.admin?.email || null,
    created_at: now,
  });

  await logAdminAction({
    admin: req.admin,
    action: 'notice.broadcast',
    detail: { audience, count: inserted, failed, truncated, title: title.trim() },
  });
  logger.info({ audience, inserted, failed, admin: req.admin?.email }, 'admin: broadcast sent');
  res.status(201).json({ success: true, data: { broadcast_id: broadcastId, count: inserted, failed, truncated } });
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
