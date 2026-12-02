import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getDb, ObjectId } from '../../db/index.js';
import { config } from '../../config/index.js';
import { jobStore, JobStatus } from '../../core/jobStore.js';
import { cookieStore } from '../../core/cookieStore.js';
import downloadQueue from '../../queue/index.js';
import { downloadVideo, downloadAudio } from '../../core/download.js';
import { downloadThumbnail } from '../../core/thumbnail.js';
import { transcribeAudio } from '../../core/transcription.js';
import { runCleanup } from '../../jobs/cleanup.js';
import { getMailStatus, isMailConfigured } from '../../utils/mailer.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';
import { formatBytes } from '../../utils/format.js';
import { logAdminAction } from './audit.js';
import logger from '../../utils/logger.js';

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function inspectDirUsage(dirPath) {
  let files = 0;
  let bytes = 0;
  try {
    for (const entry of fs.readdirSync(dirPath)) {
      if (entry === '.jobs.snapshot.json') continue;
      try {
        const st = fs.statSync(path.join(dirPath, entry));
        if (st.isFile()) {
          files += 1;
          bytes += st.size;
        }
      } catch {
        /* ignore transient files */
      }
    }
  } catch {
    /* dir may not exist yet */
  }
  return { files, bytes };
}

function buildFormatLabel(j) {
  if (j.formatId) return `ID ${j.formatId}`;
  if (j.quality) {
    return `${String(j.quality).toUpperCase()}${j.container ? ` • ${j.container}` : ''}`;
  }
  if (j.format) return String(j.format).toUpperCase();
  return null;
}

async function resolveUserMap(userIds) {
  const unique = [...new Set(userIds.filter(Boolean).map(String))];
  const map = new Map();
  if (unique.length === 0) return map;
  try {
    const db = getDb();
    const oids = [];
    for (const id of unique) {
      try {
        oids.push(new ObjectId(id));
      } catch {
        /* ignore invalid objectId */
      }
    }
    if (oids.length === 0) return map;
    const users = await db
      .collection('users')
      .find({ _id: { $in: oids } }, { projection: { email: 1, name: 1, plan: 1 } })
      .toArray();
    for (const u of users) {
      map.set(u._id.toString(), {
        email: u.email || null,
        name: u.name || null,
        plan: u.plan || 'free',
      });
    }
  } catch {
    /* DB unavailable — return empty map gracefully */
  }
  return map;
}

function shapeAdminJob(j, userMap = new Map()) {
  const now = Date.now();
  const userMeta = j.userId ? userMap.get(String(j.userId)) : null;
  const elapsedMs = j.startedAt
    ? Math.max(0, (j.completedAt || now) - j.startedAt)
    : j.createdAt
      ? Math.max(0, (j.completedAt || now) - j.createdAt)
      : null;
  const fileExists = Boolean(j.filepath && fs.existsSync(j.filepath));
  return {
    id: j.id,
    type: j.type || 'video',
    platform: j.platform || null,
    status: j.status,
    progress: typeof j.progress === 'number' ? j.progress : 0,
    speed: j.speed || null,
    eta: j.eta ?? null,
    downloaded: j.downloaded || 0,
    downloadedStr: j.downloaded ? formatBytes(j.downloaded) : null,
    total: j.total || 0,
    totalStr: j.total ? formatBytes(j.total) : null,
    size: j.size || 0,
    sizeStr: j.size ? formatBytes(j.size) : null,
    title: j.title || j.url || null,
    url: j.url || null,
    filename: j.filename || null,
    downloadUrl: fileExists ? j.downloadUrl || null : null,
    fileAvailable: fileExists,
    formatId: j.formatId || null,
    quality: j.quality || null,
    container: j.container || null,
    format: j.format || null,
    formatLabel: buildFormatLabel(j),
    isLive: Boolean(j.isLive),
    liveDuration: j.liveDuration ?? null,
    source: j.source || null,
    userId: j.userId ? String(j.userId) : null,
    userEmail: userMeta?.email || null,
    userName: userMeta?.name || null,
    userPlan: userMeta?.plan || null,
    error: j.error || null,
    createdAt: j.createdAt || null,
    startedAt: j.startedAt || null,
    completedAt: j.completedAt || null,
    elapsedMs,
    expiresAt: j.expiresAt || null,
  };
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
  const dlStorage = inspectDirUsage(config.downloadDir);
  const tempStorage = inspectDirUsage(config.tempDir);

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
        isPaused: Boolean(downloadQueue.isPaused),
      },
      jobs: counts,
      storage: {
        downloads: dlStorage,
        temp: tempStorage,
        totalFiles: dlStorage.files + tempStorage.files,
        totalBytes: dlStorage.bytes + tempStorage.bytes,
      },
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
  const beforeDl = inspectDirUsage(config.downloadDir);
  const beforeTemp = inspectDirUsage(config.tempDir);
  const beforeJobs = jobStore.list().length;
  await runCleanup();
  const afterDl = inspectDirUsage(config.downloadDir);
  const afterTemp = inspectDirUsage(config.tempDir);
  const afterJobs = jobStore.list().length;
  const removed_files = Math.max(0, beforeDl.files + beforeTemp.files - (afterDl.files + afterTemp.files));
  const freed_bytes = Math.max(0, beforeDl.bytes + beforeTemp.bytes - (afterDl.bytes + afterTemp.bytes));
  const removed_jobs = Math.max(0, beforeJobs - afterJobs);
  await logAdminAction({
    admin: req.admin,
    action: 'system.cleanup',
    detail: { removed_files, freed_bytes, removed_jobs },
  });
  res.json({
    success: true,
    data: {
      message: 'Cleanup finished',
      removed_files,
      freed_bytes,
      removed_jobs,
    },
  });
});

