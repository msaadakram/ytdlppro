import React, { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import {
  ArrowUpRight,
  Bitcoin,
  ChevronLeft,
  Cookie,
  FlaskConical,
  History,
  Home,
  Inbox,
  ListVideo,
  LogOut,
  Megaphone,
  Menu,
  Receipt,
  ScrollText,
  Server,
  Settings,
  Shield,
  Users,
  X,
} from 'lucide-react';
import {
  adminRequest,
  clearAdminSession,
  getAdminApiBase,
  getAdminToken,
  setAdminSession,
  type AdminUserProfile,
} from '../../services/adminApi';

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{ href: string; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    label: 'Server Control',
    items: [
      { href: '/admin', label: 'Dashboard', icon: Home },
      { href: '/admin/jobs', label: 'Live Jobs & Queue', icon: ListVideo },
      { href: '/admin/downloads', label: 'Download History', icon: History },
      { href: '/admin/system', label: 'System & Cleanup', icon: Server },
      { href: '/admin/cookies', label: 'Platform Cookies', icon: Cookie },
      { href: '/admin/yt-test', label: 'Extractor Test', icon: FlaskConical },
      { href: '/admin/audit', label: 'Audit Log', icon: ScrollText },
    ],
  },
  {
    label: 'Users & Operations',
    items: [
      { href: '/admin/users', label: 'Users', icon: Users },
      { href: '/admin/btc', label: 'BTC Payments', icon: Bitcoin },
      { href: '/admin/invoices', label: 'Invoices', icon: Receipt },
      { href: '/admin/inbox', label: 'Inbox & Newsletter', icon: Inbox },
      { href: '/admin/notices', label: 'Broadcast Notices', icon: Megaphone },
      { href: '/admin/settings', label: 'Settings & Mail', icon: Settings },
    ],
  },
];

const TOPBAR_META: Array<{
  match: (pathname: string) => boolean;
  title: string;
  subtitle: string;
}> = [
  { match: (p) => p === '/admin', title: 'Dashboard', subtitle: 'Operations overview, downloads, revenue & mail health' },
  { match: (p) => p === '/admin/system', title: 'System & Server Control', subtitle: 'Binaries, Node runtime, queue capacity, config flags & janitor cleanup' },
  { match: (p) => p === '/admin/jobs', title: 'Live Jobs & Queue Monitor', subtitle: 'Real-time progress, speed, ETA, job details, retries & queue pause/resume' },
  { match: (p) => p === '/admin/downloads', title: 'Download History & Video Log', subtitle: 'Previous video details, user started, completed & failed downloads across all platforms' },
  { match: (p) => p.startsWith('/admin/cookies/'), title: 'Cookie Editor', subtitle: 'Edit Netscape cookies.txt and run live extraction tests' },
  { match: (p) => p === '/admin/cookies', title: 'Platform Cookies', subtitle: 'Manage server-side cookies across all 14 supported platforms' },
  { match: (p) => p === '/admin/yt-test', title: 'Extractor Test-as-User', subtitle: 'Dry-run extraction in a user context without consuming quota' },
  { match: (p) => p === '/admin/users', title: 'Users', subtitle: 'Search accounts, grant plans, verify emails, revoke sessions & manage access' },
  { match: (p) => p === '/admin/btc', title: 'BTC Payments', subtitle: 'Monitor pending & underpaid Bitcoin invoices and approve manually' },
  { match: (p) => p === '/admin/invoices', title: 'Invoices', subtitle: 'Billing history across all accounts' },
  { match: (p) => p === '/admin/inbox', title: 'Inbox & Newsletter', subtitle: 'Contact submissions and footer newsletter subscribers' },
  { match: (p) => p === '/admin/notices', title: 'Broadcast Notices', subtitle: 'Send in-app notices to all users or specific plan tiers' },
  { match: (p) => p === '/admin/audit', title: 'Audit Log', subtitle: 'Complete trail of administrative actions' },
  { match: (p) => p === '/admin/settings', title: 'Settings & Security', subtitle: 'Backend endpoint, mail delivery diagnostics & password security' },
];

