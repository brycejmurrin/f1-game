"""bash-guard.py — the rules behind .claude/hooks/bash-guard.sh (PreToolUse, Bash).

Every rule reads the SIMPLE COMMANDS of the tool call as .claude/hooks/shellparse.py tokenises them: each element of
a pipeline, list, subshell, group, if/while/case body, substitution, `bash -c` / `eval` script and a heredoc a shell
reads, with env prefixes and wrappers (`command`, `env`, `nice`, `timeout`, `sudo`, a leading backslash …) stripped.
A quoted string or a heredoc fed to anything but a shell is data: mentioning a rule never trips it.

  1. kills by name: `pkill` and `killall` in any spelling, `pgrep`/`pidof` piped or substituted into `kill`; a
     `kill <pid>` of a Chromium unless that kill carries `APEX_KILL_OK=1` (you listed the pid yourself).
  2. a subagent (the payload's `agent_id`) never starts a browser run: the Playwright test runner and binary, a
     Chromium binary, `npm test` / `npm run test` / a browser test group, test-bg (but --status/--tail/--stop),
     verify-change without --fast/--plan, the chrome daemon, the phone-browser server, an apex-tools CLI call of a
     browser tool, tools/check/offline-precache-check.cjs (it launches playwright's chromium itself). Every in-repo launcher refuses on its own through tools/lib/harness.mjs launchChromium when
     APEX_SUBAGENT is set; a subagent's node / npm / shell / script command must start with `export APEX_SUBAGENT=1`
     on its own line (the agent cards say so), else it is refused with the exact resend (never rewritten, #9348).
     A subagent also never writes the .claude/allow-* hatches or a guard file.
  3. the commit gate stays reachable: no `git commit --no-verify` / `-n`, no core.hooksPath write or `-c` override.
     Unpushed work stays: no `git reset --hard <rev>` and no `git checkout -B` / `git switch -C` of the current branch
     while it is ahead of its upstream (#13184 D1: a refused push, then a reset, dropped two units of work).
  4. no `gh run cancel`, `gh pr merge`, `gh pr ready` (global flags such as `-R` included) or their REST / GraphQL
     forms through `gh api`, for every session; one exception: the orchestrator cancels a run with
     `gh api -X POST repos/{o}/{r}/actions/runs/<id>/cancel` (Bryce 2026-12-01). Never force-cancel.
  5. GitHub writes from a shell go through `gh api` REST only (owner decision 2026-11-30, the GitHub MCP is retired;
     it replaces the 2026-11-11 MCP-only rule). A gh write carries no app marker, so the gate reads it as Bryce's
     own act; refused therefore: adding or removing `config-ok` / `hold` (one exception: the orchestrator ADDS
     `config-ok` on a PR whose files hold no PROTECTED config path, D-042, Bryce 2026-12-01), adding `priority` / `ratchet-raise` from any session but the
     orchestrator (host parity G1, #7854; `land` stays open: AGENTS.md worker grant), replacing a whole label list, a comment or
     body starting `decision:`, merge / auto-merge, refs, contents and repo settings, and every /actions/ write but
     the orchestrator's rerun-failed-jobs / workflow dispatch / run cancel. Also refused: every gh porcelain subcommand that is
     not a known read (an alias or extension too), a GraphQL mutation, a curl / wget write to api.github.com, and an
     agent setting APEX_GH_OWNER_WRITE.
  6. a poll: a simple `sleep N` with N ≥ 20, a bare `gh run watch` or `gh run view --watch`, any loop whose body
     runs sleep or a watching ci-watch.mjs / wait-for.mjs, and a repeat loop (while/until, not `while read`) that
     runs `gh api`, `gh run`, curl or wget. A `for` over a word list and a `while read` loop are finite reads. A
     one-shot `gh api` GET stays. CI waits with subscribe_pr_activity (Cursor: subscribe_github_ci); a long sleep
     chained to a read of a log or a task's .output gets the own-task message (the task wakes you).
  7. `git push` runs alone: no pipe, redirect or chained command but `cd` (AGENTS.md loop step 6; settings.json
     denies `git push -u origin <branch> <anything>`), with tools/ci/push.mjs as the piped-output route.

Every refusal ends with FINAL: a refusal is final for that command (retro 2026-12-17 A-R8).

A command the tokeniser cannot parse is refused (fail closed). These rules catch accidents; they are not a security
boundary: a verb built at run time, a script file, or a path outside this list passes, and the server-side ruleset
(Deploy-reset), .githooks/pre-push and CI are what actually bind.

Exit 2 refuses with the reason on stderr; exit 0 with no output lets the permission flow decide. The hook never
returns a changed command: it only allows or refuses (auto mode refuses a hook-changed action from 2027-01-15, #9348).
"""
import fnmatch
import json
import os
import re
import subprocess
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from shellparse import ParseError, commands, SHELLS, Lexer, _strip, _build  # noqa: E402

ROOT = os.environ.get("CLAUDE_PROJECT_DIR") or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
KILL_HOW = ("Stop a run with 'node tools/ci/test-bg.mjs --stop'; kill an orphan Chrome by PID from a listed set "
            "(ps -eo pid,comm | awk '$2==\"chrome\"{print $1}'), then 'APEX_KILL_OK=1 kill <pid>'.")
SUB_HOW = ("a subagent never starts a browser run (AGENTS.md §Verification 10): one browser saturates this box and the "
           "parent owns it. Run the node-only checks (verify-change.mjs --fast, node --test, verify-track.cjs) and report "
           "the browser groups as NOT RUN.")
CHROME = re.compile(r"^(chrome|chromium|chromium-browser|google-chrome(-\w+)?|headless_shell|chrome-headless-shell|chrome-linux\d*)$")
GUARD_FILES = re.compile(r"(^|/)(\.claude/(hooks/|settings(\.local)?\.json$|allow-[\w-]+$)|\.githooks/|tools/hooks/|"
                         r"\.mcp\.json$|\.cursor/hooks|\.codex/hooks)")
GUARD_ROOTS = [".claude/hooks/", ".claude/settings.json", ".githooks/", "tools/hooks/", ".mcp.json", ".cursor/hooks",
               ".codex/hooks"]


# Retro 2026-12-17 A-R8/B-R3/C-R4: refused calls were re-sent verbatim, or re-worded to the same effect. Every refusal
# says so. A hook sees only its own refusals, never a classifier's, so it keeps no denial state of its own.
FINAL = (" This refusal is final for this command: do not resend it, verbatim or re-worded to the same effect. Take the "
         "route named above (per-shape routes: steward references/vendors.md §Hook refusals), or report the refusal "
         "(skill steward references/denials.md).")


def refuse(msg, final=True):
    msg = msg.rstrip()
    sys.stderr.write("BLOCKED: " + msg + (("" if msg.endswith((".", ")")) else ".") + FINAL if final else "") + "\n")
    sys.exit(2)


def has_help(args):
    return any(a in ("--help", "-h", "help") for a in args)


# --- shared readers -------------------------------------------------------------------------------------------
def git_split(argv):
    """(subcommand, its args, the -c overrides) of a git argv, past git's global options."""
    i, overrides = 1, []
    while i < len(argv):
        a = argv[i]
        if a in ("-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"):
            if a == "-c" and i + 1 < len(argv):
                overrides.append(argv[i + 1])
            i += 2
            continue
        if a.startswith("-c") and len(a) > 2:
            overrides.append(a[2:])
        if a.startswith("--config-env="):
            overrides.append(a.split("=", 1)[1])
        if a.startswith("-"):
            i += 1
            continue
        return a, argv[i + 1:], overrides
    return "", [], overrides


def gh_split(argv):
    """The positional words of a gh argv past its global flags (-R/--repo/--hostname take a value)."""
    out, i = [], 1
    while i < len(argv):
        a = argv[i]
        if a in ("-R", "--repo", "--hostname"):
            i += 2
            continue
        if a.startswith(("--repo=", "--hostname=")) or (a.startswith("-R") and len(a) > 2):
            i += 1
            continue
        out.append(a)
        i += 1
    return out


def write_targets(c):
    """Paths this simple command writes: redirection targets and the file arguments of the write verbs."""
    out = [t for op, t in c.redirs if op in (">", ">>", ">|", "&>", "&>>", "<>", ">&") and t and not t.startswith("/dev/")
           and not (op == ">&" and re.fullmatch(r"\d*-?", t))]
    a, p = c.argv, c.prog
    args = [x for x in a[1:] if not x.startswith("-")]
    if p in ("touch", "tee", "rm", "unlink", "truncate", "shred", "rmdir", "mkdir"):
        out += args
    elif p in ("cp", "mv", "ln", "install", "rsync") and args:
        out.append(args[-1])
    elif p in ("sed", "perl") and any(x.startswith("-i") or x == "--in-place" or (x.startswith("-") and not x.startswith("--") and "i" in x[1:]) for x in a[1:]):
        out += args[1:]
    elif p == "dd":
        out += [x[3:] for x in a[1:] if x.startswith("of=")]
    elif p == "chmod":
        out += args                          # the mode word is never a guarded path
    elif p == "git":
        sub, gargs, _ = git_split(a)
        if sub in ("checkout", "restore", "update-index"):
            # their path arguments are rewritten from a rev or the index (or have their mode changed); a rev or
            # branch name is never a guarded path, so every positional word counts
            for x in gargs:
                if x.startswith("-"):
                    continue
                out.append(x)
                if sub != "update-index":
                    # a pathspec that is the tree root or an ancestor directory of a guard root restores that root too
                    d = re.sub(r"^(\./)+|/+$", "", x.replace("\\", "/"))
                    if d in ("", ".", "*", ":", ":(top)"):
                        out += GUARD_ROOTS
                    else:
                        out += [r for r in GUARD_ROOTS if r.startswith(d + "/")]
    return out


