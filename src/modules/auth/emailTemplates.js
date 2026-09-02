import { config } from '../../config/index.js';

/**
 * Transactional email templates (verification + password reset).
 * Plain, dependency-free HTML that renders in every major mail client.
 */

function layout({ title, intro, code, ctaLabel, ctaUrl, expiryMinutes, firstName }) {
  const name = firstName ? `Hi ${firstName},` : 'Hi there,';
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1d2733;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;padding:32px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
            <tr>
              <td style="padding:0 0 20px 0;">
                <span style="font-size:20px;font-weight:bold;color:#1d2733;">⬇ Downforge</span>
              </td>
            </tr>
            <tr>
              <td style="background:#ffffff;border-radius:16px;padding:36px 32px;border:1px solid #e5eaf0;">
                <h1 style="margin:0 0 16px 0;font-size:20px;font-weight:bold;">${title}</h1>
                <p style="margin:0 0 12px 0;font-size:15px;line-height:1.6;">${name}</p>
                <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;">${intro}</p>
                <div style="background:#f4f6f8;border:1px solid #e5eaf0;border-radius:12px;padding:20px;text-align:center;margin:0 0 24px 0;">
                  <div style="font-size:32px;font-weight:bold;letter-spacing:10px;color:#1d2733;font-family:Consolas,Menlo,monospace;">${code}</div>
                </div>
                <p style="margin:0 0 24px 0;font-size:13px;line-height:1.6;color:#5b6b7c;">
                  This code expires in ${expiryMinutes} minutes. If you didn't request it, you can safely ignore this email.
                </p>
                <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px 0;">
                  <tr>
                    <td style="background:#111827;border-radius:10px;">
                      <a href="${ctaUrl}" style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;">${ctaLabel}</a>
                    </td>
                  </tr>
                </table>
                <p style="margin:0;font-size:13px;line-height:1.6;color:#8a99a8;">
                  Or copy the code above and paste it into the app.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 0 0 0;text-align:center;">
                <p style="margin:0;font-size:12px;color:#8a99a8;">
                  Downforge — fast video downloader.<br/>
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
