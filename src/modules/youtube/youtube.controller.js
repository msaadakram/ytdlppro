import { fetchInfo } from '../../core/ytdlp.js';
import { downloadVideo, downloadAudio, downloadViaDirectUrl } from '../../core/download.js';
import { downloadThumbnail } from '../../core/thumbnail.js';
import { fetchYtultraInfo, resolveYtultraDirectUrl, ytultraEnabled, ytultraDirectEnabled } from '../../core/ytultra.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { formatBytes, formatDuration } from '../../utils/format.js';
import { Errors } from '../../utils/HttpError.js';
import { wrapAsync } from '../../middlewares/error.js';
import logger from '../../utils/logger.js';

/* ─── helpers ─── */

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
        filesizeStr: formatBytes(f.filesize ?? f.filesize_approx ?? 0),
        qualityLabel: f.format_note || null,
        protocol: f.protocol,
        url: undefined,
    };
}

/* ─── handlers ─── */

export const getYouTubeInfo = wrapAsync(async (req, res) => {
    const { url } = req.validated;
    // Primary: ytultra direct API (fast, no bot-check). Fallback: yt-dlp.
    if (ytultraEnabled()) {
        try {
            const yt = await fetchYtultraInfo(url);
            const data = {
                id: null,
                platform: 'youtube',
                title: yt.title,
                url,
                duration: yt.duration,
                durationStr: formatDuration(yt.duration),
                thumbnail: yt.thumbnail,
                uploader: null,
                channel: null,
                channelId: null,
                uploadDate: null,
                description: null,
                viewCount: null,
                likeCount: null,
                subtitles: [],
                automaticCaptions: [],
                chapters: [],
                extractor: 'ytultra',
                source: 'ytultra',
                videoFormats: yt.videoFormats.map((f) => ({
                    format_id: f.format_id,
                    ext: f.ext,
                    resolution: f.resolution,
                    height: f.height,
                    filesize: f.filesize,
                    filesizeStr: formatBytes(f.filesize || 0),
                    qualityLabel: f.format_note,
                    protocol: f.protocol,
                    url: undefined,
                })),
                audioFormats: yt.audioFormats.map((f) => ({
                    format_id: f.format_id,
                    ext: f.ext,
                    filesize: f.filesize,
                    filesizeStr: formatBytes(f.filesize || 0),
                    qualityLabel: f.format_note,
                    protocol: f.protocol,
                    url: undefined,
                })),
                bestFormat: yt.videoFormats[yt.videoFormats.length - 1] || null,
                filesize: null,
            };
            return res.json({ success: true, data });
        } catch (err) {
            logger.warn({ err: err.message }, 'ytultra info failed, falling back to yt-dlp');
        }
    }
    const info = await fetchInfo(url, 'youtube');

    const isVideo = (f) => f.vcodec !== 'none' && f.ext !== 'mhtml' && Boolean(f.vcodec || f.resolution || ['mp4', 'webm', 'mkv', 'mov', 'm4v', 'avi', '3gp', 'ts'].includes(String(f.ext || '').toLowerCase()) || f.width || f.height);
    const isAudio = (f) => f.acodec !== 'none' && Boolean(f.acodec || ['mp3', 'm4a', 'aac', 'opus', 'ogg', 'wav', 'flac', 'weba'].includes(String(f.ext || '').toLowerCase()));
    const formats = Array.isArray(info.formats) ? info.formats : [];

    const subtitles = info.subtitles ? Object.keys(info.subtitles) : [];
    const autoCaptions = info.automatic_captions ? Object.keys(info.automatic_captions) : [];

    const data = {
        id: info.id,
        platform: 'youtube',
        title: info.title,
        url: info.original_url || info.webpage_url,
        duration: info.duration,
        durationStr: formatDuration(info.duration),
        thumbnail: info.thumbnail,
        uploader: info.uploader,
        channel: info.channel,
        channelId: info.channel_id,
        uploadDate: info.upload_date,
        description: info.description,
        viewCount: info.view_count,
        likeCount: info.like_count,
        dislikeCount: info.dislike_count,
        averageRating: info.average_rating,
        categories: info.categories,
        tags: info.tags,
        subtitles,
        automaticCaptions: autoCaptions,
        chapters: info.chapters,
        playlist: info.playlist,
        extractor: info.extractor_key,
        videoFormats: formats.filter(isVideo).map(mapFormat),
        audioFormats: formats.filter(isAudio).map(mapFormat),
        bestFormat: info.format_id ? mapFormat(info) : null,
        filesize: info.filesize ?? info.filesize_approx ?? null,
    };

    res.json({ success: true, data });
});

