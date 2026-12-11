import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/index.js';
import logger from '../utils/logger.js';
import { Errors } from '../utils/HttpError.js';
import { cookieStore } from './cookieStore.js';

function resolveCookieFile(platform) {
    if (platform) {
        const cookieFile = cookieStore.getCookieFile(platform);
        if (cookieFile && fs.existsSync(cookieFile)) return cookieFile;
    }
    const cf = config.cookiesFile;
    if (cf && fs.existsSync(cf)) return cf;
    if (config.cookiesFileDefault && fs.existsSync(config.cookiesFileDefault)) {
        return config.cookiesFileDefault;
    }
    return null;
}

/**
 * Stage a PRIVATE per-invocation copy of the cookie file and prepend
 * `--cookies <copy>` to args. Returns a cleanup fn that unlinks the copy.
 *
 * Why a copy: yt-dlp rewrites the --cookies file in place on every run
 * (cookie save-back). Sharing one file across concurrent jobs risks torn
 * writes, and a single rejected session (server-cleared cookies) would
 * permanently wipe the stored login. The copy absorbs all mutation.
 */
function stageCookieArgs(args, platform) {
    const noop = () => {};
    const src = resolveCookieFile(platform);
    if (src) {
        try {
            fs.mkdirSync(config.tempDir, { recursive: true });
            const dest = path.join(
                config.tempDir,
                `cookies_${platform || 'global'}_${process.pid}_${crypto.randomUUID().slice(0, 8)}.txt`,
            );
            fs.copyFileSync(src, dest);
            fs.chmodSync(dest, 0o600);
            args.unshift('--cookies', dest);
            return () => {
                try { fs.unlinkSync(dest); } catch { /* already gone */ }
            };
        } catch (err) {
            logger.warn({ err: err.message, platform }, 'cookie staging failed; continuing without staged copy');
        }
    }
    if (config.cookiesFromBrowser) {
        args.unshift('--cookies-from-browser', config.cookiesFromBrowser);
    }
    return noop;
}

/**
 * Egress proxy args for yt-dlp.
 *
 * YouTube blocks flagged datacenter IPs, so YouTube traffic can be routed
 * through Tor/a static/residential proxy. The proxy is intentionally scoped
 * to `platform === 'youtube'`; Kick, Twitch, Vimeo, etc. must NOT be routed
 * through this slow anti-bot proxy. Reads config.ytdlpProxy (YTDLP_PROXY,
 * else FIXIE_URL/QUOTAGUARDSTATIC_URL).
 */
function proxyArgs(platform) {
    if (platform !== 'youtube') return [];
    if (config.ytdlpProxy && config.ytdlpProxy.trim()) {
        return ['--proxy', config.ytdlpProxy.trim()];
    }
    return [];
}

/**
 * Repo-local yt-dlp extractor plugins (fixes extractors that upstream has
 * not yet updated — e.g. Snapchat Spotlight moved off __NEXT_DATA__).
 *
 * Plugin layout: <repo>/plugins/yt_dlp_plugins/extractor/*.py
 * yt-dlp's `--plugin-dirs DIR` iterates DIR's *entries* and looks for
 * `<entry>/yt_dlp_plugins`, so we pass the repo root (which contains
 * `plugins/`) rather than the plugins folder itself.
 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function pluginArgs() {
    return ['--plugin-dirs', REPO_ROOT];
}

/**
 * Build platform-specific extractor args for yt-dlp.
 * Different platforms need different extractor args to work reliably.
 * `playerClient` overrides the YouTube player client (used for bot-check
 * fallback rotation: android,web → android → web).
 */
