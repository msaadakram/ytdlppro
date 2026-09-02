import rateLimit from 'express-rate-limit';

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  // Health/status checks must not be rate-limited: monitoring/CI calls them
  // frequently and the public status page polls them every 30s.
  skip: (req) => req.path === '/health' || req.path === '/status',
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
