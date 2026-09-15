/**
 * Reddit URL detection utilities.
 */

export function isRedditUrl(url) {
    try {
        const u = new URL(url);
        const host = u.hostname.toLowerCase();
        if (host === 'reddit.com' || host.endsWith('.reddit.com')) return true;
        if (host === 'redd.it' || host.endsWith('.redd.it')) return true;
        return false;
    } catch {
        return false;
    }
}
