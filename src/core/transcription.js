import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import Groq from 'groq-sdk/index.js';
import { config, ROOT_DIR } from '../config/index.js';
import logger from '../utils/logger.js';
import { Errors } from '../utils/HttpError.js';
import { sanitizeFilename, formatBytes } from '../utils/format.js';
import { runDownload } from './ytdlp.js';
import { downloadDirectToFile, resolveYtultraDirectUrl, ytultraDirectEnabled } from './ytultra.js';
import { detectPlatform } from '../utils/platformDetector.js';
import { JobStatus, jobStore } from './jobStore.js';
import { recordDownload } from './usage.js';

/**
 * Maximum audio file size for Groq Whisper API (25 MB).
 * Size is enforced post-extraction in transcribeWithGroq (fail-closed 422);
 * video/audio downloads enforce config.maxFileSize up-front via --max-filesize.
 * @see https://docs.groq.com/api-reference/audio-transcription
 */
const GROQ_MAX_AUDIO_BYTES = 25 * 1024 * 1024;

/**
 * Build a yt-dlp output template for a temp audio file.
 */
function outTemplate(jobId, ext) {
    const safeId = sanitizeFilename(jobId).slice(0, 40);
    return path.join(config.tempDir, `${safeId}_${Date.now()}.%(ext)s`);
}

/**
 * Resolve the actual output file from yt-dlp's reported filename or by
 * scanning the temp directory for files matching the job id prefix.
 * Prefers files with audio extensions (.m4a, .mp3, .wav, etc.).
 */
function resolveOutputFile(reportedName, job) {
    const AUDIO_EXTS = ['.m4a', '.mp3', '.wav', '.aac', '.opus', '.flac', '.ogg', '.webm', '.mp4', '.mkv'];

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

    // Prefer files with audio extensions, then fall back to newest file
    const audioFiles = files.filter((f) => AUDIO_EXTS.includes(path.extname(f).toLowerCase()));
    const candidates = audioFiles.length > 0 ? audioFiles : files;

    let best = null;
    let bestMtime = 0;
    for (const f of candidates) {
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
 * Resolve ffmpeg/ffprobe locations. yt-dlp's `-x` postprocessing needs BOTH
 * (it shells to ffprobe to read the audio codec). A missing/broken ffprobe
 * surfaces as "Postprocessing: WARNING: unable to obtain file audio codec
 * with ffprobe" — the exact failure seen on transcribe jobs.
 */
function ffmpegPaths() {
    const raw = config.ffmpegBin;
    const ffmpeg = raw ? (path.isAbsolute(raw) ? raw : path.resolve(ROOT_DIR, raw)) : null;
    const dir = ffmpeg ? path.dirname(ffmpeg) : null;
    const ffprobe = dir ? path.join(dir, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe') : null;
    return { ffmpeg, ffprobe, dir };
}

export function ffprobeAvailable() {
    const { ffprobe } = ffmpegPaths();
    if (!ffprobe || !fs.existsSync(ffprobe)) return false;
    try {
        execFileSync(ffprobe, ['-version'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 });
        return true;
    } catch {
        return false;
    }
}

function isFfprobeFailure(message) {
    return /ffprobe|audio codec|Postprocessing/i.test(message || '');
}

/**
 * Count audio streams via ffprobe. Returns -1 when ffprobe itself is
 * unavailable (caller treats as "unknown", not "no audio").
 */
function countAudioStreams(filePath) {
    const { ffprobe } = ffmpegPaths();
    if (!ffprobe || !fs.existsSync(ffprobe)) return -1;
    try {
        const out = execFileSync(
            ffprobe,
            ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', filePath],
            { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] },
        );
        return out.split('\n').map((l) => l.trim()).filter(Boolean).length;
    } catch {
        return -1;
    }
}

function convertToM4a(input, output) {
    const { ffmpeg } = ffmpegPaths();
    const bin = ffmpeg && fs.existsSync(ffmpeg) ? ffmpeg : 'ffmpeg';
    return new Promise((resolve, reject) => {
        const child = spawn(bin, ['-y', '-i', input, '-vn', '-c:a', 'aac', '-b:a', '128k', output], {
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stderr = '';
        child.stderr.on('data', (d) => { stderr += d.toString().slice(-2000); });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`audio convert failed (${code}): ${stderr.slice(-500)}`));
        });
    });
}

