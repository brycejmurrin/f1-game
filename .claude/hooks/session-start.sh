#!/bin/bash
# SessionStart hook: AGENTS.md §Verification 1 as a script, not a rule.
# A fresh container with no node_modules or usable Chromium fails as a
# total-red run that looks like a boot regression. Idempotent and quiet:
# one status line to stdout (which lands in context), nothing else.
#
# Skips: APEX_SKIP_SESSION_INSTALL=1 (any host), or a missing package.json.
# APEX_SESSION_START_DRY=1 changes nothing on disk (no install, no git config, no build, no browser): each step
# reports what it would do, so tests can drive the real script.
# Each install is bounded (npm ci and the browser install: timeout 120 each, inside the hook's 300 s): a killed
# install still prints the line below.

ROOT="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"
cd "$ROOT" || exit 0
[ -f package.json ] || exit 0
# Every documented log path (test-bg, the waiter, `> artifacts/logs/gate.log`)
# assumes this exists; a fresh clone has no artifacts/ at all (2026-09-24).
mkdir -p artifacts/logs
[ "${APEX_SKIP_SESSION_INSTALL:-}" = "1" ] && exit 0

# A SUBAGENT'S COMPACTION (#13314): this hook has no matcher, so it also fires on `source: "compact"` inside a
# subagent, whose parent already set the container up. Same predicate as session-ctx.mjs isSubagent (agent_id, else
# a transcript under subagents/): one line, no install, environment, ladder or loadavg dump. Unparsable stdin is "no".
payload=""
[ -t 0 ] || payload=$(timeout 5 cat 2>/dev/null || true)
if [ -n "$payload" ]; then
  sub=$(printf '%s' "$payload" | python3 -c 'import json,re,sys
try:
  d = json.load(sys.stdin); a = d.get("agent_id")
  s = d.get("source") == "compact" and ((isinstance(a, str) and a.strip() != "") or bool(re.search(r"[\\/]subagents[\\/]", str(d.get("transcript_path") or ""))))
  print("yes" if s else "no")
except Exception: print("no")' 2>/dev/null)
  if [ "$sub" = yes ]; then
    printf 'apex26 session-start: subagent compaction; setup skipped (the parent session owns it)\n'
    exit 0
  fi
fi

status=()
DRY="${APEX_SESSION_START_DRY:-}"

# node_modules is stale when the lockfile is newer than npm's own stamp. `npm ci` installs exactly the lockfile;
# one retry only for a transient network error (a blind re-run of a failed install fixed nothing).
if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm_ci() { PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 timeout -k 5 120 npm ci --no-audit --no-fund >artifacts/session-install.log 2>&1; }
  if [ -n "$DRY" ]; then
    status+=("npm ci: would run (dry)")
  else
    npm_ci; rc=$?
    if [ "$rc" != 0 ] && [ "$rc" != 124 ] && [ "$rc" != 137 ] && grep -Eq 'ECONNRESET|ETIMEDOUT|EAI_AGAIN' artifacts/session-install.log 2>/dev/null; then
      npm_ci; rc=$?
    fi
    case "$rc" in
      0) status+=("npm ci: done") ;;
      124|137) status+=("npm ci: TIMED OUT after 120 s (artifacts/session-install.log) — run npm ci as a background task") ;;
      *) status+=("npm ci: FAILED (artifacts/session-install.log)") ;;
    esac
  fi
else
  status+=("node_modules: fresh")
fi

# THE COMMIT GATE IS GIT'S HOOK (2026-10-28, Bryce: "Yes, split it"):
# .githooks/pre-commit runs test:guards for every host, so it must be armed even
# when node_modules was fresh and npm's "prepare" did not run. RELATIVE, so each
# linked worktree runs its own tree's copy (an absolute path into the main
# checkout ran ITS hook for every worktree; red-team R15). bash-guard.sh refuses
# an agent's own hooksPath write; this hook is the sanctioned setter.
if [ -f .githooks/pre-commit ]; then
  hp=$(git config --get core.hooksPath 2>/dev/null || true)
  if [ "$hp" != ".githooks" ]; then
    if [ -n "$DRY" ]; then
      status+=("hooksPath: would set .githooks (was ${hp:-unset}; dry)")
    elif git config core.hooksPath .githooks 2>/dev/null; then
      status+=("hooksPath: .githooks (was ${hp:-unset})")
    else
      status+=("hooksPath: FAILED to set .githooks (${hp:-unset}) — commits will be refused; run npm run prepare")
    fi
  fi
fi

# The served generated files are gitignored (AGENTS.md rule 11, 2026-10-28): a fresh
# clone has none and a pull can stale them. Every session, not only on install;
# ~0.1 s, node builtins only, writes nothing when they are current. Silent on success.
if [ -z "$DRY" ] && [ -f tools/gen/ensure-built.mjs ] && ! node tools/gen/ensure-built.mjs --quiet >artifacts/session-ensure-built.log 2>&1; then
  status+=("built files: FAILED (artifacts/session-ensure-built.log)")
fi

# Reuse the same executable as the harness and MCP wrapper, including system
# Chromium on PATH. The installer chooses a writable cache if none is present.
CHROMIUM="$(node "$ROOT/tools/lib/chromium-path.mjs" --path 2>/dev/null || true)"
PW_CACHE="$(node "$ROOT/tools/lib/chromium-path.mjs" --cache-path 2>/dev/null || true)"
if [ -n "$PW_CACHE" ]; then
  export PLAYWRIGHT_BROWSERS_PATH="$PW_CACHE"
