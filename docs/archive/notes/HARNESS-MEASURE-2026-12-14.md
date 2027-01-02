# Harness measurements for the divergence plan, ranks 1 and 2 (2026-12-14)

Summary: rank 1 of `HARNESS-SKILL-DIVERGENCE-2026-12-14.md` §4 could not be measured live on 2026-12-14: both Cursor accounts refused the launch on balance and no Codex host is reachable from a Claude cloud session. One stored Cursor transcript was read instead; it does not settle the double-hook question. The Codex reading and rank 2 moved to #12038.

Kind: measurement · Re-measure-by: 2027-01-31

Bryce, 2026-12-14 ~12:45 PM PT (orchestrator session): "Let's do the fable work". Tip read: `4759c250`. Predecessor:
`HARNESS-SKILL-DIVERGENCE-2026-12-14.md` (PR #12025, head `3cdaea57`). Measured from a Claude Code cloud worker,
2026-12-14 ~11:50 AM to 12:10 PM PT.

## 1a. Cursor: skill picker and hook double run

**Live probe: blocked.** The read-only probe prompt (skill list with counts and duplicates; one `pkill -f` that the
guard denies; a throwaway `/tmp/hookprobe.log` marker in each guard, restored with `git checkout`) was built and
dry-run, then refused at launch on both keys:

```
node tools/ci/cursor-agents.mjs launch --account a … → ERROR launch: HTTP 400 usage_limit_exceeded — Your prepaid balance is used up.
node tools/ci/cursor-agents.mjs launch --account b … → (same)
```

At the same minute `list --account a` showed seven agents ACTIVE, so running agents keep going; only new launches are
refused. The probe prompt is the one to rerun once a key has balance (scratch copy is not committed; its three
questions are above).

**Stored-transcript reading (weaker).** Agent `bc-a90cb152…` (PR #12022, run `2165b01b`, call `#51`) had one
`edit_file` on a generated `.cursor/rules/*.mdc` denied. The tool result holds the denial twice, joined by `---`:

1. the raw Cursor-shaped JSON `{"permission": "deny", "user_message": "BLOCKED: … is GENERATED …"}`;
2. `Hook blocked with message: BLOCKED: … is GENERATED …` with Cursor's "Do not suggest workarounds" note.

Only `.cursor/hooks/edit-guard.sh` prints the `{"permission": …}` shape; `.claude/hooks/protect-files.sh` prints a
bare `BLOCKED:` line on stderr with exit 2. Part 2 carries the same text as part 1's `user_message`, so it reads as
Cursor rendering the adapter's answer, but a mapped `.claude/settings.json` hook that also denied would produce the
same line. A deny cannot separate the two cases: the first denying hook ends the call. **Verdict: unknown.** The
marker probe (one allowed shell call, one log line per guard) is the measurement that decides it.

Skill picker: no stored transcript carries the harness's skill list, so the duplicate count is **unknown**.

Finding to carry, if the probe later shows a double run: fix options, none applied here (hooks are out of scope for
this PR):

- (a) turn off Cursor's third-party hook loading for this project, if the setting is per-project, and keep the
  adapters (they map Cursor's payload and carry the Cursor-only stop gate);
- (b) drop the `beforeShellExecution` / `preToolUse` adapter entries that duplicate a mapped Claude hook, keeping
  `afterShellExecution` and `stop` (Cursor-only);
- (c) make the shared rule tables idempotent per call (a per-call id in the payload), so a double run costs time,
  not two denials. Pick (a) if the setting exists; it keeps one door per host.

## 1b. Codex: skill list descriptions

**Blocked: no route.** `dispatcher/references/other-hosts.md` §Launch: Bryce starts every Codex cloud task; no
session tool launches one, `apex_harness_control` has no Codex provider, and no `codex` CLI or OpenAI key is in this
container. Bryce, ~12:55 PM PT (relayed by the orchestrator): "Just create a git issue and I'll have a codex session
pick it up". The Codex reading moved to issue #12038.

## Rank 2 decision

Moved to #12038 with the reading: rank 2 (`features.omit_skill_descriptions = false` in `.codex/config.toml` and a
`gen-codex-skill-policy.mjs` generator for `agents/openai.yaml`) runs only if the Codex session's own list shows names
only. Nothing of rank 2 is built here.

## Re-run

The Cursor probe (1a) re-runs when a Cursor key has balance again: on 2026-12-14 both keys (accounts a and b) returned
`usage_limit_exceeded`.
