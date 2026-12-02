import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  Inbox,
  Loader2,
  MailOpen,
  Megaphone,
  RefreshCw,
  Reply,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import { adminRequest, parseBackendDate } from '../../services/adminApi';

interface ContactMessage {
  id: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  read: boolean;
  replied: boolean;
  created_at: string;
}

interface Subscriber {
  email: string;
  source: string;
  subscribed_at: string | null;
}

function safeMailto(email: string): string | null {
  const v = email.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? `mailto:${v}` : null;
}

function fmtShortDate(iso: string | null): string {
  const d = parseBackendDate(iso);
  if (!d) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function AdminInboxPage() {
  const [messages, setMessages] = useState<ContactMessage[]>([]);
  const [unread, setUnread] = useState(0);
  const [selected, setSelected] = useState<ContactMessage | null>(null);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [subscribers, setSubscribers] = useState<Subscriber[]>([]);
  const [subTotal, setSubTotal] = useState(0);

  const loadMessages = useCallback(async (f: 'all' | 'unread') => {
    setLoading(true);
    const qs = f === 'unread' ? '?read=false' : '';
    const res = await adminRequest<{ messages?: ContactMessage[]; unread?: number }>(
      `contact/messages${qs}`
    );
    if (res.success && res.data) {
      setMessages(res.data.messages || []);
      setUnread(res.data.unread || 0);
    }
    setLoading(false);
  }, []);

  const loadSubscribers = useCallback(async () => {
    const res = await adminRequest<{ subscribers?: Subscriber[]; total?: number }>(
      'contact/newsletter/subscribers?limit=50'
    );
    if (res.success && res.data) {
      setSubscribers(res.data.subscribers || []);
      setSubTotal(res.data.total || 0);
    }
  }, []);

  useEffect(() => {
    loadMessages(filter);
  }, [filter, loadMessages]);

  useEffect(() => {
    loadSubscribers();
  }, [loadSubscribers]);

  async function openMessage(id: string) {
    setBusy(`open-${id}`);
    const res = await adminRequest<{ message: ContactMessage }>(
      `contact/messages/${encodeURIComponent(id)}`
    );
    if (res.success && res.data?.message) {
      const msg = res.data.message;
      setSelected(msg);
      setMessages((ms) => ms.map((m) => (m.id === msg.id ? { ...m, read: true } : m)));
      setUnread((u) => Math.max(0, u - 1));
    }
    setBusy(null);
  }

  async function toggleReplied() {
    if (!selected) return;
    setBusy('replied');
    const res = await adminRequest<{ message: ContactMessage }>(
      `contact/messages/${encodeURIComponent(selected.id)}/replied`,
      { method: 'POST', body: { replied: !selected.replied } }
    );
    if (res.success && res.data?.message) {
      const msg = res.data.message;
      setSelected(msg);
      setMessages((ms) => ms.map((m) => (m.id === msg.id ? msg : m)));
    }
    setBusy(null);
  }

  async function deleteMessage() {
    if (!selected) return;
    if (!window.confirm('Delete this message permanently?')) return;
    setBusy('delete');
    const res = await adminRequest(`contact/messages/${encodeURIComponent(selected.id)}`, {
      method: 'DELETE',
    });
    if (res.success) {
      setMessages((ms) => ms.filter((m) => m.id !== selected.id));
      setSelected(null);
      if (filter === 'unread') loadMessages(filter);
    }
    setBusy(null);
  }

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
            <Inbox className="w-5 h-5" />
          </span>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">
              Inbox
              {unread > 0 && (
                <span className="ml-2 text-[11px] font-bold bg-[#5baab8] text-white px-2.5 py-0.5 rounded-full align-middle">
                  {unread} new
                </span>
              )}
            </h1>
            <p className="text-xs text-[#71717A]">Contact tickets and newsletter subscribers.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1 bg-white border border-[#E4E6EB] rounded-full p-1">
            {(['all', 'unread'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setFilter(f);
                  setSelected(null);
                }}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold capitalize transition-all ${
                  filter === f
                    ? 'bg-[#0d1f26] text-white shadow-sm'
                    : 'text-[#71717A] hover:text-[#0A0A0C]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              loadMessages(filter);
              loadSubscribers();
            }}
            className="w-9 h-9 rounded-xl flex items-center justify-center bg-white border border-[#E4E6EB] text-[#71717A] hover:text-[#0A0A0C]"
            aria-label="Refresh inbox"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <div className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
          {loading ? (
            <div className="p-8 flex items-center justify-center gap-2 text-sm text-[#71717A]">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading messages…
            </div>
          ) : messages.length === 0 ? (
            <div className="p-8 text-center">
              <MailOpen className="w-8 h-8 text-[#B8BCC4] mx-auto mb-2" />
              <p className="text-sm text-[#71717A]">
                {filter === 'unread'
                  ? 'No unread messages.'
                  : 'No messages yet — new contact form submissions appear here.'}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#F1F3F6] max-h-[560px] overflow-y-auto">
              {messages.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => openMessage(m.id)}
                    className={`w-full text-left px-4 py-3.5 hover:bg-[#F8F9FB] transition-colors ${
                      selected?.id === m.id ? 'bg-[#5baab8]/10' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {!m.read && <span className="w-2 h-2 rounded-full bg-[#5baab8] shrink-0" />}
                      <span
                        className={`text-sm truncate ${
                          m.read ? 'font-medium text-[#0A0A0C]' : 'font-bold text-[#0A0A0C]'
                        }`}
                      >
                        {m.name}
                      </span>
                      {m.replied && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full shrink-0">
                          <CheckCheck className="w-3 h-3" /> Replied
                        </span>
                      )}
                      <span className="ml-auto text-[11px] text-[#71717A] shrink-0">
                        {fmtShortDate(m.created_at)}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-[#52525B] mt-0.5 truncate">
                      {m.subject}
                    </p>
                    <p className="text-xs text-[#71717A] truncate">{m.email}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:p-6 lg:sticky lg:top-20">
          {!selected ? (
            <div className="py-10 text-center">
              <Inbox className="w-8 h-8 text-[#B8BCC4] mx-auto mb-2" />
              <p className="text-sm text-[#71717A]">Select a message to read it.</p>
            </div>
          ) : (
            <div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="lg:hidden inline-flex items-center gap-1 text-xs font-semibold text-[#71717A] hover:text-[#0A0A0C] mb-3"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Back to list
              </button>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#3d8fa0]">
                {selected.subject}
              </p>
              <h2 className="text-lg font-bold text-[#0A0A0C] font-display mt-1">
                {selected.name}
              </h2>
              {safeMailto(selected.email) ? (
                <a
                  href={safeMailto(selected.email) as string}
                  className="text-sm text-[#3d8fa0] hover:underline break-all"
                >
                  {selected.email}
                </a>
              ) : (
                <span className="text-sm text-[#71717A] break-all">{selected.email}</span>
              )}
              <p className="text-[11px] text-[#71717A] mt-1">{fmtShortDate(selected.created_at)}</p>
              <div className="mt-4 rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] p-4 text-sm text-[#0A0A0C] whitespace-pre-wrap break-words">
                {selected.message}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleReplied}
                  disabled={busy === 'replied'}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-colors disabled:opacity-60 ${
                    selected.replied
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-[#5baab8] text-white hover:bg-[#4a99a7]'
                  }`}
                >
                  {busy === 'replied' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Reply className="w-3.5 h-3.5" />
                  )}
                  {selected.replied ? 'Marked replied' : 'Mark as replied'}
                </button>
                {safeMailto(selected.email) && (
                  <a
                    href={`${safeMailto(selected.email)}?subject=${encodeURIComponent(
                      `Re: ${selected.subject}`
                    )}`}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border border-[#E4E6EB] text-[#0A0A0C] hover:bg-[#F8F9FB] transition-colors"
                  >
                    Reply by email
                  </a>
                )}
                <button
                  type="button"
                  onClick={deleteMessage}
                  disabled={busy === 'delete'}
                  className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors disabled:opacity-60"
                >
                  {busy === 'delete' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:p-6">
        <div className="flex items-center gap-2.5 mb-4">
          <Users className="w-4 h-4 text-[#4a99a7]" />
          <h2 className="text-sm font-bold text-[#0A0A0C] font-display">
            Newsletter subscribers
            <span className="ml-2 text-[11px] font-bold bg-[#F1F3F6] text-[#52525B] px-2 py-0.5 rounded-full">
              {subTotal}
            </span>
          </h2>
        </div>
        {subscribers.length === 0 ? (
          <p className="text-sm text-[#71717A]">
            No subscribers yet — footer newsletter signups appear here.
          </p>
        ) : (
          <ul className="divide-y divide-[#F1F3F6]">
            {subscribers.map((s) => (
              <li key={s.email} className="py-2 flex items-center gap-3 text-sm">
                <span className="text-[#0A0A0C] break-all">{s.email}</span>
                <span className="ml-auto text-[11px] text-[#71717A] shrink-0">
                  {s.source} · {fmtShortDate(s.subscribed_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

interface Broadcast {
  id: string;
  title: string;
  body: string;
  audience: string;
  count: number;
  by: string | null;
  created_at: string;
}

export function AdminNoticesPage() {
  const [audience, setAudience] = useState<'all' | 'free' | 'starter' | 'pro'>('all');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [history, setHistory] = useState<Broadcast[]>([]);

  const loadHistory = useCallback(async () => {
    const res = await adminRequest<{ broadcasts?: Broadcast[] }>('notifications/broadcasts');
    if (res.success && res.data) {
      setHistory(res.data.broadcasts || []);
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    if (!title.trim() || !body.trim()) {
      setStatus({ type: 'error', text: 'Title and message are required.' });
      return;
    }
    if (
      !window.confirm(
        `Send this notice to ${audience === 'all' ? 'ALL users' : `all ${audience} users`}? This cannot be undone.`
      )
    ) {
      return;
    }
    setSending(true);
    const res = await adminRequest<{ count: number }>('notifications/broadcast', {
      method: 'POST',
      body: { title: title.trim(), body: body.trim(), audience },
    });
    if (res.success && res.data) {
      setStatus({
        type: 'success',
        text: `Sent to ${res.data.count} user${res.data.count === 1 ? '' : 's'}.`,
      });
      setTitle('');
      setBody('');
      loadHistory();
    } else {
      setStatus({ type: 'error', text: res.error?.message || 'Broadcast failed.' });
    }
    setSending(false);
  }

  const inputClass =
    'w-full bg-[#F8F9FB] border border-[#E4E6EB] rounded-xl px-3.5 py-2.5 text-sm text-[#0A0A0C] placeholder:text-[#71717A]/70 focus:outline-none focus:ring-2 focus:ring-[#5baab8]/50 focus:border-[#5baab8] transition-all';

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
          <Megaphone className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">
            Broadcast Notices
          </h1>
          <p className="text-xs text-[#71717A]">
            Send an in-app announcement to users across plans.
          </p>
        </div>
      </div>

      <form
        onSubmit={handleSend}
        className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:p-6 space-y-4"
      >
        <div>
          <label htmlFor="notice-audience" className="block text-sm font-medium text-[#0A0A0C] mb-1.5">
            Audience
          </label>
          <select
            id="notice-audience"
            value={audience}
            onChange={(e) => setAudience(e.target.value as 'all' | 'free' | 'starter' | 'pro')}
            className={inputClass}
          >
            <option value="all">All users</option>
            <option value="free">Free only</option>
            <option value="starter">Starter only</option>
            <option value="pro">Pro only</option>
          </select>
        </div>
        <div>
          <label htmlFor="notice-title" className="block text-sm font-medium text-[#0A0A0C] mb-1.5">
            Title
          </label>
          <input
            id="notice-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Scheduled maintenance tonight"
            maxLength={120}
            className={inputClass}
            required
          />
        </div>
        <div>
          <label htmlFor="notice-body" className="block text-sm font-medium text-[#0A0A0C] mb-1.5">
            Message
          </label>
          <textarea
            id="notice-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Downloads will be paused 02:00–02:30 UTC…"
            rows={4}
            maxLength={500}
            className={`${inputClass} resize-none`}
            required
          />
          <p className="text-right text-[11px] text-[#71717A] font-mono mt-1">{body.length}/500</p>
        </div>

        {status && (
          <div
            className={`flex items-center gap-2 p-3 rounded-xl text-sm border ${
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
            {status.text}
          </div>
        )}

        <button
          type="submit"
          disabled={sending}
          className="inline-flex items-center justify-center gap-2 bg-[#5baab8] text-white px-6 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#4a99a7] transition-colors disabled:opacity-50"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {sending ? 'Sending…' : 'Broadcast notice'}
        </button>
      </form>

      <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 sm:p-6">
        <h2 className="text-sm font-bold text-[#0A0A0C] font-display mb-4">Recent broadcasts</h2>
        {history.length === 0 ? (
          <p className="text-sm text-[#71717A]">No broadcasts yet.</p>
        ) : (
          <ul className="space-y-2">
            {history.map((b) => {
              const dt = parseBackendDate(b.created_at);
              return (
                <li
                  key={b.id}
                  className="rounded-xl bg-[#F8F9FB] border border-[#E4E6EB] px-4 py-3"
                >
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-[#0A0A0C] truncate">{b.title}</p>
                    <span className="ml-auto text-[10px] font-bold uppercase tracking-wide bg-[#E4E6EB]/70 text-[#52525B] px-2 py-0.5 rounded-full shrink-0">
                      {b.audience} · {b.count}
                    </span>
                  </div>
                  <p className="text-xs text-[#52525B] mt-1 break-words">{b.body}</p>
                  <p className="text-[11px] text-[#71717A] mt-1">
                    {b.by || '—'} · {dt ? dt.toLocaleString() : ''}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