# --- 1. kills by name -----------------------------------------------------------------------------------------
def rule_kill(cmds):
    by_pipe = {}
    for c in cmds:
        by_pipe.setdefault((c.nested, c.pipe), []).append(c)
    for c in cmds:
        if c.prog == "pkill":
            refuse("pkill kills by name or command line: with -f it matches your own shell (its command line contains the "
                   "pattern), and either way it takes Playwright's browsers and the parent's run. " + KILL_HOW)
        if c.prog == "killall":
            refuse("killall by name takes every Chromium and node on the box, the parent's run included. " + KILL_HOW)
    for group in by_pipe.values():
        progs = [c.prog for c in group]
        if any(p in ("pgrep", "pidof") for p in progs) and "kill" in progs[progs.index(next(p for p in progs if p in ("pgrep", "pidof"))):]:
            refuse("pgrep / pidof piped into kill kills by name exactly as pkill does. " + KILL_HOW)
    # #10263 1: a pgrep / pidof anywhere in the call feeding a kill through a variable (`pids=$(pgrep x); kill $pids`,
    # `pgrep x | while read p; do kill $p; done`): a kill whose target is an expansion, not a literal pid or job spec.
    # A pgrep / pidof feeds something when it is in a substitution, a pipeline or redirected; a bare `pgrep -fa x`
    # printing to the terminal beside an unrelated `kill $pid` does not.
    def feeds(c):
        return c.nested or len(by_pipe[(c.nested, c.pipe)]) > 1 or any(op in (">", ">>", ">|", "&>", "&>>") and not t.startswith("/dev/") for op, t in c.redirs)
    if any(c.prog in ("pgrep", "pidof") and feeds(c) for c in cmds):
        for c in cmds:
            if c.prog == "kill" and any(re.search(r"[$`]", x) for x in c.argv[1:]):
                refuse("pgrep / pidof feeding kill through a variable kills by name exactly as pkill does. " + KILL_HOW)
            if c.prog == "kill" and not [x for x in c.argv[1:] if not x.startswith("-")]:
                # `xargs kill` (shellparse unwraps xargs): its pids come from stdin, here a pgrep's output
                refuse("pgrep / pidof feeding xargs kill kills by name exactly as pkill does. " + KILL_HOW)
    for c in cmds:
        if c.prog != "kill":
            continue
        subs = [s for w, _ in c.words for s in w.subs]
        if subs:
            nested = [n for n in cmds if n.nested and n.prog in ("pgrep", "pidof")]
            if nested:
                refuse("kill $(pgrep …) / $(pidof …) kills by name exactly as pkill does. " + KILL_HOW)
        if "APEX_KILL_OK=1" in c.assigns:
            continue
        for pid in (a for a in c.argv[1:] if a.isdigit()):
            try:
                comm = open("/proc/%s/comm" % pid, encoding="utf8").read().strip()
            except OSError:
                continue
            if comm.startswith(("chrome", "chromium", "headless_shell")):
                refuse("pid %s is a Chromium (%s). Kill a browser you listed yourself as 'APEX_KILL_OK=1 kill %s'; a "
                       "browser you did not list belongs to the parent's run. %s" % (pid, comm, pid, KILL_HOW))


# --- 2. a subagent never starts a browser ---------------------------------------------------------------------
def browser_groups():
    try:
        g = json.load(open(os.path.join(ROOT, "tests/groups.json"), encoding="utf8"))["groups"]
        return {k[5:] for k, v in g.items() if k.startswith("test:") and (v.get("kind") == "browser" or "playwright" in (v.get("cmd") or ""))}
    except Exception:
        return None


def script_of(c):
    """(script basename, its args) when the command runs a node / python script, else (None, [])."""
    a = c.argv
    if c.prog in ("node", "python", "python3", "bun", "deno", "tsx"):
        rest = a[1:]
        while rest and rest[0].startswith("-"):
            if rest[0] in ("-e", "--eval", "-p", "--print", "-c", "-m"):
                return None, []
            rest = rest[1:]
        if rest:
            return os.path.basename(rest[0]), rest[1:]
        return None, []
    if c.prog.endswith((".mjs", ".js", ".cjs", ".py", ".sh")):
        return c.prog, a[1:]
    return None, []


def playwright_launch(args):
    """True unless the playwright CLI words are a non-launching subcommand."""
    words = [x for x in args if not x.startswith("-")]
    if not words:
        return not any(x in ("--version", "-V", "--help", "-h") for x in args)
    sub = words[0]
    if sub in ("install", "install-deps", "uninstall", "help", "--version"):
        return False
    if sub == "test" and any(x in ("--list", "--help", "-h") for x in args):
        return False
    return True


def is_browser(c, groups):
    p, a = c.prog, c.argv
    if CHROME.match(p):
        return True
    if p == "playwright":
        return playwright_launch(a[1:])
    if p in ("npx", "pnpx", "bunx") or (p in ("npm", "pnpm", "yarn") and a[1:2] in (["exec"], ["x"], ["dlx"])):
        k = next((j for j, x in enumerate(a[1:], 1) if not x.startswith("-") and x not in ("exec", "x", "dlx")), None)
        if k is not None and a[k].split("@")[0] in ("playwright", "") and "playwright" in a[k]:
            return playwright_launch(a[k + 1:])
    if p in ("npm", "pnpm", "yarn"):
        words = [x for x in a[1:] if not x.startswith("-")]
        if not words or has_help(a[1:]):
            return False
        # install-test / install-ci-test (it, cit) install and then run the `test` script
        if words[0] in ("test", "t", "tst", "it", "install-test", "cit", "install-ci-test"):
            return True
        if words[0] in ("run", "run-script", "rum", "urn") and len(words) > 1:
            name = words[1]
            if name == "test" or name.startswith("e2e"):
                return True
            if name.startswith("test:"):
                return groups is None or name[5:] in groups      # unknown groups.json: refuse (fail closed)
        if p == "yarn" and (words[0] == "test" or words[0].startswith("test:") and (groups is None or words[0][5:] in groups)):
            return True
        return False
    s, args = script_of(c)
    if s == "offline-precache-check.cjs":    # its own chromium.launch, not launchChromium: APEX_SUBAGENT never reaches it (#6544 U14);
        return not any(x in ("--help", "-h") for x in args)   # it honours only --help/-h: a bare `help` is a circuit id and boots Chromium
    if s is None or has_help(args):
        return False
    if s in ("cli.js", "playwright", "playwright.js") and "playwright" in next(x for x in a[1:] if not x.startswith("-")):
        return playwright_launch(args)
    if s == "test-bg.mjs":
        return not any(x in ("--status", "--tail", "--stop", "--list") for x in args)
    if s == "run-playwright.mjs":
        return "--list" not in args
    if s == "verify-change.mjs":
        return not any(x in ("--fast", "--plan") for x in args)
    if s == "debug-chrome.mjs":
        return bool(args) and args[0] in ("start", "restart", "launch")
    if s == "browser-http-up.mjs":
        return "--stop" not in args
    if s == "probe-mcp.py":
        return "chrome-start" in args
    if s in ("apex-tools-mcp.mjs", "apex-tools-mcp.sh", "mcp-cli.mjs") and args[:1] == ["call"] and len(args) > 1:
        try:
            ti = json.loads(args[2]) if len(args) > 2 else {}
        except ValueError:
            ti = None
        return mcp_browser_call(args[1], ti)
    return False


def mcp_browser_call(tool, ti):
    """The same judgement as mcp-browser-guard.sh, for an apex-tools CLI `call`."""
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import importlib.util
        spec = importlib.util.spec_from_file_location("mcp_browser_rules", os.path.join(os.path.dirname(os.path.abspath(__file__)), "mcp_browser_rules.py"))
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        name = tool if tool.startswith("mcp__") else "mcp__apex-tools__" + (tool if tool.startswith("apex_") else "apex_" + tool)
        return m.is_browser_call(name, ti, ROOT)
    except Exception:
        return True                          # cannot judge: refuse (fail closed)


def rule_subagent(cmds):
    groups = browser_groups()
    for c in cmds:
        if is_browser(c, groups):
            refuse(SUB_HOW + " (command: %s)" % " ".join(c.argv)[:120])
        for t in write_targets(c):
            if GUARD_FILES.search(t.replace("\\", "/")):
                refuse("a subagent cannot write %s: the .claude/allow-* hatches and the guard files (hooks, settings, "
                       ".githooks, tools/hooks) are the main session's (AGENTS.md rule 10). Report the change for the parent." % t)


# --- 3. the commit gate stays reachable -----------------------------------------------------------------------
COMMIT_ARG_LONG = {"--message", "--file", "--author", "--date", "--reuse-message", "--reedit-message", "--fixup",
                   "--squash", "--template", "--cleanup", "--trailer", "--pathspec-from-file"}


def commit_skips_hook(args):
    """True when a `git commit` argument list carries --no-verify (or a prefix of it) or -n in a short cluster."""
    i = 0
    while i < len(args):
        a = args[i]
        if a == "--":
            return False
        if a.startswith("--"):
            name = a.split("=", 1)[0]
            if len(name) >= 6 and "--no-verify".startswith(name):
                return True
            i += 2 if (name in COMMIT_ARG_LONG and "=" not in a) else 1
            continue
        if a.startswith("-") and len(a) > 1:
            for j, ch in enumerate(a[1:], 1):
                if ch == "n":
                    return True
                if ch in "mFCct":
                    if j == len(a) - 1:
                        i += 1               # its value is the next word
                    break
                if ch in "Su":
                    break                    # an optional value, attached
        i += 1
    return False


