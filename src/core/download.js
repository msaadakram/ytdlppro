import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { config } from '../config/index.js';
import logger from '../utils/logger.js';
import { Errors } from '../utils/HttpError.js';
import { sanitizeFilename, formatBytes } from '../utils/format.js';
import { runDownload, isFormatUnavailableError } from './ytdlp.js';
import { downloadDirectToFile } from './ytultra.js';
import { JobStatus, jobStore } from './jobStore.js';
import { recordDownload } from './usage.js';
import { moveFileSafe } from '../utils/platformHelpers.js';

const AUDIO_EXTS = ['mp3', 'm4a', 'wav', 'aac', 'opus', 'flac'];
const AUDIO_BITRATES = {
    mp3: { 320: '320K', 256: '256K', 192: '192K', 128: '128K' },
    m4a: { 320: '256K', 256: '256K', 192: '192K', 128: '128K' },
    aac: { 320: '256K', 256: '256K', 192: '192K', 128: '128K' },
};

export const VIDEO_QUALITIES = Object.freeze({
    '144p': 144,
    // Kick exposes 160p instead of 144p; keep it selectable by quality label.
    '160p': 160,
    '240p': 240,
    '360p': 360,
    '480p': 480,
    '720p': 720,
    '1080p': 1080,
    '1440p': 1440,
    '2160p': 2160,
    '4k': 2160,
    '4320p': 4320,
    '8k': 4320,
});

export const VIDEO_CONTAINERS = ['mp4', 'mkv', 'webm'];

export function supportedVideoQualities() {
    return [...Object.keys(VIDEO_QUALITIES), 'best', 'worst'];
}

/**
 * Build a yt-dlp format selector for a quality label.
 *
 * Resolution is applied with `-S res:<n>` rather than a height cap. Portrait
 * Shorts are rotated (240p is 240x426, 720p is 720x1280), so `height<=240`
 * matches nothing and the download fails even though the format exists.
 * yt-dlp's `res` field uses the smaller dimension, which works for both
 * landscape and portrait videos.
 */
function buildVideoFormat(quality) {
    if (!quality || quality === 'best') return 'bestvideo*+bestaudio/best';
    if (quality === 'worst') return 'worstvideo*+worstaudio/worst';
    return 'bestvideo*+bestaudio/best';
}

function buildVideoSort(quality) {
    const h = VIDEO_QUALITIES[quality];
    return h ? `res:${h}` : null;
}

export function supportedAudioFormats() {
    return [...AUDIO_EXTS];
}

/**
 * Resolve the directory ffmpeg/ffprobe live in. If the configured binary is a
 * bare name (e.g. "ffmpeg" resolved via PATH), there is no directory to pass
 * and we must NOT use --ffmpeg-location (yt-dlp would then look only inside
 * "."). If it is an absolute path, pass its containing directory.
 */
