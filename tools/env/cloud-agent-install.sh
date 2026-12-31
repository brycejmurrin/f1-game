#!/usr/bin/env bash
# @doc Cursor Cloud dashboard `install`: best-effort mesa/vulkan/xvfb, then `install-browsers.sh`, then the MCP clones.
# @skill check-changes
# Dashboard / environment-build install for Apex 26 Cloud Agents.
# Idempotent. Exit 0 when the snapshot already has usable deps even if apt
# or the npm registry is unreachable (restricted egress).
#
# Not `set -e`: apt-get update 404s on archive.ubuntu.com and npm can crash
# with "Exit handler never called!" after registry ECONNRESET
# (measured 2026-08-17, bld-20260817-e70b375f).
set -uo pipefail

# Optional private runtime; no credentials or tunnel IDs are tracked here.
start_configured_chat_mcp() {
  if [[ -n "${APEX_CHAT_MCP_PROFILE:-}" ]]; then
    node "${ROOT}/tools/env/chat-mcp-service.mjs" start || echo "WARN: private chat MCP did not start; run chat-mcp-service.mjs doctor" >&2
  fi
}

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

# Strip a stray prefix=/ or globalconfig=/etc/npmrc line from one writable npmrc.
# Writes through the file (not mv), so its inode, owner, mode and any symlink stay (#11540 m1).
strip_npmrc_prefix() {
  local npmrc="$1" tmp
  if [[ -f "$npmrc" && -w "$npmrc" ]] \
      && grep -qE '^[[:space:]]*(prefix[[:space:]]*=[[:space:]]*/[[:space:]]*|globalconfig[[:space:]]*=[[:space:]]*/etc/npmrc[[:space:]]*)$' "$npmrc"; then
    tmp="$(mktemp)"
    grep -vE '^[[:space:]]*prefix[[:space:]]*=[[:space:]]*/[[:space:]]*$' "$npmrc" \
      | grep -vE '^[[:space:]]*globalconfig[[:space:]]*=[[:space:]]*/etc/npmrc[[:space:]]*$' >"$tmp" || true
    cat "$tmp" >"$npmrc"
    rm -f "$tmp"
    echo "stripped stray npm prefix=/ or globalconfig=/etc/npmrc from $npmrc"
  fi
}

# The newest nvm node version directory name, by version order, not lexical:
# v9.11.2 must not beat v22.1.0 (#11540 m1).
newest_nvm_version() {
  ls -1 "$1" 2>/dev/null | sort -V | tail -1 || true
}

