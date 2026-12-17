# Camera owners and cut-jump recipe

Owners in `js/camera/` (locate symbols with apex-lsp, skill code-nav; when `ls js/camera` grows, add the new file here):
- `mode-switch.js` — the mode list; each mode's `cut` is its blend time in seconds (side, heli, trackside differ).
- `vantage.js` (`GameCams`) — per-mode framing/placement, incl. heli, side, cinematic, low and the ExtraRigs modes.
- `extra-rigs.js` — rival / pitwall / drone rigs.
- `director.js` — the live TV auto-cut (`tv` mode); `Director.live().status()` reports its state.
- `cam-avoid.js` — wall/building avoidance for broadcast eyes; `cam-comfort.js` — touch comfort preset.
- Camera tuner: `offsets.js` (`CamTune` knob registry + `apex26.camTune` store), `tuner-panel.js` (`CamTunerEditor` sliders),
  `cam-tuner-boot.js` (`CamTunerPanel` stub); tests `camera-tuner-a11y.test.mjs`, `camera-defaults.test.mjs`.
- `feel.js` (`CamFeel`) — free-look, look-back, shake, and the lens-only FOV delta (`CamFeel.lens`, was `drive-lens.js`); speed FOV forwards to `fov-mode.js` (`CamFov`); test `camera-feel.test.mjs`.
- Flyby: `flyby-seq.js` (`FlybySeq` shot sequencer), `flyby-panel.js` (shot algebra), `flyby-editor.js` (DOM panel);
  tests `flyby-shots.test.mjs`, `flyby-panel.test.mjs`.
- `trackside.js` (`TracksideCams`) — roadside fixed eyes per corner; test `trackside.test.mjs`.
- `free-cam.js` (`FreeCam`) — photo-mode fly-cam panel; test `free-cam.test.mjs`.
- `vantage-ride.js` (`VantageRide`) — smoothed ride height, grade and the C1 ground floor; the chase pose stays in `vantage.js`.
- `fov-fit.js` — aspect-aware vertical FOV fit (wide vs portrait screens).
- `fov-mode.js` (`CamFov`) — the shared per-mode speed FOV curve.
- `flyby-clear.js` (`FlybyClear`) — solid-prop lift and ground floor for the flyby eye.
- `cam-picker.js` (`CamPicker`) — the CAM button's hold/right-click grid.
- `photo-looks.js` (`PhotoLooks`) — transient photo grades; `photo-kit.js` re-exports them.
- `cam-groups.js` (`CamGroups`) — which modes count as onboard and take the cockpit HUD layout.
- `cockpit-opts.js` / `cockpit-finishes.js` / `cockpit-preview.js` — first-person options, cockpit finishes, the isolated cockpit preview.
- `cockpit-class.js` (`CockpitClass`) — per-class cockpit for F2, F3 and GT: which options dress a class car (WHEEL, BODY,
  SEAT, HALO and PRESET are F1-only) and the per-class INTERIOR, HELMET EYE POSITION and TURN CHASING keys.
- `flyby-sight.js` — what a Flyby eye can see (occlusion between eye and subject).
- `photo-cam.js` (`Photomode`) / `photo-kit.js` — photo-mode enter/exit and fly-cam; grids, DoF hint, bookmarks.
- `results-cam.js` (`ResultsCam`) — chequered-flag cut, results orbit, highlights montage.
- `replay-buf.js` — the replay buffer (see `replay-diagnosis.md`).
- `feel-fx.js` (`CamFx`) — chase acceleration surge and the render-only impact hold + flash (`cam-surge-hold.test.mjs`).
- `flyby-marks.js` (`FlybyMarks`) — landmarks, lap bounds and corners a Flyby shot is about; `flyby-shots-data.js` — the shipped shot table (rewritten by bake-flyby.mjs, not hand-edited).

- `js/race/broadcast.js` (`Broadcast`) — the cut policy the director and the replay share: `SHOTS`, `SHOT_MIN_S`/`SHOT_MAX_S`,
  `shotFor`, `chooseShot`; `director.js` reads them.

Recipe for "cut jumps" (e.g. at a hairpin when switching to TV):
0. Which jump? At the MODE SWITCH, the blend is `camCutT` (set from the mode's `cut` by `mode-switch.js`, eased by
   `cutEase` in `js/game.js`). BETWEEN SHOTS inside TV, TRACKSIDE or Flyby, every change of shot is a designed hard
   snap: the director's `applyShot(…, cut)` solves the shot whole (`extra.dt = 0`, `extra.snap`), and trackside
   `ts.cut` / Flyby `fb.cut` set `camSnapNext` in `js/game.js`. A snap between shots is not the bug (as a seek snap
   is not, `replay.md`); the framing after it, or a snap where no shot changed, may be.
1. Measure the rig in Node first, no browser: `node tools/shot/cam-motion.mjs` (per-mode pose, speed-open, parked vs
   live) and `node tools/shot/cam-corners.mjs` (straight-vs-corner swing on five circuits). Neither has a `tv` mode:
   check the TV director on its own, in Node with `tests/unit/director.test.mjs` and live with
   `Director.live().status()` (`docs/DEBUG-HOOKS.md` camera table).
2. Read the target mode's `cut` in `mode-switch.js`; a 0 means a hard cut by design.
3. Live (parent, AGENTS.md rule 10): `__apex.race(id); __apex.go(); __apex.reset(frac, speed, 0, 42); __apex.camera("tv")`,
   then sample `__apex.camState()` each frame across the switch (`docs/DEBUG-HOOKS.md` for units).
4. `__apex.previewCam(mode, frac, speed, lat)` frames a mode at a track point without driving there.
5. Fixtures: `tests/unit/director.test.mjs` (cuts), `camera-ride.test.mjs` (rig math), `cam-avoid.test.mjs`.
Do not hide a jump with a compensating snap (see `game.md`).
