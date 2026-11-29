import { fetchInfo } from '../../core/ytdlp.js';
import { downloadVideo, downloadAudio } from '../../core/download.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { formatBytes, formatDuration } from '../../utils/format.js';
import { wrapAsync } from '../../middlewares/error.js';
import { config } from '../../config/index.js';
import { Errors } from '../../utils/HttpError.js';

/* ─── helpers ─── */

// One `fetchInfo` spawns a Python yt-dlp process. The UI calls /info when a
// link is pasted and again when Customize opens; without dedupe this stacks
// many concurrent extractor processes and exhausts the dyno memory. Cache the
// in-flight promise per URL for a short window and bound the cache size.
const INFO_CACHE_TTL_MS = 60_000;
const INFO_CACHE_MAX = 64;
const infoCache = new Map(); // url -> { at, promise }

function cachedKickInfo(url) {
    const now = Date.now();
    const hit = infoCache.get(url);
    if (hit && now - hit.at < INFO_CACHE_TTL_MS) return hit.promise;
    if (hit) infoCache.delete(url);
    if (infoCache.size >= INFO_CACHE_MAX) {
        const oldest = infoCache.keys().next().value;
        if (oldest !== undefined) infoCache.delete(oldest);
    }
    // Info lookups are interactive: never let an abandoned browser request
    // leave a 30-minute yt-dlp process running on the server.
    const timeoutMs = Math.min(45_000, Math.max(10_000, config.maxDownloadTime * 1000));
    const promise = fetchInfo(url, 'kick', { timeoutMs }).catch((err) => {
        if (infoCache.get(url)?.promise === promise) infoCache.delete(url);
        throw err;
    });
    infoCache.set(url, { at: now, promise });
    return promise;
}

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

export const getKickInfo = wrapAsync(async (req, res) => {
    const { url } = req.validated;
    const info = await cachedKickInfo(url);

    // Kick clips expose a single HLS playlist with no vcodec/acodec metadata.
    // Treat stream-only formats as video so clients get a usable format_id.
    const isVideo = (f) => (f.vcodec && f.vcodec !== 'none') || (!f.acodec || f.acodec === 'none');
    const isAudio = (f) => f.acodec && f.acodec !== 'none';
    const formats = Array.isArray(info.formats) ? info.formats : [];

    const data = {
        id: info.id,
        platform: 'kick',
        title: info.title || info.description,
        url: info.original_url || info.webpage_url,
        duration: info.duration,
        durationStr: formatDuration(info.duration),
        thumbnail: info.thumbnail,
        uploader: info.uploader || info.creator,
        channel: info.channel || info.uploader,
        uploadDate: info.upload_date || info.timestamp ? new Date(info.timestamp * 1000).toISOString() : null,
        description: info.description,
        viewCount: info.view_count,
        isLive: Boolean(info.is_live || info.live_status === 'is_live'),
        liveStatus: info.live_status || null,
        concurrentViewCount: info.concurrent_view_count ?? null,
        extractor: info.extractor_key,
        videoFormats: formats.filter(isVideo).map(mapFormat),
        audioFormats: formats.filter(isAudio).map(mapFormat),
        bestFormat: info.format_id ? mapFormat(info) : null,
        filesize: info.filesize ?? info.filesize_approx ?? null,
    };

    res.json({ success: true, data });
});

export const downloadKickVideo = wrapAsync(async (req, res) => {
    const { url, formatId, quality, container, liveDuration } = req.validated;

    let info = null;
    let title;
    try {
        info = await cachedKickInfo(url);
        title = info.title || info.description || 'kick-video';
    } catch {
        title = 'kick-video';
    }

    const isLive = Boolean(info?.is_live || info?.live_status === 'is_live');
    if (isLive && !liveDuration) {
        throw Errors.ValidationError(
            'This is a live Kick stream. Add live_duration (seconds) to record a bounded segment, e.g. {"live_duration": 60}.',
        );
    }
    const maxLiveDuration = Math.max(5, config.maxDownloadTime - 120);
    if (isLive && liveDuration > maxLiveDuration) {
        throw Errors.ValidationError(
            `live_duration is too long for this server (max ${maxLiveDuration}s; raise MAX_DOWNLOAD_TIME to record longer).`,
        );
    }

    const job = jobStore.create({
        type: 'video',
        platform: 'kick',
        url,
        formatId,
        quality,
        container,
        liveDuration: isLive ? liveDuration : undefined,
        isLive,
        title,
        userId: req.user?.id || null,
    });

    downloadQueue
        .add(() => downloadVideo(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, platform: 'kick', status: 'started' } });
});

export const downloadKickAudio = wrapAsync(async (req, res) => {
    const { url, format, quality } = req.validated;

    let title;
    try {
        const info = await cachedKickInfo(url);
        title = info.title || info.description || 'kick-audio';
    } catch {
        title = 'kick-audio';
    }

    const job = jobStore.create({ type: 'audio', platform: 'kick', url, format, quality, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadAudio(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, platform: 'kick', status: 'started' } });
});
