import { wrapAsync } from '../../middlewares/error.js';
import { sendMail, getMailStatus } from '../../utils/mailer.js';
import logger from '../../utils/logger.js';

/**
 * POST /api/admin/mail/test { to }
 * Sends a test email and returns Resend's exact result, so delivery problems
 * (bad key, test sender, unverified domain, throttling) can be diagnosed
 * from the admin panel without reading server logs. Admin-only.
 */
export const testMail = wrapAsync(async (req, res) => {
  const { to } = req.validated;
  const mail = getMailStatus();
  const result = await sendMail({
    to,
    subject: 'Downforge — test email',
    html: '<p style="font-family:sans-serif;font-size:15px;">This is a test email from Downforge. If you received it, signup and password-reset emails are working.</p>',
    text: 'This is a test email from Downforge. If you received it, signup and password-reset emails are working.',
  });
  logger.info(
    { to, delivered: result.delivered, error: result.error || null, admin: req.admin?.email },
    'admin: mail test',
  );
  res.json({
    success: true,
    data: {
      to,
      delivered: result.delivered,
      error: result.error || null,
      id: result.id || null,
      mail,
    },
  });
});
