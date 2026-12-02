import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  Activity,
  ArrowRight,
  Bitcoin,
  CheckCircle2,
  Cookie,
  Download,
  Gauge,
  History,
  Inbox,
  ListVideo,
  MailWarning,
  Radio,
  RefreshCw,
  Server,
  Users,
  XCircle,
} from 'lucide-react';
import {
  adminRequest,
  formatAdminBytes,
  formatAdminEta,
  parseBackendDate,
} from '../../services/adminApi';

interface OverviewData {
  users: {
    total: number;
    by_plan: Record<string, number>;
    new_7d: number;
    unverified: number;
    disabled: number;
  };
  downloads: {
    total: number;
    last_24h: number;
    started?: number;
    completed?: number;
    failed?: number;
    success_rate?: number;
    total_bytes?: number;
  };
  live_jobs?: {
    active: number;
    queued: number;
    downloading: number;
    processing: number;
    completed: number;
    failed: number;
    is_paused?: boolean;
    items: Array<{
      id: string;
      type: string;
      platform: string;
      status: string;
      progress: number;
      speed?: string | null;
      eta?: number | string | null;
      title: string;
      url?: string | null;
    }>;
  };
  top_platforms?: Array<{
    platform: string;
    count: number;
    completed: number;
    failed: number;
  }>;
  recent_downloads?: Array<{
    id: string;
    job_id?: string | null;
    platform: string;
    type: string;
    title: string;
    source_url?: string | null;
    format_label?: string | null;
    size?: number;
    size_str?: string | null;
    status: string;
    error?: string | null;
    user_email?: string | null;
    user_plan?: string | null;
    is_anonymous?: boolean;
    created_at?: string | null;
  }>;
  usage_today: number;
  revenue_btc: { usd_total: number; invoices_paid: number; pending_invoices: number };
  inbox_unread: number;
  newsletter_total: number;
  cookies_set: number;
  cookie_platforms: number;
  mail: { configured: boolean; fromDomain: string | null; testSender: boolean };
  recent_users: Array<{
    id: string;
    email: string;
    name: string;
    plan: string;
    created_at: string | null;
  }>;
  pending_btc: Array<{
    id: string;
    number: string;
    usd_amount: number;
    btc_amount: string;
    status: string;
    created_at: string;
  }>;
  recent_activity: Array<{
    action: string;
    target: string | null;
    admin_email: string | null;
    created_at: string;
  }>;
}

