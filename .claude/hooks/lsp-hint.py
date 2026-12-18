#!/usr/bin/env python3
"""PostToolUse (Grep, Bash) hook: when a search pattern was a bare JS symbol, name the apex-lsp call.

Agents reach for grep even with a code-intelligence server attached; the
adoption write-ups (docs/notes/LSP-MCP-2026-10-18.md §Agent use) found that a
tool gets used when it is named at the moment of the search. This hook reads
the Grep tool's `pattern` (or the pattern of every `grep`/`rg`/`git grep` segment
of a Bash command, compound ones included), and when that pattern is a symbol (`Tracks\\.curvature`, `\\bGameHud\\b`,
`function forTeam`) aimed at js/ or the whole tree, adds ONE factual line naming
the semantic equivalent; inside a subagent (payload `agent_id`) the line names the
exact `mcp__apex-lsp__lsp {op: "references", symbol: …}` call per symbol. Text, regexes, comments and CSS searches get nothing.

PostToolUse, not PreToolUse: every PreToolUse hook here is a guard that must block
when it fails (tests/unit/bash-guard-hardening.test.mjs), and an advisory hint must
never stop a search. After the search the line lands next to its results, where the
follow-up lookup is chosen. Output: hookSpecificOutput.additionalContext
(https://code.claude.com/docs/en/hooks; written as a statement, not an order).
Any error → no output (advisory, fail open). APEX_LSP_HINT=off silences it.
"""
import json
import os
import re
import shlex
import sys

# `Head.member`, `Name`, optionally wrapped in \b … \b, optionally `function `/`const ` in front,
# optionally a trailing `(`: the shapes an agent types to find a definition or its uses.
SYMBOL = re.compile(
    r"^(?:\\b)?(?P<decl>(?:function|const|let|var|class)(?:\\s\+|\\s\*|\s+))?"
    r"(?P<sym>[A-Za-z_$][\w$]*(?:\\?\.[A-Za-z_$][\w$]*)?)"
    r"(?:\\b)?(?:\\?\()?$"
)
SKIP_PATH = re.compile(r"\.(css|html|md|json|ya?ml|txt|log)$|(^|/)(css|docs|artifacts|scratch|node_modules)(/|$)")
SKIP_GLOB = re.compile(r"\.(css|html|md|json|ya?ml|txt|log)\b")
# Script globals are capitalised (GameHud, Tracks, PhysicsConsts) or the G façade; a lowercase
# head is a local (`head.replace`) and these are the language's own objects, never project symbols.
BUILTINS = set("""Math Object JSON Array Number String Boolean Promise Date RegExp Error Map Set WeakMap
WeakSet Symbol Reflect Proxy Intl BigInt Atomics Function ArrayBuffer DataView Float32Array
Float64Array Int32Array Uint8Array Uint16Array Uint32Array Int8Array Int16Array Node Element
Document Window HTMLElement""".split())
# grep/rg options that consume the next word, so it is not the pattern.
ARG_OPTS = set("-A -B -C -m -t -T -g -f --type --type-not --glob --iglob --max-count --context --after-context --before-context --max-depth -d -D --include --exclude --exclude-dir".split())


def outside_js(where):
    """True when a search names a path that is neither js/ (or below), types/, nor the whole tree.

    A capitalised word grepped in a transcript digest or a tools/ file is text, not a script global
    (audit 2026-10-26 row 16: `TURN` in a digest drew the hint)."""
    w = (where or "").strip().strip("'\"")
    root = os.environ.get("CLAUDE_PROJECT_DIR") or ""
    if root and w.startswith(root):
        w = w[len(root):]
    w = re.sub(r"^(\./|/)+", "", w)
    return bool(w) and w not in (".", "|", "||", "&&", ";") and not re.match(r"(js|types)(/|$)", w)


