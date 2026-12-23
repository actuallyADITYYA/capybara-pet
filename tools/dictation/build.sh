#!/usr/bin/env bash
# Builds assets/dictation/Capybara Dictation.app (universal, ad-hoc signed). Run on a Mac: bash tools/dictation/build.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
APP="assets/dictation/Capybara Dictation.app"
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS"
tmp=$(mktemp -d)
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos11" tools/dictation/main.swift -o "$tmp/$arch"
done
lipo -create "$tmp/arm64" "$tmp/x86_64" -output "$APP/Contents/MacOS/Capybara Dictation"
rm -rf "$tmp"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>app.capybarapet.dictation</string>
  <key>CFBundleName</key><string>Capybara Dictation</string>
  <key>CFBundleExecutable</key><string>Capybara Dictation</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSUIElement</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>Capybara Pet listens only while the mic button in the island is on, to type what you say.</string>
  <key>NSSpeechRecognitionUsageDescription</key><string>Capybara Pet turns your words into text, on this Mac when it can.</string>
</dict></plist>
PLIST
codesign --force --sign - "$APP"
echo "built $APP"
