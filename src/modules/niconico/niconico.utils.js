/**
 * Niconico URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isNiconicoUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'nicovideo.jp' || host.endsWith('.nicovideo.jp')) return true;
    if (host === 'niconico.jp' || host.endsWith('.niconico.jp')) return true;
    if (host === 'nico.ms' || host.endsWith('.nico.ms')) return true;
    return false;
}

/**
 * Normalize nico.ms shortlinks and mobile watch links to canonical www.nicovideo.jp watch URLs.
 */
export function normalizeNiconicoUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    const idMatch = trimmed.match(/(?:watch\/|nico\.ms\/)((?:sm|so|nm)\d+)/i);
    if (idMatch?.[1]) {
        return `https://www.nicovideo.jp/watch/${idMatch[1].toLowerCase()}`;
    }
    return trimmed;
}

const ALLOWED_THUMB_HOSTS = [
    'nicovideo.cdn.nimg.jp',
    'img.cdn.nimg.jp',
    'tn.smilevideo.jp',
    'lohas.nicoseiga.jp',
];

export function isAllowedNiconicoThumbUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
        const host = u.hostname.toLowerCase();
        return ALLOWED_THUMB_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
    } catch {
        return false;
    }
}
