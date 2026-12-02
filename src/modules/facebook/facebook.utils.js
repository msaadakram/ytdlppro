/**
 * Facebook URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isFacebookUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'facebook.com' || host.endsWith('.facebook.com')) return true;
    if (host === 'fb.watch' || host.endsWith('.fb.watch')) return true;
    if (host === 'fb.com' || host.endsWith('.fb.com')) return true;
    return false;
}
