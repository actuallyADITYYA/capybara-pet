#!/usr/bin/env bash
# Builds assets/nowplaying/capynp.dylib (universal, ad-hoc signed). Run on a Mac: bash tools/nowplaying/build.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p assets/nowplaying
xcrun clang -dynamiclib -fobjc-arc -O2 -arch arm64 -arch x86_64 -mmacosx-version-min=11.0 \
  -framework Foundation -framework AppKit -framework ImageIO -framework CoreGraphics tools/nowplaying/capynp.m -o assets/nowplaying/capynp.dylib
codesign --force --sign - assets/nowplaying/capynp.dylib
echo "built assets/nowplaying/capynp.dylib"
