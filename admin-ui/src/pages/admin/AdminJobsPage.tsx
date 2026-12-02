import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Gauge,
  ListVideo,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  adminRequest,
  formatAdminBytes,
  formatAdminDurationMs,
  formatAdminEta,
  parseBackendDate,
  resolveAdminDownloadUrl,
} from '../../services/adminApi';

type JobFilterStatus =
  | 'all'
  | 'queued'
  | 'downloading'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'expired';

const FILTERS: JobFilterStatus[] = [
  'all',
  'queued',
  'downloading',
  'processing',
  'completed',
  'failed',
  'expired',
];

interface AdminJob {
  id: string;
  type?: string | null;
  kind?: string | null;
  platform?: string | null;
  title?: string | null;
  url?: string | null;
  status?: string | null;
  progress?: number | null;
  speed?: string | null;
  eta?: number | string | null;
  downloaded?: number | null;
  downloadedStr?: string | null;
  total?: number | null;
  totalStr?: string | null;
  size?: number | null;
  sizeStr?: string | null;
  filename?: string | null;
  downloadUrl?: string | null;
  fileAvailable?: boolean;
  formatId?: string | null;
  quality?: string | null;
  container?: string | null;
  format?: string | null;
  formatLabel?: string | null;
  isLive?: boolean;
  liveDuration?: number | null;
  userId?: string | null;
  userEmail?: string | null;
  userPlan?: string | null;
  error?: string | null;
  error_message?: string | null;
  created_at?: string | number | null;
  createdAt?: string | number | null;
  startedAt?: string | number | null;
  completedAt?: string | number | null;
  elapsedMs?: number | null;
  expiresAt?: string | number | null;
}

interface JobsSummary {
  total: number;
  active: number;
  queued: number;
  downloading: number;
  processing: number;
  completed: number;
  failed: number;
  expired: number;
}

interface QueueMeta {
  waiting: number;
  running: number;
  concurrency: number;
  isPaused?: boolean;
}

function statusBadge(status: string): string {
  switch (status) {
    case 'completed':
      return 'text-emerald-700 bg-emerald-50 border border-emerald-200';
    case 'failed':
    case 'expired':
      return 'text-red-700 bg-red-50 border border-red-200';
    case 'downloading':
    case 'processing':
      return 'text-[#3d8fa0] bg-[#5baab8]/15 border border-[#5baab8]/30';
    case 'queued':
      return 'text-amber-800 bg-amber-100 border border-amber-200';
    default:
      return 'text-[#71717A] bg-[#F1F3F6]';
  }
}

function normalizePct(p: unknown): number {
  if (typeof p !== 'number' || !Number.isFinite(p)) return 0;
  const pct = p <= 1 && p > 0 ? Math.round(p * 100) : Math.round(p);
  return Math.max(0, Math.min(100, pct));
}

