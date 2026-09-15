/**
 * Pinterest URL detection utilities.
 */

export function isPinterestUrl(url) {
    try {
        const u = new URL(url);
        const host = u.hostname.toLowerCase();
        if (host === 'pinterest.com' || host.endsWith('.pinterest.com')) return true;
        if (host === 'pin.it' || host.endsWith('.pin.it')) return true;
        return false;
    } catch {
        return false;
    }
}
