"""TwitCasting fallback for the post-2025 player pages.

Upstream's TwitCastingIE requires a `data-movie-playlist` / `data-movie-url`
attribute on the movie page. TwitCasting no longer renders those attributes
for non-browser clients (the served HTML is a metadata shell; the playlist
is injected only for genuine browser sessions), so upstream fails with
"Failed to get m3u8 playlist" on every archive.

This plugin tries the bundled extractor first, then:
  1. re-fetches the page with Chrome impersonation + browser headers and
     scans for playlist attributes / m3u8 URLs (covers clients the server
     does render full markup for), and
  2. asks streamserver.php (the endpoint streamlink uses) with browser
     headers — accepting the result ONLY when the returned movie id matches
     the requested one, so an archive URL can never silently resolve to the
     channel's latest stream.
If neither yields a playlist, the archive needs a logged-in browser
session; say so instead of failing with an opaque upstream error.

Layout: plugins/yt_dlp_plugins/extractor/*.py, loaded with `--plugin-dirs`
pointing at the repo root (see src/core/ytdlp.js).
"""

import json
import re

from yt_dlp.extractor.twitcasting import TwitCastingIE
from yt_dlp.utils import ExtractorError, int_or_none, traverse_obj, url_or_none

_HEADERS = {
    'User-Agent': ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                   '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'),
    'Origin': 'https://twitcasting.tv',
    'Referer': 'https://twitcasting.tv/',
}
_M3U8_RE = re.compile(r'https?://[^"\'\s\\]+\.m3u8[^"\'\s\\]*')
_FALLBACK_RE = re.compile(r'm3u8 playlist|login|403|forbidden', re.I)


def _urls_from_playlist_attr(webpage):
    urls = []
    match = re.search(r'data-movie-playlist=(["\'])(.*?)\1', webpage, re.S)
    if match:
        try:
            playlist = json.loads(match.group(2).replace('&quot;', '"'))
            for entry in traverse_obj(playlist, {dict}) or []:
                for item in traverse_obj(entry, ('items', ..., {dict})) or []:
                    url = url_or_none(item.get('source') if isinstance(item.get('source'), str) else traverse_obj(item, ('source', 'url')))
                    if url:
                        urls.append(url)
                    src = item.get('src')
                    if isinstance(src, str) and '.m3u8' in src:
                        urls.append(src)
        except Exception:
            pass
    match = re.search(r'data-movie-url=(["\'])(.+?)\1', webpage)
    if match and '.m3u8' in match.group(2):
        urls.append(match.group(2))
    return urls


class TwitCastingFallbackIE(TwitCastingIE, plugin_name='twitcastingfallback'):
    def _real_extract(self, url):
        try:
            return super()._real_extract(url)
        except Exception as err:
            if not _FALLBACK_RE.search(str(err)):
                raise
            self.report_warning(
                'bundled TwitCasting extractor could not obtain the playlist; retrying with impersonated headers')

        uploader_id, video_id = self._match_valid_url(url).groups()
        webpage = self._download_webpage(
            url, video_id, note='Re-fetching movie page with browser headers',
            headers=_HEADERS, impersonate=True, fatal=False) or ''

        def meta(name):
            return self._html_search_meta(name, webpage, default=None)

        title = meta('og:title') or f'TwitCasting {video_id}'
        thumbnail = meta('og:image')
        description = meta('og:description')

        m3u8_urls = _urls_from_playlist_attr(webpage)
        is_live = False
        if not m3u8_urls:
            found = _M3U8_RE.findall(webpage)
            m3u8_urls = list(dict.fromkeys(found))

        if not m3u8_urls:
            stream_data = self._download_json(
                'https://twitcasting.tv/streamserver.php', video_id,
                note='Downloading streamserver info', fatal=False,
                query={'target': uploader_id, 'mode': 'client', 'player': 'pc_web'},
                headers=_HEADERS, impersonate=True) or {}
            returned_id = traverse_obj(stream_data, ('movie', 'id', {int_or_none}))
            # streamserver ignores archive ids and answers for the channel's
            # latest movie; only trust it when it is the requested video.
            if returned_id is not None and str(returned_id) == str(video_id):
                is_live = bool(traverse_obj(stream_data, ('movie', 'live')))
                m3u8_urls = [
                    u for u in traverse_obj(stream_data, (
                        'tc-hls', 'streams', {dict.values}, {url_or_none})) or []
                ]

        if not m3u8_urls:
            self.raise_login_required(
                'TwitCasting requires a logged-in browser session to obtain the playlist URL for this archive',
                metadata_available=True)

        formats = []
        for m3u8_url in m3u8_urls:
            formats.extend(self._extract_m3u8_formats(
                m3u8_url, video_id, 'mp4', headers=self._M3U8_HEADERS))

        return {
            'id': video_id,
            'title': title,
            'description': description,
            'thumbnail': thumbnail,
            'uploader_id': uploader_id,
            'is_live': is_live,
            'formats': formats,
        }
