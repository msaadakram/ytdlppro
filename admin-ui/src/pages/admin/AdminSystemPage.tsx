import React, { useCallback, useEffect, useState } from 'react';
import { HardDrive, Loader2, Pause, Play, RefreshCw, Server, Trash2 } from 'lucide-react';
import {
  adminRequest,
  formatAdminBytes,
  formatAdminUptime,
} from '../../services/adminApi';

interface SystemSnapshot {
  // Exact ytdlppro/src/modules/admin/system.controller.js fields:
  ytdlp?: { version?: string | null; bin?: string | null };
  ffmpeg?: { ok?: boolean | null; bin?: string | null };
  process?: {
    node?: string | null;
    uptime_s?: number | null;
    rssMb?: number | null;
    heapMb?: number | null;
  };
  // Legacy fallback shapes:
  binaries?: {
    ytdlp_version?: string | null;
    ytdlp_available?: boolean | null;
    ffmpeg?: boolean | string | null;
    ffmpeg_version?: string | null;
    ffmpeg_available?: boolean | null;
  };
  runtime?: {
    node?: string | null;
    uptime?: number | string | null;
    uptime_s?: number | null;
    uptimeSec?: number | null;
    rss?: number | null;
    heapUsed?: number | null;
    heapTotal?: number | null;
    memory?: { rss?: number | null; heapUsed?: number | null; heapTotal?: number | null } | null;
  };
  queue?: {
    waiting?: number | null;
    pending?: number | null;
    running?: number | null;
    active?: number | null;
    concurrency?: number | null;
    isPaused?: boolean | null;
  };
  storage?: {
    downloads?: { files: number; bytes: number };
    temp?: { files: number; bytes: number };
    totalFiles?: number;
    totalBytes?: number;
  };
  jobs?: Record<string, number> | null;
  jobs_by_status?: Record<string, number> | null;
  jobsByStatus?: Record<string, number> | null;
  config?: {
    env?: string | null;
    node_env?: string | null;
    port?: number | null;
    maxConcurrentDownloads?: number | null;
    maxDownloadTime?: number | null;
    autoDeleteMinutes?: number | null;
    maxFileSize?: number | null;
    proxyConfigured?: boolean | null;
    cookiesFromBrowserSet?: boolean | null;
    groqConfigured?: boolean | null;
    stripeConfigured?: boolean | null;
    mailConfigured?: boolean | null;
    btcAddress?: string | null;
    btcInvoiceMinutes?: number | null;
    btcRequiredConfirmations?: number | null;
    ytdlpSleepRequests?: number | null;
    // Legacy snake_case fallbacks
    proxy?: boolean | string | null;
    proxy_enabled?: boolean | null;
    groq?: boolean | string | null;
    groq_configured?: boolean | null;
    stripe?: boolean | string | null;
    stripe_configured?: boolean | null;
    mail?: boolean | string | null;
    mail_configured?: boolean | null;
    btc_address?: string | null;
    btc_expiry_minutes?: number | null;
    btc_confirmations?: number | null;
    sleep?: number | string | null;
    sleep_ms?: number | null;
  };
  cookies?: { count?: number | null; platforms?: string[] | null } | null;
  mail?: { configured?: boolean | null; fromDomain?: string | null; testSender?: boolean | null } | null;
}

function Flag({
  on,
  onText = 'On',
  offText = 'Off',
}: {
  on: boolean | null;
  onText?: string;
  offText?: string;
}) {
  if (on === null) return <span className="text-sm text-[#71717A]">—</span>;
  return on ? (
    <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
      {onText}
    </span>
  ) : (
    <span className="text-xs font-medium text-[#71717A] bg-[#F1F3F6] px-2.5 py-0.5 rounded-full">
      {offText}
    </span>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <span className="text-xs text-[#71717A] shrink-0">{label}</span>
      <span className="text-sm text-[#0A0A0C] text-right break-all min-w-0">{children}</span>
    </div>
  );
}

