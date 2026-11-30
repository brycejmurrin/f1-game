---
name: orchestrator-routines
description: "Orchestrator sessions: run two standing self-bound scheduled tasks (FULL :19, LIGHT :49), re-create them on every rotation; both rebuild ONE status-page artifact and act on a read-only PR sentinel on ownerless PRs"
metadata:
  node_type: memory
  type: feedback
  modified: 2026-11-30T11:10:00Z
---

Bryce (2026-11-25 ~04:20Z): "Let's make sure you setup routines for yourself";
"We should do smaller intermittent check on the other hour so every half hour";
"It should also Chdck PRs and if needed follow up with owners or workers";
"Make sure these are stored in agents or orchestrator description or in memory".

**Why:** between his prompts the orchestrator went idle, and PRs sat red,
conflicting or green-but-unflipped until he asked. An hourly cycle alone left
the gaps too long; the half-hour light check closes them.

**How to apply:**
- On start, an orchestrator creates two `create_trigger` tasks bound to its own
  session, initiation `human_request`: FULL at `19 * * * *`, LIGHT at
  `49 * * * *` (never minute 0). Their checklists live in skill `dispatcher`
  `references/orchestrator-brief.md` §Standing routines.
- FULL keeps queue health per #6463: ready+land 3–6, drafts 8–14, no new FIX
  workers while ready ≥ 10.
- LIGHT is the PR follow-up: message the owner of a red, conflicting or stalled
  PR, or launch one `CONTINUE PR` when it has none; silent when nothing changed.
- Both also rebuild the status page and act on the PR sentinel's lines (§Status page and sentinel below).
- A successor re-creates both and disables the predecessor's with
  `update_trigger enabled:false`. Never delete them (deletion was refused
  2026-11-25).

Related: [[orchestrator-checkin-and-task-list]].

## Status page and sentinel (2026-11-30)

Bryce, 2026-11-30, orchestrator chat:
- ~10:40Z, choosing a status page "rebuilt from GitHub every hourly cycle": "Yes, hourly".
- ~10:45Z: "I want it re build every half hour - or depend on what it is like a red or sessions etc. I want more session breakdown also when should we launch workers vs hunters vs gardeners etc".
- ~10:50Z: "A section that breaks down what recent things have merged that I should try".
- ~10:35Z, on a session that watches PRs and messages the orchestrator: "go ahead, launch the sentinel".
- ~10:47Z: "For the things that need me how can I fix them". Of the three listed needs, one was a real decision and two were taps due only later.

**Why:** he follows the overnight run from his phone. A page he can open at any time beats scrolling chat. "Needs Bryce" lines that were not checked, or say nothing about how, cost him a round trip.

**How to apply:**
- ONE status-page artifact per orchestrator lineage, republished to the same URL. A successor passes the predecessor's `url`, so the link Bryce has keeps working. It is a VIEW of GitHub, never a store.
- Rebuild it at the :19 FULL cycle, at the :49 LIGHT check, and at the end of any turn that changed something (a merge, a red, a launch, an archive, a relayed write, a report). Skip it when nothing changed.
- Sections:
  - the headline and figures;
  - a "pit lane" of every open PR;
  - **Try these**: player-facing `docs/changelog.d` lines from the last 24 h merges, deduped against merge trains, each with where to try it and whether it is live yet;
  - Needs Bryce;
  - the batch slots;
  - **Sessions** by role and status (quiet 45+ min flagged), with context used;
  - **What to launch now** plus the launch-rules table;
  - the screenshot gallery link;
  - hand-off links.
- **Needs Bryce:** verify every item against the issue first. List only what needs HIM now, each with the exact step: "PR → Labels → config-ok on head <sha>", or "comment `decision: …` on #n". Mirror the list in the one `Overnight needs (orchestrator)` comment on #7148, edited in place; GitHub stays the record.
- **PR sentinel:** one read-only Sonnet session subscribed to OWNERLESS PRs only (never one with a live owner). It messages `SENTINEL #n sha: what`; the orchestrator acts. WATCH newly ownerless PRs; UNWATCH before a CONTINUE PR launch.

Related: [[orchestrator-questions-via-tool]], [[design-lanes-living-artifact]].
