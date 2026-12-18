#!/usr/bin/env python3
# SubagentStop (and PreToolUse SubagentHandback) hook: checks a reporter subagent's (or a worker's) final
# report against the return contract its .claude/agents/<name>.md states, and
# sends a malformed report BACK to the subagent to fix instead of letting it
# reach the parent (2026-10-14). A run driven by a structured-output schema
# (the workflows pass FINDINGS_SCHEMA etc.) returns JSON: a message that parses
# as an object with a `findings` / `verdicts` / `known` array is let through unread.
#
# ADVISORY QUALITY CONTROL, NOT A SAFETY GUARD: it FAILS OPEN. Unknown agent
# types (general-purpose, Explore, Plan, ...), an empty final message, garbage
# stdin and any internal error all allow the stop (exit 0, no output). It
# never loops: when `stop_hook_active` is true it allows unconditionally.
#
# Fields used, as the hooks reference states them
# (https://code.claude.com/docs/en/hooks, §SubagentStop, read 2026-10-14):
#   "SubagentStop hooks receive `stop_hook_active`, `agent_id`, `agent_type`,
#    `agent_transcript_path`, and `last_assistant_message`. The `agent_type`
#    field is the value used for matcher filtering. [...] The
#    `last_assistant_message` field contains the text content of the
#    subagent's final response, so hooks can access it without parsing the
#    transcript file."
#   Stop: "The `stop_hook_active` field is `true` when Claude Code is already
#    continuing as a result of a stop hook."
#   Decision control: "Returning `decision: \"block\"` with a `reason` keeps
#    the subagent running and delivers `reason` to the subagent as its next
#    instruction."
# So a violation prints {"decision":"block","reason":...} on stdout, exit 0.
#
# The table below mirrors each agent's "Return format" section; change both
# together (tests/unit/subagent-contract-hook.test.mjs pins one good report per
# agent). Only lines that START with a row prefix are counted, so preamble and
# evidence bullets are free; a report needs at least one row (or `<PREFIX> none`).
# A report whose line LEADS with UNREAD (or `VERDICT UNREAD`: the denial contract in
# every agent file) skips the required-line checks but not row shape or caps; a
# per-row `| UNREAD` mark does not. A worker that is BLOCKED before any commit may
# write `branch: <name> @ none`. A reader marked "partial" (session-reader, finding-verifier) may LEAD with
# `PARTIAL <reason>` (a budget or quota stop) and rows `<PREFIX> none`: that skips the required lines like UNREAD
# (#8056 P3). A row refusal quotes the card's own first example row, verbatim, and every refusal names the expected
# row shape (or the card's line for a missing required line) and the first offending line (#10570). Once a SubagentHandback was judged for an agent,
# its SubagentStop is not judged again (the closing text is not the report). An agent marked "lsp_js"
# (finding-verifier, code-hunter, pr-reviewer, shepherd-pass) whose `tools used:` line reads `lsp 0` is refused when a
# decided row cites a `js/…:<line>` path: apex-lsp serves js/ (#11571; rows citing only tools/, tests/, css/ or docs
# stay exempt, and an UNREAD report or row is the denial route). The refusal names the exact `lsp` call for the cited
# path (one `references` call, or one `batch` for up to 6 cites), so one retry passes (#13401 R3: 9 sessions quoted it).
import json, re, sys

# fix-retro-contract (#13081 A-R1/A-R2, #13082 C-R2), the table below stays a pure literal (tests read it with
# ast.literal_eval): `tools used:` is the evidence tally, not a typography test. A middle dot, comma, slash or pipe
# between the counts and `lsp=3` / `lsp: 3` pass (lines() folds `Tools used:` and `**…**`); the three counts stay
# required, in order. A pr-reviewer / shepherd-pass FINDING row is the cite, a ` — ` claim and a closing `test:` cell;
# the card still asks for a separate `why` cell, but a claim that carries it in prose is not refused (19/19 sessions
# were refused on that cell alone); an en dash or ` - ` stands in for the em dash.
TU0 = r"tools used:\s*lsp[\s=:]*0\b"

