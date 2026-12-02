import { DOWNFORGE_API_BASE } from './downforgeApi';

const ADMIN_TOKEN_KEY = 'admin_token';
const ADMIN_USER_KEY = 'admin_user';
const ADMIN_API_BASE_KEY = 'admin_api_base_override';

export interface AdminUserProfile {
  id: string | number;
  email: string;
  name: string;
}

export interface AdminPlatformMeta {
  id: string;
  name: string;
  brandColor: string;
  fgColor: string;
}

/**
 * All 14 cookie-capable platform extractors supported by ytdlppro's
 * `src/modules/admin/admin.validator.js` and `cookies.controller.js`.
 */
export const ADMIN_COOKIE_PLATFORMS: AdminPlatformMeta[] = [
  { id: 'niconico', name: 'Niconico', brandColor: '#FF69B3', fgColor: '#ffffff' },
  { id: 'tiktok', name: 'TikTok', brandColor: '#010101', fgColor: '#ffffff' },
  { id: 'instagram', name: 'Instagram', brandColor: '#E1306C', fgColor: '#ffffff' },
  { id: 'facebook', name: 'Facebook', brandColor: '#1877F2', fgColor: '#ffffff' },
  { id: 'kick', name: 'Kick', brandColor: '#53FC18', fgColor: '#000000' },
  { id: 'twitch', name: 'Twitch', brandColor: '#9146FF', fgColor: '#ffffff' },
  { id: 'soundcloud', name: 'SoundCloud', brandColor: '#FF5500', fgColor: '#ffffff' },
  { id: 'vimeo', name: 'Vimeo', brandColor: '#1AB7EA', fgColor: '#ffffff' },
  { id: 'reddit', name: 'Reddit', brandColor: '#FF4500', fgColor: '#ffffff' },
  { id: 'dailymotion', name: 'Dailymotion', brandColor: '#0066DC', fgColor: '#ffffff' },
  { id: 'snapchat', name: 'Snapchat', brandColor: '#FFB300', fgColor: '#1a1300' },
  { id: 'linkedin', name: 'LinkedIn', brandColor: '#0A66C2', fgColor: '#ffffff' },
  { id: 'pinterest', name: 'Pinterest', brandColor: '#E60023', fgColor: '#ffffff' },
  { id: 'youtube', name: 'YouTube (Backend)', brandColor: '#FF0000', fgColor: '#ffffff' },
];

export const ADMIN_PLATFORM_NAMES: Record<string, string> = Object.fromEntries(
  ADMIN_COOKIE_PLATFORMS.map((p) => [p.id, p.name])
);

export function getAdminApiBase(): string {
  try {
    const override = localStorage.getItem(ADMIN_API_BASE_KEY)?.trim();
    if (override && /^https?:\/\//i.test(override)) {
      return override.replace(/\/+$/, '');
    }
  } catch {
    /* ignore storage errors */
  }
  return DOWNFORGE_API_BASE;
}

export function setAdminApiBaseOverride(url: string): void {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (!clean || clean === DOWNFORGE_API_BASE) {
      localStorage.removeItem(ADMIN_API_BASE_KEY);
    } else {
      localStorage.setItem(ADMIN_API_BASE_KEY, clean);
    }
  } catch {
    /* ignore */
  }
}

export function getAdminToken(): string {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function getStoredAdminUser(): AdminUserProfile | null {
  try {
    const raw = localStorage.getItem(ADMIN_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.email) {
      return parsed as AdminUserProfile;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function setAdminSession(token: string, admin: AdminUserProfile): void {
  try {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
    localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(admin));
  } catch {
    /* ignore */
  }
}

export function clearAdminSession(): void {
  try {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_USER_KEY);
  } catch {
    /* ignore */
  }
}

export interface AdminApiResult<T = unknown> {
  ok: boolean;
  status: number;
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

/**
 * Calls `${getAdminApiBase()}/api/admin/${path}` directly with Bearer auth.
 * Never throws on non-JSON or network outages; returns structured result.
 */
export async function adminRequest<T = unknown>(
  path: string,
  options?: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    token?: string;
    timeoutMs?: number;
  }
): Promise<AdminApiResult<T>> {
  const cleanPath = path.replace(/^\/+/, '');
  const url = `${getAdminApiBase()}/api/admin/${cleanPath}`;
  const token = options?.token ?? getAdminToken();
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const res = await fetch(url, {
      method: options?.method || 'GET',
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(options?.timeoutMs ?? 50_000),
    });

    const json = (await res.json().catch(() => null)) as {
      success?: boolean;
      data?: T;
      error?: { code?: string; message?: string } | string;
    } | null;

    const errObj =
      typeof json?.error === 'string'
        ? { message: json.error }
        : json?.error;

    return {
      ok: res.ok,
      status: res.status,
      success: Boolean(res.ok && json?.success),
      data: json?.data,
      error: errObj || (!res.ok ? { message: `Request failed (HTTP ${res.status})` } : undefined),
    };
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      ok: false,
      status: isAbort ? 504 : 0,
      success: false,
      error: {
        code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: isAbort
          ? 'Backend request timed out.'
          : `Could not reach backend (${getAdminApiBase()}). Verify the server is online and CORS allows this origin.`,
      },
    };
  }
}

/**
 * Parses backend timestamps that may or may not include a timezone suffix.
 */
export function parseBackendDate(v: string | number | null | undefined): Date | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = v.trim();
  if (!s) return null;
  const hasTz = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(s);
  const d = new Date(hasTz ? s : `${s}Z`);
  if (!Number.isNaN(d.getTime())) return d;
  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

export function formatAdminBytes(v: unknown): string {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return '—';
  if (v < 1024) return `${Math.round(v)} B`;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = v;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u += 1;
  }
  return `${n.toFixed(n >= 100 ? 0 : 1)} ${units[u]}`;
}

export function formatAdminUptime(v: unknown): string {
  if (typeof v === 'string' && v.trim()) return v;
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const s = Math.floor(v);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

export function formatAdminDurationMs(ms: unknown): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const remSec = Math.round(totalSec % 60);
  if (mins < 60) return `${mins}m ${remSec}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

export function formatAdminEta(eta: unknown): string {
  if (eta == null || eta === '') return '—';
  if (typeof eta === 'string') return eta;
  if (typeof eta !== 'number' || !Number.isFinite(eta) || eta < 0) return '—';
  const s = Math.round(eta);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function resolveAdminDownloadUrl(downloadPath?: string | null): string | null {
  if (!downloadPath) return null;
  if (/^https?:\/\//i.test(downloadPath)) return downloadPath;
  const base = getAdminApiBase().replace(/\/+$/, '');
  const clean = downloadPath.startsWith('/') ? downloadPath : `/${downloadPath}`;
  return `${base}${clean}`;
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  const escapeCell = (val: string | number | null | undefined) => {
    const str = val == null ? '' : String(val);
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