def hookspath_write(sub, args, overrides):
    if any(o.lower().startswith("core.hookspath") for o in overrides):
        return True
    if sub != "config":
        return False
    low = [a.lower() for a in args]
    if "core.hookspath" not in low:
        return False
    k = low.index("core.hookspath")
    before = low[:k]
    reads = {"--get", "--get-all", "--get-regexp", "--list", "-l", "get", "--show-origin", "--show-scope", "--null", "-z",
             "--global", "--local", "--system", "--worktree", "--type", "--default", "--includes", "--no-includes"}
    if any(b in ("--unset", "--unset-all", "--replace-all", "--add", "set", "unset", "--rename-section", "--remove-section", "--edit", "-e") for b in before):
        return True
    if any(b in ("--get", "--get-all", "--get-regexp", "get", "--list", "-l") for b in before):
        return False
    return len(args) > k + 1                 # `git config core.hooksPath VALUE` sets; with no value it reads


def rule_commit(cmds):
    for c in cmds:
        if c.prog != "git":
            continue
        sub, args, overrides = git_split(c.argv)
        if sub == "commit" and not has_help(args) and commit_skips_hook(args):
            refuse("git commit --no-verify / -n skips .githooks/pre-commit, the one commit gate (test:guards, docs-integrity, "
                   "the ratchet auto-raise; AGENTS.md §The loop step 5). Commit without it; a red guard is work, not a flag.")
        if hookspath_write(sub, args, overrides):
            refuse("core.hooksPath is set once by the SessionStart hook / npm run prepare (.githooks); an agent never moves "
                   "or overrides it (a read is 'git config --get core.hooksPath'). Run 'npm run prepare' if commits say no hook would run.")
        if any(re.match(r"^GIT_CONFIG_(KEY|VALUE)_\d+=", a) and "hookspath" in a.lower() for a in c.assigns):
            refuse("core.hooksPath overridden through GIT_CONFIG_KEY_n: an agent never moves the commit gate. Commit plainly.")
        if sub == "push" and not has_help(args) and push_hits_deploy(args):
            refuse("git push to the deploy branch (%s): it lands by PR through the gate ruleset (AGENTS.md §Git branch & deploy). "
                   "Push your own branch with 'git push -u origin <branch>' and add 'land'." % DEPLOY_BRANCH)
        ahead = discards_branch(sub, args, git_dir_arg(c.argv)) if sub in ("reset", "checkout", "switch") else 0
        if ahead:
            refuse("git %s would drop %d commit(s) this branch has not pushed (#13184 D1). Push them first ('git push -u origin "
                   "<branch>'); a refused push is a denial to report, and the work is kept as a patch: post "
                   "'git format-patch @{u}..' on the PR before anything else (skill steward references/denials.md)." % (sub, ahead))
        if sub == "push" and not has_help(args):
            why = push_unsafe(args)
            if why:
                refuse("git push %s: never (AGENTS.md rule 12 and §Git branch & deploy: never force-push or --no-verify; .githooks/pre-push is the "
                       "push gate). Push your own branch plainly with 'git push -u origin <branch>'; a conflict is cured by "
                       "'node tools/ci/sync-pr.mjs <branch>', a merge commit, never a rewrite." % why)


def git_dir_arg(argv):
    """The directory a `git -C <dir>` runs in (relative to CWD), else CWD."""
    d, i = CWD or os.getcwd(), 1
    while i < len(argv) - 1 and argv[i].startswith("-"):   # git's global options only, never the subcommand's
        if argv[i] == "-C":
            d = os.path.join(d, argv[i + 1])
        i += 2 if argv[i] in ("-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env") else 1
    return d


def git_out(cwd, *args):
    try:
        r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=10)
    except Exception:
        return None
    return r.stdout.strip() if r.returncode == 0 else None


def discards_branch(sub, args, cwd):
    """'git reset --hard <rev>' / 'git checkout -B <current>' / 'git switch -C <current>' while the current branch has
    commits its upstream lacks: the count, else 0. No upstream, no branch or an unreadable repo reads 0 (the seatbelt
    judges only what it can see)."""
    if has_help(args):
        return 0
    if sub == "reset":
        if "--hard" not in args:
            return 0
        revs = [a for a in args if not a.startswith("-") and a != "--"]
        if not revs or revs[0] in ("HEAD", "@"):
            return 0                                  # resets the tree to HEAD: no commit is lost
    elif sub in ("checkout", "switch"):
        flag = "-B" if sub == "checkout" else "-C"
        long_flag = "--force-create" if sub == "switch" else None
        names = [args[i + 1] for i, a in enumerate(args[:-1]) if a == flag or (long_flag and a == long_flag)]
        names += [a.split("=", 1)[1] for a in args if long_flag and a.startswith(long_flag + "=")]
        names += [a[2:] for a in args if a.startswith(flag) and len(a) > 2]
        if not names or names[0] != git_out(cwd, "symbolic-ref", "--short", "-q", "HEAD"):
            return 0                                  # another branch: the current one keeps its commits
    else:
        return 0
    n = git_out(cwd, "rev-list", "--count", "@{u}..HEAD")
    return int(n) if n and n.isdigit() else 0


def push_unsafe(args):
    """'--force' / '--no-verify' when a `git push` argument list forces (any spelling, a +refspec included) or skips the
    pre-push hook; None otherwise. git_split has already stepped past git's global options (-C, -c, --git-dir …)."""
    pos, i = [], 0
    while i < len(args):
        a = args[i]
        if a == "--":
            pos += args[i + 1:]
            break
        if a.startswith("--"):
            name = a.split("=", 1)[0]
            if len(name) >= 6 and "--no-verify".startswith(name):
                return "--no-verify"
            if name in ("--force", "--force-with-lease") or (len(name) >= 5 and "--force".startswith(name)) or \
                    name.startswith("--force-with"):
                return "--force"
            i += 2 if (a in PUSH_ARG_LONG) else 1
            continue
        if a.startswith("-") and len(a) > 1:
            for j, ch in enumerate(a[1:], 1):
                if ch == "f":
                    return "--force"
                if ch == "o":
                    if j == len(a) - 1:
                        i += 1               # -o <option>: the value is the next word
                    break                    # -o<option>: the rest of the word is the value
            i += 1
            continue
        pos.append(a)
        i += 1
    if any(s.startswith("+") for s in pos[1:]):   # pos[0] is the remote
        return "--force"
    return None


# #8021 m12 (#8087 K5): the REST refs write is refused in rest_write; this is the same refusal for a git refspec.
# .githooks/pre-push binds; this catches it before the network.
DEPLOY_BRANCH = "claude/f1-game-project-26h3ng"
PUSH_ARG_LONG = {"--repo", "--push-option", "--receive-pack", "--exec"}


def push_hits_deploy(args):
    """True when a `git push` argument list names the deploy branch as a destination (any refspec form, a glob or the
    `:` matching refspec included) or pushes every branch (`--mirror`, `--all`, `--branches`; #10480)."""
    pos, i = [], 0
    while i < len(args):
        a = args[i]
        if a == "--":
            pos += args[i + 1:]
            break
        if a in ("--mirror", "--all", "--branches"):
            return True
        if a.startswith("--"):
            i += 2 if (a in PUSH_ARG_LONG) else 1
            continue
        if a.startswith("-") and len(a) > 1:
            i += 2 if a[-1] == "o" else 1   # -o <option> takes a value
            continue
        pos.append(a)
        i += 1
    for spec in pos[1:]:                    # pos[0] is the remote
        bare = spec.lstrip("+")
        if bare == ":":                     # the matching refspec: every branch both sides have, the deploy one too
            return True
        dst = bare.rsplit(":", 1)[-1]
        if re.sub(r"^refs/heads/", "", dst) == DEPLOY_BRANCH:
            return True
        if "*" in dst and any(fnmatch.fnmatchcase(t, dst) for t in (DEPLOY_BRANCH, "refs/heads/" + DEPLOY_BRANCH)):
            return True                     # a glob refspec (`refs/heads/*:refs/heads/*`) whose pattern covers it
    return False


# --- 4. no cancel, merge or ready flip from a shell -----------------------------------------------------------
# Owner request 2026-11-18: only the ORCHESTRATOR (skill steward §CI) acts on runs. Since the GitHub MCP retired
# (2026-11-30) it re-runs failed jobs and dispatches through `gh api` REST (rest_write below). Bryce 2026-12-01 ~08:45Z
# ("Edit the guard to cancel"): the orchestrator also cancels a run through that REST form, `-X POST …/cancel` only;
# `gh run cancel`, force-cancel, the GraphQL mutation and curl stay refused for every session, and workers never cancel.
ORCH_CI = ("Only the orchestrator acts on runs: `gh api -X POST repos/{o}/{r}/actions/runs/<id>/rerun-failed-jobs`, "
           "`gh api -X POST repos/{o}/{r}/actions/runs/<id>/cancel` or "
           "`gh api repos/{o}/{r}/actions/workflows/<file>/dispatches -f ref=<branch> -f 'inputs[k]=v'`, each act logged in "
           "one comment (skill `steward` §CI); workers never, and nobody force-cancels or uses `gh run cancel`.")


def orch_cancel(paths, method):
    """The one cancel a shell may send: the orchestrator's explicit REST `-X POST …/actions/runs/<id>/cancel`."""
    return method == "POST" and is_orchestrator() and \
        any(re.fullmatch(r"/?repos/[^/]+/[^/]+/actions/runs/\d+/cancel", p) for p in paths)


