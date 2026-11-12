#!/usr/bin/env bash
# Creates a detached worktree at <commit> for a benchmark run, so development can continue in the
# main checkout without changing code that a running batch loads. Dependencies and the local LLM
# settings are linked from the main checkout; they are not part of the source.
# Usage: bench/worktree.sh <commit> <new-dir>
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
git -C "$ROOT" worktree add --detach "$2" "$1"
for item in node_modules .venv llm.local.json; do ln -s "$ROOT/$item" "$2/$item"; done
echo "worktree at $(git -C "$2" rev-parse --short HEAD): $2"
