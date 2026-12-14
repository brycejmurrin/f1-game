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

This uses the saved standalone phone profile. Keep profile and viewport fixed across comparisons. Use `buttons` for other visible circuit labels. The recipe waits for the grid before advancing simulation. Require exit 0, successful commands, a visible race, and an empty error list. Inspect setup.png, grid.png and race.png. Report track, profile, renderer, state and evidence paths. On failure preserve the first error and error.png when available.

For a grid shortcut substitute `run quick-race monza day dry`. It skips menu coverage. For browser-free state use [Agent view](../f1-agent-view/SKILL.md). For a hosted still use [capture guidance](../f1-dev-tools/references/environment.md) for `apex_job_start` kind `capture_shot` and verify the hosted revision separately.

The updated checkout driver pauses rendering during each screenshot (60 s timeout) and restores the previous mode. Simulation can advance during capture, so compare the HUD with timestamped state before naming a frame. Verify saved pixel dimensions against the viewport and DPR. Installing this plugin alone leaves checkout code unchanged. If a grid screenshot times out, [collect state before pixels](references/slow-rendering.md) in a separate diagnostic run.