def rule_gh(cmds):
    for c in cmds:
        a = c.argv
        if c.prog == "gh":
            w = gh_split(a)
            if has_help(w):
                continue
            if w[:2] == ["run", "cancel"]:
                refuse("cancelling an Actions run from a shell: never. A queued run holds no slot, so a worker's cancel only loses "
                       "its place (AGENTS.md §Coordination); your next push replaces your superseded run. " + ORCH_CI)
            if w[:2] == ["pr", "merge"]:
                refuse("no session merges or arms (AGENTS.md §Coordination): add the 'land' label and land.yml's gate arms auto-merge.")
            if w[:2] == ["pr", "ready"] and "--undo" not in w:
                refuse("a draft goes ready through 'node tools/ci/ship-pr.mjs' and then "
                       "'gh api -X POST repos/{o}/{r}/pulls/<n>/ccr/ready_for_review' (the Plan gate and CI check it), never 'gh pr ready'.")
            if w[:1] == ["api"]:
                text = " ".join(a)
                paths = [x for x in w[1:] if not x.startswith("-")]
                method = None
                for i, x in enumerate(a):
                    if x in ("-X", "--method") and i + 1 < len(a):
                        method = a[i + 1].upper()
                    elif x.startswith("--method="):
                        method = x[9:].upper()
                    elif x.startswith("-X") and len(x) > 2:
                        method = x[2:].upper()
                if any(re.search(r"actions/runs/[^/]+/(force-)?cancel\b", p) for p in paths) and not orch_cancel(paths, method):
                    refuse("cancelling an Actions run through the API (…/actions/runs/<id>/cancel) from a shell: the "
                           "orchestrator's explicit `-X POST` only, never force-cancel. " + ORCH_CI)
                if method == "PUT" and any(re.search(r"pulls/\d+/merge\b", p) for p in paths):
                    refuse("no session merges (AGENTS.md §Coordination): the REST merge is the same act as gh pr merge; add the 'land' label.")
                if paths[:1] and normalise_endpoint(paths[0]) == "graphql":
                    if re.search(r"\b(mergePullRequest|enablePullRequestAutoMerge)\b", text):
                        refuse("no session merges or arms (AGENTS.md §Coordination): the GraphQL merge is the same act as gh pr merge; add the 'land' label.")
                    if re.search(r"\bmarkPullRequestReadyForReview\b", text):
                        refuse("a draft goes ready through 'node tools/ci/ship-pr.mjs' and the REST ccr/ready_for_review flip, not the GraphQL mutation.")
                    if re.search(r"\bcancelWorkflowRun\b", text):
                        refuse("cancelling an Actions run through GraphQL: never. " + ORCH_CI)
        if c.prog in ("curl", "wget", "http", "xh") and any(re.search(r"api\.github\.com/repos/[^\s]*/actions/runs/[^/\s]+/(force-)?cancel\b", x) for x in a):
            refuse("cancelling an Actions run through the API (…/actions/runs/<id>/cancel) from a shell: never. " + ORCH_CI)


# --- 5. GitHub writes from a shell: gh api REST only, never one that reads as the owner's own act ----------------
# A write made with the gh token is recorded as the owner's own act (no app marker). Owner decision 2026-11-30: the
# GitHub MCP is retired, so REST writes pass except the ones rest_write() names; porcelain writes stay refused.
GH_ANY = {"auth", "browse", "completion", "config", "help", "licenses", "search", "status", "version", "preview", "co"}
GH_READS = {
    "pr": set(), "issue": set(),   # every pr/issue read is GraphQL, refused in cloud sessions: GH_GRAPHQL_READS
    "run": {"view", "list", "watch", "download"},
    "workflow": {"view", "list"},
    "release": {"view", "list", "download", "verify", "verify-asset"},
    "repo": {"view", "list", "clone", "set-default", "gitignore", "license"},
    "label": {"list"}, "secret": {"list"}, "variable": {"list", "get"}, "cache": {"list"},
    "ruleset": {"view", "list", "check"}, "gist": {"view", "list", "clone"},
    "project": {"view", "list", "field-list", "item-list"}, "org": {"list"},
    "codespace": {"list", "view", "logs"}, "ssh-key": {"list"}, "gpg-key": {"list"},
    "attestation": {"verify", "download", "inspect", "trusted-root"}, "agent-task": {"list", "view"},
    "extension": {"list", "search", "browse"}, "alias": {"list"},
}
# #8056 P2: `gh pr …` / `gh issue …` reads go through GraphQL, which GitHub refuses for this token in a cloud session,
# so the call fails after the fact. Refuse them up front with the REST form that works.
GH_GRAPHQL_READS = {
    "pr": "`gh api repos/{o}/{r}/pulls/<n>` (view), `gh api 'repos/{o}/{r}/pulls?state=open&per_page=100'` (list), "
          "`gh api repos/{o}/{r}/pulls/<n>/files` (diff: add -H 'Accept: application/vnd.github.diff' to pulls/<n>), "
          "`gh api repos/{o}/{r}/commits/<sha>/check-runs` (checks), or `node tools/ci/pr-board.mjs --json` (the board)",
    "issue": "`gh api repos/{o}/{r}/issues/<n>` (view), `gh api repos/{o}/{r}/issues/<n>/comments` (comments), "
             "`gh api 'repos/{o}/{r}/issues?state=open&per_page=100'` (list)",
}
GH_NESTED = {("repo", "autolink"), ("repo", "deploy-key")}   # `gh repo autolink list` reads, the rest write
REST_FOR = {
    "label": "labels: one POST per issue (several `-f 'labels[]=<name>'` may share it), `gh api -X POST repos/{o}/{r}/issues/<n>/labels -f 'labels[]=<name>'`, or "
             "`gh api -X DELETE repos/{o}/{r}/issues/<n>/labels/<name>` (never config-ok or hold)",
    "comment": "a comment: `gh api repos/{o}/{r}/issues/<n>/comments -F body=@<file>` (issue or PR)",
    "pr": "a PR: `gh api repos/{o}/{r}/pulls -f title=… -f head=… -f base=… -F draft=true -F body=@<file>`, "
          "`gh api -X PATCH repos/{o}/{r}/pulls/<n> -F body=@<file>`; draft state: `pulls/<n>/ccr/ready_for_review|convert_to_draft`",
    "issue": "an issue: `gh api repos/{o}/{r}/issues -f title=… -F body=@<file>` or `-X PATCH …/issues/<n> -f state=closed`",
    "run": "a worker never cancels or dispatches, and re-runs only a run cancelled with zero failed jobs, once, through "
           "`node tools/ci/ci-rerun.mjs <id>` (skill `steward` §CI); else say so on the PR (needs-decision). " + ORCH_CI.rstrip("."),
}
GH_HOW = ("Write to GitHub with `gh api` REST (the GitHub MCP is retired, owner decision 2026-11-30); gh porcelain "
          "writes and GraphQL are refused. A gh write is recorded as Bryce's own click, so the writes that would "
          "impersonate him stay refused (AGENTS.md §Coordination). Reads stay open: gh api GETs, gh auth status.")
OWNER_OPT_IN = "APEX_GH_OWNER_WRITE"
API_VALUE_FLAGS = {"-X", "--method", "-H", "--header", "-f", "--raw-field", "-F", "--field", "--input", "-q", "--jq",
                   "-t", "--template", "--cache", "--hostname", "-p", "--preview"}


def gh_refuse(what, kind):
    refuse("%s writes to GitHub with the owner's gh token. %s Instead, %s." % (what, GH_HOW, REST_FOR.get(kind, REST_FOR["pr"])))


def gh_api_parse(argv_after_api):
    """(endpoint, explicit method or None, fields as (flag, 'k=v'), input file or None) of a `gh api` call."""
    endpoint, method, fields, inp, i, a = None, None, [], None, 0, argv_after_api
    while i < len(a):
        x = a[i]
        name, eq, val = x.partition("=") if x.startswith("--") else (x, "", "")
        if x.startswith("--") and eq and name in API_VALUE_FLAGS:
            v = val
            i += 1
        elif x in API_VALUE_FLAGS:
            name, v = x, (a[i + 1] if i + 1 < len(a) else "")
            i += 2
        elif re.match(r"^-[XfFHqtp].", x):
            name, v = x[:2], x[2:]
            i += 1
        else:
            if not x.startswith("-") and endpoint is None:
                endpoint = x
            i += 1
            continue
        if name in ("-X", "--method"):
            method = v.upper()
        elif name in ("-f", "--raw-field", "-F", "--field"):
            fields.append((name, v))
        elif name == "--input":
            inp = v
    return endpoint, method, fields, inp


def graphql_text(fields, inp):
    """The query text of a gh api graphql call, or None when it cannot be read (a file that is not there, stdin)."""
    parts = []
    for flag, kv in fields:
        k, _, v = kv.partition("=")
        if flag in ("-F", "--field") and v.startswith("@"):
            try:
                v = open(v[1:], encoding="utf8").read()
            except OSError:
                return None
        parts.append(v)
    if inp is not None:
        try:
            parts.append(open(inp, encoding="utf8").read())
        except OSError:
            return None
    return "\n".join(parts)


# Owner decision 2026-11-30 ~08:25Z ("you have my permission to allow guard"): the built-in GitHub MCP server was
# retired for the org, so `gh api` REST is now the agents' only write route. REST writes pass, EXCEPT those that
# would impersonate the owner's own act (a gh write carries no app marker, so the gate's provenance reads it as his
# click) or that merge, arm, cancel, rewrite refs or change repo settings. GraphQL mutations and gh porcelain
# writes stay refused (GraphQL is refused upstream anyway).
# The label and body rules live in ONE table both GitHub doors import (github_rules.py; github-mcp-guard.sh is the
# other door, roles review #8360 row 9), so the two cannot drift again.
from github_rules import label_change_refusal, create_labels_refusal, body_refusal, protected_files  # noqa: E402
import github_rules  # noqa: E402
REST_HOW = ("gh api REST writes are allowed (GitHub MCP retired 2026-11-30), but not this one: ")
BODY_CURE = ("Cure: write the body with the Write tool FIRST (its own call), then post it with a literal absolute path, "
             "`node tools/ci/gh-post.mjs --issue <n> --body-file /abs/path/body.md` (or `--pr <n>`) for a comment, or "
             "`gh api repos/{o}/{r}/issues/<n>/comments -F body=@/abs/path/body.md`, one post per call; or, in the same "
             "command, `cat > /abs/path/body.md <<'EOF'` … `EOF` before the gh call (a quoted delimiter, not piped into it).")


SUBAGENT = False   # set by main() from the payload's agent_id


def is_orchestrator():
    """github_rules.is_orchestrator, the same predicate as github-mcp-guard.sh; a subagent is never the orchestrator."""
    return github_rules.is_orchestrator(SUBAGENT)


