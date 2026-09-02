import { config } from '../config/index.js';
import logger from './logger.js';

const RESEND_API = 'https://api.resend.com/emails';

/** Whether a Resend API key is configured. */
export function isMailConfigured() {
  return Boolean(config.resendApiKey);
}

/**
 * Send a transactional email via the Resend REST API (native fetch — no SDK
 * dependency to keep the install light).
 *
 * Never throws: returns { delivered, error? } so callers can decide how to
 * surface failures (signup warning vs 503 for resend/reset flows).
 */
export async function sendMail({ to, subject, html, text }) {
  if (!isMailConfigured()) {
    return { delivered: false, error: 'Mail provider not configured (RESEND_API_KEY missing)' };
  }
  try {
    const res = await fetch(RESEND_API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: config.emailFrom,
        to,
        subject,
        ...(html ? { html } : {}),
        ...(text ? { text } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = body?.message || body?.name || `HTTP ${res.status}`;
      logger.error({ status: res.status, detail, to, subject }, 'resend: email rejected');
      return { delivered: false, error: detail };
    }
    logger.info({ to, subject, id: body?.id }, 'resend: email accepted');
    return { delivered: true };
  } catch (err) {
    logger.error({ err: err.message, to, subject }, 'resend: email request failed');
    return { delivered: false, error: err.message };
  }
}

/**
 * Startup health check. Warns (never crashes) when mail is misconfigured so a
 * broken email setup is visible in boot logs instead of silently failing on
 * the first signup.
 */
export async function checkMailHealth() {
  if (!isMailConfigured()) {
    logger.warn('RESEND_API_KEY is not set — verification/reset emails will NOT be sent');
    return { ok: false, reason: 'RESEND_API_KEY not set' };
  }
  try {
    const res = await fetch('https://api.resend.com/domains?limit=5', {
      headers: { Authorization: `Bearer ${config.resendApiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, 'Resend API key rejected at startup — check RESEND_API_KEY');
      return { ok: false, reason: `Resend API returned HTTP ${res.status}` };
    }
    const body = await res.json().catch(() => ({}));
    const domains = body?.data || [];
    logger.info(
      { from: config.emailFrom, domains: domains.map((d) => d.name) },
      'Resend mail health check OK',
    );
    return { ok: true, domains };
  } catch (err) {
    logger.warn({ err: err.message }, 'Resend health check failed (network?) — mail may still work');
    return { ok: false, reason: err.message };
  }
}

export default { sendMail, isMailConfigured, checkMailHealth };