function maybeFfmpegLocation(args) {
    const bin = config.ffmpegBin;
    if (!bin) return;
    let dir;
    if (path.isAbsolute(bin)) {
        dir = path.dirname(bin);
    } else {
        // Resolve via PATH; if found, pass its directory; otherwise skip.
        try {
            const which = execFileSync('which', [bin], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
            dir = which ? path.dirname(which) : null;
        } catch {
            dir = null;
        }
    }
    if (dir) {
        args.unshift('--ffmpeg-location', dir);
    }
}

function outTemplate(jobId, ext) {
    const safeId = sanitizeFilename(jobId).slice(0, 40);
    return path.join(config.tempDir, `${safeId}_${Date.now()}.%(ext)s`);
}

/**
 * Download a video. If `formatId` is given (e.g. "137+140"), use it directly;
 * otherwise resolve by `quality` label (360p..4k) via buildVideoFormat.
 */
export async function downloadVideo(job) {
    const { url, formatId, quality, container, liveDuration } = job;
    const liveSeconds = Number(liveDuration);
    const isLiveRecording = Number.isInteger(liveSeconds) && liveSeconds > 0;
    // Live HLS has no known duration. Record exactly N seconds with ffmpeg's
    // input-side -t, then let yt-dlp finalize the MP4. Allow extra wall-clock
    // time for buffered segments and the final remux.
    const timeoutMs = isLiveRecording ? (liveSeconds + 180) * 1000 : undefined;
    // formatId is interpolated into yt-dlp `-f` — strict allowlist blocks
    // shell/flag injection via crafted format strings.
    if (formatId && formatId.trim() && !/^[A-Za-z0-9_+\/\-\[\]:<>=@~.,*?()| ]+$/.test(formatId.trim())) {
        throw Errors.ValidationError('Invalid format_id');
    }
    const outTpl = outTemplate(job.id, container || 'mp4');
    const format =
        formatId && formatId.trim()
            ? formatId.trim()
            : buildVideoFormat(quality);
    const qualitySort = formatId && formatId.trim() ? null : buildVideoSort(quality);
    // Kick quality IDs (160p/480p/1080p60) are combined video+audio HLS
    // renditions. yt-dlp would still run ffmpeg fixup/merge after the last
    // fragment, which can take minutes on a 10GB VOD and leaves the job at
    // 100% with no download URL. Skip ffmpeg entirely for these.
    const singleCombinedFormat = Boolean(formatId && formatId.trim() && !formatId.includes('+'));
    const requestedContainer = container || 'mp4';
    const wantRemuxSingle =
        singleCombinedFormat &&
        !isLiveRecording &&
        job.platform !== 'kick' &&
        Boolean(container && container !== 'mp4');
    const defaultNoFixup = singleCombinedFormat && !wantRemuxSingle;

    const buildArgs = (sel, { merge = true, noFixup = defaultNoFixup, remux = wantRemuxSingle, sortByRes = qualitySort } = {}) => {
        const a = [
            '--no-warnings',
            '--no-playlist',
            '--newline',
            '--no-mtime',
            '-o', outTpl,
            '-f', sel,
            ...(sortByRes ? ['-S', sortByRes] : []),
            ...(merge && !singleCombinedFormat ? ['--merge-output-format', requestedContainer] : []),
            ...(remux ? ['--remux-video', requestedContainer] : []),
            // noFixup: yt-dlp still shells to ffmpeg for fragment fixups even
            // on single files — `--fixup never` keeps a segfaulting binary
            // fully out of the loop.
            ...(noFixup ? ['--fixup', 'never'] : []),
            '--max-filesize', String(config.maxFileSize),
            // Live streams need ffmpeg (HLS is an endless manifest). `-t` on
            // the input side stops after N seconds; yt-dlp then remuxes the
            // captured segments into the requested container.
            ...(isLiveRecording ? [
                '--downloader', 'ffmpeg',
                '--downloader-args', `ffmpeg_i:-t ${liveSeconds}`,
            ] : []),
            url,
        ];
        maybeFfmpegLocation(a);
        return a;
    };

    // ffmpeg exit codes from yt-dlp, e.g. "ERROR: ffmpeg exited with code -11"
    // (-11 = SIGSEGV: the binary segfaulted mid-merge — corrupt static build,
    // CPU-incompatible instructions, or a mangled stream). A single-file
    // format needs NO ffmpeg merge, so it sidesteps the crash entirely.
    const isFfmpegCrash = (message) => /ffmpeg exited with code/i.test(message || '');

    try {
        return await runDownloadTask(job, buildArgs(format), { type: 'video', timeoutMs });
    } catch (err) {
        // Only retry with the broadest selector when no exact `format_id`
        // was chosen. If the user picked a quality/format, never silently
        // download a different one.
        const explicitFormat = Boolean(formatId && formatId.trim());
        // If a composite `video+audio` selector failed because the clip has NO audio track
        // (e.g. muted Reddit/Imgur/Pinterest/9GAG/Twitter clips), retry with the exact video ID alone.
        if (explicitFormat && formatId.includes('+') && isFormatUnavailableError(err.message)) {
            const videoOnlySelector = formatId.trim().split('+')[0];
            if (videoOnlySelector) {
                logger.warn({ jobId: job.id, formatId, retrySelector: videoOnlySelector }, 'composite format unavailable; retrying video-only selector');
                return runDownloadTask(
                    job,
                    buildArgs(videoOnlySelector, { merge: false, noFixup: !wantRemuxSingle, remux: wantRemuxSingle, sortByRes: null }),
                    { type: 'video', timeoutMs },
                );
            }
        }
        if (!explicitFormat && (format !== 'bestvideo*+bestaudio/best' || qualitySort) && isFormatUnavailableError(err.message)) {
            logger.warn({ jobId: job.id, format, sort: qualitySort, err: err.message }, 'video format unavailable; retrying with best');
            return runDownloadTask(job, buildArgs('bestvideo*+bestaudio/best', { sortByRes: null }), { type: 'video', timeoutMs });
        }
        // ffmpeg crashed (seen on Kick: code -11 segfault on merge AND on
        // fragment fixup — i.e. the binary segfaults on any invocation).
        // Retry as a single pre-muxed file with `--fixup never`: no merge,
        // no fixup, ffmpeg never executed. Live recordings must keep ffmpeg,
        // so skip this fallback for them.
        if (isFfmpegCrash(err.message) && !isLiveRecording && !formatId?.trim()) {
            const single = (container || 'mp4') === 'mp4' ? 'best[ext=mp4]/best' : 'best';
            logger.warn({ jobId: job.id, err: err.message }, 'ffmpeg crashed; retrying single-file with --fixup never (ffmpeg fully bypassed)');
            try {
                return await runDownloadTask(job, buildArgs(single, { merge: false, noFixup: true, remux: false }), { type: 'video', timeoutMs });
            } catch (retryErr) {
                throw Errors.DownloadFailed(
                    `Video merge crashed on the server (ffmpeg ${/code (-?\d+)/.exec(err.message)?.[1] || 'error'}) and the single-file fallback also failed (${retryErr.message}). ` +
                    `Operator: the static ffmpeg binary may be corrupt — re-run scripts/download-binaries.sh and check boot logs for the ffmpeg version line.`,
                );
            }
        }
        throw err;
    }
}

/**
 * Download + convert audio to the requested format/quality.
 */
export async function downloadAudio(job) {
    const { url, format, quality } = job;
    const fmt = (format || 'mp3').toLowerCase();
    if (!AUDIO_EXTS.includes(fmt)) throw Errors.ValidationError(`Unsupported audio format: ${fmt}`);

    const outTpl = outTemplate(job.id, fmt);
    const buildArgs = (withBitrate) => {
        const a = [
            '--no-warnings',
            '--no-playlist',
            '--newline',
            '--no-mtime',
            '-o', outTpl,
            '-x', // extract audio
            '--audio-format', fmt,
            '--audio-quality', '0',
            '--max-filesize', String(config.maxFileSize),
            url,
        ];
        maybeFfmpegLocation(a);

        // Use postprocessor args to set bitrate for lossy formats
        if (withBitrate) {
            const q = parseInt(quality || '320', 10);
            if (['mp3', 'm4a', 'aac'].includes(fmt)) {
                const br = AUDIO_BITRATES[fmt]?.[q] || `${q}K`;
                a.push('--postprocessor-args', `ffmpeg:-b:a ${br}`);
            } else if (fmt === 'opus') {
                a.push('--postprocessor-args', `ffmpeg:-b:a ${Math.min(q, 256)}K`);
            }
        }
        return a;
    };

    try {
        return await runDownloadTask(job, buildArgs(true), { type: 'audio' });
    } catch (err) {
        // Same fallback class as video: a failing postprocessor/bitrate
        // combo gets one plain retry before the job fails.
        if (isFormatUnavailableError(err.message)) {
            logger.warn({ jobId: job.id, err: err.message }, 'audio extract failed; retrying without custom bitrate');
            return runDownloadTask(job, buildArgs(false), { type: 'audio' });
        }
        throw err;
    }
}

async function runDownloadTask(job, args, { type, timeoutMs }) {
    jobStore.update(job.id, { status: JobStatus.DOWNLOADING, startedAt: Date.now() });
    recordDownload(jobStore.get(job.id) || job, 'started').catch(() => {});
    logger.info({ jobId: job.id, type }, 'download started');

    let lastFilename = null;

    try {
        const res = await runDownload(args, job.platform, {
            timeoutMs,
            onProgress: (p) => {
                jobStore.update(job.id, {
                    status: p.progress >= 100 ? JobStatus.PROCESSING : JobStatus.DOWNLOADING,
                    progress: p.progress,
                    speed: p.speed,
                    eta: p.eta,
                    downloaded: p.downloaded,
                    total: p.total,
                });
            },
            onFilename: (fn) => {
                lastFilename = fn;
            },
        });

        const target = resolveOutputFile(lastFilename || res.filename, job);
        if (!target || !fs.existsSync(target)) {
            throw Errors.DownloadFailed('Output file not found after download');
        }

        // Enforce max file size
        const stat = await fsp.stat(target);
        if (stat.size > config.maxFileSize) {
            await safeUnlink(target);
            throw Errors.DownloadFailed(`File exceeds max size ${formatBytes(config.maxFileSize)}`);
        }

        // Move from temp -> downloads with a safe name
        const ext = path.extname(target).slice(1) || (type === 'audio' ? 'mp3' : (job.container || 'mp4'));
        const finalName = `${sanitizeFilename(job.title || 'media').slice(0, 80) || 'media'}_${job.id.slice(0, 8)}.${ext}`;
        const finalPath = path.join(config.downloadDir, finalName);
        await moveFileSafe(target, finalPath);

        const finalStat = await fsp.stat(finalPath);
        const downloadUrl = `/download/${finalName}`;

        jobStore.update(job.id, {
            status: JobStatus.COMPLETED,
            progress: 100,
            filename: finalName,
            filepath: finalPath,
            size: finalStat.size,
            downloadUrl,
            completedAt: Date.now(),
        });
        try { jobStore.persist(); } catch { /* snapshot best-effort */ }

        // Persist to the user's download history (no-op for anonymous jobs).
        recordDownload(jobStore.get(job.id), 'completed').catch(() => {});

        logger.info({ jobId: job.id, size: finalStat.size, file: finalName }, 'download completed');
        return jobStore.get(job.id);
    } catch (err) {
        jobStore.update(job.id, {
            status: JobStatus.FAILED,
            error: err.message || String(err),
            completedAt: Date.now(),
        });
        // Record the failed attempt in the user's history too.
        recordDownload(jobStore.get(job.id), 'failed').catch(() => {});
        logger.error({ jobId: job.id, err: err.message }, 'download failed');
        throw err;
    }
}

/**
 * yt-dlp writes the final file with the actual extension; the template uses
 * %(ext)s so the real path differs from the template. Find any file in temp
 * whose name starts with the job's id prefix.
 */
function resolveOutputFile(reportedName, job) {
    if (reportedName && path.isAbsolute(reportedName) && fs.existsSync(reportedName)) {
        return reportedName;
    }
    if (reportedName) {
        const candidate = path.join(config.tempDir, path.basename(reportedName));
        if (fs.existsSync(candidate)) return candidate;
    }
    const prefix = sanitizeFilename(job.id).slice(0, 40);
    const files = fs.readdirSync(config.tempDir).filter((f) => f.startsWith(prefix));
    if (files.length === 0) return null;
    // pick the most recently modified
    let best = null;
    let bestMtime = 0;
    for (const f of files) {
        const full = path.join(config.tempDir, f);
        const st = fs.statSync(full);
        if (st.mtimeMs > bestMtime) {
            bestMtime = st.mtimeMs;
            best = full;
        }
    }
    return best;
}

async function safeUnlink(p) {
    try {
        await fsp.unlink(p);
    } catch {
        /* ignore */
    }
}

/**
 * Direct-URL download path for ytultra YouTube medias (no yt-dlp, no bot-check).
 * Streams the googlevideo URL to temp, optionally transcodes audio via ffmpeg,
 * then moves to downloads/ and marks the job COMPLETED (same contract as yt-dlp).
 */
export async function downloadViaDirectUrl(job, directUrl, { ext: forcedExt } = {}) {
    jobStore.update(job.id, { status: JobStatus.DOWNLOADING, startedAt: Date.now(), progress: 5 });
    recordDownload(jobStore.get(job.id) || job, 'started').catch(() => {});
    logger.info({ jobId: job.id, source: 'ytultra-direct' }, 'direct download started');
    const safeId = sanitizeFilename(job.id).slice(0, 40);
    const tmpExt = forcedExt || (job.type === 'audio' ? 'm4a' : (job.container || 'mp4'));
    const tmpPath = path.join(config.tempDir, `${safeId}_${Date.now()}.direct.${tmpExt}`);
    try {
        await downloadDirectToFile(directUrl, tmpPath, {
            maxBytes: config.maxFileSize,
            onProgress: (p) => jobStore.update(job.id, {
                status: JobStatus.DOWNLOADING,
                progress: p.progress,
                speed: p.speed,
                eta: p.eta,
                downloaded: p.downloaded,
                total: p.total,
            }),
        });

        let finalTmp = tmpPath;
        let outExt = path.extname(tmpPath).slice(1) || tmpExt;
        // Audio transcode: ytultra gives m4a; convert to requested fmt if needed.
        if (job.type === 'audio') {
            const want = (job.format || 'mp3').toLowerCase();
            if (want !== 'm4a' && AUDIO_EXTS.includes(want)) {
                const converted = path.join(config.tempDir, `${safeId}_${Date.now()}.conv.${want}`);
                await transcodeAudio(tmpPath, converted, want, job.quality);
                await safeUnlink(tmpPath);
                finalTmp = converted;
                outExt = want;
            } else {
                outExt = 'm4a';
            }
        }

        const stat = await fsp.stat(finalTmp);
        if (stat.size > config.maxFileSize) {
            await safeUnlink(finalTmp);
            throw Errors.DownloadFailed(`File exceeds max size ${formatBytes(config.maxFileSize)}`);
        }
        const kind = job.type === 'audio' ? (job.format || outExt) : (job.container || outExt);
        const finalName = `${sanitizeFilename(job.title || 'media').slice(0, 80) || 'media'}_${job.id.slice(0, 8)}.${kind === 'm4a' && job.type === 'audio' && (job.format || '').toLowerCase() === 'm4a' ? 'm4a' : (job.type === 'audio' ? (job.format || outExt) : outExt)}`;
        const finalPath = path.join(config.downloadDir, finalName);
        await moveFileSafe(finalTmp, finalPath);
        const finalStat = await fsp.stat(finalPath);
        jobStore.update(job.id, {
            status: JobStatus.COMPLETED,
            progress: 100,
            filename: finalName,
            filepath: finalPath,
            size: finalStat.size,
            downloadUrl: `/download/${finalName}`,
            completedAt: Date.now(),
        });
        try { jobStore.persist(); } catch { /* best-effort */ }
        recordDownload(jobStore.get(job.id), 'completed').catch(() => {});
        logger.info({ jobId: job.id, size: finalStat.size, file: finalName }, 'direct download completed');
        return jobStore.get(job.id);
    } catch (err) {
        await safeUnlink(tmpPath);
        jobStore.update(job.id, { status: JobStatus.FAILED, error: err.message || String(err), completedAt: Date.now() });
        recordDownload(jobStore.get(job.id), 'failed').catch(() => {});
        logger.error({ jobId: job.id, err: err.message }, 'direct download failed');
        throw err;
    }
}

function transcodeAudio(input, output, fmt, quality) {
    const bin = config.ffmpegBin || 'ffmpeg';
    const q = parseInt(quality || '320', 10);
    const args = ['-y', '-i', input];
    if (['mp3', 'm4a', 'aac'].includes(fmt)) {
        const br = `${Number.isFinite(q) ? q : 320}k`;
        args.push('-b:a', br);
    } else if (fmt === 'opus') {
        args.push('-b:a', `${Math.min(Number.isFinite(q) ? q : 192, 256)}k`);
    }
    args.push(output);
    return new Promise((resolve, reject) => {
        const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (d) => { stderr += d.toString().slice(-2000); });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`ffmpeg convert failed (${code}): ${stderr.slice(-500)}`));
        });
    });
}