function buildExtractorArgs(platform, playerClient = 'android,web', impersonateTarget) {
    const args = [];

    // Always include generic impersonation for better compatibility
    args.push('--extractor-args', 'generic:impersonate');

    // YouTube: only override the player client when a fallback is explicitly
    // requested. yt-dlp's built-in client selection is currently the most
    // reliable one; forcing `android,web` triggers the bot check on Shorts.
    if (platform === 'youtube' && playerClient) {
        args.push('--extractor-args', `youtube:player_client=${playerClient}`);
    }

    // Optional PO token for tough bot checks (advanced: must match the
    // session it was minted for; unset by default).
    if (platform === 'youtube' && config.youtubePoToken && config.youtubePoToken.trim()) {
        args.push('--extractor-args', `youtube:po_token=web+${config.youtubePoToken.trim()}`);
    }

    // Facebook requires specific extractor args to bypass restrictions
    if (platform === 'facebook') {
        args.push('--extractor-args', 'facebook:skip=dash,stories');
    }

    // Rumble sits behind a Cloudflare bot fight: plain requests receive the
    // "Just a moment..." JS challenge (HTTP 403 on the embedJS metadata
    // endpoint). Chrome impersonation (curl_cffi TLS fingerprint) helps but
    // still gets walled intermittently from datacenter IPs, so callers rotate
    // targets on bot-wall errors (see IMPERSONATE_FALLBACKS).
    if (platform === 'rumble') {
        args.push('--impersonate', impersonateTarget || 'chrome');
    }

    return args;
}

/**
 * YouTube player clients to try in order when extraction fails.
 * `null` means "let yt-dlp choose" — its default client currently succeeds
 * where the old forced `android,web` combination hit the bot check.
 */
const YT_CLIENT_FALLBACKS = [null, 'web', 'android', 'tv'];

/**
 * Impersonation targets to try in order for bot-walled platforms (Rumble).
 * A single TLS fingerprint gets 403s intermittently from datacenter IPs
 * (observed live on 2026-12-11: info failed, then a download with the same
 * target succeeded seconds later); rotating chrome -> safari lifts the
 * success rate materially.
 */
const IMPERSONATE_FALLBACKS = ['chrome', 'safari', 'chrome'];

function isBotWallError(msg) {
    return /http error 403|403: forbidden|412|precondition failed|just a moment/i.test(String(msg || ''));
}

/** Set (or replace) the --impersonate target value inside an args array. */
function setImpersonate(args, target) {
    const idx = args.indexOf('--impersonate');
    if (idx !== -1) {
        if (args[idx + 1] && !String(args[idx + 1]).startsWith('-')) args[idx + 1] = target;
        else args.splice(idx + 1, 0, target);
    } else {
        args.unshift('--impersonate', target);
    }
}

/**
 * True when a failure means "no usable format with this selector" (retryable
 * with a broader selector, e.g. `best`). Different clients/platforms expose
 * different format lists — e.g. split-only DASH on Vimeo, Shorts variants.
 */
export function isFormatUnavailableError(msg) {
    return /requested format is not available|no video formats found|no formats found|formats? (are )?unavailable|unable to extract.*formats?/i.test(String(msg || ''));
}

/**
 * True when a YouTube failure is worth retrying with another player client:
 * bot challenges AND "format not available" style errors. Different clients
 * get different streamingData — e.g. Shorts that yield no formats on one
 * client often list full formats on another.
 */
