/**
 * Facebook URL detection utilities.
 */

export function isFacebookUrl(url) {
    try {
        const u = new URL(url);
        const host = u.hostname.toLowerCase();
        if (host === 'facebook.com' || host.endsWith('.facebook.com')) return true;
        if (host === 'fb.watch' || host.endsWith('.fb.watch')) return true;
        return false;
    } catch {
        return false;
    }
}
