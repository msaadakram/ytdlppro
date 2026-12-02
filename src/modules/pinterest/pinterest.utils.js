/**
 * Pinterest URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isPinterestUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'pin.it' || host.endsWith('.pin.it')) return true;
    if (/^(?:[a-z0-9-]+\.)*pinterest\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/i.test(host)) return true;
    return false;
}
