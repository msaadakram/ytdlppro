import crypto from 'node:crypto';
import { ObjectId } from '../../db/index.js';
import { config } from '../../config/index.js';
import { getPlan } from '../../config/billing.js';
import { Errors } from '../../utils/HttpError.js';
import { notifyPlanChanged } from '../../core/notify.js';
import logger from '../../utils/logger.js';

/**
 * Bitcoin payment engine (primary billing rail).
 *
 * Model — single shared receiving address, exact-amount invoices:
 *  1. `createInvoice` prices the plan in USD, converts at the live BTC rate,
 *     and adds a random 0–99999 sat fingerprint so every invoice has a UNIQUE
 *     exact satoshi amount. The user pays exactly that amount inside a
 *     payment window (default 30 min).
 *  2. `refreshInvoice` scans mempool.space for outputs to our address and
 *     matches by exact amount + time window. 0-conf → `confirming`,
 *     ≥N confirmations → `confirmed` (plan activated automatically).
 *  3. Underpayments → `underpaid` (admin resolves / manual confirm).
 *     Expiry never deletes history; late payments still credit on next check.
 *
 * No API keys, no KYC, no subscriptions — renewal is manual (new invoice).
 */

const MEMPOOL = 'https://mempool.space/api';
const DUST_SATS = 1000;

const rateCache = { usd: 0, at: 0, source: null };
const scanCache = { at: 0, addr: null, txs: [] };
const SCAN_TTL_MS = 20_000;

function rateCacheMs() {
  return (config.btcRateCacheSec || 60) * 1000;
}

export function satsToBtc(sats) {
  return (Number(sats) / 1e8).toFixed(8).replace(/\.?0+$/, '') || '0';
}

export function invoicePeriodDays(period) {
  return period === 'year' ? 365 : 30;
}

export const PAID_PLANS = ['starter', 'pro'];

export function invoiceUsd(planId = 'pro', period = 'month') {
  const monthly = getPlan(planId).price || 0;
  if (!(monthly > 0)) throw Errors.BadRequest('Plan is not purchasable');
  return period === 'year' ? monthly * 10 : monthly;
}

/** Live BTC→USD rate with 60s cache and a fallback provider. Throws 503 when unavailable. */
export async function getBtcUsdRate() {
  const now = Date.now();
  if (rateCache.usd > 0 && now - rateCache.at < rateCacheMs()) {
    return { usd: rateCache.usd, source: rateCache.source, cached: true };
  }
  // 1) mempool.space (free, no key) — short timeout so invoice creation
  // never blocks long enough to trip the serverless proxy (50s → 502).
  try {
    const res = await fetch(`${MEMPOOL}/v1/prices`, { signal: AbortSignal.timeout(6000) });
    const body = await res.json().catch(() => ({}));
    if (res.ok && Number(body?.USD) > 0) {
      rateCache.usd = Number(body.USD);
      rateCache.at = Date.now();
      rateCache.source = 'mempool.space';
      return { usd: rateCache.usd, source: rateCache.source, cached: false };
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'btc rate: mempool.space failed');
  }
  // 2) CoinGecko fallback
  try {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd',
      { signal: AbortSignal.timeout(6000) },
    );
    const body = await res.json().catch(() => ({}));
    if (res.ok && Number(body?.bitcoin?.usd) > 0) {
      rateCache.usd = Number(body.bitcoin.usd);
      rateCache.at = Date.now();
      rateCache.source = 'coingecko';
      return { usd: rateCache.usd, source: rateCache.source, cached: false };
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'btc rate: coingecko failed');
  }
  if (rateCache.usd > 0) {
    logger.warn('btc rate: using stale cached rate');
    return { usd: rateCache.usd, source: rateCache.source, cached: true, stale: true };
  }
  throw Errors.ServiceUnavailable('BTC price is unavailable right now. Try again shortly.');
}

