#!/usr/bin/env bash
cd "$(dirname "$0")/.."
npx electron test/island-app.js 2>/dev/null | grep -E "^(PASS|FAIL|CARD)"