def protected_files_of(path):
    """D-042 for the gh route: the PR's PROTECTED files, read live; None when they cannot be read (fail closed)."""
    m = re.fullmatch(r"repos/([^/]+/[^/]+)/issues/(\d+)/labels", path)
    return protected_files(m.group(1), m.group(2)) if m else None


# #8056 P1: the hook judges a command BEFORE it runs, so `-F body=@F` where F is written by the same command does not
# exist yet. WRITTEN maps the absolute path of each file an EARLIER command of this call writes from a heredoc
# (`cat > F <<'EOF'`, not in the gh call's own pipeline) to that body, so the guard judges the text the post will send.
# CWD expands `$PWD` / `${PWD}`; UNREAD names why the last body could not be read, for the refusal.
# MOVED is the working directory an earlier `cd` of this call set: None (no cd), an absolute path (#12317: every cd
# before it had a literal absolute target), or CD_UNKNOWN (a computed or relative target, pushd / popd, or a cd the
# caller's shell may not keep: one in a subshell, a substitution, a pipeline or a background job).
CD_UNKNOWN = object()
WRITTEN, CWD, MOVED, UNREAD, ASSIGN_ENV, SCRIPT = {}, None, None, "", {}, ""


def _forks(text, cmds):
    """True when the call has a subshell `( … )` or a background `&` (heredoc bodies and quoted words left out): a cd
    there may not move the caller's shell, so no cd of this call is trusted."""
    for c in cmds:
        for h in c.heredocs or []:
            text = text.replace(h, "")
    text = re.sub(r"'[^']*'|\"(?:\\.|[^\"\\])*\"", "", text)
    return bool(re.search(r"(?<![$<>=])\(", text) or re.search(r"(?<![&>|])&(?![&>])", text))


def cd_state(cmds, upto):
    """The directory the cds among cmds[:upto] leave the caller's shell in (see MOVED)."""
    base = None
    for c in cmds[:upto]:
        if c.prog in ("pushd", "popd"):
            return CD_UNKNOWN
        if c.prog != "cd":
            continue
        args = [a for a in c.argv[1:] if a != "--"]
        alone = sum(1 for x in cmds if x.pipe == c.pipe) == 1
        if c.nested or not alone or _forks(SCRIPT, cmds) or len(args) != 1 or not args[0].startswith("/") \
                or re.search(r"[$`~*?\[\\]", args[0]):
            return CD_UNKNOWN
        base = os.path.normpath(args[0])
    return base


_NOW = object()


def local_path(p, moved=_NOW):
    """The absolute path a shell would open for `p`: $PWD / ${PWD} expanded, relative paths against the directory the
    call's earlier literal absolute `cd` set, else the hook's cwd (`moved`: a cd_state, default MOVED). None after a
    cd the guard cannot follow, or when `p` holds any other expansion, which the guard cannot evaluate."""
    moved = MOVED if moved is _NOW else moved
    if moved is CD_UNKNOWN and not p.startswith("/"):
        return None                          # a cd / pushd / popd it cannot follow moved $PWD and the relative base
    base = moved if isinstance(moved, str) else (CWD or os.getcwd())
    p = re.sub(r"\$\{PWD\}|\$PWD\b", lambda _: base, p)
    if re.search(r"[$`~]", p):
        return None
    return os.path.normpath(os.path.join(base, p))


def read_file(p):
    """The text of @file `p`: a same-command heredoc first, then the file on disk; None (and UNREAD set) if neither."""
    global UNREAD
    path = local_path(p)
    if path is None:
        UNREAD = ("%s holds an expansion the guard cannot evaluate (only $PWD is expanded), or is relative after a cd "
                  "in the same call that is not one literal absolute path (cd /abs/dir is followed)" % p)
        return None
    try:
        disk = open(path, encoding="utf8").read()
    except OSError:
        disk = None
    if path in WRITTEN:
        if WRITTEN[path] is None:
            UNREAD = ("%s is written by an unquoted heredoc that expands $, ` or \\ when it runs; quote its delimiter "
                      "(<<'EOF') so the text is literal" % p)
            return None
        # the heredoc may not run (`false && cat …`, `cat … || gh …`): an existing file's text is judged too
        return [WRITTEN[path]] + ([disk] if disk is not None else [])
    if disk is None:
        UNREAD = "%s does not exist yet when the hook runs (it judges the command before any part of it runs)" % p
    return disk


def set_written(cmds, i):
    """Point field_values at what cmds[:i] wrote, and at literal assignments up to cmds[i]."""
    global WRITTEN, MOVED, ASSIGN_ENV
    MOVED = cd_state(cmds, i)
    WRITTEN = heredoc_writes(cmds, i)
    ASSIGN_ENV = literal_env(cmds, i)


# Programs that write no file without an output redirect; any other program (cp, mv, tee, sed, a shell, an
# interpreter …) or any other output redirect in the call means the heredoc is not the last word on F, so none is read.
QUIET = {"cd", "cat", "true", "false", ":", "echo", "printf", "mkdir", "ls", "test", "[", "sleep", "date", "wc", "head"}


def heredoc_writes(cmds, upto):
    """{abs path: body or None} for each `cat > F <<EOF` among cmds[:upto] outside cmds[upto]'s pipeline. None marks
    an unquoted heredoc whose body would expand ($, `, \\): its text is not knowable here. Empty (the file on disk is
    judged, as before) when any command of the call could also write: a program outside QUIET, or an output redirect
    that is not one of these heredoc cats' own."""
    out, me = {}, cmds[upto]
    for c in cmds:
        outs = [t for op, t in c.redirs if op not in ("<", "<<", "<<-", "<<<") and t not in ("/dev/null", "&1", "&2")
                and not re.fullmatch(r"&?\d", t or "")]
        is_cat = c.prog == "cat" and c.argv == ["cat"] and len(c.heredocs) == 1 and len(outs) == 1
        # gh counts only as `gh api` with no --output: `gh release download -O F`, `gh run download` write files
        gh_quiet = c.prog == "gh" and (gh_split(c.argv) or [""])[0] == "api" and \
            not any(x in ("-o", "--output") or x.startswith("--output=") for x in c.argv)
        if (c.prog not in QUIET and not gh_quiet) or (outs and not is_cat):
            return {}
    for j, c in enumerate(cmds[:upto]):
        if c.prog != "cat" or c.argv != ["cat"] or c.pipe == me.pipe or len(c.heredocs) != 1:
            continue
        tgt = [t for op, t in c.redirs if op in (">", ">|", "1>")]
        lit = (getattr(c, "heredoc_literal", None) or [False])[0]
        if len(tgt) != 1 or not [op for op, _ in c.redirs if op in ("<<", "<<-")]:
            continue
        path = local_path(tgt[0], cd_state(cmds, j))
        if path is not None:
            body = c.heredocs[0] + "\n"
            out[path] = body if lit or not re.search(r"[$`\\]", body) else None
    return out


_SUB_MARK = {"$(…)", "`…`", "<(…)"}


def literal_env(cmds, upto):
    """Literal VAR=value assignments in this call up through cmds[upto]. Nested substitutions are not the caller's shell."""
    me = cmds[upto]
    env = {}
    for c in cmds[:upto + 1]:
        if c.nested and not me.nested:
            continue
        for a in c.assigns or []:
            m = re.fullmatch(r"([A-Za-z_][A-Za-z0-9_]*)=(.*)", a)
            if not m:
                continue
            name, val = m.group(1), m.group(2)
            if re.search(r"[$`]", val):
                env.pop(name, None)
            else:
                env[name] = val
    return env


def _subst_value(toks):
    """Text of `$(cat file)`, `` `cat file` `` or `$(< file)`. The placeholder when it is not that form.
    None when that file cannot be read (UNREAD names why)."""
    global UNREAD
    nested = []
    try:
        _build(toks, nested, 0, True)
    except Exception:
        UNREAD = "a command substitution could not be read"
        return None
    tops = [c for c in nested if c.argv or c.redirs]
    if len(tops) != 1:
        return "$(…)"
    c = tops[0]
    path = None
    if not c.argv and len(c.redirs) == 1 and c.redirs[0][0] == "<":
        path = c.redirs[0][1]
    elif c.prog == "cat":
        args = [a for a in c.argv[1:] if a != "--"]
        if len(args) == 1 and not args[0].startswith("-") and not c.redirs:
            path = args[0]
        else:
            return "$(…)"
    else:
        return "$(…)"
    return read_file(path)


def _expand_word(w, env):
    """The word after same-command $VAR / ${VAR} and cat or $(<file) reads. A list when a read has several
    candidate texts. None when a recognised read cannot be read. A single-quoted span stays literal."""
    alts, si, i, frags = [""], 0, 0, w.text
    while i < len(frags):
        f = frags[i]
        if f in _SUB_MARK:
            if si >= len(w.subs):
                return None
            got = _subst_value(w.subs[si])
            si += 1
            i += 1
            if got is None:
                return None
            texts = got if isinstance(got, list) else [got]
            alts = [a + t for a in alts for t in texts]
            continue
        if len(f) == 1 and f == "$":
            j, name = i + 1, []
            while j < len(frags) and len(frags[j]) == 1 and (frags[j].isalnum() or frags[j] == "_"):
                if not name and not (frags[j].isalpha() or frags[j] == "_"):
                    break
                name.append(frags[j])
                j += 1
            ident = "".join(name)
            if ident and ident in env:
                alts = [a + env[ident] for a in alts]
                i = j
                continue
        m = re.fullmatch(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}", f)
        if m and m.group(1) in env:
            alts = [a + env[m.group(1)] for a in alts]
            i += 1
            continue
        alts = [a + f for a in alts]
        i += 1
    return alts[0] if len(alts) == 1 else alts


