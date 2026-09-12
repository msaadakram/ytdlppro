/**
 * Billing/plan configuration.
 *
 * Primary rail is BITCOIN (`BTC_ADDRESS`): the Pro plan is priced in USD and
 * paid in BTC at the live rate. Invoices carry an exact satoshi amount and
 * are auto-confirmed by matching on-chain payments (see
 * `src/modules/billing/btc.js`). Manual renewal — there are no subscriptions
 * or auto-charges on the BTC rail.
 *
 * Stripe code paths are LEGACY (kept for existing subscribers' webhooks).
 * Card checkout for new upgrades is disabled — `createCheckout` without
 * Stripe configured now errors toward BTC instead of granting free Pro, and
 * `setPlan` only allows downgrades to `free`.
 */

/**
 * Request quotas per plan.
 * - ratePerMinute: burst ceiling on info/download/audio/transcribe (per user).
 * - monthlyQuota: total metered requests per calendar month (all kinds).
 * Anonymous users are governed by the IP-based limiters instead.
 */
export const PLANS = Object.freeze({
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    interval: 'month',
    ratePerMinute: 10,
    monthlyQuota: 1000,
    features: [
      'Standard-definition video',
      'MP3 & M4A audio',
      'Core formats',
      'Standard processing speed',
      '200+ platforms',
      '10 requests/min',
      '1,000 requests/month',
    ],
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    price: 3,
    interval: 'month',
    ratePerMinute: 30,
    monthlyQuota: 5000,
    features: [
      'Everything in Free',
      'HD 1080p video',
      'Priority processing',
      'No ads',
      '200+ platforms',
      '30 requests/min',
      '5,000 requests/month',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 9,
    interval: 'month',
    ratePerMinute: 60,
    monthlyQuota: 20000,
    features: [
      'Everything in Starter',
      'Unlimited downloads',
      '4K Ultra HD video',
      'All formats incl. FLAC & WebP',
      'Priority processing',
      '200+ platforms',
      'Batch playlist downloads',
      'No ads',
      '60 requests/min',
      '20,000 requests/month',
    ],
  },
});

export function getPlan(planId) {
  return PLANS[planId] || PLANS.free;
}

export function isStripeConfigured() {
  return Boolean(
    process.env.STRIPE_SECRET_KEY && process.env.STRIPE_SECRET_KEY.trim(),
  );
}
