import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from '../config/index.js';
import logger from '../utils/logger.js';
import { sanitizeFilename } from '../utils/format.js';
import { JobStatus, jobStore } from './jobStore.js';
import { recordDownload } from './usage.js';
import { fetchYtultraInfo, resolveYtultraDirectUrl, downloadDirectToFile, ytultraEnabled, ytultraDirectEnabled } from './ytultra.js';
import { fetchInfo } from './ytdlp.js';
import { detectPlatform, isPublicHttpUrl } from '../utils/platformDetector.js';
import { moveFileSafe } from '../utils/platformHelpers.js';

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

function isYouTubeUrl(url, platform) {
  if (platform === 'youtube') return true;
  try {
    return detectPlatform(url)?.platform === 'youtube';
  } catch {
    return /youtube\.com|youtu\.be/i.test(url || '');
  }
}

function ffmpegBin() {
  return config.ffmpegBin || 'ffmpeg';
}

function extractFrame(input, output, ss = '1') {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin(), ['-y', '-ss', ss, '-i', input, '-vframes', '1', '-q:v', '2', output], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString().slice(-2000); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg thumbnail failed (${code}): ${stderr.slice(-500)}`));
    });
  });
}

function imageExtFromContentType(ctype = '') {
  const low = String(ctype).toLowerCase();
  if (low.includes('png')) return 'png';
  if (low.includes('webp')) return 'webp';
  return 'jpg';
}

async function downloadImageToFile(imageUrl, destPath) {
  if (!isPublicHttpUrl(imageUrl)) {
    throw new Error('Invalid or private thumbnail image URL');
  }
  const res = await fetch(imageUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok || !res.body) throw new Error(`thumbnail image HTTP ${res.status}`);
  if (res.url && !isPublicHttpUrl(res.url)) {
    throw new Error('Redirected thumbnail URL is not a public http(s) URL');
  }
  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  if (ctype && !ctype.startsWith('image/')) throw new Error(`unexpected content-type ${ctype}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('thumbnail image too large');
  if (buf.length < 1024) throw new Error('thumbnail image too small');
  await fsp.writeFile(destPath, buf);
  return { bytes: buf.length, contentType: ctype };
}

async function safeUnlink(p) {
  try { await fsp.unlink(p); } catch { /* ignore */ }
}

/**
 * Server-side YouTube thumbnail pipeline (same ytultra URL as video/music/transcribe):
 * 1. Download video via ytultra direct URL to temp (360p to save bandwidth).
 * 2. Extract frame at 1s via ffmpeg → jpg in downloads/ → /download/*.jpg
 * 3. Fallback: download ytultra imageUrl directly to downloads/.
 * Job contract matches video/audio/transcript (COMPLETED + downloadUrl).
 */
