import { Router } from 'express';
import { login, logout, getMe, changePassword } from './admin.controller.js';
import { listCookies, getCookie, upsertCookie, deleteCookie, startCookieTest, getCookieTest } from './cookies.controller.js';
import { testMail } from './mail.controller.js';
import { adminListBtcInvoices, adminConfirmBtcInvoice } from '../billing/btc.controller.js';
import {
  adminListUsers,
  adminGetUser,
  adminUpdateUser,
  adminDeleteUser,
  adminResetPassword,
  revokeUserSessions,
} from './users.controller.js';
import {
  getSystem,
  runCleanupNow,
  pauseQueue,
  resumeQueue,
  listJobs,
  getJobDetail,
  deleteSingleJob,
  retryFailedJob,
  listAdminDownloads,
  deleteAdminDownload,
  clearJobs,
  listAudit,
  listInvoices,
} from './system.controller.js';
import { adminBroadcast, adminListBroadcasts } from './notices.controller.js';
import { testYoutubeAsUser, getYoutubeTest } from './test.controller.js';
import { adminOverview } from './stats.controller.js';
import {
  listContactMessages,
  getContactMessage,
  markContactReplied,
  deleteContactMessage,
  listNewsletterSubscribers,
} from '../contact/contact.controller.js';
import { loginSchema, changePasswordSchema, cookieSchema, mailTestSchema, repliedSchema, adminUserPatchSchema, broadcastSchema, testYoutubeSchema } from './admin.validator.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth } from '../../middlewares/auth.js';
import { infoLimiter, adminLoginLimiter } from '../../middlewares/rateLimit.js';

const router = Router();

// Auth
router.post('/login', adminLoginLimiter, validate(loginSchema), login);
router.post('/logout', requireAuth, logout);
router.get('/me', requireAuth, getMe);
router.post('/change-password', requireAuth, validate(changePasswordSchema), changePassword);

// Mail deliverability probe (returns Resend's exact result for diagnosis)
router.post('/mail/test', requireAuth, infoLimiter, validate(mailTestSchema), testMail);

// YouTube dry-run in a specific user's context (async: start + poll,
// extraction outlives the 10s serverless cap)
router.post('/test/youtube', requireAuth, infoLimiter, validate(testYoutubeSchema), testYoutubeAsUser);
router.get('/test/:id', requireAuth, getYoutubeTest);

// BTC invoices (disputes, underpayments, manual approval)
router.get('/btc/invoices', requireAuth, adminListBtcInvoices);
router.post('/btc/invoices/:id/confirm', requireAuth, infoLimiter, adminConfirmBtcInvoice);

// Overview dashboard
router.get('/overview', requireAuth, adminOverview);

// System, jobs, audit, invoices
router.get('/system', requireAuth, getSystem);
router.post('/system/cleanup', requireAuth, infoLimiter, runCleanupNow);
router.post('/system/queue/pause', requireAuth, infoLimiter, pauseQueue);
router.post('/system/queue/resume', requireAuth, infoLimiter, resumeQueue);
router.get('/jobs', requireAuth, listJobs);
router.get('/jobs/:id', requireAuth, getJobDetail);
router.delete('/jobs/:id', requireAuth, deleteSingleJob);
router.post('/jobs/:id/retry', requireAuth, infoLimiter, retryFailedJob);
router.delete('/jobs', requireAuth, clearJobs);
router.get('/downloads', requireAuth, listAdminDownloads);
router.delete('/downloads/:id', requireAuth, deleteAdminDownload);
router.get('/audit', requireAuth, listAudit);
router.get('/invoices', requireAuth, listInvoices);

// Users
router.get('/users', requireAuth, adminListUsers);
router.get('/users/:id', requireAuth, adminGetUser);
router.post('/users/:id', requireAuth, validate(adminUserPatchSchema), adminUpdateUser);
router.delete('/users/:id', requireAuth, adminDeleteUser);
router.post('/users/:id/reset-password', requireAuth, infoLimiter, adminResetPassword);
router.post('/users/:id/revoke-sessions', requireAuth, infoLimiter, revokeUserSessions);

// Broadcast notices to users
router.post('/notifications/broadcast', requireAuth, infoLimiter, validate(broadcastSchema), adminBroadcast);
router.get('/notifications/broadcasts', requireAuth, adminListBroadcasts);

// Contact inbox + newsletter subscribers
router.get('/contact/messages', requireAuth, listContactMessages);
router.get('/contact/messages/:id', requireAuth, getContactMessage);
router.post('/contact/messages/:id/replied', requireAuth, validate(repliedSchema), markContactReplied);
router.delete('/contact/messages/:id', requireAuth, deleteContactMessage);
router.get('/contact/newsletter/subscribers', requireAuth, listNewsletterSubscribers);

// Cookies (test is async: start + poll — extraction outlives the 10s cap)
router.get('/cookies', requireAuth, listCookies);
router.get('/cookies/test/:id', requireAuth, getCookieTest);
router.get('/cookies/:platform', requireAuth, getCookie);
router.post('/cookies', requireAuth, validate(cookieSchema), upsertCookie);
router.delete('/cookies/:platform', requireAuth, deleteCookie);
router.post('/cookies/:platform/test', requireAuth, infoLimiter, startCookieTest);

export default router;