async function fetchJson(url, timeoutMs = 6000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Confirmed + mempool txs touching our address (shared 20s throttle). */
export async function scanAddressTxs(address) {
  const now = Date.now();
  if (scanCache.addr === address && now - scanCache.at < SCAN_TTL_MS && scanCache.txs.length) {
    return scanCache.txs;
  }
  const [confirmed, mempool, confirmedNext] = await Promise.all([
    fetchJson(`${MEMPOOL}/address/${address}/txs`).catch(() => []),
    fetchJson(`${MEMPOOL}/address/${address}/txs/mempool`).catch(() => []),
    // Second confirmed page (best-effort pagination — first page alone can
    // miss the payment on a hot shared address).
    fetchJson(`${MEMPOOL}/address/${address}/txs/chain/0`).catch(() => []),
  ]);
  const txs = [
    ...(Array.isArray(mempool) ? mempool : []),
    ...(Array.isArray(confirmed) ? confirmed : []),
    ...(Array.isArray(confirmedNext) ? confirmedNext : []),
  ];
  scanCache.at = now;
  scanCache.addr = address;
  scanCache.txs = txs;
  return txs;
}

export async function tipHeight() {
  try {
    const h = await fetchJson(`${MEMPOOL}/blocks/tip/height`, 8000);
    return Number(h) || 0;
  } catch {
    return 0;
  }
}

function outputsToAddress(tx, address) {
  let sum = 0;
  for (const vout of tx?.vout || []) {
    if (vout?.scriptpubkey_address === address && Number.isFinite(vout?.value)) sum += vout.value;
  }
  return sum;
}

function txSeenSec(tx) {
  if (tx?.status?.confirmed && tx.status.block_time) return tx.status.block_time;
  return Math.floor(Date.now() / 1000);
}

async function confirmationsOf(tx) {
  if (!tx?.status?.confirmed) return 0;
  const tip = await tipHeight();
  const h = tx.status.block_height || 0;
  // Unknown tip height (explorer outage) must NEVER read as confirmed —
  // Fail closed so a 0-conf tx can't activate a plan during an outage.
  if (!tip || !h) return 0;
  return Math.max(1, tip - h + 1);
}

function invoiceNumber() {
  return `BTC-${Date.now().toString(36).toUpperCase()}${crypto.randomInt(0, 1296).toString(36).toUpperCase().padStart(2, '0')}`;
}

/**
 * Create (or reuse) a pending invoice. Fast-path first so the common
 * switch-plan flow never trips the serverless proxy (50s → HTTP 502):
 *  - live pending with SAME plan/period → return immediately (no chain scan).
 *  - live pending with DIFFERENT plan/period → cancel inline, then issue new.
 * Only actionable invoices (pending past-expiry, confirming, underpaid) are
 * settled synchronously (parallel, capped, shared scan cache). Expired history
 * is settled in the background so creation stays <10s even when mempool is slow.
 * A late payment still credits on the next poll/pending check.
 */
export async function createInvoice(db, user, planId = 'pro', period = 'month') {
  if (!PAID_PLANS.includes(planId)) throw Errors.BadRequest('Plan is not purchasable');
  const col = db.collection('btc_invoices');
  const t0 = Date.now();

  // 1) Fast-path: is there a live pending invoice?
  let live = await col.findOne({ user_id: user._id, status: 'pending', expires_at: { $gt: new Date() } });
  if (live) {
    if (live.plan === planId && live.period === period) {
      // Same selection — return instantly. The 12s poller refreshes chain state.
      return live;
    }
    // Mismatched — user switched plan/period (e.g. $3 monthly → $9).
    // Cancel inline so a single POST replaces the invoice (no 2-request race).
    await col.updateOne({ _id: live._id, status: 'pending' }, { $set: { status: 'cancelled' } });
    logger.info({ userId: user._id.toString(), cancelled: live.number, want: `${planId}/${period}` }, 'btc: switch cancelled mismatched pending');
    live = null;
  }

  // 2) Settle actionable invoices synchronously (capped, parallel).
  // Pending past-expiry + confirming + underpaid can still become confirmed —
  // check them now so a paid user isn't asked to pay twice. Expired history
  // is handled in the background below.
  const actionable = await col
    .find({ user_id: user._id, status: { $in: ['pending', 'confirming', 'underpaid'] } })
    .sort({ created_at: -1 })
    .limit(10)
    .toArray();
  if (actionable.length) {
    const settled = await Promise.allSettled(actionable.map((o) => refreshInvoice(db, o)));
    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value?.status === 'confirmed') return r.value;
      if (r.status === 'rejected') {
        logger.warn({ err: r.reason?.message }, 'btc: settle check failed');
      }
    }
    // A parallel switch may have created a live pending while we scanned.
    const raced = await col.findOne({ user_id: user._id, status: 'pending', expires_at: { $gt: new Date() } });
    if (raced) {
      if (raced.plan === planId && raced.period === period) return raced;
      await col.updateOne({ _id: raced._id, status: 'pending' }, { $set: { status: 'cancelled' } });
    }
  }

  // 3) Settle recent expired history in the background (never blocks the proxy).
  // Late payments to a recently-expired invoice still auto-confirm here.
  setImmediate(() => {
    col.find({ user_id: user._id, status: 'expired', created_at: { $gte: new Date(Date.now() - 7 * 864e5) } })
      .sort({ created_at: -1 }).limit(10).toArray()
      .then((rows) => Promise.allSettled(rows.map((o) => refreshInvoice(db, o).catch(() => null))))
      .catch(() => {});
  });

  const usd = invoiceUsd(planId, period);
  const { usd: rate } = await getBtcUsdRate();
  const baseSats = Math.round((usd / rate) * 1e8);
  const fingerprint = crypto.randomInt(0, 100000); // 5-digit: unique exact amount per invoice
  const sats = baseSats + fingerprint;
  if (sats < DUST_SATS * 2) throw Errors.Internal('BTC amount below relay minimum');

  const now = new Date();
  const doc = {
    user_id: user._id,
    number: invoiceNumber(),
    // NOTE: a partial unique index (user_id + pending status) backs this;
    // a duplicate-key error below means a parallel request won the race.
    plan: planId,
    period,
    usd_amount: usd,
    rate_usd: rate,
    sats,
    btc_amount: satsToBtc(sats),
    address: config.btcAddress,
    status: 'pending',
    txid: null,
    received_sats: 0,
    confirmations: 0,
    expires_at: new Date(now.getTime() + config.btcInvoiceMinutes * 60 * 1000),
    created_at: now,
    last_checked_at: null,
    confirmed_at: null,
  };
  try {
    await col.insertOne(doc);
  } catch (err) {
    // Parallel double-submit: the other request's pending invoice won.
    // Return it only if it matches; otherwise cancel it and retry once so the
    // user never gets stuck with the wrong plan after a 502 retry.
    if (err?.code === 11000) {
      const winner = await col.findOne({ user_id: user._id, status: 'pending', expires_at: { $gt: new Date() } });
      if (winner) {
        if (winner.plan === planId && winner.period === period) return winner;
        await col.updateOne({ _id: winner._id, status: 'pending' }, { $set: { status: 'cancelled' } });
        try {
          const retryNow = new Date();
          // Regenerate the fingerprint so the retry carries a NEW unique
          // exact amount (reusing sats would collide with the race winner).
          const retryFingerprint = crypto.randomInt(0, 100000);
          const retrySats = baseSats + retryFingerprint;
          const retryDoc = {
            user_id: user._id,
            number: invoiceNumber(),
            plan: planId,
            period,
            usd_amount: usd,
            rate_usd: rate,
            sats: retrySats,
            btc_amount: satsToBtc(retrySats),
            address: config.btcAddress,
            status: 'pending',
            txid: null,
            received_sats: 0,
            confirmations: 0,
            expires_at: new Date(retryNow.getTime() + config.btcInvoiceMinutes * 60 * 1000),
            created_at: retryNow,
            last_checked_at: null,
            confirmed_at: null,
          };
          await col.insertOne(retryDoc);
          return retryDoc;
        } catch (retryErr) {
          if (retryErr?.code === 11000) {
            const winner2 = await col.findOne({ user_id: user._id, status: 'pending', expires_at: { $gt: new Date() } });
            if (winner2) return winner2;
          }
          throw retryErr;
        }
      }
    }
    throw err;
  }
  logger.info({ userId: user._id.toString(), number: doc.number, sats, usd, ms: Date.now() - t0 }, 'btc: invoice created');
  return doc;
}

