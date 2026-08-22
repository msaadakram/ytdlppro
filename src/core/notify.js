import { getDb, ObjectId } from '../db/index.js';
import logger from '../utils/logger.js';

/** Keep at most this many notifications per user; oldest are pruned on insert. */
const MAX_PER_USER = 50;

/**
 * Best-effort in-app notification. Never throws — notifying must not break
 * the action that triggered it. All errors are swallowed after a debug log.
 *
 * @param {string|null} userId - user id string (req.user.id / job.userId)
 * @param {object} n
 * @param {string} n.type    - machine type, e.g. 'download_completed'
 * @param {string} n.title   - short headline
 * @param {string} n.body    - one-line detail text
 * @param {object|null} [n.data] - optional payload (job_id, download_url, …)
 */
export async function createNotification(userId, { type, title, body, data = null }) {
    if (!userId) return;
    try {
        const db = getDb();
        const userOid = new ObjectId(userId);
        await db.collection('notifications').insertOne({
            user_id: userOid,
            type,
            title,
            body,
            data,
            read: false,
            created_at: new Date(),
        });

        // Prune oldest entries beyond the per-user cap.
        const overflow = await db.collection('notifications')
            .find({ user_id: userOid }, { sort: { created_at: -1 }, skip: MAX_PER_USER, projection: { _id: 1 } })
            .toArray();
        if (overflow.length > 0) {
            await db.collection('notifications').deleteMany({ _id: { $in: overflow.map((d) => d._id) } });
        }
    } catch (err) {
        logger.debug({ err: err.message, type }, 'notification write failed (ignored)');
    }
}

/** Download finished (completed or failed) — called from recordDownload. */
export function notifyDownload(job, status) {
    if (!job?.userId) return;
    if (status === 'completed') {
        return createNotification(job.userId, {
            type: 'download_completed',
            title: 'Download completed',
            body: `"${job.title || job.filename || 'Your media'}" is ready to save.`,
            data: {
                job_id: job.id || null,
                filename: job.filename || null,
                platform: job.platform || null,
                media_type: job.type || null,
            },
        });
    }
    return createNotification(job.userId, {
        type: 'download_failed',
        title: 'Download failed',
        body: `"${job.title || job.url || 'Your media'}" could not be downloaded.`,
        data: {
            job_id: job.id || null,
            platform: job.platform || null,
            error: job.error || null,
        },
    });
}

/** API key lifecycle — called from the apikeys module. */
export function notifyApiKeyCreated(userId, key) {
    return createNotification(userId, {
        type: 'api_key_created',
        title: 'API key created',
        body: `Key "${key.name}" (${key.key_prefix}…) was created successfully.`,
        data: { key_id: key._id.toString() },
    });
}

export function notifyApiKeyRevoked(userId, key) {
    return createNotification(userId, {
        type: 'api_key_revoked',
        title: 'API key revoked',
        body: `Key "${key.name}" (${key.key_prefix}…) was revoked and no longer works.`,
        data: { key_id: key._id.toString() },
    });
}

/** Plan change — called from billing. */
export function notifyPlanChanged(userId, plan) {
    return createNotification(userId, {
        type: 'plan_changed',
        title: 'Plan updated',
        body: plan === 'pro'
            ? 'You are now on the Pro plan. Enjoy higher limits and priority processing.'
            : 'Your plan was changed to Free.',
        data: { plan },
    });
}
