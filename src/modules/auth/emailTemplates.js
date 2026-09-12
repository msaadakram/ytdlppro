import { config } from '../../config/index.js';

/**
 * Transactional email templates (verification + password reset).
 * Plain, dependency-free HTML that renders in every major mail client.
 *
 * Design notes:
 * - Table-based layout with inline styles only (no <style> block — Gmail strips it).
 * - Fully center-aligned, simple single-card modern style. No gradients or
 *   shadows (stripped by Gmail/Outlook) — solid colors only.
 * - The logo is served from the frontend at `<siteBaseUrl>/email-logo.png`
 *   (145x72 asset, rendered at 116px wide centered). siteBaseUrl() never
 *   returns localhost in production so the image reliably loads; the logo is
 *   wrapped in a home link and followed by a text wordmark fallback for when
 *   images are blocked. Alt text keeps it readable when blocked.
 * - The OTP code is rendered as six individual digit boxes (modern OTP look).
 * - Brand colors mirror the site: ink #0d1f26, logo blue #0078f0.
 */

const INK = '#0d1f26';
const MUTED = '#5b6b7c';
const FAINT = '#8a99a8';
const BLUE = '#0078f0';
const BLUE_SOFT = '#eef5fe';
const BLUE_BORDER = '#cfe1f7';
const CARD_BORDER = '#e5eaf0';
const PAGE_BG = '#f4f6f9';

function siteBaseUrl() {
  let base = (config.appBaseUrl || '').trim().replace(/\/+$/, '');
  // Never emit localhost / plain-http in production — remote images and links
  // would break (Gmail blocks them) and the logo would appear missing.
  if (!base) base = config.isProd ? 'https://www.downforge.me' : 'http://localhost:3000';
  else if (base.includes('localhost') && config.isProd) base = 'https://www.downforge.me';
  else if (base.startsWith('http://') && !base.includes('localhost')) base = base.replace('http://', 'https://');
  return base;
}

function logoUrl() {
  return `${siteBaseUrl()}/email-logo.png`;
}

/** Header: centered logo + wordmark. Everything center-aligned. */
function brandHeader() {
  const base = siteBaseUrl();
  // Width matches the real asset (145x72 ~ 2:1). Fixed width + auto height
  // keeps aspect in every client. Wrapped in a link so the logo is useful
  // even when the CTA button is stripped. Text wordmark below acts as a
  // fallback when images are blocked.
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto 20px auto;">
            <tr>
              <td align="center" style="text-align:center;">
                <a href="${base}" style="text-decoration:none;">
                  <img src="${logoUrl()}" width="116" alt="Downforge" style="display:block;margin:0 auto;width:116px;max-width:116px;height:auto;border:0;outline:none;text-decoration:none;" />
                </a>
                <div style="margin-top:8px;font-size:16px;font-weight:800;color:${INK};letter-spacing:-0.2px;">Downforge</div>
              </td>
            </tr>
          </table>`;
}

/** One-time code as six bordered digit boxes, centered. */
function codeBoxes(code) {
  const digits = String(code).split('').slice(0, 6);
  const cells = digits
    .map(
      (d) => `<td align="center" style="background-color:${BLUE_SOFT};border:1px solid ${BLUE_BORDER};border-radius:10px;padding:14px 0;margin:0;width:48px;">
                  <span style="font-family:Consolas,Menlo,'Courier New',monospace;font-size:24px;line-height:1;font-weight:700;color:${INK};">${d}</span>
                </td>`
    )
    .join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:24px auto 12px auto;border-collapse:separate;border-spacing:6px 0;">
            <tr>
                ${cells}
            </tr>
          </table>`;
}

