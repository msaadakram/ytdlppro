import { fetchInfo } from '../../core/ytdlp.js';
import { downloadVideo, downloadAudio, downloadViaDirectUrl } from '../../core/download.js';
import { downloadThumbnail } from '../../core/thumbnail.js';
import { fetchYtultraInfo, resolveYtultraDirectUrl, ytultraEnabled, ytultraDirectEnabled } from '../../core/ytultra.js';
import { transcribeAudio } from '../../core/transcription.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { detectPlatform } from '../../utils/platformDetector.js';
import { toEmbedUrl } from '../vimeo/vimeo.utils.js';
import { normalizeNiconicoUrl } from '../niconico/niconico.utils.js';
import { formatBytes, formatDuration } from '../../utils/format.js';
import { config } from '../../config/index.js';
import { Errors } from '../../utils/HttpError.js';
import { wrapAsync } from '../../middlewares/error.js';
import { logUsage } from '../../core/usage.js';
import logger from '../../utils/logger.js';
import {
  INFO_FETCH_TIMEOUT_MS,
  classifyMediaFetchError,
  formatSizeOrNull,
  mapStandardFormat,
  safeFetchTitle,
  safeUploadDate,
} from '../../utils/platformHelpers.js';

const AUDIO_EXTS = ['mp3', 'm4a', 'wav', 'aac', 'opus', 'flac'];

function normalizePlatformUrl(rawUrl, platform) {
  if (platform === 'vimeo') return toEmbedUrl(rawUrl);
  if (platform === 'niconico') return normalizeNiconicoUrl(rawUrl);
  return rawUrl;
}

/**
 * GET /api/info
 * Accept any URL, auto-detect platform, and return metadata + organised format lists.
 */
