import { config } from '../config/index.js';
import logger from '../utils/logger.js';

const DEFAULT_API = 'https://api.ytultra.com/ikool/youtube/download';

function apiUrl() {
  return (config.ytultraApiUrl || DEFAULT_API).trim();
}

function timeoutMs() {
  return config.ytultraTimeoutMs || 25000;
}

export function ytultraEnabled() {
  return config.ytultraEnabled !== false;
}

/** Byte fetching via direct googlevideo URL. Default OFF (IP-locked 403s). */
export function ytultraDirectEnabled() {
  return config.ytultraEnabled !== false && config.ytultraDirectDownload === true;
}

/**
 * POST {url} to ytultra, returns raw {title, imageUrl, duration, medias[]}.
 * Throws on non-0000 code or network failure (caller falls back to yt-dlp).
 */
export async function fetchYtultraRaw(url) {
  const endpoint = apiUrl();
  // Browser headers: the API 403s bare non-browser clients (e.g. Python-urllib).
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: 'https://www.downforge.me',
      Referer: 'https://www.downforge.me/',
    },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(timeoutMs()),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(`ytultra HTTP ${res.status}`);
  if (json.code !== '0000' || !json.data) {
    throw new Error(`ytultra error: ${json.msg || json.code || 'unknown'}`);
  }
  return json.data;
}

function parseMedia(m, idx) {
  const fmt = m.format || '';
  const url = m.url || '';
  if (!url) return null;
  // e.g. "720p (124.12 MB) [.mp4]" / "720p (40.78 MB) [.m4a]"
  const qMatch = fmt.match(/(\d{3,4})p/i);
  const extMatch = fmt.match(/\[\.(\w+)\]/);
  const height = qMatch ? parseInt(qMatch[1], 10) : 0;
  const ext = (extMatch ? extMatch[1] : '').toLowerCase() || (fmt.includes('m4a') ? 'm4a' : 'mp4');
  const isAudio = ext === 'm4a' || ext === 'mp3' || ext === 'opus' || (!/p\b/i.test(fmt) && /m4a|audio/i.test(fmt));
  return {
    index: idx,
    format: fmt || `${height ? `${height}p` : 'best'} [.${ext}]`,
    url,
    height,
    ext,
    isAudio,
    fileSize: typeof m.fileSize === 'number' ? m.fileSize : null,
    quality: m.quality || null,
  };
}

export function parseYtultraMedias(data) {
  const medias = Array.isArray(data?.medias) ? data.medias : [];
  return medias.map(parseMedia).filter(Boolean);
}

/**
 * Normalized info for controllers: title/thumbnail/duration + video/audio lists.
 */
export async function fetchYtultraInfo(url) {
  const data = await fetchYtultraRaw(url);
  const all = parseYtultraMedias(data);
  const videos = all.filter((m) => !m.isAudio && m.height > 0);
  const audios = all.filter((m) => m.isAudio);
  // Fallback: if ext parsing failed, treat height>0 as video.
  const videoFormats = (videos.length ? videos : all.filter((m) => m.height > 0)).map((m, i) => ({
    format_id: `ytultra-${m.index}`,
    ext: m.ext === 'm4a' ? 'mp4' : m.ext,
    resolution: m.height ? `${m.height}p` : undefined,
    width: null,
    height: m.height || null,
    fps: null,
    vcodec: 'avc1',
    acodec: 'mp4a',
    filesize: m.fileSize,
    filesize_approx: m.fileSize,
    format_note: m.height ? `${m.height}p` : m.format,
    protocol: 'https',
    url: m.url,
    source: 'ytultra',
    _ytultraIndex: m.index,
  }));
  const audioFormats = (audios.length ? audios : []).map((m) => ({
    format_id: `ytultra-${m.index}`,
    ext: m.ext || 'm4a',
    resolution: undefined,
    abr: null,
    acodec: 'mp4a',
    vcodec: 'none',
    filesize: m.fileSize,
    filesize_approx: m.fileSize,
    format_note: m.format,
    protocol: 'https',
    url: m.url,
    source: 'ytultra',
    _ytultraIndex: m.index,
  }));
  return {
    source: 'ytultra',
    title: data.title || 'YouTube video',
    thumbnail: data.imageUrl || null,
    duration: data.duration ?? null,
    medias: all,
    videoFormats,
    audioFormats,
  };
}

