/**
 * SoundCloud URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isSoundCloudUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'soundcloud.com' || host.endsWith('.soundcloud.com')) return true;
    return false;
}