export const downloadYouTubeVideo = wrapAsync(async (req, res) => {
    const { url, formatId, quality, container } = req.validated;

    // Pipeline: DETAILS via ytultra (no bot-check) → BYTES via yt-dlp into
    // our server → our own /download/* link. (Direct googlevideo URLs are
    // IP-locked to ytultra's network; only used when explicitly opted in.)
    if (ytultraDirectEnabled()) {
        try {
            const { directUrl, title: ytTitle } = await resolveYtultraDirectUrl(url, { quality, formatId, wantAudio: false });
            const job = jobStore.create({ type: 'video', platform: 'youtube', url, formatId, quality, container, title: ytTitle || 'video', userId: req.user?.id || null, source: 'ytultra-direct' });
            downloadQueue.add(async () => {
                try {
                    await downloadViaDirectUrl(job, directUrl);
                } catch (directErr) {
                    logger.warn({ jobId: job.id, err: directErr.message }, 'ytultra direct video failed (likely 403 IP-lock), falling back to yt-dlp');
                    jobStore.update(job.id, { status: JobStatus.QUEUED, error: null, progress: 0 });
                    await downloadVideo(job);
                }
            }).catch((err) => {
                jobStore.update(job.id, { status: JobStatus.FAILED, error: err.message || String(err), completedAt: Date.now() });
            });
            return res.status(202).json({ success: true, data: { jobId: job.id, platform: 'youtube', status: 'started', source: 'ytultra-direct' } });
        } catch (err) {
            logger.warn({ err: err.message }, 'ytultra video resolve failed, falling back to yt-dlp');
        }
    }

    // Details via ytultra (fast), bytes via yt-dlp into our server.
    let title;
    if (ytultraEnabled()) {
        try {
            const yt = await fetchYtultraInfo(url);
            title = yt.title || 'video';
        } catch {
            /* fall through to yt-dlp info */
        }
    }
    if (!title) {
        try {
            const info = await fetchInfo(url, 'youtube');
            title = info.title;
        } catch {
            title = 'video';
        }
    }

    const job = jobStore.create({ type: 'video', platform: 'youtube', url, formatId, quality, container, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadVideo(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, platform: 'youtube', status: 'started' } });
});

export const downloadYouTubeAudio = wrapAsync(async (req, res) => {
    const { url, format, quality } = req.validated;

    // Pipeline: DETAILS via ytultra → MUSIC bytes via yt-dlp into our server
    // (extract + ffmpeg transcode) → our own /download/* link.
    if (ytultraDirectEnabled()) {
        try {
            const { directUrl, title: ytTitle } = await resolveYtultraDirectUrl(url, { wantAudio: true });
            const job = jobStore.create({ type: 'audio', platform: 'youtube', url, format, quality, title: ytTitle || 'audio', userId: req.user?.id || null, source: 'ytultra-direct' });
            downloadQueue.add(async () => {
                try {
                    await downloadViaDirectUrl(job, directUrl);
                } catch (directErr) {
                    logger.warn({ jobId: job.id, err: directErr.message }, 'ytultra direct music failed (likely 403 IP-lock), falling back to yt-dlp');
                    jobStore.update(job.id, { status: JobStatus.QUEUED, error: null, progress: 0 });
                    await downloadAudio(job);
                }
            }).catch((err) => {
                jobStore.update(job.id, { status: JobStatus.FAILED, error: err.message || String(err), completedAt: Date.now() });
            });
            return res.status(202).json({ success: true, data: { jobId: job.id, platform: 'youtube', status: 'started', source: 'ytultra-direct' } });
        } catch (err) {
            logger.warn({ err: err.message }, 'ytultra audio resolve failed, falling back to yt-dlp');
        }
    }

    let title;
    if (ytultraEnabled()) {
        try {
            const yt = await fetchYtultraInfo(url);
            title = yt.title || 'audio';
        } catch {
            /* fall through to yt-dlp info */
        }
    }
    if (!title) {
        try {
            const info = await fetchInfo(url, 'youtube');
            title = info.title;
        } catch {
            title = 'audio';
        }
    }

    const job = jobStore.create({ type: 'audio', platform: 'youtube', url, format, quality, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadAudio(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, platform: 'youtube', status: 'started' } });
});

export const downloadYouTubeThumbnail = wrapAsync(async (req, res) => {
    const { url } = req.validated;
    let title = 'thumbnail';
    if (ytultraEnabled()) {
        try {
            const yt = await fetchYtultraInfo(url);
            if (yt.title) title = yt.title;
        } catch { /* fallback title */ }
    } else {
        try {
            const info = await fetchInfo(url, 'youtube');
            title = info.title || title;
        } catch { /* keep default */ }
    }
    const job = jobStore.create({ type: 'thumbnail', platform: 'youtube', url, title, userId: req.user?.id || null, source: 'ytultra' });
    downloadQueue.add(() => downloadThumbnail(job)).catch((err) => {
        jobStore.update(job.id, { status: JobStatus.FAILED, error: err.message || String(err), completedAt: Date.now() });
    });
    res.status(202).json({ success: true, data: { jobId: job.id, platform: 'youtube', status: 'started', source: 'ytultra' } });
});
