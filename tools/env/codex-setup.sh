#!/usr/bin/env bash
# @doc Install dependencies, configure Git hooks, and refresh the Codex skill mirror.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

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

if [[ "$(node --version)" != v22.* ]]; then
  node_dir="$setup_dir/node22"
  if [[ ! -x "$node_dir/bin/node" ]] || [[ "$("$node_dir/bin/node" --version)" != v22.* ]]; then
    case "$(uname -m)" in
      x86_64) node_package=node-linux-x64 ;;
      aarch64) node_package=node-linux-arm64 ;;
      *) echo 'Activate Node 22 before running Codex setup on this architecture.' >&2; exit 1 ;;
    esac
    npm install --prefix "$node_dir" --no-package-lock --ignore-scripts "$node_package@22.23.5"
    mkdir -p "$node_dir/bin"
    ln -sfn "../node_modules/$node_package/bin/node" "$node_dir/bin/node"
  fi
  export PATH="$node_dir/bin:$PATH"
fi
printf 'Codex setup: using Node %s.\n' "$(node --version)"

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