function isNavActive(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin' || pathname === '/admin/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminShellLayout() {
  const [admin, setAdmin] = useState<AdminUserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const [hasToken] = useState<boolean>(() => Boolean(getAdminToken()));

  // Ensure search engines never index /admin
  useEffect(() => {
    const entry = TOPBAR_META.find((t) => t.match(location.pathname)) || {
      title: 'Admin Console',
      subtitle: 'ytdlppro operations console',
    };
    document.title = `${entry.title} — Admin | nico-downloader.tech`;

    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.name = 'robots';
      document.head.appendChild(robots);
    }
    robots.content = 'noindex, nofollow';
    setMobileOpen(false);
  }, [location.pathname]);

  // Validate active admin token with GET /api/admin/me
  useEffect(() => {
    const token = getAdminToken();
    if (!token) {
      navigate('/admin/login', { replace: true });
      return;
    }

    let active = true;
    adminRequest<AdminUserProfile>('me', { token })
      .then((res) => {
        if (!active) return;
        if (res.success && res.data) {
          setAdmin(res.data);
          setAdminSession(token, res.data);
        } else {
          clearAdminSession();
          navigate('/admin/login', { replace: true });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [navigate]);

  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  const handleLogout = () => {
    setMobileOpen(false);
    const token = getAdminToken();
    if (token) {
      adminRequest('logout', { method: 'POST', token }).catch(() => {});
    }
    clearAdminSession();
    navigate('/admin/login', { replace: true });
  };

  if (!hasToken) {
    return null;
  }

  if (loading || !admin) {
    return (
      <div className="min-h-screen bg-[#F8F9FB] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-[#5baab8] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-mono uppercase tracking-[0.14em] text-[#71717A]">
            Verifying admin session...
          </p>
        </div>
      </div>
    );
  }

  const topMeta = TOPBAR_META.find((t) => t.match(location.pathname)) || {
    title: 'Admin Console',
    subtitle: 'ytdlppro backend operations',
  };
  const apiHost = (() => {
    try {
      return new URL(getAdminApiBase()).host;
    } catch {
      return getAdminApiBase();
    }
  })();

  const renderNavContent = (showLabels: boolean) => (
    <>
      <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="space-y-1">
            {showLabels && (
              <div className="px-3 pt-1 pb-1 text-[10px] font-mono font-semibold uppercase tracking-[0.14em] text-white/35">
                {group.label}
              </div>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(location.pathname, item.href);
              return (
                <Link
                  key={item.href}
                  to={item.href}
                  onClick={() => setMobileOpen(false)}
                  title={showLabels ? undefined : item.label}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors ${
                    showLabels ? '' : 'lg:justify-center lg:px-2'
                  } ${
                    active
                      ? 'bg-[#5baab8]/20 text-[#5baab8] font-medium'
                      : 'text-white/65 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {showLabels && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-white/10 space-y-1">
        {showLabels && (
          <div className="flex items-center gap-2.5 px-3 pb-1.5 pt-1">
            <span className="w-7 h-7 rounded-full bg-[#5baab8]/20 text-[#5baab8] flex items-center justify-center shrink-0">
              <Shield className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-white/85 truncate">{admin.name || 'Admin'}</p>
              <p className="text-[11px] text-white/45 truncate" title={admin.email}>
                {admin.email}
              </p>
            </div>
          </div>
        )}
        <Link
          to="/admin"
          title={showLabels ? undefined : 'Public Site'}
          className={`flex items-center gap-3 rounded-xl px-3 py-2 text-xs text-white/55 hover:text-white hover:bg-white/5 transition-colors ${
            showLabels ? '' : 'lg:justify-center lg:px-2'
          }`}
        >
          <ArrowUpRight className="w-4 h-4 shrink-0" />
          {showLabels && <span>Public Downloader</span>}
        </Link>
        <button
          type="button"
          onClick={handleLogout}
          title={showLabels ? undefined : 'Sign Out'}
          className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-white/65 hover:text-white hover:bg-white/5 w-full transition-colors ${
            showLabels ? '' : 'lg:justify-center lg:px-2'
          }`}
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {showLabels && <span>Sign Out</span>}
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-[#F8F9FB] text-[#0A0A0C]">
      {/* Desktop: persistent collapsible sidebar */}
      <aside
        className={`hidden lg:flex fixed left-0 top-0 bottom-0 flex-col z-40 bg-[#0d1f26] text-white border-r border-white/10 transition-all duration-300 ${
          collapsed ? 'w-16' : 'w-64'
        }`}
      >
        <div
          className={`flex items-center gap-2 border-b border-white/10 ${
            collapsed ? 'justify-center p-4' : 'justify-between p-5'
          }`}
        >
          <Link to="/admin" className="flex items-center gap-2.5 min-w-0" title="ytdlppro Admin Console">
            <span className="w-7 h-7 rounded-lg bg-[#5baab8] text-[#06272d] flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4" />
            </span>
            {!collapsed && (
              <span className="flex items-center gap-2 min-w-0">
                <span className="font-display font-bold text-base truncate">DownForge</span>
                <span className="text-[10px] font-bold tracking-widest uppercase bg-[#5baab8] text-[#06272d] px-2 py-0.5 rounded-full shrink-0">
                  Admin
                </span>
              </span>
            )}
          </Link>
          {!collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="p-1.5 rounded-lg text-white/50 hover:text-white hover:bg-white/5 transition-colors"
              aria-label="Collapse sidebar"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
        </div>
        {renderNavContent(!collapsed)}
      </aside>

      {/* Collapsed desktop expand button */}
      {collapsed && (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="hidden lg:flex fixed left-16 top-5 z-40 p-1.5 rounded-r-lg bg-[#0d1f26] border border-l-0 border-white/15 text-white/60 hover:text-white transition-colors shadow-md"
          aria-label="Expand sidebar"
        >
          <ChevronLeft className="w-4 h-4 rotate-180" />
        </button>
      )}

      {/* Mobile off-canvas drawer */}
      {mobileOpen && (
        <>
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-50 lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="fixed left-0 top-0 bottom-0 w-72 max-w-[85vw] bg-[#0d1f26] text-white border-r border-white/10 flex flex-col z-50 lg:hidden shadow-2xl">
            <div className="flex items-center justify-between p-5 border-b border-white/10">
              <span className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-[#5baab8] text-[#06272d] flex items-center justify-center">
                  <Shield className="w-4 h-4" />
                </span>
                <span className="font-display font-bold text-base">DownForge</span>
                <span className="text-[10px] font-bold tracking-widest uppercase bg-[#5baab8] text-[#06272d] px-2 py-0.5 rounded-full">
                  Admin
                </span>
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-white/60 hover:text-white hover:bg-white/5 transition-colors"
                aria-label="Close menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderNavContent(true)}
          </aside>
        </>
      )}

      {/* Main Content Area */}
      <div className={`transition-all duration-300 ${collapsed ? 'lg:ml-16' : 'lg:ml-64'}`}>
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-sm border-b border-[#E4E6EB] flex items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden w-10 h-10 flex items-center justify-center rounded-xl hover:bg-[#F1F3F6] transition-colors text-[#0A0A0C] shrink-0"
              aria-label="Open admin menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-[#0A0A0C] font-display truncate">
                {topMeta.title}
              </h1>
              <p className="text-xs text-[#71717A] truncate">{topMeta.subtitle}</p>
            </div>
          </div>
          <Link
            to="/admin/settings"
            title="Connected ytdlppro backend server"
            className="hidden sm:inline-flex items-center gap-2 text-xs font-mono text-[#52525B] bg-[#F8F9FB] hover:bg-[#F1F3F6] border border-[#E4E6EB] rounded-full px-3 py-1.5 shrink-0 transition-colors"
          >
            <span className="w-2 h-2 rounded-full bg-[#5baab8]" />
            <span className="truncate max-w-[220px]">{apiHost}</span>
          </Link>
        </header>
        <main className="p-4 sm:p-6 lg:p-8">
          <Outlet context={{ admin }} />
        </main>
      </div>
    </div>
  );
}
