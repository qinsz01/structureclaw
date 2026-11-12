#!/usr/bin/env bash
# Runs every case directory under <cases-dir> with bench/run.sh, four at a time.
# Usage: bench/run-all.sh <cases-dir> <collection-dir> <bench-repo> [parallel]
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$2/logs"
ls "$1" | xargs -P "${4:-4}" -I{} sh -c "\"$ROOT/bench/run.sh\" \"$1/{}\" \"$2\" \"$3\" > \"$2/logs/{}.log\" 2>&1; echo \"done {} \$?\""
