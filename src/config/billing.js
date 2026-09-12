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

export const PLANS = Object.freeze({
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    interval: 'month',
    features: [
      'Standard-definition video',
      'MP3 & M4A audio',
      'Core formats',
      'Standard processing speed',
      '200+ platforms',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 9,
    interval: 'month',
    features: [
      'Unlimited downloads',
      '4K Ultra HD video',
      'All formats incl. FLAC & WebP',
      'Priority processing',
      '200+ platforms',
      'Batch playlist downloads',
      'No ads',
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