C = {
    "code-hunter": {
        "file": "code-hunter.md", "prefix": "FINDING", "cap": 12, "lsp_js": True,
        "row": r"^FINDING (none\b|\d+ \| (bug|perf|dead-code|drift|contradiction|duplication|mess) \| sev (high|med|low) \|.*\| (CONFIRMED|CODE-TRACED|PLAUSIBLE)\b)",
        "shape": "FINDING <n> | bug|perf|dead-code|drift|contradiction|duplication|mess | sev high|med|low | file:line | ... | CONFIRMED|CODE-TRACED|PLAUSIBLE (or FINDING none)",
        "need": [r"^covered:", r"^not covered:", r"^measured:", r"^tools used:\s*lsp[\s=:]*\d+\W+grep[\s=:]*\d+\W+read[\s=:]*\d+"],
    },
    "finding-verifier": {
        "file": "finding-verifier.md", "prefix": "CLAIM", "cap": 15, "partial": True, "lsp_js": True,
        # `CLAIM none` (nothing handed over was checkable): no tally and no tool count to report (#13081 A-R2).
        "none_waives": [0, 1],
        "row": r"^CLAIM (none\b|\d+ \| (CONFIRMED|STALE|REFUTED|NEEDS-BROWSER|UNREAD)\b)",
        "shape": "CLAIM <n> | CONFIRMED|STALE|REFUTED|NEEDS-BROWSER | evidence: ...",
        "need": [r"^refuted: \d+/\d+ stale: \d+/\d+", r"^tools used:\s*lsp[\s=:]*\d+\W+grep[\s=:]*\d+\W+read[\s=:]*\d+"],
    },
    "prior-art-scout": {
        "file": "prior-art-scout.md", "prefix": "KNOWN", "cap": 30,
        "row": r"^KNOWN (none\b|\S.* — .* — (FIXED|OPEN|REJECTED|DEFERRED|\?)(\s|$))",
        "shape": "KNOWN file:line — claim — where recorded — FIXED|OPEN|REJECTED|DEFERRED|? (plain lines, not a table)",
        "need": [r"^sources read:", r"^not read:"],
    },
    "surface-reviewer": {
        "file": "surface-reviewer.md", "prefix": "CLAIM", "cap": 60,
        "row": r"^CLAIM (none\b|\d+ \| (\S+:\d+([-–]\d+)?|\S+ ?§\S+) \| \S.* \| (holds|false|stale|unread) \| .+)",
        "shape": "CLAIM <n> | <A file:line> | <B unit> | holds|false|stale|unread | <probe + rc> (or CLAIM none)",
        "need": [r"^VERDICT (OK|FIX|UNREAD)\b.*\| report: \S+", r"^(collisions|cycles): "],
    },
    "physics-contract-auditor": {
        "file": "physics-contract-auditor.md", "prefix": "SITE", "cap": 30,
        "row": r"^SITE\s+(none\b|\S+\s+\S+\s+column:(AI-only|assist-gated|broadcast-only|surface|BLOCKER|unverified)\s+in-table:(yes|no)\b)",
        "shape": "SITE  file:line  symbol  column:AI-only|assist-gated|broadcast-only|surface|BLOCKER|unverified  in-table:yes|no  why: ...",
        "need": [r"^vstd-invariant: (pass|fail)", r"^curvature-channels: (pass|fail)", r"^covered:", r"^tools used:\s*lsp[\s=:]*\d+\W+grep[\s=:]*\d+\W+read[\s=:]*\d+"],
    },
    "ci-red-triage": {
        "file": "ci-red-triage.md",
        # Step 0 of the card: with no current red the report says so instead of inventing a SHA line.
        "need": [r"^(SHA \S+ · run \S+|no (current|confirmed) red\b)", r"^(base: (already-red-on-base|new-on-this-push|unknown)\b|no (current|confirmed) red\b)", r"^next: \S"],
    },
    "pr-reviewer": {
        "file": "pr-reviewer.md", "prefix": "FINDING", "cap": 10, "lsp_js": True,
        "row": r"^FINDING (none\b|\d+ \| (blocker-candidate|nit) \| \S+:\d+\S* +[—–-] +.+\btest: *\S)",
        "shape": "FINDING <n> | blocker-candidate|nit | file:line — claim — why — test: <spec or unit test, or none> (or FINDING none)",
        # `@ <sha7>+dirty`: a review of an uncommitted diff names HEAD plus the marker (#11897 m2, H2: 27 refusals).
        "need": [r"^REVIEW #\d+ @ [0-9a-f]{7,}(\+dirty)? · files \d+ · routed: ", r"^findings: \d+ \(blocker-candidate \d+\)", r"^tools used:\s*lsp[\s=:]*\d+\W+grep[\s=:]*\d+\W+read[\s=:]*\d+"],
        "none_waives": [1],                 # `FINDING none`: the findings tally is 0 by definition
    },
    # gardener (#6451, Bryce's decision: add-contract-row, 2026-11-25) and session-reader (#6469, decision: A+B).
    "gardener": {
        "file": "gardener.md", "prefix": "FINDING", "cap": 12,
        "row": r"^FINDING (none\b|\d+ \| (duplication|mess|drift) \| sev (high|med|low) \|.*\| (CONFIRMED|CODE-TRACED|PLAUSIBLE) \| lsp: \S)",
        "shape": "FINDING <n> | duplication|mess|drift | sev high|med|low | file:line | ... | CONFIRMED|CODE-TRACED|PLAUSIBLE | lsp: <query and count | n/a (text shape, grep)> (or FINDING none)",
        "need": [r"^covered:", r"^not covered:", r"^measured:", r"^tools used:\s*lsp[\s=:]*\d+\W+grep[\s=:]*\d+\W+read[\s=:]*\d+"],
    },
    "session-reader": {
        "file": "session-reader.md", "prefix": "SESSION", "cap": 40, "partial": True,
        "row": r"^SESSION (none\b|\S+ \| \S+ \| updated \S+ \| .+)",
        "shape": "SESSION <id> | <status_bucket> | updated <ISO> | <one line: what it is doing or how it ended> (or SESSION none)",
        "need": [r"^pages: ", r"^not read: "],
    },
    "worker": {
        "file": "worker.md", "prefix": "WORKER", "cap": 1,
        "row": r"^WORKER \S+: (DONE|PARTIAL|BLOCKED)\b",
        "shape": "WORKER <name>: DONE | PARTIAL | BLOCKED",
        "need": [r"^WORKER \S+: (DONE|PARTIAL|BLOCKED)\b", r"^branch: \S+ @ ([0-9a-f]{7,}|none\b)", r"^verified: ", r"^next: "],
    },
    # sentinel-pass and shepherd-pass (2026-12-14, #11145 follow-up): the one-shot twins of the PR sentinel and PR
    # shepherd sessions (skill fleet references/sentinel.md and shepherd.md).
    "sentinel-pass": {
        "file": "sentinel-pass.md",
        "need": [r"^SENTINEL-PASS · prs \d+ · board rows \d+", r"^not read: "],
    },
    "shepherd-pass": {
        "file": "shepherd-pass.md", "prefix": "FINDING", "cap": 10, "lsp_js": True,
        "row": r"^FINDING (none\b|\d+ \| (blocker-candidate|nit) \| \S+:\d+\S* +[—–-] +.+\btest: *\S)",
        "shape": "FINDING <n> | blocker-candidate|nit | file:line — claim — why — test: <spec or unit test, or none> (or FINDING none)",
        "need": [r"^SHEPHERD-PASS #\d+ @ [0-9a-f]{7,} · files \d+ · review: \S", r"^gates: ready-gate \S", r"^VERDICT (SHIP|NO-SHIP)\b", r"^tools used:\s*lsp[\s=:]*\d+\W+grep[\s=:]*\d+\W+read[\s=:]*\d+"],
    },
    # bloat-auditor folded into code-hunter (focus: dead-code) and agent-surface-reviewer re-specced as
    # surface-reviewer, 2026-11-03 (plan §4.6); ci-watcher deleted 2026-10-26.
}


