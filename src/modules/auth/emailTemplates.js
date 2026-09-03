import { config } from '../../config/index.js';

/**
 * Transactional email templates (verification + password reset).
 * Plain, dependency-free HTML that renders in every major mail client.
 *
 * Design notes:
 * - Table-based layout with inline styles only (no <style> block — Gmail strips it).
 * - The logo is served from the frontend at `${appBaseUrl}/email-logo.png`
 *   (an optimized 145x72 copy of the site mark). Remote images are standard
 *   practice for transactional email; alt text keeps it readable when blocked.
 * - The OTP code is rendered as six individual digit boxes (modern OTP look).
 * - Brand colors mirror the site: ink #0d1f26, logo blue #0078f0.
 */

const INK = '#0d1f26';
const MUTED = '#5b6b7c';
const FAINT = '#8a99a8';
const BLUE = '#0078f0';
const BLUE_DARK = '#0053a8';
const BLUE_SOFT = '#eef5fe';
const BLUE_BORDER = '#cfe1f7';
const CARD_BORDER = '#e5eaf0';
const PAGE_BG = '#f4f6f9';

function logoUrl() {
  return `${config.appBaseUrl}/email-logo.png`;
}

/** Header: site mark + wordmark. */
function brandHeader() {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;">
            <tr>
              <td style="vertical-align:middle;padding:0 10px 0 0;">
                <img src="${logoUrl()}" width="40" height="20" alt="Downforge logo" style="display:block;width:40px;height:20px;border:0;outline:none;text-decoration:none;" />
              </td>
              <td style="vertical-align:middle;">
                <span style="font-size:17px;font-weight:800;color:${INK};letter-spacing:-0.2px;">Downforge</span>
              </td>
            </tr>
          </table>`;
}

/** One-time code as six bordered digit boxes. */
function codeBoxes(code) {
  const digits = String(code).split('').slice(0, 6);
  const cells = digits
    .map(
      (d) => `<td align="center" style="background-color:${BLUE_SOFT};border:1px solid ${BLUE_BORDER};border-radius:12px;padding:16px 0;margin:0;">
                  <span style="font-family:'SF Mono',Consolas,Menlo,'Courier New',monospace;font-size:26px;line-height:1;font-weight:700;color:${INK};letter-spacing:1px;">${d}</span>
                </td>`
    )
    .join('\n                ');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:26px auto 10px auto;border-collapse:separate;border-spacing:7px 0;">
            <tr>
                ${cells}
            </tr>
          </table>`;
}

/** Primary CTA button (bulletproof: bgcolor + gradient fallback). */
function ctaButton(label, url) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:22px auto 0 auto;">
            <tr>
              <td align="center" bgcolor="${BLUE}" style="background-color:${BLUE};background-image:linear-gradient(180deg,#1f8dff 0%,${BLUE_DARK} 100%);border-radius:12px;">
                <a href="${url}" style="display:inline-block;padding:14px 34px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;">${label}</a>
              </td>
            </tr>
          </table>`;
}

function layout({ title, intro, code, ctaLabel, ctaUrl, expiryMinutes, firstName }) {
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
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${PAGE_BG};padding:36px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">
            <tr>
              <td style="padding:0 0 20px 0;">
                ${brandHeader()}
              </td>
            </tr>
            <tr>
              <td style="background-color:#ffffff;background-image:linear-gradient(180deg,#ffffff 0%,#fbfdff 100%);border:1px solid ${CARD_BORDER};border-radius:20px;padding:34px 34px 30px 34px;box-shadow:0 14px 38px -18px rgba(13,31,38,0.18);">
                <h1 style="margin:0 0 14px 0;font-size:21px;line-height:1.3;font-weight:800;color:${INK};letter-spacing:-0.3px;">${title}</h1>
                <p style="margin:0 0 10px 0;font-size:15px;line-height:1.6;color:${INK};">${name}</p>
                <p style="margin:0 0 6px 0;font-size:15px;line-height:1.6;color:${MUTED};">${intro}</p>
                ${codeBoxes(code)}
                <p style="margin:0 0 22px 0;text-align:center;font-size:12.5px;line-height:1.6;color:${FAINT};">
                  This code expires in <strong style="color:${MUTED};font-weight:600;">${expiryMinutes} minutes</strong>. Enter it in the app, or tap the button below.
                </p>
                ${ctaButton(ctaLabel, ctaUrl)}
                <p style="margin:18px 0 0 0;text-align:center;font-size:12.5px;line-height:1.6;color:${FAINT};">
                  If you didn't request this, you can safely ignore this email.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 8px 0 8px;text-align:center;">
                <p style="margin:0 0 6px 0;font-size:12px;line-height:1.6;color:${FAINT};">
                  <strong style="color:${MUTED};font-weight:700;">Downforge</strong> — fast video downloader.
                </p>
                <p style="margin:0;font-size:11.5px;line-height:1.6;color:${FAINT};">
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
  const ctaUrl = `${config.appBaseUrl}/verify-email?email=${encodeURIComponent(email)}&code=${code}`;
  const html = layout({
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

export function resetEmail({ firstName, code, expiryMinutes }) {
  const subject = `Reset your password — code ${code}`;
  // Note: the recipient's email is deliberately NOT in this URL (privacy —
  // avoids leaking it via browser history/referrers). The reset step has an
  // email field; the code is prefilled from the query string.
  const ctaUrl = `${config.appBaseUrl}/forgot-password?code=${code}`;
  const html = layout({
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
