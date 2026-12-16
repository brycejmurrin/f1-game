#!/usr/bin/env bash
# @doc Install dependencies, configure Git hooks, and refresh the Codex skill mirror.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

# --run reuses the setup runtime in a new shell, including for child processes and hooks.
if (( $# )) && [[ "$1" != --run || $# -lt 2 ]]; then
  echo "usage: bash tools/env/codex-setup.sh [--run command [args...]]" >&2
  exit 2
fi

compatible_node() {
  local version
  version=$("$1" --version) && [[ "$version" =~ ^v22\.([0-9]+)\. ]] && (( BASH_REMATCH[1] >= 12 ))
}

setup_dir="$(git rev-parse --absolute-git-dir)/codex-setup"
if [[ "$PWD" == /workspace/f1-game ]]; then
  setup_dir=/workspace/.f1-game-dev
fi

npm_cache="$(npm config get cache)"
if mkdir -p "$npm_cache" && cache_probe="$(mktemp "$npm_cache/.codex-setup.XXXXXX")"; then
  rm -f "$cache_probe"
else
  export npm_config_cache="$setup_dir/npm-cache"
  mkdir -p "$npm_config_cache"
fi

if ! compatible_node node; then
  node_dir="$setup_dir/node22"
  if [[ ! -x "$node_dir/bin/node" ]] || ! compatible_node "$node_dir/bin/node"; then
    case "$(uname -m)" in
      x86_64) node_package=node-linux-x64 ;;
      aarch64) node_package=node-linux-arm64 ;;
      *) echo 'Activate Node 22 before running Codex setup on this architecture.' >&2; exit 1 ;;
    esac
    npm install --prefix "$node_dir" --no-package-lock --ignore-scripts "$node_package@$(<.nvmrc)"
    mkdir -p "$node_dir/bin"
    ln -sfn "../node_modules/$node_package/bin/node" "$node_dir/bin/node"
  fi
  compatible_node "$node_dir/bin/node" || { echo 'Codex setup requires Node 22.12 or later in the 22.x series.' >&2; exit 1; }
  export PATH="$node_dir/bin:$PATH"
fi
if (( $# )); then
  shift
  exec "$@"
fi
printf 'Codex setup: using Node %s. For new shells use bash tools/env/codex-setup.sh --run <command>.\n' "$(node --version)"

npm ci
git config core.hooksPath .githooks
bash tools/env/mirror-skills.sh

deploy_branch=claude/f1-game-project-26h3ng
# Informational only: setup already succeeded, so an offline run or a missing origin is a WARN (#11540 m2).
if ! git fetch origin "$deploy_branch"; then
  printf 'WARN Codex setup: could not fetch %s from origin; skipped the behind check.\n' "$deploy_branch" >&2
  exit 0
fi
behind=$(git rev-list --count HEAD..FETCH_HEAD)
if (( behind > 0 )); then
  printf 'Codex setup: HEAD is behind %s by %s commit(s).\n' "$deploy_branch" "$behind"
else
  printf 'Codex setup: HEAD includes the fetched tip of %s.\n' "$deploy_branch"
fi