def schema_json(msg):
    """True when the final message is a structured-output object (a workflow run with a schema)."""
    body = msg.strip()
    if body.startswith("```"):
        body = body.strip("`").strip()
        if body.startswith("json"):
            body = body[4:].strip()
    try:
        j = json.loads(body)
    except Exception:
        return False
    return isinstance(j, dict) and any(isinstance(j.get(k), list) for k in ("findings", "verdicts", "known"))


def lines(msg):
    out = []
    for raw in msg.splitlines():
        s = raw.strip().lstrip("`").strip()
        if s.startswith("- ") or s.startswith("* "):
            s = s[2:].strip()
        if s.startswith("> "):
            s = s[2:].strip()
        s = s.replace("**", "")          # `**tools used:** lsp 3 …` is the same line (#13082 C-R2)
        if s[:11].lower() == "tools used:":
            s = "tools used:" + s[11:]
        out.append(s)
    return out


def card_example(c):
    """The first line of .claude/agents/<file> that starts with the row prefix: the card's own example row."""
    import os
    try:
        here = os.path.dirname(os.path.abspath(__file__))
        for raw in open(os.path.join(here, "..", "agents", c["file"]), encoding="utf8"):
            s = raw.strip().strip("`").strip()
            if s.startswith(c["prefix"] + " ") or s.startswith(c["prefix"] + "  "):
                return s
    except Exception:
        pass
    return None


