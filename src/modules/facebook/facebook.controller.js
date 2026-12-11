import { fetchInfo } from '../../core/ytdlp.js';
import { downloadVideo, downloadAudio } from '../../core/download.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { formatDuration } from '../../utils/format.js';
import { Errors, HttpError } from '../../utils/HttpError.js';
import { wrapAsync } from '../../middlewares/error.js';
import {
    INFO_FETCH_TIMEOUT_MS,
    classifyMediaFetchError,
    formatSizeOrNull,
    mapStandardFormat, partitionFormats,
    mapThumbnails,
    safeFetchTitle,
    safeUploadDate,
} from '../../utils/platformHelpers.js';

/* ─── handlers ─── */

export const getFacebookInfo = wrapAsync(async (req, res) => {
    const { url } = req.validated;
    let info;
    try {
        info = await fetchInfo(url, 'facebook', { timeoutMs: INFO_FETCH_TIMEOUT_MS });
    } catch (err) {
        const classified = classifyMediaFetchError(err, 'facebook');
        if (classified !== err && classified instanceof HttpError) {
            throw classified;
        }
        // Facebook serves login-wall HTML to datacenter IPs, which surfaces
        // as parse/format errors. Point at the fix instead of raw output.
        throw new HttpError(
            422,
            'VIDEO_FETCH_FAILED',
            `${err.message || 'Facebook extraction failed.'} Tip: Facebook usually requires a logged-in session — add account cookies via Admin → Platform Cookies → Facebook, then retry.`,
        );
    }

    const { videoFormats, audioFormats, audioOnlyFormats } = partitionFormats(info);
    const size = info.filesize ?? info.filesize_approx ?? null;

    const data = {
        id: info.id,
        platform: 'facebook',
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
        commentCount: info.comment_count,
        shareCount: info.repost_count,
        extractor: info.extractor_key,
        videoFormats,
        audioFormats,
        audioOnlyFormats,
        bestFormat: info.format_id ? mapStandardFormat(info) : null,
        filesize: size,
        filesizeStr: formatSizeOrNull(size),
    };

    res.json({ success: true, data });
});

export const downloadFacebookVideo = wrapAsync(async (req, res) => {
    const { url, formatId, quality, container } = req.validated;
    const title = await safeFetchTitle(fetchInfo, url, 'facebook', 'facebook-video');

    const job = jobStore.create({ type: 'video', platform: 'facebook', url, formatId, quality, container, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadVideo(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, job_id: job.id, platform: 'facebook', status: 'started' } });
});

export const downloadFacebookAudio = wrapAsync(async (req, res) => {
    const { url, format, quality } = req.validated;
    const title = await safeFetchTitle(fetchInfo, url, 'facebook', 'facebook-audio');

    const job = jobStore.create({ type: 'audio', platform: 'facebook', url, format, quality, title, userId: req.user?.id || null });

    downloadQueue
        .add(() => downloadAudio(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    res.status(202).json({ success: true, data: { jobId: job.id, job_id: job.id, platform: 'facebook', status: 'started' } });
});
