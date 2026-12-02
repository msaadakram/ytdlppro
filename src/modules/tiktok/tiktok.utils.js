/**
 * TikTok URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isTikTokUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    // covers www.tiktok.com, vm.tiktok.com, vt.tiktok.com
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return true;
    return false;
}
