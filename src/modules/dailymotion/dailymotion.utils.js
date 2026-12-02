/**
 * Dailymotion URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isDailymotionUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'dailymotion.com' || host.endsWith('.dailymotion.com')) return true;
    if (host === 'dai.ly' || host.endsWith('.dai.ly')) return true;
    return false;
}
