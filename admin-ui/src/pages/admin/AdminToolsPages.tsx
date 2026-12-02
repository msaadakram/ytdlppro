import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  Loader2,
  Mail,
  RefreshCw,
  ScrollText,
  Search,
  Send,
  Server,
  ShieldCheck,
} from 'lucide-react';
import {
  adminRequest,
  getAdminApiBase,
  getStoredAdminUser,
  parseBackendDate,
  setAdminApiBaseOverride,
} from '../../services/adminApi';
import { DOWNFORGE_API_BASE } from '../../services/downforgeApi';

/* ─── 1. Extractor Dry-Run Test-as-User (/admin/yt-test) ─── */

interface PickedUser {
  id: string;
  email: string;
  plan?: string;
}

interface DryRunResult {
  user: {
    id: string;
    email: string;
    plan: string;
    disabled: boolean;
    email_verified: boolean | null;
  };
  quota: {
    plan: string;
    name: string;
    per_minute: number;
    monthly_quota: number;
    used_this_month: number;
    remaining: number;
    resets_at: string;
  } | null;
  youtube: {
    ok: boolean;
    title?: string | null;
    id?: string | null;
    duration?: number | null;
    uploader?: string | null;
    formats_count?: number;
    extractor?: string | null;
    error?: string;
    code?: string | null;
    elapsed_ms: number;
    cookie_source: string;
    proxy: boolean;
  };
  note: string;
}

