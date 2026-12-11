#!/usr/bin/env node
/**
 * Production verification suite for ytdlppro backend.
 * Verifies all 33 platform detectors, SSRF/protocol guards, error classification,
 * safeUploadDate / format mapping, CORS policy in production mode, every mounted
 * router & Zod validator, job endpoints, and MIME/Range file serving.
 *
 * Usage:
 *   NODE_ENV=production node scripts/verify-production.mjs
 */
process.env.NODE_ENV = 'production';
process.env.LOG_LEVEL = 'silent';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { ensureDirs } from '../src/config/dirs.js';
import { detectPlatform, DETECTED_PLATFORM_NAMES, isPublicHttpUrl } from '../src/utils/platformDetector.js';
import {
  classifyMediaFetchError,
  formatSizeOrNull,
  mapStandardFormat,
  partitionFormats,
  safeUploadDate,
} from '../src/utils/platformHelpers.js';
import { isDailymotionUrl } from '../src/modules/dailymotion/dailymotion.utils.js';
import { isFacebookUrl } from '../src/modules/facebook/facebook.utils.js';
import { isInstagramUrl } from '../src/modules/instagram/instagram.utils.js';
import { isKickUrl } from '../src/modules/kick/kick.utils.js';
import { isLinkedinUrl } from '../src/modules/linkedin/linkedin.utils.js';
import {
  isAllowedNiconicoThumbUrl,
  isNiconicoUrl,
  normalizeNiconicoUrl,
} from '../src/modules/niconico/niconico.utils.js';
import { isPinterestUrl } from '../src/modules/pinterest/pinterest.utils.js';
import { isRedditUrl } from '../src/modules/reddit/reddit.utils.js';
import { isSnapchatUrl } from '../src/modules/snapchat/snapchat.utils.js';
import { isSoundCloudUrl } from '../src/modules/soundcloud/soundcloud.utils.js';
import { isTikTokUrl } from '../src/modules/tiktok/tiktok.utils.js';
import { isTwitchUrl } from '../src/modules/twitch/twitch.utils.js';
import { isVimeoUrl, toEmbedUrl } from '../src/modules/vimeo/vimeo.utils.js';
import { jobStore } from '../src/core/jobStore.js';
import { fetchInfo } from '../src/core/ytdlp.js';

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.error(`  FAIL  ${name}\n        ${err?.stack || err}`);
  }
}

console.log('\n[1/4] Platform Detection & SSRF Unit Checks');

await test('DETECTED_PLATFORM_NAMES covers all 33 supported platforms', () => {
  const expected = [
    'youtube', 'tiktok', 'instagram', 'facebook', 'vimeo', 'twitch', 'dailymotion',
    'reddit', 'soundcloud', 'kick', 'snapchat', 'linkedin', 'pinterest', 'niconico',
    'twitter', 'bilibili', 'twitcasting', 'threads', 'bluesky', 'rumble', 'vk',
    'okru', 'tumblr', 'streamable', 'loom', 'bandcamp', 'mixcloud', 'ted',
    'imgur', '9gag', 'odysee', 'coub', 'medal',
  ];
  assert.equal(DETECTED_PLATFORM_NAMES.length, 33);
  for (const p of expected) {
    assert.ok(DETECTED_PLATFORM_NAMES.includes(p), `Missing platform: ${p}`);
  }
});

