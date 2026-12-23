#!/usr/bin/env bash
# The app's tests, failing on any error in any page. CI runs this before building; any failure stops the release.
#   bash tools/release-check.sh
set -u
cd "$(dirname "$0")/.."
tests="test/glitches.js test/island-settings.js test/island-tabs.js test/card.js test/friends-ui.js test/window-moves.js test/update.js test/moments.js test/colours.js"
[ "$(uname)" = Darwin ] && tests="$tests test/now-playing.js test/notch-clear.js" || tests="$tests test/island-line.js test/first-run.js test/island-shots.js"
# these lean on a real Mac's desktop (screens, the pointer, Quick Look, first-launch prompts, the layout at its real
# size): CI's headless Intel Macs time out on them at random, so they run on a real Mac before each release
[ "$(uname)" = Darwin ] && [ -z "${CI:-}" ] && tests="$tests test/island-home.js test/peek.js test/screens.js test/character.js test/island-ask.js test/first-run.js test/island-shots.js"
tests="$tests tools/smoke-test.js"
# runs a command for at most $1 seconds (a test that hangs fails, and says so)
limit() { local s=$1; shift; local f; f=$(mktemp); "$@" > "$f" 2>&1 & local p=$!
  for _ in $(seq 1 "$s"); do kill -0 $p 2>/dev/null || break; sleep 1; done
  if kill -0 $p 2>/dev/null; then pkill -P $p 2>/dev/null; kill $p 2>/dev/null; echo "FAIL timed out after ${s}s"; fi
  cat "$f"; rm -f "$f"; }
# nothing from one test may linger into the next (an app still quitting holds its windows and ports)
tidy() { if [ "$(uname)" = Darwin ] || [ "$(uname)" = Linux ]; then pkill -f "test/strict.js" 2>/dev/null; else taskkill //F //IM electron.exe > /dev/null 2>&1; fi; sleep 2; }
passed() { echo "$1" | grep -qE "^PASS|NO RENDERER ERRORS" && ! echo "$1" | grep -qE "^FAIL|PAGE ERROR"; }
fail=0
for t in $tests; do
  run() { limit 300 npx electron test/strict.js "$t" $([ "$t" = test/island-shots.js ] && mktemp -d); }
  out=$(run); tidy
  # a slow CI machine can miss a timing once: a real problem fails twice (and a retry that passes says so)
  if ! passed "$out"; then first=$(echo "$out" | grep -E "^FAIL" | head -2); out=$(run); tidy; passed "$out" && echo "ok   $t (passed on a second try; first: $(echo $first))" && continue; fi
  if passed "$out"; then echo "ok   $t"
  else echo "FAIL $t"; echo "$out" | grep -vE "^\[|^ *$|NSWindow|Electron\[" | tail -20; fail=1; fi
done
# two real apps become friends and chat through a local relay (needs the relay's packages: npm ci --prefix relay)
if [ -d relay/node_modules ]; then
  out=$(limit 300 env RUN="npx electron test/strict.js" bash test/friends-app.sh); tidy
  [ "$(echo "$out" | grep -c '^PASS')" = 2 ] || { out=$(limit 300 env RUN="npx electron test/strict.js" bash test/friends-app.sh); tidy; }   # a second try, as for the others
  if [ "$(echo "$out" | grep -c '^PASS')" = 2 ] && ! echo "$out" | grep -qE "^FAIL|PAGE ERROR"; then echo "ok   friends, two apps"; else echo "FAIL friends, two apps"; echo "$out" | grep -E "FAIL|PAGE ERROR|Error" | head -8; fail=1; fi
fi
[ $fail = 0 ] && echo "RELEASE CHECK PASSED" || { echo "RELEASE CHECK FAILED"; exit 1; }