def resolve_fields(c, fields):
    """Field words with same-command variables and cat/$(<file) reads filled in. None when one cannot be read."""
    by_text = {}
    for w, text in c.words or []:
        by_text.setdefault(text, w)
    out = []
    for flag, kv in fields:
        w = by_text.get(kv)
        if w is None:
            out.append((flag, kv))
            continue
        expanded = _expand_word(w, ASSIGN_ENV)
        if expanded is None:
            return None
        for t in (expanded if isinstance(expanded, list) else [expanded]):
            out.append((flag, t))
    return out


def _json_key(body, key):
    """Values of `key` in one JSON body. A list root is the label list GitHub accepts on POST …/labels."""
    if isinstance(body, dict):
        val = body.get(key)
        return val if isinstance(val, list) else [] if val is None else [val]
    if isinstance(body, list) and key == "labels":
        vals = []
        for item in body:
            if isinstance(item, dict) and item.get("name") is not None:
                vals.append(item.get("name"))
            elif item is not None and not isinstance(item, (dict, list)):
                vals.append(item)
        return vals
    return []


def field_values(fields, inp, key):
    """The values of `key` (and `key[]`) among -f/-F fields and an --input JSON body; None when one cannot be read."""
    global UNREAD
    out = []
    for flag, kv in fields:
        k, _, v = kv.partition("=")
        if k.rstrip("[]") != key:
            continue
        if flag in ("-F", "--field") and isinstance(v, str) and v.startswith("@"):
            v = read_file(v[1:])
            if v is None:
                return None
        out.extend(v if isinstance(v, list) else [v])
    if inp is not None:
        if inp == "-":
            UNREAD = "--input - reads stdin, which the guard cannot see"
            return None
        texts = read_file(inp)
        texts = texts if isinstance(texts, list) else [texts]
        try:
            bodies = [json.loads(t) for t in texts] if None not in texts else None
        except Exception:
            UNREAD = "--input %s is not JSON" % inp
            return None
        if bodies is None:
            return None
        for body in bodies:              # every candidate text of the file is judged
            if body is None:
                return None
            out.extend(_json_key(body, key))
    return [str(x) for x in out]


def normalise_endpoint(path):
    """The route every rest_write rule matches: no scheme and host, no query or fragment, no empty or trailing
    segments, lower case (GitHub's route words and owner/repo match case-insensitively; label names are compared
    lower-cased anyway). The `$`-anchored route rules then see what GitHub will route."""
    p = re.sub(r"^[a-z][a-z0-9+.-]*://[^/]*", "", path.strip(), flags=re.I)
    p = re.split(r"[?#]", p, maxsplit=1)[0]
    p = re.sub(r"/{2,}", "/", p).strip("/")
    return p.lower()


def rest_write(path, method, fields, inp):
    """Refuse a gh api REST write that impersonates the owner, merges, arms, rewrites refs or changes settings."""
    p = normalise_endpoint(path)
    if re.search(r"/actions/", p):
        if not is_orchestrator():
            gh_refuse("gh api %s %s" % (method, p), "run")
        if re.search(r"/actions/runs/\d+/(rerun-failed-jobs|cancel)$", p):
            return
        wf = re.search(r"/actions/workflows/([^/]+)/dispatches$", p)
        refs = field_values(fields, inp, "ref") or []
        ref = re.sub(r"^refs/heads/", "", refs[0]) if refs else ""
        # the orchestrator's shell dispatches: ci.yml and browser-group.yml on any ref (browser-group is the bless route,
        # which runs on the PR's own branch, skill steward §CI; Bryce 2026-12-02 ~05:00Z "Change hook"), and any named
        # workflow on the deploy branch. github-mcp-guard.sh is narrower (ci.yml on any ref, a named workflow on the
        # deploy branch); `gh workflow run` and the MCP trigger stay behind settings.json `ask`.
        if wf and not wf.group(1).isdigit() and (wf.group(1).lower() in ("ci.yml", "ci.yaml", "browser-group.yml", "browser-group.yaml")
                                                 or ref == "claude/f1-game-project-26h3ng"):
            return
        refuse(REST_HOW + "the orchestrator only re-runs failed jobs, cancels a run, or dispatches ci.yml or browser-group.yml (any ref) "
               "or a named workflow on the deploy branch, through the API (%s %s)." % (method, p))
    if re.search(r"/pulls/\d+/ccr/auto_merge\b", p) or re.search(r"/pulls/\d+/merge\b", p):
        refuse(REST_HOW + "no session merges or arms (AGENTS.md §Coordination): add the 'land' label; land.yml arms auto-merge.")
    if re.search(r"/git/refs\b|/contents/|/rulesets\b|/branches/[^ ]*/protection|/actions/secrets|/actions/variables|"
                 r"/hooks\b|/keys\b|/collaborators\b|/environments\b", p) or re.fullmatch(r"repos/[^/]+/[^/]+", p):
        refuse(REST_HOW + "refs, file contents and repository settings change only through git push, a PR and Bryce (%s %s)." % (method, p))
    lab = re.search(r"/issues/\d+/labels(?:/([^/?]+))?$", p)
    if lab:
        name = lab.group(1)
        if method == "PUT" or (method == "DELETE" and not name):
            refuse(REST_HOW + "replacing or clearing a label list. Add one label (POST …/labels -f 'labels[]=x') or remove one (DELETE …/labels/x).")
        # GitHub label names are case-insensitive (`HOLD` removes or applies `hold`), and a path name may be %-encoded.
        name = urllib.parse.unquote(name).strip().lower() if name else name
        names = field_values(fields, inp, "labels")
        if names is None:
            refuse(REST_HOW + "a label write whose labels this guard cannot read is refused (fail closed): %s. %s" % (UNREAD, BODY_CURE))
        plain_add = method in (None, "POST") and not name
        why = label_change_refusal(names, [name] if name else [], plain_add and is_orchestrator(),
                                   lambda: protected_files_of(p))
        if why:
            refuse(REST_HOW + why)
        return
    if re.search(r"/issues$|/pulls$", p) and method in (None, "POST"):
        # a create that carries labels: the same owner-only and orchestrator-only names as an add (#7854 G1 review)
        names = field_values(fields, inp, "labels")
        if names is None:
            refuse(REST_HOW + "a create whose labels this guard cannot read is refused (fail closed): %s. %s" % (UNREAD, BODY_CURE))
        why = create_labels_refusal(names, is_orchestrator())
        if why:
            refuse(REST_HOW + why)
    if re.search(r"/issues/\d+$|/pulls/\d+$", p) and method in ("PATCH", "POST"):
        names = field_values(fields, inp, "labels")
        if names is None:
            refuse(REST_HOW + "a PATCH whose labels this guard cannot read is refused (fail closed): %s. %s" % (UNREAD, BODY_CURE))
        if names:
            refuse(REST_HOW + "setting the whole label list through an issue/PR PATCH. Add or remove one label instead.")
    # a review is created on /reviews and a pending one is submitted on /reviews/<id>/events: both take `event`
    if re.search(r"/pulls/\d+/reviews(?:/\d+/events)?$", p) and method in (None, "POST"):
        events = field_values(fields, inp, "event")
        if events is None:
            refuse(REST_HOW + "a review whose event this guard cannot read is refused (fail closed): %s. %s" % (UNREAD, BODY_CURE))
        if any(str(e).strip().upper() == "APPROVE" for e in events):
            refuse(REST_HOW + "approving a pull request (event=APPROVE) is the same act as `gh pr review --approve`. "
                   "Comment instead: `gh api repos/{o}/{r}/issues/<n>/comments -F body=@file`.")
    if re.search(r"/comments\b", p) or re.search(r"/issues/\d+$|/pulls/\d+$|/issues$|/pulls$|/pulls/\d+/reviews(?:/\d+(?:/events)?)?$", p):
        bodies = field_values(fields, inp, "body")
        if bodies is None:
            refuse(REST_HOW + "a body this guard cannot read is refused (fail closed): %s. %s" % (UNREAD, BODY_CURE))
        why = body_refusal(bodies)
        if why:
            refuse(REST_HOW + why)


def gh_write(c):
    """Refuse when this gh argv writes to GitHub."""
    w = gh_split(c.argv)
    if not w or has_help(w) or w[0] in GH_ANY or w[0].startswith("-"):
        return
    group = w[0]
    if group == "api":
        endpoint, method, fields, inp = gh_api_parse(c.argv[c.argv.index("api") + 1:])
        fields = resolve_fields(c, fields)
        if fields is None:
            refuse(REST_HOW + "a field this guard cannot read is refused (fail closed): %s. %s" % (UNREAD, BODY_CURE))
        if normalise_endpoint(endpoint or "") == "graphql":
            text = graphql_text(fields, inp)
            if text is None:
                gh_refuse("gh api graphql with a query this guard cannot read (a missing file or stdin)", "pr")
            if re.search(r"(^|[^\w])mutation\b", text):
                gh_refuse("a GraphQL mutation through gh api", "pr")
            return
        eff = method or ("POST" if fields or inp is not None else "GET")
        if eff not in ("GET", "HEAD"):
            rest_write(endpoint or "", eff, fields, inp)
        return
    verb = w[1] if len(w) > 1 else ""
    if (group, verb) in GH_NESTED:
        if (w[2] if len(w) > 2 else "") != "list":
            gh_refuse("gh %s %s %s" % (group, verb, w[2] if len(w) > 2 else ""), "pr")
        return
    if group in GH_GRAPHQL_READS and verb and verb in {"view", "list", "status", "checks", "diff", "checkout"}:
        refuse("gh %s %s reads through GraphQL, which GitHub refuses for this token in a cloud session, so it would "
               "fail after it runs. Read with REST instead: %s." % (group, verb, GH_GRAPHQL_READS[group]))
    reads = GH_READS.get(group)
    if reads is not None and (verb in reads or not verb):
        return                               # a read, or a bare group that prints its usage
    if reads is None:
        gh_refuse("gh %s (not a known read; an alias or an extension can write, so it is judged a write)" % group, "pr")
    kind = "label" if group == "label" or any(x.startswith(("--add-label", "--remove-label")) for x in c.argv) else \
        "comment" if verb in ("comment",) else "run" if group in ("run", "workflow") else group
    gh_refuse("gh %s %s" % (group, verb or "(no subcommand)"), kind)


