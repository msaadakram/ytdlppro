import { z } from 'zod';
import { isKickUrl } from './kick.utils.js';
import { VIDEO_QUALITIES, VIDEO_CONTAINERS } from '../../core/download.js';

const urlField = z
    .string({ required_error: 'url is required' })
    .trim()
    .min(1, 'url is required')
    .refine(isKickUrl, { message: 'Only Kick URLs are allowed' });

const qualityLabel = z
    .enum(['best', 'worst', ...Object.keys(VIDEO_QUALITIES)])
    .optional();

// Live streams have no natural end. Require a bounded recording window so a
// job cannot run forever (or until the queue timeout kills a partial file).
const liveDuration = z.coerce
    .number()
    .int()
    .min(5)
    .max(86400)
    .optional();

export const kickInfoSchema = z.object({
    url: urlField,
});

export const kickVideoDownloadSchema = z
    .object({
        url: urlField,
        format_id: z.string().trim().max(120).optional(),
        quality: qualityLabel,
        container: z.enum(VIDEO_CONTAINERS).optional(),
        live_duration: liveDuration,
    })
    .refine((d) => !(d.format_id && d.quality), {
        message: 'Provide either format_id OR quality, not both',
        path: ['quality'],
    })
    .transform((d) => ({
        url: d.url,
        formatId: d.format_id,
        quality: d.quality,
        container: d.container,
        liveDuration: d.live_duration,
    }));

export const kickAudioDownloadSchema = z.object({
    url: urlField,
    format: z.enum(['mp3', 'm4a', 'wav', 'aac', 'opus', 'flac']).default('mp3'),
    quality: z
        .union([z.string(), z.number()])
        .transform((v) => String(v))
        .refine((v) => /^\d+$/.test(v), { message: 'quality must be a number (e.g. 320)' })
        .default('320'),
});