# Cure npm prefix=/ when Cursor's /exec-daemon/node shadows nvm on PATH.
# Root cause (measured 2026-10-22, D·W14a): `which node` → /exec-daemon/node
# while `which npm` → ~/.nvm/.../bin/npm. npm's shebang is `#!/usr/bin/env node`,
# so process.execPath=/exec-daemon/node and npm's default prefix =
# dirname(dirname(execPath)) = "/". `npm run` then injects npm_config_prefix=/
# (and global_prefix=/) into children — tooling-fast falls to concurrency 1 and
# some unit tests fail under `npm run` while plain `node --test` passes. No
# repo .npmrc sets this. Durable cure: put nvm's node ahead of /exec-daemon via
# the world-writable /usr/local/cargo/bin slot (already first on Cloud PATH),
# strip any stray prefix=/ from npmrcs, and refuse to continue if prefix is
# still /. Do NOT write prefix= into ~/.npmrc — nvm rejects that.
ensure_npm_prefix() {
  local nvm_dir="${NVM_DIR:-$HOME/.nvm}"
  local repo_node=""
  if [[ -f "$ROOT/.nvmrc" ]]; then
    repo_node="$(tr -d '[:space:]' <"$ROOT/.nvmrc")"
  fi
  if [[ -s "$nvm_dir/nvm.sh" ]]; then
    # shellcheck disable=SC1090
    . "$nvm_dir/nvm.sh"
    # Match CI (setup-apex node 22) and the pins agents re-record on tip — not
    # /exec-daemon/node 24, which drifts planShot squeeze at the last ULP
    # (flyby-shots #9278 monaco/bahrain plans digest only).
    if [[ -n "$repo_node" ]]; then
      nvm install "$repo_node" >/dev/null 2>&1 || true
      nvm use "$repo_node" >/dev/null 2>&1 || nvm use default >/dev/null 2>&1 || nvm use node >/dev/null 2>&1 || true
    else
      nvm use default >/dev/null 2>&1 || nvm use node >/dev/null 2>&1 || true
    fi
  fi

  # Drop env overrides that force the broken prefix into child processes.
  if [[ "${npm_config_prefix:-}" == "/" ]]; then
    unset npm_config_prefix
  fi
  if [[ "${npm_config_global_prefix:-}" == "/" ]]; then
    unset npm_config_global_prefix
  fi

  # Idempotently strip stray prefix=/ (and a bogus /etc/npmrc globalconfig)
  # from writable user/global npmrcs. Never invent a prefix= line — nvm owns it.
  local npmrc
  for npmrc in "$HOME/.npmrc" /etc/npmrc /usr/local/etc/npmrc; do
    strip_npmrc_prefix "$npmrc"
  done

  # Resolve nvm's node binary (NVM_BIN after `nvm use`, else newest installed).
  local nvm_node=""
  if [[ -n "${NVM_BIN:-}" && -x "${NVM_BIN}/node" ]]; then
    nvm_node="${NVM_BIN}/node"
  elif [[ -d "$nvm_dir/versions/node" ]]; then
    local ver=""
    if [[ -n "$repo_node" ]]; then
      for candidate in "v${repo_node}" "${repo_node}"; do
        if [[ -x "$nvm_dir/versions/node/$candidate/bin/node" ]]; then ver="$candidate"; break; fi
      done
    fi
    if [[ -z "$ver" ]]; then
      ver="$(newest_nvm_version "$nvm_dir/versions/node")"
    fi
    if [[ -n "$ver" && -x "$nvm_dir/versions/node/$ver/bin/node" ]]; then
      nvm_node="$nvm_dir/versions/node/$ver/bin/node"
      export NVM_BIN="$nvm_dir/versions/node/$ver/bin"
    fi
  fi

  if [[ -n "$nvm_node" ]]; then
    hash -r 2>/dev/null || true
    local node_now prefix_now node_ok=0
    node_now="$(command -v node 2>/dev/null || true)"
    if [[ "$node_now" == "$nvm_node" ]]; then
      node_ok=1
    elif [[ -n "$node_now" && -e "$node_now" && -e "$nvm_node" ]]; then
      if [[ "$(readlink -f "$node_now" 2>/dev/null || echo "$node_now")" == "$(readlink -f "$nvm_node" 2>/dev/null || echo "$nvm_node")" ]]; then
        node_ok=1
      fi
    fi
    if [[ "$node_ok" -eq 1 ]]; then
      prefix_now="$(npm config get prefix 2>/dev/null || true)"
      if [[ -n "$prefix_now" && "$prefix_now" != "/" ]]; then
        echo "npm prefix ok: $prefix_now (node=$node_now)"
        return 0
      fi
    fi
  fi

  # Persist across sessions: /usr/local/cargo/bin is first on Cloud PATH and
  # world-writable; symlink nvm's node there so `env node` beats /exec-daemon.
  local cargo_bin="/usr/local/cargo/bin"
  if [[ -n "$nvm_node" && -d "$cargo_bin" && -w "$cargo_bin" ]]; then
    ln -sfn "$nvm_node" "$cargo_bin/node"
    echo "linked $cargo_bin/node -> $nvm_node (ahead of /exec-daemon)"
  fi

  # This install process: prefer cargo bin + nvm bin over /exec-daemon.
  if [[ -d "$cargo_bin" ]]; then
    export PATH="$cargo_bin:${PATH:-}"
  fi
  if [[ -n "${NVM_BIN:-}" && -d "$NVM_BIN" ]]; then
    export PATH="$NVM_BIN:$PATH"
  fi
  hash -r 2>/dev/null || true

  local prefix
  prefix="$(npm config get prefix 2>/dev/null || true)"
  if [[ "$prefix" == "/" || -z "$prefix" ]]; then
    echo "ERROR: npm prefix is '${prefix:-<empty>}' (node=$(command -v node 2>/dev/null || echo missing)). Want nvm's prefix, not /. Refusing to continue." >&2
    exit 1
  fi
  echo "npm prefix ok: $prefix (node=$(command -v node))"
}

