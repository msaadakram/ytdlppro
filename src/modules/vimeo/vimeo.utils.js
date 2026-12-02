/**
 * Vimeo URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isVimeoUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'vimeo.com' || host.endsWith('.vimeo.com')) return true;
    return false;
}

/**
 * Rewrite public watch URLs to the embed-player form.
 *
 * Vimeo revoked the OAuth tokens behind yt-dlp's default API clients, so
 * plain vimeo.com/<id> links fail with 401 ("Failed to fetch macos OAuth
 * token") while player.vimeo.com/video/<id> still extracts anonymously.
 * Unlisted hashes (vimeo.com/<id>/<hash> or ?h=<hash>) are preserved.
 * Non-watch URLs (channels without a trailing id, ondemand pages, …) and
 * already-embed URLs pass through untouched.
 */
export function toEmbedUrl(url) {
    try {
        const u = new URL(url);
        const host = u.hostname.toLowerCase();
        if (host === 'player.vimeo.com') return url;
        const segs = u.pathname.split('/').filter(Boolean);
        const digits = segs.filter((s) => /^\d+$/.test(s));
        if (digits.length === 0) return url;
        const id = digits[digits.length - 1];
        const hashSeg = segs.find((s) => s !== id && /^[0-9a-f]{6,}$/i.test(s));
        const h = u.searchParams.get('h') || hashSeg || null;
        return `https://player.vimeo.com/video/${id}${h ? `?h=${h}` : ''}`;
    } catch {
        return url;
    }
}
