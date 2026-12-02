import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft, ChevronDown, Loader2, Server, Shield } from 'lucide-react';
import {
  adminRequest,
  getAdminApiBase,
  getAdminToken,
  setAdminApiBaseOverride,
  setAdminSession,
  type AdminUserProfile,
} from '../../services/adminApi';
import { DOWNFORGE_API_BASE } from '../../services/downforgeApi';

export function AdminLoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [apiBaseInput, setApiBaseInput] = useState(() => getAdminApiBase());
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    document.title = 'Admin Login | nico-downloader.tech';
    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.name = 'robots';
      document.head.appendChild(robots);
    }
    robots.content = 'noindex, nofollow';

    // If already holding a token, verify and redirect straight to /admin
    const existing = getAdminToken();
    if (existing) {
      adminRequest<AdminUserProfile>('me', { token: existing }).then((res) => {
        if (res.success && res.data) {
          navigate('/admin', { replace: true });
        }
      });
    }
  }, [navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    setAdminApiBaseOverride(apiBaseInput);

    const res = await adminRequest<{ token: string; admin: AdminUserProfile }>('login', {
      method: 'POST',
      token: '',
      body: { email: email.trim(), password },
    });

    setLoading(false);

    if (res.success && res.data?.token) {
      setAdminSession(res.data.token, res.data.admin);
      navigate('/admin', { replace: true });
    } else {
      setError(res.error?.message || 'Login failed. Verify your admin credentials and backend URL.');
    }
  };

  const inputClass =
    'w-full bg-[#F8F9FB] border border-[#E4E6EB] rounded-xl px-3.5 py-2.5 text-sm text-[#0A0A0C] placeholder:text-[#71717A]/70 focus:outline-none focus:ring-2 focus:ring-[#5baab8]/50 focus:border-[#5baab8] transition-all';

  return (
    <div className="min-h-screen bg-[#0d1f26] flex items-center justify-center px-4 py-10 relative overflow-hidden">
      {/* Decorative brand glows */}
      <div
        aria-hidden
        className="absolute -top-32 -left-32 w-[420px] h-[420px] rounded-full bg-[#5baab8]/15 blur-3xl pointer-events-none"
      />
      <div
        aria-hidden
        className="absolute -bottom-40 -right-32 w-[460px] h-[460px] rounded-full bg-[#5baab8]/10 blur-3xl pointer-events-none"
      />

      <div className="w-full max-w-sm relative">
        <div className="flex flex-col items-center text-center mb-8">
          <span className="w-14 h-14 rounded-2xl bg-[#5baab8] text-[#06272d] flex items-center justify-center shadow-lg shadow-[#5baab8]/25 mb-4">
            <Shield className="w-7 h-7" />
          </span>
          <h1 className="text-2xl font-bold text-white font-display">Admin Login</h1>
          <p className="text-white/55 text-sm mt-1">ytdlppro Backend Control Panel</p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl p-6 sm:p-7 space-y-4 shadow-2xl border border-white/10"
        >
          {error && (
            <div
              className="text-sm text-red-700 bg-red-50 border border-red-200 p-3 rounded-xl"
              role="alert"
            >
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="admin-email"
              className="block text-sm font-medium text-[#27272A] mb-1.5"
            >
              Email
            </label>
            <input
              id="admin-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
              placeholder="admin@downforge.me"
              autoComplete="email"
              required
            />
          </div>

          <div>
            <label
              htmlFor="admin-password"
              className="block text-sm font-medium text-[#27272A] mb-1.5"
            >
              Password
            </label>
            <input
              id="admin-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
              autoComplete="current-password"
              required
            />
          </div>

          {/* Optional Backend Target Selector */}
          <div className="pt-1 border-t border-[#F1F3F6]">
            <button
              type="button"
              onClick={() => setShowServerConfig((v) => !v)}
              className="w-full flex items-center justify-between text-xs text-[#71717A] hover:text-[#0A0A0C] py-1 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 font-mono truncate">
                <Server className="w-3.5 h-3.5 text-[#5baab8] shrink-0" />
                <span className="truncate">{apiBaseInput || DOWNFORGE_API_BASE}</span>
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                  showServerConfig ? 'rotate-180' : ''
                }`}
              />
            </button>
            {showServerConfig && (
              <div className="mt-2 space-y-1.5">
                <label
                  htmlFor="admin-api-base"
                  className="block text-[11px] font-medium text-[#52525B]"
                >
                  Backend API URL
                </label>
                <input
                  id="admin-api-base"
                  type="url"
                  value={apiBaseInput}
                  onChange={(e) => setApiBaseInput(e.target.value)}
                  placeholder={DOWNFORGE_API_BASE}
                  className={`${inputClass} font-mono text-xs py-2`}
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[
                    'https://api.nico-downloader.tech',
                    'https://api.downforge.me',
                    'http://localhost:4000',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setApiBaseInput(preset)}
                      className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-[#F1F3F6] hover:bg-[#E4E6EB] text-[#52525B] transition-colors"
                    >
                      {preset.replace(/^https?:\/\//, '')}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 bg-[#5baab8] text-white font-semibold py-2.5 rounded-xl hover:bg-[#4a99a7] transition-colors disabled:opacity-50"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="mt-6 flex flex-col items-center gap-2">
          <p className="text-center text-white/35 text-xs">
            Restricted area · Authorized personnel only
          </p>
          <Link
            to="/admin"
            className="inline-flex items-center gap-1.5 text-xs text-white/55 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to admin home
          </Link>
        </div>
      </div>
    </div>
  );
}
