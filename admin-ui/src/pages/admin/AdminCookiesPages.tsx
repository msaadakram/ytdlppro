import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Cookie,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ADMIN_COOKIE_PLATFORMS,
  ADMIN_PLATFORM_NAMES,
  adminRequest,
  parseBackendDate,
} from '../../services/adminApi';

interface CookieEntry {
  platform: string;
  notes: string | null;
  updated_at: string;
}

function StatusBadge({ set }: { set: boolean }) {
  return set ? (
    <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
      Set
    </span>
  ) : (
    <span className="text-xs font-medium text-[#71717A] bg-[#F1F3F6] px-2.5 py-0.5 rounded-full">
      Not Set
    </span>
  );
}

export function AdminCookiesPage() {
  const [cookies, setCookies] = useState<Record<string, CookieEntry>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchCookies = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await adminRequest<CookieEntry[]>('cookies');
    if (res.success && Array.isArray(res.data)) {
      const map: Record<string, CookieEntry> = {};
      for (const c of res.data) {
        map[c.platform] = c;
      }
      setCookies(map);
    } else {
      setError(res.error?.message || 'Failed to load platform cookies.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchCookies();
  }, [fetchCookies]);

  const handleDelete = async (platform: string) => {
    if (!window.confirm(`Delete saved cookie for ${platform}?`)) return;
    await adminRequest(`cookies/${encodeURIComponent(platform)}`, { method: 'DELETE' });
    await fetchCookies();
  };

  const activeCount = Object.keys(cookies).length;

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
            <Cookie className="w-5 h-5" />
          </span>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">
              Platform Cookies{' '}
              <span className="text-sm font-mono font-normal text-[#71717A]">
                ({activeCount}/{ADMIN_COOKIE_PLATFORMS.length})
              </span>
            </h1>
            <p className="text-xs text-[#71717A] mt-0.5">
              Netscape cookies.txt stored in MongoDB and hot-reloaded by ytdlppro for authenticated extractions
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={fetchCookies}
          className="flex items-center gap-2 text-sm font-medium text-[#0A0A0C] bg-white border border-[#E4E6EB] rounded-xl px-3.5 py-2 hover:bg-[#F1F3F6] transition-colors shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      {error && (
        <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
          {error}
        </div>
      )}

      {/* Mobile cards */}
      <div className="space-y-3 md:hidden">
        {ADMIN_COOKIE_PLATFORMS.map((p) => {
          const entry = cookies[p.id];
          const dt = entry ? parseBackendDate(entry.updated_at) : null;
          return (
            <div key={p.id} className="bg-white rounded-xl border border-[#E4E6EB] p-4">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: p.brandColor }}
                  />
                  <span className="text-sm font-semibold text-[#0A0A0C] truncate">{p.name}</span>
                </div>
                <StatusBadge set={Boolean(entry)} />
              </div>
              {entry && (
                <p className="text-xs text-[#71717A] mb-3">
                  Updated {dt ? dt.toLocaleDateString() : '—'}
                  {entry.notes ? ` · ${entry.notes}` : ''}
                </p>
              )}
              <div className="flex items-center gap-2">
                <Link
                  to={`/admin/cookies/${p.id}`}
                  className="flex-1 flex items-center justify-center gap-1 text-sm font-semibold text-[#3d8fa0] bg-[#5baab8]/15 rounded-lg px-3 py-2.5 hover:bg-[#5baab8]/25 transition-colors"
                >
                  {entry ? 'Edit & Test' : 'Set Cookie'}
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
                {entry && (
                  <button
                    type="button"
                    onClick={() => handleDelete(p.id)}
                    aria-label={`Delete ${p.name} cookie`}
                    className="text-[#71717A] hover:text-red-600 hover:bg-red-50 rounded-lg p-2.5 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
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
                  Platform
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                  Status
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                  Last Updated
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                  Notes
                </th>
                <th className="text-right px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {ADMIN_COOKIE_PLATFORMS.map((p) => {
                const entry = cookies[p.id];
                const dt = entry ? parseBackendDate(entry.updated_at) : null;
                return (
                  <tr
                    key={p.id}
                    className="border-b border-[#F1F3F6] last:border-0 hover:bg-[#F8F9FB] transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: p.brandColor }}
                        />
                        <span className="text-sm font-medium text-[#0A0A0C]">{p.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge set={Boolean(entry)} />
                    </td>
                    <td className="px-4 py-3 text-sm text-[#71717A]">
                      {dt ? dt.toLocaleDateString() : '—'}
                    </td>
                    <td className="px-4 py-3 text-sm text-[#71717A] max-w-[220px] truncate">
                      {entry?.notes || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <Link
                          to={`/admin/cookies/${p.id}`}
                          className="text-xs text-[#3d8fa0] hover:text-[#2a6d7b] font-semibold"
                        >
                          {entry ? 'Edit & Test' : 'Set Cookie'}
                        </Link>
                        {entry && (
                          <button
                            type="button"
                            onClick={() => handleDelete(p.id)}
                            aria-label={`Delete ${p.name} cookie`}
                            className="p-1.5 rounded-lg text-[#71717A] hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function AdminCookieEditorPage() {
  const { platform = '' } = useParams();
  const navigate = useNavigate();
  const [cookieData, setCookieData] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [testLoading, setTestLoading] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!platform) return;
    adminRequest<{ cookie_data?: string; notes?: string }>(`cookies/${encodeURIComponent(platform)}`).then(
      (res) => {
        if (res.success && res.data) {
          setCookieData(res.data.cookie_data || '');
          setNotes(res.data.notes || '');
        }
      }
    );
  }, [platform]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCookieData(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleSave = async () => {
    setSaving(true);
    setStatus(null);
    const res = await adminRequest('cookies', {
      method: 'POST',
      body: { platform, cookie_data: cookieData, notes: notes || undefined },
    });
    setSaving(false);
    setStatus({
      type: res.success ? 'success' : 'error',
      message: res.success
        ? 'Cookie saved and hot-reloaded in ytdlppro.'
        : res.error?.message || 'Failed to save cookie.',
    });
  };

  const handleTest = async () => {
    if (!platform) return;
    setTestLoading(true);
    setTestResult(null);
    try {
      const start = await adminRequest<{ test_id?: string }>(
        `cookies/${encodeURIComponent(platform)}/test`,
        { method: 'POST' }
      );
      if (!start.success || !start.data?.test_id) {
        throw new Error(start.error?.message || `Could not start test (HTTP ${start.status})`);
      }
      const testId = start.data.test_id;
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const poll = await adminRequest<{
          status: string;
          result?: { ok: boolean; title?: string; error?: string } | null;
          error?: string | null;
        }>(`cookies/test/${encodeURIComponent(testId)}`);
        if (!poll.success || !poll.data) {
          throw new Error(poll.error?.message || 'Test status lookup failed');
        }
        const task = poll.data;
        if (task.status === 'done') {
          const title = String(task.result?.title ?? '').slice(0, 120);
          setTestResult({
            success: task.result?.ok === true,
            message: task.result?.ok
              ? `Working — fetched: ${title || 'stream metadata OK'}`
              : task.result?.error || task.error || 'Extraction test failed',
          });
          return;
        }
        if (task.status === 'error') {
          throw new Error(task.error || 'Test failed');
        }
      }
      throw new Error('Test timed out waiting for result — try again shortly.');
    } catch (err) {
      setTestResult({
        success: false,
        message: err instanceof Error ? err.message : 'Test failed',
      });
    } finally {
      setTestLoading(false);
    }
  };

  const name = ADMIN_PLATFORM_NAMES[platform] || platform;

  return (
    <div className="max-w-3xl">
      <button
        type="button"
        onClick={() => navigate('/admin/cookies')}
        className="flex items-center gap-2 text-sm font-medium text-[#71717A] hover:text-[#0A0A0C] mb-5 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" /> Back to Platform Cookies
      </button>

      <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display mb-1">
        {name} Cookie
      </h1>
      <p className="text-sm text-[#71717A] mb-6 max-w-2xl">
        Paste or upload a Netscape-format <code className="font-mono text-xs">cookies.txt</code>{' '}
        file for {name}. Saved cookies are staged safely per yt-dlp invocation on the backend.
      </p>

      {status && (
        <div
          className={`flex items-center gap-2 p-3 rounded-xl text-sm mb-4 border ${
            status.type === 'success'
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-red-50 text-red-700 border-red-200'
          }`}
        >
          {status.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          {status.message}
        </div>
      )}

      <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 sm:p-6 space-y-5">
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <label htmlFor="cookie-data" className="block text-sm font-medium text-[#0A0A0C]">
              cookies.txt Content
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3d8fa0] hover:text-[#2a6d7b] cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Load .txt file
              <input
                type="file"
                accept=".txt,text/plain"
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>
          </div>
          <textarea
            id="cookie-data"
            value={cookieData}
            onChange={(e) => setCookieData(e.target.value)}
            rows={12}
            className="w-full bg-[#F8F9FB] border border-[#E4E6EB] rounded-xl p-3 text-xs sm:text-sm font-mono text-[#0A0A0C] placeholder:text-[#71717A]/70 focus:outline-none focus:ring-2 focus:ring-[#5baab8]/50 focus:border-[#5baab8] transition-all"
            placeholder={`# Netscape HTTP Cookie File\n.${platform}.com\tTRUE\t/\tTRUE\t1780000000\tsession_id\t...`}
          />
          <p className="text-xs text-[#71717A] mt-2">
            Export using browser extensions such as &quot;Get cookies.txt LOCALLY&quot; in Netscape
            format.
          </p>
        </div>

        <div>
          <label htmlFor="cookie-notes" className="block text-sm font-medium text-[#0A0A0C] mb-2">
            Notes <span className="text-[#71717A] font-normal">(optional)</span>
          </label>
          <input
            id="cookie-notes"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full bg-[#F8F9FB] border border-[#E4E6EB] rounded-xl px-3.5 py-2.5 text-sm text-[#0A0A0C] placeholder:text-[#71717A]/70 focus:outline-none focus:ring-2 focus:ring-[#5baab8]/50 focus:border-[#5baab8] transition-all"
            placeholder="e.g. Verified account cookie, rotated Apr 2026"
          />
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t border-[#F1F3F6]">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !cookieData.trim()}
            className="inline-flex items-center justify-center gap-2 bg-[#5baab8] text-white px-6 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#4a99a7] transition-colors disabled:opacity-50"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {saving ? 'Saving...' : 'Save Cookie'}
          </button>
          <button
            type="button"
            onClick={handleTest}
            disabled={testLoading || !platform}
            className="inline-flex items-center justify-center gap-2 bg-white border border-[#E4E6EB] text-[#0A0A0C] px-6 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#F1F3F6] transition-colors disabled:opacity-50"
          >
            {testLoading && <Loader2 className="w-4 h-4 animate-spin" />}
            {testLoading ? 'Testing live extraction...' : 'Test Cookie'}
          </button>
        </div>

        {testResult && (
          <div
            className={`flex items-start gap-2 p-3 rounded-xl text-sm border ${
              testResult.success
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-red-50 text-red-700 border-red-200'
            }`}
          >
            {testResult.success ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="break-words min-w-0">{testResult.message}</span>
          </div>
        )}
      </div>
    </div>
  );
}
