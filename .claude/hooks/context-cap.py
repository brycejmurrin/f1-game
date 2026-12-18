#!/usr/bin/env python3
"""Context-cap hook: name the session's live context against its size stop, and refuse spawns over the hard cap.

Fleet sessions overshoot their STOP AT (audit 2026-10-26 row 12: a worker at 288k against 150k soft / 200k hard)
because the cap is prose in the brief, `get_session used_tokens` updates only at turn end, and a short wake turn
never reaches a checkpoint. Hook input carries no context figure (https://code.claude.com/docs/en/hooks §Common
input fields), but it carries `transcript_path`, and every assistant entry there has the API `usage` block, so live
context = input + cache read + cache write of the newest main-thread entry (the method of
tools/ci/session-transcript.mjs --ctx and the audit's rows 1/2).

Caps: APEX_CTX_SOFT / APEX_CTX_HARD (k) win; else the brief's first `STOP AT: <N>k` (the launch line states it
first; a later quote of another session's cap is not this session's); hard = soft + HARD_DELTA_K.
`STOP AT: start+<N>k` is a budget above the session's start (orchestration review 2026-11-11, decision 4: a fresh
worker starts near 100k, so an absolute cap spends most of itself before the first edit): soft = the first
main-thread assistant entry's context + N; with no such entry yet, soft = N (the stricter reading).
`STOP AT: compaction <N>` (D-#13441, #13441: workers, sync, planner, groomer, retro) is no context cap: the session
compacts in place and compact-resume.mjs stops it at its Nth compaction, so this hook lets it through (no cap).
A session with no brief (one Bryce opened) has no cap and gets nothing; a worker brief states its own STOP AT
(.claude/agents/README.md §Parent and child).

  UserPromptSubmit, PostToolUse — advisory: one line, `context N k / cap C k`, once per level (soft, hard, then
                                   every +REPEAT_K past hard, #8021 m13a) per session (state in artifacts/ctx-cap/). Any error → no output. The first soft
                                   crossing also starts session-report.mjs --cap (a `CAP …` line on the PR).
  PreToolUse (Agent)             — over the HARD cap, deny a new spawn (permissionDecision "deny",
                                   https://code.claude.com/docs/en/hooks §PreToolUse decision control); the
                                   way out is to push and hand off (skill handoff). settings.json runs this mode as
                                   `context-cap.py --guard`, which FAILS CLOSED: an unreadable payload, an internal
                                   error, or a session WITH a cap and NO transcript is a deny; a transcript with no
                                   counted assistant entry yet (first turn, #6868) is allowed with an advisory.
                                   A session with no cap passes. Without --guard (the advisory events, where exit 2 would erase a
                                   user's prompt) any error → no output.
APEX_CTX_CAP=off silences every mode; so does the `.claude/allow-context-cap` hatch.
"""
import json
import os
import re
import sys

HARD_DELTA_K = 50
REPEAT_K = 50          # past the hard cap the advisory repeats every +50k (#8021 m13a, #8075 row 10: one line was ignored)
AUTOCOMPACT_FRAC = 224 / 300  # fallback: autocompact's low end on the 300k window (rotation.md §Threshold)
COMPACT_MARGIN_K = 20         # fallback: a start+<N>k cap fires at least this far below autocompact (#11897 m3)
FLEET_ROLES = os.path.join("tests", "data", "fleet-roles.json")  # `context` block: the numbers' one home (#13310)
TAIL = 4 << 20
SPAWNS = ("Agent",)


def _entries(lines):
    for line in lines:
        try:
            yield json.loads(line)
        except ValueError:
            continue


def context_tokens(path):
    """Live context of the newest main-thread assistant turn with a non-zero count, or None."""
    with open(path, "rb") as fh:
        fh.seek(0, os.SEEK_END)
        fh.seek(max(0, fh.tell() - TAIL))
        lines = fh.read().decode("utf-8", "replace").splitlines()
    for d in _entries(reversed(lines)):
        u = (d.get("message") or {}).get("usage") if d.get("type") == "assistant" and not d.get("isSidechain") else None
        if u:
            n = int(u.get("input_tokens") or 0) + int(u.get("cache_read_input_tokens") or 0) + int(u.get("cache_creation_input_tokens") or 0)
            if n > 0:
                return n
    return None


def start_tokens(path):
    """Context of the FIRST main-thread assistant entry with a non-zero count (the session's start), or None."""
    with open(path, encoding="utf-8", errors="replace") as fh:
        for i, line in enumerate(fh):
            if i > 400:
                return None
            for d in _entries([line]):
                u = (d.get("message") or {}).get("usage") if d.get("type") == "assistant" and not d.get("isSidechain") else None
                if u:
                    n = int(u.get("input_tokens") or 0) + int(u.get("cache_read_input_tokens") or 0) + int(u.get("cache_creation_input_tokens") or 0)
                    if n > 0:
                        return n
    return None


