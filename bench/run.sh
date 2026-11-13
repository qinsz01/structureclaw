#!/usr/bin/env bash
# Runs one benchmark case with the benchmark's worker capture around every analysis call.
# Usage: bench/run.sh <case-dir> <collection-dir> <bench-repo>
#   <case-dir>        holds public/t1, public/t2, ... (private/ is never read)
#   <collection-dir>  receives cases/<case>/session and cases/<case>/captures
#   <bench-repo>      supplies the frozen capture wrapper, copied once into the collection
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
CASE=$(cd "$1" && pwd)
OUT=$(mkdir -p "$2" && cd "$2" && pwd)
BENCH=$(cd "$3" && pwd)
NAME=$(basename "$CASE")

# Parallel cases share the collector files; each is written to a private name and renamed into place.
mkdir -p "$OUT/collector"
SOURCE="$BENCH/scripts/research300_v3/capture_structureclaw_worker_v32.py"
WRAPPER="$OUT/collector/capture_structureclaw_worker_v32.py"
[ -f "$WRAPPER" ] || { cp "$SOURCE" "$WRAPPER.$$" && mv -f "$WRAPPER.$$" "$WRAPPER"; }
cmp -s "$SOURCE" "$WRAPPER" || { echo "collection wrapper differs from $SOURCE" >&2; exit 1; }
LAUNCHER="$OUT/collector/python-with-capture.sh"
if [ ! -f "$LAUNCHER" ]; then
  printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$ROOT/.venv/bin/python" "$WRAPPER" > "$LAUNCHER.$$"
  chmod +x "$LAUNCHER.$$" && mv -f "$LAUNCHER.$$" "$LAUNCHER"
fi

[ -e "$OUT/cases/$NAME" ] && { echo "already collected: $OUT/cases/$NAME" >&2; exit 1; }
mkdir -p "$OUT/cases/$NAME"
ARGS=(--variant "${SCLAW_VARIANT:-structureclaw}")
[ -z "${SCLAW_DISABLE:-}" ] || ARGS+=(--disable "$SCLAW_DISABLE")
SCLAW_PYTHON="$LAUNCHER" SCLAW_BENCH_CAPTURE_ROOT="$OUT/cases/$NAME/captures" \
  "$ROOT/node_modules/.bin/tsx" "$ROOT/src/cli.ts" "$CASE" --out "$OUT/cases/$NAME/session" "${ARGS[@]}"
