// Admin UI is served by the ytdlppro backend itself, so default the API base to
// the current origin. `VITE_API_BASE_URL` can override at build time, and the
// admin console also lets operators set a per-browser override on the login page.
export const DOWNFORGE_API_BASE = (
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL ||
  (typeof window !== 'undefined' ? window.location.origin : '')
).replace(/\/+$/, '');
