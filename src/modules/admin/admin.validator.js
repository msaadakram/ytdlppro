import { z } from 'zod';
import { isYouTubeUrl } from '../youtube/youtube.utils.js';

const ALL_PLATFORMS = [
  'youtube', 'tiktok', 'instagram', 'facebook', 'vimeo',
  'twitch', 'dailymotion', 'reddit', 'soundcloud',
  'kick', 'snapchat', 'linkedin', 'pinterest', 'niconico',
];

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1, 'Password is required'),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(6, 'New password must be at least 6 characters'),
});

export const cookieSchema = z.object({
  platform: z.enum(ALL_PLATFORMS),
  cookie_data: z.string().min(1, 'Cookie data is required').max(200000, 'Cookie data is too large (max 200KB)'),
  notes: z.string().optional(),
});

export const mailTestSchema = z.object({
  to: z.string().trim().email('A valid recipient email is required'),
});

export const repliedSchema = z.object({
  replied: z.boolean(),
});

export const adminUserPatchSchema = z.object({
  plan: z.enum(['free', 'starter', 'pro']).optional(),
  email_verified: z.boolean().optional(),
  disabled: z.boolean().optional(),
});

export const broadcastSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(120),
  body: z.string().trim().min(1, 'Body is required').max(500),
  audience: z.enum(['all', 'free', 'starter', 'pro']).optional().default('all'),
});

/** Admin dry-run: replay a YouTube extraction in a specific user's context. */
export const testYoutubeSchema = z.object({
  user_id: z.string().trim().min(1, 'User is required'),
  url: z.string().trim().min(1, 'URL is required').url('Must be a valid URL').refine(isYouTubeUrl, 'Only YouTube URLs are allowed'),
});
