#!/usr/bin/env bash
set -euo pipefail

TOR_BIN="${TOR_BIN:-}"
if [ -z "$TOR_BIN" ]; then
  TOR_BIN="$(command -v tor || true)"
fi
if [ -z "$TOR_BIN" ] && [ -x /app/.apt/usr/sbin/tor ]; then
  TOR_BIN=/app/.apt/usr/sbin/tor
fi
if [ -z "$TOR_BIN" ]; then
  echo "ERROR: tor binary not found" >&2
  exit 1
fi

TOR_DATA_DIR="${TOR_DATA_DIR:-/app/data/tor}"
mkdir -p "$TOR_DATA_DIR"

"$TOR_BIN" \
  --SocksPort 127.0.0.1:9050 \
  --SocksPolicy 'accept 127.0.0.1' \
  --SocksPolicy 'reject *' \
  --DataDirectory "$TOR_DATA_DIR" \
  --Log "notice stdout" &

# Wait briefly for Tor's SOCKS listener before starting the app.
for _ in $(seq 1 30); do
  if node -e "const net=require('net');const s=net.connect(9050,'127.0.0.1');s.on('connect',()=>{s.end();process.exit(0);});s.on('error',()=>process.exit(1));"; then
    break
  fi
  sleep 1
done

exec node src/server.js