/**
 * Atomic plan/period switch: cancel the live pending (if mismatched) and issue
 * the newly selected invoice in ONE backend call. The frontend should prefer
 * this over cancel+create (two round trips = double chain scans = 502 risk).
 * Confirming/underpaid invoices are LOCKED (funds may already be on the way) —
 * switching there throws 400 so the user waits or contacts support.
 */
export async function switchInvoice(db, user, planId = 'pro', period = 'month') {
  if (!PAID_PLANS.includes(planId)) throw Errors.BadRequest('Plan is not purchasable');
  const col = db.collection('btc_invoices');
  const live = await col.findOne({ user_id: user._id, status: { $in: ['pending', 'confirming', 'underpaid'] } }, { sort: { created_at: -1 } });
  if (live && (live.status === 'confirming' || live.status === 'underpaid')) {
    // Refresh once so the error reflects live chain state, then lock.
    const fresh = await refreshInvoice(db, live).catch(() => live);
    if (fresh.status === 'confirming' || fresh.status === 'underpaid') {
      throw Errors.BadRequest(`Payment already detected (${fresh.status}). Wait for confirmation or contact support — switching now could strand funds.`);
    }
  }
  // createInvoice handles fast-path reuse + inline cancel + capped settle.
  return createInvoice(db, user, planId, period);
}

