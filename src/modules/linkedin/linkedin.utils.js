/**
 * LinkedIn URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isLinkedinUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) return true;
    if (host === 'lnkd.in' || host.endsWith('.lnkd.in')) return true;
    return false;
}