export function AdminOverviewPage() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [livePoll, setLivePoll] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    const res = await adminRequest<OverviewData>('overview');
    if (res.success && res.data) {
      setData(res.data);
    } else {
      setError(res.error?.message || 'Failed to load overview. Check that the backend is reachable.');
    }
    if (!silent) setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!livePoll) return;
    const id = window.setInterval(() => load(true), 5000);
    return () => window.clearInterval(id);
  }, [livePoll, load]);

  if (loading && !data) {
    return (
      <div className="max-w-6xl space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-[#E4E6EB]/70 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="max-w-6xl bg-white rounded-xl border border-[#E4E6EB] p-8 text-center space-y-3">
        <p className="text-sm text-[#71717A]">{error || 'Failed to load overview.'}</p>
        <button
          type="button"
          onClick={() => load(false)}
          className="inline-flex items-center gap-2 text-xs font-semibold text-white bg-[#0d1f26] px-4 py-2 rounded-xl hover:opacity-90"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Retry
        </button>
      </div>
    );
  }

  const stats = [
    {
      label: 'Users',
      value: data.users.total.toLocaleString(),
      sub: `+${data.users.new_7d} this week`,
      icon: Users,
      color: 'text-sky-600',
      bg: 'bg-sky-500/10',
      href: '/admin/users',
    },
    {
      label: 'Downloads 24h',
      value: data.downloads.last_24h.toLocaleString(),
      sub: `${data.downloads.total.toLocaleString()} total`,
      icon: Download,
      color: 'text-emerald-600',
      bg: 'bg-emerald-500/10',
      href: '/admin/downloads',
    },
    {
      label: 'Completed / Failed',
      value:
        data.downloads.completed != null
          ? `${data.downloads.completed} / ${data.downloads.failed || 0}`
          : `${data.downloads.total.toLocaleString()} total`,
      sub:
        data.downloads.success_rate != null
          ? `${data.downloads.success_rate}% success · ${formatAdminBytes(data.downloads.total_bytes || 0)}`
          : 'download outcomes',
      icon: data.downloads.failed && data.downloads.failed > 0 ? XCircle : CheckCircle2,
      color: data.downloads.failed && data.downloads.failed > 0 ? 'text-rose-600' : 'text-emerald-600',
      bg: data.downloads.failed && data.downloads.failed > 0 ? 'bg-rose-500/10' : 'bg-emerald-500/10',
      href: '/admin/downloads',
    },
    {
      label: 'Requests today',
      value: data.usage_today.toLocaleString(),
      sub: data.live_jobs ? `${data.live_jobs.active} active jobs now` : 'metered API calls',
      icon: Activity,
      color: 'text-violet-600',
      bg: 'bg-violet-500/10',
      href: '/admin/jobs',
    },
    {
      label: 'BTC revenue',
      value: `$${data.revenue_btc.usd_total.toLocaleString()}`,
      sub: `${data.revenue_btc.invoices_paid} paid · ${data.revenue_btc.pending_invoices} pending`,
      icon: Bitcoin,
      color: 'text-amber-600',
      bg: 'bg-amber-500/10',
      href: '/admin/btc',
    },
    {
      label: 'Platform cookies',
      value: `${data.cookies_set} / ${data.cookie_platforms}`,
      sub: 'active extractors',
      icon: Cookie,
      color: 'text-[#3d8fa0]',
      bg: 'bg-[#5baab8]/15',
      href: '/admin/cookies',
    },
    {
      label: 'Unread inbox',
      value: data.inbox_unread.toLocaleString(),
      sub: `${data.newsletter_total} subscribers`,
      icon: Inbox,
      color: 'text-rose-600',
      bg: 'bg-rose-500/10',
      href: '/admin/inbox',
    },
    {
      label: 'Pro / Starter',
      value: `${data.users.by_plan.pro || 0} / ${data.users.by_plan.starter || 0}`,
      sub: `${data.users.by_plan.free || 0} free · ${data.users.disabled} banned`,
      icon: Users,
      color: 'text-teal-600',
      bg: 'bg-teal-500/10',
      href: '/admin/users',
    },
  ];

  const mailBad = !data.mail?.configured || data.mail?.testSender;
  const topPlatforms = data.top_platforms || [];
  const maxPlatCount = Math.max(1, ...topPlatforms.map((p) => p.count));

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/jobs"
            className="inline-flex items-center gap-1.5 text-xs font-semibold bg-[#0d1f26] text-white px-3.5 py-2 rounded-xl hover:opacity-90 transition-opacity"
          >
            <ListVideo className="w-3.5 h-3.5 text-[#5baab8]" /> Live Jobs
            {data.live_jobs && data.live_jobs.active > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-mono">
                {data.live_jobs.active}
              </span>
            )}
          </Link>
          <Link
            to="/admin/downloads"
            className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white text-[#0A0A0C] border border-[#E4E6EB] px-3.5 py-2 rounded-xl hover:bg-[#F1F3F6] transition-colors"
          >
            <History className="w-3.5 h-3.5 text-[#5baab8]" /> Video History
          </Link>
          <Link
            to="/admin/system"
            className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white text-[#0A0A0C] border border-[#E4E6EB] px-3.5 py-2 rounded-xl hover:bg-[#F1F3F6] transition-colors"
          >
            <Server className="w-3.5 h-3.5 text-[#5baab8]" /> System &amp; Cleanup
          </Link>
          <Link
            to="/admin/cookies"
            className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white text-[#0A0A0C] border border-[#E4E6EB] px-3.5 py-2 rounded-xl hover:bg-[#F1F3F6] transition-colors"
          >
            <Cookie className="w-3.5 h-3.5 text-[#5baab8]" /> Cookies ({data.cookies_set}/{data.cookie_platforms})
          </Link>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLivePoll((v) => !v)}
            className={`inline-flex items-center gap-1.5 text-xs font-semibold rounded-xl px-3 py-2 border transition-colors ${
              livePoll
                ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                : 'bg-white text-[#52525B] border-[#E4E6EB]'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${livePoll ? 'animate-pulse text-emerald-600' : ''}`} />
            {livePoll ? 'Live 5s' : 'Paused'}
          </button>
          <button
            type="button"
            onClick={() => load(false)}
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#0A0A0C] bg-white border border-[#E4E6EB] rounded-xl px-3.5 py-2 hover:bg-[#F1F3F6] transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {data.live_jobs && data.live_jobs.items.length > 0 && (
        <div className="bg-[#0d1f26] text-white rounded-2xl p-4 sm:p-5 space-y-3 border border-white/10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <h2 className="text-sm font-bold font-display">
                Live Downloads Running Now ({data.live_jobs.active})
              </h2>
            </div>
            <Link
              to="/admin/jobs"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#7fd0de] hover:underline"
            >
              Full Monitor <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {data.live_jobs.items.map((j) => {
              const pct = Math.max(0, Math.min(100, Math.round(j.progress || 0)));
              return (
                <div
                  key={j.id}
                  className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold capitalize text-[#7fd0de]">{j.platform}</span>
                    <span className="font-mono font-bold text-white">{pct}%</span>
                  </div>
                  <p className="text-xs font-medium text-white truncate">{j.title}</p>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#5baab8] transition-all"
                      style={{ width: `${Math.max(5, pct)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] font-mono text-white/60">
                    <span className="inline-flex items-center gap-1">
                      <Gauge className="w-2.5 h-2.5" />
                      {j.speed || j.status}
                    </span>
                    <span>{j.eta != null ? `ETA ${formatAdminEta(j.eta)}` : j.type}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {mailBad && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3.5 text-sm">
          <MailWarning className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="font-bold text-amber-900">Transactional emails need attention</p>
            <p className="text-amber-800 text-xs sm:text-sm mt-0.5">
              {!data.mail?.configured
                ? 'RESEND_API_KEY is missing — verification and password-reset emails cannot be delivered.'
                : 'EMAIL_FROM uses the Resend test sender — only your own address receives mail.'}{' '}
              Configure it in your backend environment variables, then verify under{' '}
              <Link to="/admin/settings" className="underline underline-offset-2 font-semibold">
                Settings → Test Email
              </Link>
              .
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {stats.map((s) => {
          const Icon = s.icon;
          const card = (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 sm:p-5 h-full hover:border-[#5baab8]/60 transition-colors">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <div className={`w-10 h-10 rounded-lg ${s.bg} flex items-center justify-center shrink-0`}>
                  <Icon className={`w-5 h-5 ${s.color}`} />
                </div>
                <div className="min-w-0">
                  <div className="text-xl sm:text-2xl font-bold text-[#0A0A0C] tabular-nums truncate">
                    {s.value}
                  </div>
                  <div className="text-xs text-[#71717A] truncate">
                    {s.label} · {s.sub}
                  </div>
                </div>
              </div>
            </div>
          );
          return s.href ? (
            <Link key={s.label} to={s.href}>
              {card}
            </Link>
          ) : (
            <div key={s.label}>{card}</div>
          );
        })}
      </div>

      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-[#0A0A0C] font-display">
                Recent Video Downloads (Started, Completed &amp; Failed)
              </h2>
              <p className="text-xs text-[#71717A]">
                Latest media activity across registered users and guests
              </p>
            </div>
            <Link
              to="/admin/downloads"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#4a99a7] hover:underline shrink-0"
            >
              Full history <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          {!data.recent_downloads || data.recent_downloads.length === 0 ? (
            <p className="text-sm text-[#71717A] text-center py-4">
              No persisted downloads recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-[#F1F3F6]">
              {data.recent_downloads.map((d) => {
                const dt = parseBackendDate(d.created_at);
                const st = (d.status || '').toLowerCase();
                const badge =
                  st === 'completed'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : st === 'failed'
                      ? 'bg-red-50 text-red-700 border border-red-200'
                      : 'bg-[#5baab8]/15 text-[#2d7887] border border-[#5baab8]/30';
                return (
                  <li key={d.id} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full shrink-0 ${badge}`}
                    >
                      {d.status}
                    </span>
                    <span className="text-xs font-semibold capitalize text-[#52525B] shrink-0">
                      {d.platform}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs sm:text-sm font-medium text-[#0A0A0C] truncate">
                        {d.title}
                      </p>
                      {d.error && <p className="text-[11px] text-red-600 truncate">{d.error}</p>}
                    </div>
                    <span className="text-[11px] text-[#71717A] shrink-0">
                      {d.user_email || 'Guest'}
                    </span>
                    <span className="text-[11px] font-mono text-[#52525B] shrink-0">
                      {d.size && d.size > 0 ? formatAdminBytes(d.size) : d.format_label || d.type}
                    </span>
                    <span className="text-[11px] text-[#71717A] shrink-0">
                      {dt ? dt.toLocaleTimeString() : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {topPlatforms.length > 0 && (
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 lg:col-span-2">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-[#0A0A0C] font-display">
                Downloads by Platform
              </h2>
              <span className="text-[11px] text-[#71717A]">Completed vs Failed</span>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              {topPlatforms.map((p) => {
                const pct = Math.max(6, Math.round((p.count / maxPlatCount) * 100));
                return (
                  <div key={p.platform} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold capitalize text-[#0A0A0C]">{p.platform}</span>
                      <span className="font-mono text-[11px] text-[#52525B]">
                        {p.count} total · <span className="text-emerald-700">{p.completed} ok</span>
                        {p.failed > 0 && <span className="text-red-600"> · {p.failed} err</span>}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#F1F3F6] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#5baab8]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-bold text-[#0A0A0C] font-display">Newest users</h2>
            <Link
              to="/admin/users"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#4a99a7] hover:underline"
            >
              All users <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <ul className="space-y-2">
            {data.recent_users.map((u) => (
              <li
                key={u.id}
                className="flex items-center gap-3 py-2 px-3 rounded-lg bg-[#F8F9FB] border border-[#E4E6EB]/70 text-sm"
              >
                <span className="min-w-0 flex-1 truncate font-medium text-[#0A0A0C]">
                  {u.email}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wide bg-[#E4E6EB]/70 text-[#52525B] px-2 py-0.5 rounded-full shrink-0">
                  {u.plan}
                </span>
              </li>
            ))}
            {data.recent_users.length === 0 && (
              <p className="text-sm text-[#71717A] text-center py-4">No users yet.</p>
            )}
          </ul>
        </div>

        <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-bold text-[#0A0A0C] font-display">Pending BTC invoices</h2>
            <Link
              to="/admin/btc"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#4a99a7] hover:underline"
            >
              Review <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <ul className="space-y-2">
            {data.pending_btc.map((inv) => (
              <li
                key={inv.id}
                className="flex items-center gap-3 py-2 px-3 rounded-lg bg-[#F8F9FB] border border-[#E4E6EB]/70 text-sm"
              >
                <span className="font-mono text-xs text-[#0A0A0C] shrink-0">{inv.number}</span>
                <span className="font-bold text-[#0A0A0C]">₿ {inv.btc_amount}</span>
                <span className="ml-auto text-[10px] font-bold uppercase tracking-wide bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full shrink-0">
                  {inv.status}
                </span>
              </li>
            ))}
            {data.pending_btc.length === 0 && (
              <p className="text-sm text-[#71717A] text-center py-4">Nothing awaiting payment.</p>
            )}
          </ul>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-bold text-[#0A0A0C] font-display">Recent admin activity</h2>
          <Link
            to="/admin/audit"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#4a99a7] hover:underline"
          >
            Full audit log <ArrowRight className="w-3 h-3" />
          </Link>
        </div>
        {data.recent_activity.length === 0 ? (
          <p className="text-sm text-[#71717A] text-center py-4">No admin actions recorded yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {data.recent_activity.map((a, i) => {
              const dt = parseBackendDate(a.created_at);
              return (
                <li
                  key={i}
                  className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs py-2 px-3 rounded-lg bg-[#F8F9FB] border border-[#E4E6EB]/70"
                >
                  <span className="font-mono font-bold text-[#3d8fa0]">{a.action}</span>
                  {a.target && <span className="text-[#0A0A0C] break-all">{a.target}</span>}
                  <span className="ml-auto text-[#71717A] shrink-0">
                    {a.admin_email || '—'} · {dt ? dt.toLocaleString() : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