/** Primary CTA button — solid color only (gradients are stripped by Gmail/Outlook). */
function ctaButton(label, url) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:20px auto 0 auto;">
            <tr>
              <td align="center" bgcolor="${BLUE}" style="background-color:${BLUE};border-radius:10px;">
                <a href="${url}" style="display:inline-block;padding:14px 36px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">${label}</a>
              </td>
            </tr>
          </table>`;
}

function layout({ preheader, title, intro, code, ctaLabel, ctaUrl, expiryMinutes, firstName }) {
  const name = firstName ? `Hi ${firstName},` : 'Hi there,';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light only" />
    <title>${title} — Downforge</title>
  </head>
  <body style="margin:0;padding:0;background-color:${PAGE_BG};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preheader} — code ${code}, expires in ${expiryMinutes} minutes.</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${PAGE_BG};padding:32px 12px;">
      <tr>
        <td align="center" style="text-align:center;">
          <table role="presentation" width="520" cellpadding="0" cellspacing="0" border="0" align="center" style="max-width:520px;width:100%;margin:0 auto;">
            <tr>
              <td align="center" style="padding:0 0 18px 0;text-align:center;">
                ${brandHeader()}
              </td>
            </tr>
            <tr>
              <td align="center" style="background-color:#ffffff;border:1px solid ${CARD_BORDER};border-radius:16px;padding:32px 32px 28px 32px;text-align:center;">
                <h1 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;font-weight:800;color:${INK};text-align:center;">${title}</h1>
                <p style="margin:0 0 6px 0;font-size:15px;line-height:1.6;color:${INK};text-align:center;">${name}</p>
                <p style="margin:0 auto 4px auto;max-width:400px;font-size:14px;line-height:1.6;color:${MUTED};text-align:center;">${intro}</p>
                ${codeBoxes(code)}
                <p style="margin:12px 0 0 0;text-align:center;font-size:12.5px;line-height:1.6;color:${FAINT};">
                  This code expires in <strong style="color:${MUTED};font-weight:600;">${expiryMinutes} minutes</strong>.
                </p>
                ${ctaButton(ctaLabel, ctaUrl)}
                <p style="margin:16px 0 0 0;text-align:center;font-size:12px;line-height:1.6;color:${FAINT};">
                  Button not working? Copy and paste this link:<br />
                  <a href="${ctaUrl}" style="color:${BLUE};text-decoration:underline;word-break:break-all;">${ctaUrl}</a>
                </p>
                <p style="margin:16px 0 0 0;text-align:center;font-size:12.5px;line-height:1.6;color:${FAINT};">
                  If you didn't request this, you can safely ignore this email.
                </p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:20px 8px 0 8px;text-align:center;">
                <p style="margin:0 0 6px 0;font-size:12px;line-height:1.6;color:${FAINT};text-align:center;">
                  <strong style="color:${MUTED};font-weight:700;">Downforge</strong> — fast video downloader.
                </p>
                <p style="margin:0;font-size:11.5px;line-height:1.6;color:${FAINT};text-align:center;">
                  You're receiving this because this email address is linked to your Downforge account.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function verificationEmail({ email, firstName, code, expiryMinutes }) {
  const subject = `Verify your email — code ${code}`;
  // The verify page prefills email + code from the query string, so the CTA
  // lands on a one-click "Verify" screen.
  const ctaUrl = `${siteBaseUrl()}/verify-email?email=${encodeURIComponent(email)}&code=${code}`;
  const html = layout({
    preheader: 'Verify your email address',
    title: 'Verify your email address',
    intro: 'Use this one-time code to verify your email address and activate your account.',
    code,
    ctaLabel: 'Verify my email',
    ctaUrl,
    expiryMinutes,
    firstName,
  });
  const text = [
    'Downforge — Verify your email',
    '',
    `Hi${firstName ? ` ${firstName}` : ''},`,
    '',
    `Use this one-time code to verify your email address: ${code}`,
    `The code expires in ${expiryMinutes} minutes.`,
    '',
    `Or open: ${ctaUrl}`,
    '',
    "If you didn't request this, you can safely ignore this email.",
  ].join('\n');
  return { subject, html, text };
}

export function resetEmail({ email, firstName, code, expiryMinutes }) {
  const subject = `Reset your password — code ${code}`;
  // Include the email so the reset page can prefill it and jump straight to
  // the code step. Without it the button lands on an empty email field and
  // looks broken (the form requires the email before accepting the code).
  // The link lives in the user's own inbox, same as the verification email.
  const ctaUrl = email
    ? `${siteBaseUrl()}/forgot-password?email=${encodeURIComponent(email)}&code=${code}`
    : `${siteBaseUrl()}/forgot-password?code=${code}`;
  const html = layout({
    preheader: 'Reset your password',
    title: 'Reset your password',
    intro: 'Use this one-time code to set a new password for your account.',
    code,
    ctaLabel: 'Reset my password',
    ctaUrl,
    expiryMinutes,
    firstName,
  });
  const text = [
    'Downforge — Reset your password',
    '',
    `Hi${firstName ? ` ${firstName}` : ''},`,
    '',
    `Use this one-time code to reset your password: ${code}`,
    `The code expires in ${expiryMinutes} minutes.`,
    '',
    `Or open: ${ctaUrl}`,
    '',
    "If you didn't request this, you can safely ignore this email.",
  ].join('\n');
  return { subject, html, text };
}

export default { verificationEmail, resetEmail };