/** POST /api/admin/system/queue/pause — pause starting new queued downloads (running jobs continue). */
export const pauseQueue = wrapAsync(async (req, res) => {
  downloadQueue.pause();
  await logAdminAction({ admin: req.admin, action: 'system.queue_pause' });
  res.json({
    success: true,
    data: {
      isPaused: Boolean(downloadQueue.isPaused),
      waiting: downloadQueue.size,
      running: downloadQueue.pending,
      concurrency: config.maxConcurrentDownloads,
    },
  });
});

/** POST /api/admin/system/queue/resume — resume processing queued downloads. */
export const resumeQueue = wrapAsync(async (req, res) => {
  downloadQueue.start();
  await logAdminAction({ admin: req.admin, action: 'system.queue_resume' });
  res.json({
    success: true,
    data: {
      isPaused: Boolean(downloadQueue.isPaused),
      waiting: downloadQueue.size,
      running: downloadQueue.pending,
      concurrency: config.maxConcurrentDownloads,
    },
  });
});

/** GET /api/admin/jobs?status=&platform=&search=&limit= — live in-memory job list with full progress & telemetry. */
export const listJobs = wrapAsync(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit || '100', 10) || 100, 1), 200);
  const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
  const platform = typeof req.query.platform === 'string' && req.query.platform ? req.query.platform.toLowerCase() : null;
  const search = typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim().toLowerCase() : null;

  const allJobs = jobStore.list();
  const summary = {
    total: allJobs.length,
    active: 0,
    queued: 0,
    downloading: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    expired: 0,
  };
  for (const j of allJobs) {
    if (j.status in summary) summary[j.status] += 1;
  }
  summary.active = summary.queued + summary.downloading + summary.processing;

  let rows = allJobs;
  if (status) rows = rows.filter((j) => j.status === status);
  if (platform) rows = rows.filter((j) => String(j.platform || '').toLowerCase() === platform);

  const userMap = await resolveUserMap(rows.map((j) => j.userId));
  let shaped = rows
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map((j) => shapeAdminJob(j, userMap));

  if (search) {
    shaped = shaped.filter((j) =>
      [j.id, j.title, j.url, j.platform, j.filename, j.error, j.userEmail]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(search))
    );
  }

  res.json({
    success: true,
    data: {
      jobs: shaped.slice(0, limit),
      summary,
      queue: {
        waiting: downloadQueue.size,
        running: downloadQueue.pending,
        concurrency: config.maxConcurrentDownloads,
        isPaused: Boolean(downloadQueue.isPaused),
      },
    },
  });
});

/** GET /api/admin/jobs/:id — detailed telemetry for a single in-memory job. */
export const getJobDetail = wrapAsync(async (req, res) => {
  const job = jobStore.get(req.params.id);
  if (!job) throw Errors.NotFound('Job not found');
  const userMap = await resolveUserMap([job.userId]);
  res.json({ success: true, data: { job: shapeAdminJob(job, userMap) } });
});