def brief_text(path):
    """Text of the first typed user entry: the launch prompt that names the role and STOP AT."""
    with open(path, encoding="utf-8", errors="replace") as fh:
        for i, line in enumerate(fh):
            if i > 200:
                return ""
            for d in _entries([line]):
                if d.get("type") != "user" or d.get("isMeta") or d.get("isSidechain"):
                    continue
                c = (d.get("message") or {}).get("content")
                if isinstance(c, list):
                    c = " ".join(b.get("text", "") for b in c if isinstance(b, dict) and b.get("type") == "text")
                if isinstance(c, str) and c.strip():
                    return c
    return ""


def compact_numbers(root):
    """(autocompact fraction of the window, margin k) from fleet-roles.json `context` (autocompactK / windowK, marginK;
    #13310), else the AUTOCOMPACT_FRAC / COMPACT_MARGIN_K fallback when the file or a field is missing or malformed."""
    try:
        with open(os.path.join(root, FLEET_ROLES), encoding="utf-8") as fh:
            c = json.load(fh)["context"]
        a, w, m = c["autocompactK"], c["windowK"], c["marginK"]
        if all(isinstance(x, int) and not isinstance(x, bool) for x in (a, w, m)) and 0 < a <= w and 0 <= m < a:
            return a / w, m
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return AUTOCOMPACT_FRAC, COMPACT_MARGIN_K


def compact_limit(env, root=None):
    """Highest start+<N>k soft cap (k) that still fires before autocompact, or None with no known window (#11897 m3, H4:
    start+150k sat near 255k, above autocompact near 224k, so the cap never fired). The window is
    CLAUDE_CODE_AUTO_COMPACT_WINDOW (.claude/settings.json); autocompact fires at its low end, the fraction
    autocompactK / windowK of it, and the cap sits marginK below that: both read from tests/data/fleet-roles.json
    `context` (compact_numbers), the one home brief.mjs render also fits caps from (#13310).
    APEX_CTX_COMPACT_K names the autocompact point directly (tests, another window)."""
    frac, margin = compact_numbers(root) if root else (AUTOCOMPACT_FRAC, COMPACT_MARGIN_K)
    if (env.get("APEX_CTX_COMPACT_K") or "").isdigit():
        return int(env["APEX_CTX_COMPACT_K"]) - margin
    w = env.get("CLAUDE_CODE_AUTO_COMPACT_WINDOW") or ""
    if not w.isdigit() or int(w) <= 0:
        return None
    return round(int(w) / 1000 * frac) - margin


def caps(root, brief, env, start=None):
    """(soft k, hard k, source) or None when the session has no cap. `start` (tokens) resolves a start+<N>k cap."""
    soft, src = None, None
    if (env.get("APEX_CTX_SOFT") or "").isdigit():
        soft, src = int(env["APEX_CTX_SOFT"]), "APEX_CTX_SOFT"
    if soft is None:
        first = re.search(r"STOP AT:?\s*(compaction\s+\d+|(?:start\s*\+\s*)?\d+\s*k)", brief, re.I)
        if first and first.group(1).lower().startswith("compaction"):
            return None  # D-#13441: compacts in place; compact-resume.mjs stops it at compaction N
        stops = re.findall(r"STOP AT:?\s*(start\s*\+\s*)?(\d+)\s*k", brief, re.I)
        if stops:
            rel, n = stops[0][0], int(stops[0][1])
            if not rel:
                soft, src = n, "brief STOP AT"
            elif start:
                soft, src = round(start / 1000) + n, "brief STOP AT start %dk+%dk" % (round(start / 1000), n)
            else:
                soft, src = n, "brief STOP AT start+%dk, start unknown" % n
            limit = compact_limit(env, root) if rel else None
            if limit is not None and soft > limit:
                soft, src = limit, src + ", clamped below autocompact"
    if soft is None:
        return None
    hard = int(env["APEX_CTX_HARD"]) if (env.get("APEX_CTX_HARD") or "").isdigit() else soft + HARD_DELTA_K
    return soft, hard, src


def once(root, session, level):
    """True the first time this session crosses `level`; records it under artifacts/ctx-cap/."""
    d = os.path.join(root, "artifacts", "ctx-cap")
    p = os.path.join(d, re.sub(r"[^\w.-]", "_", session or "unknown"))
    seen = open(p, encoding="utf-8").read().split() if os.path.exists(p) else []
    if level in seen:
        return False
    os.makedirs(d, exist_ok=True)
    with open(p, "a", encoding="utf-8") as fh:
        fh.write(level + "\n")
    return True


def report_cap(root, env, cause, transcript):
    """Start session-report.mjs --cap detached (the one-line `CAP <session> <pr> <head7> <cause>` report on the PR,
    #1780 c7405520684 rank 5); it does network reads, so this hook never waits on it. Any error is swallowed."""
    if env.get("APEX_SESSION_REPORT") == "off":
        return
    try:
        import subprocess
        here = os.path.dirname(os.path.abspath(__file__))
        args = ["node", os.path.join(here, "session-report.mjs"), "--cap", cause]
        if transcript:
            args += ["--transcript", transcript]
        subprocess.Popen(args, cwd=root, env=dict(env), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)
    except Exception:
        pass


