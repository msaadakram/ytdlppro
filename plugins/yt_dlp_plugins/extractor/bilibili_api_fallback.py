"""Bilibili public-API fallback for HTTP 412 risk-control blocks.

The bundled BiliBili extractor downloads the watch page, which Bilibili's
risk control rejects with HTTP 412 (Precondition Failed) from most
datacenter IPs. The public JSON API (view + playurl) answers the same
requests fine once it carries the anonymous buvid device cookies issued by
the finger/spi endpoint, so this plugin tries the bundled extractor first
(it still works from clean IPs) and falls back to the API on 412/403-style
blocks.

    GET https://api.bilibili.com/x/frontend/finger/spi        -> buvid3/buvid4
    GET https://api.bilibili.com/x/web-interface/view         -> metadata/cid
    GET https://api.bilibili.com/x/player/playurl?fnval=16    -> DASH formats
    GET https://api.bilibili.com/x/player/playurl?fnval=0     -> durl fallback

Layout: plugins/yt_dlp_plugins/extractor/*.py, loaded with `--plugin-dirs`
pointing at the repo root (see src/core/ytdlp.js).
"""

import re

from yt_dlp.extractor.bilibili import BiliBiliIE
from yt_dlp.extractor.common import InfoExtractor
from yt_dlp.utils import ExtractorError, int_or_none, traverse_obj, url_or_none

_API = 'https://api.bilibili.com'
_UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
       '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36')
_VIDEO_ID_RE = re.compile(r'(?:/video/(?P<bvid>BV[\w]+)|/video/av(?P<aid>\d+)|[?&]bvid=(?P<bvid2>BV[\w]+))')
_BLOCKED_RE = re.compile(r'412|precondition|blocked|forbidden|403', re.I)
_CODECID_VCODEC = {7: 'avc1', 12: 'hvc1', 13: 'av01'}


