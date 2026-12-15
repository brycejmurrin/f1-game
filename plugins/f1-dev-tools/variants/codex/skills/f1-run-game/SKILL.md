---
name: f1-run-game
description: "Use when launching or driving Apex 26 locally."
---

# Run Apex 26

Read `.claude/skills/run-f1-game/SKILL.md` and AGENTS.md in the intended checkout. Verify its revision. For a playable local URL, reuse a verified server or run `node tools/serve.mjs` from that root. Check the response at http://127.0.0.1:3456/ and report where it is reachable. Leave an explicitly requested server running.

For an agent playthrough, the parent owns the browser. Check [readiness](../f1-dev-tools/references/host.md) and the local lock. Verify anything already on port 3456 serves this checkout. Respect a busy lock or missing dependency. Never stop another session. From the root choose a fresh output directory and run:

```sh
node .claude/skills/run-f1-game/driver.mjs --out scratch/menu-check --json <<'EOF_RUN'
open ?lang=en
run menu-race MONZA
settle
ss race
errors
quit
EOF_RUN
```

Keep the standalone phone profile and viewport fixed. Require exit 0, successful commands, visible race and empty errors. Inspect setup.png, grid.png and race.png. Report track, profile, renderer, state and paths. Preserve first failure and error.png. Use `buttons` to find other circuit labels.

For a driving trial replace the menu recipe with `run quick-race monza day dry` then insert `drive lap` before settle. This skips menus. Report laps, maxKph, offTrackS and wallContacts. A completed lap with null lastLapS is invalid. Never report ranS as lap time.

Use [Agent view](../f1-agent-view/SKILL.md) for VM state. For hosted stills verify revision and follow [capture guidance](../f1-dev-tools/references/environment.md) for `apex_job_start` kind `capture_shot`.

The checkout driver pauses rendering during screenshots (60 s timeout) and restores it. Simulation may advance. Compare HUD to timestamped state and dimensions to viewport × DPR. For timeouts [collect state before pixels](references/slow-rendering.md) separately.
