# Car viewer — isolated car photo studio

Track-free look at just the car. Two front-ends over the same page:

- **Interactive:** `tools/carview.html?…` — drag orbit, dropdowns, tod keys.
- **Headless:** `tools/car/render-car.mjs` — named angles, PNG + contact sheet
  under `scratch/renders/cars/<team>/`.

Real `GLX` + `Car3D.build` + `LiveryTex`. Prefer this for car-only checks;
cockpit/hood on a circuit → **playwright-probe** `node tools/shot/shot.mjs`.

## Prereq

Every command below boots Chromium (BROWSER-ONLY); `render-car` needs the `:3456` server, `carshot` self-boots.

```sh
node tools/car/carshot.mjs 40 day 2 artifacts/tmp/apex-carshot.jpg   # az tod teamIdx out (CLI; no MCP wrap since 2026-09)
node tools/serve.mjs   # :3456, AGENTS.md §The loop
node tools/car/render-car.mjs                                   # mclaren hero
node tools/car/render-car.mjs --team=ferrari --views=all
node tools/car/render-car.mjs --team=redbull --preset=livery   # side / front-3/4 / rear-3/4 livery shot
node tools/car/render-car.mjs --team=redbull --preset=spine
```

`--preset=spine` / `--shot=label,az,el,dist` (repeatable) keep ONE Chromium for
many angles. Garage multi-angle batch shots (`node tools/shot/garage-angles.mjs`, `--serve`, BEFORE pack) → **garage-parts-livery** `references/garage-angles.md`.
Batch audits: `tools/car/audit-parts.mjs` →
`scratch/renders/parts/<category>/`; `tools/car/render-car.mjs --preset=wing` →
`scratch/renders/aero/`.

`--refl` is a **studio dial** on all shine — not in-game chrome
(`finish:"chrome"` on a livery). Related: **garage-parts-livery**,
**lighting-tuner**.

## Capture speed and freshness

Garage sessions pause rendering while idle and wait for an actual present after
the final camera mutation. The native garage uses the renderer's present signal;
its race camera counter does not advance. `apex_garage` forwards `backend` on
`op open` and accepts `livery: "shipped"`.

`render-car` reuses the shared owned Chromium launcher and generation barrier;
there is no timed-success fallback. `--jpeg --quality=80` saves smaller review
images and updates the contact sheet's filenames; PNG remains the default.
`carshot` uses construction/presentation barriers instead of fixed sleeps and
accepts shared capture profiles, browser/GPU selection, tracing and asset cache
flags. Its JSON sidecar records readiness, backend and capture timing. Three.js
scene captures use the renderer's native readback in the presenting task, avoiding
a black compositor surface; page scope requires `--backend=webgl2`. Black or
HUD-only frames are rejected.