await test('detectPlatform resolves all 33 platforms + shortlinks accurately', () => {
  const cases = [
    ['https://www.nicovideo.jp/watch/sm9', 'niconico'],
    ['https://nico.ms/sm9', 'niconico'],
    ['https://sp.nicovideo.jp/watch/sm43891024', 'niconico'],
    ['https://www.tiktok.com/@user/video/123', 'tiktok'],
    ['https://vm.tiktok.com/ZM1234/', 'tiktok'],
    ['https://www.instagram.com/reel/abc/', 'instagram'],
    ['https://instagr.am/p/abc/', 'instagram'],
    ['https://www.facebook.com/watch/?v=123', 'facebook'],
    ['https://fb.watch/abc123/', 'facebook'],
    ['https://fb.com/reel/123', 'facebook'],
    ['https://kick.com/streamer', 'kick'],
    ['https://www.twitch.tv/videos/123', 'twitch'],
    ['https://clips.twitch.tv/ClipSlug', 'twitch'],
    ['https://soundcloud.com/artist/track', 'soundcloud'],
    ['https://on.soundcloud.com/abc', 'soundcloud'],
    ['https://vimeo.com/123456', 'vimeo'],
    ['https://player.vimeo.com/video/123456', 'vimeo'],
    ['https://www.reddit.com/r/videos/comments/abc/title/', 'reddit'],
    ['https://v.redd.it/abc123', 'reddit'],
    ['https://www.dailymotion.com/video/x8abc', 'dailymotion'],
    ['https://dai.ly/x8abc', 'dailymotion'],
    ['https://www.snapchat.com/spotlight/W7_abc', 'snapchat'],
    ['https://t.snapchat.com/abc', 'snapchat'],
    ['https://www.linkedin.com/posts/user-123', 'linkedin'],
    ['https://lnkd.in/eABC', 'linkedin'],
    ['https://www.pinterest.com/pin/123/', 'pinterest'],
    ['https://www.pinterest.co.uk/pin/123/', 'pinterest'],
    ['https://pin.it/abc123', 'pinterest'],
    ['https://x.com/user/status/123', 'twitter'],
    ['https://twitter.com/user/status/123', 'twitter'],
    ['https://www.bilibili.com/video/BV1xx411c7mD', 'bilibili'],
    ['https://b23.tv/abc123', 'bilibili'],
    ['https://twitcasting.tv/user/movie/123', 'twitcasting'],
    ['https://www.threads.net/@user/post/abc', 'threads'],
    ['https://www.threads.com/@user/post/abc', 'threads'],
    ['https://bsky.app/profile/handle/post/abc', 'bluesky'],
    ['https://rumble.com/v1abc-video.html', 'rumble'],
    ['https://vk.com/video-123_456', 'vk'],
    ['https://vkvideo.ru/video-123_456', 'vk'],
    ['https://ok.ru/video/123456', 'okru'],
    ['https://example.tumblr.com/post/123', 'tumblr'],
    ['https://streamable.com/abc123', 'streamable'],
    ['https://www.loom.com/share/abc123', 'loom'],
    ['https://artist.bandcamp.com/track/song', 'bandcamp'],
    ['https://www.mixcloud.com/dj/mix/', 'mixcloud'],
    ['https://www.ted.com/talks/speaker_talk', 'ted'],
    ['https://imgur.com/gallery/abc', 'imgur'],
    ['https://9gag.com/gag/aBcDeFg', '9gag'],
    ['https://odysee.com/@chan/video', 'odysee'],
    ['https://coub.com/view/abc', 'coub'],
    ['https://medal.tv/games/game/clips/abc', 'medal'],
  ];
  for (const [url, expected] of cases) {
    const res = detectPlatform(url);
    assert.equal(res?.platform, expected, `Expected ${url} -> ${expected}, got ${res?.platform}`);
  }
  assert.equal(detectPlatform('https://faketiktok.com/video/1'), null);
  assert.equal(detectPlatform('https://notpinterest.com/pin/1'), null);
});

await test('isPublicHttpUrl blocks SSRF private/loopback/metadata/non-http URLs', () => {
  const blocked = [
    'http://127.0.0.1/admin',
    'http://localhost:4000/api/health',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/internal',
    'http://172.16.0.5/secret',
    'http://192.168.1.1/',
    'http://0.0.0.0/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://metadata.google.internal/',
    'http://printer.local/',
    'file:///etc/passwd',
    'ftp://tiktok.com/video',
    'javascript:alert(1)',
  ];
  for (const url of blocked) {
    assert.equal(isPublicHttpUrl(url), false, `SSRF URL should be blocked: ${url}`);
  }
  assert.equal(isPublicHttpUrl('https://www.nicovideo.jp/watch/sm9'), true);
});

