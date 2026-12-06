"""mcp_browser_rules.py — which MCP calls open or drive a browser (mcp-browser-guard.sh; bash-guard.py for an
apex-tools CLI `call`). Judged on the tool name AND its tool_input, so a tree-mode call of a mixed tool passes:

  * playwright-official, chrome-devtools, browser-use, a browserstack live/automate/screenshot/scan session: browser;
  * js-debugger: browser, except the node-only and read-back tools (debugger_node_test, output_read,
    debugger_logpoint_read, debugger_exception_log, debugger_instances, debugger_state, debugger_wait);
  * apex-tools: apex_eval {vm:true} and apex_agent {vm:true} are the Node VM; apex_debug_chrome status/stop/list/help
    reads; apex_job_start of a kind listed in TREE_JOB_KINDS (tools/mcp/apex-extras.mjs) is a tree job; output_read
    reads. The other browser wraps (shot, shot_survey, live capture_set, agent without vm, garage, hud_*, track,
    ui_fit/ui_shot/ui_inspect, profile) are browser. A job kind the hook cannot place is browser (fail closed).
"""
import os
import re
import subprocess

BROWSER_SERVERS = re.compile(r"^mcp__(playwright-official__|chrome-devtools__|plugin_browser-use)")
BROWSERSTACK = re.compile(r"^mcp__browserstack__(run\w*Session|run\w*Tests\w*|take\w*Screenshot|startAccessibilityScan|runPercyScan)$")
JS_DEBUGGER_TREE = {"debugger_node_test", "output_read", "debugger_logpoint_read", "debugger_exception_log",
                    "debugger_instances", "debugger_state", "debugger_wait"}
APEX_BROWSER = {"apex_eval", "apex_shot", "apex_shot_survey", "apex_agent", "apex_garage", "apex_hud_shot", "apex_hud_survey",
                "apex_hud_mock", "apex_track", "apex_ui_fit", "apex_ui_shot", "apex_ui_inspect", "apex_profile",
                "apex_debug_chrome", "apex_job_start", "apex_capture_set"}


_TREE_JOB_KINDS = re.compile(r"^export const TREE_JOB_KINDS = \[([^\]]*)\]", re.M)
_QUOTED_KIND = re.compile(r'"(\w+)"')
_SHELLS = {"bash", "sh", "dash", "zsh"}
_PW_BINS = {"playwright", "playwright.js", "cli.js"}


def tree_job_kinds(root):
    """Job kinds in apex-extras.mjs `TREE_JOB_KINDS` (empty when the export cannot be read: fail closed)."""
    try:
        src = open(os.path.join(root, "tools/mcp/apex-extras.mjs"), encoding="utf8").read()
    except OSError:
        return set()
    m = _TREE_JOB_KINDS.search(src)
    return set(_QUOTED_KIND.findall(m.group(1))) if m else set()


def git_toplevel(cwd):
    """Realpath of cwd's git toplevel, or "" when cwd is not a work tree."""
    env = os.environ.copy()
    env.pop("GIT_DIR", None)
    env.pop("GIT_WORK_TREE", None)
    try:
        r = subprocess.run(["git", "-C", cwd, "rev-parse", "--show-toplevel"],
                           capture_output=True, text=True, timeout=5, check=False, env=env)
    except (OSError, subprocess.SubprocessError):
        return ""
    top = r.stdout.strip() if r.returncode == 0 else ""
    return os.path.realpath(top) if top else ""


def _playwright_argv(argv):
    """True when argv is a Playwright run, not a shell that merely mentions one and not `--list`."""
    if not argv or os.path.basename(argv[0]) in _SHELLS:
        return False
    names = [os.path.basename(a) for a in argv]
    live = "run-playwright.mjs" in names or any(
        b in _PW_BINS and "test" in argv[i + 1:i + 3] for i, b in enumerate(names))
    return live and "--list" not in argv


def live_playwright_pid(root, proc_root="/proc"):
    """Pid (string) of a Playwright run whose cwd's git toplevel is `root`, else None.

    A nested worktree under root has its own toplevel, so it is not this checkout.
    """
    root = os.path.realpath(root)
    # A missing proc directory is an error (the shell fails closed). A vanished pid is skipped.
    pids = [p for p in os.listdir(proc_root) if p.isdigit()]
    for pid in pids:
        try:
            with open(os.path.join(proc_root, pid, "cmdline"), "rb") as fh:
                raw = fh.read()
            argv = [a.decode("utf8", "replace") for a in raw.split(b"\0") if a]
            if not _playwright_argv(argv):
                continue
            cwd = os.path.realpath(os.readlink(os.path.join(proc_root, pid, "cwd")))
        except OSError:
            continue
        if git_toplevel(cwd) == root:
            return pid
    return None


def is_browser_call(name, ti, root):
    """True when the MCP call `name` with input `ti` (a dict, or None when unreadable) starts or drives a browser."""
    if BROWSER_SERVERS.match(name) or BROWSERSTACK.match(name):
        return True
    if name.startswith("mcp__js-debugger__"):
        return name.rsplit("__", 1)[-1] not in JS_DEBUGGER_TREE
    if not name.startswith("mcp__apex-tools__"):
        return False
    tool = name.rsplit("__", 1)[-1]
    if tool not in APEX_BROWSER:
        return False
    if not isinstance(ti, dict):
        return True
    if tool in ("apex_eval", "apex_agent"):
        return ti.get("vm") is not True
    if tool == "apex_capture_set":
        return ti.get("dryRun") is not True
    if tool == "apex_debug_chrome":
        return str(ti.get("action") or "start").strip().lower() not in ("status", "stop", "list", "help")
    if tool == "apex_job_start":
        return str(ti.get("kind") or "") not in tree_job_kinds(root)
    return True
