import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Film,
  HardDrive,
  History,
  Info,
  Loader2,
  Music,
  PlayCircle,
  RefreshCw,
  Search,
  Trash2,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  adminRequest,
  exportRowsToCsv,
  formatAdminBytes,
  formatAdminDurationMs,
  parseBackendDate,
  resolveAdminDownloadUrl,
} from '../../services/adminApi';

type StatusFilter = 'all' | 'started' | 'completed' | 'failed';
type ActorFilter = 'all' | 'user' | 'anonymous';
type TypeFilter = 'all' | 'video' | 'audio' | 'thumbnail' | 'transcript';

interface DownloadHistoryItem {
  id: string;
  job_id: string | null;
  platform: string;
  type: string;
  title: string;
  source_url: string | null;
  filename: string | null;
  file_available: boolean;
  download_url: string | null;
  format_label: string | null;
  size: number;
  size_str: string | null;
  status: string;
  progress: number;
  speed: string | null;
  error: string | null;
  user_id: string | null;
  is_anonymous: boolean;
  user_email: string | null;
  user_name: string | null;
  user_plan: string | null;
  created_at: string | number | null;
  started_at: string | number | null;
  completed_at: string | number | null;
  duration_ms: number | null;
}

interface DownloadsSummary {
  total: number;
  started: number;
  completed: number;
  failed: number;
  total_bytes: number;
  success_rate: number;
  top_platforms: Array<{
    platform: string;
    count: number;
    completed: number;
    failed: number;
    bytes?: number;
  }>;
}

interface FallbackJobRow {
  id: string;
  type?: string | null;
  platform?: string | null;
  status?: string | null;
  progress?: number | null;
  title?: string | null;
  url?: string | null;
  filename?: string | null;
  downloadUrl?: string | null;
  fileAvailable?: boolean;
  size?: number | null;
  sizeStr?: string | null;
  formatLabel?: string | null;
  speed?: string | null;
  error?: string | null;
  userId?: string | null;
  userEmail?: string | null;
  userPlan?: string | null;
  createdAt?: number | string | null;
  startedAt?: number | string | null;
  completedAt?: number | string | null;
  elapsedMs?: number | null;
}

function statusBadgeStyle(status: string): string {
  const s = status.toLowerCase();
  if (s === 'completed') return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
  if (s === 'failed' || s === 'expired') return 'bg-red-50 text-red-700 border border-red-200';
  if (s === 'started' || s === 'downloading' || s === 'processing' || s === 'queued') {
    return 'bg-[#5baab8]/15 text-[#2d7887] border border-[#5baab8]/30';
  }
  return 'bg-[#F1F3F6] text-[#52525B]';
}