/**
 * Build platform-specific extractor args for yt-dlp.
 * Different platforms need different extractor args to work reliably.
 */
function buildExtractorArgs(platform) {
    const args = [];

    // Always include generic impersonation for better compatibility
    args.push('--extractor-args', 'generic:impersonate');

    // Facebook requires specific extractor args to bypass restrictions
    if (platform === 'facebook') {
        args.push('--extractor-args', 'facebook:skip=dash,stories');
    }

    return args;
}

/**
 * Extract audio via the same ytultra URL used for video/music downloads.
 * Streams the direct m4a googlevideo URL to temp (no yt-dlp, no bot-check).
 * Returns temp file path. Throws on failure (caller falls back to yt-dlp).
 */
async function extractAudioViaYtultra(job) {
    const { directUrl } = await resolveYtultraDirectUrl(job.url, { wantAudio: true });
    const safeId = sanitizeFilename(job.id).slice(0, 40);
    const tmpPath = path.join(config.tempDir, `${safeId}_${Date.now()}.direct.m4a`);
    jobStore.update(job.id, { status: JobStatus.DOWNLOADING, startedAt: Date.now(), progress: 5 });
    logger.info({ jobId: job.id, source: 'ytultra-direct' }, 'transcribe audio direct download started');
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
    return tmpPath;
}

function isYouTubeJob(job) {
    if (job.platform === 'youtube') return true;
    try {
        const d = detectPlatform(job.url);
        return d?.platform === 'youtube';
    } catch {
        return /youtube\.com|youtu\.be/i.test(job.url || '');
    }
}

/**
 * Extract audio from a video URL using yt-dlp.
 * Downloads to a temp .m4a file and returns the file path.
 * On ffprobe/postprocessing failure (e.g. muted Reddit videos, or a broken
 * ffprobe binary) it retries as a plain best-audio download and converts
 * manually — and reports a clear "no audio track" error when the source
 * genuinely has no audio instead of leaking raw ffprobe text.
 */
