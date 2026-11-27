"""Kick VOD fallback for the post-2026 playback API.

Kick retired the endpoint used by older bundled extractors
(`https://kick.com/api/v1/video/<id>`), which now returns HTTP 404. yt-dlp
upstream moved to the playback API in late 2026, but servers that still run
an older binary keep failing with:

    [kick:vod] ...: Downloading API JSON
    ERROR: ... HTTP Error 404: Not Found

This plugin overrides KickVODIE and tries the bundled extractor first, so a
newer yt-dlp keeps using its own (maintained) implementation. Only when the
legacy endpoint is gone does it fall back to the current API:

    POST https://web.kick.com/api/v1/stream/<video_id>/playback
         -> playback_url.vod (HLS manifest) + video_session.creator_id
    GET  https://web.kick.com/api/v1/channels/<creator_id>/videos
         -> title, duration, thumbnail, channel, view count, ...

Layout: plugins/yt_dlp_plugins/extractor/*.py, loaded with `--plugin-dirs`
pointing at the repo root (see src/core/ytdlp.js).
"""

import json
import re

from yt_dlp.extractor.kick import KickVODIE
from yt_dlp.utils import (
    ExtractorError,
    int_or_none,
    parse_iso8601,
    url_or_none,
)

_API_BASE = 'https://web.kick.com/api/v1'
_API_HEADERS = {
    'Accept': 'application/json',
    'Origin': 'https://kick.com',
    'Referer': 'https://kick.com/',
}
_STALE_API_RE = re.compile(r'404|not found|no query results', re.I)


def _availability(status):
    return {
        'sub_only': 'subscriber_only',
        'private': 'private',
        'public': 'public',
    }.get(status)


class KickVODFallbackIE(KickVODIE, plugin_name='kickvodfallback'):
    def _real_extract(self, url):
        try:
            return super()._real_extract(url)
        except Exception as err:
            # Only take over when the bundled extractor is calling a retired
            # endpoint (404) or the response shape changed (KeyError). Auth,
            # geo and subscriber errors keep their original meaning.
            if not (_STALE_API_RE.search(str(err)) or isinstance(err, KeyError)):
                raise
            self.report_warning(
                'bundled Kick extractor failed (%s); retrying with the current playback API' % err)

        video_id = self._match_id(url)
        playback = self._download_json(
            '%s/stream/%s/playback' % (_API_BASE, video_id),
            video_id,
            note='Downloading playback JSON',
            headers=dict(_API_HEADERS, **{'Content-Type': 'application/json'}),
            data=json.dumps({
                'video_player': {'player': {}},
                'video_session': {},
                'user_session': {'non_personalised_ads': True},
            }).encode(),
            expected_status=404,
            impersonate=True,
        ) or {}

        error = playback.get('data')
        if isinstance(error, dict):
            message = ': '.join(filter(None, (
                str(error.get('type') or ''), str(error.get('details') or ''))))
            raise ExtractorError(
                message or 'Kick playback API returned an error', expected=True)

        playback_url = playback.get('playback_url') or {}
        video_session = playback.get('video_session') or {}
        m3u8_url = url_or_none(playback_url.get('vod')) or url_or_none(playback_url.get('live'))

        creator_id = video_session.get('creator_id')
        video_data = {}
        if creator_id:
            videos = self._download_json(
                '%s/channels/%s/videos' % (_API_BASE, creator_id),
                video_id,
                note='Downloading video metadata',
                headers=_API_HEADERS,
                fatal=False,
                impersonate=True,
            ) or {}
            for item in videos.get('data') or []:
                if isinstance(item, dict) and item.get('id') == video_id:
                    video_data = item
                    break

        channel = video_data.get('channel') or {}
        category = video_data.get('category') or {}
        status = video_data.get('status') or ''
        availability = _availability(status)
        is_live = video_data.get('is_live')
        if is_live is None:
            is_live = video_session.get('video_stream_status') == 'live'

        if not m3u8_url:
            if availability == 'subscriber_only':
                self.raise_login_required(
                    'This Kick video requires a channel subscription',
                    metadata_available=True)
            raise ExtractorError(
                'Kick did not return a playback URL for this video', expected=True)

        thumbnail = (video_data.get('thumbnail') or {}).get('src') \
            or playback_url.get('thumbnail')

        return {
            'id': video_id,
            'title': video_data.get('title') or video_session.get('video_title'),
            'duration': int_or_none(video_data.get('duration'))
            or int_or_none(video_session.get('video_duration')),
            'timestamp': parse_iso8601(video_data.get('start_time')),
            'thumbnail': url_or_none(thumbnail),
            'uploader': channel.get('username'),
            'uploader_id': channel.get('slug'),
            'channel': channel.get('username'),
            'channel_id': str(creator_id) if creator_id is not None else None,
            'view_count': int_or_none(video_data.get('viewer_count')),
            'categories': [category['name']] if category.get('name') else None,
            'age_limit': 18 if video_data.get('is_mature') else None,
            'availability': availability,
            'is_live': is_live,
            'formats': self._extract_m3u8_formats(m3u8_url, video_id, 'mp4'),
        }
