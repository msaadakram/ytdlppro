import { Router } from 'express';
import {
  getPlanState,
  getQuota,
  listInvoices,
  createCheckout,
  createPortal,
  setPlan,
} from './billing.controller.js';
import {
  getBtcRate,
  createBtcInvoice,
  switchBtcInvoice,
  getPendingBtcInvoice,
  getBtcInvoice,
  cancelBtcInvoice,
} from './btc.controller.js';
import { setPlanSchema, btcInvoiceSchema } from './billing.validator.js';
import { validate } from '../../middlewares/validate.js';
import { requireUser } from '../../middlewares/userAuth.js';
import { infoLimiter } from '../../middlewares/rateLimit.js';

const router = Router();

router.get('/plan', requireUser, getPlanState);
router.get('/quota', requireUser, getQuota);
router.patch('/plan', requireUser, validate(setPlanSchema), setPlan);
router.get('/invoices', requireUser, listInvoices);
router.post('/checkout', requireUser, createCheckout);
router.post('/portal', requireUser, createPortal);

// Bitcoin rail (primary)
router.get('/btc/rate', getBtcRate);
router.post('/btc/invoice', requireUser, infoLimiter, validate(btcInvoiceSchema), createBtcInvoice);
// Atomic switch must come BEFORE /btc/invoice/:id so "switch" is never parsed as an id.
router.post('/btc/invoice/switch', requireUser, infoLimiter, validate(btcInvoiceSchema), switchBtcInvoice);
router.get('/btc/pending', requireUser, getPendingBtcInvoice);
router.get('/btc/invoice/:id', requireUser, getBtcInvoice);
router.post('/btc/invoice/:id/cancel', requireUser, cancelBtcInvoice);

export default router;