/**
 * Re-scan the chain for this invoice and advance its status.
 * Late payments confirm even after expiry; history is never deleted.
 */
export async function refreshInvoice(db, inv) {
  if (!inv || inv.status === 'confirmed' || inv.status === 'cancelled') return inv;
  const col = db.collection('btc_invoices');
  const now = new Date();

  let txs = [];
  try {
    txs = await scanAddressTxs(inv.address);
  } catch (err) {
    logger.warn({ err: err.message, invoiceId: inv._id.toString() }, 'btc: chain scan failed');
  }

  // Time-bounded claimed set (7d): old txs can't match new invoices anyway
  // (time filter below), so history growth never slows the scan.
  const claimed = new Set(
    (await col.find({ txid: { $ne: null }, created_at: { $gte: new Date(now.getTime() - 7 * 864e5) } }).project({ txid: 1 }).toArray())
      .map((d) => d.txid)
      .filter(Boolean),
  );
  if (inv.txid) claimed.delete(inv.txid);

  const createdSec = Math.floor(new Date(inv.created_at).getTime() / 1000) - 120;
  // Exact-amount match first: every invoice carries a unique fingerprint, so
  // only the true payment confirms. Anything else (another invoice's
  // payment, donation, overpayment) must never hijack this invoice.
  let exact = null;
  let partial = null;
  for (const tx of txs) {
    const txid = tx?.txid;
    if (!txid || claimed.has(txid)) continue;
    const value = outputsToAddress(tx, inv.address);
    if (value < DUST_SATS) continue;
    if (txSeenSec(tx) < createdSec) continue;
    if (value === inv.sats) {
      if (!exact || txSeenSec(tx) < txSeenSec(exact.tx)) exact = { tx, value, txid };
    } else if (!partial || value > partial.value) {
      partial = { tx, value, txid };
    }
  }
  const update = { last_checked_at: now };
  if (exact) {
    const conf = await confirmationsOf(exact.tx);
    update.txid = exact.txid;
    update.received_sats = exact.value;
    update.confirmations = conf;
    if (conf >= (config.btcRequiredConfirmations || 1)) {
      return confirmInvoice(db, inv._id, update);
    }
    update.status = 'confirming';
  } else if (partial) {
    // Underpaid ONLY for a time-correlated near-miss (≥50% of invoice amount
    // seen within 2h of invoice creation). Anything else is unrelated traffic
    // (donations, another invoice's payment) and must not hijack this invoice
    // or lock the switch flow — never claim a foreign txid.
    const createdMs = new Date(inv.created_at).getTime();
    const seenMs = txSeenSec(partial.tx) * 1000;
    const timeCorrelated = seenMs >= createdMs - 120_000 && seenMs - createdMs <= 2 * 3600_000;
    if (partial.value >= inv.sats * 0.5 && timeCorrelated) {
      update.txid = partial.txid;
      update.received_sats = partial.value;
      update.confirmations = 0;
      update.status = 'underpaid';
    } else {
      update.received_sats = partial.value;
      update.confirmations = 0;
      // txid deliberately left unset (null) — do not claim foreign funds.
      if (now > new Date(inv.expires_at) && inv.status === 'pending') {
        update.status = 'expired';
      }
    }
  } else if (now > new Date(inv.expires_at) && inv.status === 'pending') {
    update.status = 'expired';
  }
  // Escalation: a confirming/underpaid invoice stuck >24h past expiry can
  // never confirm (funds never arrived) — expire it so the switch lock clears.
  const effectiveStatus = update.status || inv.status;
  if ((effectiveStatus === 'confirming' || effectiveStatus === 'underpaid')
    && now.getTime() - new Date(inv.expires_at).getTime() > 24 * 3600_000) {
    update.status = 'expired';
  }
  await col.updateOne({ _id: inv._id }, { $set: update });
  return { ...inv, ...update };
}

