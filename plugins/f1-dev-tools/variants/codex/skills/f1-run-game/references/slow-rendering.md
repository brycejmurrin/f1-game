# When screenshots time out on a software renderer

A timeout after TO THE GRID can hide a working simulation. Preserve the first failure and its log. Wait for the owned browser to exit. If the question allows a different renderer, start a fresh run with explicit settings. The following path records the race state and page errors before asking for any screenshot. It requires the saved profile with qualifying enabled. Use a new output directory and report WebGL2, DPR 1 and half-resolution 3D rendering.

```sh
node .claude/skills/run-f1-game/driver.mjs --backend webgl2 --dpr 1 --out scratch/menu-state --json <<'EOF_RUN'
open ?lang=en
press Race — One Grand Prix
press MONZA
press RACE SETUP
press START QUALIFYING
press SIMULATE
press TO THE GRID
until ["count","race"].includes(__apex.info().state)
eval __apex.renderScale(0.5).scale
sim 12
until __apex.info().state === "race"
sim 4 1
eval [__apex.info().track,__apex.info().state]
errors
eval __apex.freeze(true)
ss race
quit
EOF_RUN
```

Let the countdown finish without throttle to avoid a false start. Check that the scale call returned 0.5 and the state query returned the intended track and race. State and speed describe simulation only. The final screenshot is a frozen diagnostic frame. If it fails, report the failing command and keep visual validation open. Recheck the original rendering setup before drawing conclusions about it.