/** DELETE /api/admin/jobs/:id — remove a single finished job and its output file if present. */
export const deleteSingleJob = wrapAsync(async (req, res) => {
  const job = jobStore.get(req.params.id);
  if (!job) throw Errors.NotFound('Job not found');
  if (['queued', 'downloading', 'processing'].includes(job.status)) {
    throw Errors.BadRequest('Cannot delete an active in-progress job');
  }
  if (job.filepath) {
    try { fs.unlinkSync(job.filepath); } catch { /* ignore */ }
  }
  jobStore.remove(job.id);
  await logAdminAction({
    admin: req.admin,
    action: 'job.delete',
    target: job.id,
    detail: { platform: job.platform, title: job.title, status: job.status },
  });
  res.json({ success: true, data: { deleted: true, id: job.id } });
});

/** POST /api/admin/jobs/:id/retry — clone & re-enqueue a failed job with identical parameters. */
export const retryFailedJob = wrapAsync(async (req, res) => {
  const prev = jobStore.get(req.params.id);
  if (!prev) throw Errors.NotFound('Job not found');
  if (prev.status !== JobStatus.FAILED) {
    throw Errors.BadRequest('Only failed jobs can be retried');
  }
  const job = jobStore.create({
    type: prev.type,
    platform: prev.platform,
    url: prev.url,
    formatId: prev.formatId,
    quality: prev.quality,
    container: prev.container,
    format: prev.format,
    language: prev.language,
    liveDuration: prev.liveDuration,
    isLive: prev.isLive,
    title: prev.title,
    userId: prev.userId || null,
  });

  const runner =
    job.type === 'audio'
      ? () => downloadAudio(job)
      : job.type === 'thumbnail'
        ? () => downloadThumbnail(job)
        : job.type === 'transcript'
          ? () => transcribeAudio(job)
          : () => downloadVideo(job);

  downloadQueue.add(runner).catch((err) => {
    jobStore.update(job.id, {
      status: JobStatus.FAILED,
      error: err.message || String(err),
      completedAt: Date.now(),
    });
  });

  await logAdminAction({
    admin: req.admin,
    action: 'job.retry',
    target: prev.id,
    detail: { new_job_id: job.id, platform: job.platform, type: job.type },
  });

  res.status(202).json({
    success: true,
    data: {
      previousJobId: prev.id,
      jobId: job.id,
      job_id: job.id,
      status: 'started',
    },
  });
});

/**
 * GET /api/admin/downloads?status=&platform=&type=&actor=&search=&page=&limit=
 * Persisted history of started, completed, and failed videos across all users & guests.
 */
