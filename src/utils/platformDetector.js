/**
 * Consolidated URL-to-platform detection.
 * Centralises all the is*Url functions from individual platform modules.
 */

/** Exact-or-subdomain match: 'www.youtube.com' matches 'youtube.com' but 'fakeyoutube.com' does not. */
export function domainMatch(host, base) {
  const h = String(host || '').toLowerCase();
  const b = String(base || '').toLowerCase();
  return h === b || h.endsWith('.' + b);
}

const detectors = [
  { platform: 'youtube',     test: (h) => h === 'youtu.be' || domainMatch(h, 'youtube.com') || domainMatch(h, 'youtube-nocookie.com') },
  { platform: 'tiktok',      test: (h) => domainMatch(h, 'tiktok.com') },
  { platform: 'instagram',   test: (h) => domainMatch(h, 'instagram.com') || domainMatch(h, 'instagr.am') },
  { platform: 'facebook',    test: (h) => domainMatch(h, 'facebook.com') || domainMatch(h, 'fb.watch') || domainMatch(h, 'fb.com') },
  { platform: 'vimeo',       test: (h) => domainMatch(h, 'vimeo.com') },
  { platform: 'twitch',      test: (h) => domainMatch(h, 'twitch.tv') },
  { platform: 'dailymotion', test: (h) => domainMatch(h, 'dailymotion.com') || domainMatch(h, 'dai.ly') },
  { platform: 'reddit',      test: (h) => domainMatch(h, 'reddit.com') || domainMatch(h, 'redd.it') },
  { platform: 'soundcloud',  test: (h) => domainMatch(h, 'soundcloud.com') || domainMatch(h, 'on.soundcloud.com') },
  { platform: 'kick',        test: (h) => domainMatch(h, 'kick.com') },
  { platform: 'snapchat',    test: (h) => domainMatch(h, 'snapchat.com') },
  { platform: 'linkedin',    test: (h) => domainMatch(h, 'linkedin.com') || domainMatch(h, 'lnkd.in') },
  { platform: 'pinterest',   test: (h) => domainMatch(h, 'pin.it') || /^(?:[a-z0-9-]+\.)*pinterest\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/i.test(h) },
  { platform: 'niconico',    test: (h) => domainMatch(h, 'nicovideo.jp') || domainMatch(h, 'niconico.jp') || domainMatch(h, 'nico.ms') },
  { platform: 'twitter',     test: (h) => domainMatch(h, 'x.com') || domainMatch(h, 'twitter.com') },
  { platform: 'bilibili',    test: (h) => domainMatch(h, 'bilibili.com') || domainMatch(h, 'b23.tv') },
  { platform: 'twitcasting', test: (h) => domainMatch(h, 'twitcasting.tv') },
  { platform: 'threads',     test: (h) => domainMatch(h, 'threads.net') || domainMatch(h, 'threads.com') },
  { platform: 'bluesky',     test: (h) => domainMatch(h, 'bsky.app') },
  { platform: 'rumble',      test: (h) => domainMatch(h, 'rumble.com') },
  { platform: 'vk',          test: (h) => domainMatch(h, 'vk.com') || domainMatch(h, 'vkvideo.ru') },
  { platform: 'okru',        test: (h) => domainMatch(h, 'ok.ru') },
  { platform: 'tumblr',      test: (h) => domainMatch(h, 'tumblr.com') },
  { platform: 'streamable',  test: (h) => domainMatch(h, 'streamable.com') },
  { platform: 'loom',        test: (h) => domainMatch(h, 'loom.com') },
  { platform: 'bandcamp',    test: (h) => domainMatch(h, 'bandcamp.com') },
  { platform: 'mixcloud',    test: (h) => domainMatch(h, 'mixcloud.com') },
  { platform: 'ted',         test: (h) => domainMatch(h, 'ted.com') },
  { platform: 'imgur',       test: (h) => domainMatch(h, 'imgur.com') },
  { platform: '9gag',        test: (h) => domainMatch(h, '9gag.com') },
  { platform: 'odysee',      test: (h) => domainMatch(h, 'odysee.com') },
  { platform: 'coub',        test: (h) => domainMatch(h, 'coub.com') },
  { platform: 'medal',       test: (h) => domainMatch(h, 'medal.tv') },
];

