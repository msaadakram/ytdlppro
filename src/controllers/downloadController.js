import { jobStore } from '../core/jobStore.js';
import downloadQueue from '../queue/index.js';
import { wrapAsync } from '../middlewares/error.js';
import { Errors } from '../utils/HttpError.js';
import { formatBytes } from '../utils/format.js';

export const getJobStatus = wrapAsync(async (req, res) => {
  const job = jobStore.get(req.params.id);
  if (!job) throw Errors.JobNotFound();
  res.setHeader('Cache-Control', 'no-store');
  const now = Date.now();
  res.json({
    success: true,
    data: {
      jobId: job.id,
      type: job.type,
      title: job.title || null,
      platform: job.platform || null,
      status: job.status,
      progress: job.progress,
      speed: job.speed,
      eta: job.eta,
      downloaded: job.downloaded,
      downloadedStr: job.downloaded ? formatBytes(job.downloaded) : null,
      total: job.total,
      totalStr: job.total ? formatBytes(job.total) : null,
      queueWaiting: downloadQueue.size,
      queueRunning: downloadQueue.pending,
      transcript: job.transcript,
      segments: job.segments,
      error: job.error,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      elapsedMs: job.startedAt ? (job.completedAt || now) - job.startedAt : now - job.createdAt,
    },
  });
});

export const getJobResult = wrapAsync(async (req, res) => {
  const job = jobStore.get(req.params.id);
  if (!job) throw Errors.JobNotFound();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    success: true,
    data: {
      jobId: job.id,
      title: job.title || null,
      platform: job.platform || null,
      status: job.status,
      filename: job.filename,
      size: job.size,
      sizeStr: job.size ? formatBytes(job.size) : null,
      downloadUrl: job.downloadUrl,
      transcript: job.transcript,
      segments: job.segments,
      jsonFilename: job.jsonFilename,
      jsonDownloadUrl: job.jsonDownloadUrl,
      jsonSize: job.jsonSize,
      error: job.error,
      createdAt: job.createdAt,
      completedAt: job.completedAt,
      expiresAt: job.expiresAt,
    },
  });
});
