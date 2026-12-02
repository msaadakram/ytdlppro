/**
 * Snapchat URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isSnapchatUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'snapchat.com' || host.endsWith('.snapchat.com')) return true;
    return false;
}
