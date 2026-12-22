#!/usr/bin/env bash
# Builds the folder that goes on the host, then starts it once to prove it works.
# Run after `npm ci` in backend/ and `npm run build` in frontend/.
# Usage: scripts/bundle.sh [output-folder]   (the folder must not exist yet)
set -euo pipefail
cd "$(dirname "$0")/.."

out="${1:-release}"
if [ -e "$out" ]; then
  echo "$out already exists; remove it or choose another folder" >&2
  exit 1
fi
[ -f frontend/dist/index.html ] || { echo "frontend/dist is missing; build the frontend first" >&2; exit 1; }

# The host's Node.js app manager expects package.json at the application root.
mkdir -p "$out/backend" "$out/frontend"
cp backend/package.json backend/package-lock.json "$out/"
cp -R backend/src backend/db "$out/backend/"
cp -R frontend/dist "$out/frontend/"

# Install and start in a scratch copy, so no node_modules or database ends up in the release.
work="$(mktemp -d)"
pid=""
trap '[ -z "$pid" ] || kill "$pid" 2>/dev/null || true; rm -rf "$work"' EXIT
cp -R "$out/." "$work/"
(cd "$work" && npm ci --omit=dev --no-audit --no-fund)
port="${SMOKE_PORT:-3999}"
PORT="$port" DB_PATH="$work/smoke.db" node "$work/backend/src/server.js" > "$work/server.log" 2>&1 &
pid=$!

base="http://127.0.0.1:$port"
if ! curl -fsS --retry 20 --retry-delay 1 --retry-connrefused "$base/api/trending" > /dev/null \
  || ! curl -fsS "$base/" | grep -q 'id="root"'; then
  cat "$work/server.log" >&2
  echo "The packaged release did not start correctly" >&2
  exit 1
fi
echo "Release ready in $out"
