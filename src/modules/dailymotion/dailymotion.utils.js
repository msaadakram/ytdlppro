/**
 * Dailymotion URL detection utilities.
 */

export function isDailymotionUrl(url) {
    try {
        const u = new URL(url);
        const host = u.hostname.toLowerCase();
        if (host === 'dailymotion.com' || host.endsWith('.dailymotion.com')) return true;
        if (host === 'dai.ly' || host.endsWith('.dai.ly')) return true;
        return false;
    } catch {
        return false;
    }
}
