import { fetchInfo } from '../../core/ytdlp.js';
import { toEmbedUrl } from './vimeo.utils.js';
import { downloadVideo, downloadAudio } from '../../core/download.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { formatDuration } from '../../utils/format.js';
import { wrapAsync } from '../../middlewares/error.js';
import {
    INFO_FETCH_TIMEOUT_MS,
    classifyMediaFetchError,
    formatSizeOrNull,
    mapStandardFormat,
    mapThumbnails,
    safeFetchTitle,
    safeUploadDate,
} from '../../utils/platformHelpers.js';

/* ─── handlers ─── */

export const getVimeoInfo = wrapAsync(async (req, res) => {
    const url = toEmbedUrl(req.validated.url);
    let info;
    try {
        info = await fetchInfo(url, 'vimeo', { timeoutMs: INFO_FETCH_TIMEOUT_MS });
    } catch (err) {
        throw classifyMediaFetchError(err, 'vimeo');
    }

    const isVideo = (f) => f.vcodec && f.vcodec !== 'none';
    const isAudio = (f) => f.acodec && f.acodec !== 'none';
    const isAudioOnly = (f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none';
    const formats = Array.isArray(info.formats) ? info.formats : [];
    const size = info.filesize ?? info.filesize_approx ?? null;

    const data = {
        id: info.id,
        platform: 'vimeo',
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
        viewCount: info.view_count,
        likeCount: info.like_count,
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

export const downloadVimeoVideo = wrapAsync(async (req, res) => {
    const { formatId, quality, container } = req.validated;
    const url = toEmbedUrl(req.validated.url);
    const title = await safeFetchTitle(fetchInfo, url, 'vimeo', 'vimeo-video');

    const job = jobStore.create({ type: 'video', platform: 'vimeo', url, formatId, quality, container, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadVideo(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, job_id: job.id, platform: 'vimeo', status: 'started' } });
});

export const downloadVimeoAudio = wrapAsync(async (req, res) => {
    const { format, quality } = req.validated;
    const url = toEmbedUrl(req.validated.url);
    const title = await safeFetchTitle(fetchInfo, url, 'vimeo', 'vimeo-audio');

    const job = jobStore.create({ type: 'audio', platform: 'vimeo', url, format, quality, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadAudio(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, job_id: job.id, platform: 'vimeo', status: 'started' } });
});
