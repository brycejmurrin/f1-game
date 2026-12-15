# Physics A/B harness and trail-brake probe

Load this when comparing two `setPhysics` configs or writing a directional
assertion.

## Trail-brake probe

Mid-corner: `{ brake: true, steer: ±0.3..0.5 }`, then read
`physState().slipFactor` and `axFrac` while braking. Lower `slipFactor` =
longitudinal grip eating lateral budget; compare runs directionally.

`LONG_GRIP` is not `setPhysics`-tunable (SKILL.md): A/B it with two builds or a source edit.
The `physState()` `slipFactor` / `axFrac` pair comes from `AgentView.slipBudget` (js/agent/agentview.js).

## Closed-loop trial

For a one-knob A/B use the open-loop sweep first: `node tools/check/physics-ab-sweep.mjs --param <key>` (SKILL.md),
a fresh game per value. A closed-loop trial (`reset()` then N `act` steps, §Seeded serialized A/B) only shows a
difference while the car stays on the tarmac: the old suzuka `frontGrip` 0.94 vs 1.00 trial (`reset(0.30,60,0,42)`,
180 steps at steer -0.4) left the road in both configs and scrubbed 60 → ~21 m/s, so it showed nothing.

Open-loop:

```js
__apex.jump(0.0, 60, 0);
__apex.setInput({ steer: 0, throttle: true }); __apex.step(1/60, 120);
const p = __apex.physState();
```

Init order: `docs/DEBUG-HOOKS.md` §Headless / RL control loop; `reset()` does it for you.

## Seeded serialized A/B

Use a Node VM first (`physics-ab-sweep.mjs` is the bundled one-knob version); use one parent-owned browser/page only
when native evidence is needed. For a hand-written closed-loop script (an `.mjs` file in `scratch/`, so top-level
`await` parses; a `.cjs` needs an async wrapper): one fresh `createGame` per config, stage `seed(42)` BEFORE
`race(id)`, then `go()` and the same seeded `reset(frac, v, x, seed)` pose; assert a non-null obs and
`world().state.playerReady`. `setPhysics` throws on a non-finite value but silently ignores an unknown key (it returns
`tuning()` either way), so read the returned `tuning()` back to confirm the knob moved; the sweep refuses an unknown
`--param`. Record the config, seed, pose, final obs and end speed, and compare directionally.

For browser fallback, use `launchChromium`, finite `waitForFunction(fn,null,
{polling:100,timeout:45000})`, and close each page/browser in `finally`.
Parent only (AGENTS.md rules 5 and 10); never fan out unbounded pages.

## House-style assertions

- "tarmac carries more speed than grass", not "speed > 28.5".
- "lower frontGrip runs wider (larger |x|) through the same corner".
- "heading barely changes off-track with zero steer".
- "reverses then recovers to forward after a spin".
