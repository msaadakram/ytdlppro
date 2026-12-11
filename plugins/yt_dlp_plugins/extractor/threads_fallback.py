"""Threads (Barcelona) extractor via the logged-out GraphQL surface.

yt-dlp upstream dropped Threads support (threads.net now redirects to
threads.com, which no bundled extractor matches: "Unsupported URL"). The
Threads web app still serves post data to logged-out clients through its
persisted Relay queries when the request carries the crawler relay-provider
flags and an LSD token scraped from a public page:

    POST https://www.threads.com/api/graphql
      doc_id=7448594591874178  (BarcelonaPostPageDirectQuery)
      variables={"postID": <numeric id decoded from the shortcode>, ...}

Shortcodes use the Instagram base64 alphabet, so the numeric post id is a
straight decode. With an uploaded Threads/Instagram session cookie the same
requests are made cookied (yt-dlp's cookiejar applies to plugin requests),
which also covers posts the logged-out surface refuses. When Meta returns
no media data at all, fail with a clear login-required error instead of an
unsupported-URL error.

Layout: plugins/yt_dlp_plugins/extractor/*.py, loaded with `--plugin-dirs`
pointing at the repo root (see src/core/ytdlp.js).
"""

import json
import re

from yt_dlp.extractor.common import InfoExtractor
from yt_dlp.utils import int_or_none, traverse_obj, url_or_none, urlencode_postdata

_SHORTCODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
_DOC_ID_POST_PAGE = '7448594591874178'
_UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
       '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36')
_RELAY_VARS = {
    '__relay_internal__pv__BarcelonaIsLoggedInrelayprovider': False,
    '__relay_internal__pv__BarcelonaIsInternalUserrelayprovider': False,
    '__relay_internal__pv__BarcelonaIsCrawlerrelayprovider': True,
    '__relay_internal__pv__BarcelonaOptionalCookiesEnabledrelayprovider': True,
    '__relay_internal__pv__BarcelonaIsLoggedOutrelayprovider': True,
}


def _shortcode_to_pk(code):
    pk = 0
    for char in code:
        pk = pk * 64 + _SHORTCODE_ALPHABET.index(char)
    return str(pk)


def _walk_dicts(node):
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from _walk_dicts(value)
    elif isinstance(node, list):
        for item in node:
            yield from _walk_dicts(item)


class ThreadsIE(InfoExtractor):
    _VALID_URL = r'https?://(?:www\.)?threads\.(?:net|com)/(?:@[\w.-]+/)?(?:post|t)/(?P<id>[\w-]+)'
    _TESTS = [{
        'url': 'https://www.threads.net/@katiehamden_/post/DIDUtHOzDdf',
        'only_matching': True,
    }]

    def _find_post(self, data, code):
        fallback = None
        for node in _walk_dicts(data):
            if node.get('code') != code:
                continue
            if node.get('video_versions') or node.get('video_versions2') or node.get('carousel_media'):
                return node
            fallback = fallback or node
        return fallback

    def _fetch_via_graphql(self, code):
        token_page = self._download_webpage(
            'https://www.threads.com/@instagram', code,
            note='Scraping LSD token', fatal=False,
            headers={'User-Agent': _UA}, impersonate=True) or ''
        token_match = re.search(r'"token":"([A-Za-z0-9_-]{10,})"', token_page)
        lsd = token_match.group(1) if token_match else 't'

        variables = {
            'postID': _shortcode_to_pk(code),
            'sort_order': 'TOP_CONSTRUCTED_THREAD',
            **_RELAY_VARS,
        }
        body = urlencode_postdata({
            'lsd': lsd,
            'doc_id': _DOC_ID_POST_PAGE,
            'fb_api_req_friendly_name': 'BarcelonaPostPageDirectQuery',
            'fb_api_caller_class': 'RelayModern',
            'server_timestamps': 'true',
            'variables': json.dumps(variables),
        })
        data = self._download_json(
            'https://www.threads.com/api/graphql', code,
            note='Downloading post via GraphQL', data=body, fatal=False,
            headers={
                'User-Agent': _UA,
                'Accept': '*/*',
                'Accept-Language': 'en-US,en;q=0.9',
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-FB-LSD': lsd,
                'X-IG-App-ID': '238260118697367',
                'Origin': 'https://www.threads.com',
                'Referer': f'https://www.threads.com/@x/post/{code}',
            },
            impersonate=True) or {}
        return self._find_post(data, code)

    def _fetch_via_page(self, url, code):
        webpage = self._download_webpage(
            url, code, note='Downloading post page', fatal=False,
            headers={'User-Agent': _UA}, impersonate=True) or ''
        if not webpage:
            return None
        video_url = self._html_search_meta(
            ['og:video', 'twitter:player:stream'], webpage, default=None)
        if video_url:
            return {'code': code, 'video_versions': [{'url': video_url, 'type': 'auto'}]}
        match = re.search(r'"video_versions":\[([^\]]+)\]', webpage)
        if match:
            try:
                versions = json.loads(f'[{match.group(1)}]')
                if versions:
                    return {'code': code, 'video_versions': versions}
            except Exception:
                pass
        return None

    def _real_extract(self, url):
        code = self._match_id(url)
        post = self._fetch_via_graphql(code) or self._fetch_via_page(url, code)
        if not post:
            self.raise_login_required(
                'Threads requires login to fetch this post — add Instagram/Threads account cookies '
                'via Admin → Platform Cookies → Threads, then retry',
                metadata_available=True)

        formats = []
        media_items = [post] + list(post.get('carousel_media') or [])

        def add_versions(media, prefix):
            versions = media.get('video_versions') or []
            if not versions:
                candidates = traverse_obj(media, ('video_versions2', 'candidates', {list})) or []
                versions = candidates
            for idx, version in enumerate(versions):
                media_url = url_or_none(version.get('url'))
                if not media_url:
                    continue
                height = int_or_none(version.get('height'))
                formats.append({
                    'format_id': f'{prefix}{idx}-{height}p' if height else f'{prefix}{idx}',
                    'url': media_url,
                    'ext': 'mp4',
                    'width': int_or_none(version.get('width')),
                    'height': height,
                    'vcodec': 'h264',
                    'acodec': 'aac',
                })

        for i, media in enumerate(media_items):
            add_versions(media, f'v{i}-' if len(media_items) > 1 else '')

        thumbnail = None
        for media in media_items:
            candidates = traverse_obj(media, ('image_versions2', 'candidates', {list})) or []
            if candidates:
                thumbnail = url_or_none(candidates[-1].get('url'))
                break

        user = post.get('user') or {}
        return {
            'id': code,
            'title': traverse_obj(post, ('caption', 'text')) or f'Threads post by @{user.get("username") or "unknown"}',
            'description': traverse_obj(post, ('caption', 'text')),
            'thumbnail': thumbnail,
            'timestamp': int_or_none(post.get('taken_at') or post.get('taken_at_timestamp')),
            'uploader': user.get('username'),
            'uploader_id': str(user['pk']) if user.get('pk') is not None else None,
            'like_count': int_or_none(post.get('like_count')),
            'formats': formats,
        }
