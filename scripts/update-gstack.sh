#!/usr/bin/env bash
# Refresh the vendored gstack copy in tools/gstack from upstream.
# Usage: scripts/update-gstack.sh [git-ref]   (default: main)
set -euo pipefail

REF="${1:-main}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/tools/gstack"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

GIT_LFS_SKIP_SMUDGE=1 git clone --quiet --depth 1 --branch "$REF" https://github.com/garrytan/gstack "$TMP/src"
SHA="$(git -C "$TMP/src" rev-parse HEAD)"

rm -rf "$DEST"
mkdir -p "$DEST"
# git archive = tracked files only (no .git, no build output).
git -C "$TMP/src" archive HEAD | tar -x -C "$DEST"
rm -rf "$DEST/test"  # gstack's own test suite (~50 MB), not needed to run skills

cat > "$ROOT/tools/gstack.VENDORED" <<EOF
upstream: https://github.com/garrytan/gstack
commit: $SHA
version: $(cat "$DEST/VERSION")
updated: $(date -u +%Y-%m-%d)
excluded: test/
refresh: scripts/update-gstack.sh
EOF

# gstack's own .gitignore hides a few files it tracks upstream, so force-add
# exactly the upstream file list (never build output setup leaves behind).
git -C "$ROOT" add -A tools/gstack
git -C "$TMP/src" ls-files | grep -v '^test/' | sed 's#^#tools/gstack/#' \
  | git -C "$ROOT" add -f --pathspec-from-file=-
git -C "$ROOT" add tools/gstack.VENDORED
echo "Vendored gstack $(cat "$DEST/VERSION") ($SHA). Review and commit."
