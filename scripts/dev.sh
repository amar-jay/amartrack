#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ENGINE_BIN=""
for candidate in \
  "$ROOT_DIR/build/engine/amartrack-engine_artefacts/Release/amartrack-engine" \
  "$ROOT_DIR/build/engine/amartrack-engine_artefacts/amartrack-engine" \
  "$ROOT_DIR/build/engine/amartrack-engine"; do
  if [ -x "$candidate" ]; then
    ENGINE_BIN="$candidate"
    break
  fi
done

if [ -z "$ENGINE_BIN" ]; then
  echo "amartrack-engine binary not found. Building first..."
  npm run build:engine
fi

echo "Starting Amartrack Studio..."
echo "  - Tracktion Engine API : http://127.0.0.1:${AMARTRACK_ENGINE_PORT:-48080}"
echo "  - Orchestration Server : http://127.0.0.1:${AMARTRACK_SERVER_PORT:-48090}"
echo "  - Studio Web UI        : http://127.0.0.1:5173"

cleanup() {
  echo ""
  echo "Stopping Amartrack Studio..."
  kill $(jobs -p) 2>/dev/null || true
}
trap cleanup INT TERM EXIT

npm --prefix server run dev &
npm --prefix web run dev &
wait
