import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { adminRequest, formatAdminBytes, parseBackendDate } from '../../services/adminApi';

interface AdminUser {
  id: string;
  email: string;
  name: string;
  plan: string;
  plan_expires_at: string | null;
  email_verified: boolean | null;
  disabled: boolean;
  provider: string;
  created_at: string | null;
}

interface UserDetail extends AdminUser {
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
}

interface UserStats {
  downloads_total: number;
  downloads_completed?: number;
  downloads_failed?: number;
  downloads_started?: number;
  requests_this_month: number;
  active_sessions: number;
  api_keys: number;
  recent_downloads?: Array<{
    id: string;
    title: string;
    platform: string;
    type: string;
    format_label?: string | null;
    size: number;
    status: string;
    error?: string | null;
    source_url?: string | null;
    created_at?: string | null;
  }>;
  recent_invoices: Array<{
    number: string;
    amount: number;
    currency: string;
    status: string;
    created_at: string;
  }>;
}

export function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [planFilter, setPlanFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<(UserDetail & { stats?: UserStats }) | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const limit = 20;

  const load = useCallback(async (p: number, q: string, plan: string) => {
    setLoading(true);
    const qs = new URLSearchParams({ page: String(p), limit: String(limit) });
    if (q.trim()) qs.set('search', q.trim());
    if (plan) qs.set('plan', plan);
    const res = await adminRequest<{ users: AdminUser[]; total: number }>(`users?${qs}`);
    if (res.success && res.data) {
      setUsers(res.data.users || []);
      setTotal(res.data.total || 0);
    } else {
      setNotice({
        type: 'error',
        text: res.error?.message || `Failed to load users (HTTP ${res.status}).`,
      });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load(1, '', '');
  }, [load]);

  function doSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    load(1, search, planFilter);
  }

  async function openUser(id: string) {
    setDetailLoading(true);
    setSelected(null);
    setNotice(null);
    const res = await adminRequest<{ user: UserDetail; stats: UserStats }>(
      `users/${encodeURIComponent(id)}`
    );
    if (res.success && res.data) {
      setSelected({ ...res.data.user, stats: res.data.stats });
    } else {
      setNotice({ type: 'error', text: res.error?.message || 'Failed to load user.' });
    }
    setDetailLoading(false);
  }

  async function patchUser(patch: Record<string, unknown>, label: string) {
    if (!selected) return;
    setBusy(label);
    setNotice(null);
    const res = await adminRequest<{ user: UserDetail }>(
      `users/${encodeURIComponent(selected.id)}`,
      { method: 'POST', body: patch }
    );
    if (res.success && res.data) {
      setSelected((s) => (s ? { ...s, ...res.data!.user } : s));
      setUsers((us) => us.map((u) => (u.id === selected.id ? { ...u, ...res.data!.user } : u)));
      setNotice({ type: 'success', text: 'User updated.' });
    } else {
      setNotice({ type: 'error', text: res.error?.message || 'Update failed.' });
    }
    setBusy(null);
  }

  async function resetPassword() {
    if (!selected) return;
    setBusy('reset');
    setNotice(null);
    const res = await adminRequest<{ message?: string }>(
      `users/${encodeURIComponent(selected.id)}/reset-password`,
      { method: 'POST' }
    );
    setNotice(
      res.success
        ? { type: 'success', text: res.data?.message || 'Reset code sent.' }
        : { type: 'error', text: res.error?.message || 'Failed.' }
    );
    setBusy(null);
  }

  async function deleteUser() {
    if (!selected) return;
    if (
      !window.confirm(
        `Permanently delete ${selected.email}? Sessions, API keys, and download rows will be deleted. Billing history is kept.`
      )
    ) {
      return;
    }
    setBusy('delete');
    const res = await adminRequest(`users/${encodeURIComponent(selected.id)}`, {
      method: 'DELETE',
    });
    if (res.success) {
      setUsers((us) => us.filter((u) => u.id !== selected.id));
      setTotal((t) => Math.max(0, t - 1));
      setSelected(null);
    } else {
      setNotice({ type: 'error', text: res.error?.message || 'Delete failed.' });
    }
    setBusy(null);
  }

  async function revokeSessions() {
    if (!selected) return;
    if (
      !window.confirm(
        `Revoke all sessions and API keys for ${selected.email}? They will be signed out everywhere.`
      )
    ) {
      return;
    }
    setBusy('revoke');
    setNotice(null);
    const res = await adminRequest<{
      sessions_revoked?: number;
      keys_revoked?: number;
      message?: string;
    }>(`users/${encodeURIComponent(selected.id)}/revoke-sessions`, { method: 'POST' });
    if (res.success) {
      const d = res.data ?? {};
      const n = d.sessions_revoked;
      setNotice({
        type: 'success',
        text:
          n != null
            ? `Revoked ${n} session${n === 1 ? '' : 's'} and ${d.keys_revoked ?? 0} API key(s) for ${selected.email}.`
            : d.message || `Sessions revoked for ${selected.email}.`,
      });
      await openUser(selected.id);
    } else {
      setNotice({ type: 'error', text: res.error?.message || 'Revoke failed.' });
    }
    setBusy(null);
  }

  const pages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="max-w-6xl space-y-5">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
          <Users className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">
            Users <span className="text-sm font-mono font-normal text-[#71717A]">({total})</span>
          </h1>
          <p className="text-xs text-[#71717A]">
            Search, inspect usage, grant plans, verify email, revoke sessions, ban or delete.
          </p>
        </div>
        <button
          type="button"
          onClick={() => load(page, search, planFilter)}
          className="ml-auto w-9 h-9 rounded-xl flex items-center justify-center bg-white border border-[#E4E6EB] text-[#71717A] hover:text-[#0A0A0C]"
          aria-label="Refresh users"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <form onSubmit={doSearch} className="flex flex-col sm:flex-row gap-2">
        <div className="flex items-center gap-2 flex-1 rounded-xl bg-white border border-[#E4E6EB] px-3.5 py-2.5">
          <Search className="w-4 h-4 text-[#71717A] shrink-0" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search email or name…"
            className="flex-1 bg-transparent text-sm outline-none min-w-0 text-[#0A0A0C]"
          />
        </div>
        <select
          value={planFilter}
          onChange={(e) => {
            setPlanFilter(e.target.value);
            setPage(1);
            load(1, search, e.target.value);
          }}
          className="rounded-xl bg-white border border-[#E4E6EB] px-3.5 py-2.5 text-sm text-[#0A0A0C]"
        >
          <option value="">All plans</option>
          <option value="free">Free</option>
          <option value="starter">Starter</option>
          <option value="pro">Pro</option>
        </select>
        <button
          type="submit"
          className="rounded-xl bg-[#0d1f26] text-white px-5 py-2.5 text-sm font-bold hover:opacity-90 transition-opacity"
        >
          Search
        </button>
      </form>

      {notice && !selected && (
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

      <div className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
        {loading ? (
          <div className="p-8 flex items-center justify-center gap-2 text-sm text-[#71717A]">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading users…
          </div>
        ) : users.length === 0 ? (
          <p className="p-8 text-sm text-[#71717A] text-center">No users found.</p>
        ) : (
          <ul className="divide-y divide-[#F1F3F6]">
            {users.map((u) => (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => openUser(u.id)}
                  className={`w-full text-left px-4 py-3 hover:bg-[#F8F9FB] transition-colors flex items-center gap-3 ${
                    selected?.id === u.id ? 'bg-[#5baab8]/10' : ''
                  }`}
                >
                  {!u.email_verified && (
                    <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" title="Unverified" />
                  )}
                  {u.disabled && (
                    <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" title="Disabled" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-[#0A0A0C] truncate">
                      {u.email}
                    </span>
                    <span className="block text-[11px] text-[#71717A] truncate">
                      {u.name} · {u.provider}
                    </span>
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wide bg-[#F1F3F6] text-[#52525B] px-2.5 py-0.5 rounded-full shrink-0">
                    {u.plan}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center justify-between px-4 py-3 border-t border-[#E4E6EB]">
          <span className="text-xs text-[#71717A]">
            Page {page} of {pages}
          </span>
          <div className="flex gap-1">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => {
                setPage(page - 1);
                load(page - 1, search, planFilter);
              }}
              className="w-8 h-8 rounded-lg border border-[#E4E6EB] flex items-center justify-center disabled:opacity-40"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={page >= pages}
              onClick={() => {
                setPage(page + 1);
                load(page + 1, search, planFilter);
              }}
              className="w-8 h-8 rounded-lg border border-[#E4E6EB] flex items-center justify-center disabled:opacity-40"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {(selected || detailLoading) && (
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:p-6">
          {detailLoading || !selected ? (
            <div className="py-8 flex items-center justify-center gap-2 text-sm text-[#71717A]">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading user…
            </div>
          ) : (
            <div>
              <div className="flex items-start gap-3 mb-4">
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-bold text-[#0A0A0C] font-display break-all">
                    {selected.email}
                  </h2>
                  <p className="text-xs text-[#71717A]">
                    {selected.name} · {selected.provider} · joined{' '}
                    {parseBackendDate(selected.created_at)?.toLocaleDateString() || '—'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="p-1.5 rounded-lg hover:bg-[#F1F3F6] text-[#71717A]"
                  aria-label="Close detail"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {notice && (
                <p
                  className={`text-xs rounded-xl px-3.5 py-2.5 mb-4 border ${
                    notice.type === 'success'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-red-50 text-red-700 border-red-200'
                  }`}
                >
                  {notice.text}
                </p>
              )}

              {selected.stats && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
                  {[
                    ['Downloads', selected.stats.downloads_total],
                    ['Req. month', selected.stats.requests_this_month],
                    ['Sessions', selected.stats.active_sessions],
                    ['API keys', selected.stats.api_keys],
                  ].map(([label, v]) => (
                    <div
                      key={label as string}
                      className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] px-3 py-2.5"
                    >
                      <p className="text-lg font-bold font-mono text-[#0A0A0C]">{v as number}</p>
                      <p className="text-[11px] text-[#71717A]">{label as string}</p>
                    </div>
                  ))}
                </div>
              )}

              {selected.stats &&
                (selected.stats.downloads_completed != null ||
                  selected.stats.downloads_failed != null ||
                  selected.stats.downloads_started != null) && (
                  <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
                    <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                      Completed: {selected.stats.downloads_completed ?? 0}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-[#5baab8]/15 text-[#2d7887] border border-[#5baab8]/30 font-semibold">
                      Started: {selected.stats.downloads_started ?? 0}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-red-50 text-red-700 border border-red-200 font-semibold">
                      Failed: {selected.stats.downloads_failed ?? 0}
                    </span>
                  </div>
                )}

              {selected.stats?.recent_downloads && selected.stats.recent_downloads.length > 0 && (
                <div className="mb-4 rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-3.5 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#52525B]">
                    Recent Videos Downloaded by User ({selected.stats.recent_downloads.length})
                  </p>
                  <ul className="divide-y divide-[#E4E6EB]/70 max-h-56 overflow-y-auto">
                    {selected.stats.recent_downloads.map((d) => {
                      const st = (d.status || '').toLowerCase();
                      const badge =
                        st === 'completed'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : st === 'failed'
                            ? 'bg-red-50 text-red-700 border border-red-200'
                            : 'bg-[#5baab8]/15 text-[#2d7887]';
                      return (
                        <li key={d.id} className="py-2 flex items-start gap-2.5 text-xs">
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full shrink-0 ${badge}`}
                          >
                            {d.status}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-[#0A0A0C] truncate">{d.title}</p>
                            <p className="text-[11px] text-[#71717A] truncate">
                              {d.platform} · {d.format_label || d.type}
                              {d.size > 0 ? ` · ${formatAdminBytes(d.size)}` : ''} ·{' '}
                              {parseBackendDate(d.created_at)?.toLocaleString() || '—'}
                            </p>
                            {d.error && (
                              <p className="text-[11px] text-red-600 truncate mt-0.5">{d.error}</p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div className="grid sm:grid-cols-3 gap-2 mb-4 items-end">
                <label className="block text-xs font-semibold">
                  <span className="block text-[#71717A] mb-1">Plan</span>
                  <select
                    value={selected.plan}
                    onChange={(e) => patchUser({ plan: e.target.value }, 'plan')}
                    disabled={busy !== null}
                    className="w-full rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] px-3 py-2.5 text-sm text-[#0A0A0C] disabled:opacity-60"
                  >
                    <option value="free">Free</option>
                    <option value="starter">Starter</option>
                    <option value="pro">Pro</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => patchUser({ email_verified: !selected.email_verified }, 'verify')}
                  disabled={busy !== null}
                  className="rounded-xl border border-[#E4E6EB] px-3 py-2.5 text-xs font-bold text-[#0A0A0C] hover:bg-[#F8F9FB] disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  {selected.email_verified ? 'Verified — revoke' : 'Mark verified'}
                </button>
                <button
                  type="button"
                  onClick={() => patchUser({ disabled: !selected.disabled }, 'disable')}
                  disabled={busy !== null}
                  className={`rounded-xl border px-3 py-2.5 text-xs font-bold disabled:opacity-60 inline-flex items-center justify-center gap-1.5 ${
                    selected.disabled
                      ? 'border-emerald-300 text-emerald-700 bg-emerald-50'
                      : 'border-red-200 text-red-600 hover:bg-red-50'
                  }`}
                >
                  <Ban className="w-3.5 h-3.5" />
                  {selected.disabled ? 'Re-enable' : 'Disable (ban)'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={resetPassword}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border border-[#E4E6EB] text-[#0A0A0C] hover:bg-[#F8F9FB] disabled:opacity-60"
                >
                  <KeyRound className="w-3.5 h-3.5" />{' '}
                  {busy === 'reset' ? 'Sending…' : 'Email reset code'}
                </button>
                <button
                  type="button"
                  onClick={revokeSessions}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border border-[#E4E6EB] text-[#0A0A0C] hover:bg-[#F8F9FB] disabled:opacity-60"
                >
                  <LogOut className="w-3.5 h-3.5" />{' '}
                  {busy === 'revoke' ? 'Revoking…' : 'Revoke sessions'}
                </button>
                <button
                  type="button"
                  onClick={deleteUser}
                  disabled={busy !== null}
                  className="ml-auto inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />{' '}
                  {busy === 'delete' ? 'Deleting…' : 'Delete user'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
