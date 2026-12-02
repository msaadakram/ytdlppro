import React, { useCallback, useEffect, useState } from 'react';
import { Bitcoin, CheckCircle2, ExternalLink, Loader2, Receipt, RefreshCw } from 'lucide-react';
import { adminRequest, parseBackendDate } from '../../services/adminApi';

interface BtcRow {
  id: string;
  number: string;
  usd_amount: number;
  btc_amount: string;
  sats: number;
  address: string;
  status: string;
  txid: string | null;
  received_sats: number;
  confirmations: number;
  required_confirmations: number;
  expires_at: string;
  created_at: string;
  confirmed_at: string | null;
}

export function AdminBtcPage() {
  const [rows, setRows] = useState<BtcRow[]>([]);
  const [filter, setFilter] = useState<'pending' | 'underpaid' | 'confirmed' | 'all'>('pending');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async (status: string) => {
    setLoading(true);
    const qs = status === 'all' ? '' : `?status=${status}`;
    const res = await adminRequest<{ invoices?: BtcRow[] }>(`btc/invoices${qs}`);
    if (res.success) {
      setRows(res.data?.invoices || []);
    } else {
      setNotice({
        type: 'error',
        text: res.error?.message || `Failed to load invoices (HTTP ${res.status}).`,
      });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load(filter);
  }, [filter, load]);

  async function confirmInvoice(id: string) {
    if (
      !window.confirm(
        'Manually approve this invoice and activate the user plan? Only do this after verifying payment on-chain.'
      )
    ) {
      return;
    }
    setBusy(id);
    setNotice(null);
    const res = await adminRequest<{ invoice: BtcRow }>(
      `btc/invoices/${encodeURIComponent(id)}/confirm`,
      { method: 'POST' }
    );
    if (res.success && res.data?.invoice) {
      const inv = res.data.invoice;
      setRows((rs) => rs.map((r) => (r.id === id ? inv : r)));
      setNotice({
        type: 'success',
        text: `Invoice ${inv.number} confirmed — plan activated.`,
      });
    } else {
      setNotice({ type: 'error', text: res.error?.message || 'Confirm failed.' });
    }
    setBusy(null);
  }

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 flex items-center justify-center shrink-0">
          <Bitcoin className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">BTC Payments</h1>
          <p className="text-xs text-[#71717A]">
            Review pending and underpaid invoices, verify on mempool.space, and approve manually.
          </p>
        </div>
        <button
          type="button"
          onClick={() => load(filter)}
          className="ml-auto w-9 h-9 rounded-xl flex items-center justify-center bg-white border border-[#E4E6EB] text-[#71717A] hover:text-[#0A0A0C]"
          aria-label="Refresh BTC invoices"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="inline-flex items-center gap-1 bg-white border border-[#E4E6EB] rounded-full p-1">
        {(['pending', 'underpaid', 'confirmed', 'all'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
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

      <div className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
        {loading ? (
          <div className="p-8 flex items-center justify-center gap-2 text-sm text-[#71717A]">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading invoices…
          </div>
        ) : rows.length === 0 ? (
          <p className="p-8 text-sm text-[#71717A] text-center">No invoices in this state.</p>
        ) : (
          <ul className="divide-y divide-[#F1F3F6]">
            {rows.map((r) => (
              <li key={r.id} className="px-4 py-3.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-mono text-xs font-bold text-[#0A0A0C]">{r.number}</span>
                  <span className="font-bold text-sm text-[#0A0A0C]">₿ {r.btc_amount}</span>
                  <span className="text-xs text-[#71717A]">${r.usd_amount}</span>
                  <span className="text-xs text-[#71717A]">
                    {r.received_sats > 0
                      ? `received ${r.received_sats.toLocaleString()} sats`
                      : 'nothing received'}{' '}
                    · {r.confirmations}/{r.required_confirmations} conf
                  </span>
                  <span className="ml-auto text-[10px] font-bold uppercase tracking-wide bg-amber-100 text-amber-800 px-2.5 py-0.5 rounded-full">
                    {r.status}
                  </span>
                </div>
                {r.txid && (
                  <a
                    href={`https://mempool.space/tx/${r.txid}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-mono text-[#3d8fa0] hover:underline break-all"
                  >
                    {r.txid.slice(0, 24)}… <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                )}
                {(r.status === 'pending' ||
                  r.status === 'confirming' ||
                  r.status === 'underpaid') && (
                  <div className="mt-2.5">
                    <button
                      type="button"
                      onClick={() => confirmInvoice(r.id)}
                      disabled={busy === r.id}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {busy === r.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      Approve manually
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

interface InvoiceRow {
  id: string;
  number?: string | null;
  amount?: number | null;
  usd_amount?: number | null;
  currency?: string | null;
  status?: string | null;
  txid?: string | null;
  period?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  created_at?: string | null;
  createdAt?: string | null;
}

function invoiceStatusBadge(status: string): string {
  switch (status.toLowerCase()) {
    case 'paid':
    case 'confirmed':
    case 'complete':
    case 'completed':
      return 'text-emerald-700 bg-emerald-50 border border-emerald-200';
    case 'pending':
    case 'confirming':
      return 'text-amber-800 bg-amber-100';
    case 'expired':
    case 'failed':
    case 'underpaid':
      return 'text-red-700 bg-red-50 border border-red-200';
    default:
      return 'text-[#71717A] bg-[#F1F3F6]';
  }
}

function formatInvoiceAmount(inv: InvoiceRow): string {
  const amount = inv.amount ?? inv.usd_amount;
  if (amount == null) return '—';
  const cur = (inv.currency || 'USD').toUpperCase();
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${String(amount)} ${cur}`;
  return `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${cur}`;
}

function formatInvoicePeriod(inv: InvoiceRow): string {
  if (inv.period) return inv.period;
  if (inv.period_start || inv.period_end) {
    const s = parseBackendDate(inv.period_start)?.toLocaleDateString() || '—';
    const e = parseBackendDate(inv.period_end)?.toLocaleDateString() || '—';
    return `${s} → ${e}`;
  }
  return '—';
}

export function AdminInvoicesPage() {
  const [rows, setRows] = useState<InvoiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    const res = await adminRequest<{ invoices?: InvoiceRow[] }>('invoices?limit=100');
    if (res.success) {
      setRows(res.data?.invoices || []);
    } else {
      setNotice(res.error?.message || `Failed to load invoices (HTTP ${res.status}).`);
      setRows([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 rounded-xl bg-[#5baab8]/15 text-[#4a99a7] flex items-center justify-center shrink-0">
          <Receipt className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0C] font-display">Invoices</h1>
          <p className="text-xs text-[#71717A] mt-0.5">Billing history across all accounts</p>
        </div>
        <button
          type="button"
          onClick={load}
          className="ml-auto flex items-center gap-2 text-sm font-medium text-[#0A0A0C] bg-white border border-[#E4E6EB] rounded-xl px-3.5 py-2 hover:bg-[#F1F3F6] transition-colors shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      {notice && (
        <p className="text-xs rounded-xl px-3.5 py-2.5 border bg-red-50 text-red-700 border-red-200">
          {notice}
        </p>
      )}

      {loading ? (
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 flex items-center justify-center gap-2 text-sm text-[#71717A]">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading invoices…
        </div>
      ) : rows.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center text-sm text-[#71717A]">
          No invoices yet.
        </div>
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {rows.map((inv) => {
              const dt = parseBackendDate(inv.created_at ?? inv.createdAt);
              return (
                <div key={inv.id} className="bg-white rounded-xl border border-[#E4E6EB] p-4">
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="font-mono text-xs font-bold text-[#0A0A0C]">
                      {inv.number || inv.id.slice(0, 8)}
                    </span>
                    <span
                      className={`ml-auto text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${invoiceStatusBadge(
                        inv.status || ''
                      )}`}
                    >
                      {inv.status || '—'}
                    </span>
                  </div>
                  <p className="text-sm font-bold text-[#0A0A0C]">{formatInvoiceAmount(inv)}</p>
                  {inv.txid && (
                    <p className="font-mono text-[11px] text-[#71717A] mt-1 truncate" title={inv.txid}>
                      {inv.txid.slice(0, 16)}…
                    </p>
                  )}
                  <p className="text-[11px] text-[#71717A] mt-1">
                    {formatInvoicePeriod(inv)} · {dt ? dt.toLocaleDateString() : '—'}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-[#E4E6EB] bg-[#F8F9FB]">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Number
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Amount
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Status
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Txid
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Period
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-[#71717A] uppercase">
                      Created
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((inv) => {
                    const dt = parseBackendDate(inv.created_at ?? inv.createdAt);
                    return (
                      <tr
                        key={inv.id}
                        className="border-b border-[#F1F3F6] last:border-0 hover:bg-[#F8F9FB] transition-colors"
                      >
                        <td className="px-4 py-3 font-mono text-xs text-[#0A0A0C]">
                          {inv.number || inv.id.slice(0, 8)}
                        </td>
                        <td className="px-4 py-3 text-sm font-semibold text-[#0A0A0C] whitespace-nowrap">
                          {formatInvoiceAmount(inv)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`text-xs font-medium px-2.5 py-0.5 rounded-full capitalize ${invoiceStatusBadge(
                              inv.status || ''
                            )}`}
                          >
                            {inv.status || '—'}
                          </span>
                        </td>
                        <td
                          className="px-4 py-3 font-mono text-xs text-[#71717A]"
                          title={inv.txid || undefined}
                        >
                          {inv.txid ? `${inv.txid.slice(0, 12)}…` : '—'}
                        </td>
                        <td className="px-4 py-3 text-sm text-[#71717A] whitespace-nowrap">
                          {formatInvoicePeriod(inv)}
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