def card_line(c, need):
    """The first line of the card that the `need` regex accepts (stripped as lines() strips): its example line."""
    import os
    try:
        here = os.path.dirname(os.path.abspath(__file__))
        for s in lines(open(os.path.join(here, "..", "agents", c["file"]), encoding="utf8").read()):
            if re.search(need, s):
                return s
    except Exception:
        pass
    return None


def shape_tail(c, bad=None):
    """#10570: every row refusal names the expected row shape and the first offending line, labelled the same way."""
    ex = card_example(c)
    return " Expected row shape: %s.%s%s" % (
        c["shape"], " The card's example row, verbatim: %s." % ex if ex else "",
        " First offending line: %r." % bad[:160] if bad is not None else "")


# A repo-relative js/ cite with a line: `js/ui/dom.js:149`, not `tools/js/x.js:3` or `tests/js-x.mjs:3`.
JS_CITE = re.compile(r"(?<![\w./-])js/[\w./-]+\.\w+:\d+")


def lsp_call(cites):
    """#13401 R3: the exact apex-lsp call that re-checks the cited js/ paths, as MCP args and as the Bash fallback."""
    seen = []
    for c in cites:
        f, ln = c.rsplit(":", 1)
        if (f, ln) not in seen:
            seen.append((f, ln))
    seen = seen[:6]                          # op batch takes up to 6 queries
    q = ['{op: "references", file: "%s", line: %s}' % (f, ln) for f, ln in seen]
    if len(q) == 1:
        mcp = "lsp " + q[0]
    else:
        mcp = "lsp {op: \"batch\", queries: [%s]}" % ", ".join(
            '{id: "%d", op: "references", args: {file: "%s", line: %s}}' % (i + 1, f, ln) for i, (f, ln) in enumerate(seen))
    bash = "; ".join("node tools/mcp/lsp-mcp.mjs refs %s:%s" % (f, ln) for f, ln in seen)
    return mcp, bash


def lsp_js(c, ls, rows):
    """#11571: `tools used: lsp 0` beside a decided row citing js/…:<line> (apex-lsp serves js/) is refused."""
    if not c.get("lsp_js") or not any(re.match(TU0, s) for s in ls):
        return None
    first, cites = None, []
    for s in rows:
        if re.search(r"\|\s*UNREAD\b", s):
            continue                         # a denied row: lsp may have been the denied tool
        hits = JS_CITE.findall(s)
        if hits and first is None:
            first = (hits[0], s)
        cites += hits
    if first is None:
        return None
    mcp, bash = lsp_call(cites)
    return ("`tools used:` reads lsp 0, but a row cites %s, a js/ path apex-lsp serves. Make this call now: %s "
            "(load it first with ToolSearch `select:mcp__apex-lsp__lsp`; Bash fallback, after the "
            "`export APEX_SUBAGENT=1` line: %s). Check each cited row against its result, then re-emit the report "
            "with `tools used: lsp 1` or more (.claude/agents/README.md §LSP-first). Rows citing only tools/, tests/, "
            "css/ or docs are exempt. First offending line: %r." % (first[0], mcp, bash, first[1][:160]))


