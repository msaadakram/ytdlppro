import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

function commaList(value, fallback = []) {
  if (!value) return fallback;
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}

function resolveDir(p) {
  return path.isAbsolute(p) ? p : path.resolve(ROOT, p);
}

/** Locate a bare command name on PATH (returns an absolute path or null). */
function findOnPath(name) {
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try {
        if (fs.statSync(candidate).isFile()) {
          fs.accessSync(candidate, fs.constants.X_OK);
          return candidate;
        }
      } catch { /* keep looking */ }
    }
  }
  return null;
}

/**
 * Resolve an external binary. Precedence:
 *   1. explicit YTDLP_BIN/FFMPEG_BIN (bare names are looked up on PATH),
 *   2. the repo-local binary installed by scripts/download-binaries.sh,
 *   3. a binary on PATH (so a server that skipped postinstall still works),
 *   4. the bundled path (so the boot error points at the expected location).
 */
function resolveBinary(explicit, bundled, name) {
  const value = (explicit || '').trim();
  if (value) {
    if (path.isAbsolute(value) || value.includes(path.sep)) return value;
    return findOnPath(value) || value;
  }
  if (fs.existsSync(bundled)) return bundled;
  return findOnPath(name) || bundled;
}

/** Parse an int env var with fallback + range clamp. NaN/out-of-range → fallback. */
function num(value, fallback, min = -Infinity, max = Infinity) {
  const n = parseInt(value ?? '', 10);
  if (!Number.isFinite(n) || n < min || n > max) return fallback;
  return n;
}