# GH_TOKEN is the only GitHub identity for this install. A stored host login
# (the Cursor "cursor" account in hosts.yml) stays beside it and `gh auth logout`
# refuses to remove it while GH_TOKEN is set. Drop every stored login, with the
# token unset only in that child, so `gh auth status` shows the token user
# active. Never print or write the token.
ensure_gh_token_identity() {
  if [[ -z "${GH_TOKEN:-}" ]]; then
    return 0
  fi
  if ! command -v gh >/dev/null 2>&1; then
    echo "WARN: gh is not installed; stored GitHub host logins were left in place" >&2
    return 0
  fi
  if ! command -v python3 >/dev/null 2>&1; then
    echo "WARN: python3 missing; stored GitHub host logins were left in place" >&2
    return 0
  fi
  local status rows host user
  status="$(gh auth status --json hosts 2>/dev/null || true)"
  if [[ -z "$status" ]]; then
    echo "WARN: gh auth status returned no host list; stored logins left in place" >&2
    return 0
  fi
  if ! rows="$(printf '%s' "$status" | python3 -c '
import json, re, sys
try:
    data = json.loads(sys.stdin.read())
except Exception:
    sys.exit(2)
hosts = data.get("hosts") if isinstance(data, dict) else None
if not isinstance(hosts, dict):
    sys.exit(2)
keep = {"GH_TOKEN", "GITHUB_TOKEN"}
user_re = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})")
host_re = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9.-]{0,253})")
seen = set()
for host, accounts in hosts.items():
    if not isinstance(host, str) or host_re.fullmatch(host) is None or not isinstance(accounts, list):
        continue
    for account in accounts:
        if not isinstance(account, dict):
            continue
        login = account.get("login")
        source = account.get("tokenSource")
        if not isinstance(login, str) or user_re.fullmatch(login) is None:
            continue
        if isinstance(source, str) and source in keep:
            continue
        key = (host, login)
        if key in seen:
            continue
        seen.add(key)
        sys.stdout.write("%s\t%s\n" % (host, login))
')"; then
    echo "WARN: could not read gh auth status; stored logins left in place" >&2
    return 0
  fi
  while IFS=$'\t' read -r host user; do
    [[ -n "${user:-}" ]] || continue
    if env -u GH_TOKEN -u GITHUB_TOKEN gh auth logout --hostname "$host" --user "$user" >/dev/null 2>&1; then
      echo "logged out stored gh host login ${user}@${host}; GH_TOKEN stays the active identity"
    else
      echo "WARN: could not log out stored gh host login ${user}@${host}" >&2
    fi
  done <<< "$rows"
}