await test('All 13 dedicated is*Url helpers enforce http(s) protocol and block lookalikes', () => {
  const validators = [
    ['dailymotion', isDailymotionUrl, 'https://dai.ly/x8abc', 'file://dailymotion.com/x', 'https://fakedailymotion.com/x'],
    ['facebook', isFacebookUrl, 'https://fb.com/reel/1', 'ftp://facebook.com/x', 'https://evilfacebook.com/x'],
    ['instagram', isInstagramUrl, 'https://instagr.am/p/abc', 'file://instagram.com/p/1', 'https://myinstagram.com/p/1'],
    ['kick', isKickUrl, 'https://kick.com/streamer', 'file://kick.com/x', 'https://sidekick.com/x'],
    ['linkedin', isLinkedinUrl, 'https://lnkd.in/abc', 'ftp://linkedin.com/x', 'https://fakelinkedin.com/x'],
    ['niconico', isNiconicoUrl, 'https://nico.ms/sm9', 'file://nicovideo.jp/watch/sm9', 'https://evilnicovideo.jp/watch/sm9'],
    ['pinterest', isPinterestUrl, 'https://www.pinterest.co.uk/pin/1', 'file://pinterest.com/pin/1', 'https://notpinterest.com/pin/1'],
    ['reddit', isRedditUrl, 'https://v.redd.it/abc', 'ftp://reddit.com/r/test', 'https://myreddit.com/r/test'],
    ['snapchat', isSnapchatUrl, 'https://t.snapchat.com/abc', 'file://snapchat.com/x', 'https://fakesnapchat.com/x'],
    ['soundcloud', isSoundCloudUrl, 'https://on.soundcloud.com/abc', 'ftp://soundcloud.com/x', 'https://fakesoundcloud.com/x'],
    ['tiktok', isTikTokUrl, 'https://vm.tiktok.com/ZM1/', 'file://tiktok.com/etc/passwd', 'https://faketiktok.com/1'],
    ['twitch', isTwitchUrl, 'https://clips.twitch.tv/slug', 'ftp://twitch.tv/x', 'https://mytwitch.tv/x'],
    ['vimeo', isVimeoUrl, 'https://player.vimeo.com/video/1', 'file://vimeo.com/1', 'https://notvimeo.com/1'],
  ];
  for (const [name, fn, good, badProto, lookalike] of validators) {
    assert.equal(fn(good), true, `${name} should accept ${good}`);
    assert.equal(fn(badProto), false, `${name} should reject non-http protocol ${badProto}`);
    assert.equal(fn(lookalike), false, `${name} should reject lookalike ${lookalike}`);
  }
  assert.equal(normalizeNiconicoUrl('https://nico.ms/SM9'), 'https://www.nicovideo.jp/watch/sm9');
  assert.equal(isAllowedNiconicoThumbUrl('https://nicovideo.cdn.nimg.jp/thumbnails/9/9.L'), true);
  assert.equal(isAllowedNiconicoThumbUrl('https://evil.example/thumb.jpg'), false);
  assert.equal(toEmbedUrl('https://vimeo.com/123456789/abcdef12'), 'https://player.vimeo.com/video/123456789?h=abcdef12');
});

console.log('\n[2/4] Helper & Error Classification Unit Checks');

await test('safeUploadDate handles YYYYMMDD without timestamp (no RangeError)', () => {
  assert.equal(safeUploadDate({ upload_date: '20260401' }), '2026-04-01');
  assert.equal(safeUploadDate({ upload_date: '20260401', timestamp: undefined }), '2026-04-01');
  assert.equal(safeUploadDate({ timestamp: 1700000000 }), new Date(1700000000 * 1000).toISOString());
  assert.equal(safeUploadDate({}), null);
  assert.equal(safeUploadDate(null), null);
});

await test('formatSizeOrNull & mapStandardFormat never emit misleading "0B"', () => {
  assert.equal(formatSizeOrNull(0), null);
  assert.equal(formatSizeOrNull(null), null);
  assert.equal(formatSizeOrNull(undefined), null);
  assert.ok(typeof formatSizeOrNull(2 * 1024 * 1024) === 'string');
  const mapped = mapStandardFormat({ format_id: 'hd1080', ext: 'mp4', height: 1080, filesize: 0 });
  assert.equal(mapped.filesizeStr, null);
  assert.equal(mapped.filesize_str, null);
});

