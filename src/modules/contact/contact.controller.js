import crypto from 'node:crypto';
import { getDb, ObjectId } from '../../db/index.js';
import { config } from '../../config/index.js';
import { wrapAsync } from '../../middlewares/error.js';
import { Errors } from '../../utils/HttpError.js';
import { sendMail } from '../../utils/mailer.js';
import logger from '../../utils/logger.js';

function publicMessageShape(msg) {
  return {
    id: msg._id.toString(),
    name: msg.name,
    email: msg.email,
    subject: msg.subject,
    message: msg.message,
    read: Boolean(msg.read),
    replied: Boolean(msg.replied),
    created_at: msg.created_at,
  };
}

function toObjectId(id) {
  try {
    return new ObjectId(id);
  } catch {
    throw Errors.BadRequest('Invalid message id');
  }
}

function fingerprint(email, subject, message) {
  return crypto.createHash('sha256').update(`${email.toLowerCase()}|${subject.trim()}|${message.trim()}`).digest('hex');
}

/** Best-effort admin email for a new contact message (never breaks submit). */
async function notifyAdmin(msg) {
  if (!config.adminEmail) return;
  try {
    await sendMail({
      to: config.adminEmail,
      subject: `New contact: ${msg.subject} — ${msg.name}`,
      text: [
        'New contact message on Downforge',
        '',
        `From: ${msg.name} <${msg.email}>`,
        `Subject: ${msg.subject}`,
        '',
        msg.message,
      ].join('\n'),
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'contact: admin notification failed');
  }
}

/**
 * POST /api/contact
 * Public contact form endpoint. Honeypot bots get a fake success (never
 * reveal the trap); identical resubmits within 10 min return the original
 * id instead of duplicating.
 */
export const submitContact = wrapAsync(async (req, res) => {
  const { name, email, subject, message, website } = req.validated;
  const db = getDb();

  if (website && website.trim()) {
    logger.info('contact: honeypot hit, fake success');
    return res.status(201).json({ success: true, data: { id: 'ok', message: 'Message received. We reply within 24 hours.' } });
  }

  const normalizedEmail = email.toLowerCase();
  const fp = fingerprint(normalizedEmail, subject, message);
  const recent = await db.collection('contact_messages').findOne({
    fingerprint: fp,
    created_at: { $gt: new Date(Date.now() - 10 * 60 * 1000) },
  });
  if (recent) {
    return res.status(201).json({ success: true, data: { id: recent._id.toString(), message: 'Message received. We reply within 24 hours.' } });
  }

  const now = new Date();
  const insert = await db.collection('contact_messages').insertOne({
    name: name.trim(),
    email: normalizedEmail,
    subject: subject.trim(),
    message: message.trim(),
    fingerprint: fp,
    read: false,
    replied: false,
    created_at: now,
  });
  const saved = await db.collection('contact_messages').findOne({ _id: insert.insertedId });
  notifyAdmin(saved).catch(() => {});
  logger.info({ id: insert.insertedId.toString(), email: normalizedEmail }, 'contact: message stored');

  res.status(201).json({ success: true, data: { id: insert.insertedId.toString(), message: 'Message received. We reply within 24 hours.' } });
});

/**
 * POST /api/newsletter/subscribe
 * Footer newsletter. Idempotent — resubscribing the same email succeeds.
 */
export const subscribeNewsletter = wrapAsync(async (req, res) => {
  const { email, source } = req.validated;
  const db = getDb();
  const normalizedEmail = email.toLowerCase();
  const now = new Date();
  await db.collection('newsletter_subscribers').updateOne(
    { email: normalizedEmail },
    { $set: { source, updated_at: now }, $setOnInsert: { email: normalizedEmail, subscribed_at: now } },
    { upsert: true },
  );
  logger.info({ email: normalizedEmail, source }, 'newsletter: subscribed');
  res.status(201).json({ success: true, data: { subscribed: true, message: 'Subscribed. Welcome aboard.' } });
});

/** GET /api/admin/contact/messages — newest first, optional ?read=true|false&limit=. */
export const listContactMessages = wrapAsync(async (req, res) => {
  const db = getDb();
  const q = {};
  if (req.query.read === 'true') q.read = true;
  else if (req.query.read === 'false') q.read = false;
  const limit = Math.min(Math.max(parseInt(req.query.limit || '50', 10) || 50, 1), 100);
  const [rows, unread] = await Promise.all([
    db.collection('contact_messages').find(q).sort({ created_at: -1 }).limit(limit).toArray(),
    db.collection('contact_messages').countDocuments({ read: false }),
  ]);
  res.json({ success: true, data: { messages: rows.map(publicMessageShape), unread } });
});

/** GET /api/admin/contact/messages/:id — returns the message and marks it read. */
export const getContactMessage = wrapAsync(async (req, res) => {
  const db = getDb();
  const msg = await db.collection('contact_messages').findOne({ _id: toObjectId(req.params.id) });
  if (!msg) throw Errors.NotFound('Message not found');
  if (!msg.read) {
    await db.collection('contact_messages').updateOne({ _id: msg._id }, { $set: { read: true } });
    msg.read = true;
  }
  res.json({ success: true, data: { message: publicMessageShape(msg) } });
});

/** POST /api/admin/contact/messages/:id/replied { replied } — track follow-up. */
export const markContactReplied = wrapAsync(async (req, res) => {
  const db = getDb();
  const { replied } = req.validated;
  const result = await db.collection('contact_messages').updateOne(
    { _id: toObjectId(req.params.id) },
    { $set: { replied, read: true } },
  );
  if (!result.matchedCount) throw Errors.NotFound('Message not found');
  const msg = await db.collection('contact_messages').findOne({ _id: toObjectId(req.params.id) });
  res.json({ success: true, data: { message: publicMessageShape(msg) } });
});

/** DELETE /api/admin/contact/messages/:id — remove spam. */
export const deleteContactMessage = wrapAsync(async (req, res) => {
  const db = getDb();
  const result = await db.collection('contact_messages').deleteOne({ _id: toObjectId(req.params.id) });
  if (!result.deletedCount) throw Errors.NotFound('Message not found');
  res.json({ success: true, data: { message: 'Message deleted' } });
});

/** GET /api/admin/contact/newsletter/subscribers — recent subscribers + total. */
export const listNewsletterSubscribers = wrapAsync(async (req, res) => {
  const db = getDb();
  const limit = Math.min(Math.max(parseInt(req.query.limit || '50', 10) || 50, 1), 100);
  const [rows, total] = await Promise.all([
    db.collection('newsletter_subscribers').find({}).sort({ subscribed_at: -1 }).limit(limit).toArray(),
    db.collection('newsletter_subscribers').estimatedDocumentCount(),
  ]);
  res.json({
    success: true,
    data: {
      total,
      subscribers: rows.map((s) => ({
        email: s.email,
        source: s.source || 'footer',
        subscribed_at: s.subscribed_at || s.created_at || null,
      })),
    },
  });
});