fi

if [ -n "$CHROMIUM" ] && [ -f "$CHROMIUM" ] && [ -x "$CHROMIUM" ]; then
  status+=("Chromium: present ($CHROMIUM)")
elif [ "${APEX_SKIP_BROWSER_INSTALL:-}" = "1" ] || [ -n "$DRY" ]; then
  status+=("Chromium: MISSING (install skipped)")
elif timeout -k 5 120 bash "$ROOT/tools/env/install-browsers.sh" >artifacts/session-browsers.log 2>&1; then
  status+=("Chromium: installed")
else
  status+=("Chromium: MISSING — run bash tools/env/install-browsers.sh (artifacts/session-browsers.log)")
fi

# apex-lsp (.mcp.json, tools/mcp/lsp-mcp.mjs) runs TypeScript 7's native
# `tsc --lsp` from the npm install above: nothing else to fetch, only report it.
# up = tsc answers AND the server's entry file exists; down names what is missing (#7070 P1b).
if ! tsv=$(timeout 5 "$ROOT/node_modules/.bin/tsc" --version 2>/dev/null); then
  status+=("lsp: apex-lsp down (no node_modules/.bin/tsc — npm install)")
elif [ ! -f "$ROOT/tools/mcp/lsp-mcp.mjs" ]; then
  status+=("lsp: apex-lsp down (no tools/mcp/lsp-mcp.mjs, tsc ${tsv#Version })")
else
  status+=("lsp: apex-lsp up (tsc ${tsv#Version })")
fi

# ORIENTATION IN THE SAME LINE (2026-09-16): the branch, its distance from
# the deploy tip, the dirty count and the load — the calls every session used
# to spend before its first real one. Best effort; a missing remote ref prints "?".
DEPLOY_BRANCH="claude/f1-game-project-26h3ng"
branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "?")
# UPSTREAM (#9190 F11): the shallow single-branch clone leaves the branch without an upstream, so the Stop hook's
# "unpushed commits" nag fired on a clean branch. Fetch the branch BY NAME with an explicit refspec (the clone's
# refspec maps only its own branch) and track it when the remote has it; no remote branch is a quiet no-op.
if [ "$branch" != "?" ] && [ "$branch" != "HEAD" ] && ! git rev-parse -q --verify '@{u}' >/dev/null 2>&1; then
  if [ -n "$DRY" ]; then
    git rev-parse -q --verify "refs/remotes/origin/$branch" >/dev/null 2>&1 && status+=("upstream: would set origin/$branch (dry)")
  else
    timeout -k 2 20 git fetch -q origin "+refs/heads/$branch:refs/remotes/origin/$branch" >/dev/null 2>&1
    if git rev-parse -q --verify "refs/remotes/origin/$branch" >/dev/null 2>&1 \
      && git branch -q --set-upstream-to="origin/$branch" "$branch" >/dev/null 2>&1; then
      status+=("upstream: origin/$branch")
    fi
  fi
fi
if git rev-parse --verify -q "origin/$DEPLOY_BRANCH" >/dev/null 2>&1; then
  ab=$(git rev-list --left-right --count "HEAD...origin/$DEPLOY_BRANCH" 2>/dev/null | tr '\t' '/')
else
  ab="?/?"
fi
dirty=$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')
load=$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo "?")
status+=("branch $branch (ahead/behind deploy tip $ab, dirty $dirty)" "loadavg $load")
# orchestrator: a TWIN of the github-mcp-guard.sh actions_run_trigger predicate (`orch = …`) minus agent_id (a
# subagent's compaction exits above) and of session-ctx.mjs isOrchestrator (compact-resume, session-report, orch-restore);
# change all of them together:
# APEX_ROLE=orchestrator in this process env, not as a child session unless APEX_ORCH_ENV has the env_ shape, and
# neither key planted in a settings `env` (#5819). Anything unreadable prints "no" (#6458 item 2).
orch=no
if [ "${APEX_ROLE:-}" = orchestrator ] && { [ "${CLAUDE_CODE_CHILD_SESSION:-}" != 1 ] || [[ "${APEX_ORCH_ENV:-}" =~ ^env_[A-Za-z0-9]{6,}$ ]]; }; then
  planted=$(python3 -c 'import json,os,sys
try: print(any(k in (json.load(open(f)).get("env") or {}) for f in sys.argv[1:] if os.path.exists(f) for k in ("APEX_ROLE","APEX_ORCH_ENV")))
except Exception: print(True)' "$ROOT/.claude/settings.json" "$ROOT/.claude/settings.local.json" "$HOME/.claude/settings.json" 2>/dev/null)
  [ "$planted" = False ] && orch=yes
fi
status+=("orchestrator: $orch")
# An open guard hatch is named at every start (it lifts protect-files / context-cap for the main session).
for h in .claude/allow-protected .claude/allow-context-cap; do
  [ -e "$h" ] && status+=("HATCH ACTIVE: $h (remove it when the assigned edit is done)")
done
# Auto memory restore is its own SessionStart entry (settings.json: memory-sync.sh restore).
# The gate ladder's sizes (AGENTS.md rule 3). Measured, never committed:
# committed digits made every two test-adding PRs conflict (2026-09-30).
lad=$(timeout 10 node "$ROOT/tools/gen/gen-ladder-figures.mjs" 2>/dev/null)
[ -n "$lad" ] && status+=("$lad")

printf 'apex26 session-start:'; printf ' %s;' "${status[@]}"; printf '\n'
exit 0
