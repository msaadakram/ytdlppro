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

const VIDEO_FORMAT_EXTS = ['mp4', 'webm', 'mkv', 'mov', 'm4v', 'avi', '3gp', 'ts'];
const AUDIO_FORMAT_EXTS = ['mp3', 'm4a', 'aac', 'opus', 'ogg', 'wav', 'flac', 'weba'];

/**
 * Format classification that tolerates yt-dlp infos where vcodec/acodec are
 * null (unset) instead of 'none' — e.g. Twitch clips report null codecs with
 * a resolution, LinkedIn/Tumblr/Loom return progressive MP4s with no codec
 * fields. The old `f.vcodec && f.vcodec !== 'none'` test dropped those
 * formats entirely, leaving the UI with no selectable qualities even though
 * downloads worked.
 */
export function isVideoFormat(f) {
  if (!f || f.vcodec === 'none' || f.ext === 'mhtml') return false;
  return Boolean(
    f.vcodec
    || f.resolution
    || VIDEO_FORMAT_EXTS.includes(String(f.ext || '').toLowerCase())
    || f.width
    || f.height,
  );
}

export function isAudioFormat(f) {
  if (!f || f.acodec === 'none') return false;
  return Boolean(f.acodec || AUDIO_FORMAT_EXTS.includes(String(f.ext || '').toLowerCase()));
}

export function isAudioOnlyFormat(f) {
  return Boolean(f) && (!f.vcodec || f.vcodec === 'none') && isAudioFormat(f);
}

/**
 * Raw formats for an info dict. Falls back to a synthesized single format
 * from the top-level fields when yt-dlp returned a direct URL with no
 * formats list (single-file infos from several extractors).
 */
export function getInfoFormats(info) {
  if (Array.isArray(info?.formats) && info.formats.length) return info.formats;
  if (info?.url) {
    return [{ ...info, format_id: info.format_id || 'best' }];
  }
  return [];
}

/** Partition an info dict's formats into mapped video/audio lists. */
export function partitionFormats(info) {
  const formats = getInfoFormats(info);
  return {
    formats,
    videoFormats: formats.filter(isVideoFormat).map(mapStandardFormat),
    audioFormats: formats.filter(isAudioFormat).map(mapStandardFormat),
    audioOnlyFormats: formats.filter(isAudioOnlyFormat).map(mapStandardFormat),
    videoWithAudioFormats: formats
      .filter((f) => isVideoFormat(f) && isAudioFormat(f))
      .map(mapStandardFormat),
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
 * (403 / 404 / 422) so frontend clients display accurate user messages.
 *
 * NOTE: never surface extraction failures as 5xx. The API sits behind
 * Cloudflare, which replaces origin 502/504 responses with its own bare
 * "error code: 502" text page (verified live: origin uptime was continuous,
 * 403/404 JSON passed through untouched, 502 JSON was swapped). Timeouts
 * and generic upstream failures therefore use 422 with a precise code
 * (VIDEO_TIMEOUT / VIDEO_FETCH_FAILED) so the JSON body reaches clients.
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

  if (/unsupported url/i.test(low)) {
    return new HttpError(
      422,
      'VIDEO_UNSUPPORTED',
      `${label} link is not supported by the extractor (the site may have changed its URL format).`
    );
  }
  if (/412|precondition failed|bot wall|captcha|are you a robot|just a moment|http error 403|error 403/i.test(low)) {
    return new HttpError(
      403,
      'VIDEO_RESTRICTED_ACCESS',
      `${label} blocked automated access from this server (bot wall). Please retry later or try another link.`
    );
  }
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
      422,
      'VIDEO_TIMEOUT',
      `${label} took too long to respond or restricted access to this video. Verify it is public and try again.`
    );
  }
  if (/no video formats found|no formats found|requested format is not available|formats? (are )?unavailable|unable to extract/i.test(low)) {
    return new HttpError(
      422,
      'VIDEO_FETCH_FAILED',
      `${label} returned no downloadable formats for this link. The video may be restricted, paywalled, or removed.`
    );
  }
  // Generic upstream failure (previously fell through as HTTP 502, which
  // Cloudflare replaced with an opaque text page). Surface a structured
  // 422 with the upstream detail instead.
  const detail = raw.replace(/^ERROR:\s*/i, '').trim().split('\n').pop().slice(0, 200);
  return new HttpError(
    422,
    'VIDEO_FETCH_FAILED',
    detail
      ? `${label} extraction failed: ${detail}`
      : `${label} extraction failed. Please verify the link is public and try again.`
  );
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