/**
 * Mark confirmed + activate/extend Pro + mirror into invoice history.
 * Idempotent — confirming twice is a no-op.
 */
export async function confirmInvoice(db, invoiceId, extra = {}) {
  const col = db.collection('btc_invoices');
  const inv = await col.findOne({ _id: new ObjectId(invoiceId) });
  if (!inv) throw Errors.NotFound('Invoice not found');
  if (inv.status === 'confirmed') return inv;

  const now = new Date();
  // Atomic guard: concurrent refreshes/admin confirms race here. Only the
  // winner flips pending→confirmed; losers get the already-confirmed doc.
  // (mongodb v6+ returns the document directly, or null on no match.)
  const won = await col.findOneAndUpdate(
    { _id: inv._id, status: { $ne: 'confirmed' } },
    { $set: { ...extra, status: 'confirmed', confirmed_at: now } },
    { returnDocument: 'after' },
  );
  if (!won) return col.findOne({ _id: inv._id });

  const user = await db.collection('users').findOne({ _id: inv.user_id });
  if (user) {
    // Idempotent re-check: a concurrent confirm may have already activated
    // this exact plan window — extending twice would double-grant time.
    const freshInv = await col.findOne({ _id: inv._id });
    if (freshInv && freshInv.status === 'confirmed' && freshInv.confirmed_at
      && now.getTime() - new Date(freshInv.confirmed_at).getTime() > 5000
      && user.plan === inv.plan && user.plan_expires_at
      && new Date(user.plan_expires_at) > now) {
      return freshInv; // already activated by the race winner
    }
    const days = invoicePeriodDays(inv.period);
    const cur = user.plan_expires_at ? new Date(user.plan_expires_at) : now;
    const base = cur > now ? cur : now;
    const plan_expires_at = new Date(base.getTime() + days * 864e5);
    // No multi-doc transaction (needs a replica set) — each write is
    // idempotent (keyed by _id / btc_invoice_id) so a crash mid-way is
    // repaired by the next refresh/retry.
    try {
      await db.collection('users').updateOne(
        { _id: user._id },
        { $set: { plan: inv.plan, plan_expires_at, updated_at: now } },
      );
      notifyPlanChanged(inv.user_id.toString(), inv.plan).catch(() => {});
      await db.collection('invoices').updateOne(
        { btc_invoice_id: inv._id },
        {
          $set: {
            user_id: inv.user_id,
            number: inv.number,
            amount: inv.usd_amount,
            currency: 'BTC',
            btc_amount: inv.btc_amount,
            sats: inv.sats,
            status: 'Paid',
            txid: extra.txid || inv.txid || null,
            period_start: now,
            period_end: plan_expires_at,
          },
          $setOnInsert: { created_at: now },
        },
        { upsert: true },
      );
      logger.info({ userId: user._id.toString(), number: inv.number }, 'btc: plan activated');
    } catch (err) {
      // Invoice is already marked confirmed above; a failed plan write must
      // be loud (admin can re-confirm — idempotent) rather than silent.
      logger.error({ err: err.message, invoiceId: inv._id.toString() }, 'btc: plan activation write failed after confirm');
      throw err;
    }
  }
  return col.findOne({ _id: inv._id });
}

/** Expire stale pending invoices (history kept; late payments still credit on next check). */
export async function expireStaleInvoices(db) {
  try {
    const res = await db.collection('btc_invoices').updateMany(
      { status: 'pending', expires_at: { $lte: new Date() } },
      { $set: { status: 'expired' } },
    );
    if (res.modifiedCount) logger.info({ expired: res.modifiedCount }, 'btc: invoices expired');
    return res.modifiedCount || 0;
  } catch (err) {
    logger.warn({ err: err.message }, 'btc: expiry sweep failed');
    return 0;
  }
}
