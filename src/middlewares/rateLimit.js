import rateLimit from 'express-rate-limit';

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  // Health/status checks and job-status polling must not be rate-limited:
  // monitoring/CI calls them frequently, the status page polls them every 30s,
  // and the frontend polls /api/job/:id every second while a download runs.
  // Otherwise a healthy server-side job gets reported as RATE_LIMIT failed on
  // the website while the download continues in the background.
  // Match on originalUrl (router-mounted paths lose the prefix in req.path).
  skip: (req) => {
    const url = req.originalUrl || req.path || '';
    return (
      url.includes('/health') ||
      url.includes('/status') ||
      url.includes('/capabilities') ||
      /\/api\/job\//.test(url)
    );
  },
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Too many requests, please try again later.' },
  },
});

export const downloadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Too many download requests, please slow down.' },
  },
});

export const infoLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Too many requests, please try again later.' },
  },
});

/**
 * Code-issuance limiter (register / resend-verification / forgot-password).
 * Keyed by RECIPIENT EMAIL (not just IP) so one user's resends don't exhaust
 * the budget of everyone on the same IP (shared office/CGNAT), while still
 * bounding per-recipient email volume. Falls back to IP when no email is in
 * the body (e.g. malformed request). 30/10min is generous for legitimate use
 * (signup + a few resends) and stops mailbox bombing.
 */
export const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return email ? `email:${email}` : `ip:${req.ip}`;
  },
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Too many code requests. Please wait a few minutes and try again.' },
  },
});

/**
 * Code-issuance IP backstop (register / resend-verification / forgot-password).
 * The email-keyed otpLimiter above is bypassed by rotating recipient addresses
 * (mailbox bombing via our Resend account). This bounds total issuance per IP.
 */
export const otpIpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Too many code requests from this network. Please wait a few minutes and try again.' },
  },
});

/**
 * Admin login limiter — password guessing against /api/admin/login.
 * Tight on purpose: admins log in rarely; 15 tries/10min per IP blunts
 * brute force without locking out legitimate use.
 */
export const adminLoginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Too many login attempts. Please wait a few minutes and try again.' },
  },
});

/**
 * Login brute-force limiter (POST /auth/login + POST /auth/google).
 * Keyed by EMAIL (not just IP) so one attacker's guessing doesn't lock out
 * everyone on the same IP, while still bounding per-account guessing.
 * Falls back to IP when no email is in the body.
 */
export const loginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return email ? `email:${email}` : `ip:${req.ip}`;
  },
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Too many login attempts. Please wait a few minutes and try again.' },
  },
});

/**
 * Code-verification limiter (verify-email / reset-password).
 * 6-digit codes have a 10^6 space — without this, an attacker can brute-force
 * a code in minutes. 10 attempts/10min per recipient keeps legitimate retries
 * (fat-fingered code) comfortable while making brute force infeasible.
 */
export const codeVerifyLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return email ? `email:${email}` : `ip:${req.ip}`;
  },
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Too many attempts. Please wait a few minutes and try again.' },
  },
});
