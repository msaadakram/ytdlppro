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

  # Trust the release date embedded in --version over file mtime: deploy
  # pipelines can copy a months-old binary with a fresh timestamp, and a
  # stale extractor is exactly what breaks Kick/YouTube.
  local version version_epoch cutoff
  version="$("$YTDLP_PATH" --version 2>/dev/null | head -n1)"
  if [[ "$version" =~ ^([0-9]{4})\.([0-9]{2})\.([0-9]{2}) ]]; then
    version_epoch=$(date -u -d "${BASH_REMATCH[1]}-${BASH_REMATCH[2]}-${BASH_REMATCH[3]}" +%s 2>/dev/null || true)
    if [ -n "$version_epoch" ]; then
      cutoff=$(( $(date -u +%s) - YTDLP_UPDATE_DAYS * 86400 ))
      [ "$version_epoch" -lt "$cutoff" ] && return 0
    fi
  fi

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
# A corrupt/partial static build segfaults on every invocation (yt-dlp then
# reports "ffmpeg exited with code -11" on merges AND fixups). Existence is
# not enough — verify both binaries actually RUN, re-download when broken.
#
# Version matters too: the old johnvansickle 7.0.2 static build passes
# `-version` but segfaults on Kick's HLS manifests. BtbN's current static
# builds (8/9+) handle the same stream. Require major >= 8.
FFMPEG_URL="https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.0-latest-linux64-gpl-9.0.tar.xz"
FFMPEG_DIR="$BIN_DIR/ffmpeg"

ffmpeg_healthy() {
  [ -x "$FFMPEG_DIR/ffmpeg" ] && [ -x "$FFMPEG_DIR/ffprobe" ] || return 1
  local version major
  version="$("$FFMPEG_DIR/ffmpeg" -version 2>/dev/null | head -n1)" || return 1
  major=$(printf '%s\n' "$version" | sed -nE 's/.*version n?([0-9]+)\..*/\1/p')
  [ -n "$major" ] && [ "$major" -ge 8 ] || return 1
  "$FFMPEG_DIR/ffprobe" -version >/dev/null 2>&1
}

if ! ffmpeg_healthy; then
  echo "Downloading ffmpeg (missing, too old, or failed health check)..."
  rm -rf "$FFMPEG_DIR"
  TMP_DIR=$(mktemp -d)
  TMP_TAR="$TMP_DIR/ffmpeg.tar.xz"
  curl -fsSL --retry 3 --retry-delay 2 --max-time 300 "$FFMPEG_URL" -o "$TMP_TAR"
  tar -xf "$TMP_TAR" -C "$TMP_DIR"
  SRC_DIR=$(find "$TMP_DIR" -maxdepth 1 -type d -name 'ffmpeg-*' | head -n1)
  if [ -z "$SRC_DIR" ]; then
    echo "ERROR: ffmpeg archive did not contain an ffmpeg-* directory" >&2
    rm -rf "$TMP_DIR"
    exit 1
  fi
  mkdir -p "$FFMPEG_DIR"
  cp "$SRC_DIR/bin/ffmpeg" "$SRC_DIR/bin/ffprobe" "$FFMPEG_DIR/"
  if [ -f "$SRC_DIR/LICENSE.txt" ]; then
    cp "$SRC_DIR/LICENSE.txt" "$FFMPEG_DIR/"
  fi
  chmod +x "$FFMPEG_DIR/ffmpeg" "$FFMPEG_DIR/ffprobe"
  rm -rf "$TMP_DIR"
  if ffmpeg_healthy; then
    echo "ffmpeg installed at $FFMPEG_DIR/ffmpeg ($("$FFMPEG_DIR/ffmpeg" -version 2>/dev/null | head -1))"
  else
    echo "WARNING: freshly downloaded ffmpeg still fails its health check" >&2
  fi
else
  echo "ffmpeg healthy at $FFMPEG_DIR/ffmpeg ($("$FFMPEG_DIR/ffmpeg" -version 2>/dev/null | head -1))"
fi

echo "All binaries ready."