# Agents boot from a snapshot that can be behind the deploy tip. Fetch that
# tip first. Fast-forward only a checkout that is the deploy branch, or a
# detached HEAD sitting on an older deploy commit. A topic branch is left
# where it is. Fast-forward only: a local commit that is not on the tip stays.
DEPLOY_BRANCH="claude/f1-game-project-26h3ng"
sync_deploy_tip() {
  local top branch head tip
  top="$(git -C "$ROOT" rev-parse --show-toplevel 2>/dev/null || true)"
  if [[ "$top" != "$ROOT" ]]; then
    echo "WARN: ${ROOT} is not a git checkout; deploy tip not updated" >&2
    return 0
  fi
  if ! git -C "$ROOT" fetch origin "$DEPLOY_BRANCH"; then
    echo "WARN: git fetch origin ${DEPLOY_BRANCH} failed; deploy tip not updated" >&2
    return 0
  fi
  tip="$(git -C "$ROOT" rev-parse "origin/${DEPLOY_BRANCH}" 2>/dev/null || true)"
  if [[ -z "$tip" ]]; then
    echo "WARN: origin/${DEPLOY_BRANCH} is missing after fetch; deploy tip not updated" >&2
    return 0
  fi
  branch="$(git -C "$ROOT" symbolic-ref -q --short HEAD || true)"
  if [[ -n "$branch" && "$branch" != "$DEPLOY_BRANCH" ]]; then
    echo "deploy tip fetched; leaving topic branch ${branch} in place"
    return 0
  fi
  if [[ -z "$branch" ]] && ! git -C "$ROOT" merge-base --is-ancestor HEAD "origin/${DEPLOY_BRANCH}"; then
    echo "detached HEAD is not an older deploy commit; not moving it"
    return 0
  fi
  head="$(git -C "$ROOT" rev-parse HEAD)"
  if [[ "$head" == "$tip" ]]; then
    echo "deploy checkout already at ${tip}"
    return 0
  fi
  if git -C "$ROOT" merge --ff-only "origin/${DEPLOY_BRANCH}" >/dev/null 2>&1; then
    echo "fast-forwarded deploy checkout to ${tip}"
  else
    echo "WARN: deploy checkout could not fast-forward (local commits kept); still at ${head}" >&2
  fi
}

# True when something already accepts TCP on host:port. A listener is enough:
# the port is served, so this must not start a second server.
static_port_open() {
  python3 -c 'import socket, sys
s = socket.socket()
s.settimeout(0.25)
try:
    s.connect((sys.argv[1], int(sys.argv[2])))
except OSError:
    raise SystemExit(1)
finally:
    s.close()' "$1" "$2"
}