/**
 * Pick the best direct URL for a requested quality label (144p..8k/best/worst).
 * Returns the media object or null.
 */
export function pickYtultraMedia(medias, { quality, wantAudio = false } = {}) {
  const pool = medias.filter((m) => (wantAudio ? m.isAudio : !m.isAudio && m.height > 0));
  const list = pool.length ? pool : medias.filter((m) => !m.isAudio);
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => (a.height || 0) - (b.height || 0));
  if (!quality || quality === 'best') return sorted[sorted.length - 1];
  if (quality === 'worst') return sorted[0];
  const hMatch = String(quality).match(/(\d{3,4})/);
  const h = hMatch ? parseInt(hMatch[1], 10) : 0;
  if (!h) return sorted[sorted.length - 1];
  // Highest rendition at or below requested height, else lowest above.
  let best = null;
  for (const m of sorted) {
    if ((m.height || 0) <= h) best = m;
  }
  if (best) return best;
  return sorted[0];
}

export async function resolveYtultraDirectUrl(url, { quality, formatId, wantAudio = false } = {}) {
  const data = await fetchYtultraRaw(url);
  const medias = parseYtultraMedias(data);
  let picked = null;
  if (formatId && /^ytultra-\d+$/.test(formatId.trim())) {
    const idx = parseInt(formatId.trim().split('-')[1], 10);
    picked = medias.find((m) => m.index === idx) || null;
  }
  if (!picked) picked = pickYtultraMedia(medias, { quality, wantAudio });
  if (!picked) throw new Error('ytultra: no matching format');
  return { directUrl: picked.url, media: picked, title: data.title || null, thumbnail: data.imageUrl || null };
}

/**
 * Stream a direct googlevideo URL to disk with progress + size guard.
 */
export async function downloadDirectToFile(directUrl, destPath, { onProgress, maxBytes } = {}) {
  // googlevideo redirector links are IP-locked (403 off-network) and 302 to the
  // nearest edge — send full browser headers + Referer so edge checks pass.
  const res = await fetch(directUrl, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: 'https://www.youtube.com/',
      Origin: 'https://www.youtube.com',
    },
    signal: AbortSignal.timeout(Math.max(config.maxDownloadTime * 1000, 60000)),
  });
  if (res.status === 403) throw new Error('direct download HTTP 403 (stream URL is IP-locked or expired — will fall back to yt-dlp)');
  if (!res.ok || !res.body) throw new Error(`direct download HTTP ${res.status}`);
  const total = parseInt(res.headers.get('content-length') || '0', 10) || 0;
  if (maxBytes && total > maxBytes) throw new Error(`File exceeds max size`);
  const { createWriteStream } = await import('node:fs');
  let downloaded = 0;
  const started = Date.now();
  await new Promise((resolve, reject) => {
    const out = createWriteStream(destPath);
    const reader = res.body.getReader();
    const pump = async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          downloaded += value.byteLength;
          if (maxBytes && downloaded > maxBytes) {
            out.destroy();
            reject(new Error('File exceeds max size'));
            return;
          }
          await new Promise((res2, rej2) => out.write(value, (e) => (e ? rej2(e) : res2())));
          if (onProgress && total) {
            const elapsed = Math.max((Date.now() - started) / 1000, 0.1);
            onProgress({
              progress: Math.min(99, Math.round((downloaded / total) * 100)),
              downloaded,
              total,
              speed: `${(downloaded / 1024 / 1024 / elapsed).toFixed(2)}MB/s`,
              eta: Math.round((total - downloaded) / Math.max(downloaded / elapsed, 1)),
            });
          }
        }
        out.end(() => resolve());
      } catch (e) {
        out.destroy();
        reject(e);
      }
    };
    pump();
  });
  return { downloaded, total: total || downloaded };
}
