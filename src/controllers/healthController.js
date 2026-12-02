import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { supportedVideoQualities, supportedAudioFormats } from '../core/download.js';
import { metrics } from '../core/metrics.js';
import { jobStore, JobStatus } from '../core/jobStore.js';
import { cookieStore } from '../core/cookieStore.js';
import downloadQueue from '../queue/index.js';
import { getMailStatus } from '../utils/mailer.js';
import { config } from '../config/index.js';
import { DETECTED_PLATFORM_NAMES } from '../utils/platformDetector.js';

const startedAt = Date.now();

const pkg = JSON.parse(
  fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../package.json'), 'utf8')
);

const SUPPORTED_PLATFORMS = DETECTED_PLATFORM_NAMES;

/** Endpoints shown on the public status page, with the metric key used to look up live stats. */
const MONITORED_ENDPOINTS = [
  { key: 'GET /api/health', path: '/api/health', method: 'GET', group: 'core', desc: 'Health check' },
  { key: 'GET /api/capabilities', path: '/api/capabilities', method: 'GET', group: 'core', desc: 'Capabilities & formats' },
  { key: 'POST /api/info', path: '/api/info', method: 'POST', group: 'core', desc: 'Metadata + formats (any platform)' },
  { key: 'POST /api/niconico/info', path: '/api/niconico/info', method: 'POST', group: 'niconico', desc: 'NicoNico metadata & formats' },
  { key: 'POST /api/niconico/download', path: '/api/niconico/download', method: 'POST', group: 'niconico', desc: 'NicoNico video download' },
  { key: 'POST /api/niconico/audio', path: '/api/niconico/audio', method: 'POST', group: 'niconico', desc: 'NicoNico audio extraction' },
  { key: 'POST /api/download', path: '/api/download', method: 'POST', group: 'download', desc: 'Video download' },
  { key: 'POST /api/audio', path: '/api/audio', method: 'POST', group: 'download', desc: 'Audio extraction' },
  { key: 'POST /api/thumbnail', path: '/api/thumbnail', method: 'POST', group: 'download', desc: 'Cover thumbnail extraction' },
  { key: 'POST /api/transcribe', path: '/api/transcribe', method: 'POST', group: 'transcription', desc: 'AI transcripts' },
  { key: 'POST /api/youtube/info', path: '/api/youtube/info', method: 'POST', group: 'platform', desc: 'YouTube metadata' },
];

const DEGRADED_ERROR_RATE = 30; // % of 4xx/5xx within the window marks an endpoint degraded
const DEGRADED_MIN_CALLS = 10; // …but only once the endpoint has enough traffic to judge
const DEGRADED_QUEUE_DEPTH = 20; // queued jobs waiting beyond this saturate the workers

export function health(_req, res) {
  res.json({
    success: true,
    data: { status: 'ok', uptime: Math.floor((Date.now() - startedAt) / 1000) },
  });
}

export function getCapabilities(_req, res) {
  res.json({
    success: true,
    data: {
      supportedPlatforms: SUPPORTED_PLATFORMS,
      videoQualities: supportedVideoQualities(),
      videoContainers: ['mp4', 'mkv', 'webm'],
      audioFormats: supportedAudioFormats(),
      audioQualities: ['128', '192', '256', '320'],
    },
  });
}

function countJobs() {
  const counts = { queued: 0, downloading: 0, processing: 0, completed: 0, failed: 0, expired: 0, active: 0 };
  for (const job of jobStore.list()) {
    if (job.status in counts) counts[job.status] += 1;
  }
  counts.active = counts.queued + counts.downloading + counts.processing;
  return counts;
}

export function getStatus(_req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const now = Date.now();
  const mem = process.memoryUsage();

  const endpoints = MONITORED_ENDPOINTS.map((ep) => {
    const stats = metrics.getRoute(ep.key);
    const calls = stats?.calls ?? 0;
    const errorRate = calls ? ((stats.errors / calls) * 100) : 0;
    let healthState = 'unknown'; // no traffic in the window yet
    if (calls > 0) {
      healthState = calls >= DEGRADED_MIN_CALLS && errorRate >= DEGRADED_ERROR_RATE ? 'degraded' : 'operational';
    }
    return {
      path: ep.path,
      method: ep.method,
      group: ep.group,
      desc: ep.desc,
      state: healthState,
      calls,
      errors: stats?.errors ?? 0,
      avgLatencyMs: stats?.avgLatencyMs ?? null,
      p95LatencyMs: stats?.p95LatencyMs ?? null,
      successRate: stats?.successRate ?? null,
      windowMinutes: stats?.windowMinutes ?? null,
    };
  });

  const jobs = countJobs();
  const queue = {
    waiting: downloadQueue.size,
    running: downloadQueue.pending,
    concurrency: config.maxConcurrentDownloads,
  };

  const mail = getMailStatus();

  const reasons = [];
  const degradedEndpoint = endpoints.find((e) => e.state === 'degraded');
  if (degradedEndpoint) {
    reasons.push(`High error rate on ${degradedEndpoint.path}`);
  }
  // Surface broken signup/reset email delivery on the status page instead of
  // failing silently (users get stuck on the verify screen otherwise).
  if (!mail.configured) {
    reasons.push('Verification emails are not configured (RESEND_API_KEY missing)');
  } else if (mail.testSender) {
    reasons.push('Verification emails use the Resend test sender (only reaches the account owner)');
  }
  if (queue.waiting > DEGRADED_QUEUE_DEPTH) {
    reasons.push(`${queue.waiting} downloads waiting in queue`);
  }
  if (mem.rss > 1.5 * 1024 * 1024 * 1024) {
    reasons.push('High memory usage');
  }

  res.json({
    success: true,
    data: {
      status: reasons.length ? 'degraded' : 'ok',
      reasons,
      version: pkg.version,
      startedAt: new Date(startedAt).toISOString(),
      uptime: Math.floor((now - startedAt) / 1000),
      timestamp: new Date(now).toISOString(),
      process: {
        node: process.version,
        rssMb: Math.round(mem.rss / 1048576),
        heapMb: Math.round(mem.heapUsed / 1048576),
      },
      queue,
      jobs,
      mail,
      endpoints,
      platforms: SUPPORTED_PLATFORMS.map((p) => ({
        id: p,
        hasCookies: cookieStore.platformCookies.has(p),
      })),
    },
  });
}