export function AdminSystemPage() {
  const [data, setData] = useState<SystemSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  const [cleanupMsg, setCleanupMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await adminRequest<SystemSnapshot>('system');
    if (res.success && res.data) {
      setData(res.data);
    } else {
      setError(res.error?.message || `Failed to load system status (HTTP ${res.status}).`);
      setData(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function runCleanup() {
    if (
      !window.confirm(
        'Run server janitor cleanup now? Expired temp files and finished job records will be removed.'
      )
    ) {
      return;
    }
    setCleaning(true);
    setCleanupMsg(null);
    const res = await adminRequest<{
      message?: string;
      removed_files?: number;
      removed_jobs?: number;
      freed_bytes?: number;
    }>('system/cleanup', { method: 'POST' });

    if (res.success) {
      const d = res.data ?? {};
      const parts: string[] = [];
      if (d.removed_files != null) parts.push(`${d.removed_files} files`);
      if (d.removed_jobs != null) parts.push(`${d.removed_jobs} jobs`);
      if (d.freed_bytes != null) parts.push(`${formatAdminBytes(d.freed_bytes)} freed`);
      setCleanupMsg({
        type: 'success',
        text:
          parts.length > 0
            ? `Cleanup finished — ${parts.join(' · ')}.`
            : d.message || 'Cleanup finished.',
      });
      load();
    } else {
      setCleanupMsg({ type: 'error', text: res.error?.message || 'Cleanup failed.' });
    }
    setCleaning(false);
  }

  async function toggleQueuePause() {
    const paused = Boolean(data?.queue?.isPaused);
    setQueueBusy(true);
    setCleanupMsg(null);
    const res = await adminRequest<{ isPaused?: boolean }>(
      paused ? 'system/queue/resume' : 'system/queue/pause',
      { method: 'POST' }
    );
    if (res.success) {
      setCleanupMsg({
        type: 'success',
        text: res.data?.isPaused ? 'Download queue paused.' : 'Download queue resumed.',
      });
      load();
    } else {
      setCleanupMsg({
        type: 'error',
        text:
          res.status === 404
            ? 'Queue pause/resume requires the latest ./ytdlppro backend deploy.'
            : res.error?.message || 'Queue update failed.',
      });
    }
    setQueueBusy(false);
  }

  const ytdlpVersion = data?.ytdlp?.version ?? data?.binaries?.ytdlp_version ?? null;
  const ytdlpBin = data?.ytdlp?.bin ?? null;
  const ytdlpAvailable =
    data?.binaries?.ytdlp_available ?? (ytdlpVersion ? true : data?.ytdlp ? false : null);
  const ffmpegOk =
    data?.ffmpeg?.ok ??
    data?.binaries?.ffmpeg_available ??
    (typeof data?.binaries?.ffmpeg === 'boolean'
      ? data.binaries.ffmpeg
      : data?.binaries?.ffmpeg
        ? true
        : null);
  const ffmpegBin = data?.ffmpeg?.bin ?? null;
  const ffmpegVersion =
    data?.binaries?.ffmpeg_version ??
    (typeof data?.binaries?.ffmpeg === 'string' ? data.binaries.ffmpeg : null);

  const nodeVersion = data?.process?.node ?? data?.runtime?.node ?? null;
  const uptimeRaw =
    data?.process?.uptime_s ??
    data?.runtime?.uptime ??
    data?.runtime?.uptime_s ??
    data?.runtime?.uptimeSec ??
    null;
  const rssDisplay =
    data?.process?.rssMb != null
      ? `${data.process.rssMb} MB`
      : formatAdminBytes(data?.runtime?.rss ?? data?.runtime?.memory?.rss ?? null);
  const heapDisplay =
    data?.process?.heapMb != null
      ? `${data.process.heapMb} MB`
      : data?.runtime?.heapUsed != null || data?.runtime?.memory?.heapUsed != null
        ? formatAdminBytes(data?.runtime?.heapUsed ?? data?.runtime?.memory?.heapUsed)
        : '—';

  const queue = data?.queue ?? {};
  const waiting = queue.waiting ?? queue.pending ?? null;
  const running = queue.running ?? queue.active ?? null;
  const jobsByStatus = data?.jobs_by_status ?? data?.jobsByStatus ?? data?.jobs ?? {};

  const cfg = data?.config ?? {};
  const mail = data?.mail ?? {};
  const cookies = data?.cookies ?? {};
  const cookiePlatforms = Array.isArray(cookies.platforms) ? cookies.platforms : [];

  const toBool = (v: unknown): boolean | null =>
    typeof v === 'boolean'
      ? v
      : typeof v === 'string'
        ? v.length > 0 && v !== 'false' && v !== '0'
        : v != null
          ? true
          : null;

  const env = cfg.env ?? cfg.node_env ?? null;
  const proxyOn = cfg.proxyConfigured ?? cfg.proxy_enabled ?? toBool(cfg.proxy);
  const groqOn = cfg.groqConfigured ?? cfg.groq_configured ?? toBool(cfg.groq);
  const stripeOn = cfg.stripeConfigured ?? cfg.stripe_configured ?? toBool(cfg.stripe);
  const mailCfgOn =
    cfg.mailConfigured ?? cfg.mail_configured ?? toBool(cfg.mail) ?? (mail.configured ?? null);
  const btcAddress = cfg.btcAddress ?? cfg.btc_address ?? null;
  const btcExpiry = cfg.btcInvoiceMinutes ?? cfg.btc_expiry_minutes ?? null;
  const btcConf = cfg.btcRequiredConfirmations ?? cfg.btc_confirmations ?? null;
  const sleepVal = cfg.ytdlpSleepRequests ?? cfg.sleep ?? cfg.sleep_ms ?? null;

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
          <Server className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">
            System &amp; Server Control
          </h1>
          <p className="text-xs text-[#71717A] mt-0.5">
            Live binaries, runtime telemetry, download queue, configuration flags &amp; disk janitor
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={runCleanup}
            disabled={cleaning || loading}
            className="flex items-center gap-2 text-sm font-medium text-white bg-[#0d1f26] rounded-xl px-3.5 py-2 hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            {cleaning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            <span className="hidden sm:inline">{cleaning ? 'Cleaning…' : 'Run cleanup now'}</span>
            <span className="sm:hidden">{cleaning ? '…' : 'Cleanup'}</span>
          </button>
          <button
            type="button"
            onClick={load}
            className="flex items-center gap-2 text-sm font-medium text-[#0A0A0C] bg-white border border-[#E4E6EB] rounded-xl px-3.5 py-2 hover:bg-[#F1F3F6] transition-colors"
            aria-label="Refresh system status"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {cleanupMsg && (
        <p
          className={`text-xs rounded-xl px-3.5 py-2.5 border ${
            cleanupMsg.type === 'success'
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-red-50 text-red-700 border-red-200'
          }`}
        >
          {cleanupMsg.text}
        </p>
      )}

      {loading ? (
        <div className="grid sm:grid-cols-2 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-36 rounded-xl bg-[#E4E6EB]/70 animate-pulse" />
          ))}
        </div>
      ) : error || !data ? (
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center text-sm text-[#71717A]">
          {error || 'Failed to load system status. Check that the backend is reachable.'}
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 gap-4 items-start">
          {/* Binaries */}
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-2">Binaries</h2>
            <div className="divide-y divide-[#F1F3F6]">
              <Row label="yt-dlp">
                {ytdlpVersion ? (
                  <span className="font-mono text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    {ytdlpVersion}
                  </span>
                ) : ytdlpAvailable === false ? (
                  <span className="text-xs font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                    Missing — downloads will fail
                  </span>
                ) : (
                  '—'
                )}
              </Row>
              {ytdlpBin && (
                <Row label="yt-dlp path">
                  <span className="font-mono text-[11px] text-[#52525B]">{ytdlpBin}</span>
                </Row>
              )}
              <Row label="ffmpeg">
                <span className="inline-flex items-center gap-2">
                  {ffmpegVersion && <span className="font-mono text-xs">{ffmpegVersion}</span>}
                  <Flag on={ffmpegOk} onText="OK" offText="Missing" />
                </span>
              </Row>
              {ffmpegBin && (
                <Row label="ffmpeg path">
                  <span className="font-mono text-[11px] text-[#52525B]">{ffmpegBin}</span>
                </Row>
              )}
            </div>
          </div>

          {/* Runtime */}
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-2">Runtime</h2>
            <div className="divide-y divide-[#F1F3F6]">
              <Row label="Node">
                {nodeVersion ? <span className="font-mono text-xs">{nodeVersion}</span> : '—'}
              </Row>
              <Row label="Uptime">{formatAdminUptime(uptimeRaw)}</Row>
              <Row label="RSS Memory">{rssDisplay}</Row>
              <Row label="Heap Used">{heapDisplay}</Row>
            </div>
          </div>

          {/* Queue */}
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[#0A0A0C] font-display">Download Queue</h2>
                {queue.isPaused && (
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                    Paused
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={toggleQueuePause}
                disabled={queueBusy}
                className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border transition-colors disabled:opacity-50 ${
                  queue.isPaused
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-[#F8F9FB] text-[#0A0A0C] border-[#E4E6EB] hover:bg-[#F1F3F6]'
                }`}
              >
                {queueBusy ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : queue.isPaused ? (
                  <Play className="w-3 h-3" />
                ) : (
                  <Pause className="w-3 h-3" />
                )}
                {queue.isPaused ? 'Resume' : 'Pause'}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                ['Waiting', waiting],
                ['Running', running],
                ['Concurrency', queue.concurrency ?? cfg.maxConcurrentDownloads ?? null],
              ].map(([label, v]) => (
                <div
                  key={label as string}
                  className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] px-3 py-3 text-center"
                >
                  <p className="text-xl font-bold font-mono text-[#0A0A0C] tabular-nums">
                    {typeof v === 'number' ? v : '—'}
                  </p>
                  <p className="text-[11px] text-[#71717A] mt-0.5">{label as string}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Jobs by status */}
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-3">Jobs by Status</h2>
            {Object.keys(jobsByStatus).length === 0 ? (
              <p className="text-sm text-[#71717A]">No job counts reported.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {Object.entries(jobsByStatus).map(([status, count]) => (
                  <span
                    key={status}
                    className="inline-flex items-center gap-1.5 text-xs bg-[#F8F9FB] border border-[#E4E6EB] rounded-full px-3 py-1"
                  >
                    <span className="font-semibold text-[#0A0A0C] capitalize">{status}</span>
                    <span className="font-mono font-bold text-[#3d8fa0]">{count}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Live Disk & Temp Storage */}
          {data.storage && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:col-span-2">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-[#4a99a7]" />
                  <h2 className="text-sm font-bold text-[#0A0A0C] font-display">
                    Server Disk Storage
                  </h2>
                </div>
                <span className="text-xs font-mono font-semibold text-[#0A0A0C]">
                  {formatAdminBytes(data.storage.totalBytes ?? 0)} ({data.storage.totalFiles ?? 0}{' '}
                  files)
                </span>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3.5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-[#0A0A0C]">Completed Downloads Cache</p>
                    <p className="text-[11px] font-mono text-[#71717A]">
                      downloads/ · {data.storage.downloads?.files ?? 0} files
                    </p>
                  </div>
                  <span className="text-sm font-bold font-mono text-[#0A0A0C]">
                    {formatAdminBytes(data.storage.downloads?.bytes ?? 0)}
                  </span>
                </div>
                <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3.5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-[#0A0A0C]">In-Flight Temp Buffer</p>
                    <p className="text-[11px] font-mono text-[#71717A]">
                      temp/ · {data.storage.temp?.files ?? 0} files
                    </p>
                  </div>
                  <span className="text-sm font-bold font-mono text-[#0A0A0C]">
                    {formatAdminBytes(data.storage.temp?.bytes ?? 0)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Config flags */}
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-2">
              Server Configuration
            </h2>
            <div className="divide-y divide-[#F1F3F6]">
              <Row label="Environment">
                {env ? <span className="font-mono text-xs">{env}</span> : '—'}
              </Row>
              {cfg.maxFileSize != null && (
                <Row label="Max file size">{formatAdminBytes(cfg.maxFileSize)}</Row>
              )}
              {cfg.maxDownloadTime != null && (
                <Row label="Max job time">{Math.round(cfg.maxDownloadTime / 60)} min</Row>
              )}
              {cfg.autoDeleteMinutes != null && (
                <Row label="Auto-delete TTL">{cfg.autoDeleteMinutes} min</Row>
              )}
              <Row label="Egress Proxy">
                <Flag on={proxyOn} />
              </Row>
              <Row label="Groq Whisper">
                <Flag on={groqOn} onText="Configured" offText="Not set" />
              </Row>
              <Row label="Stripe">
                <Flag on={stripeOn} onText="Configured" offText="Not set" />
              </Row>
              <Row label="Mail (Resend)">
                <Flag on={mailCfgOn} onText="Configured" offText="Not set" />
              </Row>
              <Row label="BTC address">
                {btcAddress ? <span className="font-mono text-xs">{btcAddress}</span> : '—'}
              </Row>
              <Row label="BTC expiry">{btcExpiry != null ? `${btcExpiry} min` : '—'}</Row>
              <Row label="BTC confirmations">{btcConf != null ? String(btcConf) : '—'}</Row>
              <Row label="Sleep requests">
                {sleepVal != null && sleepVal !== '' ? (
                  <span className="font-mono text-xs">{String(sleepVal)}s</span>
                ) : (
                  '—'
                )}
              </Row>
            </div>
          </div>

          {/* Cookies */}
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
            <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-2">Loaded Cookies</h2>
            <p className="text-sm text-[#0A0A0C] mb-3">
              <span className="text-xl font-bold font-mono">
                {cookies.count ?? cookiePlatforms.length}
              </span>{' '}
              <span className="text-xs text-[#71717A]">platforms configured in memory</span>
            </p>
            {cookiePlatforms.length === 0 ? (
              <p className="text-xs text-[#71717A]">No platform cookies loaded yet.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {cookiePlatforms.map((p) => (
                  <span
                    key={p}
                    className="text-[11px] font-semibold bg-[#F8F9FB] border border-[#E4E6EB] rounded-full px-2.5 py-1 capitalize text-[#0A0A0C]"
                  >
                    {p}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Mail status */}
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:col-span-2">
            <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-2">Mail Status</h2>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <span className="inline-flex items-center gap-2 text-sm">
                <span className="text-xs text-[#71717A]">Configured</span>
                <Flag on={mail.configured ?? null} onText="Yes" offText="No" />
              </span>
              <span className="text-sm">
                <span className="text-xs text-[#71717A] mr-2">From domain</span>
                <span className="font-mono text-xs">{mail.fromDomain || '—'}</span>
              </span>
              {mail.testSender ? (
                <span className="text-xs font-bold text-amber-800 bg-amber-100 px-2.5 py-0.5 rounded-full">
                  Using Resend test sender — verify a domain
                </span>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
