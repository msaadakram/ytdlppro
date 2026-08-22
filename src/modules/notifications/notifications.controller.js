import { getDb, ObjectId } from '../../db/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';

const DEFAULT_LIMIT = 15;
const MAX_LIMIT = 50;

function parseObjectId(id) {
    if (!/^[0-9a-fA-F]{24}$/.test(id)) return null;
    try {
        return new ObjectId(id);
    } catch {
        return null;
    }
}

function publicNotificationShape(n) {
    return {
        id: n._id.toString(),
        type: n.type,
        title: n.title,
        body: n.body,
        data: n.data || null,
        read: n.read === true,
        created_at: n.created_at || null,
    };
}

/** GET /api/notifications?limit=15&unread=true */
export const listNotifications = wrapAsync(async (req, res) => {
    const db = getDb();
    const userOid = new ObjectId(req.user.id);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
    const unreadOnly = req.query.unread === 'true';

    const filter = { user_id: userOid };
    if (unreadOnly) filter.read = { $ne: true };

    const [items, unreadCount] = await Promise.all([
        db.collection('notifications').find(filter).sort({ created_at: -1 }).limit(limit).toArray(),
        db.collection('notifications').countDocuments({ user_id: userOid, read: { $ne: true } }),
    ]);

    res.json({
        success: true,
        data: { notifications: items.map(publicNotificationShape), unread_count: unreadCount },
    });
});

/** PATCH /api/notifications/read-all */
export const markAllRead = wrapAsync(async (req, res) => {
    const db = getDb();
    const result = await db.collection('notifications').updateMany(
        { user_id: new ObjectId(req.user.id), read: { $ne: true } },
        { $set: { read: true, read_at: new Date() } },
    );
    res.json({ success: true, data: { updated: result.modifiedCount } });
});

/** DELETE /api/notifications/all */
export const clearAll = wrapAsync(async (req, res) => {
    const db = getDb();
    const result = await db.collection('notifications').deleteMany({ user_id: new ObjectId(req.user.id) });
    res.json({ success: true, data: { deleted: result.deletedCount } });
});

/** PATCH /api/notifications/:id/read */
export const markRead = wrapAsync(async (req, res) => {
    const db = getDb();
    const oid = parseObjectId(req.params.id);
    if (!oid) throw Errors.ValidationError('Invalid notification id');

    const updated = await db.collection('notifications').findOneAndUpdate(
        { _id: oid, user_id: new ObjectId(req.user.id) },
        { $set: { read: true, read_at: new Date() } },
        { returnDocument: 'after' },
    );
    if (!updated) throw Errors.NotFound('Notification not found');

    res.json({ success: true, data: { notification: publicNotificationShape(updated) } });
});

/** DELETE /api/notifications/:id */
export const deleteNotification = wrapAsync(async (req, res) => {
    const db = getDb();
    const oid = parseObjectId(req.params.id);
    if (!oid) throw Errors.ValidationError('Invalid notification id');

    const result = await db.collection('notifications').deleteOne({
        _id: oid,
        user_id: new ObjectId(req.user.id),
    });
    if (result.deletedCount === 0) throw Errors.NotFound('Notification not found');

    res.json({ success: true, data: { deleted: true } });
});
