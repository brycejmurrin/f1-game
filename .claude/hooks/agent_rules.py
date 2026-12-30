"""agent_rules.py — which agent card runs under which scope hook, enforced from the MAIN PreToolUse hooks (#15217).

A card's own frontmatter `hooks:` did not fire in two test spawns (#15009), so bash-guard.py (Bash) and
protect-files.py (Write / Edit / MultiEdit / NotebookEdit), which .claude/settings.json wires for every session and
its subagents, call enforce() with the payload. It runs the SAME script the card names under tools/hooks/, so no rule
is copied here. CARDS mirrors the cards' frontmatter; tests/unit/agent-scope-hooks.test.mjs fails when they differ.

Both callers import this only when the payload carries an `agent_type`; a type not in CARDS (worker, general-purpose,
conflict-resolver …) returns after one lookup. A scope script that is missing, crashes or hangs refuses the call of
that card only (fail closed).
"""
import json
import os
import subprocess
import sys

HOOKS = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "tools", "hooks")
READ_ONLY = {"Bash": ("readonly-bash.sh", "")}
# card name → tool class → (script under tools/hooks/, that card's READONLY_BASH_ALLOW regex or "")
CARDS = {
    "Explore": READ_ONLY,
    "ci-red-triage": READ_ONLY,
    "code-hunter": READ_ONLY,
    "deploy-research": READ_ONLY,
    "finding-verifier": READ_ONLY,
    "gardener": READ_ONLY,
    "physics-contract-auditor": READ_ONLY,
    "pr-reviewer": READ_ONLY,
    "prior-art-scout": READ_ONLY,
    "sentinel-pass": READ_ONLY,
    "session-reader": READ_ONLY,
    "shepherd-pass": READ_ONLY,
    "surface-reviewer": {**READ_ONLY, "Write": ("scratch-md-only.sh", "")},
    "track-surveyor": {"Write": ("surveyor-scope.sh", "")},
    "verify-agent": {"Bash": ("readonly-bash.sh", r"git worktree (add --detach|remove) scratch/verify-base-[\w.-]+( [\w./~^-]+)?")},
}


def enforce(d, kind):
    """Exit 2 with the scope script's own refusal when the card of payload `d` may not make this call; else return.
    `kind` is "Bash" or "Write" (any file-edit tool)."""
    name = str(d.get("agent_type") or "").rsplit(":", 1)[-1]    # as subagent-contract.py reads it
    rule = CARDS.get(name, {}).get(kind)
    if not rule:
        return
    script, allow = rule
    try:
        r = subprocess.run(["bash", os.path.join(HOOKS, script)], input=json.dumps(d), capture_output=True, text=True,
                           timeout=20, env={**os.environ, "READONLY_BASH_ALLOW": allow})
        code, said = r.returncode, r.stderr
    except Exception as e:
        code, said = -1, type(e).__name__
    if code == 0:
        return
    sys.stderr.write(said if code == 2 and said else "BLOCKED: %s failed for %s (exit %s: %s), so this call is refused "
                     "(fail closed). Report the hook error.\n" % (script, name, code, said.strip()[-200:]))
    sys.exit(2)