class _BilibiliApiMixin(InfoExtractor):
    def _bili_headers(self, video_id):
        spi = self._download_json(
            f'{_API}/x/frontend/finger/spi', video_id,
            note='Getting buvid device cookies', fatal=False,
            headers={'User-Agent': _UA}) or {}
        data = spi.get('data') or {}
        cookie = ''
        if data.get('b_3'):
            cookie += f"buvid3={data['b_3']}; "
        if data.get('b_4'):
            cookie += f"buvid4={data['b_4']}; "
        cookie += 'b_nut=100'
        return {
            'User-Agent': _UA,
            'Referer': 'https://www.bilibili.com/',
            'Cookie': cookie,
        }

    def _extract_via_api(self, url):
        match = _VIDEO_ID_RE.search(url)
        if not match:
            raise ExtractorError(f'No Bilibili video id found in URL: {url}', expected=True)
        bvid = match.group('bvid') or match.group('bvid2')
        aid = match.group('aid')
        video_id = bvid or aid

        headers = self._bili_headers(video_id)
        view_query = f'bvid={bvid}' if bvid else f'aid={aid}'
        view = self._download_json(
            f'{_API}/x/web-interface/view?{view_query}', video_id,
            note='Downloading video metadata via API', headers=headers, fatal=False) or {}
        if view.get('code') != 0:
            raise ExtractorError(
                f"Bilibili API error {view.get('code')}: {view.get('message') or 'unknown'}",
                expected=True)
        data = view.get('data') or {}
        bvid = data.get('bvid') or bvid
        aid = data.get('aid') or aid

        pages = data.get('pages') or [{}]
        page_match = re.search(r'[?&]p=(\d+)', url)
        page_idx = int(page_match.group(1)) - 1 if page_match else 0
        page = pages[page_idx] if 0 <= page_idx < len(pages) else pages[0]
        cid = page.get('cid')

        # Prefer durl (single progressive MP4, fnval=0): the DASH segment
        # (.m4s) URLs are rejected with HTTP 567/403 risk-control responses
        # when fetched by yt-dlp's downloader, while durl downloads cleanly
        # (verified locally). DASH remains as a fallback when no durl exists.
        referer = {k: headers[k] for k in ('Referer', 'User-Agent', 'Cookie')}
        formats = []
        durl_query = f'cid={cid}&fnval=0&qn=80&fourk=1' + (f'&bvid={bvid}' if bvid else f'&aid={aid}')
        durl = self._download_json(
            f'{_API}/x/player/playurl?{durl_query}', video_id,
            note='Downloading durl via API', headers=headers, fatal=False) or {}
        _QN_HEIGHT = {127: 2160, 120: 2160, 116: 1080, 80: 1080, 74: 720, 64: 720, 32: 480, 16: 360}
        for d in (durl.get('data') or {}).get('durl') or []:
            media_url = url_or_none(d.get('url'))
            if not media_url:
                continue
            height = _QN_HEIGHT.get(d.get('quality'))
            formats.append({
                'format_id': f"durl-{d.get('quality') or d.get('order') or '0'}",
                'url': media_url,
                'ext': 'mp4',
                'height': height,
                'resolution': f'{height}p' if height else None,
                'filesize': int_or_none(d.get('size')),
                'http_headers': referer,
            })

        if not formats:
            play_query = f'cid={cid}&fnval=16' + (f'&bvid={bvid}' if bvid else f'&aid={aid}')
            play = self._download_json(
                f'{_API}/x/player/playurl?{play_query}', video_id,
                note='Downloading playurl via API', headers=headers, fatal=False) or {}
            dash = (play.get('data') or {}).get('dash') or {}
            for v in dash.get('video') or []:
                media_url = url_or_none(v.get('baseUrl') or v.get('base_url'))
                if not media_url:
                    continue
                formats.append({
                    'format_id': f"dash-{v.get('id')}",
                    'url': media_url,
                    'ext': 'mp4',
                    'width': int_or_none(v.get('width')),
                    'height': int_or_none(v.get('height')),
                    'tbr': int_or_none(v.get('bandwidth')) // 1000 if v.get('bandwidth') else None,
                    'vcodec': v.get('codecs') or _CODECID_VCODEC.get(v.get('codecid'), 'avc1'),
                    'acodec': 'none',
                    'http_headers': referer,
                })
            for a in dash.get('audio') or []:
                media_url = url_or_none(a.get('baseUrl') or a.get('base_url'))
                if not media_url:
                    continue
                formats.append({
                    'format_id': f"audio-{a.get('id')}",
                    'url': media_url,
                    'ext': 'm4a',
                    'tbr': int_or_none(a.get('bandwidth')) // 1000 if a.get('bandwidth') else None,
                    'vcodec': 'none',
                    'acodec': a.get('codecs') or 'mp4a.40.2',
                    'http_headers': referer,
                })

        if not formats:
            raise ExtractorError(
                'Bilibili API returned no playable formats (video may be premium, region-locked, or removed)',
                expected=True)

        subtitles = {}
        for sub in traverse_obj(data, ('subtitle', 'list', ..., {dict})) or []:
            sub_url = url_or_none(sub.get('subtitle_url'))
            if sub_url:
                lang = sub.get('lan') or 'ai'
                subtitles.setdefault(lang, []).append({
                    'url': sub_url, 'ext': 'srt', 'name': sub.get('lan_doc') or lang,
                })

        owner = data.get('owner') or {}
        stat = data.get('stat') or {}
        return {
            'id': bvid or str(aid),
            'title': data.get('title'),
            'description': data.get('desc'),
            'thumbnail': url_or_none(data.get('pic')),
            'timestamp': int_or_none(data.get('pubdate')),
            'duration': int_or_none(page.get('duration')) or int_or_none(data.get('duration')),
            'uploader': owner.get('name'),
            'uploader_id': str(owner['mid']) if owner.get('mid') is not None else None,
            'view_count': int_or_none(stat.get('view')),
            'like_count': int_or_none(stat.get('like')),
            'comment_count': int_or_none(stat.get('reply')),
            'subtitles': subtitles or None,
            'formats': formats,
        }


class BilibiliApiFallbackIE(BiliBiliIE, _BilibiliApiMixin, plugin_name='bilibiliapifallback'):
    def _real_extract(self, url):
        try:
            return super()._real_extract(url)
        except Exception as err:
            if not _BLOCKED_RE.search(str(err)):
                raise
            self.report_warning(
                f'bundled Bilibili extractor was blocked ({err}); retrying via public API')
        return self._extract_via_api(url)


class BilibiliShortApiIE(_BilibiliApiMixin, InfoExtractor, plugin_name='bilibilishortapi'):
    _VALID_URL = r'https?://b23\.tv/[\w-]+'

    def _real_extract(self, url):
        video_id = self._match_id(url)
        _, urlh = self._download_webpage_handle(
            url, video_id, note='Resolving b23.tv shortlink', fatal=False,
            headers={'User-Agent': _UA})
        resolved = urlh.geturl() if urlh is not None else url
        if not _VIDEO_ID_RE.search(resolved):
            raise ExtractorError(f'Unable to resolve b23.tv shortlink: {url}', expected=True)
        return self._extract_via_api(resolved)