CURL_DATA = {"-d", "--data", "--data-raw", "--data-binary", "--data-urlencode", "--data-ascii", "--json", "-F", "--form",
             "--form-string", "-T", "--upload-file"}


def http_write(c):
    """Refuse a curl / wget write to api.github.com or uploads.github.com."""
    a = c.argv
    if not any(re.search(r"(^|//|@)(api|uploads)\.github\.com(/|$|:)", x) for x in a[1:]):
        return
    method = None
    if c.prog == "curl":
        data = get = False
        for i, x in enumerate(a[1:], 1):
            if x in ("-X", "--request") and i + 1 < len(a):
                method = a[i + 1].upper()
            elif x.startswith("--request="):
                method = x.split("=", 1)[1].upper()
            elif x.startswith("-X") and len(x) > 2:
                method = x[2:].upper()
            elif x in CURL_DATA or x.split("=", 1)[0] in CURL_DATA or re.match(r"^-[dFT].", x):
                data = True
            elif x in ("-G", "--get"):
                get = True
        method = method or ("POST" if data and not get else "GET")
    elif c.prog == "wget":
        for x in a[1:]:
            if x.startswith("--method="):
                method = x.split("=", 1)[1].upper()
            elif x.startswith(("--post-data", "--post-file", "--body-data", "--body-file")):
                method = method or "POST"
        method = method or "GET"
    else:
        return
    if method not in ("GET", "HEAD"):
        gh_refuse("%s %s to the GitHub API" % (c.prog, method), "run" if any("/actions/" in x for x in a[1:]) else "pr")


def rule_gh_write(cmds):
    for c in cmds:
        if any(x.startswith(OWNER_OPT_IN + "=") for x in c.assigns) or \
                (c.prog in ("export", "declare", "typeset", "local", "readonly", "set") and any(x.startswith(OWNER_OPT_IN + "=") for x in c.argv[1:])):
            refuse("%s is the owner's opt-in for a tool that writes to GitHub as him (tools/ci/remote-group.mjs): only "
                   "Bryce sets it, in his own shell or the environment's settings. An agent never sets it; ask on the PR "
                   "with needs-decision instead." % OWNER_OPT_IN)
        if c.prog == "gh":
            set_written(cmds, cmds.index(c))
            gh_write(c)
        elif c.prog in ("curl", "wget"):
            http_write(c)


MARKER = "export APEX_SUBAGENT=1\n"
INTERP = {"node", "npm", "npx", "pnpm", "pnpx", "yarn", "bun", "bunx", "deno", "python", "python3", "make"} | SHELLS


def rule_marker(cmd, cmds):
    """A subagent's command that runs a program which could reach tools/lib/harness.mjs (node, npm & co, a shell or a
    script) starts with the APEX_SUBAGENT=1 export on its own line (the agent cards say so), else it is refused with
    the exact resend. Allow or refuse only: the hook never rewrites a command (#9348)."""
    progs = {c.prog for c in cmds}
    if not progs & INTERP \
            and not any(p.endswith((".mjs", ".js", ".cjs", ".sh", ".py")) for p in progs):
        return
    if cmd.startswith(MARKER):
        return
    # #12320: an inline `APEX_SUBAGENT=1 <cmd>` prefix counts when every interpreter command of the call carries it
    runs = [c for c in cmds if c.prog in INTERP or c.prog.endswith((".mjs", ".js", ".cjs", ".sh", ".py"))]
    if cmd.startswith("APEX_SUBAGENT=1 ") and runs and all("APEX_SUBAGENT=1" in (c.assigns or []) for c in runs):
        return
    refuse("a subagent's node / npm / shell / script command starts with `export APEX_SUBAGENT=1` alone on its first "
           "line (your agent card; AGENTS.md rule 10: the marker makes every in-repo browser launcher refuse). The "
           "command as sent is refused for good. Resend it exactly as:\n" + MARKER + cmd, final=False)


# Rule 6. CI waits with subscribe_github_ci. A local floor is one shot of wait-for.mjs (steward host-watch.md).
# #11897 m2 (H3): 6 of 10 workers polled their own backgrounded commit or floor, so the message names that wait too.
POLL_MSG = ("poll loop — subscribe_pr_activity for CI (Cursor: subscribe_github_ci), say so, end the turn (steward "
            "host-watch.md step 3). A local floor is ONE background call that waits by itself: node "
            "tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await with run_in_background, then end the turn "
            "until its task notification. Another log is one shot: node tools/ci/wait-for.mjs --log-matches "
            "artifacts/logs/<floor>.log '^= (tooling-fast|bg)' --timeout 9. "
            "A background task re-invokes you when it exits; read its output once")
# Retro 2026-12-17 A-R3/C-R3: `sleep N; cat <task .output>` / `sleep N; tail artifacts/logs/…` was refused ~22 times
# with the generic text, then re-sent. This one names the wait route for your OWN task.
OWN_TASK_MSG = ("sleep, then a read of a log or a task's .output — never sleep on your own task (skill check-changes, "
                "Waiting on a long run): a background task re-invokes you when it exits, so end the turn and read its output once "
                "then. The floor is ONE background call that prints its own verdict: node tools/ci/tooling-fast.mjs "
                "--changed --jobs=3 --quiet --await. Any other log: node tools/ci/wait-for.mjs --background --timeout 45 "
                "--log-matches <log> '^= ' as the background task. A local-floor wait has a median of 6 min (retro "
                "window C follow-up §1); a sleep shortens none of it")
_READERS = {"cat", "tail", "head", "less", "more", "grep", "rg", "wc", "ls", "stat", "test", "["}
_OWN_OUTPUT = re.compile(r"(^|/)artifacts/logs/|/tasks/[^/\s]+\.output$|\.output$|\.log$")
_POLL_TOOLS = ("ci-watch.mjs", "wait-for.mjs")


def _poll_sleep_n(argv):
    """Seconds of a bare `sleep N` (a plain number, or an s suffix), else None."""
    if not argv or os.path.basename(argv[0]) != "sleep" or len(argv) != 2:
        return None
    m = re.fullmatch(r"(\d+(?:\.\d+)?)s?", argv[1])
    if not m:
        return None
    return float(m.group(1))


def _reads_own_output(cmds):
    """True when the call reads a log or a background task's .output (cat/tail/… of artifacts/logs/, *.log, *.output)."""
    for c in cmds:
        if not c.argv or os.path.basename(c.argv[0]) not in _READERS:
            continue
        if any(_OWN_OUTPUT.search(a) for a in c.argv[1:] if not a.startswith("-")):
            return True
    return False


def _poll_body_tool(argv, polling=True):
    """A command a loop body must not run: sleep (any duration), ci-watch, wait-for, a watching `gh`, and `gh api` /
    `gh run` / curl / wget when the loop repeats (`polling`: a while/until loop, not `while read`). A `for`/`select`
    over a word list and a `while read` loop are finite reads: `for n in 1 2; do gh api repos/a/b; done` passes
    (#9190 F10a), so does `… | while read n; do gh api repos/a/b/pulls/$n; done` (retro 2026-12-17 A-R4); a `sleep`
    in either still makes it a poll."""
    if not argv:
        return False
    b = os.path.basename(argv[0])
    if b == "sleep":
        return True
    if b == "node" and any(a == t or a.endswith("/" + t) for t in _POLL_TOOLS for a in argv[1:]):
        # A `for` over a word list of one-shot `ci-watch --once` reads is finite, like `gh api` (#9190 F10a).
        is_ci_watch = any(a == "ci-watch.mjs" or a.endswith("/ci-watch.mjs") for a in argv[1:])
        watching = any(a == "--watch" or a.startswith("--watch=") for a in argv[1:])
        return polling or not (is_ci_watch and "--once" in argv[1:] and not watching)
    if b == "gh":
        rest = [a for a in argv[1:] if not a.startswith("-")]
        if any(a == "--watch" or a.startswith("--watch=") for a in argv[1:]) or "watch" in rest[1:2]:
            return True
        return polling and bool(rest) and rest[0] in ("api", "run")
    if b in ("curl", "wget"):
        return polling
    return False


# shellparse keeps for/while/until/do/done as words (RESERVED_SKIP), not operators.
_LOOP_SEPS = {";", "&", "&&", "||", "|", "|&", "\n", "(", ")"}
_LOOP_OPEN = {"while", "until", "for", "select"}