export const config = {
  env: process.env.NODE_ENV || 'development',
  isProd: (process.env.NODE_ENV || 'development') === 'production',
  port: num(process.env.PORT, 4000, 1, 65535),
  logLevel: process.env.LOG_LEVEL || 'info',

  allowedOrigins: commaList(process.env.ALLOWED_ORIGINS),

  downloadDir: resolveDir(process.env.DOWNLOAD_DIR || 'downloads'),
  tempDir: resolveDir(process.env.TEMP_DIR || 'temp'),

  maxFileSize: num(process.env.MAX_FILE_SIZE, 10737418240, 1, 107374182400),
  maxDownloadTime: num(process.env.MAX_DOWNLOAD_TIME, 1800, 10, 86400),
  maxConcurrentDownloads: num(process.env.MAX_CONCURRENT_DOWNLOADS, 3, 1, 32),

  autoDeleteMinutes: num(process.env.AUTO_DELETE_MINUTES, 60, 1, 10080),

  ytdlpBin: resolveBinary(process.env.YTDLP_BIN, path.resolve(ROOT, 'bin', 'yt-dlp'), 'yt-dlp'),
  ffmpegBin: resolveBinary(process.env.FFMPEG_BIN, path.resolve(ROOT, 'bin', 'ffmpeg', 'ffmpeg'), 'ffmpeg'),

  // Egress proxy for yt-dlp (Heroku dynos share flagged AWS IPs; a static or
  // residential proxy gives YouTube a clean/trusted source IP).
  // Explicit first, then Heroku add-on URLs (Fixie / QuotaGuard Static).
  ytdlpProxy: process.env.YTDLP_PROXY
    || process.env.FIXIE_URL
    || process.env.QUOTAGUARDSTATIC_URL
    || '',

  // Bot-check pacing + client rotation (see fixes for "Sign in to confirm
  // you're not a bot"): seconds slept between extractor requests on YouTube
  // info fetches (0 disables), and an optional PO token for tough cases
  // (advanced: must match the web client session it was minted for).
  ytdlpSleepRequests: num(process.env.YTDLP_SLEEP_REQUESTS, 1, 0, 10),
  youtubePoToken: process.env.YOUTUBE_PO_TOKEN || '',

  // ytultra direct YouTube API (music + video, no yt-dlp bot-check).
  // POST {url} → {code:"0000", data:{title, imageUrl, medias[]}}.
  // Primary for /youtube/* + universal youtube; falls back to yt-dlp on failure.
  ytultraApiUrl: (process.env.YTULTRA_API_URL || 'https://api.ytultra.com/ikool/youtube/download').trim(),
  ytultraTimeoutMs: num(process.env.YTULTRA_TIMEOUT_MS, 25000, 5000, 120000),
  ytultraEnabled: (process.env.YTULTRA_ENABLED || 'true').toLowerCase() !== 'false',
  // Direct googlevideo URLs from ytultra are IP-locked to ytultra's egress
  // network (403 anywhere else), so byte fetching stays on yt-dlp which
  // downloads into our server and serves our own /download/* links.
  // ytultra is used for DETAILS (title/thumbnail/formats). Opt-in only.
  ytultraDirectDownload: (process.env.YTULTRA_DIRECT_DOWNLOAD || 'false').toLowerCase() === 'true',

  // Cookie authentication for platforms that require login (e.g. Instagram).
  // COOKIES_FILE: path to a Netscape-format cookies.txt file
  // COOKIES_FROM_BROWSER: browser name to extract cookies from (e.g. 'chrome', 'firefox')
  cookiesFile: process.env.COOKIES_FILE || '',
  cookiesFromBrowser: process.env.COOKIES_FROM_BROWSER || '',
  cookiesFileDefault: path.resolve(ROOT, 'cookies.txt'),

  // MongoDB connection (persists admins, sessions, per-platform cookies).
  mongoUri: process.env.MONGODB_URI || 'mongodb://localhost:27017',
  mongoDbName: process.env.MONGODB_DB || 'downforge',

  // Safety net only — yt-dlp ops have their own timeout via maxDownloadTime.
  // Set high enough that it never pre-empts a legitimate fetch.
  requestTimeoutMs: num(process.env.REQUEST_TIMEOUT_MS, 300000, 1000, 3600000),
  cleanupIntervalMs: 5 * 60 * 1000,

  // User sessions (UUID tokens, 30d default) and app base URL.
  userSessionTtlHours: num(process.env.USER_SESSION_TTL_HOURS, 720, 1, 87600),
  appBaseUrl: (() => {
    const raw = (process.env.APP_BASE_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
    try {
      const u = new URL(raw);
      const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
      const isProd = (process.env.NODE_ENV || 'development') === 'production';
      if (u.protocol === 'http:' && !isLocal) {
        // Never emit http links in prod (mixed-content + cookie leakage).
        u.protocol = 'https:';
        return u.toString().replace(/\/+$/, '');
      }
      if (isProd && !isLocal && u.protocol !== 'https:') return u.toString().replace(/\/+$/, '');
    } catch { /* keep raw, callers validate */ }
    return raw;
  })(),

  // Groq API key for Whisper transcription.
  groqApiKey: process.env.GROQ_API_KEY || '',

  // Stripe (optional — billing degrades gracefully when unset).
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  stripeProPriceId: process.env.STRIPE_PRO_PRICE_ID || '',

  // Bitcoin payments (primary rail — no keys, no KYC).
  // Single receiving address; invoices are matched by exact satoshi amount
  // inside a payment window and auto-confirmed via mempool.space.
  btcAddress: process.env.BTC_ADDRESS || 'bc1qfqmkdqa80fzhcadgt7ep58vwrphwahmjcm6t7a',
  btcInvoiceMinutes: num(process.env.BTC_INVOICE_MINUTES, 30, 1, 4320),
  btcRequiredConfirmations: num(process.env.BTC_REQUIRED_CONFIRMATIONS, 1, 0, 100),
  btcRateCacheSec: num(process.env.BTC_RATE_CACHE_SEC, 60, 5, 3600),

  // Google OAuth — required for Google Sign-In. Get Client ID from Google Cloud Console.
  // https://console.cloud.google.com/apis/credentials
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',

  // Resend — transactional email (verification codes, password reset).
  // Without RESEND_API_KEY the API stays up but code emails are not sent and
  // signup returns an explicit email_warning (users can still use Google login).
  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'Downforge <onboarding@resend.dev>',
  // Where new-contact notifications go (best-effort; empty = skip email).
  adminEmail: process.env.ADMIN_EMAIL || '',

  // One-time auth codes (6 digits): lifetime and failed-attempt budget.
  authCodeTtlMinutes: num(process.env.AUTH_CODE_TTL_MINUTES, 15, 1, 1440),
  authCodeAttempts: num(process.env.AUTH_CODE_ATTEMPTS, 5, 1, 20),
};

export const ROOT_DIR = ROOT;
