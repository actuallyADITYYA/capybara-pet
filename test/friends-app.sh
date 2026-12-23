#!/usr/bin/env bash
# Two real app instances become friends via a local relay, through the Settings UI.
set -u
cd "$(dirname "$0")/.."
shared=$(mktemp -d); state=$(mktemp -d)
(cd relay && npx wrangler dev --var DEV_LICENSES:1 --port 8789 --persist-to "$state" >/tmp/capy-relay-app.log 2>&1) &
rpid=$!
for i in $(seq 1 60); do curl -s -m 1 http://127.0.0.1:8789/health | grep -q ok && break; sleep 1; done
export CAPY_RELAY=http://127.0.0.1:8789
${RUN:-npx electron} test/friends-app.js A "$shared" 2>/dev/null | grep -E "^(PASS|FAIL)" &
apid=$!
sleep 2
${RUN:-npx electron} test/friends-app.js B "$shared" 2>/dev/null | grep -E "^(PASS|FAIL)"
wait $apid
pkill -P $rpid 2>/dev/null; kill $rpid 2>/dev/null; pkill -f "wrangler dev.*8789" 2>/dev/null
rm -rf "$shared" "$state"