export function AdminDownloadsPage() {
  const [items, setItems] = useState<DownloadHistoryItem[]>([]);
  const [summary, setSummary] = useState<DownloadsSummary | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [actorFilter, setActorFilter] = useState<ActorFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [fallbackMode, setFallbackMode] = useState(false);
  const [selected, setSelected] = useState<DownloadHistoryItem | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const limit = 25;

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);

    const qs = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (statusFilter !== 'all') qs.set('status', statusFilter);
    if (actorFilter !== 'all') qs.set('actor', actorFilter);
    if (typeFilter !== 'all') qs.set('type', typeFilter);
    if (platformFilter !== 'all') qs.set('platform', platformFilter);
    if (appliedSearch.trim()) qs.set('search', appliedSearch.trim());

    const res = await adminRequest<{
      items?: DownloadHistoryItem[];
      total?: number;
      totalPages?: number;
      summary?: DownloadsSummary;
    }>(`downloads?${qs}`);

    if (res.success && res.data) {
      setFallbackMode(false);
      setItems(res.data.items || []);
      setTotal(res.data.total || 0);
      setTotalPages(res.data.totalPages || 1);
      if (res.data.summary) setSummary(res.data.summary);
      setLoading(false);
      return;
    }

    // Graceful fallback when connected backend has not yet deployed /api/admin/downloads
    if (res.status === 404) {
      const jobRes = await adminRequest<{ jobs?: FallbackJobRow[] }>('jobs?limit=200');
      if (jobRes.success && jobRes.data?.jobs) {
        setFallbackMode(true);
        const allMapped: DownloadHistoryItem[] = jobRes.data.jobs.map((j) => {
          const rawSt = (j.status || 'started').toLowerCase();
          const normalizedStatus =
            rawSt === 'queued' || rawSt === 'downloading' || rawSt === 'processing'
              ? 'started'
              : rawSt;
          return {
            id: j.id,
            job_id: j.id,
            platform: j.platform || 'generic',
            type: j.type || 'video',
            title: j.title || j.url || 'Untitled media',
            source_url: j.url || null,
            filename: j.filename || null,
            file_available: Boolean(j.fileAvailable || j.downloadUrl),
            download_url: j.downloadUrl || null,
            format_label: j.formatLabel || null,
            size: j.size || 0,
            size_str: j.sizeStr || (j.size ? formatAdminBytes(j.size) : null),
            status: normalizedStatus,
            progress: j.progress ?? 0,
            speed: j.speed || null,
            error: j.error || null,
            user_id: j.userId || null,
            is_anonymous: !j.userId,
            user_email: j.userEmail || null,
            user_name: null,
            user_plan: j.userPlan || null,
            created_at: j.createdAt ?? null,
            started_at: j.startedAt ?? j.createdAt ?? null,
            completed_at: j.completedAt ?? null,
            duration_ms: j.elapsedMs ?? null,
          };
        });

        const platMap = new Map<string, { count: number; completed: number; failed: number }>();
        let stCount = 0;
        let compCount = 0;
        let failCount = 0;
        let bytes = 0;
        for (const it of allMapped) {
          bytes += it.size || 0;
          if (it.status === 'started') stCount += 1;
          else if (it.status === 'completed') compCount += 1;
          else if (it.status === 'failed') failCount += 1;
          const cur = platMap.get(it.platform) || { count: 0, completed: 0, failed: 0 };
          cur.count += 1;
          if (it.status === 'completed') cur.completed += 1;
          if (it.status === 'failed') cur.failed += 1;
          platMap.set(it.platform, cur);
        }
        const finished = compCount + failCount;
        setSummary({
          total: allMapped.length,
          started: stCount,
          completed: compCount,
          failed: failCount,
          total_bytes: bytes,
          success_rate: finished > 0 ? Math.round((compCount / finished) * 100) : 100,
          top_platforms: [...platMap.entries()]
            .map(([platform, v]) => ({ platform, ...v }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 10),
        });

        let filtered = allMapped;
        if (statusFilter !== 'all') filtered = filtered.filter((i) => i.status === statusFilter);
        if (actorFilter === 'user') filtered = filtered.filter((i) => !i.is_anonymous);
        if (actorFilter === 'anonymous') filtered = filtered.filter((i) => i.is_anonymous);
        if (typeFilter !== 'all') filtered = filtered.filter((i) => i.type === typeFilter);
        if (platformFilter !== 'all') {
          filtered = filtered.filter((i) => i.platform.toLowerCase() === platformFilter);
        }
        if (appliedSearch.trim()) {
          const needle = appliedSearch.trim().toLowerCase();
          filtered = filtered.filter((i) =>
            [i.title, i.source_url, i.platform, i.user_email, i.error, i.filename, i.id]
              .filter(Boolean)
              .some((v) => String(v).toLowerCase().includes(needle))
          );
        }
        setTotal(filtered.length);
        setTotalPages(Math.max(1, Math.ceil(filtered.length / limit)));
        setItems(filtered.slice((page - 1) * limit, page * limit));
        setLoading(false);
        return;
      }
    }

    setNotice({
      type: 'error',
      text: res.error?.message || `Failed to load download history (HTTP ${res.status}).`,
    });
    setItems([]);
    setLoading(false);
  }, [page, statusFilter, actorFilter, typeFilter, platformFilter, appliedSearch]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleDeleteRecord = async (item: DownloadHistoryItem) => {
    if (fallbackMode) return;
    if (!window.confirm(`Delete history record for "${item.title}"?`)) return;
    const res = await adminRequest(`downloads/${encodeURIComponent(item.id)}`, {
      method: 'DELETE',
    });
    if (res.success) {
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      setTotal((t) => Math.max(0, t - 1));
      if (selected?.id === item.id) setSelected(null);
      setNotice({ type: 'success', text: 'History record removed.' });
    } else {
      setNotice({ type: 'error', text: res.error?.message || 'Delete failed.' });
    }
  };

  const handleExportCsv = () => {
    exportRowsToCsv(
      `ytdlppro-downloads-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'ID',
        'Status',
        'Platform',
        'Type',
        'Title',
        'Source URL',
        'Format',
        'Size (Bytes)',
        'User',
        'Plan',
        'Duration (ms)',
        'Error',
        'Started At',
        'Completed At',
      ],
      items.map((it) => [
        it.job_id || it.id,
        it.status,
        it.platform,
        it.type,
        it.title,
        it.source_url,
        it.format_label,
        it.size,
        it.user_email || 'Guest / Anonymous',
        it.user_plan || 'guest',
        it.duration_ms,
        it.error,
        parseBackendDate(it.started_at)?.toISOString() || '',
        parseBackendDate(it.completed_at)?.toISOString() || '',
      ])
    );
  };

  return (
    <div className="max-w-6xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
          <History className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">
            Download History &amp; Video Log
          </h1>
          <p className="text-xs text-[#71717A] mt-0.5">
            Inspect every started, completed, and failed video download across registered users &amp; guests
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={items.length === 0}
            className="flex items-center gap-1.5 text-xs font-semibold text-[#0A0A0C] bg-white border border-[#E4E6EB] rounded-xl px-3.5 py-2 hover:bg-[#F1F3F6] transition-colors disabled:opacity-40"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#4a99a7]" />
            <span className="hidden sm:inline">Export CSV</span>
          </button>
          <button
            type="button"
            onClick={load}
            className="flex items-center gap-2 text-xs font-semibold text-[#0A0A0C] bg-white border border-[#E4E6EB] rounded-xl px-3.5 py-2 hover:bg-[#F1F3F6] transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {fallbackMode && (
        <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900">
          <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
          <span>
            Showing live in-memory session downloads. Deploy the latest{' '}
            <code className="font-mono font-semibold">./ytdlppro/</code> backend update to enable
            full MongoDB persistent video history across restarts.
          </span>
        </div>
      )}

      {/* KPI Summary Strip */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setPage(1);
            }}
            className={`text-left bg-white rounded-xl border p-4 transition-colors ${
              statusFilter === 'all' ? 'border-[#0d1f26] ring-1 ring-[#0d1f26]/15' : 'border-[#E4E6EB] hover:border-[#5baab8]'
            }`}
          >
            <div className="flex items-center justify-between text-[#71717A] mb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider">Total Videos</span>
              <Film className="w-4 h-4 text-[#4a99a7]" />
            </div>
            <p className="text-2xl font-bold font-mono text-[#0A0A0C] tabular-nums">
              {summary.total.toLocaleString()}
            </p>
            <p className="text-[11px] text-[#71717A] mt-0.5">All recorded requests</p>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('started');
              setPage(1);
            }}
            className={`text-left bg-white rounded-xl border p-4 transition-colors ${
              statusFilter === 'started' ? 'border-[#5baab8] ring-1 ring-[#5baab8]/30' : 'border-[#E4E6EB] hover:border-[#5baab8]'
            }`}
          >
            <div className="flex items-center justify-between text-[#71717A] mb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider">User Started</span>
              <PlayCircle className="w-4 h-4 text-[#5baab8]" />
            </div>
            <p className="text-2xl font-bold font-mono text-[#2d7887] tabular-nums">
              {summary.started.toLocaleString()}
            </p>
            <p className="text-[11px] text-[#71717A] mt-0.5">In-flight / started</p>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('completed');
              setPage(1);
            }}
            className={`text-left bg-white rounded-xl border p-4 transition-colors ${
              statusFilter === 'completed' ? 'border-emerald-500 ring-1 ring-emerald-500/25' : 'border-[#E4E6EB] hover:border-emerald-400'
            }`}
          >
            <div className="flex items-center justify-between text-[#71717A] mb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider">Completed</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="text-2xl font-bold font-mono text-emerald-700 tabular-nums">
              {summary.completed.toLocaleString()}
            </p>
            <p className="text-[11px] text-emerald-700/80 font-medium mt-0.5">
              {summary.success_rate}% success rate
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('failed');
              setPage(1);
            }}
            className={`text-left bg-white rounded-xl border p-4 transition-colors ${
              statusFilter === 'failed' ? 'border-red-500 ring-1 ring-red-500/25' : 'border-[#E4E6EB] hover:border-red-300'
            }`}
          >
            <div className="flex items-center justify-between text-[#71717A] mb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider">Failed</span>
              <XCircle className="w-4 h-4 text-red-600" />
            </div>
            <p className="text-2xl font-bold font-mono text-red-600 tabular-nums">
              {summary.failed.toLocaleString()}
            </p>
            <p className="text-[11px] text-[#71717A] mt-0.5">Click to inspect errors</p>
          </button>

          <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 col-span-2 sm:col-span-1">
            <div className="flex items-center justify-between text-[#71717A] mb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider">Data Served</span>
              <HardDrive className="w-4 h-4 text-violet-600" />
            </div>
            <p className="text-2xl font-bold font-mono text-[#0A0A0C] tabular-nums">
              {formatAdminBytes(summary.total_bytes)}
            </p>
            <p className="text-[11px] text-[#71717A] mt-0.5">Completed media volume</p>
          </div>
        </div>
      )}

      {/* Platform quick-filter pills */}
      {summary && summary.top_platforms.length > 0 && (
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#71717A] mr-1">
              Platforms:
            </span>
            <button
              type="button"
              onClick={() => {
                setPlatformFilter('all');
                setPage(1);
              }}
              className={`text-xs font-semibold px-2.5 py-1 rounded-full transition-colors ${
                platformFilter === 'all'
                  ? 'bg-[#0d1f26] text-white'
                  : 'bg-[#F8F9FB] text-[#52525B] border border-[#E4E6EB] hover:border-[#5baab8]'
              }`}
            >
              All
            </button>
            {summary.top_platforms.map((p) => (
              <button
                key={p.platform}
                type="button"
                onClick={() => {
                  setPlatformFilter(p.platform.toLowerCase());
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full capitalize transition-colors ${
                  platformFilter === p.platform.toLowerCase()
                    ? 'bg-[#5baab8] text-white'
                    : 'bg-[#F8F9FB] text-[#0A0A0C] border border-[#E4E6EB] hover:border-[#5baab8]'
                }`}
              >
                <span>{p.platform}</span>
                <span className="font-mono text-[10px] opacity-75">{p.count}</span>
                {p.failed > 0 && (
                  <span className="text-[10px] font-mono px-1 rounded bg-red-100 text-red-700">
                    {p.failed} err
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Multi-facet Search & Filter Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setAppliedSearch(search);
        }}
        className="flex flex-col lg:flex-row gap-2"
      >
        <div className="flex items-center gap-2 flex-1 rounded-xl bg-white border border-[#E4E6EB] px-3.5 py-2.5">
          <Search className="w-4 h-4 text-[#71717A] shrink-0" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search video title, URL, user email, filename, or error message…"
            className="flex-1 bg-transparent text-sm outline-none min-w-0 text-[#0A0A0C]"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setAppliedSearch('');
                setPage(1);
              }}
              className="text-[#71717A] hover:text-[#0A0A0C]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap sm:flex-nowrap gap-2">
          <select
            value={actorFilter}
            onChange={(e) => {
              setActorFilter(e.target.value as ActorFilter);
              setPage(1);
            }}
            className="rounded-xl bg-white border border-[#E4E6EB] px-3 py-2.5 text-xs font-medium text-[#0A0A0C]"
          >
            <option value="all">All Users</option>
            <option value="user">Registered Users</option>
            <option value="anonymous">Anonymous / Guest</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value as TypeFilter);
              setPage(1);
            }}
            className="rounded-xl bg-white border border-[#E4E6EB] px-3 py-2.5 text-xs font-medium text-[#0A0A0C]"
          >
            <option value="all">All Media Types</option>
            <option value="video">Video</option>
            <option value="audio">Audio</option>
            <option value="thumbnail">Thumbnail</option>
            <option value="transcript">Transcript</option>
          </select>
          <button
            type="submit"
            className="rounded-xl bg-[#0d1f26] text-white px-5 py-2.5 text-xs font-bold hover:opacity-90 shrink-0"
          >
            Filter
          </button>
        </div>
      </form>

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

      {/* Selected Video Detail Inspector */}
      {selected && (
        <div className="bg-white rounded-xl border-2 border-[#5baab8] p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                <span
                  className={`text-[11px] font-bold uppercase tracking-wide px-2.5 py-0.5 rounded-full ${statusBadgeStyle(
                    selected.status
                  )}`}
                >
                  {selected.status}
                </span>
                <span className="text-xs font-semibold capitalize px-2.5 py-0.5 rounded-full bg-[#F1F3F6] text-[#0A0A0C]">
                  {selected.platform}
                </span>
                <span className="text-xs font-mono uppercase px-2 py-0.5 rounded bg-[#0d1f26] text-white">
                  {selected.type}
                </span>
                {selected.format_label && (
                  <span className="text-xs font-mono text-[#52525B] bg-[#F8F9FB] border border-[#E4E6EB] px-2 py-0.5 rounded">
                    {selected.format_label}
                  </span>
                )}
              </div>
              <h2 className="text-base sm:text-lg font-bold text-[#0A0A0C] font-display break-words">
                {selected.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="p-1.5 rounded-lg hover:bg-[#F1F3F6] text-[#71717A] shrink-0"
              aria-label="Close video detail"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {selected.source_url && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] px-3.5 py-2.5">
              <span className="text-[11px] font-semibold uppercase text-[#71717A]">Source URL</span>
              <span className="font-mono text-xs text-[#0A0A0C] break-all flex-1 min-w-0">
                {selected.source_url}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy('url', selected.source_url!)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#52525B] hover:text-[#0A0A0C] px-2 py-1 rounded-lg bg-white border border-[#E4E6EB]"
                >
                  <Copy className="w-3 h-3" />
                  {copiedKey === 'url' ? 'Copied' : 'Copy'}
                </button>
                <a
                  href={selected.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#3d8fa0] hover:underline px-2 py-1 rounded-lg bg-white border border-[#E4E6EB]"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3">
              <p className="text-[10px] font-mono uppercase text-[#71717A]">User / Actor</p>
              <p className="text-xs font-semibold text-[#0A0A0C] truncate mt-1" title={selected.user_email || 'Guest'}>
                {selected.user_email || 'Guest / Anonymous'}
              </p>
              <p className="text-[11px] text-[#71717A] capitalize">
                {selected.is_anonymous ? 'Public web visitor' : `${selected.user_plan || 'free'} plan`}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3">
              <p className="text-[10px] font-mono uppercase text-[#71717A]">File Size</p>
              <p className="text-sm font-bold font-mono text-[#0A0A0C] mt-1">
                {selected.size > 0 ? formatAdminBytes(selected.size) : '—'}
              </p>
              <p className="text-[11px] text-[#71717A] truncate" title={selected.filename || undefined}>
                {selected.filename || 'No file saved'}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3">
              <p className="text-[10px] font-mono uppercase text-[#71717A]">Processing Time</p>
              <p className="text-sm font-bold font-mono text-[#0A0A0C] mt-1">
                {formatAdminDurationMs(selected.duration_ms)}
              </p>
              <p className="text-[11px] text-[#71717A]">
                Job {selected.job_id ? selected.job_id.slice(0, 8) : selected.id.slice(0, 8)}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3">
              <p className="text-[10px] font-mono uppercase text-[#71717A]">Timeline</p>
              <p className="text-[11px] text-[#0A0A0C] mt-1">
                Start: {parseBackendDate(selected.started_at ?? selected.created_at)?.toLocaleString() || '—'}
              </p>
              <p className="text-[11px] text-[#71717A]">
                End: {parseBackendDate(selected.completed_at)?.toLocaleString() || 'In progress / —'}
              </p>
            </div>
          </div>

          {selected.error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-800">
                  <AlertCircle className="w-4 h-4" /> Failure Reason
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('err', selected.error!)}
                  className="text-[11px] font-semibold text-red-700 hover:underline"
                >
                  {copiedKey === 'err' ? 'Copied' : 'Copy error'}
                </button>
              </div>
              <p className="font-mono text-xs text-red-800 break-words whitespace-pre-wrap">
                {selected.error}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {selected.file_available && selected.download_url && (
              <a
                href={resolveAdminDownloadUrl(selected.download_url) || '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 bg-[#5baab8] text-white text-xs font-semibold px-4 py-2 rounded-xl hover:bg-[#4a99a7]"
              >
                <Download className="w-3.5 h-3.5" /> Download Cached Output
              </a>
            )}
            {!fallbackMode && (
              <button
                type="button"
                onClick={() => handleDeleteRecord(selected)}
                className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 px-3.5 py-2 rounded-xl"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete History Entry
              </button>
            )}
          </div>
        </div>
      )}

      {/* History Table & Cards */}
      <div className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
        {loading ? (
          <div className="p-8 flex items-center justify-center gap-2 text-sm text-[#71717A]">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading download history…
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#71717A]">
            No video downloads match your current filters.
          </div>
        ) : (
          <>
            {/* Mobile list */}
            <ul className="divide-y divide-[#F1F3F6] md:hidden">
              {items.map((it) => {
                const dt = parseBackendDate(it.started_at ?? it.created_at);
                return (
                  <li key={it.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(it)}
                      className={`w-full text-left p-4 hover:bg-[#F8F9FB] transition-colors ${
                        selected?.id === it.id ? 'bg-[#5baab8]/10' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-xs font-bold capitalize text-[#0A0A0C]">
                          {it.platform}
                        </span>
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#F1F3F6] text-[#52525B]">
                          {it.type}
                        </span>
                        <span
                          className={`ml-auto text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${statusBadgeStyle(
                            it.status
                          )}`}
                        >
                          {it.status}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#0A0A0C] line-clamp-2">{it.title}</p>
                      <p className="text-xs text-[#71717A] mt-1 truncate">
                        {it.user_email || 'Guest / Anonymous'} ·{' '}
                        {it.size > 0 ? formatAdminBytes(it.size) : it.format_label || '—'} ·{' '}
                        {dt ? dt.toLocaleString() : '—'}
                      </p>
                      {it.error && (
                        <p className="text-xs text-red-600 mt-1 truncate">{it.error}</p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-[#E4E6EB] bg-[#F8F9FB]">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Video / Media Detail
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
                    <th className="text-right px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Size &amp; Time
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Timestamp
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => {
                    const dt = parseBackendDate(it.started_at ?? it.created_at);
                    return (
                      <tr
                        key={it.id}
                        onClick={() => setSelected(it)}
                        className={`border-b border-[#F1F3F6] last:border-0 cursor-pointer transition-colors ${
                          selected?.id === it.id ? 'bg-[#5baab8]/10' : 'hover:bg-[#F8F9FB]'
                        }`}
                      >
                        <td className="px-4 py-3 max-w-[300px]">
                          <div className="flex items-start gap-2.5">
                            <span className="w-7 h-7 rounded-lg bg-[#F1F3F6] text-[#52525B] flex items-center justify-center shrink-0 mt-0.5">
                              {it.type === 'audio' ? (
                                <Music className="w-3.5 h-3.5" />
                              ) : (
                                <Film className="w-3.5 h-3.5" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#0A0A0C] truncate" title={it.title}>
                                {it.title}
                              </p>
                              <p className="text-[11px] font-mono text-[#71717A] truncate">
                                {[it.format_label, it.source_url].filter(Boolean).join(' · ') || '—'}
                              </p>
                              {it.error && (
                                <p className="text-[11px] text-red-600 truncate mt-0.5" title={it.error}>
                                  {it.error}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="text-xs font-semibold capitalize text-[#0A0A0C] block">
                            {it.platform}
                          </span>
                          <span className="text-[10px] font-mono uppercase text-[#71717A]">
                            {it.type}
                          </span>
                        </td>
                        <td className="px-4 py-3 max-w-[180px]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <User className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                            <span
                              className={`text-xs truncate ${
                                it.is_anonymous ? 'text-[#71717A] italic' : 'font-medium text-[#0A0A0C]'
                              }`}
                              title={it.user_email || 'Guest / Anonymous'}
                            >
                              {it.user_email || 'Guest'}
                            </span>
                          </div>
                          {!it.is_anonymous && it.user_plan && (
                            <span className="text-[10px] uppercase font-bold text-[#3d8fa0] ml-5">
                              {it.user_plan}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize ${statusBadgeStyle(
                              it.status
                            )}`}
                          >
                            {it.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <span className="text-xs font-mono font-semibold text-[#0A0A0C] block">
                            {it.size > 0 ? formatAdminBytes(it.size) : '—'}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#71717A]">
                            <Clock className="w-2.5 h-2.5" />
                            {formatAdminDurationMs(it.duration_ms)}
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
          </>
        )}

        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-[#E4E6EB]">
          <span className="text-xs text-[#71717A]">
            Page {page} of {totalPages} ({total.toLocaleString()} records)
          </span>
          <div className="flex gap-1">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="w-8 h-8 rounded-lg border border-[#E4E6EB] flex items-center justify-center disabled:opacity-40"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="w-8 h-8 rounded-lg border border-[#E4E6EB] flex items-center justify-center disabled:opacity-40"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
