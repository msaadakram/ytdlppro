import fsp from 'node:fs/promises';
import { formatBytes } from './format.js';
import { HttpError } from './HttpError.js';

/**
 * Cap synchronous info requests safely under Heroku's hard 30-second H12 router
 * timeout so Express always returns structured JSON WITH CORS headers.
 */
export const INFO_FETCH_TIMEOUT_MS = 22_000;

/**
 * Optional title pre-lookup before enqueuing async download/audio/transcribe jobs.
 * Must stay fast so POST /download and POST /audio never stall on slow upstream sites.
 */
export const TITLE_FETCH_TIMEOUT_MS = 6_500;

/**
 * Safely converts yt-dlp timestamp / upload_date fields into an ISO date string
 * without throwing RangeError when upload_date is present without timestamp.
 */
export function safeUploadDate(info) {
  if (typeof info?.timestamp === 'number' && Number.isFinite(info.timestamp)) {
    return new Date(info.timestamp * 1000).toISOString();
  }
  if (typeof info?.upload_date === 'string' && /^\d{8}$/.test(info.upload_date)) {
    return `${info.upload_date.slice(0, 4)}-${info.upload_date.slice(4, 6)}-${info.upload_date.slice(6, 8)}`;
  }
  if (typeof info?.upload_date === 'string' && info.upload_date.trim()) {
    return info.upload_date.trim();
  }
  return null;
}

/**
 * Returns human-readable filesize string or null (never misleading "0B" when unknown).
 */
export function formatSizeOrNull(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null;
  return formatBytes(bytes);
}

/**
 * Standardized format mapper shared across platform controllers.
 */
export function mapStandardFormat(f) {
  const size = f.filesize ?? f.filesize_approx ?? null;
  return {
    format_id: f.format_id,
    ext: f.ext,
    resolution: f.resolution,
    width: f.width,
    height: f.height,
    fps: f.fps,
    vcodec: f.vcodec,
    acodec: f.acodec,
    tbr: f.tbr,
    abr: f.abr,
    vbr: f.vbr,
    filesize: size,
    filesizeStr: formatSizeOrNull(size),
    filesize_str: formatSizeOrNull(size),
    qualityLabel: f.format_note || null,
    quality_label: f.format_note || null,
    protocol: f.protocol,
    url: undefined,
  };
}

const PLATFORM_LABELS = {
  niconico: 'NicoNico',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook',
  kick: 'Kick',
  twitch: 'Twitch',
  soundcloud: 'SoundCloud',
  vimeo: 'Vimeo',
  reddit: 'Reddit',
  dailymotion: 'Dailymotion',
  snapchat: 'Snapchat',
  linkedin: 'LinkedIn',
  pinterest: 'Pinterest',
  youtube: 'YouTube',
  twitter: 'X (Twitter)',
  bilibili: 'Bilibili',
  twitcasting: 'TwitCasting',
  threads: 'Threads',
  bluesky: 'Bluesky',
  rumble: 'Rumble',
  vk: 'VK',
  okru: 'OK.ru',
  tumblr: 'Tumblr',
  streamable: 'Streamable',
  loom: 'Loom',
  bandcamp: 'Bandcamp',
  mixcloud: 'Mixcloud',
  ted: 'TED',
  imgur: 'Imgur',
  '9gag': '9GAG',
  odysee: 'Odysee',
  coub: 'Coub',
  medal: 'Medal.tv',
};

/**
 * Translates raw yt-dlp stderr failures into clean structured HTTP errors
 * (403 / 404 / 422 / 504) so frontend clients display accurate user messages.
 */
export function classifyMediaFetchError(err, platform = 'media') {
  if (err instanceof HttpError && err.statusCode >= 400 && err.statusCode < 500) {
    return err;
  }
  const key = String(platform || '').toLowerCase();
  const label =
    PLATFORM_LABELS[key] ||
    (platform && key !== 'generic' && key !== 'media'
      ? platform.charAt(0).toUpperCase() + platform.slice(1)
      : 'This');
  const raw = String(err?.message || '');
  const low = raw.toLowerCase();

  if (/not available in your country|geo[- ]?restrict|geo[- ]?block|outside japan|japan only|area restrict|country/i.test(low)) {
    return new HttpError(
      403,
      'VIDEO_REGION_RESTRICTED',
      `${label} video is region-restricted or geo-blocked and cannot be accessed from this server.`
    );
  }
  if (/login|sign in|account|premium|channel member|members? only|paid|payment|purchase|ppv|ticket|subscription|subscribers? only|cookies?/i.test(low)) {
    return new HttpError(
      403,
      'VIDEO_RESTRICTED_ACCESS',
      `${label} video requires login, Premium, or paid membership. Only public free videos are supported.`
    );
  }
  if (/age[- ]?restrict|adult|sensitive|harmful|18\+|nsfw|r-?18/i.test(low)) {
    return new HttpError(
      403,
      'VIDEO_AGE_RESTRICTED',
      `${label} video is age-restricted or marked sensitive and requires an authenticated account.`
    );
  }
  if (/drm|encrypted|widevine|fairplay/i.test(low)) {
    return new HttpError(
      422,
      'VIDEO_DRM_PROTECTED',
      'This video uses DRM stream protection and cannot be downloaded.'
    );
  }
  if (/private|deleted|removed|not found|does not exist|unavailable|404|hidden|suspended|terminated/i.test(low)) {
    return new HttpError(
      404,
      'VIDEO_UNAVAILABLE',
      `${label} video is private, deleted, or no longer publicly available.`
    );
  }
  if (/timed? ?out|timeout/i.test(low)) {
    return new HttpError(
      504,
      'VIDEO_TIMEOUT',
      `${label} took too long to respond or restricted access to this video. Verify it is public and try again.`
    );
  }
  return err;
}

/**
 * Best-effort bounded title fetch for async job endpoints so POST /download & /audio
 * always enqueue quickly and return 202 well under Heroku's 30s limit.
 */
export async function safeFetchTitle(fetchInfoFn, url, platform, fallbackTitle = 'media') {
  try {
    const info = await fetchInfoFn(url, platform, { timeoutMs: TITLE_FETCH_TIMEOUT_MS });
    return info?.title || info?.description || fallbackTitle;
  } catch {
    return fallbackTitle;
  }
}

/**
 * Extracts sanitized thumbnail list from yt-dlp info.
 */
export function mapThumbnails(info) {
  return Array.isArray(info?.thumbnails)
    ? info.thumbnails
        .filter((t) => t && t.url)
        .map((t) => ({ id: t.id || null, url: t.url, width: t.width || null, height: t.height || null }))
    : [];
}

/**
 * Moves a file safely across mount points (falls back to copy+unlink on EXDEV).
 */
export async function moveFileSafe(src, dest) {
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      await fsp.copyFile(src, dest);
      await fsp.unlink(src);
      return;
    }
    throw err;
  }
}

/**
 * Strict http(s) URL parser helper for platform-specific URL validators.
 */
export function parseHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u;
  } catch {
    return null;
  }
}
