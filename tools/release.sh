#!/usr/bin/env bash
# One-command release:  npm run release            (patch: 1.1.0 → 1.1.1)
#                       npm run release -- minor   (1.1.0 → 1.2.0)
# Bumps the version, pushes the tag, builds and signs the Mac .dmgs here (needs MAC_SIGN_P12 and MAC_SIGN_PASSWORD),
# waits for GitHub Actions to test and build the .exe, then publishes them to the downloads repo too: every installed
# copy looks there for updates, and the website links to it.
set -euo pipefail
SRC=actuallyADITYYA/capybara-pet
PUB=actuallyADITYYA/capybara-pet-releases
cd "$(dirname "$0")/.."

[ -z "$(git status --porcelain)" ] || { echo "Commit or stash your changes first."; exit 1; }

[ -n "${MAC_SIGN_P12:-}" ] || { echo "Set MAC_SIGN_P12 and MAC_SIGN_PASSWORD first: without our signature, updates lose the typing permission."; exit 1; }

tag=$(npm version "${1:-patch}" -m "v%s")
git push origin HEAD:main "$tag"
gh release create "$tag" --repo "$SRC" --title "$tag" --notes "Build of $tag" >/dev/null   # the build attaches the installers here
src=$(mktemp -d); git archive HEAD | tar -x -C "$src"   # a clean copy: nothing lying around here ends up in the app
(cd "$src" && npm ci && npx electron-builder --mac --publish never)
gh release upload "$tag" --repo "$SRC" "$src"/dist/*.dmg
echo "Building $tag on GitHub Actions…"
run=$(gh run list --repo "$SRC" --workflow release.yml --branch "$tag" --limit 1 --json databaseId --jq '.[0].databaseId')
until [ "$(gh run view "$run" --repo "$SRC" --json status --jq .status)" = completed ]; do sleep 20; done
[ "$(gh run view "$run" --repo "$SRC" --json conclusion --jq .conclusion)" = success ] || { echo "The build failed: gh run view $run --repo $SRC --log-failed"; exit 1; }

dir=$(mktemp -d)
gh release download "$tag" --repo "$SRC" --dir "$dir" --pattern '*.dmg' --pattern '*.exe'
(cd "$dir" && shasum -a 256 *.dmg *.exe > SHA256SUMS.txt)
gh release create "$tag" --repo "$PUB" --title "Capybara Pet $tag" \
  --notes "Free and open source: https://github.com/$SRC" \
  "$dir"/*.dmg "$dir"/*.exe "$dir"/SHA256SUMS.txt
echo "Published $tag → https://github.com/$PUB/releases/tag/$tag"
