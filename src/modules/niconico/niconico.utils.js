/**
 * Niconico URL detection utilities.
 */

export function isNiconicoUrl(url) {
    try {
        const u = new URL(url);
        const host = u.hostname.toLowerCase();
        if (host === 'nicovideo.jp' || host.endsWith('.nicovideo.jp')) return true;
        if (host === 'niconico.jp' || host.endsWith('.niconico.jp')) return true;
        return false;
    } catch {
        return false;
    }
}
