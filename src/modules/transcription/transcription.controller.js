import { fetchInfo } from '../../core/ytdlp.js';
import { transcribeAudio } from '../../core/transcription.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { downloadQueue } from '../../queue/index.js';
import { detectPlatform } from '../../utils/platformDetector.js';
import { Errors } from '../../utils/HttpError.js';
import { wrapAsync } from '../../middlewares/error.js';
import { logUsage } from '../../core/usage.js';

/**
 * POST /api/transcribe
 * Accept any URL, auto-detect platform, enqueue a transcription job.
 * The backend downloads audio from the video, transcribes it with Groq Whisper,
 * and returns the transcript text in the job result.
 */
export const transcribeMedia = wrapAsync(async (req, res) => {
    const { url, format, language } = req.validated;

    const detected = detectPlatform(url);
    const platform = detected ? detected.platform : 'generic';

    let title;
    let duration = null;
    try {
        const info = await fetchInfo(url, platform);
        title = info.title;
        if (Number.isFinite(info.duration)) duration = info.duration;
    } catch {
        title = 'audio';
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
            platform,
            type: 'transcript',
            status: 'started',
        },
    });
});
