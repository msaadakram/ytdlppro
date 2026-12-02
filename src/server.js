import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createApp } from './app.js';
import { config } from './config/index.js';
import { ensureDirs } from './config/dirs.js';
import { ensureCookiesFile } from './config/cookies.js';
import { connectDb, getDb, closeDb } from './db/index.js';
import { seedAdmin, seedDemoUser, migrateEnvCookies } from './db/seed.js';
import { cookieStore } from './core/cookieStore.js';
import logger from './utils/logger.js';
import { startCleanupJob, runCleanup } from './jobs/cleanup.js';
import { downloadQueue } from './queue/index.js';
import { jobStore } from './core/jobStore.js';
import { checkMailHealth } from './utils/mailer.js';

ensureDirs();
ensureCookiesFile();

const app = createApp();
const server = http.createServer(app);

let cleanupTimer;

async function boot() {
  await connectDb();
  await seedAdmin();
  await seedDemoUser();
  await migrateEnvCookies();
  await cookieStore.loadFromDb();
  // Restore completed job results so /job/:id/result survives restarts.
  try {
    jobStore.restore();
  } catch { /* snapshot is best-effort */ }

  // Non-fatal: surface mail misconfiguration in boot logs early instead of on
  // the first signup. Never blocks startup (dev without a key still works).
  checkMailHealth().catch(() => {});

  if (config.isProd && config.allowedOrigins.length === 0) {
    logger.warn('ALLOWED_ORIGINS is empty in production — only built-in frontend origins are allowed (unknown origins fail closed with 403). Set ALLOWED_ORIGINS to allow extra domains.');
  }

  server.listen(config.port, () => {
    // A stale yt-dlp is the #1 cause of "Sign in to confirm you're not a
    // bot" — surface the running version on every boot so staleness is
    // visible in Heroku logs (binaries refresh via YTDLP_UPDATE_DAYS).
    try {
      const v = execFileSync(config.ytdlpBin, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
      logger.info({ ytdlp: v, proxy: Boolean(config.ytdlpProxy) }, 'yt-dlp binary version');
    } catch (err) {
      logger.error({ err: err.message, bin: config.ytdlpBin }, 'yt-dlp binary missing or not executable');
    }
    // Video merges die with "ffmpeg exited with code -11" (segfault) and
    // transcribe/audio with ffprobe errors when the static build is corrupt
    // or partially downloaded — surface versions at boot, not on first job.
    try {
      const fv = execFileSync(config.ffmpegBin, ['-version'], { encoding: 'utf8', timeout: 15000 }).split('\n')[0].trim();
      logger.info({ ffmpeg: fv }, 'ffmpeg binary version');
    } catch (err) {
      logger.error({ err: err.message, bin: config.ffmpegBin }, 'ffmpeg binary missing or not executable — video merges and audio extraction will fail');
    }
    // Transcribe/audio jobs die with "unable to obtain file audio codec with
    // ffprobe" when ffprobe is missing — surface it at boot, not on first job.
    import('./core/transcription.js').then(({ ffprobeAvailable }) => {
      if (!ffprobeAvailable()) {
        logger.error({ ffmpegBin: config.ffmpegBin }, 'ffprobe missing or not executable — transcribe/audio extraction will fail; re-run scripts/download-binaries.sh');
      } else {
        logger.info('ffprobe available');
      }
    }).catch((err) => {
      logger.warn({ err: err.message }, 'ffprobe preflight check skipped');
    });
    logger.info(
      { port: config.port, env: config.env, concurrency: config.maxConcurrentDownloads },
      'ytback server listening'
    );
    cleanupTimer = startCleanupJob();
    runCleanup().catch((err) => logger.error({ err: err.message }, 'initial cleanup failed'));
    // Periodically snapshot job results (best-effort, survives restarts).
    const snapTimer = setInterval(() => {
      try { jobStore.persist(); } catch { /* ignore */ }
    }, 30_000);
    snapTimer.unref?.();
    cleanupTimer = cleanupTimer; // keep existing handle; snapshot tied to process lifetime
    server.on('close', () => clearInterval(snapTimer));
  });
}

boot().catch((err) => {
  logger.error({ err: err.stack }, 'failed to boot server');
  process.exit(1);
});

function shutdown(signal) {
  logger.info({ signal }, 'shutdown received, draining...');
  try { jobStore.persist(); } catch { /* best-effort */ }
  server.close(async (err) => {
    if (err) logger.error({ err: err.message }, 'server close error');
    downloadQueue.pause();
    if (cleanupTimer) clearInterval(cleanupTimer);
    try {
      await closeDb();
    } catch (e) {
      logger.error({ err: e.message }, 'error closing database');
    }
    logger.info('shutdown complete');
    process.exit(0);
  });
  // Force exit if connections hang
  setTimeout(() => {
    logger.warn('forcing exit after timeout');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error({ reason: reason?.stack || reason }, 'unhandledRejection');
});
process.on('uncaughtException', (err) => {
  logger.error({ err: err.stack }, 'uncaughtException');
  shutdown('uncaughtException');
});

export default server;
