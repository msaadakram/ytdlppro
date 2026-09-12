#!/usr/bin/env bash
# Backend smoke test — exercises every public surface + the admin API.
# Usage: BASE_URL=http://localhost:4000 ADMIN_EMAIL=admin@downforge.me ADMIN_PASSWORD=admin123 bash scripts/smoke.sh
# Exits non-zero on the first hard failure. Admin section is skipped gracefully
# when the default credentials don't work (e.g. password was changed).
set -u
BASE="${BASE_URL:-http://localhost:4000}"
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@downforge.me}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-admin123}"
PASS=0
FAIL=0

check() { # check <name> <expected-code> <curl-args...>
  local name="$1" expected="$2"; shift 2
  local code
  code=$(curl -s -o /tmp/smoke-body.json -w "%{http_code}" --max-time 20 "$@") || code="000"
  if [ "$code" = "$expected" ]; then
    PASS=$((PASS + 1)); echo "PASS [$code] $name"
  else
    FAIL=$((FAIL + 1)); echo "FAIL [$code != $expected] $name -- $(head -c 300 /tmp/smoke-body.json)"
  fi
}

echo "== public =="
check "root" 200 "$BASE/"
check "health" 200 "$BASE/api/health"
check "capabilities" 200 "$BASE/api/capabilities"
check "status (has mail block)" 200 "$BASE/api/status"
grep -q '"mail"' /tmp/smoke-body.json && { PASS=$((PASS + 1)); echo "PASS [body] status.mail present"; } || { FAIL=$((FAIL + 1)); echo "FAIL [body] status.mail missing"; }
check "btc rate" 200 "$BASE/api/billing/btc/rate"
check "contact submit" 201 -X POST "$BASE/api/contact" -H 'Content-Type: application/json' -d '{"name":"Smoke","email":"smoke@example.com","subject":"smoke","message":"smoke test"}'
check "newsletter subscribe" 201 -X POST "$BASE/api/newsletter/subscribe" -H 'Content-Type: application/json' -d '{"email":"smoke@example.com","source":"smoke"}'
check "contact honeypot" 201 -X POST "$BASE/api/contact" -H 'Content-Type: application/json' -d '{"name":"Bot","email":"bot@example.com","subject":"x","message":"y","website":"spam"}'
check "register validation" 422 -X POST "$BASE/api/auth/register" -H 'Content-Type: application/json' -d '{"email":"bad"}'
check "unknown route 404" 404 "$BASE/api/nope"

echo "== admin =="
TOKEN=$(curl -s --max-time 20 -X POST "$BASE/api/admin/login" -H 'Content-Type: application/json' -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}" | python3 -c "import sys,json;print(json.load(sys.stdin).get('data',{}).get('token',''))" 2>/dev/null)
if [ -z "$TOKEN" ]; then
  echo "SKIP admin section (login failed — set ADMIN_EMAIL/ADMIN_PASSWORD or seed defaults)"
else
  check "admin overview" 200 "$BASE/api/admin/overview" -H "Authorization: Bearer $TOKEN"
  check "admin users" 200 "$BASE/api/admin/users?limit=1" -H "Authorization: Bearer $TOKEN"
  check "admin btc invoices" 200 "$BASE/api/admin/btc/invoices?limit=1" -H "Authorization: Bearer $TOKEN"
  check "admin inbox" 200 "$BASE/api/admin/contact/messages?limit=1" -H "Authorization: Bearer $TOKEN"
  check "admin broadcasts" 200 "$BASE/api/admin/notifications/broadcasts" -H "Authorization: Bearer $TOKEN"
  check "admin cookies" 200 "$BASE/api/admin/cookies" -H "Authorization: Bearer $TOKEN"
  check "admin unauth blocked" 401 "$BASE/api/admin/overview"
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
