import { Router } from 'express';
import { login, logout, getMe, changePassword } from './admin.controller.js';
import { listCookies, getCookie, upsertCookie, deleteCookie, testCookie } from './cookies.controller.js';
import { testMail } from './mail.controller.js';
import { adminListBtcInvoices, adminConfirmBtcInvoice } from '../billing/btc.controller.js';
import {
  listContactMessages,
  getContactMessage,
  markContactReplied,
  deleteContactMessage,
  listNewsletterSubscribers,
} from '../contact/contact.controller.js';
import { loginSchema, changePasswordSchema, cookieSchema, mailTestSchema, repliedSchema } from './admin.validator.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth } from '../../middlewares/auth.js';
import { infoLimiter } from '../../middlewares/rateLimit.js';

const router = Router();

// Auth
router.post('/login', infoLimiter, validate(loginSchema), login);
router.post('/logout', requireAuth, logout);
router.get('/me', requireAuth, getMe);
router.post('/change-password', requireAuth, validate(changePasswordSchema), changePassword);

// Mail deliverability probe (returns Resend's exact result for diagnosis)
router.post('/mail/test', requireAuth, infoLimiter, validate(mailTestSchema), testMail);

// BTC invoices (disputes, underpayments, manual approval)
router.get('/btc/invoices', requireAuth, adminListBtcInvoices);
router.post('/btc/invoices/:id/confirm', requireAuth, infoLimiter, adminConfirmBtcInvoice);

// Contact inbox + newsletter subscribers
router.get('/contact/messages', requireAuth, listContactMessages);
router.get('/contact/messages/:id', requireAuth, getContactMessage);
router.post('/contact/messages/:id/replied', requireAuth, validate(repliedSchema), markContactReplied);
router.delete('/contact/messages/:id', requireAuth, deleteContactMessage);
router.get('/contact/newsletter/subscribers', requireAuth, listNewsletterSubscribers);

// Cookies
router.get('/cookies', requireAuth, listCookies);
router.get('/cookies/:platform', requireAuth, getCookie);
router.post('/cookies', requireAuth, validate(cookieSchema), upsertCookie);
router.delete('/cookies/:platform', requireAuth, deleteCookie);
router.get('/cookies/:platform/test', requireAuth, testCookie);

export default router;
