import dotenv from 'dotenv';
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

export const config = {
  env: process.env.NODE_ENV || 'development',
  isProd: (process.env.NODE_ENV || 'development') === 'production',
  port: parseInt(process.env.PORT || '4000', 10),
  logLevel: process.env.LOG_LEVEL || 'info',

  allowedOrigins: commaList(process.env.ALLOWED_ORIGINS),

  downloadDir: resolveDir(process.env.DOWNLOAD_DIR || 'downloads'),
  tempDir: resolveDir(process.env.TEMP_DIR || 'temp'),

  maxFileSize: parseInt(process.env.MAX_FILE_SIZE || '10737418240', 10),
  maxDownloadTime: parseInt(process.env.MAX_DOWNLOAD_TIME || '1800', 10),
  maxConcurrentDownloads: parseInt(process.env.MAX_CONCURRENT_DOWNLOADS || '3', 10),

  autoDeleteMinutes: parseInt(process.env.AUTO_DELETE_MINUTES || '60', 10),

  ytdlpBin: process.env.YTDLP_BIN || path.resolve(ROOT, 'bin', 'yt-dlp'),
  ffmpegBin: process.env.FFMPEG_BIN || path.resolve(ROOT, 'bin', 'ffmpeg', 'ffmpeg'),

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
  requestTimeoutMs: parseInt(process.env.REQUEST_TIMEOUT_MS || '300000', 10),
  cleanupIntervalMs: 5 * 60 * 1000,

  // User sessions (UUID tokens, 30d default) and app base URL.
  userSessionTtlHours: parseInt(process.env.USER_SESSION_TTL_HOURS || '720', 10),
  appBaseUrl: process.env.APP_BASE_URL || 'http://localhost:3000',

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
  btcInvoiceMinutes: parseInt(process.env.BTC_INVOICE_MINUTES || '30', 10),
  btcRequiredConfirmations: parseInt(process.env.BTC_REQUIRED_CONFIRMATIONS || '1', 10),
  btcRateCacheSec: parseInt(process.env.BTC_RATE_CACHE_SEC || '60', 10),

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
  authCodeTtlMinutes: parseInt(process.env.AUTH_CODE_TTL_MINUTES || '15', 10),
  authCodeAttempts: parseInt(process.env.AUTH_CODE_ATTEMPTS || '5', 10),
};

export const ROOT_DIR = ROOT;