function isRetryableClientError(msg) {
    const m = String(msg || '');
    if (/not a bot|sign in to confirm|confirm you['’]re not a bot|po_token|player response|nsig| completes? (the )?challenge/i.test(m)) return true;
    return isFormatUnavailableError(m);
}

function sleepArgs(platform) {
    if (platform === 'youtube' && config.ytdlpSleepRequests > 0) {
        return ['--sleep-requests', String(config.ytdlpSleepRequests)];
    }
    return [];
}

/**
 * YouTube ships EJS player challenges. Without a JavaScript runtime, yt-dlp
 * can expose only storyboards / no downloadable formats. Heroku includes
 * Node, and this app already runs on Node, so explicitly use it. (`deno`
 * is yt-dlp's default, but it is not always installed.)
 */
function jsRuntimeArgs() {
    return ['--js-runtimes', `node:${process.execPath}`];
}

export async function fetchInfo(url, platform, { timeoutMs = config.maxDownloadTime * 1000 } = {}) {
    const clients = platform === 'youtube' ? YT_CLIENT_FALLBACKS : [null];
    const impersonateTargets = platform === 'rumble' ? IMPERSONATE_FALLBACKS : [null];
    let lastErr = null;
    for (const client of clients) {
        for (let ti = 0; ti < impersonateTargets.length; ti++) {
            const impersonateTarget = impersonateTargets[ti];
            const args = [
                '--no-warnings',
                '--no-playlist',
                '--dump-single-json',
                '--no-check-certificate',
                ...pluginArgs(),
                ...proxyArgs(platform),
                ...sleepArgs(platform),
                ...jsRuntimeArgs(),
                ...buildExtractorArgs(platform, client || undefined, impersonateTarget || undefined),
                url,
            ];
            const cleanupCookies = stageCookieArgs(args, platform);
            try {
                const info = await runYtdlpJson(args, { timeoutMs });
                if (client && client !== clients[0]) {
                    logger.info({ platform, client }, 'yt-dlp info succeeded on fallback player client');
                }
                if (impersonateTarget && impersonateTarget !== impersonateTargets[0]) {
                    logger.info({ platform, impersonateTarget }, 'yt-dlp info succeeded on fallback impersonate target');
                }
                return info;
            } catch (err) {
                lastErr = err;
                if (platform === 'youtube' && client !== clients[clients.length - 1] && isRetryableClientError(err.message)) {
                    logger.warn({ platform, client, err: err.message }, 'bot challenge; retrying with next player client');
                    break;
                }
                if (platform === 'rumble' && ti !== impersonateTargets.length - 1 && isBotWallError(err.message)) {
                    logger.warn({ platform, impersonateTarget, err: err.message }, 'bot wall; retrying with next impersonate target');
                    // Cloudflare risk scores flap over seconds; a short gap
                    // before the next fingerprint materially helps.
                    await new Promise((resolve) => setTimeout(resolve, 4000));
                    continue;
                }
                throw err;
            } finally {
                cleanupCookies();
            }
        }
    }
    throw lastErr;
}

/**
 * Spawn yt-dlp with args, accumulate stdout JSON, parse on exit.
 * Rejects on non-zero exit or timeout.
 */
function runYtdlpJson(args, { timeoutMs }) {
    return new Promise((resolve, reject) => {
        const proc = spawn(config.ytdlpBin, args, { windowsHide: true });
        const stdoutChunks = [];
        let stdoutBytes = 0;
        const STDOUT_CAP = 10 * 1024 * 1024; // 10MB cap: stop accumulating beyond this
        const stderrChunks = [];
        let timedOut = false;

        const timer = setTimeout(() => {
            timedOut = true;
            proc.kill('SIGKILL');
        }, timeoutMs);

        proc.stdout.on('data', (d) => {
            if (stdoutBytes < STDOUT_CAP) {
                stdoutChunks.push(d);
                stdoutBytes += d.length;
            }
            // beyond cap: drop (JSON info payloads are small; cap bounds memory)
        });
        proc.stderr.on('data', (d) => {
            stderrChunks.push(d);
            // keep only the tail: bound memory on verbose builds
            let total = 0;
            for (let i = stderrChunks.length - 1; i >= 0; i--) total += stderrChunks[i].length;
            while (total > 50 * 1024 && stderrChunks.length > 1) {
                total -= stderrChunks[0].length;
                stderrChunks.shift();
            }
        });

        proc.on('error', (err) => {
            clearTimeout(timer);
            reject(Errors.Internal(`yt-dlp failed to start: ${err.message}`));
        });

        proc.on('close', (code) => {
            clearTimeout(timer);
            const stderr = Buffer.concat(stderrChunks).toString();
            const stdout = Buffer.concat(stdoutChunks).toString();
            if (timedOut) return reject(Errors.DownloadFailed('yt-dlp timed out'));
            if (code !== 0) {
                const msg = stderr.trim().split('\n').pop() || `yt-dlp exited with code ${code}`;
                logger.warn({ code, msg }, 'yt-dlp error');
                return reject(Errors.DownloadFailed(msg));
            }
            try {
                resolve(JSON.parse(stdout));
            } catch {
                reject(Errors.DownloadFailed('Could not parse yt-dlp JSON output'));
            }
        });
    });
}

/** Match `[download] xx.x% of ~x.xxKiB at x.xxKiB/s ETA xx:xx` lines. */
// yt-dlp prints several progress shapes:
//   [download] 42.0% of ~1.20GiB at 4.50MiB/s ETA 03:20
//   [download] 100% of  128.28KiB in 00:00:01 at 99.90KiB/s
// Parse the total and the speed independently so short/long/HLS downloads
// all report progress and transfer rate.
const PROGRESS_TOTAL_RE = /\[download\]\s+([\d.]+)%\s+of\s+~?\s*([\d.]+)\s*([KMGTP]?i?B)/i;
const PROGRESS_SPEED_RE = /at\s+([\d.]+)\s*([KMGTP]?i?B)\/s/i;
const PROGRESS_ETA_RE = /ETA\s+(\S+)/i;

function parseSize(value, unit) {
    const units = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4, P: 1024 ** 5 };
    const u = unit.toUpperCase().replace(/I?B$/, '').charAt(0);
    const factor = units[u] || 1;
    return parseFloat(value) * factor;
}

function etaToSeconds(eta) {
    if (!eta) return null;
    if (eta.includes(':')) {
        const parts = eta.split(':').map(Number);
        return parts.reduce((acc, n) => acc * 60 + n, 0);
    }
    return parseInt(eta, 10);
}

export function parseProgressLine(line) {
    const m = PROGRESS_TOTAL_RE.exec(line);
    if (!m) return null;
    const [, percent, total, unit] = m;
    const speedMatch = PROGRESS_SPEED_RE.exec(line);
    const etaMatch = PROGRESS_ETA_RE.exec(line);
    const totalBytes = parseSize(total, unit);
    return {
        progress: parseFloat(percent),
        total: totalBytes,
        speed: speedMatch ? `${speedMatch[1]}${speedMatch[2]}/s` : null,
        eta: etaMatch ? etaToSeconds(etaMatch[1]) : null,
        downloaded: (parseFloat(percent) / 100) * totalBytes,
    };
}

/** Match `[download] Destination: <filename>` or `[Merger] Merging formats into "<file>"`. */
const DEST_RE = /\[(?:download|Merger|ExtractAudio|FFmpeg)\].*?["']?(?:Destination|Merging formats into|Destination|Extracting audio)[:]?\s*["']?(.+?)["']?$/i;

export function parseFilenameLine(line) {
    const m = DEST_RE.exec(line);
    return m ? m[1].trim() : null;
}

/** Set the youtube:player_client value inside a built args array. */
function setPlayerClient(args, client) {
    const idx = args.findIndex((a, i) => i > 0 && args[i - 1] === '--extractor-args'
        && typeof a === 'string' && a.startsWith('youtube:player_client='));
    if (idx !== -1) {
        args[idx] = `youtube:player_client=${client}`;
    } else {
        args.unshift('--extractor-args', `youtube:player_client=${client}`);
    }
}

/**
 * Run a download. Calls onProgress for each progress line.
 * Resolves with { filepath } when finished.
 * On YouTube bot challenges, retries with fallback player clients.
 */
export async function runDownload(args, platform, { onProgress, onFilename, timeoutMs = config.maxDownloadTime * 1000 } = {}) {
    const workArgs = [...args];
    if (!workArgs.includes('--plugin-dirs')) workArgs.unshift(...pluginArgs());
    const hasExtractorArgs = workArgs.includes('--extractor-args');
    if (!hasExtractorArgs) {
        workArgs.unshift('--extractor-args', 'generic:impersonate');
    }
    if (!workArgs.includes('--proxy')) workArgs.unshift(...proxyArgs(platform));
    if (!workArgs.includes('--js-runtimes')) workArgs.unshift(...jsRuntimeArgs());
    // Rumble downloads re-run extraction inside yt-dlp, so they need the same
    // Chrome impersonation as info fetches (see buildExtractorArgs).
    if (platform === 'rumble' && !workArgs.includes('--impersonate')) workArgs.unshift('--impersonate', 'chrome');
    const clients = platform === 'youtube' ? YT_CLIENT_FALLBACKS : [null];
    const impersonateTargets = platform === 'rumble' ? IMPERSONATE_FALLBACKS : [null];
    let lastErr = null;
    for (const client of clients) {
        for (let ti = 0; ti < impersonateTargets.length; ti++) {
            const impersonateTarget = impersonateTargets[ti];
            if (client) setPlayerClient(workArgs, client);
            if (impersonateTarget) setImpersonate(workArgs, impersonateTarget);
            try {
                return await runDownloadOnce(workArgs, platform, { onProgress, onFilename, timeoutMs });
            } catch (err) {
                lastErr = err;
                if (platform === 'youtube' && client !== clients[clients.length - 1] && isRetryableClientError(err.message)) {
                    logger.warn({ platform, client, err: err.message }, 'download bot challenge; retrying with next player client');
                    break;
                }
                if (platform === 'rumble' && ti !== impersonateTargets.length - 1 && isBotWallError(err.message)) {
                    logger.warn({ platform, impersonateTarget, err: err.message }, 'download bot wall; retrying with next impersonate target');
                    await new Promise((resolve) => setTimeout(resolve, 4000));
                    continue;
                }
                throw err;
            }
        }
    }
    throw lastErr;
}

function runDownloadOnce(args, platform, { onProgress, onFilename, timeoutMs }) {
    const runArgs = [...args];
    const cleanupCookies = stageCookieArgs(runArgs, platform);
    return new Promise((resolve, reject) => {
        const proc = spawn(config.ytdlpBin, runArgs, { windowsHide: true });
        let timedOut = false;
        let lastFilename = null;
        let stderrBuffer = '';

        const timer = setTimeout(() => {
            timedOut = true;
            proc.kill('SIGKILL');
        }, timeoutMs);

        proc.stdout.on('data', (d) => {
            const text = d.toString();
            for (const line of text.split('\n')) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                const fn = parseFilenameLine(trimmed);
                if (fn) {
                    lastFilename = fn;
                    onFilename?.(fn);
                }
                const prog = parseProgressLine(trimmed);
                if (prog) onProgress?.(prog);
            }
        });

        proc.stderr.on('data', (d) => {
            const text = d.toString();
            stderrBuffer += text;
            // Truncate to last 50KB to bound memory on verbose builds.
            if (stderrBuffer.length > 50 * 1024) {
                stderrBuffer = stderrBuffer.slice(-50 * 1024);
            }
            // yt-dlp puts progress on stderr in some builds; try parsing too
            for (const line of text.split('\n')) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                const prog = parseProgressLine(trimmed);
                if (prog) onProgress?.(prog);
            }
            if (/error|traceback|unable|fail|invalid/i.test(text)) {
                logger.warn({ stderr: text.trim() }, 'yt-dlp stderr');
            }
        });

        proc.on('error', (err) => {
            clearTimeout(timer);
            cleanupCookies();
            reject(Errors.Internal(`yt-dlp spawn error: ${err.message}`));
        });

        proc.on('close', (code) => {
            clearTimeout(timer);
            cleanupCookies();
            if (timedOut) return reject(Errors.DownloadFailed('yt-dlp timed out'));
            if (code !== 0 && code !== null) {
                // Include stderr in the error message for debugging
                const stderrMsg = stderrBuffer.trim().split('\n').pop() || '';
                const errMsg = stderrMsg
                    ? `yt-dlp exited with code ${code}: ${stderrMsg}`
                    : `yt-dlp exited with code ${code}`;
                logger.error({ code, stderr: stderrBuffer.trim() }, 'yt-dlp failed');
                return reject(Errors.DownloadFailed(errMsg));
            }
            resolve({ filename: lastFilename });
        });
    });
}

export { spawn as _spawn };
