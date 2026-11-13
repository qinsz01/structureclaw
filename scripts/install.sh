#!/usr/bin/env bash
set -euo pipefail
if [ "${1:-}" = --cn ]; then
  export SCLAW_PROFILE=cn
  export NPM_CONFIG_REGISTRY="${NPM_CONFIG_REGISTRY:-https://registry.npmmirror.com}"
  node_source="${SCLAW_NODE_DIST_BASE:-https://npmmirror.com/mirrors/node/latest-v24.x}"
  shift
else
  node_source="${SCLAW_NODE_DIST_BASE:-https://nodejs.org/dist/latest-v24.x}"
fi
[ "$#" = 0 ] || { echo 'Usage: install.sh [--cn]' >&2; exit 1; }
runtime_dir="${SCLAW_DATA_DIR:-$HOME/.structureclaw}"
export SCLAW_DATA_DIR="$runtime_dir"
export NPM_CONFIG_PREFIX="${SCLAW_NPM_PREFIX:-$runtime_dir/npm-global}"
mkdir -p "$runtime_dir"
node_bin=''
if ! command -v npm >/dev/null 2>&1 || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; then
  case "$(uname -s)" in Linux) platform=linux ;; Darwin) platform=darwin ;; *) echo 'Unsupported OS' >&2; exit 1 ;; esac
  case "$(uname -m)" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) echo 'Unsupported architecture' >&2; exit 1 ;; esac
  temp_dir=$(mktemp -d)
  trap 'rm -rf "$temp_dir"' EXIT
  curl -fsSL "$node_source/SHASUMS256.txt" -o "$temp_dir/SHASUMS256.txt"
  archive=$(awk -v suffix="-$platform-$arch.tar.gz" '$2 ~ (suffix "$") {print $2; exit}' "$temp_dir/SHASUMS256.txt")
  [ -n "$archive" ] || { echo 'Cannot resolve Node archive' >&2; exit 1; }
  curl -fsSL "$node_source/$archive" -o "$temp_dir/$archive"
  expected=$(awk -v name="$archive" '$2 == name {print $1}' "$temp_dir/SHASUMS256.txt")
  if command -v sha256sum >/dev/null; then actual=$(sha256sum "$temp_dir/$archive"); else actual=$(shasum -a 256 "$temp_dir/$archive"); fi
  [ "${actual%% *}" = "$expected" ] || { echo 'Node checksum mismatch' >&2; exit 1; }
  node_parent="${SCLAW_NODE_INSTALL_PARENT:-$runtime_dir/node}"
  mkdir -p "$node_parent"
  tar -xzf "$temp_dir/$archive" -C "$node_parent"
  node_bin="$node_parent/${archive%.tar.gz}/bin:"
fi
export PATH="$node_bin$NPM_CONFIG_PREFIX/bin:$PATH"
npm install -g @structureclaw/structureclaw@latest
# Persist paths without requiring a privileged global npm prefix.
printf 'export SCLAW_DATA_DIR=%q\nexport PATH=%q:"$PATH"\n' "$runtime_dir" "$node_bin$NPM_CONFIG_PREFIX/bin" > "$runtime_dir/env.sh"
printf -v load_line '. %q' "$runtime_dir/env.sh"
for profile in "$HOME/.profile" "${ZDOTDIR:-$HOME}/.zshrc" "$HOME/.bashrc"; do
  touch "$profile"
  if ! grep -Fqx "$load_line" "$profile"; then printf '\n%s\n' "$load_line" >> "$profile"; fi
done
entry=sclaw
if [ "${SCLAW_PROFILE:-}" = cn ]; then entry=sclaw_cn; fi
if ( : </dev/tty ) 2>/dev/null; then "$entry" doctor </dev/tty; else "$entry" doctor; fi
printf 'Start: sclaw start (open a new terminal, or source %q)\n' "$runtime_dir/env.sh"