export const DETECTED_PLATFORM_NAMES = detectors.map((d) => d.platform);

const CACHE = new Map();
const CACHE_MAX = 2000;

function cacheSet(key, value) {
  // Evict oldest (insertion order) when exceeding the cap.
  if (CACHE.has(key)) CACHE.delete(key);
  while (CACHE.size >= CACHE_MAX) {
    const oldest = CACHE.keys().next().value;
    CACHE.delete(oldest);
  }
  CACHE.set(key, value);
}

/**
 * Detect the platform for a given URL.
 * @param {string} url
 * @returns {{ platform: string, hostname: string } | null}
 */
export function detectPlatform(url) {
  if (CACHE.has(url)) return CACHE.get(url);

  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();

    for (const d of detectors) {
      if (d.test(host)) {
        const result = { platform: d.platform, hostname: host };
        cacheSet(url, result);
        return result;
      }
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * True only for public http(s) URLs. Rejects localhost, loopback, RFC1918
 * private ranges, link-local (169.254.), metadata hosts, .local/.internal,
 * and non-http(s) protocols — blocks SSRF via the universal endpoint.
 * @param {string} str
 */
export function isPublicHttpUrl(str) {
  if (typeof str !== 'string') return false;
  let u;
  try {
    u = new URL(str.trim());
  } catch {
    return false;
  }
  const proto = u.protocol.toLowerCase();
  if (proto !== 'http:' && proto !== 'https:') return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return false;

  // Hostname blocklist (no DNS resolution here — IP literals + obvious names).
  if (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.google' ||
    host === 'instance-data' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) return false;

  // IPv6 literals (URL.hostname keeps brackets: "[::1]").
  let h = host.toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.includes(':')) {
    if (h === '::1' || h === '::ffff:127.0.0.1') return false;
    // IPv4-mapped IPv6 (::ffff:0:0/96, often normalized to hex like
    // ::ffff:7f00:1) — apply the IPv4 checks to the embedded address.
    if (h.startsWith('::ffff:')) {
      const tail = h.slice('::ffff:'.length);
      let a, b, c, d;
      if (tail.includes('.')) {
        [a, b, c, d] = tail.split('.').map(Number);
      } else if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/i.test(tail)) {
        const [hi, lo] = tail.split(':').map((x) => parseInt(x, 16));
        a = (hi >> 8) & 255; b = hi & 255; c = (lo >> 8) & 255; d = lo & 255;
      }
      if ([a, b, c, d].every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
        if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31)
          || (a === 192 && b === 168) || a === 0 || (a === 169 && b === 254)) return false;
        return true;
      }
      return false; // unparseable mapped form — fail closed
    }
    if (h.startsWith('fc') || h.startsWith('fd')) return false; // fc00::/7 unique-local
    if (h.startsWith('fe80')) return false; // link-local
    if (h === '::' || h === '::ffff:0.0.0.0') return false; // unspecified
    return true;
  }

  // IPv4 literals.
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]); const b = Number(v4[2]);
    if ([a, b, Number(v4[3]), Number(v4[4])].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    if (a === 127) return false; // loopback
    if (a === 10) return false; // RFC1918
    if (a === 172 && b >= 16 && b <= 31) return false; // RFC1918
    if (a === 192 && b === 168) return false; // RFC1918
    if (a === 0) return false; // 0.0.0.0/8
    if (a === 169 && b === 254) return false; // link-local / cloud metadata
    return true;
  }

  return true;
}

/** Strict URL check: must be a public http(s) URL (SSRF-safe). */
export function isLikelyUrl(str) {
  return isPublicHttpUrl(str);
}

export function clearCache() {
  CACHE.clear();
}