export function AdminJobsPage() {
  const [jobs, setJobs] = useState<AdminJob[]>([]);
  const [summary, setSummary] = useState<JobsSummary | null>(null);
  const [queueMeta, setQueueMeta] = useState<QueueMeta | null>(null);
  const [filter, setFilter] = useState<JobFilterStatus>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  const [jobActionBusy, setJobActionBusy] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async (status: JobFilterStatus, silent = false) => {
    if (!silent) setLoading(true);
    const qs = new URLSearchParams({ limit: '150' });
    if (status !== 'all') qs.set('status', status);
    const res = await adminRequest<{
      jobs?: AdminJob[];
      summary?: JobsSummary;
      queue?: QueueMeta;
    }>(`jobs?${qs}`);
    if (res.success) {
      const list = res.data?.jobs || [];
      setJobs(list);
      setLastUpdated(new Date());
      if (res.data?.summary) {
        setSummary(res.data.summary);
      } else if (status === 'all') {
        const s: JobsSummary = {
          total: list.length,
          active: 0,
          queued: 0,
          downloading: 0,
          processing: 0,
          completed: 0,
          failed: 0,
          expired: 0,
        };
        for (const j of list) {
          const st = (j.status || '').toLowerCase() as keyof JobsSummary;
          if (st in s && st !== 'total' && st !== 'active') s[st] += 1;
        }
        s.active = s.queued + s.downloading + s.processing;
        setSummary(s);
      }
      if (res.data?.queue) setQueueMeta(res.data.queue);
    } else {
      setNotice({
        type: 'error',
        text: res.error?.message || `Failed to load jobs (HTTP ${res.status}).`,
      });
      setJobs([]);
    }
    if (!silent) setLoading(false);
  }, []);

  useEffect(() => {
    load(filter);
  }, [filter, load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => load(filter, true), 2500);
    return () => window.clearInterval(id);
  }, [autoRefresh, filter, load]);

  const filteredJobs = useMemo(() => {
    if (!search.trim()) return jobs;
    const q = search.trim().toLowerCase();
    return jobs.filter((j) =>
      [j.id, j.title, j.url, j.platform, j.filename, j.error, j.error_message, j.userEmail]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [jobs, search]);

  const activeJobs = useMemo(
    () =>
      jobs.filter((j) =>
        ['queued', 'downloading', 'processing'].includes((j.status || '').toLowerCase())
      ),
    [jobs]
  );

  const selectedJob = useMemo(
    () => (selectedId ? jobs.find((j) => j.id === selectedId) || null : null),
    [jobs, selectedId]
  );

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  async function toggleQueuePause() {
    const paused = Boolean(queueMeta?.isPaused);
    setQueueBusy(true);
    setNotice(null);
    const res = await adminRequest<QueueMeta>(
      paused ? 'system/queue/resume' : 'system/queue/pause',
      { method: 'POST' }
    );
    if (res.success && res.data) {
      setQueueMeta(res.data);
      setNotice({
        type: 'success',
        text: res.data.isPaused
          ? 'Download queue paused — active downloads finish, new queued jobs wait.'
          : 'Download queue resumed.',
      });
    } else {
      setNotice({
        type: 'error',
        text:
          res.status === 404
            ? 'Queue pause/resume requires the latest ./ytdlppro backend deploy.'
            : res.error?.message || 'Queue update failed.',
      });
    }
    setQueueBusy(false);
  }

  async function clearFinished() {
    if (
      !window.confirm(
        'Delete all finished jobs (completed / failed / expired)? Active jobs are never touched.'
      )
    ) {
      return;
    }
    setClearing(true);
    setNotice(null);
    const res = await adminRequest<{ deleted?: number; removed?: number; count?: number; message?: string }>(
      'jobs?which=finished',
      { method: 'DELETE' }
    );
    if (res.success) {
      const n = res.data?.deleted ?? res.data?.removed ?? res.data?.count;
      setNotice({
        type: 'success',
        text:
          n != null
            ? `Cleared ${n} finished job${n === 1 ? '' : 's'}.`
            : res.data?.message || 'Finished jobs cleared.',
      });
      load(filter);
    } else {
      setNotice({ type: 'error', text: res.error?.message || 'Clear failed.' });
    }
    setClearing(false);
  }

  async function retryJob(job: AdminJob) {
    setJobActionBusy(`retry-${job.id}`);
    setNotice(null);
    const res = await adminRequest<{ jobId?: string; job_id?: string }>(
      `jobs/${encodeURIComponent(job.id)}/retry`,
      { method: 'POST' }
    );
    if (res.success) {
      const newId = res.data?.jobId || res.data?.job_id;
      setNotice({
        type: 'success',
        text: `Job retried — new job ${newId ? newId.slice(0, 8) : ''} started.`,
      });
      load(filter);
      if (newId) setSelectedId(newId);
    } else {
      setNotice({
        type: 'error',
        text:
          res.status === 404
            ? 'One-click retry requires the latest ./ytdlppro backend deploy.'
            : res.error?.message || 'Retry failed.',
      });
    }
    setJobActionBusy(null);
  }

  async function deleteSingleJob(job: AdminJob) {
    if (!window.confirm(`Remove job ${job.id.slice(0, 8)} and any cached output file?`)) return;
    setJobActionBusy(`del-${job.id}`);
    setNotice(null);
    const res = await adminRequest(`jobs/${encodeURIComponent(job.id)}`, { method: 'DELETE' });
    if (res.success) {
      setJobs((prev) => prev.filter((x) => x.id !== job.id));
      if (selectedId === job.id) setSelectedId(null);
      setNotice({ type: 'success', text: `Job ${job.id.slice(0, 8)} removed.` });
    } else {
      setNotice({
        type: 'error',
        text:
          res.status === 404
            ? 'Single-job delete requires the latest ./ytdlppro backend deploy.'
            : res.error?.message || 'Delete failed.',
      });
    }
    setJobActionBusy(null);
  }

  return (
    <div className="max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
          <ListVideo className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">
            Live Jobs &amp; Queue Monitor
          </h1>
          <p className="text-xs text-[#71717A] mt-0.5">
            Real-time progress bars, transfer speeds, ETA, video details, retries &amp; queue control
            {lastUpdated ? ` · Updated ${lastUpdated.toLocaleTimeString()}` : ''}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`flex items-center gap-1.5 text-xs font-semibold rounded-xl px-3 py-2 border transition-colors ${
              autoRefresh
                ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                : 'bg-white text-[#52525B] border-[#E4E6EB] hover:bg-[#F1F3F6]'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${autoRefresh ? 'animate-pulse text-emerald-600' : ''}`} />
            <span>{autoRefresh ? 'LIVE 2.5s' : 'Paused'}</span>
          </button>
          <button
            type="button"
            onClick={toggleQueuePause}
            disabled={queueBusy}
            className={`flex items-center gap-1.5 text-xs font-semibold rounded-xl px-3 py-2 border transition-colors disabled:opacity-50 ${
              queueMeta?.isPaused
                ? 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                : 'bg-white text-[#0A0A0C] border-[#E4E6EB] hover:bg-[#F1F3F6]'
            }`}
          >
            {queueBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : queueMeta?.isPaused ? (
              <Play className="w-3.5 h-3.5" />
            ) : (
              <Pause className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {queueMeta?.isPaused ? 'Resume Queue' : 'Pause Queue'}
            </span>
          </button>
          <button
            type="button"
            onClick={clearFinished}
            disabled={clearing || loading}
            className="flex items-center gap-1.5 text-xs font-semibold text-red-600 border border-red-200 bg-white rounded-xl px-3 py-2 hover:bg-red-50 transition-colors disabled:opacity-50"
          >
            {clearing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{clearing ? 'Clearing…' : 'Clear finished'}</span>
            <span className="sm:hidden">Clear</span>
          </button>
          <button
            type="button"
            onClick={() => load(filter)}
            className="flex items-center gap-1.5 text-xs font-semibold text-[#0A0A0C] bg-white border border-[#E4E6EB] rounded-xl px-3 py-2 hover:bg-[#F1F3F6] transition-colors shrink-0"
            aria-label="Refresh jobs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {queueMeta?.isPaused && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <span className="font-semibold">
            Download queue is PAUSED — {queueMeta.waiting} waiting, {queueMeta.running} currently
            finishing.
          </span>
          <button
            type="button"
            onClick={toggleQueuePause}
            className="font-bold underline underline-offset-2 shrink-0"
          >
            Resume now
          </button>
        </div>
      )}

      {summary && (
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
          {[
            { label: 'Active Now', value: summary.active, accent: 'text-[#2d7887]', status: 'downloading' as JobFilterStatus },
            { label: 'Queued', value: summary.queued, accent: 'text-amber-700', status: 'queued' as JobFilterStatus },
            { label: 'Downloading', value: summary.downloading, accent: 'text-[#3d8fa0]', status: 'downloading' as JobFilterStatus },
            { label: 'Processing', value: summary.processing, accent: 'text-indigo-700', status: 'processing' as JobFilterStatus },
            { label: 'Completed', value: summary.completed, accent: 'text-emerald-700', status: 'completed' as JobFilterStatus },
            { label: 'Failed', value: summary.failed, accent: 'text-red-600', status: 'failed' as JobFilterStatus },
          ].map((tile) => (
            <button
              key={tile.label}
              type="button"
              onClick={() => setFilter(tile.status)}
              className="bg-white rounded-xl border border-[#E4E6EB] hover:border-[#5baab8] px-3.5 py-3 text-left transition-colors"
            >
              <p className={`text-xl font-bold font-mono tabular-nums ${tile.accent}`}>
                {tile.value}
              </p>
              <p className="text-[11px] text-[#71717A] mt-0.5">{tile.label}</p>
            </button>
          ))}
        </div>
      )}

      {activeJobs.length > 0 && (
        <div className="bg-[#0d1f26] text-white rounded-2xl p-4 sm:p-5 space-y-3 shadow-lg border border-white/10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
              <h2 className="text-sm font-bold font-display">
                Active Downloads in Progress ({activeJobs.length})
              </h2>
            </div>
            {queueMeta && (
              <span className="text-[11px] font-mono text-white/60">
                Workers: {queueMeta.running}/{queueMeta.concurrency} · Waiting: {queueMeta.waiting}
              </span>
            )}
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            {activeJobs.map((j) => {
              const pct = normalizePct(j.progress);
              return (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => setSelectedId(j.id)}
                  className="text-left rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 p-3.5 space-y-2.5 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-[#5baab8]/25 text-[#7fd0de] capitalize shrink-0">
                        {j.platform || 'generic'}
                      </span>
                      <span className="text-[10px] font-mono uppercase text-white/70 shrink-0">
                        {j.type || 'video'}
                      </span>
                      {j.formatLabel && (
                        <span className="text-[10px] font-mono text-white/50 truncate">
                          · {j.formatLabel}
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-mono font-bold text-[#7fd0de] tabular-nums shrink-0">
                      {pct}%
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm font-semibold text-white truncate">
                    {j.title || j.url || j.id}
                  </p>
                  <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#5baab8] to-emerald-400 transition-all duration-500"
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-white/65">
                    <span className="inline-flex items-center gap-1">
                      <Gauge className="w-3 h-3 text-[#5baab8]" />
                      {j.speed || (j.status === 'processing' ? 'Muxing / ffmpeg…' : j.status)}
                    </span>
                    <span>
                      {j.downloadedStr && j.totalStr
                        ? `${j.downloadedStr} / ${j.totalStr}`
                        : j.eta != null
                          ? `ETA ${formatAdminEta(j.eta)}`
                          : formatAdminDurationMs(j.elapsedMs)}
                    </span>
                    <span className="truncate max-w-[140px]">{j.userEmail || 'Guest'}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="inline-flex items-center gap-1 bg-white border border-[#E4E6EB] rounded-full p-1 max-w-full overflow-x-auto">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold capitalize transition-all whitespace-nowrap ${
                filter === f
                  ? 'bg-[#0d1f26] text-white shadow-sm'
                  : 'text-[#71717A] hover:text-[#0A0A0C]'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 flex-1 rounded-xl bg-white border border-[#E4E6EB] px-3 py-2">
          <Search className="w-4 h-4 text-[#71717A] shrink-0" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by title, URL, job ID, platform, user, or error…"
            className="flex-1 bg-transparent text-xs sm:text-sm outline-none min-w-0 text-[#0A0A0C]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="text-[#71717A] hover:text-[#0A0A0C]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {notice && (
        <p
          className={`text-xs rounded-xl px-3.5 py-2.5 border ${
            notice.type === 'success'
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-red-50 text-red-700 border-red-200'
          }`}
        >
          {notice.text}
        </p>
      )}

      {selectedJob && (
        <div className="bg-white rounded-xl border-2 border-[#5baab8] p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                <span
                  className={`text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full ${statusBadge(
                    (selectedJob.status || '').toLowerCase()
                  )}`}
                >
                  {selectedJob.status}
                </span>
                <span className="text-xs font-semibold capitalize px-2.5 py-0.5 rounded-full bg-[#F1F3F6] text-[#0A0A0C]">
                  {selectedJob.platform || 'generic'}
                </span>
                <span className="text-xs font-mono uppercase px-2 py-0.5 rounded bg-[#0d1f26] text-white">
                  {selectedJob.type || selectedJob.kind || 'video'}
                </span>
                {selectedJob.formatLabel && (
                  <span className="text-xs font-mono text-[#52525B] bg-[#F8F9FB] border border-[#E4E6EB] px-2 py-0.5 rounded">
                    {selectedJob.formatLabel}
                  </span>
                )}
                <span className="font-mono text-[11px] text-[#71717A]">ID: {selectedJob.id}</span>
              </div>
              <h2 className="text-base sm:text-lg font-bold text-[#0A0A0C] font-display break-words">
                {selectedJob.title || selectedJob.url || selectedJob.id}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="p-1.5 rounded-lg hover:bg-[#F1F3F6] text-[#71717A]"
              aria-label="Close inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-[#52525B]">
                Progress · {selectedJob.speed || '—'} · ETA {formatAdminEta(selectedJob.eta)}
              </span>
              <span className="font-bold text-[#0A0A0C]">
                {normalizePct(selectedJob.progress)}%
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-[#F1F3F6] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  selectedJob.status === 'failed'
                    ? 'bg-red-500'
                    : selectedJob.status === 'completed'
                      ? 'bg-emerald-500'
                      : 'bg-[#5baab8]'
                }`}
                style={{ width: `${Math.max(2, normalizePct(selectedJob.progress))}%` }}
              />
            </div>
          </div>

          {selectedJob.url && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] px-3.5 py-2.5">
              <span className="text-[11px] font-semibold uppercase text-[#71717A]">Source URL</span>
              <span className="font-mono text-xs text-[#0A0A0C] break-all flex-1 min-w-0">
                {selectedJob.url}
              </span>
              <button
                type="button"
                onClick={() => handleCopy('job-url', selectedJob.url!)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#52525B] px-2 py-1 rounded-lg bg-white border border-[#E4E6EB]"
              >
                <Copy className="w-3 h-3" />
                {copiedKey === 'job-url' ? 'Copied' : 'Copy'}
              </button>
              <a
                href={selectedJob.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#3d8fa0] px-2 py-1 rounded-lg bg-white border border-[#E4E6EB]"
              >
                Open <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3">
              <p className="text-[10px] font-mono uppercase text-[#71717A]">Started By</p>
              <p className="text-xs font-semibold text-[#0A0A0C] truncate mt-1">
                {selectedJob.userEmail || 'Guest / Anonymous'}
              </p>
              <p className="text-[11px] text-[#71717A] capitalize">
                {selectedJob.userPlan ? `${selectedJob.userPlan} plan` : 'No account'}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3">
              <p className="text-[10px] font-mono uppercase text-[#71717A]">Output Size</p>
              <p className="text-sm font-bold font-mono text-[#0A0A0C] mt-1">
                {selectedJob.size
                  ? formatAdminBytes(selectedJob.size)
                  : selectedJob.downloadedStr || '—'}
              </p>
              <p
                className="text-[11px] text-[#71717A] truncate"
                title={selectedJob.filename || undefined}
              >
                {selectedJob.filename || 'Pending output'}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3">
              <p className="text-[10px] font-mono uppercase text-[#71717A]">Elapsed</p>
              <p className="text-sm font-bold font-mono text-[#0A0A0C] mt-1">
                {formatAdminDurationMs(selectedJob.elapsedMs)}
              </p>
              <p className="text-[11px] text-[#71717A]">
                {selectedJob.isLive ? `Live (${selectedJob.liveDuration || '?'}s)` : 'Standard VOD'}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3">
              <p className="text-[10px] font-mono uppercase text-[#71717A]">Timestamps</p>
              <p className="text-[11px] text-[#0A0A0C] mt-1">
                Created:{' '}
                {parseBackendDate(selectedJob.createdAt ?? selectedJob.created_at)?.toLocaleTimeString() ||
                  '—'}
              </p>
              <p className="text-[11px] text-[#71717A]">
                Done: {parseBackendDate(selectedJob.completedAt)?.toLocaleTimeString() || '—'}
              </p>
            </div>
          </div>

          {(selectedJob.error || selectedJob.error_message) && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-800">
                  <AlertCircle className="w-4 h-4" /> Error Details
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy('job-err', selectedJob.error || selectedJob.error_message || '')
                  }
                  className="text-[11px] font-semibold text-red-700 hover:underline"
                >
                  {copiedKey === 'job-err' ? 'Copied' : 'Copy error'}
                </button>
              </div>
              <p className="font-mono text-xs text-red-800 break-words whitespace-pre-wrap">
                {selectedJob.error || selectedJob.error_message}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {selectedJob.status === 'completed' && selectedJob.downloadUrl && (
              <a
                href={resolveAdminDownloadUrl(selectedJob.downloadUrl) || '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 bg-[#5baab8] text-white text-xs font-semibold px-4 py-2 rounded-xl hover:bg-[#4a99a7]"
              >
                <Download className="w-3.5 h-3.5" /> Download File
              </a>
            )}
            {selectedJob.status === 'failed' && (
              <button
                type="button"
                onClick={() => retryJob(selectedJob)}
                disabled={jobActionBusy === `retry-${selectedJob.id}`}
                className="inline-flex items-center gap-1.5 bg-[#0d1f26] text-white text-xs font-semibold px-4 py-2 rounded-xl hover:opacity-90 disabled:opacity-50"
              >
                {jobActionBusy === `retry-${selectedJob.id}` ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                Retry Failed Job
              </button>
            )}
            {!['queued', 'downloading', 'processing'].includes(
              (selectedJob.status || '').toLowerCase()
            ) && (
              <button
                type="button"
                onClick={() => deleteSingleJob(selectedJob)}
                disabled={jobActionBusy === `del-${selectedJob.id}`}
                className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 px-3.5 py-2 rounded-xl disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove Job
              </button>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 flex items-center justify-center gap-2 text-sm text-[#71717A]">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading jobs…
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center text-sm text-[#71717A]">
          No jobs match this filter.
        </div>
      ) : (
        <>
          {/* Mobile cards */}
          <div className="space-y-3 md:hidden">
            {filteredJobs.map((j) => {
              const status = (j.status || '—').toLowerCase();
              const err = j.error || j.error_message || '';
              const dt = parseBackendDate(j.created_at ?? j.createdAt);
              const pct = normalizePct(j.progress);
              return (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => setSelectedId(j.id)}
                  className={`w-full text-left bg-white rounded-xl border p-4 transition-colors ${
                    selectedId === j.id ? 'border-[#5baab8] bg-[#5baab8]/5' : 'border-[#E4E6EB]'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="font-mono text-xs font-bold text-[#0A0A0C]">
                      {j.id.slice(0, 8)}
                    </span>
                    <span className="text-xs capitalize text-[#52525B]">{j.platform || '—'}</span>
                    <span
                      className={`ml-auto text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${statusBadge(
                        status
                      )}`}
                    >
                      {j.status || '—'}
                    </span>
                  </div>
                  {j.title && (
                    <p className="text-xs font-medium text-[#0A0A0C] truncate mb-1">{j.title}</p>
                  )}
                  <div className="h-1.5 rounded-full bg-[#F1F3F6] overflow-hidden mb-1.5">
                    <div
                      className={`h-full rounded-full ${
                        status === 'failed'
                          ? 'bg-red-500'
                          : status === 'completed'
                            ? 'bg-emerald-500'
                            : 'bg-[#5baab8]'
                      }`}
                      style={{ width: `${Math.max(3, pct)}%` }}
                    />
                  </div>
                  <p className="text-xs text-[#71717A]">
                    {[j.type || j.kind, j.formatLabel, `${pct}%`, j.speed || j.sizeStr]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {err && <p className="text-xs text-red-600 mt-1.5 truncate">{err}</p>}
                  <p className="text-[11px] text-[#71717A]/80 mt-1">
                    {j.userEmail || 'Guest'} · {dt ? dt.toLocaleString() : '—'}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-[#E4E6EB] bg-[#F8F9FB]">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Job / Video
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Platform
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      User
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Status
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Live Progress &amp; Speed
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Size / Time
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Created
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredJobs.map((j) => {
                    const status = (j.status || '—').toLowerCase();
                    const err = j.error || j.error_message || '';
                    const dt = parseBackendDate(j.created_at ?? j.createdAt);
                    const pct = normalizePct(j.progress);
                    return (
                      <tr
                        key={j.id}
                        onClick={() => setSelectedId(j.id)}
                        className={`border-b border-[#F1F3F6] last:border-0 cursor-pointer transition-colors ${
                          selectedId === j.id ? 'bg-[#5baab8]/10' : 'hover:bg-[#F8F9FB]'
                        }`}
                      >
                        <td className="px-4 py-3 max-w-[280px]">
                          <p
                            className="text-sm font-semibold text-[#0A0A0C] truncate"
                            title={j.title || j.id}
                          >
                            {j.title || j.url || j.id}
                          </p>
                          <p className="text-[11px] font-mono text-[#71717A] truncate">
                            {j.id.slice(0, 8)}
                            {j.formatLabel ? ` · ${j.formatLabel}` : ''}
                          </p>
                          {err && (
                            <p className="text-[11px] text-red-600 truncate mt-0.5" title={err}>
                              {err}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="text-xs font-semibold capitalize text-[#0A0A0C] block">
                            {j.platform || '—'}
                          </span>
                          <span className="text-[10px] font-mono uppercase text-[#71717A]">
                            {j.type || j.kind || '—'}
                          </span>
                        </td>
                        <td className="px-4 py-3 max-w-[160px]">
                          <span className="inline-flex items-center gap-1 text-xs text-[#52525B] truncate max-w-full">
                            <User className="w-3 h-3 text-[#71717A] shrink-0" />
                            <span className="truncate">{j.userEmail || 'Guest'}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`text-xs font-medium px-2.5 py-0.5 rounded-full capitalize ${statusBadge(
                              status
                            )}`}
                          >
                            {j.status || '—'}
                          </span>
                        </td>
                        <td className="px-4 py-3 min-w-[165px]">
                          <div className="flex items-center justify-between text-[11px] font-mono mb-1">
                            <span className="font-bold text-[#0A0A0C]">{pct}%</span>
                            <span className="text-[#71717A]">
                              {j.speed || (j.eta != null ? `ETA ${formatAdminEta(j.eta)}` : '')}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#F1F3F6] overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                status === 'failed'
                                  ? 'bg-red-500'
                                  : status === 'completed'
                                    ? 'bg-emerald-500'
                                    : 'bg-[#5baab8]'
                              }`}
                              style={{ width: `${Math.max(3, pct)}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="text-xs font-mono font-semibold text-[#0A0A0C] block">
                            {j.size ? formatAdminBytes(j.size) : j.downloadedStr || '—'}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#71717A]">
                            <Clock className="w-2.5 h-2.5" />
                            {formatAdminDurationMs(j.elapsedMs)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-[#71717A] whitespace-nowrap">
                          {dt ? dt.toLocaleString() : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