def decide(data, root, env):
    """The hook's stdout for one event payload ('' for nothing)."""
    if env.get("APEX_CTX_CAP") == "off":
        return ""
    # Escape hatch for a session the user has told to continue past its cap (Bryce 2026-10-26,
    # "Any session and yourself can use any tokens" / "Fix hook or guard or perm"): the same
    # marker shape as protect-files' `.claude/allow-protected`. Untracked; delete it to re-arm.
    if os.path.isfile(os.path.join(root, ".claude", "allow-context-cap")):
        return ""
    event, path = data.get("hook_event_name"), data.get("transcript_path")
    guard = event == "PreToolUse"
    if guard and data.get("tool_name") not in SPAWNS:
        return ""
    have = bool(path) and os.path.isfile(path)
    # Cap first, transcript tail second: context_tokens parses up to 4 MB, so a session with no cap (most of them)
    # returns before it. An env soft cap makes the brief irrelevant.
    env_cap = (env.get("APEX_CTX_SOFT") or "").isdigit()
    brief = "" if env_cap or not have else brief_text(path)
    rel = re.search(r"STOP AT:?\s*start\s*\+", brief, re.I)
    cap = caps(root, brief, env, start_tokens(path) if rel else None)
    if not cap:
        return ""
    n = context_tokens(path) if have else None
    if n is None:
        if not guard:
            return ""
        if have and os.path.getsize(path) <= TAIL:
            # #6868: a transcript that exists but holds no counted assistant entry is a session on its first turn (the
            # entry is flushed after the turn), not an overshoot: advise, do not refuse. Only when the whole file was read (a
            # larger one with no count in its 4 MB tail is anomalous). A MISSING transcript fails closed below; a KNOWN count over
            # the hard cap is denied by the PreToolUse branch further down.
            return json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext":
                "context-cap: this session has a cap (%dk, %s) but no assistant entry with a token count is in the transcript "
                "yet (first turn), so the spawn is allowed. Keep to the cap; push and hand off (skill handoff) before it." % (cap[0], cap[2])}})
        return json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
            "permissionDecisionReason": ("context-cap: this session has a cap (%dk, %s) but its live context could not be "
                "read (no transcript), so a new spawn is refused (fail closed). Push and hand off, or `touch .claude/allow-context-cap` "
                "if the user told this session to continue past its cap." % (cap[0], cap[2]))}})
    soft, hard, src = cap
    k = round(n / 1000)
    line = "context %dk / cap %dk" % (k, soft)
    if event == "PreToolUse":
        if k < hard:
            return ""
        return json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
            "permissionDecisionReason": ("context-cap: %s, over the hard cap %dk (%s). No new spawns: push, then "
                "hand off (skill handoff; .claude/agents/README.md §Parent and child)." % (line, hard, src))}})
    if k < soft:
        return ""
    step = (k - hard) // REPEAT_K if k >= hard else -1
    level = "soft" if step < 0 else ("hard" if step == 0 else "hard+%dk" % (step * REPEAT_K))
    if not once(root, data.get("session_id"), level):
        return ""
    if level == "soft":
        report_cap(root, env, "soft %dk/%dk (%s)" % (k, soft, src), path)
    msg =("context-cap: %s (%s; hard %dk). %s (skill handoff)." % (line, src, hard,
           "Over the hard cap: push and hand off now; new Agent spawns are refused" if level != "soft"
           else "Over the soft cap: finish the current unit, push, hand off"))
    if event == "UserPromptSubmit":
        return msg
    return json.dumps({"hookSpecificOutput": {"hookEventName": event or "PostToolUse", "additionalContext": msg}})


def main():
    data = json.load(sys.stdin)
    if not isinstance(data, dict) or not isinstance(data.get("tool_input", {}), (dict, type(None))):
        raise ValueError("payload is not an object, or tool_input is malformed")
    root = os.environ.get("CLAUDE_PROJECT_DIR") or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    out = decide(data, root, os.environ)
    if out:
        print(out)


if __name__ == "__main__":
    guard = "--guard" in sys.argv[1:]
    try:
        main()
    except Exception as e:
        # Advisory modes print nothing. The spawn guard (--guard) refuses: a crash must not let a spawn past the cap.
        root = os.environ.get("CLAUDE_PROJECT_DIR") or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        hatch = os.path.isfile(os.path.join(root, ".claude", "allow-context-cap"))
        if guard and os.environ.get("APEX_CTX_CAP") != "off" and not hatch:
            sys.stderr.write("BLOCKED: context-cap could not judge this spawn (%s: %s), so it is refused (fail closed). "
                             "Report the hook error; a session the user told to continue past its cap can `touch "
                             ".claude/allow-context-cap` (or set APEX_CTX_CAP=off).\n" % (type(e).__name__, str(e)[:160]))
            sys.stderr.flush()
            os._exit(2)
    sys.exit(0)