export async function downloadThumbnail(job) {
  jobStore.update(job.id, { status: JobStatus.DOWNLOADING, startedAt: Date.now(), progress: 5 });
  recordDownload(jobStore.get(job.id) || job, 'started').catch(() => {});
  logger.info({ jobId: job.id, platform: job.platform }, 'thumbnail job started');

  const safeId = sanitizeFilename(job.id).slice(0, 40);
  const base = sanitizeFilename(job.title || 'thumbnail').slice(0, 80) || 'thumbnail';
  const finalName = `${base}_${job.id.slice(0, 8)}.jpg`;
  const finalPath = path.join(config.downloadDir, finalName);
  const tmpVideo = path.join(config.tempDir, `${safeId}_${Date.now()}.thumb.mp4`);
  const tmpFrame = path.join(config.tempDir, `${safeId}_${Date.now()}.frame.jpg`);

  try {
    if (ytultraEnabled() && isYouTubeUrl(job.url, job.platform)) {
      // Step 1: same ytultra URL — fetch info (title + image fallback) + direct video.
      let imageUrl = null;
      let title = job.title;
      try {
        const yt = await fetchYtultraInfo(job.url);
        imageUrl = yt.thumbnail || null;
        if (!title || title === 'thumbnail') title = yt.title || title;
        if (title && title !== job.title) jobStore.update(job.id, { title });
      } catch (err) {
        logger.warn({ jobId: job.id, err: err.message }, 'ytultra thumbnail info failed');
      }

      // Step 2 (opt-in only): download video on server via direct URL, then
      // extract a frame. Direct URLs are IP-locked (403 off-network), so by
      // default we skip to the cover-image step below.
      let videoOk = false;
      if (ytultraDirectEnabled()) {
        try {
          const { directUrl } = await resolveYtultraDirectUrl(job.url, { quality: '360p', wantAudio: false });
          jobStore.update(job.id, { progress: 20 });
          await downloadDirectToFile(directUrl, tmpVideo, {
            maxBytes: config.maxFileSize,
            onProgress: (p) => jobStore.update(job.id, {
              status: JobStatus.DOWNLOADING,
              progress: Math.min(70, p.progress),
              speed: p.speed,
              eta: p.eta,
              downloaded: p.downloaded,
              total: p.total,
            }),
          });
          videoOk = fs.existsSync(tmpVideo);
        } catch (err) {
          logger.warn({ jobId: job.id, err: err.message }, 'ytultra video download for thumbnail failed, trying image fallback');
        }
      }

      // Step 3: extract frame via ffmpeg.
      if (videoOk) {
        try {
          jobStore.update(job.id, { progress: 80 });
          await extractFrame(tmpVideo, tmpFrame, '1');
          const st = await fsp.stat(tmpFrame);
          if (st.size < 1024) throw new Error('extracted frame too small');
          const outName = `${sanitizeFilename(title || base).slice(0, 80) || base}_${job.id.slice(0, 8)}.jpg`;
          const outPath = path.join(config.downloadDir, outName);
          await moveFileSafe(tmpFrame, outPath);
          const finalStat = await fsp.stat(outPath);
          await safeUnlink(tmpVideo);
          jobStore.update(job.id, {
            status: JobStatus.COMPLETED,
            progress: 100,
            filename: outName,
            filepath: outPath,
            size: finalStat.size,
            downloadUrl: `/download/${outName}`,
            completedAt: Date.now(),
          });
          try { jobStore.persist(); } catch { /* best-effort */ }
          recordDownload(jobStore.get(job.id), 'completed').catch(() => {});
          logger.info({ jobId: job.id, file: outName }, 'thumbnail extracted from video');
          return jobStore.get(job.id);
        } catch (err) {
          logger.warn({ jobId: job.id, err: err.message }, 'ffmpeg frame extract failed, trying image fallback');
        }
      }

      // Step 4 fallback: download cover imageUrl directly → server /download/*.jpg
      if (imageUrl) {
        jobStore.update(job.id, { progress: 85 });
        const tmpImg = path.join(config.tempDir, `${safeId}_${Date.now()}.cover.jpg`);
        try {
          await downloadImageToFile(imageUrl, tmpImg);
          const outName = `${sanitizeFilename(title || base).slice(0, 80) || base}_${job.id.slice(0, 8)}.jpg`;
          const outPath = path.join(config.downloadDir, outName);
          await moveFileSafe(tmpImg, outPath);
          const finalStat = await fsp.stat(outPath);
          await safeUnlink(tmpVideo);
          await safeUnlink(tmpFrame);
          jobStore.update(job.id, {
            status: JobStatus.COMPLETED,
            progress: 100,
            filename: outName,
            filepath: outPath,
            size: finalStat.size,
            downloadUrl: `/download/${outName}`,
            completedAt: Date.now(),
          });
          try { jobStore.persist(); } catch { /* best-effort */ }
          recordDownload(jobStore.get(job.id), 'completed').catch(() => {});
          logger.info({ jobId: job.id, file: outName }, 'thumbnail saved from cover image');
          return jobStore.get(job.id);
        } catch (err) {
          await safeUnlink(tmpImg);
          throw err;
        } finally {
          await safeUnlink(tmpVideo);
          await safeUnlink(tmpFrame);
        }
      }
      throw new Error('ytultra thumbnail failed (no video frame, no cover image)');
    }

    // Universal / non-YouTube cover thumbnail extraction via yt-dlp info
    let title = job.title;
    let imageUrl = job.thumbnailUrl || null;
    if (!imageUrl) {
      jobStore.update(job.id, { progress: 25 });
      const info = await fetchInfo(job.url, job.platform || 'generic', { timeoutMs: 20_000 });
      if (!title || title === 'thumbnail') title = info.title || title;
      if (title && title !== job.title) jobStore.update(job.id, { title });
      const sortedThumbs = Array.isArray(info.thumbnails)
        ? info.thumbnails
            .filter((t) => t && t.url && isPublicHttpUrl(t.url))
            .sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)))
        : [];
      imageUrl = sortedThumbs[0]?.url || (isPublicHttpUrl(info.thumbnail) ? info.thumbnail : null);
    }

    if (!imageUrl) {
      throw new Error('No downloadable thumbnail image was found for this URL');
    }

    jobStore.update(job.id, { progress: 70 });
    const tmpImg = path.join(config.tempDir, `${safeId}_${Date.now()}.cover`);
    try {
      const { contentType } = await downloadImageToFile(imageUrl, tmpImg);
      const ext = imageExtFromContentType(contentType);
      const outName = `${sanitizeFilename(title || base).slice(0, 80) || base}_${job.id.slice(0, 8)}.${ext}`;
      const outPath = path.join(config.downloadDir, outName);
      await moveFileSafe(tmpImg, outPath);
      const finalStat = await fsp.stat(outPath);
      jobStore.update(job.id, {
        status: JobStatus.COMPLETED,
        progress: 100,
        filename: outName,
        filepath: outPath,
        size: finalStat.size,
        downloadUrl: `/download/${outName}`,
        completedAt: Date.now(),
      });
      try { jobStore.persist(); } catch { /* best-effort */ }
      recordDownload(jobStore.get(job.id), 'completed').catch(() => {});
      logger.info({ jobId: job.id, file: outName, platform: job.platform }, 'universal thumbnail saved');
      return jobStore.get(job.id);
    } catch (err) {
      await safeUnlink(tmpImg);
      throw err;
    }
  } catch (err) {
    await safeUnlink(tmpVideo);
    await safeUnlink(tmpFrame);
    jobStore.update(job.id, { status: JobStatus.FAILED, error: err.message || String(err), completedAt: Date.now() });
    recordDownload(jobStore.get(job.id), 'failed').catch(() => {});
    logger.error({ jobId: job.id, err: err.message }, 'thumbnail failed');
    throw err;
  }
}
