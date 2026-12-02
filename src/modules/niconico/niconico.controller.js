import { fetchInfo } from '../../core/ytdlp.js';
import { downloadVideo, downloadAudio } from '../../core/download.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { formatDuration } from '../../utils/format.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';
import { isAllowedNiconicoThumbUrl, normalizeNiconicoUrl } from './niconico.utils.js';
import {
    INFO_FETCH_TIMEOUT_MS,
    classifyMediaFetchError,
    formatSizeOrNull,
    mapStandardFormat,
    mapThumbnails,
    safeFetchTitle,
    safeUploadDate,
} from '../../utils/platformHelpers.js';

const MAX_PROXY_IMAGE_BYTES = 15 * 1024 * 1024;

/* ─── handlers ─── */

export const getNiconicoInfo = wrapAsync(async (req, res) => {
    const url = normalizeNiconicoUrl(req.validated.url);
    let info;
    try {
        info = await fetchInfo(url, 'niconico', { timeoutMs: INFO_FETCH_TIMEOUT_MS });
    } catch (err) {
        throw classifyMediaFetchError(err, 'NicoNico');
    }

    const isVideo = (f) => f.vcodec && f.vcodec !== 'none';
    const isAudio = (f) => f.acodec && f.acodec !== 'none';
    const isAudioOnly = (f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none';
    const formats = Array.isArray(info.formats) ? info.formats : [];
    const size = info.filesize ?? info.filesize_approx ?? null;

    const data = {
        id: info.id,
        platform: 'niconico',
        title: info.title || info.description,
        url: info.original_url || info.webpage_url,
        duration: info.duration,
        durationStr: formatDuration(info.duration),
        thumbnail: info.thumbnail,
        thumbnails: mapThumbnails(info),
        uploader: info.uploader || info.creator,
        channel: info.channel || info.uploader,
        uploadDate: safeUploadDate(info),
        description: info.description,
        tags: Array.isArray(info.tags) ? info.tags : [],
        viewCount: info.view_count,
        commentCount: info.comment_count ?? null,
        likeCount: info.like_count ?? null,
        extractor: info.extractor_key,
        videoFormats: formats.filter(isVideo).map(mapStandardFormat),
        audioFormats: formats.filter(isAudio).map(mapStandardFormat),
        audioOnlyFormats: formats.filter(isAudioOnly).map(mapStandardFormat),
        bestFormat: info.format_id ? mapStandardFormat(info) : null,
        filesize: size,
        filesizeStr: formatSizeOrNull(size),
    };

    res.json({ success: true, data });
});

export const downloadNiconicoVideo = wrapAsync(async (req, res) => {
    const { formatId, quality, container } = req.validated;
    const url = normalizeNiconicoUrl(req.validated.url);
    const title = await safeFetchTitle(fetchInfo, url, 'niconico', 'niconico-video');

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

    res.status(202).json({ success: true, data: { jobId: job.id, job_id: job.id, platform: 'niconico', status: 'started' } });
});

export const downloadNiconicoAudio = wrapAsync(async (req, res) => {
    const { format, quality } = req.validated;
    const url = normalizeNiconicoUrl(req.validated.url);
    const title = await safeFetchTitle(fetchInfo, url, 'niconico', 'niconico-audio');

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

    res.status(202).json({ success: true, data: { jobId: job.id, job_id: job.id, platform: 'niconico', status: 'started' } });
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
    if (upstream.url && !isAllowedNiconicoThumbUrl(upstream.url)) {
        throw Errors.ValidationError('Redirected thumbnail URL is outside allowed NicoNico CDNs');
    }

    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) {
        throw Errors.ValidationError('Upstream URL did not return an image');
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (buffer.length > MAX_PROXY_IMAGE_BYTES) {
        throw Errors.ValidationError('Upstream thumbnail image exceeds size limit');
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buffer);
});