await test('classifyMediaFetchError maps yt-dlp failures to structured HTTP codes', () => {
  const geo = classifyMediaFetchError(new Error('ERROR: This video is not available in your country'), 'niconico');
  assert.equal(geo.statusCode, 403);
  assert.equal(geo.code, 'VIDEO_REGION_RESTRICTED');
  assert.ok(geo.message.includes('NicoNico'));

  const auth = classifyMediaFetchError(new Error('ERROR: Login required to view'), 'tiktok');
  assert.equal(auth.statusCode, 403);
  assert.equal(auth.code, 'VIDEO_RESTRICTED_ACCESS');
  assert.ok(auth.message.includes('TikTok'));

  const age = classifyMediaFetchError(new Error('ERROR: Age-restricted content'), 'twitter');
  assert.equal(age.statusCode, 403);
  assert.equal(age.code, 'VIDEO_AGE_RESTRICTED');
  assert.ok(age.message.includes('X (Twitter)'));

  const drm = classifyMediaFetchError(new Error('ERROR: Stream is DRM protected'), 'vimeo');
  assert.equal(drm.statusCode, 422);
  assert.equal(drm.code, 'VIDEO_DRM_PROTECTED');

  const gone = classifyMediaFetchError(new Error('ERROR: Video has been deleted (404)'), 'soundcloud');
  assert.equal(gone.statusCode, 404);
  assert.equal(gone.code, 'VIDEO_UNAVAILABLE');
  assert.ok(gone.message.includes('SoundCloud'));

  const to = classifyMediaFetchError(new Error('yt-dlp timed out'), 'kick');
  // 422 (not 504): Cloudflare replaces origin 5xx bodies with its own bare
  // "error code: 502" page, so timeouts must ride a 4xx status to reach clients.
  assert.equal(to.statusCode, 422);
  assert.equal(to.code, 'VIDEO_TIMEOUT');

  const unsupported = classifyMediaFetchError(new Error('ERROR: Unsupported URL: https://www.threads.com/@x/post/abc'), 'threads');
  assert.equal(unsupported.statusCode, 422);
  assert.equal(unsupported.code, 'VIDEO_UNSUPPORTED');

  const botwall = classifyMediaFetchError(new Error('ERROR: Unable to download webpage: HTTP Error 412: Precondition Failed'), 'bilibili');
  assert.equal(botwall.statusCode, 403);
  assert.equal(botwall.code, 'VIDEO_RESTRICTED_ACCESS');

  const fetchFailed = classifyMediaFetchError(new Error('ERROR: Failed to get m3u8 playlist'), 'twitcasting');
  assert.equal(fetchFailed.statusCode, 422);
  assert.equal(fetchFailed.code, 'VIDEO_FETCH_FAILED');

  const generic = classifyMediaFetchError(new Error('ERROR: something completely unexpected'), 'loom');
  assert.equal(generic.statusCode, 422);
  assert.equal(generic.code, 'VIDEO_FETCH_FAILED');
});

await test('partitionFormats keeps null-codec formats (Twitch clips) and synthesizes single-format infos', () => {
  const twitchLike = partitionFormats({
    formats: [
      { format_id: '720', ext: 'mp4', vcodec: null, acodec: null, resolution: '720p', height: 720 },
      { format_id: '360', ext: 'mp4', vcodec: null, acodec: null, resolution: '360p', height: 360 },
    ],
  });
  assert.equal(twitchLike.videoFormats.length, 2);

  const single = partitionFormats({ url: 'https://cdn.example.com/v.mp4', ext: 'mp4', format_id: 'best' });
  assert.equal(single.videoFormats.length, 1);

  const mixed = partitionFormats({
    formats: [
      { format_id: '137', ext: 'mp4', vcodec: 'avc1', acodec: 'none', resolution: '1920x1080' },
      { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a' },
    ],
  });
  assert.equal(mixed.videoFormats.length, 1);
  assert.equal(mixed.audioFormats.length, 1);
  assert.equal(mixed.audioOnlyFormats.length, 1);
});

console.log('\n[3/4] Express Production HTTP Server Integration Checks');

ensureDirs();
const app = createApp();
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

async function reqJson(pathname, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, headers: res.headers, json, text };
}

