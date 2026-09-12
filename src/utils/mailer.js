import { config } from '../config/index.js';
import logger from './logger.js';

const RESEND_API = 'https://api.resend.com/emails';
const TEST_SENDER_DOMAIN = 'resend.dev';

/** Whether a Resend API key is configured. */
export function isMailConfigured() {
  return Boolean(config.resendApiKey);
}

/**
 * Extract the sending domain from EMAIL_FROM ("Name <a@b.com>" or "a@b.com").
 * Returns '' when unparseable.
 */
export function emailFromDomain() {
  const from = config.emailFrom || '';
  const match = from.match(/@([A-Za-z0-9.-]+\.[A-Za-z]{2,})>?$/);
  return match ? match[1].toLowerCase() : '';
}

/**
 * True when using Resend's shared test sender (onboarding@resend.dev).
 * Resend only delivers the test sender to the Resend account owner's own
 * address — every other recipient is rejected (403). Production MUST use a
 * verified custom domain.
 */
export function isTestSender() {
  return emailFromDomain() === TEST_SENDER_DOMAIN;
}

/**
 * Safe mail snapshot for /api/status (no secrets — key/domain names only).
 */
export function getMailStatus() {
  return {
    configured: isMailConfigured(),
    fromDomain: emailFromDomain() || null,
    testSender: isTestSender(),
  };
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
      // The shared test sender only reaches the Resend account owner's own
      // inbox — this is the #1 reason "signup email never arrives" in prod.
      if (res.status === 403 && /testing|own email|domain/i.test(detail)) {
        logger.error(
          { status: res.status, detail, to, from: config.emailFrom },
          'resend: rejected — test sender or unverified domain. Verify a domain at resend.com/domains and set EMAIL_FROM to it (e.g. Downforge <noreply@yourdomain.com>)',
        );
      } else {
        logger.error({ status: res.status, detail, to, subject }, 'resend: email rejected');
      }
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
    logger.error('RESEND_API_KEY is not set — verification/reset emails will NOT be sent. Create a key at resend.com/api-keys and set RESEND_API_KEY');
    return { ok: false, reason: 'RESEND_API_KEY not set', ...getMailStatus() };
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
    const verified = new Set(
      domains.filter((d) => d?.status === 'verified').map((d) => String(d.name).toLowerCase()),
    );
    const fromDomain = emailFromDomain();

    // Fail LOUD here: a bad sender means NO signup/reset email can ever be
    // delivered, and users get permanently stuck on the verify screen.
    if (!fromDomain) {
      logger.error({ from: config.emailFrom }, 'EMAIL_FROM is missing or unparseable — verification/reset emails will NOT be sent. Set EMAIL_FROM (e.g. Downforge <noreply@yourdomain.com>)');
      return { ok: false, reason: 'EMAIL_FROM missing or unparseable', ...getMailStatus() };
    }
    if (isTestSender()) {
      logger.error(
        { from: config.emailFrom },
        'EMAIL_FROM uses the Resend TEST sender (onboarding@resend.dev) — it only delivers to your own Resend account address. Real users will NEVER receive signup emails. Verify a domain at resend.com/domains and set EMAIL_FROM to it',
      );
      return { ok: false, reason: 'Resend test sender cannot reach real users', ...getMailStatus() };
    }
    if (!verified.has(fromDomain)) {
      logger.error(
        { from: config.emailFrom, fromDomain, verifiedDomains: [...verified] },
        'EMAIL_FROM domain is not verified in Resend — emails will be rejected (403). Verify it at resend.com/domains and complete DNS',
      );
      return { ok: false, reason: `Domain ${fromDomain} is not verified in Resend`, ...getMailStatus() };
    }

    logger.info(
      { from: config.emailFrom, domains: domains.map((d) => d.name) },
      'Resend mail health check OK',
    );
    return { ok: true, domains, ...getMailStatus() };
  } catch (err) {
    logger.warn({ err: err.message }, 'Resend health check failed (network?) — mail may still work');
    return { ok: false, reason: err.message };
  }
}

export default { sendMail, isMailConfigured, checkMailHealth, getMailStatus, emailFromDomain, isTestSender };
