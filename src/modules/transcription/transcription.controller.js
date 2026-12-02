import { fetchInfo } from '../../core/ytdlp.js';
import { fetchYtultraInfo, ytultraEnabled } from '../../core/ytultra.js';
import { transcribeAudio } from '../../core/transcription.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { detectPlatform } from '../../utils/platformDetector.js';
import { toEmbedUrl } from '../vimeo/vimeo.utils.js';
import { normalizeNiconicoUrl } from '../niconico/niconico.utils.js';
import { Errors } from '../../utils/HttpError.js';
import { wrapAsync } from '../../middlewares/error.js';
import { logUsage } from '../../core/usage.js';
import logger from '../../utils/logger.js';
import { TITLE_FETCH_TIMEOUT_MS } from '../../utils/platformHelpers.js';

/**
 * POST /api/transcribe
 * Accept any URL, auto-detect platform, enqueue a transcription job.
 * The backend downloads audio from the video, transcribes it with Groq Whisper,
 * and returns the transcript text in the job result.
 */
export const transcribeMedia = wrapAsync(async (req, res) => {
    const { format, language } = req.validated;

    const detected = detectPlatform(req.validated.url);
    const platform = detected ? detected.platform : 'generic';
    const url =
        platform === 'vimeo'
            ? toEmbedUrl(req.validated.url)
            : platform === 'niconico'
                ? normalizeNiconicoUrl(req.validated.url)
                : req.validated.url;

    let title;
    let duration = null;
    if (platform === 'youtube' && ytultraEnabled()) {
        try {
            const yt = await fetchYtultraInfo(url);
            title = yt.title || 'audio';
            if (Number.isFinite(yt.duration)) duration = yt.duration;
        } catch (err) {
            logger.warn({ err: err.message }, 'ytultra transcribe title failed, falling back to yt-dlp');
        }
    }
    if (title === undefined) {
        try {
            const info = await fetchInfo(url, platform, { timeoutMs: TITLE_FETCH_TIMEOUT_MS });
            title = info.title;
            if (Number.isFinite(info.duration)) duration = info.duration;
        } catch {
            title = 'audio';
        }
    }

    // Fail fast: Groq caps audio at 25MB (~20 min of m4a). Reject doomed
    // jobs here instead of burning queue time + bandwidth first.
    if (duration && duration * 20000 > 25 * 1024 * 1024) {
        throw Errors.ValidationError(
            `This video is about ${Math.round(duration / 60)} minutes long — its audio would exceed Groq's 25MB transcription limit. Try a video under ~20 minutes.`,
        );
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

    downloadQueue
        .add(() => transcribeAudio(job))
        .catch((err) => {
            jobStore.update(job.id, {
                status: JobStatus.FAILED,
                error: err.message || String(err),
                completedAt: Date.now(),
            });
        });

    // Usage keeps its detected-platform label here; metered() only enforces.
    logUsage(req.user, 'transcribe', { platform });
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
});