# AGENTS.md loop, first line. Starts `node tools/serve.mjs` (it also builds
# BUILT_PATHS) on 127.0.0.1:3456 only when that port is unserved. A process
# started during the environment build does not survive into a session (the
# snapshot drops it); a session runs `--ensure-static-server`. Skips a tree with no index.html so the
# install fixture never binds the host port.
ensure_static_server() {
  local host="127.0.0.1"
  local port="${APEX_STATIC_PORT:-3456}"
  if [[ ! "$port" =~ ^[0-9]{1,5}$ ]]; then
    echo "WARN: bad APEX_STATIC_PORT '${port}'" >&2
    return 1
  fi
  port=$((10#$port))
  if (( port < 1 || port > 65535 )); then
    echo "WARN: bad APEX_STATIC_PORT '${port}'" >&2
    return 1
  fi
  if [[ ! -f "$ROOT/index.html" ]]; then
    echo "static server skipped: ${ROOT}/index.html missing"
    return 0
  fi
  if static_port_open "$host" "$port"; then
    echo "static server already listening on ${host}:${port}"
    return 0
  fi
  local logdir="$ROOT/artifacts/logs"
  mkdir -p "$logdir"
  local log="$logdir/static-server-${port}.log"
  local pidfile="$logdir/static-server-${port}.pid"
  rm -f "$pidfile"
  # Double-fork and exec. A background job of this script dies with it
  # (measured: setsid/nohup still left the port closed once bash exited).
  python3 - "$host" "$port" "$log" "$pidfile" "$ROOT/tools/serve.mjs" <<'PY'
import os, sys
host, port, log, pidfile, serve = sys.argv[1:6]
if os.fork() > 0:
    os._exit(0)
os.setsid()
if os.fork() > 0:
    os._exit(0)
fd = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
os.dup2(fd, 1)
os.dup2(fd, 2)
os.close(fd)
dn = os.open("/dev/null", os.O_RDONLY)
os.dup2(dn, 0)
os.close(dn)
with open(pidfile, "w") as f:
    f.write(str(os.getpid()))
os.execvp("node", ["node", serve, "--host", host, "--port", port])
PY
  # serve.mjs builds missing generated files before it binds: allow ~10 s, but
  # stop at once when the process has already died.
  local pid="" i
  for ((i = 0; i < 100; i++)); do
    if [[ -f "$pidfile" ]]; then
      pid="$(tr -cd '0-9' < "$pidfile")"
      if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null && static_port_open "$host" "$port"; then
        echo "static server started on ${host}:${port} pid ${pid}"
        return 0
      fi
      if [[ -n "$pid" ]] && ! kill -0 "$pid" 2>/dev/null; then
        break
      fi
    fi
    sleep 0.1
  done
  echo "WARN: static server did not bind ${host}:${port} (see ${log})" >&2
  return 1
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  cat <<'EOF'
usage: bash tools/env/cloud-agent-install.sh [--help|--check-npm-prefix|--check-gh-identity|--check-deploy-tip|--ensure-static-server]

Cursor Cloud dashboard install: best-effort mesa/vulkan/xvfb, then
install-browsers.sh, then the chrome-devtools MCP clone.
Idempotent. Exit 0 when the snapshot already has usable deps.

  --check-npm-prefix  only run the npm prefix=/ cure (nvm PATH + cargo
                      bin node link + npmrc strip) and exit.
  --check-gh-identity  when GH_TOKEN is set, log out every stored gh host
                      login so the token user is the active account, then exit.
                      Never prints the token.
  --check-deploy-tip  fetch origin claude/f1-game-project-26h3ng and
                      fast-forward a deploy-branch or detached older deploy
                      checkout, then exit. Never resets a topic branch.
  --ensure-static-server
                      start node tools/serve.mjs on 127.0.0.1:3456 when that
                      port is not already listening, then exit.
                      Idempotent: a port that is already served is left alone.
EOF
  exit 0
fi

if [[ "${1:-}" == "--check-npm-prefix" ]]; then
  ensure_npm_prefix
  exit 0
fi

if [[ "${1:-}" == "--check-gh-identity" ]]; then
  ensure_gh_token_identity
  exit 0
fi

if [[ "${1:-}" == "--check-deploy-tip" ]]; then
  sync_deploy_tip
  exit 0
fi

if [[ "${1:-}" == "--ensure-static-server" ]]; then
  ensure_static_server
  exit $?
fi

# Fetch the deploy tip before anything else. A topic branch is not moved.
sync_deploy_tip

# Stored gh logins (a "cursor" account) must not stay beside GH_TOKEN.
ensure_gh_token_identity

# Always cure before any npm use (install-browsers.sh, MCP clones).
ensure_npm_prefix

# Arm the commit gate (2026-10-28 split: .githooks/pre-commit is the one owner of
# test:guards for every host). install-browsers.sh installs with --ignore-scripts,
# so package.json "prepare" never ran on a Cloud VM and core.hooksPath stayed
# unset (docs/notes/AGENT-GUARDS-2026-10-14.md). Relative, so each worktree runs
# its own copy; bash-guard.sh refuses a commit while no pre-commit hook would run.
if [[ -f "$ROOT/.githooks/pre-commit" && "$(git -C "$ROOT" config --get core.hooksPath 2>/dev/null || true)" != ".githooks" ]]; then
  git -C "$ROOT" config core.hooksPath .githooks && echo "core.hooksPath set to .githooks (the commit gate)" \
    || echo "WARN: could not set core.hooksPath=.githooks — commits will be refused until npm run prepare" >&2
fi

need_pkg() {
  dpkg -s "$1" >/dev/null 2>&1
}

ensure_apt_pkgs() {
  local missing=()
  local p
  for p in mesa-vulkan-drivers vulkan-tools xvfb tmux; do
    if need_pkg "$p"; then
      continue
    fi
    missing+=("$p")
  done
  if [[ ${#missing[@]} -eq 0 ]]; then
    echo "apt packages already present: mesa-vulkan-drivers vulkan-tools xvfb tmux"
    return 0
  fi
  echo "apt missing: ${missing[*]} — attempting install"
  if ! sudo DEBIAN_FRONTEND=noninteractive apt-get update -y; then
    echo "WARN: apt-get update failed (Ubuntu mirrors often blocked on restricted egress)" >&2
  fi
  if sudo DEBIAN_FRONTEND=noninteractive apt-get install -y "${missing[@]}"; then
    return 0
  fi
  echo "WARN: apt-get install failed for ${missing[*]}" >&2
  return 1
}

ensure_apt_pkgs || true

# Pinned workflow-lint binaries CI uses (actionlint + shellcheck only; no naga/glslang cargo).
ensure_lint_bins() {
  local lint_bin="$ROOT/artifacts/bin"
  local cargo_bin="/usr/local/cargo/bin"
  if ! bash "$ROOT/tools/env/install-lint-bins.sh" actionlint shellcheck; then
    echo "WARN: install-lint-bins actionlint shellcheck failed (workflow lint may SKIP)" >&2
  fi
  # Same persistence slot as the nvm node link: first on Cloud PATH and world-writable.
  if [[ -x "$lint_bin/actionlint" && -d "$cargo_bin" && -w "$cargo_bin" ]]; then
    ln -sfn "$lint_bin/actionlint" "$cargo_bin/actionlint"
    echo "linked $cargo_bin/actionlint -> $lint_bin/actionlint"
  fi
  if [[ -d "$lint_bin" ]]; then
    export PATH="$lint_bin:${PATH:-}"
  fi
}

ensure_lint_bins || true

# MCP clones live under gitignored scratch/. A live clone dies on cold boot
# unless the environment snapshot is Saved. Do this BEFORE any early exit
# so deferred Playwright browsers do not skip chrome-devtools / TinyFish.
ensure_mcp_clones() {
  if [[ "${APEX_SKIP_CHROME_MCP_CLONE:-}" != "1" ]]; then
    if [[ -f "$ROOT/scratch/chrome-devtools-mcp/build/src/bin/chrome-devtools-mcp.js" ]]; then
      echo "chrome-devtools MCP clone already built"
    else
      echo "Cloning chrome-devtools MCP (best-effort; npx pin remains if this fails)…"
      if ! bash "$ROOT/tools/mcp/chrome-devtools-mcp.sh" clone; then
        echo "WARN: chrome-devtools clone failed; verify uses npx chrome-devtools-mcp@1.11.0" >&2
      fi
    fi
  fi

}

# The served generated files are gitignored (AGENTS.md rule 11, 2026-10-28): build
# them before anything serves the checkout. Node builtins only; idempotent.
node "$ROOT/tools/gen/ensure-built.mjs" || echo "WARN: ensure-built failed — run node tools/gen/ensure-built.mjs" >&2

if ! bash "$ROOT/tools/env/install-browsers.sh"; then
  system_browser="$(node "$ROOT/tools/lib/chromium-path.mjs" --path || true)"
  if [[ -n "$system_browser" && -x "$system_browser" ]]; then
    echo "WARN: Playwright browser install failed; installed Chrome is present at $system_browser"
    # A browser alone cannot recover incomplete or incompatible test tooling.
    # Match install-browsers.sh's offline direct-dependency validation, including
    # dev packages even when the host defaults to production installs.
    if [[ -f node_modules/playwright/package.json && -f node_modules/sharp/package.json ]] \
        && npm ls --depth=0 --include=dev --offline >/dev/null 2>&1; then
      ensure_mcp_clones
      start_configured_chat_mcp
      ensure_static_server || echo "WARN: static server was not started" >&2
      echo "OK: cloud-agent install complete (npm ready, browsers deferred)"
      exit 0
    fi
  fi
  echo "ERROR: cloud-agent install failed" >&2
  exit 1
fi

ensure_mcp_clones

# Verify repo MCP wrappers (symlink Playwright chrome channel + mcp-smoke).
# Non-strict: a partial snapshot still passes install; session-start / agents
# use `./tools/mcp/apex-tools-mcp.sh call` when the host catalog is empty.
bash "$ROOT/tools/env/ensure-mcp-ready.sh" || true

start_configured_chat_mcp
ensure_static_server || echo "WARN: static server was not started" >&2
echo "OK: cloud-agent install complete"