export const listAdminDownloads = wrapAsync(async (req, res) => {
  const db = getDb();
  const status = typeof req.query.status === 'string' && req.query.status && req.query.status !== 'all' ? req.query.status : null;
  const platform = typeof req.query.platform === 'string' && req.query.platform && req.query.platform !== 'all' ? req.query.platform.toLowerCase() : null;
  const type = typeof req.query.type === 'string' && req.query.type && req.query.type !== 'all' ? req.query.type : null;
  const actor = typeof req.query.actor === 'string' ? req.query.actor : 'all';
  const search = typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim() : null;

  const limit = Math.min(Math.max(parseInt(req.query.limit || '25', 10) || 25, 1), 100);
  const page = Math.min(Math.max(parseInt(req.query.page || '1', 10) || 1, 1), 200);

  const q = {};
  if (status) q.status = status;
  if (platform) q.platform = platform;
  if (type) q.type = type;
  if (actor === 'user') q.user_id = { $ne: null };
  else if (actor === 'anonymous') q.user_id = null;

  if (search) {
    const rx = new RegExp(escapeRegex(search.slice(0, 80)), 'i');
    const matchingUsers = await db
      .collection('users')
      .find({ $or: [{ email: rx }, { name: rx }] }, { projection: { _id: 1 } })
      .limit(50)
      .toArray();
    const userIds = matchingUsers.map((u) => u._id);
    q.$or = [
      { title: rx },
      { source_url: rx },
      { filename: rx },
      { platform: rx },
      { error: rx },
      { job_id: rx },
      ...(userIds.length > 0 ? [{ user_id: { $in: userIds } }] : []),
    ];
  }

  const [rows, total, statusAgg, platformAgg] = await Promise.all([
    db.collection('downloads').find(q).sort({ created_at: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    db.collection('downloads').countDocuments(q),
    db.collection('downloads').aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          bytes: { $sum: { $ifNull: ['$size', 0] } },
        },
      },
    ]).toArray(),
    db.collection('downloads').aggregate([
      {
        $group: {
          _id: { $ifNull: ['$platform', 'generic'] },
          count: { $sum: 1 },
          completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
          bytes: { $sum: { $ifNull: ['$size', 0] } },
        },
      },
      { $sort: { count: -1 } },
      { $limit: 12 },
    ]).toArray(),
  ]);

  const userMap = await resolveUserMap(rows.map((r) => r.user_id));

  const summary = {
    total: 0,
    started: 0,
    completed: 0,
    failed: 0,
    total_bytes: 0,
    success_rate: 100,
    top_platforms: platformAgg.map((p) => ({
      platform: p._id,
      count: p.count,
      completed: p.completed,
      failed: p.failed,
      bytes: p.bytes,
    })),
  };
  for (const s of statusAgg) {
    summary.total += s.count;
    summary.total_bytes += s.bytes || 0;
    if (s._id === 'started') summary.started = s.count;
    else if (s._id === 'completed') summary.completed = s.count;
    else if (s._id === 'failed') summary.failed = s.count;
  }
  const finishedTotal = summary.completed + summary.failed;
  summary.success_rate = finishedTotal > 0 ? Math.round((summary.completed / finishedTotal) * 100) : 100;

  const items = rows.map((row) => {
    const uidStr = row.user_id ? row.user_id.toString() : null;
    const userMeta = uidStr ? userMap.get(uidStr) : null;
    const liveJob = row.job_id ? jobStore.get(row.job_id) : null;
    const filePath = row.filename ? path.join(config.downloadDir, path.basename(row.filename)) : null;
    const fileAvailable = Boolean(filePath && fs.existsSync(filePath));
    return {
      id: row._id.toString(),
      job_id: row.job_id || null,
      platform: row.platform || 'generic',
      type: row.type || 'video',
      title: row.title || row.filename || row.source_url || 'Untitled media',
      source_url: row.source_url || null,
      filename: row.filename || null,
      file_available: fileAvailable,
      download_url: fileAvailable ? `/download/${path.basename(row.filename)}` : null,
      format_label: row.format_label || null,
      size: row.size || 0,
      size_str: row.size ? formatBytes(row.size) : null,
      status: liveJob?.status || row.status || 'completed',
      progress: liveJob?.progress ?? (row.status === 'completed' ? 100 : 0),
      speed: liveJob?.speed || null,
      error: row.error || liveJob?.error || null,
      user_id: uidStr,
      is_anonymous: !uidStr,
      user_email: userMeta?.email || null,
      user_name: userMeta?.name || null,
      user_plan: userMeta?.plan || null,
      created_at: row.created_at || null,
      started_at: row.started_at || row.created_at || null,
      completed_at: row.completed_at || null,
      duration_ms: row.duration_ms ?? null,
    };
  });

  res.json({
    success: true,
    data: {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      summary,
    },
  });
});

/** DELETE /api/admin/downloads/:id — remove a persisted download history row. */
export const deleteAdminDownload = wrapAsync(async (req, res) => {
  const db = getDb();
  let oid;
  try {
    oid = new ObjectId(req.params.id);
  } catch {
    throw Errors.BadRequest('Invalid download id');
  }
  const row = await db.collection('downloads').findOne({ _id: oid });
  if (!row) throw Errors.NotFound('Download record not found');
  await db.collection('downloads').deleteOne({ _id: oid });
  await logAdminAction({
    admin: req.admin,
    action: 'download.delete',
    target: row.title || row.job_id || req.params.id,
    detail: { platform: row.platform, status: row.status },
  });
  res.json({ success: true, data: { deleted: true, id: req.params.id } });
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

export default {
  getSystem,
  runCleanupNow,
  pauseQueue,
  resumeQueue,
  listJobs,
  getJobDetail,
  deleteSingleJob,
  retryFailedJob,
  listAdminDownloads,
  deleteAdminDownload,
  clearJobs,
  listAudit,
  listInvoices,
};
