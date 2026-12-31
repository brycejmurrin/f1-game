"""github_rules.py — the ONE table of GitHub label and comment rules both GitHub doors enforce: bash-guard.py (a
`gh api` REST write from a shell) and github-mcp-guard.sh (a GitHub MCP tool, the Cursor and Codex door). A write
made with the owner's token, or through the GitHub MCP as his login, reads at the gate as Bryce's own act, so the
writes that would impersonate him are refused on both routes (roles review #8360 row 9; Bryce 2026-12-03
"Match bash-guard"). Each function returns a refusal reason (no route prefix) or None; the caller adds its own route
wording. tests/unit/github-guard-parity.test.mjs runs the same cases through both guards.
"""
import json
import os
import re
import subprocess

# Removed or added only by Bryce's own click (one exception: the orchestrator ADDS config-ok on a PR whose files
# hold no PROTECTED config path, D-042, Bryce 2026-12-01).
OWNER_ONLY_LABELS = {"config-ok", "hold"}
# Also read as Bryce's own click (provenance.mjs: dispatch's `priority`, merge-gate's raise row), but the orchestrator
# adds them as its own logged act; any other session is refused the ADD (host parity diff G1, #7854). `land` is not
# here: a worker adds it on its own PR (AGENTS.md §Coordination worker grant).
ORCH_ADD_LABELS = {"priority", "ratchet-raise"}
# Bryce's brakes (#10800). Both read the owner login with no app, which a GH_TOKEN write also has. No session removes
# either (tip-alarm.yml lifts deploy:red from Actions, which no hook sees; Bryce lifts the pause). `dispatch:merge-pause`
# on the Dispatch issue halts land.yml arming, so only the orchestrator adds it. A worker still ADDS `deploy:red`: on its
# own fixer PR it is the claim merge-gate passes only with its proof, the head containing the red commit (D-039,
# steward labels.md); Bryce's unproven escape is provenance's corroborated click, which an agent comment voids.
BRAKE_LABELS = {"deploy:red", "dispatch:merge-pause"}
ORCH_ONLY_LABELS = {"dispatch:merge-pause", "dispatch:ci-pause"}
DECISION_BODY = re.compile(r"\s*decision\s*:", re.I)
# A non-Claude writer's host token at a line start (R10 E5, #13426): DAD:, cursor:/codex:/grok:/antigravity:<id>. Twin of
# tools/ci/lib/host-token.mjs HOST_TOKEN_SRC (tests/unit/host-token.test.mjs pins the parity); change both together.
HOST_TOKEN = re.compile(r"^[ \t>]*(?:DAD:|(?:cursor|codex|grok|antigravity):[A-Za-z0-9])", re.I | re.M)


def is_orchestrator(subagent=False):
    """The orchestrator: APEX_ROLE=orchestrator in the hook's OWN env (never planted through a settings `env`, which
    any session can write, #5819), not a subagent, and as a child session also APEX_ORCH_ENV=env_… (Bryce-set).
    Twins: session-start.sh `orch=` and session-ctx.mjs isOrchestrator; change all three together."""
    if subagent or os.environ.get("APEX_ROLE") != "orchestrator":
        return False
    root = os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
    for f in (os.path.join(root, ".claude", "settings.json"), os.path.join(root, ".claude", "settings.local.json"),
              os.path.expanduser("~/.claude/settings.json")):
        if os.path.exists(f):
            try:
                if any(k in (json.load(open(f)).get("env") or {}) for k in ("APEX_ROLE", "APEX_ORCH_ENV")):
                    return False
            except Exception:
                return False
    return os.environ.get("CLAUDE_CODE_CHILD_SESSION") != "1" or \
        re.fullmatch(r"env_[A-Za-z0-9]{6,}", os.environ.get("APEX_ORCH_ENV") or "") is not None


