from yt_dlp.extractor.common import InfoExtractor
from yt_dlp.utils import (
    ExtractorError,
    int_or_none,
    parse_iso8601,
    traverse_obj,
    url_or_none,
)


class SnapchatSpotlightIE(InfoExtractor):
    _VALID_URL = r'https?://(?:www\.)?snapchat\.com/(?:@[\w.\-]+/)?spotlight/(?P<id>[\w\-]+)'
    _TESTS = [{
        'url': 'https://www.snapchat.com/spotlight/W7_EDlXWTBiXAEEniNoMPwAAYY2d1Z3Z1ZW96AaHQvu4yAaHQvslpAAAAAA',
        'info_dict': {
            'id': 'W7_EDlXWTBiXAEEniNoMPwAAYY2d1Z3Z1ZW96AaHQvu4yAaHQvslpAAAAAA',
            'ext': 'mp4',
            'title': str,
        },
    }]

    def _real_extract(self, url):
        video_id = self._match_id(url)
        webpage = self._download_webpage(
            url, video_id,
            headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'},
        )

        video_data = None
        for entry in self._yield_json_ld(webpage, video_id, default=[]):
            if traverse_obj(entry, '@type') == 'VideoObject':
                video_data = entry
                break

        def meta(name):
            return self._html_search_meta(name, webpage, default=None)

        content_url = (
            traverse_obj(video_data, 'contentUrl', 'video', 'embedUrl')
            or meta('og:video')
            or meta('twitter:player:stream')
        )
        if not content_url:
            # Last resort: pull any MP4 URL from embedded JSON payloads.
            content_url = self._search_regex(
                r'"(?:videoUrl|contentUrl)"\s*:\s*"((?:https?:)?\\?/\\?/[^"]+?\.mp4[^"]*)"',
                webpage, 'video url', default=None, group=1,
            )
        if not content_url:
            raise ExtractorError('Unable to find Snapchat Spotlight video URL', expected=True)

        title = (
            traverse_obj(video_data, 'name')
            or meta('og:title')
            or self._html_search_regex(r'<title[^>]*>([^<]+)</title>', webpage, 'title', default='Snapchat Spotlight')
        )
        description = traverse_obj(video_data, 'description') or meta('og:description')
        thumbnail = (
            traverse_obj(video_data, 'thumbnailUrl')
            or meta('og:image')
            or meta('twitter:image')
        )

        creator = traverse_obj(video_data, ('creator', {dict})) or {}
        uploader = traverse_obj(creator, 'name') or traverse_obj(creator, 'alternateName')
        uploader_url = traverse_obj(creator, 'url', {url_or_none})

        stats = {s.get('interactionType', {}).get('@type'): s.get('userInteractionCount')
                 for s in traverse_obj(video_data, ('interactionStatistic', ..., {dict})) or []}

        return {
            'id': video_id,
            'title': title,
            'description': description,
            'thumbnail': thumbnail,
            'uploader': uploader,
            'uploader_url': uploader_url,
            'uploader_id': traverse_obj(creator, 'alternateName'),
            'timestamp': parse_iso8601(traverse_obj(video_data, 'uploadDate')),
            'view_count': int_or_none(stats.get('WatchAction')),
            'like_count': int_or_none(stats.get('LikeAction')),
            'comment_count': int_or_none(stats.get('CommentAction')),
            'repost_count': int_or_none(stats.get('ShareAction')),
            'tags': traverse_obj(video_data, ('keywords', ..., {str})) or None,
            'width': int_or_none(traverse_obj(video_data, 'width')),
            'height': int_or_none(traverse_obj(video_data, 'height')),
            'age_limit': 0,
            'formats': [{
                'url': content_url,
                'ext': 'mp4',
                'width': int_or_none(traverse_obj(video_data, 'width')),
                'height': int_or_none(traverse_obj(video_data, 'height')),
                'vcodec': 'h264',
                'acodec': 'aac',
                'http_headers': {
                    'Referer': 'https://www.snapchat.com/',
                    'Origin': 'https://www.snapchat.com',
                },
            }],
        }
