#!/usr/bin/env bash
# Kick VOD smoke test.
#
# 1. Extracts the given URL (default: the Surf63 VOD from the 2026 API
#    regression) and prints its title/duration/best format.
# 2. Downloads a short Kick VOD end-to-end through the same yt-dlp + ffmpeg
#    path the app uses, without pulling a 30+ hour stream.
#
# Usage: bash scripts/test-kick.sh [URL] [QUALITY]
#   URL      default: the Surf63 VOD used for the 2026 Kick API regression
#   QUALITY  default: 160p (smallest video; use 720p for a quality check)
#
# Override the download-check video with KICK_DOWNLOAD_URL.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
URL="${1:-https://kick.com/surf63/videos/01a21242-d6e0-7b6b-95f2-fb5352c0595d}"
QUALITY="${2:-160p}"
# 18-second public VOD: small enough for a quick end-to-end check.
DOWNLOAD_URL="${KICK_DOWNLOAD_URL:-https://kick.com/timthetatman/videos/01a1d24a-7b38-71c7-8c93-ac524f84183c}"

YTDLP="${YTDLP_BIN:-$ROOT/bin/yt-dlp}"
if [ ! -x "$YTDLP" ]; then
  YTDLP="$(command -v yt-dlp || true)"
fi
if [ -z "$YTDLP" ] || [ ! -x "$YTDLP" ]; then
  echo "yt-dlp not found. Run scripts/download-binaries.sh or set YTDLP_BIN." >&2
  exit 1
fi

FFMPEG_ARGS=()
FFMPEG="${FFMPEG_BIN:-$ROOT/bin/ffmpeg/ffmpeg}"
if [ -x "$FFMPEG" ]; then
  FFMPEG_ARGS=(--ffmpeg-location "$(dirname "$FFMPEG")")
fi

echo "yt-dlp: $("$YTDLP" --version)"
echo "Info URL:     $URL"
echo "Download URL: $DOWNLOAD_URL"

"$YTDLP" --plugin-dirs "$ROOT" --no-warnings --no-playlist --skip-download \
  --print 'INFO OK: %(title)s | duration=%(duration)s | best=%(format_id)s' "$URL"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
echo "Downloading the short VOD at $QUALITY to verify the CDN + ffmpeg path..."
"$YTDLP" --plugin-dirs "$ROOT" "${FFMPEG_ARGS[@]}" --no-warnings --no-playlist \
  --newline --no-mtime -o "$TMP/kick-test.%(ext)s" -f "$QUALITY" \
  --merge-output-format mp4 "$DOWNLOAD_URL"

ls -lh "$TMP"/kick-test.*
echo "Kick VOD extraction + download OK."
