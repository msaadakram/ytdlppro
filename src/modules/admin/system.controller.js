import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { getDb } from '../../db/index.js';
import { config } from '../../config/index.js';
import { jobStore } from '../../core/jobStore.js';
import { cookieStore } from '../../core/cookieStore.js';
import downloadQueue from '../../queue/index.js';
import { runCleanup } from '../../jobs/cleanup.js';
import { getMailStatus, isMailConfigured } from '../../utils/mailer.js';
import { wrapAsync } from '../../middlewares/error.js';
import { logAdminAction } from './audit.js';
import logger from '../../utils/logger.js';

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** GET /api/admin/system — redacted host/queue/jobs/config snapshot (no secrets). */
export const getSystem = wrapAsync(async (_req, res) => {
  let ytdlpVersion = null;
  try {
    ytdlpVersion = execFileSync(config.ytdlpBin, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
  } catch (err) {
    logger.warn({ err: err.message, bin: config.ytdlpBin }, 'admin: yt-dlp version check failed');
  }
  const ffmpegOk = fs.existsSync(config.ffmpegBin);

  const mem = process.memoryUsage();
  const counts = {};
  const jobs = jobStore.list();
  for (const job of jobs) {
    counts[job.status] = (counts[job.status] || 0) + 1;
  }
  counts.total = jobs.length;

  const platforms = [...cookieStore.platformCookies.keys()];

  res.json({
    success: true,
    data: {
      ytdlp: { version: ytdlpVersion, bin: config.ytdlpBin },
      ffmpeg: { ok: ffmpegOk, bin: config.ffmpegBin },
      process: {
        node: process.version,
        uptime_s: Math.floor(process.uptime()),
        rssMb: Math.round(mem.rss / 1048576),
        heapMb: Math.round(mem.heapUsed / 1048576),
      },
      queue: {
        waiting: downloadQueue.size,
        running: downloadQueue.pending,
        concurrency: config.maxConcurrentDownloads,
      },
      jobs: counts,
      config: {
        env: config.env,
        port: config.port,
        maxConcurrentDownloads: config.maxConcurrentDownloads,
        maxDownloadTime: config.maxDownloadTime,
        autoDeleteMinutes: config.autoDeleteMinutes,
        maxFileSize: config.maxFileSize,
        proxyConfigured: Boolean(config.ytdlpProxy),
        cookiesFromBrowserSet: Boolean(config.cookiesFromBrowser),
        groqConfigured: Boolean(config.groqApiKey),
        stripeConfigured: Boolean(config.stripeSecretKey),
        mailConfigured: isMailConfigured(),
        btcAddress: config.btcAddress,
        btcInvoiceMinutes: config.btcInvoiceMinutes,
        btcRequiredConfirmations: config.btcRequiredConfirmations,
        ytdlpSleepRequests: config.ytdlpSleepRequests,
      },
      cookies: { count: platforms.length, platforms },
      mail: getMailStatus(),
    },
  });
});

/** POST /api/admin/system/cleanup — run the janitor now. */
export const runCleanupNow = wrapAsync(async (req, res) => {
  await runCleanup();
  await logAdminAction({ admin: req.admin, action: 'system.cleanup' });
  res.json({ success: true, data: { message: 'Cleanup finished' } });
});

/** GET /api/admin/jobs?status=&limit= — in-memory job list, newest first. */
export const listJobs = wrapAsync(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit || '100', 10) || 100, 1), 200);
  const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
  let rows = jobStore.list();
  if (status) rows = rows.filter((j) => j.status === status);
  rows = rows
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit)
    .map((j) => ({
      id: j.id,
      type: j.type,
      platform: j.platform || null,
      status: j.status,
      progress: j.progress ?? 0,
      title: j.title || j.url || null,
      error: j.error || null,
      createdAt: j.createdAt || null,
      completedAt: j.completedAt || null,
    }));
  res.json({ success: true, data: { jobs: rows } });
});

/** DELETE /api/admin/jobs?which=finished — drop finished jobs only; active jobs are never touched. */
export const clearJobs = wrapAsync(async (req, res) => {
  const which = typeof req.query.which === 'string' && req.query.which ? req.query.which : 'finished';
  const removable = new Set(['completed', 'failed', 'expired']);
  let removed = 0;
  for (const job of jobStore.list()) {
    if (removable.has(job.status)) {
      jobStore.remove(job.id);
      removed++;
    }
  }
  await logAdminAction({ admin: req.admin, action: 'system.clear_jobs', detail: { which, removed } });
  res.json({ success: true, data: { removed } });
});

/** GET /api/admin/audit?search=&page=&limit= — admin action trail, newest first. */
export const listAudit = wrapAsync(async (req, res) => {
  const db = getDb();
  const q = {};
  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    const rx = new RegExp(escapeRegex(req.query.search.trim()), 'i');
    q.$or = [{ action: rx }, { admin_email: rx }, { target: rx }];
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit || '20', 10) || 20, 1), 100);
  const page = Math.min(Math.max(parseInt(req.query.page || '1', 10) || 1, 1), 100);
  const [rows, total] = await Promise.all([
    db.collection('admin_actions').find(q).sort({ created_at: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    db.collection('admin_actions').countDocuments(q),
  ]);
  res.json({
    success: true,
    data: {
      items: rows.map((a) => ({
        action: a.action,
        target: a.target || null,
        detail: a.detail || null,
        admin_email: a.admin_email || null,
        created_at: a.created_at,
      })),
      total,
      page,
      limit,
    },
  });
});

/** GET /api/admin/invoices?limit= — Stripe invoices, newest first. */
export const listInvoices = wrapAsync(async (req, res) => {
  const db = getDb();
  const limit = Math.min(Math.max(parseInt(req.query.limit || '50', 10) || 50, 1), 100);
  const rows = await db.collection('invoices').find({}).sort({ created_at: -1 }).limit(limit).toArray();
  res.json({
    success: true,
    data: {
      invoices: rows.map((inv) => ({
        id: inv._id.toString(),
        number: inv.number || null,
        user_id: inv.user_id?.toString?.() || inv.user_id || null,
        amount: inv.amount ?? null,
        currency: inv.currency || 'usd',
        status: inv.status || null,
        txid: inv.txid || null,
        period_start: inv.period_start || null,
        period_end: inv.period_end || null,
        created_at: inv.created_at || null,
      })),
    },
  });
});

export default { getSystem, runCleanupNow, listJobs, clearJobs, listAudit, listInvoices };