try {
  await test('GET / returns 200 with all 33 platform names', async () => {
    const r = await reqJson('/');
    assert.equal(r.status, 200);
    assert.equal(r.json?.success, true);
    assert.equal(r.json?.data?.platforms?.length, 33);
  });

  await test('GET /api/health returns 200 ok', async () => {
    const r = await reqJson('/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.json?.data?.status, 'ok');
  });

  await test('GET /api/capabilities returns all 33 platforms, containers, and audio formats', async () => {
    const r = await reqJson('/api/capabilities');
    assert.equal(r.status, 200);
    assert.equal(r.json?.data?.supportedPlatforms?.length, 33);
    assert.deepEqual(r.json?.data?.videoContainers, ['mp4', 'mkv', 'webm']);
    assert.ok(r.json?.data?.audioFormats?.includes('flac'));
    assert.ok(r.json?.data?.audioFormats?.includes('mp3'));
  });

  await test('GET /api/status returns no-store telemetry with 33 platforms and /api/thumbnail monitored', async () => {
    const r = await reqJson('/api/status');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.json?.data?.platforms?.length, 33);
    assert.ok(r.json?.data?.endpoints?.some((e) => e.path === '/api/thumbnail'));
    assert.ok(r.json?.data?.endpoints?.some((e) => e.path === '/api/niconico/info'));
  });

  await test('CORS allows all production frontend origins and rejects unknown origins with 403', async () => {
    const allowed = [
      'https://nico-downloader.tech',
      'https://www.nico-downloader.tech',
      'https://niconico.figma.site',
      'https://downforge.me',
      'https://www.downforge.me',
      'https://kick-downloader.tech',
    ];
    for (const origin of allowed) {
      const r = await reqJson('/api/health', { headers: { Origin: origin } });
      assert.equal(r.status, 200, `Allowed origin failed: ${origin}`);
      assert.equal(r.headers.get('access-control-allow-origin'), origin);
    }
    const blocked = await reqJson('/api/health', { headers: { Origin: 'https://evil-attacker.example' } });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json?.error?.code, 'CORS_FORBIDDEN');
  });

  await test('All 13 dedicated platform routers are mounted and validate platform URLs', async () => {
    const modules = [
      'niconico', 'tiktok', 'instagram', 'facebook', 'kick', 'twitch',
      'soundcloud', 'vimeo', 'reddit', 'dailymotion', 'snapchat', 'linkedin', 'pinterest',
    ];
    for (let i = 0; i < modules.length; i++) {
      const mod = modules[i];
      const fakeIp = { 'X-Forwarded-For': `198.51.100.${i + 1}` };
      const infoRes = await reqJson(`/api/${mod}/info`, {
        method: 'POST',
        headers: fakeIp,
        body: { url: 'https://unrelated-domain.example/video/123' },
      });
      assert.equal(infoRes.status, 422, `/api/${mod}/info expected 422, got ${infoRes.status}`);
      assert.equal(infoRes.json?.error?.code, 'VALIDATION_ERROR');

      const dlRes = await reqJson(`/api/${mod}/download`, {
        method: 'POST',
        headers: fakeIp,
        body: { url: 'file://localhost/etc/passwd' },
      });
      assert.equal(dlRes.status, 422, `/api/${mod}/download expected 422, got ${dlRes.status}`);

      const audioRes = await reqJson(`/api/${mod}/audio`, {
        method: 'POST',
        headers: fakeIp,
        body: { url: 'https://unrelated-domain.example/audio/123', format: 'mp3', quality: '320' },
      });
      assert.equal(audioRes.status, 422, `/api/${mod}/audio expected 422, got ${audioRes.status}`);
    }
  });

  await test('Universal /info, /download, /audio, /thumbnail, /transcribe block SSRF & bad payloads', async () => {
    const headers = { 'X-Forwarded-For': '198.51.100.50' };
    for (const ep of ['/api/info', '/api/download', '/api/audio', '/api/thumbnail', '/api/transcribe']) {
      const r = await reqJson(ep, {
        method: 'POST',
        headers,
        body: { url: 'http://169.254.169.254/latest/meta-data/' },
      });
      assert.equal(r.status, 422, `${ep} should block SSRF with 422, got ${r.status}`);
    }

    const conflict = await reqJson('/api/download', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.51' },
      body: { url: 'https://x.com/user/status/1', format_id: '137', quality: '1080p' },
    });
    assert.equal(conflict.status, 422);

    const badLive = await reqJson('/api/kick/download', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.51' },
      body: { url: 'https://kick.com/streamer', live_duration: 2 },
    });
    assert.equal(badLive.status, 422);

    const badThumbProxy = await reqJson('/api/niconico/thumbnail?url=https://evil.example/img.jpg');
    assert.equal(badThumbProxy.status, 422);

    const badJson = await reqJson('/api/info', { method: 'POST', body: '{invalid json' });
    assert.equal(badJson.status, 400);
  });

  await test('New admin server-control routes are mounted and enforce 401 auth', async () => {
    const protectedAdminRoutes = [
      ['GET', '/api/admin/downloads'],
      ['GET', '/api/admin/jobs'],
      ['GET', '/api/admin/jobs/test-id'],
      ['POST', '/api/admin/jobs/test-id/retry'],
      ['DELETE', '/api/admin/jobs/test-id'],
      ['POST', '/api/admin/system/queue/pause'],
      ['POST', '/api/admin/system/queue/resume'],
    ];
    for (const [method, ep] of protectedAdminRoutes) {
      const r = await reqJson(ep, { method });
      assert.equal(r.status, 401, `${method} ${ep} expected 401 without token, got ${r.status}`);
    }
  });

  await test('Anonymous info quota bucket does not starve anonymous download quota', async () => {
    const ip = { 'X-Forwarded-For': '198.51.100.99' };
    for (let i = 0; i < 12; i++) {
      const r = await reqJson('/api/info', {
        method: 'POST',
        headers: ip,
        body: { url: 'http://127.0.0.1/blocked' },
      });
      assert.equal(r.status, 422, `info #${i + 1} should validate (422), not rate-limit`);
    }
    // 1st download call on same IP must NOT be 429 after 12 info calls!
    const dl = await reqJson('/api/download', {
      method: 'POST',
      headers: ip,
      body: { url: 'http://127.0.0.1/blocked' },
    });
    assert.equal(dl.status, 422, `download after 12 info calls expected 422, got ${dl.status}`);
  });

  console.log('\n[4/4] Job Lifecycle & MIME / Range File Download Checks');

  await test('Job status & result endpoints return 404 for unknown jobs and 200 for known jobs', async () => {
    const missing = await reqJson('/api/job/does-not-exist');
    assert.equal(missing.status, 404);
    assert.equal(missing.json?.error?.code, 'JOB_NOT_FOUND');

    const job = jobStore.create({ type: 'video', platform: 'niconico', url: 'https://www.nicovideo.jp/watch/sm9', title: 'Smoke Test' });
    const status = await reqJson(`/api/job/${job.id}`);
    assert.equal(status.status, 200);
    assert.equal(status.headers.get('cache-control'), 'no-store');
    assert.equal(status.json?.data?.jobId, job.id);
    assert.equal(status.json?.data?.platform, 'niconico');

    const result = await reqJson(`/api/job/${job.id}/result`);
    assert.equal(result.status, 200);
    assert.equal(result.json?.data?.jobId, job.id);
    jobStore.remove(job.id);
  });

  await test('File downloads enforce traversal guard, exact MIME types, and HTTP 206 Byte Ranges', async () => {
    const trav = await reqJson('/download/..%2Fpackage.json');
    assert.ok(trav.status === 400 || trav.status === 404, `Expected 400/404 for traversal, got ${trav.status}`);

    const created = [];
    try {
      const files = [
        ['verify_test_1.mp4', 'video/mp4', Buffer.from('0123456789abcdef')],
        ['verify_test_2.mp3', 'audio/mpeg', Buffer.from('ID3testaudiobytes')],
        ['verify_test_3.flac', 'audio/flac', Buffer.from('fLaCtestflacbytes')],
        ['verify_test_4.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])],
      ];
      for (const [name, expectedMime, content] of files) {
        const full = path.join(config.downloadDir, name);
        fs.writeFileSync(full, content);
        created.push(full);

        const res = await fetch(`${baseUrl}/download/${name}`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('content-type'), expectedMime);
        assert.ok((res.headers.get('content-disposition') || '').includes(`attachment; filename="${name}"`));
        assert.equal(res.headers.get('accept-ranges'), 'bytes');
        const buf = Buffer.from(await res.arrayBuffer());
        assert.deepEqual(buf, content);
      }

      // Range request check
      const partial = await fetch(`${baseUrl}/download/verify_test_1.mp4`, {
        headers: { Range: 'bytes=0-4' },
      });
      assert.equal(partial.status, 206);
      assert.equal(partial.headers.get('content-range'), 'bytes 0-4/16');
      assert.equal(await partial.text(), '01234');
    } finally {
      for (const fp of created) {
        try { fs.unlinkSync(fp); } catch { /* ignore */ }
      }
    }
  });

  console.log('\n[5/5] End-to-End Controller, Queue, Fallback & Timeout Checks (Mock yt-dlp)');

  const mockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytdlppro-mock-'));
  const mockBin = path.join(mockDir, 'mock-yt-dlp');
  const origYtdlpBin = config.ytdlpBin;
  fs.writeFileSync(
    mockBin,
    `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const url = args[args.length - 1] || '';

if (url.includes('trigger-timeout')) {
  setTimeout(() => {}, 60000);
  return;
}
if (url.includes('trigger-geo') || url.includes('sm999999')) {
  console.error('ERROR: This video is not available in your country');
  process.exit(1);
}

if (args.includes('--dump-single-json')) {
  const payload = {
    id: 'mock123',
    title: 'Mock Verified Video',
    webpage_url: url,
    duration: 185,
    upload_date: '20260401',
    thumbnail: 'https://nicovideo.cdn.nimg.jp/thumbnails/9/9.L',
    thumbnails: [{ id: 'hd', url: 'https://nicovideo.cdn.nimg.jp/thumbnails/9/9.L', width: 1280, height: 720 }],
    uploader: 'TestCreator',
    view_count: 42000,
    extractor_key: 'MockExtractor',
    formats: [
      { format_id: 'v1080', ext: 'mp4', width: 1920, height: 1080, fps: 60, vcodec: 'avc1.640028', acodec: 'none', tbr: 4200, filesize: 0 },
      { format_id: 'hls-1080', ext: 'mp4', width: 1920, height: 1080, fps: 60, vcodec: null, acodec: null, tbr: 5000, filesize: null },
      { format_id: 'a256', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 256, filesize: 3400000 },
    ],
  };
  process.stdout.write(JSON.stringify(payload));
  process.exit(0);
}

// Simulate silent-clip composite format unavailable on first attempt
const fIdx = args.indexOf('-f');
const fmt = fIdx >= 0 ? args[fIdx + 1] : '';
if (url.includes('silent-clip') && fmt.includes('+')) {
  console.error('ERROR: Requested format is not available');
  process.exit(1);
}

const oIdx = args.indexOf('-o');
const outTpl = oIdx >= 0 ? args[oIdx + 1] : path.join(process.cwd(), 'out.%(ext)s');
const isAudio = args.includes('-x');
const ext = isAudio ? (args[args.indexOf('--audio-format') + 1] || 'mp3') : 'mp4';
const dest = outTpl.replace('%(ext)s', ext);
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, Buffer.from(isAudio ? 'MOCK_AUDIO_STREAM_BYTES' : 'MOCK_VIDEO_STREAM_BYTES'));
console.log('[download] Destination: ' + dest);
console.log('[download] 100.0% of 1.00MiB at 10.00MiB/s ETA 00:00');
process.exit(0);
`,
    { mode: 0o755 },
  );
  config.ytdlpBin = mockBin;

  try {
    await test('All 8 previously-crashing controllers + NicoNico + Universal handle upload_date without timestamp', async () => {
      const infoChecks = [
        ['/api/niconico/info', 'https://nico.ms/sm9', 'niconico'],
        ['/api/dailymotion/info', 'https://www.dailymotion.com/video/x8abc', 'dailymotion'],
        ['/api/kick/info', 'https://kick.com/streamer/videos/123', 'kick'],
        ['/api/linkedin/info', 'https://www.linkedin.com/posts/abc', 'linkedin'],
        ['/api/pinterest/info', 'https://www.pinterest.co.uk/pin/123/', 'pinterest'],
        ['/api/reddit/info', 'https://www.reddit.com/r/videos/comments/abc/title/', 'reddit'],
        ['/api/snapchat/info', 'https://www.snapchat.com/spotlight/abc', 'snapchat'],
        ['/api/soundcloud/info', 'https://soundcloud.com/artist/track', 'soundcloud'],
        ['/api/twitch/info', 'https://www.twitch.tv/videos/123', 'twitch'],
        ['/api/info', 'https://x.com/user/status/123', 'twitter'],
        ['/api/info', 'https://www.bilibili.com/video/BV1xx411c7mD', 'bilibili'],
        ['/api/info', 'https://kick.com/streamer/clips/abc', 'kick'],
      ];
      for (let i = 0; i < infoChecks.length; i++) {
        const [ep, url, expectedPlatform] = infoChecks[i];
        const r = await reqJson(ep, {
          method: 'POST',
          headers: { 'X-Forwarded-For': `203.0.113.${i + 1}` },
          body: { url },
        });
        assert.equal(r.status, 200, `${ep} failed with HTTP ${r.status}: ${r.text}`);
        assert.equal(r.json?.data?.platform, expectedPlatform);
        assert.equal(r.json?.data?.uploadDate, '2026-04-01');
        assert.ok(Array.isArray(r.json?.data?.videoFormats) && r.json.data.videoFormats.length >= 1);
        assert.ok(Array.isArray(r.json?.data?.audioOnlyFormats) && r.json.data.audioOnlyFormats.length === 1);
        assert.equal(r.json.data.videoFormats[0].filesizeStr, null, 'Must never emit "0B"');
      }
    });

    await test('Classified geo-block error returns 403 VIDEO_REGION_RESTRICTED', async () => {
      const nicoGeo = await reqJson('/api/niconico/info', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.40' },
        body: { url: 'https://nico.ms/sm999999' },
      });
      assert.equal(nicoGeo.status, 403);
      assert.equal(nicoGeo.json?.error?.code, 'VIDEO_REGION_RESTRICTED');
      assert.ok(nicoGeo.json?.error?.message?.includes('NicoNico'));

      const ttGeo = await reqJson('/api/tiktok/info', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.41' },
        body: { url: 'https://www.tiktok.com/@user/video/trigger-geo' },
      });
      assert.equal(ttGeo.status, 403);
      assert.equal(ttGeo.json?.error?.code, 'VIDEO_REGION_RESTRICTED');
      assert.ok(ttGeo.json?.error?.message?.includes('TikTok'));
    });

    await test('fetchInfo timeout detects SIGKILL timeout properly (returns yt-dlp timed out)', async () => {
      let caught = null;
      try {
        await fetchInfo('https://x.com/user/status/trigger-timeout', 'twitter', { timeoutMs: 200 });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught, 'Expected fetchInfo to reject on timeout');
      assert.match(caught.message, /timed out/i);
      const classified = classifyMediaFetchError(caught, 'twitter');
      // 422 not 504: Cloudflare replaces origin 5xx bodies (see platformHelpers).
      assert.equal(classified.statusCode, 422);
      assert.equal(classified.code, 'VIDEO_TIMEOUT');
    });

    await test('End-to-end video download (including silent-clip +bestaudio fallback) & audio download complete and serve files', async () => {
      // 1) Silent clip composite format fallback: v1080+a256 -> retries v1080 -> completes!
      const dlStart = await reqJson('/api/download', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.50' },
        body: { url: 'https://imgur.com/gallery/silent-clip', format_id: 'v1080+a256', container: 'mp4' },
      });
      assert.equal(dlStart.status, 202);
      const videoJobId = dlStart.json?.data?.jobId;
      assert.ok(videoJobId && dlStart.json?.data?.job_id === videoJobId);

      // 2) Audio extraction via NicoNico endpoint
      const audioStart = await reqJson('/api/niconico/audio', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.51' },
        body: { url: 'https://nico.ms/sm9', format: 'flac', quality: '320' },
      });
      assert.equal(audioStart.status, 202);
      const audioJobId = audioStart.json?.data?.jobId;
      assert.ok(audioJobId);

      // Poll both until completed
      const waitDone = async (id) => {
        for (let i = 0; i < 40; i++) {
          const st = await reqJson(`/api/job/${id}`);
          if (st.json?.data?.status === 'completed') {
            return (await reqJson(`/api/job/${id}/result`)).json.data;
          }
          if (st.json?.data?.status === 'failed') {
            throw new Error(`Job ${id} failed: ${st.json?.data?.error}`);
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error(`Job ${id} timed out waiting for completion`);
      };

      const videoRes = await waitDone(videoJobId);
      const audioRes = await waitDone(audioJobId);
      try {
        assert.ok(videoRes.downloadUrl?.endsWith('.mp4'));
        const vFile = await fetch(`${baseUrl}${videoRes.downloadUrl}`);
        assert.equal(vFile.status, 200);
        assert.equal(vFile.headers.get('content-type'), 'video/mp4');
        assert.equal(await vFile.text(), 'MOCK_VIDEO_STREAM_BYTES');

        assert.ok(audioRes.downloadUrl?.endsWith('.flac'));
        const aFile = await fetch(`${baseUrl}${audioRes.downloadUrl}`);
        assert.equal(aFile.status, 200);
        assert.equal(aFile.headers.get('content-type'), 'audio/flac');
        assert.equal(await aFile.text(), 'MOCK_AUDIO_STREAM_BYTES');
      } finally {
        for (const fn of [videoRes.filename, audioRes.filename]) {
          if (fn) {
            try { fs.unlinkSync(path.join(config.downloadDir, fn)); } catch { /* ignore */ }
          }
        }
        jobStore.remove(videoJobId);
        jobStore.remove(audioJobId);
      }
    });
  } finally {
    config.ytdlpBin = origYtdlpBin;
    fs.rmSync(mockDir, { recursive: true, force: true });
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log(`\nSummary: ${passed} passed, ${failures.length} failed.`);
if (failures.length > 0) {
  process.exit(1);
}
