/**
 * Reddit URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isRedditUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'reddit.com' || host.endsWith('.reddit.com')) return true;
    if (host === 'redd.it' || host.endsWith('.redd.it')) return true;
    return false;
}
