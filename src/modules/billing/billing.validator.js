import { z } from 'zod';

/** Manual fallback plan toggle (downgrade only — upgrades go through BTC). */
export const setPlanSchema = z.object({
  plan: z.enum(['free', 'pro']),
});

/** BTC invoice creation — monthly or annual Pro. */
export const btcInvoiceSchema = z.object({
  period: z.enum(['month', 'year']).optional().default('month'),
});
