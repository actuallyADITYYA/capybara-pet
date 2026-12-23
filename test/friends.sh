#!/usr/bin/env bash
# Starts the relay locally (wrangler dev, licence check off), runs the two-device test against it, stops it.
set -u
cd "$(dirname "$0")/.."
state=$(mktemp -d)
(cd relay && npx wrangler dev --var DEV_LICENSES:1 --port 8788 --persist-to "$state" >/tmp/capy-relay.log 2>&1) &
pid=$!
for i in $(seq 1 60); do curl -s -m 1 http://127.0.0.1:8788/health | grep -q ok && break; sleep 1; done
CAPY_RELAY=http://127.0.0.1:8788 node "${1:-test/friends.test.js}"; code=$?
pkill -P $pid 2>/dev/null; kill $pid 2>/dev/null; pkill -f "wrangler dev.*8788" 2>/dev/null
rm -rf "$state"
exit $code
