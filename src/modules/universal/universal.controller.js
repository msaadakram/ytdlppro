import { fetchInfo } from '../../core/ytdlp.js';
import { downloadVideo, downloadAudio, downloadViaDirectUrl } from '../../core/download.js';
import { downloadThumbnail } from '../../core/thumbnail.js';
import { fetchYtultraInfo, resolveYtultraDirectUrl, ytultraEnabled, ytultraDirectEnabled } from '../../core/ytultra.js';
import { transcribeAudio } from '../../core/transcription.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { detectPlatform } from '../../utils/platformDetector.js';
import { toEmbedUrl } from '../vimeo/vimeo.utils.js';
import { formatBytes, formatDuration } from '../../utils/format.js';
import { Errors } from '../../utils/HttpError.js';
import { wrapAsync } from '../../middlewares/error.js';
import { logUsage } from '../../core/usage.js';
import logger from '../../utils/logger.js';

const AUDIO_EXTS = ['mp3', 'm4a', 'wav', 'aac', 'opus', 'flac'];

function mapFormat(f) {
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
    filesize: f.filesize ?? f.filesize_approx ?? null,
    filesize_str: formatBytes(f.filesize ?? f.filesize_approx ?? 0),
    quality_label: f.format_note || null,
    protocol: f.protocol,
  };
}

/**
 * GET /api/info
 * Accept any URL, auto-detect platform, and return metadata + organised format lists.
 */
export const getUniversalInfo = wrapAsync(async (req, res) => {
  const detected = detectPlatform(req.validated.url);
  const platform = detected ? detected.platform : 'generic';
  // Vimeo watch URLs 401 anonymously; the embed form still extracts.
  const url = platform === 'vimeo' ? toEmbedUrl(req.validated.url) : req.validated.url;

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
        filesize_str: formatBytes(f.filesize || 0),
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
        filesize_str: formatBytes(0),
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

  const info = await fetchInfo(url, platform);
  const formats = Array.isArray(info.formats) ? info.formats : [];

  const isVideo = (f) => f.vcodec && f.vcodec !== 'none';
  const isAudio = (f) => f.acodec && f.acodec !== 'none';
  const isAudioOnly = (f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none';
  const isVideoWithAudio = (f) => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none';

  const data = {
    id: info.id,
    platform,
    detected_hostname: detected?.hostname || null,
    title: info.title || 'Untitled',
    url: info.original_url || info.webpage_url || url,
    duration: info.duration || 0,
    duration_str: formatDuration(info.duration),
    thumbnail: info.thumbnail || null,
    uploader: info.uploader || info.channel || null,
    channel: info.channel || null,
    upload_date: info.upload_date || null,
    description: info.description || null,
    view_count: info.view_count || 0,
    like_count: info.like_count || 0,
    extractor: info.extractor_key || null,
    webpage_url: info.webpage_url || null,
    extractor_key: info.extractor_key || null,
    categories: info.categories || [],
    tags: info.tags || [],
    chapters: info.chapters || [],
    playlist: info.playlist || null,
    subtitles: Object.keys(info.subtitles || {}),
    automatic_captions: Object.keys(info.automatic_captions || {}),

    /* Organised format lists for the frontend */
    video_formats: formats.filter(isVideo).map(mapFormat),
    audio_formats: formats.filter(isAudio).map(mapFormat),
    audio_only_formats: formats.filter(isAudioOnly).map(mapFormat),
    video_with_audio_formats: formats.filter(isVideoWithAudio).map(mapFormat),

    /* Summary / best guess */
    best_format: info.format_id ? mapFormat(info) : null,
    filesize: info.filesize ?? info.filesize_approx ?? null,
    filesize_str: formatBytes(info.filesize ?? info.filesize_approx ?? 0),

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
  const { format_id, quality, container } = req.validated;

  const detected = detectPlatform(req.validated.url);
  const platform = detected ? detected.platform : 'generic';
  const url = platform === 'vimeo' ? toEmbedUrl(req.validated.url) : req.validated.url;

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
      res.status(202).json({ success: true, data: { job_id: job.id, platform, type: 'video', status: 'started', source: 'ytultra-direct' } });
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
    try {
      const info = await fetchInfo(url, platform);
      title = info.title;
    } catch {
      title = 'video';
    }
  }

  const job = jobStore.create({
    type: 'video',
    platform,
    url,
    formatId: format_id,
    quality,
    container: container || 'mp4',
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
  const url = platform === 'vimeo' ? toEmbedUrl(req.validated.url) : req.validated.url;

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
      res.status(202).json({ success: true, data: { job_id: job.id, platform, type: 'audio', status: 'started', source: 'ytultra-direct' } });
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
    try {
      const info = await fetchInfo(url, platform);
      title = info.title;
    } catch {
      title = 'audio';
    }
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
  const url = platform === 'vimeo' ? toEmbedUrl(req.validated.url) : req.validated.url;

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
    try {
      const info = await fetchInfo(url, platform);
      title = info.title;
    } catch {
      title = 'audio';
    }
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
      platform,
      type: 'transcript',
      status: 'started',
    },
  });
  logUsage(req.user, 'transcribe', { platform });
});

/**
 * POST /api/thumbnail
 * YouTube via same ytultra URL: download video on server → ffmpeg frame →
 * server /download/*.jpg link. Other platforms: 422 (use /api/thumbnail CDN proxy on frontend).
 */
export const downloadUniversalThumbnail = wrapAsync(async (req, res) => {
  const detected = detectPlatform(req.validated.url);
  const platform = detected ? detected.platform : 'generic';
  const url = req.validated.url;
  if (platform !== 'youtube') {
    throw Errors.ValidationError('Server-side thumbnails support YouTube URLs only');
  }
  let title = 'thumbnail';
  if (ytultraEnabled()) {
    try {
      const yt = await fetchYtultraInfo(url);
      if (yt.title) title = yt.title;
    } catch (err) {
      logger.warn({ err: err.message }, 'ytultra thumbnail title failed');
    }
  }
  const job = jobStore.create({
    type: 'thumbnail', platform, url, title,
    userId: req.user?.id || null, source: 'ytultra',
  });
  downloadQueue.add(() => downloadThumbnail(job)).catch((err) => {
    jobStore.update(job.id, { status: JobStatus.FAILED, error: err.message || String(err), completedAt: Date.now() });
  });
  res.status(202).json({
    success: true,
    data: { job_id: job.id, platform, type: 'thumbnail', status: 'started', source: 'ytultra' },
  });
  logUsage(req.user, 'thumbnail', { platform });
});
