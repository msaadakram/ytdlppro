import { fetchInfo } from '../../core/ytdlp.js';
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

export const getPinterestInfo = wrapAsync(async (req, res) => {
    const { url } = req.validated;
    let info;
    try {
        info = await fetchInfo(url, 'pinterest', { timeoutMs: INFO_FETCH_TIMEOUT_MS });
    } catch (err) {
        throw classifyMediaFetchError(err, 'pinterest');
    }

    const isVideo = (f) => f.vcodec && f.vcodec !== 'none';
    const isAudio = (f) => f.acodec && f.acodec !== 'none';
    const isAudioOnly = (f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none';
    const formats = Array.isArray(info.formats) ? info.formats : [];
    const size = info.filesize ?? info.filesize_approx ?? null;

    const data = {
        id: info.id,
        platform: 'pinterest',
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

export const downloadPinterestVideo = wrapAsync(async (req, res) => {
    const { url, formatId, quality, container } = req.validated;
    const title = await safeFetchTitle(fetchInfo, url, 'pinterest', 'pinterest-video');

    const job = jobStore.create({ type: 'video', platform: 'pinterest', url, formatId, quality, container, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadVideo(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, job_id: job.id, platform: 'pinterest', status: 'started' } });
});

export const downloadPinterestAudio = wrapAsync(async (req, res) => {
    const { url, format, quality } = req.validated;
    const title = await safeFetchTitle(fetchInfo, url, 'pinterest', 'pinterest-audio');

    const job = jobStore.create({ type: 'audio', platform: 'pinterest', url, format, quality, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadAudio(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, job_id: job.id, platform: 'pinterest', status: 'started' } });
});
