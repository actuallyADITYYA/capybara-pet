#!/usr/bin/env bash
# The built installer itself, after electron-builder (CI): the packaged app starts and keeps running. On Windows it's
# installed silently, started, then updated the way the app updates itself (the installer again, silently, over the
# running app) and must come back by itself. Any failure stops the release.   bash tools/package-check.sh
set -u
cd "$(dirname "$0")/.."
fail() { echo "PACKAGE CHECK FAILED: $1"; [ -f "${LOG:-/nonexistent}" ] && tail -40 "$LOG"; exit 1; }
LOG=$(mktemp)
alive() { sleep "$2"; kill -0 "$1" 2>/dev/null; }
if [ "$(uname)" = Darwin ]; then
  dmg=$(ls dist/CapybaraPet-mac-$( [ "$(uname -m)" = arm64 ] && echo arm64 || echo x64).dmg) || fail "no dmg for this Mac"
  m=$(mktemp -d); hdiutil attach -nobrowse -quiet -mountpoint "$m" "$dmg" || fail "the dmg doesn't open"
  app=$(mktemp -d)/"Capybara Pet.app"; ditto "$m/Capybara Pet.app" "$app"; hdiutil detach -quiet "$m"
  [ -f "$app/Contents/Resources/app.asar" ] || fail "no app.asar"
  [ -x "$app/Contents/Resources/app.asar.unpacked/assets/nowplaying/capynp.dylib" ] || [ -f "$app/Contents/Resources/app.asar.unpacked/assets/nowplaying/capynp.dylib" ] || fail "the now-playing helper isn't unpacked"
  lipo -info "$app/Contents/Resources/app.asar.unpacked/assets/nowplaying/capynp.dylib" | grep -q arm64 || fail "the now-playing helper has no Apple Silicon code"
  "$app/Contents/MacOS/Capybara Pet" > "$LOG" 2>&1 & pid=$!
  alive $pid 25 || fail "the app quit or crashed on start"
  grep -qiE "uncaught|TypeError|ReferenceError|SyntaxError" "$LOG" && fail "errors while starting"
  kill $pid; echo "PACKAGE CHECK PASSED (Mac: the app starts and runs)"
else
  export MSYS2_ARG_CONV_EXCL='*'   # Git's bash would turn /S into a path; the installer must get /S itself
  exe="dist/CapybaraPet-win-x64.exe"; [ -f "$exe" ] || fail "no installer"
  "$exe" /S || fail "silent install failed"
  # for you (your own folder), or for everyone (Program Files) when the installer runs as an administrator, as on CI
  find_app() { find "$LOCALAPPDATA/Programs" "$PROGRAMFILES" -maxdepth 2 -name "Capybara Pet.exe" 2>/dev/null | head -1; }
  app=""; for i in $(seq 1 90); do app=$(find_app); [ -n "$app" ] && break; sleep 1; done; [ -n "$app" ] || fail "installed nowhere to be found"
  "$app" > "$LOG" 2>&1 & pid=$!
  alive $pid 25 || fail "the app quit or crashed on start"
  # the app updating itself: the installer, silently, over the running app; it must start the app again
  "$exe" /S --force-run --updated || fail "silent update failed"
  for i in $(seq 1 60); do tasklist /FI "IMAGENAME eq Capybara Pet.exe" | grep -qi "Capybara Pet.exe" && break; sleep 1; done
  sleep 15
  tasklist /FI "IMAGENAME eq Capybara Pet.exe" | grep -qi "Capybara Pet.exe" || fail "the app didn't come back after updating"
  taskkill /F /IM "Capybara Pet.exe" > /dev/null 2>&1
  echo "PACKAGE CHECK PASSED (Windows: silent install, the app starts, updates over itself and comes back)"
fi
