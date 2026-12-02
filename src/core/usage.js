import { getDb, ObjectId } from '../db/index.js';
import logger from '../utils/logger.js';
import { notifyDownload } from './notify.js';

/**
 * Best-effort usage event log. Never throws — usage logging must not break a download.
 * Only records when a user is present (req.user) to keep anonymous traffic from flooding the store.
 *
 * @param {object|null} user  - req.user (from optionalAuth/requireUser) or null
 * @param {string} kind       - 'info' | 'download' | 'audio' | 'transcribe' | 'other'
 * @param {object} opts       - { platform, status }
 */
export async function logUsage(user, kind, { platform = null, status = 'success' } = {}) {
  if (!user) return;
  try {
    const db = getDb();
    await db.collection('usage_events').insertOne({
      user_id: new ObjectId(user.id),
      kind,
      platform,
      status,
      created_at: new Date(),
    });
  } catch (err) {
    logger.debug({ err: err.message, kind }, 'usage log failed (ignored)');
  }
}

/**
 * Record download lifecycle events ('started' | 'completed' | 'failed') to
 * MongoDB `downloads` collection via upsert on `job_id`.
 * - Registered users get `user_id: ObjectId(job.userId)` (visible in both user
 *   dashboard and admin history).
 * - Anonymous/guest downloads get `user_id: null` and `is_anonymous: true`
 *   (visible in admin history only; never leaks into user dashboard queries).
 * Never throws — wraps in try/catch; history must not break a download.
 *
 * @param {object} job - the job object (has userId, platform, type, title, filename, etc.)
 * @param {string} status - 'started' | 'completed' | 'failed'
 */
export async function recordDownload(job, status) {
  if (!job || !job.id) return;
  try {
    const db = getDb();
    const userId = job.userId ? new ObjectId(job.userId) : null;
    const formatLabel = job.formatId
      ? `ID ${job.formatId}`
      : (job.quality
          ? `${String(job.quality).toUpperCase()}${job.container ? ` • ${job.container}` : ''}`
          : (job.format ? String(job.format).toUpperCase() : null));
    const now = new Date();
    const startedAt = job.startedAt ? new Date(job.startedAt) : now;
    const completedAt = status === 'started' ? null : new Date(job.completedAt || Date.now());
    const durationMs =
      status !== 'started' && job.startedAt
        ? Math.max(0, (job.completedAt || Date.now()) - job.startedAt)
        : null;

    const setFields = {
      user_id: userId,
      is_anonymous: !userId,
      job_id: job.id,
      platform: job.platform || 'generic',
      type: job.type || 'video',
      title: job.title || null,
      filename: job.filename || null,
      source_url: job.url || null,
      size: job.size || 0,
      format_label: formatLabel,
      quality: job.quality || null,
      container: job.container || null,
      format: job.format || null,
      status,
      error: status === 'failed' ? (job.error || null) : null,
      started_at: startedAt,
      completed_at: completedAt,
      duration_ms: durationMs,
      updated_at: now,
    };

    await db.collection('downloads').updateOne(
      { job_id: job.id },
      {
        $set: setFields,
        $setOnInsert: {
          created_at: new Date(job.createdAt || Date.now()),
        },
      },
      { upsert: true },
    );

    // In-app notification for registered users on final status only.
    if (userId && (status === 'completed' || status === 'failed')) {
      notifyDownload(job, status).catch(() => {});
    }
  } catch (err) {
    logger.debug({ err: err.message, jobId: job.id, status }, 'download history write failed (ignored)');
  }
}
