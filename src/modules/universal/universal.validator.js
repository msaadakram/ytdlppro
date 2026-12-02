import { z } from 'zod';
import { isPublicHttpUrl } from '../../utils/platformDetector.js';
import { VIDEO_QUALITIES, VIDEO_CONTAINERS } from '../../core/download.js';

const urlField = z
  .string({ required_error: 'url is required' })
  .trim()
  .min(1, 'url is required')
  .refine(isPublicHttpUrl, { message: 'Must be a valid public http(s) URL' });

export const universalInfoSchema = z.object({
  url: urlField,
});

export const universalVideoDownloadSchema = z
  .object({
    url: urlField,
    format_id: z.string().trim().max(120).optional(),
    quality: z
      .enum(['best', 'worst', ...Object.keys(VIDEO_QUALITIES)])
      .optional(),
    container: z.enum(VIDEO_CONTAINERS).optional(),
    live_duration: z.coerce.number().int().min(5).max(86400).optional(),
  })
  .refine((d) => !(d.format_id && d.quality), {
    message: 'Provide either format_id OR quality, not both',
    path: ['quality'],
  })
  .transform((d) => ({
    url: d.url,
    format_id: d.format_id,
    quality: d.quality,
    container: d.container,
    live_duration: d.live_duration,
  }));

export const universalAudioDownloadSchema = z.object({
  url: urlField,
  format: z
    .enum(['mp3', 'm4a', 'wav', 'aac', 'opus', 'flac'])
    .default('mp3'),
  quality: z
    .union([z.string(), z.number()])
    .transform((v) => String(v))
    .refine((v) => /^\d+$/.test(v), { message: 'quality must be a number (e.g. 320)' })
    .default('320'),
});

export const universalThumbnailSchema = z.object({
  url: urlField,
});

const LANGUAGE_CODES = [
  'auto', 'en', 'es', 'fr', 'de', 'pt', 'ja', 'ar', 'ru', 'zh',
  'hi', 'ur', 'bn', 'pa', 'ta', 'te', 'ml', 'kn', 'gu', 'mr',
  'sa', 'ne', 'si', 'my', 'th', 'vi', 'ko', 'id', 'ms', 'tl',
  'tr', 'it', 'nl', 'pl', 'cs', 'sk', 'hu', 'ro', 'bg', 'hr',
  'sr', 'sl', 'el', 'he', 'fa', 'sw', 'am', 'yo', 'ig', 'ha',
  'zu', 'af', 'sv', 'no', 'da', 'fi', 'is', 'et', 'lv', 'lt',
];

export const universalTranscribeSchema = z.object({
  url: urlField,
  format: z
    .enum(['txt', 'srt', 'json'])
    .default('txt'),
  language: z
    .enum(LANGUAGE_CODES)
    .default('auto'),
});
