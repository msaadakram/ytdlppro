import { z } from 'zod';

export const contactSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  email: z.string().trim().email('A valid email is required').max(160),
  subject: z.string().trim().min(1, 'Subject is required').max(120),
  message: z.string().trim().min(1, 'Message is required').max(2000),
  // Honeypot — real users leave it empty; bots fill it.
  website: z.string().max(200).optional().default(''),
});

export const subscribeSchema = z.object({
  email: z.string().trim().email('A valid email is required').max(160),
  source: z.string().trim().max(40).optional().default('footer'),
});

export const repliedSchema = z.object({
  replied: z.boolean(),
});