def in_js(where):
    """True when the search names js/ (or below) explicitly: there a camelCase word is code, not prose."""
    w = re.sub(r"^(\./|/)+", "", (where or "").strip().strip("'\""))
    root = (os.environ.get("CLAUDE_PROJECT_DIR") or "").strip("/")
    if root and w.startswith(root):
        w = re.sub(r"^/+", "", w[len(root):])
    return bool(re.match(r"js(/|$)", w))


# 2026-11-20 (docs/notes/LSP-AND-TOOL-USAGE-2026-11-20.md): 3 of 42 symbol greps in 13 worker transcripts drew the
# hint. 24 were alternations (`a\|b`), and most targets were lowercase IIFE-local functions in js/.
CAMEL = re.compile(r"^_?[a-z][a-z0-9]*[A-Z][\w$]*$")


def unwrap(pattern):
    """`\\b(a|b)\\b`, `(a|b)`, `(?:a|b)` or `\\(a\\|b\\)` -> `a|b`: one outer group around the whole pattern, so its
    alternatives are judged on their own (#7432 N2b: `\\b(addPyramid|PATH_FLOOR)\\b` drew no hint)."""
    m = re.fullmatch(r"(?:\\b)?(?:\\?\()(?:\?:)?(.*?)(?:\\?\))(?:\\b)?", pattern or "")
    if not m:
        return pattern
    inner, depth = m.group(1), 0
    for ch in inner:   # the outer pair must enclose everything: `(a)(b)` is two groups, left as it is
        depth += {"(": 1, ")": -1}.get(ch, 0)
        if depth < 0:
            return pattern
    return inner if depth == 0 else pattern


def symbol_of(pattern, js_scoped=False):
    """(symbols, is_decl) for a pattern: each alternative of `a\\|b` / `a|b` is judged on its own."""
    pattern = unwrap(pattern)
    alts = [a for a in re.split(r"\\\||\|", pattern or "") if a]
    if len(alts) > 1:
        found, decl = [], False
        for a in alts:
            sym, d = symbol_of(a, js_scoped)
            if sym and sym not in found:
                found.append(sym)
                decl = decl or d
        return (", ".join(found[:3]) if found else None), decl
    m = SYMBOL.match(pattern or "")
    if not m:
        return None, False
    sym = m.group("sym").replace("\\.", ".")
    head = sym.split(".")[0]
    # A lone lowercase word is as likely text as a symbol; a capitalised global (or G) is a symbol.
    # Inside an explicit js/ search a camelCase name (`openTrackDetail`, `penaltyWhy`) is code too.
    camel = js_scoped and "." not in sym and CAMEL.match(sym)
    if not m.group("decl") and not camel and (not head[0].isupper() or head in BUILTINS):
        return None, False
    if len(sym) < 3:
        return None, False
    # 2026-10-26 (system audit §4; user grant, Bryce 2026-10-26: "Fix hook or guard or perm"): a bare
    # SCREAMING_CASE word (RELAY_URL, APEX_MERGE_DESK, TURN) is an env name or a constant grepped as text, not a
    # script global; only a bare CapitalisedSymbol (has a lowercase letter) or a Head.member fires.
    if "." not in sym and not m.group("decl") and not re.search(r"[a-z]", sym):
        return None, False
    return sym, bool(m.group("decl"))