async function extractAudio(job) {
    // Preflight: without ffprobe the `-x` postprocess path always dies with
    // "unable to obtain file audio codec with ffprobe". Skip straight to the
    // manual path and log the real cause for the operator.
    if (!ffprobeAvailable()) {
        logger.warn({ jobId: job.id }, 'ffprobe missing/broken — using manual audio download path');
        return extractAudioManual(job);
    }
    const outTpl = outTemplate(job.id, 'm4a');
    const args = [
        '--no-warnings',
        '--no-playlist',
        '--newline',
        '--no-mtime',
        '--no-check-certificate',
        ...buildExtractorArgs(job.platform),
        '-o', outTpl,
        '-x', // extract audio
        '--audio-format', 'm4a',
        '--audio-quality', '0',
        '--max-filesize', String(config.maxFileSize),
        job.url,
    ];

    // Inject ffmpeg location (resolve relative paths against project root)
    const ffmpegBinRaw = config.ffmpegBin;
    const ffmpegBinResolved = ffmpegBinRaw ? (path.isAbsolute(ffmpegBinRaw) ? ffmpegBinRaw : path.resolve(ROOT_DIR, ffmpegBinRaw)) : null;
    if (ffmpegBinResolved && fs.existsSync(ffmpegBinResolved)) {
        args.unshift('--ffmpeg-location', path.dirname(ffmpegBinResolved));
    } else if (ffmpegBinResolved) {
        logger.warn({ ffmpegPath: ffmpegBinResolved }, 'ffmpeg binary not found at expected path');
    }

    jobStore.update(job.id, { status: JobStatus.DOWNLOADING, startedAt: Date.now() });
    logger.info({ jobId: job.id, type: 'transcript', platform: job.platform }, 'audio extraction started');

    let lastFilename = null;

    try {
        const res = await runDownload(args, job.platform, {
            onProgress: (p) => {
                jobStore.update(job.id, {
                    status: JobStatus.DOWNLOADING,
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
            throw Errors.DownloadFailed('Audio file not found after extraction');
        }

        return target;
    } catch (err) {
        // ffprobe/postprocessing failure: retry as a plain download + manual
        // convert so muted sources and wobbly postprocessors get a clear
        // verdict instead of raw yt-dlp stderr.
        if (!isFfprobeFailure(err.message)) throw err;
        logger.warn({ jobId: job.id, err: err.message }, 'audio postprocess failed, retrying manual path');
        return extractAudioManual(job);
    }
}

/**
 * Manual fallback: download bestaudio/best with NO `-x` postprocessing, then
 * verify audio streams with ffprobe and convert to m4a via ffmpeg ourselves.
 */
async function extractAudioManual(job) {
    const outTpl = outTemplate(job.id, 'dl');
    const { dir } = ffmpegPaths();
    const args = [
        '--no-warnings',
        '--no-playlist',
        '--newline',
        '--no-mtime',
        '--no-check-certificate',
        ...buildExtractorArgs(job.platform),
        '-o', outTpl,
        '-f', 'bestaudio/best',
        '--max-filesize', String(config.maxFileSize),
        job.url,
    ];
    if (dir && fs.existsSync(dir)) args.unshift('--ffmpeg-location', dir);

    let lastFilename = null;
    const res = await runDownload(args, job.platform, {
        onProgress: (p) => {
            jobStore.update(job.id, {
                status: JobStatus.DOWNLOADING,
                progress: p.progress,
                speed: p.speed,
                eta: p.eta,
                downloaded: p.downloaded,
                total: p.total,
            });
        },
        onFilename: (fn) => { lastFilename = fn; },
    });

    const target = resolveOutputFile(lastFilename || res.filename, job);
    if (!target || !fs.existsSync(target)) {
        throw Errors.DownloadFailed('Audio file not found after extraction');
    }

    const streams = countAudioStreams(target);
    if (streams === 0) {
        await safeUnlink(target);
        throw Errors.ValidationError(
            'This video has no audio track to transcribe (muted/GIF-style videos cannot be transcribed). Try a video with sound.',
        );
    }

    // Already m4a/aac — Whisper accepts it directly.
    if (/\.m4a$/i.test(target)) return target;

    const safeId = sanitizeFilename(job.id).slice(0, 40);
    const converted = path.join(config.tempDir, `${safeId}_${Date.now()}.manual.m4a`);
    try {
        await convertToM4a(target, converted);
    } catch (err) {
        // Conversion failed but source may still be readable — hand it over
        // when it plausibly has audio; otherwise surface the clear verdict.
        if (streams > 0 && fs.existsSync(target)) {
            logger.warn({ jobId: job.id, err: err.message }, 'manual convert failed, using source file as-is');
            return target;
        }
        await safeUnlink(target);
        throw err;
    }
    await safeUnlink(target);
    return converted;
}

/**
 * Transcribe an audio file using Groq Whisper API.
 * Returns { text, segments } where segments is an array of { start, end, text }.
 */
async function transcribeWithGroq(audioPath) {
    if (!config.groqApiKey) {
        throw Errors.Internal('Groq API key not configured. Set GROQ_API_KEY in your environment.');
    }

    const stat = await fsp.stat(audioPath);
    if (stat.size > GROQ_MAX_AUDIO_BYTES) {
        throw Errors.ValidationError(
            `Audio file is too large for transcription (${formatBytes(stat.size)}). ` +
            `Maximum is ${formatBytes(GROQ_MAX_AUDIO_BYTES)}. ` +
            'Try a shorter video or use a platform with native captions.',
        );
    }

    const groq = new Groq({ apiKey: config.groqApiKey });

    logger.info({ jobId: audioPath, size: stat.size }, 'sending audio to Groq Whisper');

    const transcription = await groq.audio.transcriptions.create({
        file: fs.createReadStream(audioPath),
        model: 'whisper-large-v3',
        temperature: 0,
        response_format: 'verbose_json',
    });

    const text = transcription.text || '';
    const segments = Array.isArray(transcription.segments)
        ? transcription.segments.map((s) => ({
            start: s.start,
            end: s.end,
            text: s.text,
        }))
        : [];

    logger.info({ segments: segments.length, textLength: text.length }, 'transcription complete');

    return { text, segments };
}

/**
 * Language name map for user-friendly AI prompts (50+ languages).
 */
const LANGUAGE_NAMES = {
    auto: 'the detected language',
    en: 'English', es: 'Spanish', fr: 'French', de: 'German',
    pt: 'Portuguese', ja: 'Japanese', ar: 'Arabic', ru: 'Russian', zh: 'Chinese (Mandarin)',
    hi: 'Hindi', ur: 'Urdu', bn: 'Bengali', pa: 'Punjabi', ta: 'Tamil',
    te: 'Telugu', ml: 'Malayalam', kn: 'Kannada', gu: 'Gujarati', mr: 'Marathi',
    sa: 'Sanskrit', ne: 'Nepali', si: 'Sinhala', my: 'Burmese', th: 'Thai',
    vi: 'Vietnamese', ko: 'Korean', id: 'Indonesian', ms: 'Malay', tl: 'Filipino/Tagalog',
    tr: 'Turkish', it: 'Italian', nl: 'Dutch', pl: 'Polish', cs: 'Czech',
    sk: 'Slovak', hu: 'Hungarian', ro: 'Romanian', bg: 'Bulgarian', hr: 'Croatian',
    sr: 'Serbian', sl: 'Slovenian', el: 'Greek', he: 'Hebrew', fa: 'Persian/Farsi',
    sw: 'Swahili', am: 'Amharic', yo: 'Yoruba', ig: 'Igbo', ha: 'Hausa',
    zu: 'Zulu', af: 'Afrikaans', sv: 'Swedish', no: 'Norwegian', da: 'Danish',
    fi: 'Finnish', is: 'Icelandic', et: 'Estonian', lv: 'Latvian', lt: 'Lithuanian',
};

/**
 * Translate / rewrite transcript text to the target language using Groq Chat API.
 * Supports 50+ languages, auto-detect, and romanization (native script → Latin/Roman).
 * Falls back to the original text if the API call fails.
 */
async function translateWithGroq(text, language) {
    if (!config.groqApiKey) return text;

    const groq = new Groq({ apiKey: config.groqApiKey });
    const targetName = LANGUAGE_NAMES[language] || language;

    logger.info({ targetLanguage: language, textLength: text.length }, 'sending transcript to Groq Chat for translation');

    try {
        let systemPrompt;

        if (language === 'auto') {
            // Auto-detect: identify the language, then output in English Roman style
            systemPrompt =
                'You are a professional multilingual transcriber. ' +
                'The user will provide a transcript that may be in any language. ' +
                'Steps:\n' +
                '1. Identify the original language of the text.\n' +
                '2. Translate the text into English.\n' +
                '3. If the original text was NOT already in English, provide a romanized transliteration ' +
                'of the original text in English/Latin script (so native speakers can read it in Roman letters).\n' +
                'Output format:\n' +
                '[Detected Language: <language name>]\n\n' +
                '[English Translation]\n<translated text>\n\n' +
                '[Romanized Transliteration]\n<romanized text>\n\n' +
                'If the original text is already in English, just output the text as-is with no extra labels.';
        } else if (language === 'en') {
            // English: just romanize non-Latin scripts into Roman letters
            systemPrompt =
                'You are a professional transcriber. The user will provide a transcript. ' +
                'If the text contains any non-Latin script (e.g. Devanagari, Arabic, Chinese, etc.), ' +
                'provide a romanized transliteration of it in English/Latin letters so it can be read ' +
                'by English speakers. Preserve meaning and tone. Output ONLY the romanized text, nothing else. ' +
                'If the text is already in Latin script, output it as-is.';
        } else {
            // Specific target language: translate + romanize if non-Latin
            const usesLatin = ['en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'pl', 'cs', 'sk',
                'hu', 'ro', 'hr', 'sl', 'sv', 'no', 'da', 'fi', 'is', 'et', 'lv', 'lt',
                'tr', 'id', 'ms', 'tl', 'sw', 'af', 'vi', 'tl'].includes(language);

            systemPrompt = usesLatin
                ? `You are a professional translator. Translate the following transcript into ${targetName}. ` +
                  `Preserve the original meaning, tone, and formatting. Output ONLY the translated text, nothing else.`
                : `You are a professional translator. The following transcript needs to be translated into ${targetName}. ` +
                  `Output the text in TWO parts:\n\n` +
                  `[${targetName} Script]\n<text in ${targetName} native script>\n\n` +
                  `[Romanized]\n<text transliterated in Roman/Latin letters>\n\n` +
                  `Preserve the original meaning, tone, and formatting.`;
        }

        const chat = await groq.chat.completions.create({
            model: 'llama-3.3-70b-versatile',
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: text },
            ],
            temperature: 0.3,
            max_completion_tokens: 4096,
        });

        const translated = chat.choices?.[0]?.message?.content;
        if (translated) {
            logger.info({ translatedLength: translated.length }, 'translation complete');
            return translated;
        }
    } catch (err) {
        logger.warn({ err: err.message, language }, 'translation failed, falling back to original');
    }

    return text;
}

/**
 * Translate transcript segments to target language using Groq Chat API.
 * Translates each segment's text while preserving timestamps.
 */
async function translateSegmentsWithGroq(segments, language) {
    if (!config.groqApiKey || !segments || segments.length === 0) return segments;

    const groq = new Groq({ apiKey: config.groqApiKey });
    const targetName = LANGUAGE_NAMES[language] || language;

    logger.info({ targetLanguage: language, segmentCount: segments.length }, 'sending segments to Groq Chat for translation');

    try {
        let systemPrompt;

        if (language === 'auto') {
            systemPrompt =
                'You are a professional multilingual transcriber. ' +
                'The user will provide a JSON array of transcript segments with start, end, and text. ' +
                'The text may be in any language. ' +
                'Steps:\n' +
                '1. Identify the original language of the text.\n' +
                '2. Translate each segment text into English.\n' +
                '3. If the original text was NOT already in English, provide a romanized transliteration ' +
                'of each segment text in English/Latin script.\n' +
                'Output format: Return a JSON object with a "segments" property containing an array ' +
                'with the same structure but with translated/romanized text. ' +
                'Each object must have: start, end, text. ' +
                'If the original text is already in English, just output the text as-is with no extra labels.';
        } else if (language === 'en') {
            systemPrompt =
                'You are a professional transcriber. The user will provide a JSON array of transcript segments. ' +
                'If any segment text contains non-Latin script, provide a romanized transliteration ' +
                'in English/Latin letters. Preserve meaning and tone. ' +
                'Output a JSON object with a "segments" property containing an array ' +
                'with the same structure (start, end, text). ' +
                'If the text is already in Latin script, output it as-is.';
        } else {
            const usesLatin = ['en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'pl', 'cs', 'sk',
                'hu', 'ro', 'hr', 'sl', 'sv', 'no', 'da', 'fi', 'is', 'et', 'lv', 'lt',
                'tr', 'id', 'ms', 'tl', 'sw', 'af', 'vi', 'tl'].includes(language);

            systemPrompt = usesLatin
                ? `You are a professional translator. Translate each segment text into ${targetName}. ` +
                  `Preserve the original meaning, tone, and formatting. ` +
                  `Output a JSON object with a "segments" property containing an array ` +
                  `with the same structure (start, end, text). Nothing else.`
                : `You are a professional translator. Translate each segment text into ${targetName}. ` +
                  `Output a JSON object with a "segments" property containing an array ` +
                  `with the same structure (start, end, text). ` +
                  `For non-Latin scripts, provide TWO fields: text (native script) and text_roman (Roman letters). ` +
                  `Preserve the original meaning, tone, and formatting.`;
        }

        const segmentsJson = JSON.stringify({ segments: segments.map(s => ({ start: s.start, end: s.end, text: s.text })) });

        const chat = await groq.chat.completions.create({
            model: 'llama-3.3-70b-versatile',
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: segmentsJson },
            ],
            temperature: 0.3,
            max_completion_tokens: 8192,
            response_format: { type: 'json_object' },
        });

        const translatedContent = chat.choices?.[0]?.message?.content;
        if (translatedContent) {
            const parsed = JSON.parse(translatedContent);
            const translatedSegments = parsed.segments;
            if (Array.isArray(translatedSegments)) {
                logger.info({ translatedCount: translatedSegments.length }, 'segments translation complete');
                return translatedSegments;
            }
        }
    } catch (err) {
        logger.warn({ err: err.message, language }, 'segments translation failed, falling back to original');
    }

    return segments;
}

