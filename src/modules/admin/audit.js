import { getDb } from '../../db/index.js';
import logger from '../../utils/logger.js';

/**
 * Admin audit trail. Every mutating admin action should log one entry so
 * production incidents (plan grants, bans, deletes, manual confirms) are
 * attributable. Never throws — auditing must not break the action itself.
 */
export async function logAdminAction({ admin, action, target = null, detail = null }) {
  try {
    await getDb().collection('admin_actions').insertOne({
      admin_id: admin?.admin_id || null,
      admin_email: admin?.email || null,
      action,
      target,
      detail,
      created_at: new Date(),
    });
  } catch (err) {
    logger.warn({ err: err.message, action }, 'audit log write failed');
  }
}