def check(name, msg):
    c = C[name]
    ls = lines(msg)
    where = ".claude/agents/" + c["file"]
    p = c.get("prefix")
    if p:
        hit = re.compile(r"^" + re.escape(p) + (r"\d" if p == "#" else r"\b"))
        rows = [s for s in ls if hit.search(s)]
        if len(rows) > c["cap"]:
            return "%d %s rows, over the cap of %d in %s. Keep the %d strongest and drop the rest (name what you dropped on one line).%s" % (
                len(rows), p, c["cap"], where, c["cap"], shape_tail(c, rows[c["cap"]]))
        bad = [s for s in rows if not re.search(c["row"], s)]
        if bad:
            return "this %s row does not match the shape in %s.%s" % (p, where, shape_tail(c, bad[0]))

    f = c.get("forbid")
    if f and re.search(f[0], msg):
        return "the report breaks a rule of %s: %s." % (where, f[1])
    if any(re.match(r"(VERDICT\s+)?UNREAD\b", s) for s in ls) or (c.get("escape") and re.search(c["escape"], msg)):
        return None
    why = lsp_js(c, ls, rows if p else [])
    if why:
        return why
    first = next((s for s in ls if s), "")
    if c.get("partial") and re.match(r"PARTIAL\s+\S", first):
        if p and not rows:
            return "a PARTIAL report still lists its rows, or the line `%s none` (%s, Return format).%s" % (p, where, shape_tail(c))
        return None                          # a budget/quota stop: its rows were shape-checked above
    waived = set(c.get("none_waives", ())) if p and rows and all(re.match(re.escape(p) + r" none\b", s) for s in rows) else set()
    for i, need in enumerate(c["need"]):
        if i in waived:
            continue
        if not any(re.search(need, s) for s in ls):
            ex = card_line(c, need)
            return "the report is missing the required line matching /%s/ (%s, Return format).%s First offending line: none (the line is absent)." % (
                need, where, " Expected line, as the card shows it: %s." % ex if ex else "")
    if p and not rows:
        return "the report has no %s row (%s, Return format). Emit at least one, or the line `%s none`.%s" % (p, where, p, shape_tail(c))
    return None


def stamp_path(d, suffix=""):
    import os
    aid = re.sub(r"[^A-Za-z0-9_.-]", "_", str(d.get("agent_id") or ""))
    return os.path.join(str(d.get("cwd") or os.getcwd()), "artifacts", "subagent-contract", aid + suffix) if aid else None


def mark_handback(d):
    import os
    p = stamp_path(d, ".handback")
    if p:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, "w").close()


def handback_once(d):
    """True the first time this agent_id's hand-back is denied. A PreToolUse
    call has no stop_hook_active, so a stamp under artifacts/ keeps it to one
    deny per subagent (never a loop)."""
    import os
    aid = re.sub(r"[^A-Za-z0-9_.-]", "_", str(d.get("agent_id") or ""))
    if not aid:
        return False
    stamp = os.path.join(str(d.get("cwd") or os.getcwd()), "artifacts", "subagent-contract", aid)
    if os.path.exists(stamp):
        return False
    os.makedirs(os.path.dirname(stamp), exist_ok=True)
    open(stamp, "w").close()
    return True


def main():
    try:
        d = json.loads(sys.stdin.read() or "null")
        if not isinstance(d, dict) or d.get("stop_hook_active") is True:
            return
        name = str(d.get("agent_type") or "").rsplit(":", 1)[-1]
        # SubagentHandback (auto mode, v2.1.271+): the report is the tool's
        # message input; last_assistant_message is only closing text then
        # (https://code.claude.com/docs/en/hooks §SubagentStop, #2228 research).
        handback = d.get("hook_event_name") == "PreToolUse"
        if handback:
            if d.get("tool_name") != "SubagentHandback":
                return
            msg = (d.get("tool_input") or {}).get("message")
            if name in C:
                mark_handback(d)
        else:
            import os
            p = stamp_path(d, ".handback")
            if p and os.path.exists(p):
                return                      # the hand-back carried the report and was judged there
            msg = d.get("last_assistant_message")
        if name not in C or not isinstance(msg, str) or not msg.strip() or schema_json(msg):
            return
        why = check(name, msg)
        if why:
            reason = ("Report contract (" + name + "): " + why + " Re-emit your whole final report in the "
                      "contract shape now; do not start new work. (Advisory hook .claude/hooks/subagent-contract.py; "
                      "it will not block a second time.)")
            if not handback:
                sys.stdout.write(json.dumps({"decision": "block", "reason": reason}))
            elif handback_once(d):
                sys.stdout.write(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse",
                                 "permissionDecision": "deny", "permissionDecisionReason": reason}}))
    except Exception:
        return  # fail open


main()
sys.exit(0)