/** HH:MM:SS,mmm timestamp for SRT blocks. */
function srtTime(sec) {
    const ms = Math.max(0, Math.round(Number(sec) * 1000));
    const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
    const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
    const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
    return `${h}:${m}:${s},${String(ms % 1000).padStart(3, '0')}`;
}

function toSrt(segments) {
    return segments
        .map((sg, i) => `${i + 1}\n${srtTime(sg.start)} --> ${srtTime(sg.end)}\n${sg.text}\n`)
        .join('\n');
}

/**
 * Save transcript text and structured JSON to the downloads directory.
 * Honors job.format: 'srt' renders an .srt subtitle file (falling back to
 * .txt when no timed segments exist); anything else saves plain text.
 * Returns { txtPath, jsonPath, txtFilename, jsonFilename } (txt* point at
 * the .srt file when rendered, so existing download wiring just works).
 */
async function saveTranscript(job, text, segments) {
    const safeTitle = sanitizeFilename(job.title || 'transcript').slice(0, 80) || 'transcript';
    const jobIdShort = job.id.slice(0, 8);

    const wantSrt = (job.format || 'txt') === 'srt';
    const useSrt = wantSrt && Array.isArray(segments) && segments.length > 0;
    if (wantSrt && !useSrt) {
        logger.warn({ jobId: job.id }, 'srt requested but no timed segments — falling back to txt');
    }
    const ext = useSrt ? 'srt' : 'txt';
    const txtFilename = `${safeTitle}_${jobIdShort}.${ext}`;
    const jsonFilename = `${safeTitle}_${jobIdShort}.json`;

    const txtPath = path.join(config.downloadDir, txtFilename);
    const jsonPath = path.join(config.downloadDir, jsonFilename);

    // Save transcript (SRT subtitles or plain text)
    await fsp.writeFile(txtPath, useSrt ? toSrt(segments) : text, 'utf8');

    // Save structured JSON with segments
    const jsonContent = JSON.stringify(
        {
            title: job.title || 'transcript',
            platform: job.platform || 'unknown',
            url: job.url,
            createdAt: new Date().toISOString(),
            text,
            segments,
        },
        null,
        2,
    );
    await fsp.writeFile(jsonPath, jsonContent, 'utf8');

    return { txtPath, jsonPath, txtFilename, jsonFilename };
}

