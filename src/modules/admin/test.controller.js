import fs from 'node:fs';
import { getDb, ObjectId } from '../../db/index.js';
import { config } from '../../config/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';
import { fetchInfo } from '../../core/ytdlp.js';
import { cookieStore } from '../../core/cookieStore.js';
import { quotaState } from '../../middlewares/quota.js';
import { logAdminAction } from './audit.js';

/**
 * Which credential source a YouTube extraction would use right now.
 * Mirrors the resolution in core/ytdlp.js without leaking file paths.
 */
function cookieSource() {
  if (cookieStore.platformCookies.has('youtube')) {
    const f = cookieStore.getCookieFile('youtube');
    if (f && fs.existsSync(f)) return 'platform';
  }
  if (config.cookiesFile && fs.existsSync(config.cookiesFile)) return 'global-env';
  if (config.cookiesFileDefault && fs.existsSync(config.cookiesFileDefault)) return 'global-default';
  if (config.cookiesFromBrowser) return 'browser';
  return 'none';
}

/**
 * POST /api/admin/test/youtube { user_id, url }
 * Dry-run the EXACT extraction a user gets (same fetchInfo + platform
 * cookies + proxy + player-client fallbacks), but in the admin's hands:
 *  - info-only: no job created, nothing downloaded, NOT counted against
 *    the user's quota (quota snapshot is shown read-only for diagnosis).
 *  - 45s extractor budget so the response lands before the 50s proxy cut.
 */
export const testYoutubeAsUser = wrapAsync(async (req, res) => {
  const db = getDb();
  const { user_id, url } = req.validated;

  let userOid;
  try {
    userOid = new ObjectId(user_id);
  } catch {
    throw Errors.BadRequest('Invalid user id');
  }
  const user = await db.collection('users').findOne({ _id: userOid });
  if (!user) throw Errors.NotFound('User not found');

  const quota = await quotaState(db, user._id.toString()).catch(() => null);

  const started = Date.now();
  let result;
  try {
    const info = await fetchInfo(url, 'youtube', { timeoutMs: 45000 });
    const formats = Array.isArray(info.formats) ? info.formats : [];
    result = {
      ok: true,
      title: info.title || null,
      id: info.id || null,
      duration: info.duration ?? null,
      uploader: info.uploader || info.channel || null,
      formats_count: formats.length,
      extractor: info.extractor_key || null,
    };
  } catch (err) {
    result = { ok: false, error: err.message || String(err), code: err.code || null };
  }
  const elapsed_ms = Date.now() - started;

  await logAdminAction({
    admin: req.admin,
    action: 'test.youtube',
    target: user.email,
    detail: { url, ok: result.ok },
  });

  res.json({
    success: true,
    data: {
      user: {
        id: user._id.toString(),
        email: user.email,
        plan: user.plan || 'free',
        disabled: Boolean(user.disabled),
        email_verified: user.email_verified ?? null,
      },
      quota,
      youtube: {
        ...result,
        elapsed_ms,
        cookie_source: cookieSource(),
        proxy: Boolean(config.ytdlpProxy),
      },
      note: 'Info-only dry run: same extraction path as the user, not counted against quota, no job created.',
    },
  });
});

export default { testYoutubeAsUser };
