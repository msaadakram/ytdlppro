import { fetchInfo } from '../../core/ytdlp.js';
import { downloadVideo, downloadAudio } from '../../core/download.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { formatBytes, formatDuration } from '../../utils/format.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';
import { isAllowedNiconicoThumbUrl, normalizeNiconicoUrl } from './niconico.utils.js';

/* ─── helpers ─── */

function safeUploadDate(info) {
    if (typeof info.timestamp === 'number' && Number.isFinite(info.timestamp)) {
        return new Date(info.timestamp * 1000).toISOString();
    }
    if (typeof info.upload_date === 'string' && /^\d{8}$/.test(info.upload_date)) {
        return `${info.upload_date.slice(0, 4)}-${info.upload_date.slice(4, 6)}-${info.upload_date.slice(6, 8)}`;
    }
    return null;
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

export const getNiconicoInfo = wrapAsync(async (req, res) => {
    const url = normalizeNiconicoUrl(req.validated.url);
    const info = await fetchInfo(url, 'niconico');

    const isVideo = (f) => f.vcodec && f.vcodec !== 'none';
    const isAudio = (f) => f.acodec && f.acodec !== 'none';
    const isAudioOnly = (f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none';
    const formats = Array.isArray(info.formats) ? info.formats : [];
    const thumbnails = Array.isArray(info.thumbnails)
        ? info.thumbnails
            .filter((t) => t && t.url)
            .map((t) => ({ id: t.id || null, url: t.url, width: t.width || null, height: t.height || null }))
        : [];

    const data = {
        id: info.id,
        platform: 'niconico',
        title: info.title || info.description,
        url: info.original_url || info.webpage_url,
        duration: info.duration,
        durationStr: formatDuration(info.duration),
        thumbnail: info.thumbnail,
        thumbnails,
        uploader: info.uploader || info.creator,
        channel: info.channel || info.uploader,
        uploadDate: safeUploadDate(info),
        description: info.description,
        tags: Array.isArray(info.tags) ? info.tags : [],
        viewCount: info.view_count,
        commentCount: info.comment_count ?? null,
        likeCount: info.like_count ?? null,
        extractor: info.extractor_key,
        videoFormats: formats.filter(isVideo).map(mapFormat),
        audioFormats: formats.filter(isAudio).map(mapFormat),
        audioOnlyFormats: formats.filter(isAudioOnly).map(mapFormat),
        bestFormat: info.format_id ? mapFormat(info) : null,
        filesize: info.filesize ?? info.filesize_approx ?? null,
        filesizeStr: formatBytes(info.filesize ?? info.filesize_approx ?? 0),
    };

    res.json({ success: true, data });
});

export const downloadNiconicoVideo = wrapAsync(async (req, res) => {
    const { formatId, quality, container } = req.validated;
    const url = normalizeNiconicoUrl(req.validated.url);

    let title;
    try {
        const info = await fetchInfo(url, 'niconico');
        title = info.title || info.description || 'niconico-video';
    } catch {
        title = 'niconico-video';
    }

    const job = jobStore.create({ type: 'video', platform: 'niconico', url, formatId, quality, container, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadVideo(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, platform: 'niconico', status: 'started' } });
});

export const downloadNiconicoAudio = wrapAsync(async (req, res) => {
    const { format, quality } = req.validated;
    const url = normalizeNiconicoUrl(req.validated.url);

    let title;
    try {
        const info = await fetchInfo(url, 'niconico');
        title = info.title || info.description || 'niconico-audio';
    } catch {
        title = 'niconico-audio';
    }

    const job = jobStore.create({ type: 'audio', platform: 'niconico', url, format, quality, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadAudio(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, platform: 'niconico', status: 'started' } });
});

/**
 * GET /api/niconico/thumbnail?url=<encoded-nimg-url>
 * Safe image proxy restricted strictly to official NicoNico image CDNs so
 * frontend canvas exporters can convert OGP artwork without CORS taint.
 */
export const proxyNiconicoThumbnail = wrapAsync(async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || !isAllowedNiconicoThumbUrl(rawUrl)) {
        throw Errors.ValidationError('A valid NicoNico CDN thumbnail URL is required');
    }

    const upstream = await fetch(rawUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NicoDownloader/4.2)' },
        signal: AbortSignal.timeout(12000),
    });
    if (!upstream.ok) {
        throw Errors.DownloadFailed(`Upstream thumbnail CDN returned HTTP ${upstream.status}`);
    }

    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) {
        throw Errors.ValidationError('Upstream URL did not return an image');
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buffer);
});
