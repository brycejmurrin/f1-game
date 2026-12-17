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

# Setup (not --run) keeps its whole output in $setup_dir/setup-<UTC stamp>-<pid>.log, the newest 3 kept, so an
# environment-start failure leaves evidence instead of a hand retry (#12861). stdout and stderr stay separate.
if (( ! $# )); then
  mkdir -p "$setup_dir"
  shopt -s nullglob; old_logs=("$setup_dir"/setup-*.log); shopt -u nullglob
  # The glob sorts by name, so by stamp: drop all but the newest 2, leaving room for this run's.
  for (( i = 0; i < ${#old_logs[@]} - 2; i++ )); do rm -f "${old_logs[i]}"; done
  setup_log="$setup_dir/setup-$(date -u +%Y%m%dT%H%M%SZ)-$$.log"
  exec > >(tee -a "$setup_log") 2> >(tee -a "$setup_log" >&2)
  printf 'Codex setup: log %s\n' "$setup_log"
fi

npm_cache="$(npm config get cache)"
if mkdir -p "$npm_cache" && cache_probe="$(mktemp "$npm_cache/.codex-setup.XXXXXX")"; then
  rm -f "$cache_probe"
else
  export npm_config_cache="$setup_dir/npm-cache"
  mkdir -p "$npm_config_cache"
fi

# Codex runs each later command in a fresh `bash -lc`, so an `export PATH` here dies with this process: those
# shells ran the image's Node 24 and failed the mesh-hash snapshots on unchanged code (18 of 18 archived threads).
# Setup (not --run) always persists the Node 22 it ran with, as $setup_dir/node22/bin/node (installed, or a link to
# a compatible node already on PATH, e.g. nvm's), three ways, each idempotent and skipped when not writable:
#  - SYSTEM-WIDE as root: a node symlink in the bin dir (default /usr/local/bin) and /etc/profile.d/apex-node22.sh,
#    so every process in the container, Codex's own tooling and global npm bins included, runs Node 22. Whatever
#    node the bin dir held (a real file or another symlink) is kept as node.pre-apex; `mv node.pre-apex node`
#    undoes it. The link dangles if $setup_dir is deleted. CODEX_SETUP_BIN_DIR= / CODEX_SETUP_PROFILE_DIR= (empty)
#    opt out of either.
#  - the env file also exports F1_GAME_CHECKOUT (this checkout's absolute path), so the F1 Dev Tools bridge finds the
#    game from a shell that starts outside it, e.g. /workspace (#12861).
#  - one guarded source line in ~/.bashrc and in the login rc bash reads (~/.bash_profile, ~/.bash_login or
#    ~/.profile); only the login rc covers `bash -lc`.
# CODEX_SETUP_BIN_DIR / CODEX_SETUP_PROFILE_DIR / HOME redirect them (tests/unit/env-installers.test.mjs).
persist_node22() {
  local bin="$1" env_file="$setup_dir/node22-env.sh" marker='# apex-node22 (tools/env/codex-setup.sh)'
  local bin_dir="${CODEX_SETUP_BIN_DIR-/usr/local/bin}" profile_dir="${CODEX_SETUP_PROFILE_DIR-/etc/profile.d}"
  mkdir -p "$setup_dir"
  local checkout="${PWD//\'/\'\\\'\'}"
  printf '%s\ncase "$PATH" in "%s:"*) ;; *) export PATH="%s:$PATH" ;; esac\nexport F1_GAME_CHECKOUT='"'%s'"'\n' \
    "$marker" "$bin" "$bin" "$checkout" > "$env_file"
  if [[ -n "$bin_dir" && -d "$bin_dir" && -w "$bin_dir" ]]; then
    local cur="$bin_dir/node"
    # Skip when the bin dir already runs this binary (our link from an earlier run, or the active node itself:
    # linking over it would make a loop).
    if [[ "$(readlink -f "$cur" 2>/dev/null)" != "$(readlink -f "$bin/node")" ]]; then
      if [[ -L "$cur" && "$(readlink "$cur")" == "$bin/node" ]]; then :
      elif [[ -e "$cur" || -L "$cur" ]]; then mv -f "$cur" "$bin_dir/node.pre-apex"; fi
      ln -sfn "$bin/node" "$cur"
    fi
  fi
  if [[ -n "$profile_dir" && -d "$profile_dir" && -w "$profile_dir" ]]; then
    cp "$env_file" "$profile_dir/apex-node22.sh"
  fi
  local login_rc="$HOME/.profile" rc
  for rc in "$HOME/.bash_profile" "$HOME/.bash_login"; do
    if [[ -f "$rc" ]]; then login_rc="$rc"; break; fi
  done
  for rc in "$HOME/.bashrc" "$login_rc"; do
    if [[ -f "$rc" ]] && grep -qF "$marker" "$rc"; then continue; fi
    if [[ -e "$rc" && ! -w "$rc" ]] || [[ ! -e "$rc" && ! -w "$HOME" ]]; then continue; fi
    printf '\nif [ -f "%s" ]; then . "%s"; fi %s\n' "$env_file" "$env_file" "$marker" >> "$rc"
  done
}

node_dir=''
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
# Persist even when the setup shell's own node is already 22 (nvm, a rerun): later login shells may not have it.
persist_bin="$setup_dir/node22/bin"
if [[ -z "$node_dir" ]]; then
  active_node="$(readlink -f "$(command -v node)")"
  mkdir -p "$persist_bin"
  if [[ "$(readlink -f "$persist_bin/node" 2>/dev/null)" != "$active_node" ]]; then ln -sfn "$active_node" "$persist_bin/node"; fi
fi
persist_node22 "$persist_bin"
printf 'Codex setup: using Node %s. For new shells use bash tools/env/codex-setup.sh --run <command>.\n' "$(node --version)"

deploy_branch=claude/f1-game-project-26h3ng
# A fresh task checkout that is only behind the deploy tip (clean tree, no commits of its own) fast-forwards to it:
# stale checkouts started many of the archived threads' reds (#12798). Anything else only reports how far behind.
# CODEX_SETUP_NO_SYNC=1 keeps HEAD where it is.
sync_deploy_tip() {
  if ! git fetch origin "$deploy_branch"; then
    printf 'WARN Codex setup: could not fetch %s from origin; skipped the behind check.\n' "$deploy_branch" >&2
    return 0
  fi
  local behind ahead
  behind=$(git rev-list --count HEAD..FETCH_HEAD)
  ahead=$(git rev-list --count FETCH_HEAD..HEAD)
  if (( behind == 0 )); then
    printf 'Codex setup: HEAD includes the fetched tip of %s.\n' "$deploy_branch"
  elif (( ahead == 0 )) && [[ -z "${CODEX_SETUP_NO_SYNC:-}" && -z "$(git status --porcelain --untracked-files=no)" ]] \
      && git merge --ff-only --quiet FETCH_HEAD; then
    printf 'Codex setup: fast-forwarded HEAD %s commit(s) to the tip of %s.\n' "$behind" "$deploy_branch"
  else
    printf 'Codex setup: HEAD is behind %s by %s commit(s); rebase onto it or report the stale checkout.\n' "$deploy_branch" "$behind"
  fi
}

sync_deploy_tip
npm ci
git config core.hooksPath .githooks
bash tools/env/mirror-skills.sh

# Informational: a PID 1 that does not reap leaves a zombie behind every orphaned tool process.
pid1="$(cat "${CODEX_SETUP_PID1_COMM:-/proc/1/comm}" 2>/dev/null || true)"
case "$pid1" in
  ''|tini|docker-init|dumb-init|systemd|init|s6-svscan|catatonit) ;;
  *) printf 'WARN: PID 1 is %s, which does not reap zombies; tooling-fast re-execs under tools/env/with-subreaper.py\n' "$pid1" >&2 ;;
esac

# What the agent's later commands run: a fresh login shell, as Codex starts one.
login_node_bin="$(bash -lc 'command -v node' 2>/dev/null || true)"
login_node="$([[ -n "$login_node_bin" ]] && "$login_node_bin" --version 2>/dev/null || true)"
printf 'Codex setup: node -v in a new login shell: %s\n' "${login_node:-none}"
if [[ -z "$login_node_bin" ]] || ! compatible_node "$login_node_bin" 2>/dev/null; then
  printf 'WARN Codex setup: a new login shell does not run Node 22.12+; use bash tools/env/codex-setup.sh --run <command>\n' >&2
fi

# Non-strict MCP readiness (#12861): a gap is reported here, in the log, not found later by a failing hosted call.
# CODEX_SETUP_SKIP_MCP=1 skips it (tests).
if [[ "${CODEX_SETUP_SKIP_MCP:-}" == 1 ]]; then
  printf 'Codex setup: MCP readiness skipped (CODEX_SETUP_SKIP_MCP=1).\n'
else
  bash tools/env/ensure-mcp-ready.sh || printf 'WARN Codex setup: ensure-mcp-ready.sh exited %s; see the log above.\n' "$?" >&2
fi

printf 'Codex setup: before claiming, check the board: node tools/ci/pr-board.mjs --brief and node tools/ci/ready-sweep.mjs --claims.\n'