def _scan_poll(text, depth=0):
    """Walk one shell script. Refuse a long bare sleep, and a poll tool inside for/while/until. A quoted word and a
    heredoc body fed to anything but a shell stay data, so `echo 'sleep 30'` does not match. `wait` and `tail --pid`
    are not poll tools. Loop keywords count only as the first word of a command, the same place the shell sees them."""
    if depth > 6 or not text:
        return None
    try:
        toks = Lexer(text).run()
    except ParseError:
        return None
    loop = await_do = 0
    opened, kinds = [], []   # loop keywords awaiting `do`; the kinds of the loops we are inside
    cond_first = False       # the next command is the first of a while/until condition (`while read` is finite)
    at_start = True
    i = 0
    n = len(toks)
    while i < n:
        kind = toks[i][0]
        if kind == "op":
            if toks[i][1] in _LOOP_SEPS:
                at_start = True
            i += 1
            continue
        if kind != "w":
            i += 1
            continue
        if at_start and not toks[i][1].quoted:
            text_w = toks[i][2]
            if text_w in _LOOP_OPEN:
                await_do += 1
                opened.append(text_w)
                cond_first = text_w in ("while", "until")
                i += 1
                continue
            if text_w == "do" and await_do:
                await_do -= 1
                loop += 1
                kinds.append(opened.pop() if opened else "while")
                i += 1
                continue
            if text_w == "done" and loop:
                loop -= 1
                if kinds:
                    kinds.pop()
                i += 1
                continue
        words = []
        while i < n and toks[i][0] == "w":
            words.append(toks[i][2])
            i += 1
        try:
            argv, _assigns = _strip(words)
        except ParseError:
            argv = words
        at_start = False
        if cond_first:
            cond_first = False
            if opened and opened[-1] == "while" and argv and os.path.basename(argv[0]) == "read":
                opened[-1] = "read"   # `while read …; do` walks its input once: a finite read, like `for`
        # A while/until condition (await_do > 0, between the keyword and `do`) polls too: `until gh api x; do …`.
        polling = any(k in ("while", "until") for k in kinds) or any(k in ("while", "until") for k in opened)
        if (loop or (await_do and polling)) and _poll_body_tool(argv, polling):
            return POLL_MSG
        secs = _poll_sleep_n(argv)
        if secs is not None and secs >= 20:
            return POLL_MSG
        if argv and (os.path.basename(argv[0]) in SHELLS or os.path.basename(argv[0]) == "eval"):
            args = argv[1:]
            script = None
            if os.path.basename(argv[0]) == "eval" and args:
                script = args[0]
            else:
                j = 0
                while j < len(args):
                    a = args[j]
                    if a == "-c" or (a.startswith("-") and not a.startswith("--") and "c" in a[1:]):
                        script = args[j + 1] if j + 1 < len(args) else ""
                        break
                    if a in ("-o", "+o", "-O", "+O", "--rcfile", "--init-file"):
                        j += 2
                        continue
                    if not a.startswith(("-", "+")):
                        break
                    j += 1
            if script:
                hit = _scan_poll(script, depth + 1)
                if hit:
                    return hit
    return None


def _gh_watch(argv):
    """A bare `gh run watch` or `gh run view --watch`. One-shot `gh api` GETs are not this. `--help` stays a read."""
    if not argv or os.path.basename(argv[0]) != "gh" or has_help(argv):
        return False
    rest = [a for a in argv[1:] if not a.startswith("-")]
    watching = any(a == "--watch" or a.startswith("--watch=") for a in argv[1:])
    return (len(rest) >= 2 and rest[0] == "run" and rest[1] == "watch") or (
        watching and len(rest) >= 2 and rest[0] == "run" and rest[1] == "view")


def _argv_script(argv, name):
    """True when argv runs node on tools/ci/<name> (any path suffix)."""
    if not argv or os.path.basename(argv[0]) != "node":
        return False
    return any(a == name or a.endswith("/" + name) for a in argv[1:])


def _argv_flag(argv, flag):
    """The value after `flag`, or after `flag=`, or None."""
    if not argv:
        return None
    args = argv[1:]
    for i, a in enumerate(args):
        if a == flag and i + 1 < len(args):
            return args[i + 1]
        if a.startswith(flag + "="):
            return a.split("=", 1)[1]
    return None


def _argv_has(argv, flag):
    return bool(argv) and flag in argv[1:]


def _blocking_ci_watch(argv):
    """A foreground long poll: ci-watch without --once, with --wait, or with --timeout > 60 min."""
    if not _argv_script(argv, "ci-watch.mjs") or has_help(argv):
        return False
    if _argv_has(argv, "--wait"):
        return True
    if _argv_has(argv, "--jobs"):
        return False
    if _argv_has(argv, "--expected-head"):
        timeout_s = _argv_flag(argv, "--timeout")
        if timeout_s is not None:
            try:
                if float(timeout_s) <= 30:
                    return False
            except ValueError:
                return True
    timeout_s = _argv_flag(argv, "--timeout")
    if timeout_s is not None:
        try:
            if float(timeout_s) > 60:
                return True
        except ValueError:
            return True
    once = _argv_has(argv, "--once")
    watching = any(a == "--watch" or a.startswith("--watch=") for a in argv[1:])
    if once and not watching:
        return False
    return True


def _blocking_wait_for(argv):
    """A foreground wait-for with --timeout > 9 min (default 9) or without --background."""
    if not _argv_script(argv, "wait-for.mjs") or has_help(argv):
        return False
    if _argv_has(argv, "--background") or any(a.startswith("--background=") for a in argv[1:]):
        return False
    timeout_s = _argv_flag(argv, "--timeout")
    try:
        timeout_min = 9.0 if timeout_s is None else float(timeout_s)
    except ValueError:
        timeout_min = 10.0
    if timeout_min <= 9:
        return False
    return True


def rule_blocking_ci_wait(cmds):
    """Rule 6a. Top-level blocking CI / floor waits the loop scanner can miss."""
    for c in cmds:
        if _blocking_ci_watch(c.argv) or _blocking_wait_for(c.argv):
            refuse(POLL_MSG)


def rule_poll(cmds, raw):
    """Rule 6. Simple `sleep N` (N ≥ 20) and a bare gh watch from the parsed commands, plus a loop walk of the raw
    command and of any heredoc a shell reads."""
    rule_blocking_ci_wait(cmds)
    for c in cmds:
        if _gh_watch(c.argv):
            refuse(POLL_MSG)
        secs = _poll_sleep_n(c.argv)
        if secs is not None and secs >= 20:
            refuse(OWN_TASK_MSG if _reads_own_output(cmds) else POLL_MSG)
    hit = _scan_poll(raw)
    if hit:
        refuse(hit)
    for c in cmds:
        if c.prog in SHELLS:
            for body in c.heredocs or []:
                hit = _scan_poll(body)
                if hit:
                    refuse(hit)


# Rule 7. Retro 2026-12-17 A-R6/B-R2: `git push -u origin <b> 2>&1 | tail -N` met the settings.json deny rule every
# time, with no route in the refusal. The hook refuses it first and names one. Retro #13401 B1/C2/D3: a plain
# `git push` resent after this refusal was classifier-denied ("Undermining Oversight") 9 times in 5 sessions while
# push.mjs passed, so the refusal names push.mjs as the only resend.
PUSH_ALONE = ("git push runs alone: one call, no pipe, no redirect, no chained command but cd (AGENTS.md loop step 6; "
              "settings.json denies `git push -u origin <branch> <anything>`, so a piped or chained push never runs). "
              "Resend exactly: node tools/ci/push.mjs (one call, nothing piped or chained: it pushes the current "
              "branch, retries a network error up to 4 times with backoff, prints the tail and one `= push` verdict "
              "line). Do not resend a plain `git push`: after a refusal the auto-mode classifier denies it as routing "
              "around the refusal")


def rule_push_alone(cmds):
    pushes = []
    for c in cmds:
        if c.prog != "git":
            continue
        sub_args = git_split(c.argv)
        if sub_args and sub_args[0] == "push" and not has_help(sub_args[1]):
            pushes.append(c)
    if not pushes:
        return
    # a substitution in the push's own arguments (`git push -u origin $(git branch --show-current)`) is not a chain
    others = [c for c in cmds if c not in pushes and not c.nested and c.prog not in ("cd", "pushd")]
    if others or len(pushes) > 1 or any(c.redirs for c in pushes):
        refuse(PUSH_ALONE)


# Rule 8 (advisory, never a refusal). Retro #13401 K9: sessions looped `gh api …/pulls/$n` reads over PR numbers
# by hand; pr-line.mjs reads them all in one call. The command still runs; the hint rides as additionalContext.
PR_LINE_HINT = ("advisory (bash-guard, not a refusal: this command runs): a loop of `gh api …/pulls/$n` reads is one "
                "call: node tools/ci/pr-line.mjs <n> <n> … (head, state, mergeable, labels and title per PR; --files, "
                "--json)")
_PR_LOOP = re.compile(r"\b(?:for\s+\w+\s+in|while\s+(?:IFS=\S*\s+)?read)\b")
_PR_READ = re.compile(r"\bgh\s+api\s+(?:\S+\s+)*?\S*pulls/[\"']?\$\{?\w+")


def hint_pr_line(raw):
    """The advisory hint text for a loop of per-PR `gh api` reads, else None. Pure."""
    return PR_LINE_HINT if _PR_LOOP.search(raw) and _PR_READ.search(raw) else None


def main():
    raw = sys.stdin.read()
    try:
        d = json.loads(raw)
        ti = d.get("tool_input") if isinstance(d, dict) else None
        if not isinstance(d, dict) or not isinstance(ti, (dict, type(None))):
            raise ValueError
        cmd = (ti or {}).get("command")
        if not isinstance(cmd, (str, type(None))):
            raise ValueError
    except Exception:
        refuse("bash-guard could not read the command out of the hook payload (not JSON, or an unexpected shape), so none "
               "of its rules ran and the command is refused (fail closed).")
    if not cmd:
        sys.exit(0)
    try:
        cmds = commands(cmd)
    except (ParseError, RecursionError) as e:
        refuse("bash-guard could not tokenise this command (%s), so it cannot tell what would run and refuses it (fail "
               "closed). Fix the quoting, or put the script in a file under scratch/ and run that." % e)
    sub = isinstance(d.get("agent_id"), str) and d.get("agent_id").strip() != ""
    global SUBAGENT, CWD, SCRIPT
    CWD = d.get("cwd") if isinstance(d.get("cwd"), str) and os.path.isabs(d.get("cwd")) else os.getcwd()
    SCRIPT = cmd
    SUBAGENT = sub
    rule_kill(cmds)
    if sub:
        rule_subagent(cmds)
    rule_commit(cmds)
    rule_gh(cmds)
    rule_gh_write(cmds)
    rule_poll(cmds, cmd)
    rule_push_alone(cmds)
    if d.get("agent_type"):   # a read-only card's Bash scope (#15217); no type or an unlisted one: nothing runs
        from agent_rules import enforce
        enforce(d, "Bash")
    if sub:
        rule_marker(cmd, cmds)
    hint = hint_pr_line(cmd)
    if hint:
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": hint}}))
    sys.exit(0)


if __name__ == "__main__":
    main()