export function AdminYtTestPage() {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<PickedUser[]>([]);
  const [user, setUser] = useState<PickedUser | null>(null);
  const [url, setUrl] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<DryRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const searchUsers = async () => {
    if (!query.trim()) return;
    setSearching(true);
    setCandidates([]);
    setError(null);
    const res = await adminRequest<{ users?: PickedUser[] }>(
      `users?search=${encodeURIComponent(query.trim())}&limit=10`
    );
    if (res.success && res.data) {
      setCandidates(res.data.users || []);
    } else {
      setError(res.error?.message || 'User search failed.');
    }
    setSearching(false);
  };

  const runTest = async () => {
    if (!user || !url.trim() || running) return;
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const start = await adminRequest<{ test_id?: string }>('test/youtube', {
        method: 'POST',
        body: { user_id: user.id, url: url.trim() },
      });
      if (!start.success || !start.data?.test_id) {
        setError(start.error?.message || `Could not start test (HTTP ${start.status})`);
        return;
      }
      const testId = start.data.test_id;
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const poll = await adminRequest<{
          status: string;
          result?: DryRunResult | null;
          error?: string | null;
        }>(`test/${encodeURIComponent(testId)}`);
        if (!poll.success || !poll.data) {
          setError(poll.error?.message || 'Test lookup failed');
          return;
        }
        const task = poll.data;
        if (task.status === 'done') {
          if (task.result) setResult(task.result);
          else setError(task.error || 'Test finished with no result');
          return;
        }
        if (task.status === 'error') {
          setError(task.error || 'Test failed');
          return;
        }
      }
      setError('Test timed out waiting — check the audit log shortly.');
    } finally {
      setRunning(false);
    }
  };

  const yt = result?.youtube;
  const inputClass =
    'flex-1 bg-[#F8F9FB] border border-[#E4E6EB] rounded-xl px-3.5 py-2.5 text-sm text-[#0A0A0C] placeholder:text-[#71717A]/70 focus:outline-none focus:ring-2 focus:ring-[#5baab8]/50 focus:border-[#5baab8] transition-all';

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex items-center gap-3 mb-2">
        <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
          <FlaskConical className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">
            Extractor Test-as-User
          </h1>
          <p className="text-xs text-[#71717A] mt-0.5">
            Replay the backend extraction path in a specific user&apos;s context — same cookies,
            egress proxy &amp; quota check, without consuming user quota.
          </p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 sm:p-6">
        <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-3">
          1. Pick the user to test as
        </h2>
        {user ? (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#5baab8]/10 border border-[#5baab8]/30 px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#0A0A0C] truncate">{user.email}</p>
              <p className="text-xs text-[#71717A] capitalize">{user.plan || 'free'} plan</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setUser(null);
                setResult(null);
              }}
              className="text-xs font-semibold text-[#52525B] hover:text-[#0A0A0C] shrink-0"
            >
              Change
            </button>
          </div>
        ) : (
          <>
            <div className="flex gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && searchUsers()}
                placeholder="Search by email or name…"
                className={inputClass}
              />
              <button
                type="button"
                onClick={searchUsers}
                disabled={searching || !query.trim()}
                className="inline-flex items-center gap-2 bg-[#5baab8] text-white px-4 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#4a99a7] transition-colors disabled:opacity-50 shrink-0"
              >
                {searching ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                Search
              </button>
            </div>
            {candidates.length > 0 && (
              <div className="mt-3 space-y-2">
                {candidates.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setUser(c);
                      setCandidates([]);
                      setQuery('');
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-xl border border-[#E4E6EB] px-3.5 py-2.5 text-left hover:border-[#5baab8] hover:bg-[#5baab8]/5 transition-colors"
                  >
                    <span className="text-sm font-medium text-[#0A0A0C] truncate">{c.email}</span>
                    <span className="text-xs text-[#71717A] capitalize shrink-0">
                      {c.plan || 'free'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 sm:p-6">
        <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-3">
          2. Target URL &amp; Run Dry-Run
        </h2>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=..."
            spellCheck={false}
            className={`${inputClass} font-mono`}
          />
          <button
            type="button"
            onClick={runTest}
            disabled={running || !user || !url.trim()}
            className="inline-flex items-center justify-center gap-2 bg-[#5baab8] text-white px-6 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#4a99a7] transition-colors disabled:opacity-50 shrink-0"
          >
            {running ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FlaskConical className="w-4 h-4" />
            )}
            {running ? 'Testing… (up to ~45s)' : 'Run test'}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl text-sm border bg-red-50 text-red-700 border-red-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="break-words min-w-0">{error}</span>
        </div>
      )}

      {result && yt && (
        <div className="space-y-4">
          <div
            className={`flex items-start gap-2 p-4 rounded-xl text-sm border ${
              yt.ok
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-red-50 text-red-700 border-red-200'
            }`}
          >
            {yt.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0">
              {yt.ok ? (
                <>
                  <p className="font-bold break-words">{yt.title}</p>
                  <p className="text-xs opacity-85 mt-1">
                    {yt.uploader || 'unknown uploader'} ·{' '}
                    {yt.duration != null
                      ? `${Math.floor(yt.duration / 60)}:${String(
                          Math.floor((yt.duration || 0) % 60)
                        ).padStart(2, '0')}`
                      : 'live/unknown length'}{' '}
                    · {yt.formats_count} formats · {(yt.elapsed_ms / 1000).toFixed(1)}s
                  </p>
                </>
              ) : (
                <>
                  <p className="font-bold">Extraction failed — this is what the user hits</p>
                  <p className="text-xs mt-1 break-words">{yt.error}</p>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#71717A] mb-2">
                Request path
              </h3>
              <dl className="space-y-1.5 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Cookies</dt>
                  <dd className="font-semibold text-[#0A0A0C]">{yt.cookie_source}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Proxy</dt>
                  <dd className="font-semibold text-[#0A0A0C]">{yt.proxy ? 'on' : 'off'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Elapsed</dt>
                  <dd className="font-semibold font-mono text-[#0A0A0C]">
                    {(yt.elapsed_ms / 1000).toFixed(1)}s
                  </dd>
                </div>
                {yt.extractor && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#71717A]">Extractor</dt>
                    <dd className="font-semibold text-[#0A0A0C]">{yt.extractor}</dd>
                  </div>
                )}
              </dl>
            </div>
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#71717A] mb-2">
                User context
              </h3>
              <dl className="space-y-1.5 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Plan</dt>
                  <dd className="font-semibold text-[#0A0A0C] capitalize">{result.user.plan}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Verified</dt>
                  <dd className="font-semibold text-[#0A0A0C]">
                    {String(result.user.email_verified)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#71717A]">Disabled</dt>
                  <dd className="font-semibold text-[#0A0A0C]">
                    {result.user.disabled ? 'yes' : 'no'}
                  </dd>
                </div>
                {result.quota && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#71717A]">Quota used</dt>
                    <dd className="font-semibold font-mono text-[#0A0A0C]">
                      {result.quota.used_this_month.toLocaleString()} /{' '}
                      {result.quota.monthly_quota.toLocaleString()}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          </div>

          <p className="text-[11px] text-[#71717A] flex items-center gap-1.5">
            <RefreshCw className="w-3 h-3 shrink-0" /> {result.note}
          </p>
        </div>
      )}
    </div>
  );
}

/* ─── 2. Admin Audit Log (/admin/audit) ─── */

interface AuditEntry {
  id?: string | number;
  action: string;
  target?: string | null;
  admin_email?: string | null;
  adminEmail?: string | null;
  created_at?: string | null;
  createdAt?: string | null;
  detail?: unknown;
  meta?: unknown;
  data?: unknown;
}

function formatDetail(v: unknown): string {
  if (v == null) return '—';
  if (typeof v === 'string') return v || '—';
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export function AdminAuditPage() {
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const limit = 20;

  const load = useCallback(async (p: number, q: string) => {
    setLoading(true);
    setNotice(null);
    const qs = new URLSearchParams({ page: String(p), limit: String(limit) });
    if (q.trim()) qs.set('search', q.trim());
    const res = await adminRequest<{
      items?: AuditEntry[];
      logs?: AuditEntry[];
      entries?: AuditEntry[];
      audit?: AuditEntry[];
      events?: AuditEntry[];
      total?: number;
    }>(`audit?${qs}`);
    if (res.success && res.data) {
      // ytdlppro returns `data.items` (with fallbacks for any legacy keys)
      setRows(
        res.data.items ||
          res.data.logs ||
          res.data.entries ||
          res.data.audit ||
          res.data.events ||
          []
      );
      setTotal(res.data.total || 0);
    } else {
      setNotice(res.error?.message || `Failed to load audit log (HTTP ${res.status}).`);
      setRows([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load(1, '');
  }, [load]);

  function doSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    load(1, search);
  }

  const pages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
          <ScrollText className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">Audit Log</h1>
          <p className="text-xs text-[#71717A] mt-0.5">
            Every admin action recorded on ytdlppro, newest first
          </p>
        </div>
        <button
          type="button"
          onClick={() => load(page, search)}
          className="ml-auto flex items-center gap-2 text-sm font-medium text-[#0A0A0C] bg-white border border-[#E4E6EB] rounded-xl px-3.5 py-2 hover:bg-[#F1F3F6] transition-colors shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      <form onSubmit={doSearch} className="flex gap-2">
        <div className="flex items-center gap-2 flex-1 rounded-xl bg-white border border-[#E4E6EB] px-3.5 py-2.5">
          <Search className="w-4 h-4 text-[#71717A] shrink-0" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search action, target or admin email…"
            className="flex-1 bg-transparent text-sm outline-none min-w-0 text-[#0A0A0C]"
          />
        </div>
        <button
          type="submit"
          className="rounded-xl bg-[#0d1f26] text-white px-5 py-2.5 text-sm font-bold hover:opacity-90"
        >
          Search
        </button>
      </form>

      {notice && (
        <p className="text-xs rounded-xl px-3.5 py-2.5 border bg-red-50 text-red-700 border-red-200">
          {notice}
        </p>
      )}

      <div className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
        {loading ? (
          <div className="p-8 flex items-center justify-center gap-2 text-sm text-[#71717A]">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading audit log…
          </div>
        ) : rows.length === 0 ? (
          <p className="p-8 text-sm text-[#71717A] text-center">No audit entries found.</p>
        ) : (
          <>
            <ul className="divide-y divide-[#F1F3F6] md:hidden">
              {rows.map((a, i) => {
                const detail = formatDetail(a.detail ?? a.meta ?? a.data);
                const dt = parseBackendDate(a.created_at ?? a.createdAt);
                return (
                  <li key={a.id != null ? String(a.id) : i} className="px-4 py-3.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#3d8fa0] break-all">
                        {a.action}
                      </span>
                      <span className="ml-auto text-[11px] text-[#71717A] shrink-0">
                        {dt ? dt.toLocaleString() : '—'}
                      </span>
                    </div>
                    {(a.target || a.admin_email || a.adminEmail) && (
                      <p className="text-xs text-[#52525B] mt-1 truncate">
                        {[a.target, a.admin_email || a.adminEmail].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {detail !== '—' && (
                      <p className="text-xs font-mono text-[#71717A] mt-1 truncate">{detail}</p>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-[#E4E6EB] bg-[#F8F9FB]">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Action
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Target
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Admin
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Created
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Detail
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a, i) => {
                    const detail = formatDetail(a.detail ?? a.meta ?? a.data);
                    const dt = parseBackendDate(a.created_at ?? a.createdAt);
                    return (
                      <tr
                        key={a.id != null ? String(a.id) : i}
                        className="border-b border-[#F1F3F6] last:border-0 hover:bg-[#F8F9FB] transition-colors"
                      >
                        <td className="px-4 py-3 font-mono text-xs font-bold text-[#3d8fa0] whitespace-nowrap">
                          {a.action}
                        </td>
                        <td
                          className="px-4 py-3 text-sm text-[#0A0A0C] max-w-[200px] truncate"
                          title={a.target || undefined}
                        >
                          {a.target || '—'}
                        </td>
                        <td className="px-4 py-3 text-sm text-[#71717A] max-w-[200px] truncate">
                          {a.admin_email || a.adminEmail || '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-[#71717A] whitespace-nowrap">
                          {dt ? dt.toLocaleString() : '—'}
                        </td>
                        <td
                          className="px-4 py-3 text-xs font-mono text-[#71717A] max-w-[260px] truncate"
                          title={detail !== '—' ? detail : undefined}
                        >
                          {detail}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="flex items-center justify-between px-4 py-3 border-t border-[#E4E6EB]">
          <span className="text-xs text-[#71717A]">
            Page {page} of {pages} ({total} total)
          </span>
          <div className="flex gap-1">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => {
                setPage(page - 1);
                load(page - 1, search);
              }}
              className="w-8 h-8 rounded-lg border border-[#E4E6EB] flex items-center justify-center disabled:opacity-40"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={page >= pages || loading}
              onClick={() => {
                setPage(page + 1);
                load(page + 1, search);
              }}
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

/* ─── 3. Admin Settings, Backend Target & Mail Diagnostics (/admin/settings) ─── */

export function AdminSettingsPage() {
  const admin = getStoredAdminUser();
  const [apiUrl, setApiUrl] = useState(() => getAdminApiBase());
  const [apiSavedMsg, setApiSavedMsg] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwStatus, setPwStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );
  const [pwLoading, setPwLoading] = useState(false);

  const [testTo, setTestTo] = useState('');
  const [testLoading, setTestLoading] = useState(false);
  const [testResult, setTestResult] = useState<{
    type: 'success' | 'error';
    message: string;
    detail?: string;
  } | null>(null);

  const handleSaveApiTarget = (e: React.FormEvent) => {
    e.preventDefault();
    setAdminApiBaseOverride(apiUrl);
    setApiUrl(getAdminApiBase());
    setApiSavedMsg(`Admin API target updated to ${getAdminApiBase()}.`);
  };

  const handleTestMail = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestResult(null);
    if (!testTo.trim()) {
      setTestResult({ type: 'error', message: 'Enter a recipient email first.' });
      return;
    }
    setTestLoading(true);
    const res = await adminRequest<{
      to: string;
      delivered: boolean;
      error?: string | null;
      id?: string | null;
      mail?: { configured?: boolean; testSender?: boolean };
    }>('mail/test', { method: 'POST', body: { to: testTo.trim() } });
    setTestLoading(false);

    const d = res.data;
    if (res.success && d?.delivered) {
      setTestResult({
        type: 'success',
        message: `Delivered to ${d.to}. Check inbox (and spam).`,
        detail: d.id ? `Resend id: ${d.id}` : undefined,
      });
    } else {
      const err = d?.error || res.error?.message || 'Delivery failed';
      const hint = d?.mail?.testSender
        ? 'Sender is the Resend test address — verify a domain at resend.com/domains and set EMAIL_FROM.'
        : d?.mail?.configured === false
          ? 'Mail provider is not configured — set RESEND_API_KEY on the backend.'
          : 'Check backend logs (resend:) for full delivery details.';
      setTestResult({ type: 'error', message: err, detail: hint });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwStatus(null);
    if (newPassword !== confirmPassword) {
      setPwStatus({ type: 'error', message: 'Passwords do not match.' });
      return;
    }
    if (newPassword.length < 6) {
      setPwStatus({ type: 'error', message: 'New password must be at least 6 characters.' });
      return;
    }
    setPwLoading(true);
    const res = await adminRequest('change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    setPwLoading(false);
    if (res.success) {
      setPwStatus({
        type: 'success',
        message: 'Password changed successfully. All other admin sessions have been signed out.',
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } else {
      setPwStatus({ type: 'error', message: res.error?.message || 'Failed to change password.' });
    }
  };

  const inputClass =
    'w-full bg-[#F8F9FB] border border-[#E4E6EB] rounded-xl px-3.5 py-2.5 text-sm text-[#0A0A0C] placeholder:text-[#71717A]/70 focus:outline-none focus:ring-2 focus:ring-[#5baab8]/50 focus:border-[#5baab8] transition-all';

  return (
    <div className="max-w-2xl space-y-6">
      {/* Admin Profile */}
      <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:p-6">
        <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-4">Admin Profile</h2>
        <div className="flex items-center gap-3 p-3.5 rounded-xl bg-[#F8F9FB] border border-[#E4E6EB]">
          <span className="w-10 h-10 rounded-full bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#0A0A0C] truncate">
              {admin?.name || 'Administrator'}
            </p>
            <p className="text-xs text-[#71717A] flex items-center gap-1.5 truncate">
              <Mail className="w-3 h-3 shrink-0" />
              {admin?.email || '—'}
            </p>
          </div>
        </div>
      </div>

      {/* Backend Server Endpoint */}
      <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:p-6">
        <div className="flex items-center gap-2 mb-1">
          <Server className="w-4 h-4 text-[#4a99a7]" />
          <h2 className="text-sm font-bold text-[#0A0A0C] font-display">
            ytdlppro Backend Endpoint
          </h2>
        </div>
        <p className="text-xs text-[#71717A] mb-4">
          All admin requests connect directly to this backend host. Default is{' '}
          <code className="font-mono">{DOWNFORGE_API_BASE}</code>.
        </p>
        {apiSavedMsg && (
          <div className="flex items-center gap-2 p-3 rounded-xl text-xs mb-3 border bg-emerald-50 text-emerald-700 border-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {apiSavedMsg}
          </div>
        )}
        <form onSubmit={handleSaveApiTarget} className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={apiUrl}
            onChange={(e) => setApiUrl(e.target.value)}
            className={`${inputClass} font-mono text-xs flex-1`}
            placeholder={DOWNFORGE_API_BASE}
            required
          />
          <button
            type="submit"
            className="bg-[#0d1f26] text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:opacity-90 shrink-0"
          >
            Save target
          </button>
        </form>
        <div className="flex flex-wrap gap-1.5 mt-2.5">
          {[
            'https://api.nico-downloader.tech',
            'https://api.downforge.me',
            'http://localhost:4000',
          ].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setApiUrl(preset)}
              className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-[#F1F3F6] hover:bg-[#E4E6EB] text-[#52525B]"
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      {/* Test Email Delivery */}
      <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:p-6">
        <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-1">Test Email Delivery</h2>
        <p className="text-xs text-[#71717A] mb-4">
          Sends a test email via Resend and returns the exact result for diagnosing signup or
          password-reset emails.
        </p>

        {testResult && (
          <div
            className={`flex items-start gap-2 p-3 rounded-xl text-sm mb-4 border ${
              testResult.type === 'success'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-red-50 text-red-700 border-red-200'
            }`}
          >
            {testResult.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="min-w-0">
              <span className="block break-words">{testResult.message}</span>
              {testResult.detail && (
                <span className="block text-xs opacity-80 mt-1 break-words">
                  {testResult.detail}
                </span>
              )}
            </span>
          </div>
        )}

        <form onSubmit={handleTestMail} className="flex flex-col sm:flex-row gap-3">
          <input
            id="test-email-to"
            type="email"
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder="recipient@example.com"
            className={`${inputClass} flex-1`}
            autoComplete="email"
          />
          <button
            type="submit"
            disabled={testLoading}
            className="inline-flex items-center justify-center gap-2 bg-[#5baab8] text-white px-6 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#4a99a7] transition-colors disabled:opacity-50 shrink-0"
          >
            {testLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            {testLoading ? 'Sending...' : 'Send test email'}
          </button>
        </form>
      </div>

      {/* Change Password */}
      <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:p-6">
        <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-4">Change Password</h2>

        {pwStatus && (
          <div
            className={`flex items-center gap-2 p-3 rounded-xl text-sm mb-4 border ${
              pwStatus.type === 'success'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-red-50 text-red-700 border-red-200'
            }`}
          >
            {pwStatus.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            {pwStatus.message}
          </div>
        )}

        <form onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <label
              htmlFor="current-password"
              className="block text-sm font-medium text-[#0A0A0C] mb-1.5"
            >
              Current Password
            </label>
            <input
              id="current-password"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className={inputClass}
              required
              autoComplete="current-password"
            />
          </div>
          <div>
            <label
              htmlFor="new-password"
              className="block text-sm font-medium text-[#0A0A0C] mb-1.5"
            >
              New Password
            </label>
            <input
              id="new-password"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputClass}
              required
              minLength={6}
              autoComplete="new-password"
            />
          </div>
          <div>
            <label
              htmlFor="confirm-password"
              className="block text-sm font-medium text-[#0A0A0C] mb-1.5"
            >
              Confirm New Password
            </label>
            <input
              id="confirm-password"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={inputClass}
              required
              minLength={6}
              autoComplete="new-password"
            />
          </div>
          <button
            type="submit"
            disabled={pwLoading}
            className="inline-flex items-center justify-center gap-2 w-full sm:w-auto bg-[#5baab8] text-white px-6 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#4a99a7] transition-colors disabled:opacity-50"
          >
            {pwLoading && <Loader2 className="w-4 h-4 animate-spin" />}
            {pwLoading ? 'Changing...' : 'Change Password'}
          </button>
        </form>
      </div>
    </div>
  );
}