export const getUniversalInfo = wrapAsync(async (req, res) => {
  const detected = detectPlatform(req.validated.url);
  const platform = detected ? detected.platform : 'generic';
  const url = normalizePlatformUrl(req.validated.url, platform);

  // YouTube fast path: ytultra direct API (music + video), fallback to yt-dlp.
  if (platform === 'youtube' && ytultraEnabled()) {
    try {
      const yt = await fetchYtultraInfo(url);
      const toFmt = (f, i, isAudio) => ({
        format_id: f.format_id,
        ext: f.ext,
        resolution: f.resolution,
        height: f.height ?? null,
        filesize: f.filesize,
        filesizeStr: formatSizeOrNull(f.filesize),
        filesize_str: formatSizeOrNull(f.filesize),
        quality_label: f.format_note,
        protocol: f.protocol,
      });
      const data = {
        id: null,
        platform,
        detected_hostname: detected?.hostname || null,
        title: yt.title || 'Untitled',
        url,
        duration: yt.duration || 0,
        duration_str: formatDuration(yt.duration),
        thumbnail: yt.thumbnail,
        uploader: null,
        channel: null,
        upload_date: null,
        description: null,
        view_count: 0,
        like_count: 0,
        extractor: 'ytultra',
        webpage_url: url,
        extractor_key: 'ytultra',
        categories: [],
        tags: [],
        chapters: [],
        playlist: null,
        subtitles: [],
        automatic_captions: [],
        video_formats: yt.videoFormats.map((f) => toFmt(f)),
        audio_formats: yt.audioFormats.map((f) => toFmt(f)),
        audio_only_formats: yt.audioFormats.map((f) => toFmt(f)),
        video_with_audio_formats: yt.videoFormats.map((f) => toFmt(f)),
        best_format: yt.videoFormats[yt.videoFormats.length - 1] ? toFmt(yt.videoFormats[yt.videoFormats.length - 1]) : null,
        filesize: null,
        filesizeStr: null,
        filesize_str: null,
        audio_ext: AUDIO_EXTS,
        source: 'ytultra',
      };
      res.json({ success: true, data });
      logUsage(req.user, 'info', { platform });
      return;
    } catch (err) {
      logger.warn({ err: err.message }, 'ytultra universal info failed, falling back to yt-dlp');
    }
  }

  let info;
  try {
    info = await fetchInfo(url, platform, { timeoutMs: INFO_FETCH_TIMEOUT_MS });
  } catch (err) {
    throw classifyMediaFetchError(err, platform);
  }
  const formats = Array.isArray(info.formats) ? info.formats : [];

  const isVideo = (f) =>
    platform === 'kick'
      ? (f.vcodec && f.vcodec !== 'none') || (!f.acodec || f.acodec === 'none')
      : Boolean(f.vcodec && f.vcodec !== 'none');
  const isAudio = (f) => f.acodec && f.acodec !== 'none';
  const isAudioOnly = (f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none';
  const isVideoWithAudio = (f) => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none';

  const videoFormats = formats.filter(isVideo).map(mapStandardFormat);
  const audioFormats = formats.filter(isAudio).map(mapStandardFormat);
  const audioOnlyFormats = formats.filter(isAudioOnly).map(mapStandardFormat);
  const videoWithAudioFormats = formats.filter(isVideoWithAudio).map(mapStandardFormat);
  const uploadDate = safeUploadDate(info);
  const durationStr = formatDuration(info.duration);
  const sizeNum = info.filesize ?? info.filesize_approx ?? null;
  const sizeStr = formatSizeOrNull(sizeNum);

  const data = {
    id: info.id,
    platform,
    detected_hostname: detected?.hostname || null,
    title: info.title || 'Untitled',
    url: info.original_url || info.webpage_url || url,
    duration: info.duration || 0,
    durationStr,
    duration_str: durationStr,
    thumbnail: info.thumbnail || null,
    uploader: info.uploader || info.channel || null,
    channel: info.channel || null,
    uploadDate,
    upload_date: uploadDate,
    description: info.description || null,
    viewCount: info.view_count ?? null,
    view_count: info.view_count || 0,
    likeCount: info.like_count ?? null,
    like_count: info.like_count || 0,
    commentCount: info.comment_count ?? null,
    isLive: Boolean(info.is_live || info.live_status === 'is_live'),
    concurrentViewCount: info.concurrent_view_count ?? null,
    extractor: info.extractor_key || null,
    webpage_url: info.webpage_url || null,
    extractor_key: info.extractor_key || null,
    categories: info.categories || [],
    tags: info.tags || [],
    chapters: info.chapters || [],
    playlist: info.playlist || null,
    subtitles: Object.keys(info.subtitles || {}),
    automatic_captions: Object.keys(info.automatic_captions || {}),

    /* Organised format lists (both camelCase & snake_case for full client compatibility) */
    videoFormats,
    audioFormats,
    audioOnlyFormats,
    video_formats: videoFormats,
    audio_formats: audioFormats,
    audio_only_formats: audioOnlyFormats,
    video_with_audio_formats: videoWithAudioFormats,

    /* Summary / best guess */
    best_format: info.format_id ? mapStandardFormat(info) : null,
    filesize: sizeNum,
    filesizeStr: sizeStr,
    filesize_str: sizeStr,

    /* Audio-specific for extraction */
    audio_ext: AUDIO_EXTS,
  };

  res.json({ success: true, data });
  logUsage(req.user, 'info', { platform });
});

/**
 * POST /api/download
 * Accept any URL, auto-detect platform, enqueue a video download.
 */
export const downloadUniversalVideo = wrapAsync(async (req, res) => {
  const { format_id, quality, container, live_duration } = req.validated;

  const detected = detectPlatform(req.validated.url);
  const platform = detected ? detected.platform : 'generic';
  const url = normalizePlatformUrl(req.validated.url, platform);

  if (live_duration) {
    const maxLiveDuration = Math.max(5, config.maxDownloadTime - 120);
    if (live_duration > maxLiveDuration) {
      throw Errors.ValidationError(
        `live_duration is too long for this server (max ${maxLiveDuration}s; raise MAX_DOWNLOAD_TIME to record longer).`,
      );
    }
  }

  // Pipeline: DETAILS via ytultra → BYTES via yt-dlp into our server → our /download/* link.
  if (platform === 'youtube' && ytultraDirectEnabled()) {
    try {
      const { directUrl, title: ytTitle } = await resolveYtultraDirectUrl(url, { quality, formatId: format_id, wantAudio: false });
      const job = jobStore.create({
        type: 'video', platform, url,
        formatId: format_id, quality, container: container || 'mp4',
        title: ytTitle || 'video', userId: req.user?.id || null, source: 'ytultra-direct',
      });
      downloadQueue.add(async () => {
        try {
          await downloadViaDirectUrl(job, directUrl);
        } catch (directErr) {
          logger.warn({ jobId: job.id, err: directErr.message }, 'ytultra universal video failed (likely 403), falling back to yt-dlp');
          jobStore.update(job.id, { status: JobStatus.QUEUED, error: null, progress: 0 });
          await downloadVideo(job);
        }
      }).catch((err) => {
        jobStore.update(job.id, { status: JobStatus.FAILED, error: err.message || String(err), completedAt: Date.now() });
      });
      res.status(202).json({ success: true, data: { job_id: job.id, jobId: job.id, platform, type: 'video', status: 'started', source: 'ytultra-direct' } });
      logUsage(req.user, 'download', { platform });
      return;
    } catch (err) {
      logger.warn({ err: err.message }, 'ytultra universal video failed, falling back to yt-dlp');
    }
  }

  // Details via ytultra (fast, no bot-check); bytes via yt-dlp into our server.
  let title;
  if (platform === 'youtube' && ytultraEnabled()) {
    try {
      const yt = await fetchYtultraInfo(url);
      title = yt.title || 'video';
    } catch {
      /* fall through to yt-dlp info */
    }
  }
  if (title === undefined) {
    title = await safeFetchTitle(fetchInfo, url, platform, 'video');
  }

  const job = jobStore.create({
    type: 'video',
    platform,
    url,
    formatId: format_id,
    quality,
    container: container || 'mp4',
    liveDuration: live_duration,
    title,
    userId: req.user?.id || null,
  });

  downloadQueue.add(() => downloadVideo(job)).catch((err) => {
    jobStore.update(job.id, {
      status: JobStatus.FAILED,
      error: err.message || String(err),
      completedAt: Date.now(),
    });
  });

  res.status(202).json({
    success: true,
    data: {
      job_id: job.id,
      jobId: job.id,
      platform,
      type: 'video',
      status: 'started',
    },
  });
  logUsage(req.user, 'download', { platform });
});

/**
 * POST /api/audio
 * Accept any URL, auto-detect platform, enqueue an audio download.
 */
export const downloadUniversalAudio = wrapAsync(async (req, res) => {
  const { format, quality } = req.validated;

  const detected = detectPlatform(req.validated.url);
  const platform = detected ? detected.platform : 'generic';
  const url = normalizePlatformUrl(req.validated.url, platform);

  if (platform === 'youtube' && ytultraDirectEnabled()) {
    try {
      const { directUrl, title: ytTitle } = await resolveYtultraDirectUrl(url, { wantAudio: true });
      const job = jobStore.create({
        type: 'audio', platform, url,
        format: format || 'mp3', quality: String(quality || '320'),
        title: ytTitle || 'audio', userId: req.user?.id || null, source: 'ytultra-direct',
      });
      downloadQueue.add(async () => {
        try {
          await downloadViaDirectUrl(job, directUrl);
        } catch (directErr) {
          logger.warn({ jobId: job.id, err: directErr.message }, 'ytultra universal music failed (likely 403), falling back to yt-dlp');
          jobStore.update(job.id, { status: JobStatus.QUEUED, error: null, progress: 0 });
          await downloadAudio(job);
        }
      }).catch((err) => {
        jobStore.update(job.id, { status: JobStatus.FAILED, error: err.message || String(err), completedAt: Date.now() });
      });
      res.status(202).json({ success: true, data: { job_id: job.id, jobId: job.id, platform, type: 'audio', status: 'started', source: 'ytultra-direct' } });
      logUsage(req.user, 'audio', { platform });
      return;
    } catch (err) {
      logger.warn({ err: err.message }, 'ytultra universal audio failed, falling back to yt-dlp');
    }
  }

  let title;
  if (platform === 'youtube' && ytultraEnabled()) {
    try {
      const yt = await fetchYtultraInfo(url);
      title = yt.title || 'audio';
    } catch {
      /* fall through to yt-dlp info */
    }
  }
  if (title === undefined) {
    title = await safeFetchTitle(fetchInfo, url, platform, 'audio');
  }

  const job = jobStore.create({
    type: 'audio',
    platform,
    url,
    format: format || 'mp3',
    quality: String(quality || '320'),
    title,
    userId: req.user?.id || null,
  });

  downloadQueue.add(() => downloadAudio(job)).catch((err) => {
    jobStore.update(job.id, {
      status: JobStatus.FAILED,
      error: err.message || String(err),
      completedAt: Date.now(),
    });
  });

  res.status(202).json({
    success: true,
    data: {
      job_id: job.id,
      jobId: job.id,
      platform,
      type: 'audio',
      status: 'started',
    },
  });
  logUsage(req.user, 'audio', { platform });
});

/**
 * POST /api/transcribe
 * Accept any URL, auto-detect platform, enqueue a transcription job.
 * Downloads audio from the video, transcribes with Groq Whisper, returns transcript.
 */
export const transcribeUniversal = wrapAsync(async (req, res) => {
  const { format, language } = req.validated;

  const detected = detectPlatform(req.validated.url);
  const platform = detected ? detected.platform : 'generic';
  const url = normalizePlatformUrl(req.validated.url, platform);

  let title;
  if (platform === 'youtube' && ytultraEnabled()) {
    try {
      const yt = await fetchYtultraInfo(url);
      title = yt.title || 'audio';
    } catch (err) {
      logger.warn({ err: err.message }, 'ytultra universal transcribe title failed, falling back to yt-dlp');
    }
  }
  if (title === undefined) {
    title = await safeFetchTitle(fetchInfo, url, platform, 'audio');
  }

  const job = jobStore.create({
    type: 'transcript',
    platform,
    url,
    format: format || 'txt',
    language: language || 'en',
    title,
    userId: req.user?.id || null,
  });

  downloadQueue.add(() => transcribeAudio(job)).catch((err) => {
    jobStore.update(job.id, {
      status: JobStatus.FAILED,
      error: err.message || String(err),
      completedAt: Date.now(),
    });
  });

  res.status(202).json({
    success: true,
    data: {
      job_id: job.id,
      jobId: job.id,
      platform,
      type: 'transcript',
      status: 'started',
    },
  });
  logUsage(req.user, 'transcribe', { platform });
});

/**
 * POST /api/thumbnail
 * Extracts highest-resolution cover thumbnail for ANY supported platform
 * and serves a downloadable /download/* image file.
 */
export const downloadUniversalThumbnail = wrapAsync(async (req, res) => {
  const detected = detectPlatform(req.validated.url);
  const platform = detected ? detected.platform : 'generic';
  const url = normalizePlatformUrl(req.validated.url, platform);
  let title = 'thumbnail';
  if (platform === 'youtube' && ytultraEnabled()) {
    try {
      const yt = await fetchYtultraInfo(url);
      if (yt.title) title = yt.title;
    } catch (err) {
      logger.warn({ err: err.message }, 'ytultra thumbnail title failed');
    }
  } else {
    title = await safeFetchTitle(fetchInfo, url, platform, 'thumbnail');
  }
  const job = jobStore.create({
    type: 'thumbnail', platform, url, title,
    userId: req.user?.id || null,
    source: platform === 'youtube' && ytultraEnabled() ? 'ytultra' : 'yt-dlp',
  });
  downloadQueue.add(() => downloadThumbnail(job)).catch((err) => {
    jobStore.update(job.id, { status: JobStatus.FAILED, error: err.message || String(err), completedAt: Date.now() });
  });
  res.status(202).json({
    success: true,
    data: { job_id: job.id, jobId: job.id, platform, type: 'thumbnail', status: 'started' },
  });
  logUsage(req.user, 'thumbnail', { platform });
});
