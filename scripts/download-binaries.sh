#!/usr/bin/env bash
set -euo pipefail

BIN_DIR="${YTDLP_BIN_DIR:-./bin}"
mkdir -p "$BIN_DIR"

# ── yt-dlp ──────────────────────────────────────────────────
# Re-download when missing OR older than YTDLP_UPDATE_DAYS (default 14):
# YouTube breaks extractors constantly and only new releases carry the fix.
# A stale binary is the #1 cause of "Sign in to confirm you're not a bot".
YTDLP_URL="https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux"
YTDLP_PATH="$BIN_DIR/yt-dlp"
YTDLP_UPDATE_DAYS="${YTDLP_UPDATE_DAYS:-14}"

yt_dlp_stale() {
  [ ! -f "$YTDLP_PATH" ] && return 0
  [ -z "$YTDLP_UPDATE_DAYS" ] || [ "$YTDLP_UPDATE_DAYS" = "0" ] && return 1
  # find prints the path when mtime is older than N days
  [ -n "$(find "$YTDLP_PATH" -mtime "+$YTDLP_UPDATE_DAYS" -print 2>/dev/null)" ]
}

if yt_dlp_stale; then
  echo "Downloading yt-dlp ($YTDLP_URL)..."
  wget -q --timeout=120 "$YTDLP_URL" -O "$YTDLP_PATH"
  chmod +x "$YTDLP_PATH"
  "$YTDLP_PATH" --version && echo "yt-dlp installed at $YTDLP_PATH"
else
  echo "yt-dlp fresh at $YTDLP_PATH ($("$YTDLP_PATH" --version 2>/dev/null || echo unknown))"
fi

# ── ffmpeg ───────────────────────────────────────────────────
FFMPEG_URL="https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz"
FFMPEG_DIR="$BIN_DIR/ffmpeg"

if [ ! -f "$FFMPEG_DIR/ffmpeg" ]; then
  echo "Downloading ffmpeg..."
  TMP_TAR=$(mktemp)
  curl -fsSL "$FFMPEG_URL" -o "$TMP_TAR"
  tar -xf "$TMP_TAR" -C "$BIN_DIR"
  mv "$BIN_DIR"/ffmpeg-*-static "$FFMPEG_DIR"
  chmod +x "$FFMPEG_DIR/ffmpeg" "$FFMPEG_DIR/ffprobe"
  rm -f "$TMP_TAR"
  echo "ffmpeg installed at $FFMPEG_DIR/ffmpeg"
fi

echo "All binaries ready."
