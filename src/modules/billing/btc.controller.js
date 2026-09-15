import { getDb, ObjectId } from '../../db/index.js';
import { config } from '../../config/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';
import {
  getBtcUsdRate,
  createInvoice,
  switchInvoice,
  refreshInvoice,
  confirmInvoice,
  satsToBtc,
  invoiceUsd,
} from './btc.js';

export function publicBtcInvoice(inv) {
  return {
    id: inv._id.toString(),
    number: inv.number,
    plan: inv.plan,
    period: inv.period,
    usd_amount: inv.usd_amount,
    btc_amount: inv.btc_amount || satsToBtc(inv.sats),
    sats: inv.sats,
    address: inv.address,
    status: inv.status,
    txid: inv.txid || null,
    received_sats: inv.received_sats || 0,
    confirmations: inv.confirmations || 0,
    required_confirmations: config.btcRequiredConfirmations || 1,
    expires_at: inv.expires_at,
    created_at: inv.created_at,
    confirmed_at: inv.confirmed_at || null,
  };
}

function toObjectId(id) {
  try {
    return new ObjectId(id);
  } catch {
    throw Errors.BadRequest('Invalid invoice id');
  }
}

async function loadOwnedInvoice(db, userId, id) {
  const inv = await db.collection('btc_invoices').findOne({ _id: toObjectId(id) });
  if (!inv || inv.user_id.toString() !== userId) throw Errors.NotFound('Invoice not found');
  return inv;
}

/** GET /api/billing/btc/rate — public live rate for price display. */
export const getBtcRate = wrapAsync(async (_req, res) => {
  const { usd, source, cached } = await getBtcUsdRate();
  res.json({
    success: true,
    data: {
      usd_per_btc: usd,
      source: source || null,
      cached: Boolean(cached),
      address: config.btcAddress,
      invoice_minutes: config.btcInvoiceMinutes,
      required_confirmations: config.btcRequiredConfirmations,
    },
  });
});

/**
 * POST /api/billing/btc/invoice { plan?: 'starter'|'pro', period?: 'month'|'year' }
 * Creates (or reuses) a pending invoice. Settles open invoices first so a
 * late payment credits instead of letting the user pay twice.
 */
export const createBtcInvoice = wrapAsync(async (req, res) => {
  const db = getDb();
  const { plan, period } = req.validated;
  const user = await db.collection('users').findOne({ _id: new ObjectId(req.user.id) });
  if (!user) throw Errors.Unauthorized('Authentication required');
  const inv = await createInvoice(db, user, plan, period);
  res.status(201).json({ success: true, data: { invoice: publicBtcInvoice(inv) } });
});

/** POST /api/billing/btc/invoice/switch — atomic plan/period switch (one call, no 502 stacking). */
export const switchBtcInvoice = wrapAsync(async (req, res) => {
  const db = getDb();
  const { plan, period } = req.validated;
  const user = await db.collection('users').findOne({ _id: new ObjectId(req.user.id) });
  if (!user) throw Errors.Unauthorized('Authentication required');
  const inv = await switchInvoice(db, user, plan, period);
  res.status(201).json({ success: true, data: { invoice: publicBtcInvoice(inv) } });
});

/** GET /api/billing/btc/pending — resume the user's active invoice, if any. */
export const getPendingBtcInvoice = wrapAsync(async (req, res) => {
  const db = getDb();
  const inv = await db.collection('btc_invoices').findOne({
    user_id: new ObjectId(req.user.id),
    status: { $in: ['pending', 'confirming', 'underpaid'] },
  }, { sort: { created_at: -1 } });
  const fresh = inv ? await refreshInvoice(db, inv).catch(() => inv) : null;
  res.json({ success: true, data: { invoice: fresh ? publicBtcInvoice(fresh) : null } });
});

/** GET /api/billing/btc/invoice/:id — live status (re-scans the chain). */
export const getBtcInvoice = wrapAsync(async (req, res) => {
  const db = getDb();
  const inv = await loadOwnedInvoice(db, req.user.id, req.params.id);
  const fresh = await refreshInvoice(db, inv).catch(() => inv);
  res.json({ success: true, data: { invoice: publicBtcInvoice(fresh) } });
});

/** POST /api/billing/btc/invoice/:id/cancel — cancel a pending invoice. */
export const cancelBtcInvoice = wrapAsync(async (req, res) => {
  const db = getDb();
  const inv = await loadOwnedInvoice(db, req.user.id, req.params.id);
  if (inv.status !== 'pending') throw Errors.BadRequest(`Only pending invoices can be cancelled (status: ${inv.status})`);
  await db.collection('btc_invoices').updateOne({ _id: inv._id }, { $set: { status: 'cancelled' } });
  const updated = await db.collection('btc_invoices').findOne({ _id: inv._id });
  res.json({ success: true, data: { invoice: publicBtcInvoice(updated) } });
});

/** GET /api/admin/btc/invoices — recent BTC invoices (disputes, underpayments). */
export const adminListBtcInvoices = wrapAsync(async (req, res) => {
  const db = getDb();
  const status = typeof req.query.status === 'string' ? req.query.status : null;
  const limit = Math.min(Math.max(parseInt(req.query.limit || '50', 10) || 50, 1), 100);
  const q = status ? { status } : {};
  const rows = await db.collection('btc_invoices').find(q).sort({ created_at: -1 }).limit(limit).toArray();
  res.json({ success: true, data: { invoices: rows.map(publicBtcInvoice) } });
});

/** POST /api/admin/btc/invoices/:id/confirm — manually approve (underpaid/disputed). Activates Pro. */
export const adminConfirmBtcInvoice = wrapAsync(async (req, res) => {
  const db = getDb();
  const inv = await confirmInvoice(db, toObjectId(req.params.id));
  res.json({ success: true, data: { invoice: publicBtcInvoice(inv) } });
});

export { invoiceUsd };
