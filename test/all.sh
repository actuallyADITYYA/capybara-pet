#!/usr/bin/env bash
# Every test, in order.   bash test/all.sh
cd "$(dirname "$0")/.."
fail=0
step() { local name="$1"; shift; local out; out=$("$@" 2>&1); if echo "$out" | grep -qE "FAIL|Error|failed"; then echo "FAIL $name"; echo "$out" | grep -E "FAIL|Error" | head -5; fail=1; else echo "ok   $name"; fi; }
step "sprite + accessories"   node test/sprite.test.js
step "claude usage"          node test/usage.test.js
step "sound detection"       node test/media.test.js
step "agents (unit)"         node test/agents.test.js
step "ask (unit)"            node test/ask.test.js
step "friends encryption"    node test/ratchet.test.js
step "friends relay"         bash test/friends.sh
step "friends chaos"         bash test/friends.sh test/friends-chaos.test.js
step "island approvals"      bash test/island-app.sh
step "island ask"            bash -c "npx electron test/island-ask.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "island layout"         bash -c "npx electron test/island-shots.js \"$(mktemp -d)\" 2>/dev/null | grep -E '^(PASS|FAIL)' -A30"
step "character (section B)" bash -c "npx electron test/character.js 2>/dev/null | grep -E '^(PASS|FAIL)' -A3"
step "first run"             bash -c "npx electron test/first-run.js 2>/dev/null | grep -E '^(PASS|FAIL)' -A2"
step "lives in the island"   bash -c "npx electron test/island-home.js 2>/dev/null | grep -E '^(PASS|FAIL)' -A3"
step "peek"                  bash -c "npx electron test/peek.js 2>/dev/null | grep -E '^(PASS|FAIL)' -A2"
step "screens"               bash -c "npx electron test/screens.js 2>/dev/null | grep -E '^(PASS|FAIL)' -A2"
step "colours"               bash -c "npx electron test/colours.js 2>/dev/null | grep -E '^(PASS|FAIL)' -A2"
step "now playing"           bash -c "npx electron test/now-playing.js 2>/dev/null | grep -E '^(PASS|FAIL)' -A2"
step "now-playing helper"    node test/nowplaying-helper.js
step "line island (Windows)" bash -c "npx electron test/island-line.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "notch: nothing behind the camera" bash -c "npx electron test/notch-clear.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "island tabs + Home"    bash -c "npx electron test/island-tabs.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "message card"          bash -c "npx electron test/card.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "now playing (Windows)"  node test/nowplaying-win.js
step "window moves"          bash -c "npx electron test/window-moves.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "updater"               node test/updater.test.js
step "update notice"         bash -c "npx electron test/update.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "island settings"       bash -c "npx electron test/island-settings.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "friends UI"            bash -c "npx electron test/friends-ui.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "friends moments"       bash -c "npx electron test/moments.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "friends, two apps"     bash -c "bash test/friends-app.sh 2>&1 | grep -E '^(PASS|FAIL)'"
step "glitches (unit)"       node test/glitches.test.js
step "glitches (app)"        bash -c "npx electron test/glitches.js 2>/dev/null | grep -E '^(PASS|FAIL)'"
step "every reaction"        bash -c "npx electron tools/smoke-test.js 2>&1 | grep -q 'NO RENDERER ERRORS' && echo ok || echo 'FAIL renderer errors (run: npx electron tools/smoke-test.js)'"
[ $fail = 0 ] && echo "ALL TESTS PASSED" || { echo "SOME TESTS FAILED"; exit 1; }