/**
 * Main transcription pipeline:
 * 1. Extract audio from video URL
 * 2. Transcribe with Groq Whisper
 * 3. Save transcript files
 * 4. Update job store
 */
export async function transcribeAudio(job) {
    jobStore.update(job.id, { status: JobStatus.PROCESSING, startedAt: Date.now() });
    recordDownload(jobStore.get(job.id) || job, 'started').catch(() => {});
    logger.info({ jobId: job.id, platform: job.platform }, 'transcription job started');

    let audioPath = null;

    try {
        // Step 1: Extract audio with yt-dlp into our server (direct googlevideo
        // URLs are IP-locked; only used when explicitly opted in).
        jobStore.update(job.id, { status: JobStatus.DOWNLOADING, progress: 0 });
        if (ytultraDirectEnabled() && isYouTubeJob(job)) {
            try {
                audioPath = await extractAudioViaYtultra(job);
            } catch (err) {
                logger.warn({ jobId: job.id, err: err.message }, 'ytultra transcribe audio failed, falling back to yt-dlp');
                audioPath = await extractAudio(job);
            }
        } else {
            audioPath = await extractAudio(job);
        }

        // Step 2: Transcribe with Groq
        jobStore.update(job.id, { status: JobStatus.PROCESSING, progress: 50 });
        const { text: rawText, segments: rawSegments } = await transcribeWithGroq(audioPath);

        // Step 2b: Translate to target language via Groq Chat if not English
        const language = job.language || 'en';
        const text = await translateWithGroq(rawText, language);

        // Step 2c: Translate segments to match the target language
        const segments = (language !== 'en' && language !== 'auto') && rawSegments && rawSegments.length > 0
            ? await translateSegmentsWithGroq(rawSegments, language)
            : rawSegments;

        // Step 3: Save transcript files
        jobStore.update(job.id, { status: JobStatus.PROCESSING, progress: 80 });
        const { txtPath, jsonPath, txtFilename, jsonFilename } = await saveTranscript(job, text, segments);

        // Step 4: Update job store with results
        const txtStat = await fsp.stat(txtPath);
        const jsonStat = await fsp.stat(jsonPath);

        jobStore.update(job.id, {
            status: JobStatus.COMPLETED,
            progress: 100,
            transcript: text,
            segments,
            filename: txtFilename,
            filepath: txtPath,
            size: txtStat.size,
            downloadUrl: `/download/${txtFilename}`,
            jsonFilename,
            jsonDownloadUrl: `/download/${jsonFilename}`,
            jsonSize: jsonStat.size,
            completedAt: Date.now(),
        });
        try { jobStore.persist(); } catch { /* snapshot best-effort */ }

        // Persist to user's download history (no-op for anonymous jobs)
        recordDownload(jobStore.get(job.id), 'completed').catch(() => {});

        logger.info(
            { jobId: job.id, textLength: text.length, segments: segments.length, size: txtStat.size },
            'transcription completed',
        );

        return jobStore.get(job.id);
    } catch (err) {
        // Never leak raw ffprobe/yt-dlp stderr to the user — map it to the
        // actionable verdict (the manual path already handles the no-audio
        // case; this covers any residual postprocessing text).
        let message = err.message || String(err);
        if (isFfprobeFailure(message) && !/no audio track/i.test(message)) {
            message = 'Audio extraction failed (ffprobe could not read the media). The video may be muted, or the server ffmpeg/ffprobe install is broken — check boot logs for the ffprobe version line.';
        }
        jobStore.update(job.id, {
            status: JobStatus.FAILED,
            error: message,
            completedAt: Date.now(),
        });
        recordDownload(jobStore.get(job.id), 'failed').catch(() => {});
        logger.error({ jobId: job.id, err: err.message }, 'transcription failed');
        throw new Error(message);
    } finally {
        // Clean up the temp audio file
        if (audioPath) {
            await safeUnlink(audioPath);
        }
    }
}
