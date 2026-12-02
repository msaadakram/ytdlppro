/**
 * Kick URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isKickUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'kick.com' || host.endsWith('.kick.com')) return true;
    return false;
}