def protected_files(slug, number):
    """D-042: the PR's files (and renamed-from names) that merge-gate's isProtectedConfigPath matches, read live.
    None when they cannot be read or the list is empty (the caller fails closed)."""
    root = os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
    try:
        files = subprocess.run(["gh", "api", "--paginate", "repos/%s/pulls/%d/files?per_page=100" % (slug, int(number)),
                                "--jq", ".[] | .filename, (.previous_filename // empty)"],
                               capture_output=True, text=True, timeout=20, check=True).stdout
        if not files.strip():
            return None
        prot = subprocess.run(["node", "--input-type=module", "-e",
                               # argv[1] is a placeholder: merge-gate.mjs runs its CLI when argv[1] is its own path
                               "const {isProtectedConfigPath:f}=await import(process.argv[2]);let s='';"
                               "process.stdin.on('data',d=>s+=d).on('end',()=>console.log(s.split('\\n').filter(x=>x&&f(x)).join('\\n')))",
                               "gate", os.path.join(root, "tools/ci/merge-gate.mjs")],
                              input=files, capture_output=True, text=True, timeout=20, check=True).stdout
    except Exception:
        return None
    return [x for x in prot.splitlines() if x.strip()]


def _norm(names):
    return sorted({str(x).strip().lower() for x in names if str(x).strip()})


def label_change_refusal(add, remove, orch, protected):
    """A change to an existing issue's or PR's labels: `add` and `remove` are names; `orch` says the caller is the
    orchestrator making a plain add; `protected()` returns the PR's PROTECTED files (None: unreadable)."""
    add, remove = _norm(add), _norm(remove)
    gone = [x for x in remove if x in OWNER_ONLY_LABELS]
    if gone:
        return "'%s' is removed only by Bryce's own click (a gh write reads as his act)." % gone[0]
    lifted = [x for x in remove if x in BRAKE_LABELS]
    if lifted:
        return ("'%s' is removed only by Bryce's own click or its workflow (tip-alarm.yml lifts deploy:red); a gh write "
                "reads as his act." % lifted[0])
    paused = [x for x in add if x in ORCH_ONLY_LABELS]
    if paused and not orch:
        return ("adding %s with the gh token reads as Bryce's own pause; only he or the orchestrator adds it "
                "(ask: needs-decision plus one comment, or needs-orchestrator)." % ", ".join(paused))
    orch_names = [x for x in add if x in ORCH_ADD_LABELS]
    if orch_names and not orch:
        return ("adding %s with the gh token reads as Bryce's own click; only he or the orchestrator adds "
                "it (ask: needs-decision plus one comment, or needs-orchestrator)." % ", ".join(orch_names))
    bad = [x for x in add if x in OWNER_ONLY_LABELS]
    if bad == ["config-ok"] and orch:
        prot = protected()
        if prot is None:
            return "config-ok: the PR's files could not be read, so a PROTECTED path cannot be ruled out (fail closed)."
        if prot:
            return "config-ok on a PROTECTED config path is Bryce's own tap (D-034): %s." % ", ".join(prot[:4])
        return None
    if bad:
        return ("adding %s with the gh token reads as Bryce's own click; only he adds it "
                "(the orchestrator may add config-ok where the PR holds no PROTECTED path)." % ", ".join(bad))
    return None


def create_labels_refusal(names, orch):
    """An issue or PR created with labels: the same owner-only and orchestrator-only names as an add (#7854 G1)."""
    bad = [x for x in _norm(names) if x in OWNER_ONLY_LABELS or (not orch and (x in ORCH_ADD_LABELS or x in ORCH_ONLY_LABELS))]
    if bad:
        return ("creating an issue or PR that carries %s reads as Bryce's own click; create it without, "
                "then ask (needs-decision plus one comment)." % ", ".join(bad))
    return None


def body_refusal(bodies):
    """A comment, review or issue/PR body that starts `decision:` reads as Bryce's own decision."""
    if any(isinstance(b, str) and DECISION_BODY.match(b) for b in bodies):
        return ("a comment starting 'decision:' with the gh token reads as Bryce's own decision. Relay one as "
                "'Relayed decision (from Bryce, <time>): …' instead.")
    return None
