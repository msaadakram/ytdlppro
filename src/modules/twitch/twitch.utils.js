/**
 * Twitch URL detection utilities.
 */
import { parseHttpUrl } from '../../utils/platformHelpers.js';

export function isTwitchUrl(url) {
    const u = parseHttpUrl(url);
    if (!u) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) return true;
    return false;
}
