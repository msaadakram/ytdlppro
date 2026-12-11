import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../db/index.js';
import { cookieStore } from '../../core/cookieStore.js';
import { fetchInfo } from '../../core/ytdlp.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';
import { ROOT_DIR } from '../../config/index.js';
import { startTask, getTask, publicTask } from './tasks.js';
import logger from '../../utils/logger.js';

const COOKIE_DIR = path.resolve(ROOT_DIR, 'data', 'cookies');

const TEST_URLS = {
  youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  tiktok: 'https://www.tiktok.com/@tiktok',
  instagram: 'https://www.instagram.com/reel/C8T_l0sR6e_/',
  facebook: 'https://www.facebook.com/watch/?v=10153274184191729',
  // 76979871 ("The New Vimeo Player") now serves DRM-flagged renditions to
  // yt-dlp, so downloads fail even though info succeeds; 33951933 is clean.
  vimeo: 'https://vimeo.com/33951933',
  twitch: 'https://www.twitch.tv/ninja',
  dailymotion: 'https://www.dailymotion.com/video/x8d5tne',
  reddit: 'https://www.reddit.com/r/videos/comments/6yn8f8/',
  soundcloud: 'https://soundcloud.com/odezsa/odezsa-home',
  kick: 'https://kick.com/xqc',
  snapchat: 'https://www.snapchat.com/spotlight',
  linkedin: 'https://www.linkedin.com/posts/',
  pinterest: 'https://www.pinterest.com/pin/99360735500167749/',
  niconico: 'https://www.nicovideo.jp/watch/sm9',
};

export const listCookies = wrapAsync(async (req, res) => {
  const db = getDb();
  const rows = await db.collection('platform_cookies')
    .find({}, { projection: { _id: 0, platform: 1, notes: 1, updated_at: 1 } })
    .sort({ platform: 1 })
    .toArray();
  res.json({ success: true, data: rows });
});

export const getCookie = wrapAsync(async (req, res) => {
  const { platform } = req.params;
  const db = getDb();
  const row = await db.collection('platform_cookies').findOne({ platform }, { projection: { _id: 0 } });
  if (!row) throw Errors.NotFound(`No cookie for platform: ${platform}`);
  res.json({ success: true, data: row });
});

export const upsertCookie = wrapAsync(async (req, res) => {
  const { platform, cookie_data, notes } = req.validated;

  if (!cookie_data.includes('# Netscape')) {
    logger.warn({ platform }, 'cookie upsert: data lacks Netscape header — yt-dlp may reject it');
  }
  const db = getDb();
  fs.mkdirSync(COOKIE_DIR, { recursive: true });
  const filePath = path.join(COOKIE_DIR, `${platform}.txt`);
  fs.writeFileSync(filePath, cookie_data, { mode: 0o600 });

  await db.collection('platform_cookies').updateOne(
    { platform },
    {
      $set: {
        cookie_data,
        notes: notes || null,
        updated_at: new Date(),
      },
      $setOnInsert: { created_at: new Date() },
    },
    { upsert: true }
  );

  await cookieStore.reloadPlatform(platform);
  logger.info({ platform }, 'cookie updated');

  res.json({ success: true, data: { platform, updated: true } });
});

export const deleteCookie = wrapAsync(async (req, res) => {
  const { platform } = req.params;
  const db = getDb();
  await db.collection('platform_cookies').deleteOne({ platform });
  cookieStore.removePlatform(platform);
  logger.info({ platform }, 'cookie deleted');
  res.json({ success: true, data: { platform, deleted: true } });
});

/**
 * POST /api/admin/cookies/:platform/test — start a cookie check in the
 * background (202 { test_id }). Extraction can exceed Vercel's 10s function
 * cap, so the frontend polls GET /api/admin/cookies/test/:id instead of
 * waiting on one long request (previously a Cloudflare 504).
 */
export const startCookieTest = wrapAsync(async (req, res) => {
  const { platform } = req.params;
  const testUrl = TEST_URLS[platform];
  if (!testUrl) {
    throw Errors.BadRequest(`No test URL configured for platform: ${platform}`);
  }
  const id = startTask(async () => {
    try {
      const info = await fetchInfo(testUrl, platform, { timeoutMs: 30000 });
      return {
        ok: true,
        title: info.title,
        duration: info.duration,
        uploader: info.uploader || info.channel || null,
        platform,
      };
    } catch (err) {
      return { ok: false, error: `Cookie test failed for ${platform}: ${err.message}`, platform };
    }
  });
  res.status(202).json({ success: true, data: { test_id: id } });
});

/** GET /api/admin/cookies/test/:id — poll a running/finished cookie test. */
export const getCookieTest = wrapAsync(async (req, res) => {
  const t = getTask(req.params.id);
  if (!t) throw Errors.NotFound('Test not found or expired');
  res.json({ success: true, data: publicTask(t) });
});