def searches_in_bash(command):
    """Every (pattern, first path operand) of a grep / rg / git grep in the command that searches FILES.

    Each segment of a compound command (`cd x && grep -rn A js | head; rg B js`) is judged on its own: shellparse
    splits pipelines, lists, subshells and substitutions (#6469: 128 of code-hunter's 159 Bash calls were compound,
    and only the first grep in them was read). A grep that reads a pipe (`ps aux | grep Chrome`, `git log | grep
    Merge`) filters another command's output: it has no path operand and is not first in its pipeline, so it is no
    code search and gets nothing."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    try:
        from shellparse import commands
        cmds = commands(command)
    except Exception:
        return []
    first, out = {}, []
    for c in cmds:
        first.setdefault(c.pipe, c)
    for c in cmds:
        argv = c.argv
        if c.prog == "git" and argv[1:2] == ["grep"]:
            rest = argv[2:]
        elif c.prog in ("grep", "rg", "egrep"):
            rest = argv[1:]
        else:
            continue
        j, pattern, operands = 0, None, []
        while j < len(rest):
            x = rest[j]
            if pattern is None and x in ("-e", "--regexp") and j + 1 < len(rest):
                pattern = rest[j + 1]
                j += 2
                continue
            if x.startswith("-") and x != "-":
                j += 2 if x in ARG_OPTS else 1
                continue
            if pattern is None:
                pattern = x
            else:
                operands.append(x)
            j += 1
        if not pattern:
            continue
        piped = first.get(c.pipe) is not c
        if piped and not operands:
            continue                     # filtering a pipe, not searching the tree
        out.append((pattern, operands[0] if operands else ""))
    return out


def symbols_found(tool, inp):
    """[(symbol, is_decl)] for every symbol search in one Grep call or every segment of one Bash command."""
    if tool == "Grep":
        if inp.get("type") not in (None, "", "js", "ts") or SKIP_PATH.search(str(inp.get("path") or "")) or outside_js(inp.get("path")) or SKIP_GLOB.search(str(inp.get("glob") or "")):
            return []
        searches = [(inp.get("pattern"), "", inp.get("path"))]
    elif tool == "Bash":
        searches = [(p, w, w) for p, w in searches_in_bash(inp.get("command") or "")]
    else:
        return []
    out = []
    for pattern, where, scope in searches:
        if not pattern or SKIP_PATH.search((where or "").strip()) or (tool == "Bash" and outside_js(where)):
            continue
        sym, is_decl = symbol_of(pattern, in_js(scope))
        for one in (sym.split(", ") if sym else []):
            if one not in [s for s, _ in out]:
                out.append((one, is_decl))
    return out[:3]


def main():
    if os.environ.get("APEX_LSP_HINT") == "off":
        return
    data = json.load(sys.stdin)
    found = symbols_found(data.get("tool_name"), data.get("tool_input") or {})
    if not found:
        return
    calls = ["mcp__apex-lsp__lsp {op: \"%s\", symbol: \"%s\"}" % ("definition" if d else "references", s) for s, d in found]
    sym = ", ".join(s for s, _ in found)
    one, is_decl = found[0]
    call = "definition" if is_decl else "references"
    cli = "def" if is_decl else "refs"
    if data.get("agent_id"):
        # Inside a subagent (the payload carries agent_id): name the exact call, one per symbol, because the card's
        # report counts it (`tools used: lsp n · grep m · read k`, .claude/agents/README.md §LSP-first; #6469).
        msg = (f"lsp-hint: `{sym}` {'are JS symbols' if len(found) > 1 else 'is a JS symbol'}. The apex-lsp call for the next lookup: "
               + "; ".join(calls)
               + " (op \"callers\" for who calls it). Rows come tagged [def|export|alias|use] with the enclosing function, comments and "
               "strings excluded, and each call counts as `lsp` in your report's `tools used:` line. grep stays right for text, comments, "
               "CSS and regexes.")
    else:
        msg = (f"lsp-hint: `{sym}` {'are JS symbols' if len(found) > 1 else 'is a JS symbol'}; for the next lookup apex-lsp answers this semantically "
               f"(MCP lsp {{op: \"{call}\", symbol: \"{one}\"}}, op \"callers\" for who calls it; shell: node tools/mcp/lsp-mcp.mjs {cli} {one}) — "
               "rows tagged [def|export|alias|use] with the enclosing function, comments and strings excluded. "
               "grep stays right for text, comments, CSS and regexes.")
    event = data.get("hook_event_name") or "PostToolUse"
    print(json.dumps({"hookSpecificOutput": {"hookEventName": event, "additionalContext": msg}}))


if __name__ == "__main__":
    try:
        main()
    except Exception:  # advisory: never block a search
        pass
