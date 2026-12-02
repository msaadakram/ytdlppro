/**
 * Instagram URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isInstagramUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'instagram.com' || host.endsWith('.instagram.com')) return true;
    if (host === 'instagr.am' || host.endsWith('.instagr.am')) return true;
    return false;
}
