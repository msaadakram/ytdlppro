import { z } from 'zod';

/** Manual plan control (downgrade to free only — paid tiers go through BTC). */
export const setPlanSchema = z.object({
  plan: z.enum(['free', 'starter', 'pro']),
});

/** BTC invoice creation — Starter or Pro, monthly or annual. */
export const btcInvoiceSchema = z.object({
  plan: z.enum(['starter', 'pro']).optional().default('pro'),
  period: z.enum(['month', 'year']).optional().default('month'),
});
