#!/usr/bin/env node
/**
 * @doc What do I have to run for THIS change? Maps changed files to `test:<group>` scripts and prints the command (`--staged`).
 * @section runner
 * pick-tests.mjs — "what do I actually have to run for THIS change?"
 *
 * Running the whole suite is ~40 minutes of SwiftShader; running nothing is how
 * a regression ships. The honest answer is in between and it is mechanical: a
 * changed file maps to the groups that exercise it. This prints those groups,
 * as commands you can paste.
 *
 *   node tools/ci/pick-tests.mjs                 # vs the merge-base with main
 *   node tools/ci/pick-tests.mjs --staged        # only what is staged
 *   node tools/ci/pick-tests.mjs --since HEAD~3
 *   node tools/ci/pick-tests.mjs js/car/parts.js js/ui/hud.js   # explicit paths
 *   node tools/ci/pick-tests.mjs --bg            # print only the remote-group.mjs commands (Bryce's opt-in to run)
 *   node tools/ci/pick-tests.mjs --json         # machine-readable, for CI
 *
 * `--json` exists because the human output is PROSE and a CI selector reading
 * it becomes a silent consumer of an unversioned format. Two of its lines are
 * live traps for an unanchored `test:<group>` grep: the zero-match message
 * names `test:tiny`, and the run lines name `tools/ci/remote-group.mjs <group>`.
 * The JSON shape is asserted by tests/unit/pick-tests.test.mjs, so it cannot drift
 * out from under a consumer the way the prose can.
 *
 * The rules below are deliberately COARSE and biased toward running too much.
 * A rule that is too narrow is a missed regression; a rule that is too wide
 * costs 10-40 MINUTES of serialized SwiftShader per extra browser group —
 * groups run one at a time on a four-core box, so "too wide" is measured in
 * wall-clock hours, not minutes. Resolve the tension at the RUN, not the
 * rule: when in doubt widen the rule, but cap what you actually execute
 * (AGENTS.md's verification policy: two browser groups per change, the rest
 * named as not-run) and prefer tools/ci/select-specs.mjs for a finer per-spec
 * cut when the group is much bigger than the change.
 *
 * `tests/unit/test-groups.test.mjs` asserts every group named here exists in
 * package.json, so a renamed script cannot leave a rule pointing at nothing.
 */
import { gitOut } from "../lib/git-run.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { changedPaths, noDeployBaseMessage, resolveDeployBase, untrackedPaths } from "../lib/changed-files.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// The branch `.github/workflows/pages.yml` deploys from — the repo's real trunk.
// tests/unit/pick-tests.test.mjs asserts this against pages.yml, so the two cannot
// drift apart silently the way a comment naming a branch would.
export const DEPLOY_BRANCH = "claude/f1-game-project-26h3ng";
/** BROWSER SPECS ROUTED BY PATH, A VM TWIN ON EVERY PR (#13678 item 4; orchestrator ruling #13675 c7850396304,
 *  follow-up ruling https://github.com/brycejmurrin/f1-game/pull/13818#issuecomment-7858150361). The spec's browser
 *  loop (401 s median) is selected only when the diff touches a path its geometry can come from; every other diff
 *  is covered by `twin` (same circuits, TOL, ladder, both planted controls and the named ground probes), which runs
 *  in its node group, and reported as such by select-specs (never dropped silently). tip-sweep.mjs counts a merge
 *  as covering `group` only when it touched `paths`, so the 2-hourly tip sweep (and its tip alarm) runs the browser
 *  loop on the tip after any merge that skipped it. Pure data; consumers: select-specs fit(), tip-sweep routeGroups. */
export const PATH_ROUTED_SPECS = Object.freeze({
  "tests/specs/terrain-over-road.spec.js": Object.freeze({
    group: "circuits",
    twin: "tests/unit/terrain-over-road-fleet.test.mjs",
    // Track engine and circuit data; the groundY / trackGeometry hooks it reads; the injected scan and the
    // spec's own helpers (its roster and crossover set).
    paths: /^(js\/track\/|js\/circuits\/|js\/agent\/apex-track\.js$|tools\/lib\/over-road-scan\.cjs$|tools\/lib\/track-build-vm\.cjs$|tests\/helpers\/(track-helpers|circuit-crossovers)\.js$|tests\/specs\/terrain-over-road\.spec\.js$)/,
  }),
});
/** True when `files` reach the spec's browser loop (not a PATH_ROUTED spec: always true). */
export const pathRoutes = (spec, files) => {
  const e = PATH_ROUTED_SPECS[spec];
  return !e || (files || []).some((f) => e.paths.test(f));
};

/* [matcher, groups, why] — matcher is a RegExp over the repo-relative path.
   Every rule that matches contributes its groups; the union is what runs.
   RULES = ALWAYS_RULES ++ SPECIFIC_RULES (below). */
// ── always ──────────────────────────────────────────────────────────────
// The two blanket catch-alls: every source edit boots the page and runs the
// structural suite. blanketOnly() measures what ONLY these reach, so they are
// their own list rather than "rows 0–1 of RULES" (#7253 P3a).
export const ALWAYS_RULES = [
  [/^(js|css)\//, ["tiny"], "any source edit: does the page still boot"],
  [/^(js|css|index\.html|version\.json)/, ["tooling-fast"],
   "load order, docs integrity, api contracts — ~2 min at three files at a time, catches the structural slips"],
];
export const SPECIFIC_RULES = [
  [/^tests\/unit\/render-final-contracts\.test\.mjs$/, ["tooling-fast"], "renderer ownership, post health, material detail and particle residency contracts"],
  [/^plugins\/f1-dev-tools\//, ["tooling-fast"], "F1 Dev Tools helpers and package routing — f1-dev-tools.test.mjs"],
  [/^design-preview\/concept-bodies\/build-gallery\.mjs$/, ["tooling-fast"],
   "concept-bodies gallery HTML generator (#13089); concept-bodies contracts in f1-dev-tools.test.mjs"],
  // ── renderer ────────────────────────────────────────────────────────────
  // NOT "visual" — tests/manual/tracks-visual.spec.js is PARKED. It has no
  // committed golden baselines and self-skips all 40 circuits, so the group
  // reports `= run passed (40/40 done, 0 failed)` at 0.0 s per test while
  // asserting nothing. Recommending it here made that vacuous green look like
  // renderer verification: measured 2026-08-14, a chunked-draw change was very
  // nearly signed off on it. The spec's own header states the principle — "a
  // gate that cannot pass is worse than no gate: it trains everyone to ignore
  // the group" — and being RECOMMENDED as a gate is how it kept getting run.
  // tests/unit/pick-tests.test.mjs holds this to the baselines actually being
  // absent, so generating them re-opens the question instead of leaving a
  // stale exclusion behind.
  [/^js\/render\/(glx\/|gfx)/, ["gfx"], "the shipped WebGL2 path and its GLSL leaves"],
  [/^js\/render\/webgpu\//, ["gfx"], "WGX is feature-detected; GLX must still boot"],
  [/^js\/render\/three\//, ["gfx"], "the three.js backend has its own probe spec"],
  [/^js\/render\/shared\//, ["hooks", "gfx"], "the baked-pack loader, glTF and the lamp chunks every backend shares"],
  // gfx: glx-fallback.spec.js is the chooser's own browser proof (no adapter, a TLX create() that fails: GLX laps, #7045).
  [/^js\/render\/renderer-boot\.js$/, ["tiny", "hooks", "gfx"], "backend selection, canary and fallback orchestration"],

  // ── track engine + circuit data ─────────────────────────────────────────
  [/^js\/track\/scenery/, ["circuits", "sweeps"], "prop placement and the full-fleet clip audits"],
  // `scenery` belongs here and was MISSING, found by tools/ci/select-recall.mjs
  // replaying real regressions: buildProps (street barriers, treelines, the
  // instance() emitters) lives in js/track/scenery/build-props.js (peeled from
  // tracks.js); BOTH scenery defects fixed on 2026-08-08 — the vegas barrier
  // over the racing line and the buenos_aires cross-segment tree — were changes
  // to THIS band caught by props-over-road/terrain-over-road, which lived only
  // in `test:scenery` (now `test:circuits`).
  // Routing it to circuit+physics+sweeps+foundation ran everything except the
  // two specs that actually report the class of bug the file produces.
  [/^js\/track\/core\/space\.js/, ["physics-core"], "world<->track projection (tests/unit/track-project-hints.test.mjs)"],
  [/^js\/track\/build-(client|worker)\.js/, ["sweeps"], "the build Worker (apex26.buildWorker): build-worker.test.mjs replays it byte-identically"],
  [/^js\/workers\//, ["tooling"], "bitmap-decode worker + client (tests/unit/bitmap-decode-worker.test.mjs)"],
  [/^js\/track\/(core\/|tracks\.js)/,
   ["circuits", "physics-core", "sweeps"],
   "road geometry reaches walls, elevation, physics, every circuit's foundation — TrackBuildProps is scenery/build-props.js"],
  // Generated by tools/gen/bake-elevation.mjs, but geometry all the same: it
  // supplies the road's Y for every circuit it names, so an edit re-shapes
  // those road surfaces and everything standing on them. Same blast radius as
  // tracks.js, hence the same three groups.
  [/^js\/track\/circuit-elevations\.js/,
   ["circuits", "physics-core", "sweeps"],
   "surveyed road elevation: re-shapes the road surface of every circuit listed in it"],
  [/^js\/circuits\/.*\.js$/, ["circuits"], "a circuit def: walls, its scenery callback, and its own foundation spec (not the dir's CLAUDE.md)"],
  // The track designer: its def factory parity and registry tests are Node-only
  // and run in the edit loop; the screen's browser spec (PR4) joins `modes`.
  [/^js\/editor\//, ["tooling-fast", "modes"], "the custom track designer: its unit tests (tooling-fast) and tests/specs/track-designer.spec.js (modes)"],

  // ── DIRECTORY rules (Phase 2b) ──────────────────────────────────────────
  // js/game/ dissolved into domain directories in the 2026-09-03 move window,
  // so a rule names a DIRECTORY rather than an alternation of filenames: a new
  // file in js/ui/ is routed the day it lands instead of the day someone
  // remembers to extend a regex. The blanket-route count in
  // tests/data/ratchets.json is what catches a file no rule names.
  [/^learn\//, ["ui", "service-worker"], "the Learn lesson UI and offline asset loading"],
  [/^js\/learn-drills\//, ["ui"], "LEARN's on-track drills (thumb-drill.js): tests/unit/thumb-drill.test.mjs and the learn specs"],
  [/^js\/overlay\//, ["state-unit"], "stream overlay frame schema and transform-only DOM painter"],
  [/^tools\/lib\/game-vm\.cjs/, ["game-vm"], "the Node VM game harness and its parity test"],
  [/^tools\/lib\/vm-debug-preload\.cjs/, ["tooling-fast"], "opt-in vm filename rewrite; vm-debug-preload.test.mjs"],
  [/^tools\/check\/determinism-bisect\.mjs/, ["tooling-fast"], "per-step state-hash first-divergence finder; determinism-bisect.test.mjs"],
  [/^tools\/ci\/debug-unit\.mjs/, ["tooling-fast"], "npm run debug:unit wrapper for the vm-debug preload"],
  [/^tools\/lighting\/slider-effect\.mjs/, ["node-slow"], "slider-effect.test.mjs spawns this tool per test"],

  // ── car ─────────────────────────────────────────────────────────────────
  [/^js\/car\/parts\.js/, ["car", "sweeps-parts"], "the catalog, budgets, recipes and their physics; sweeps-parts is the option-resolution census (~70 s across four worker threads)"],
  [/^js\/car\/(car3d|liveries|liverytex|crest-paths)\.js/, ["car", "node-slow"], "car mesh + livery specs; node-slow rasterises every livery and crest"],
  // The legends table is FACT (a sourced record) plus a formula derived from
  // it, and tests/unit/legends.test.mjs is the only thing checking the two
  // still agree. Without this rule, editing the record selects the boot and
  // structural groups — neither of which reads a single one of its numbers.
  [/^js\/data\/legends\.js/, ["guards"], "the sourced record and the ratings derived from it must stay consistent"],
  [/^js\/data\/teams\.js/, ["car", "modes"], "the grid feeds season and career"],
  [/^js\/car\/ghost\.js/, ["modes"], "time-trial ghost"],
  // GhostShare.decode is an untrusted-input door (#ghost= / pasted APXG1); the
  // seeded fuzz that hammers it lives in net-unit (with the other paste/packet
  // codecs) as well as tooling-fast.
  [/^js\/car\/ghost-share\.js/, ["car", "net-unit"], "fuzz-untrusted-inputs + ghost-share unit"],
  [/^js\/car\//, ["car"], "the car's mesh, livery and parts"],
  [/^js\/garage\/pit-signs\.js/, ["circuits", "sweeps"], "the pit bay signs' atlas + decal: pit-signs.spec.js rides in test:circuits, pit-signs.test.mjs in test:sweeps"],
  [/^js\/garage\//, ["car", "ui"], "the garage bay: the studio scene and the setup sheet the menu specs click through"],
  // car-studio/ is ES-module code the garage imports at runtime: the F2/F3/GT models, the CAR MODEL row in
  // Race Settings and its unit tests (car-studio*.test.mjs, tooling-fast); unclaimed before #13203.
  [/^car-studio\//, ["tooling-fast", "car", "ui"], "the class car models and the CAR MODEL picker the garage and Race Settings import"],

  // ── the loop and the driving model ──────────────────────────────────────
  // js/game.js IS the physics — the bicycle model, the friction ellipse, the
  // aero trade and the longitudinal integrator all live in it. Since the
  // 2026-09 regroup the blast radius is four browser groups (physics-core,
  // collisions, hooks, circuits). It was THREE until 2026-09-09, when the
  // `driving` union was split: at 16 spec files it held 57 % of its tests in
  // its four SLOWEST files, so Playwright's by-file --shard could hand one
  // runner collision-ai-fixes + aero-zones (46 slow tests) and another the
  // physics files (7 fast ones). Adding shards cannot fix an imbalance;
  // splitting the group can. See docs/TESTING.md.
  // AGENTS.md still caps a change at TWO browser groups — run the two most
  // specific and name the rest as not-run.
  [/^js\/game\.js/, ["physics-core", "collisions", "hooks", "circuits"], "the loop: physics, AI, race logic"],
  [/^js\/physics\/consts\.js/, ["physics-core", "collisions", "hooks", "circuits"], "the driving model's immutable numbers — same blast radius as game.js"],
  [/^js\/physics\/brake-cue\.js/, ["input", "steering-unit"], "pulse-rate CUE math + the steering sheet that hosts it"],
  [/^js\/physics\/grip-steer\.js/, ["input", "steering-unit"], "own-state grip-steer cap + the steering sheet that hosts it"],
  [/^js\/audio\/driving-cues\.js/, ["steering-unit", "audio-unit"], "assist-gated braking tone + L/R corner calls"],
  [/^js\/physics\/body-attitude\.js/, ["ui"], "a visual-only layer"],
  // `sweeps` because debris-world's hazard query projects bodies back onto the
  // centreline, and debris-hazard-hint.test.mjs is the circuit-rebuilding sweep
  // that checks that projection.
  [/^js\/physics\/incident-sim\.js/, ["collisions", "sweeps"], "the Rapier takeover is a CONTACT model"],
  [/^js\/physics\/debris-(?:world|pools)\.js/, ["physics-core", "sweeps"], "debris.spec.js rides in test:physics-core"],
  [/^js\/physics\/tyre-model\.js/, ["physics-core"], "the wear model feeds the grip seam — pit-lane.spec.js and the characterization ride in test:physics-core"],
  [/^js\/physics\/wheel-state\.js/, ["physics-core"], "opt-in torque-balanced κ — characterization OFF must stay baseline; ON is documented"],
  [/^js\/physics\/player-forces\.js/, ["physics-core"], "human combined-slip / Fy / yaw; wheel-state hook when enabled"],
  [/^js\/physics\/drive-tune\.js/, ["physics-core", "steering-unit"], "live driving-feel bag (grip, yaw, steer feel)"],
  [/^js\/race\/pit-lane\.js/, ["physics-core", "game-vm"], "pit-lane.spec.js rides in test:physics-core; the commitment's VM twin (pit-lane-vm) in test:game-vm"],
  [/^js\/physics\/(active-aero|aero)/, ["aero"], "the aero model — active-aero + aero-zones specs"],
  // CONTACT AND AI (test audit T10, 2026-10-05): these routed to physics-core
  // alone, never to the group whose subject they are — collisions-deep.spec.js
  // drives AiDrive, and car/wall contact is what `collisions` asserts. Its
  // specs are VM-twinned, so `game-vm` names where they actually run on CI.
  [/^js\/physics\/(collide|contact-geometry|wall-clamp|ai-drive|ai-start|ai-band|ai-corridor)\.js/, ["collisions", "game-vm"],
   "car/wall contact and the AI driver: collisions-deep.spec.js and the collision VM twins"],
  [/^js\/physics\//, ["physics-core"], "the driving model and what feeds it"],
  [/^js\/race\/race-control\.js/, ["physics-core"], "race-control.spec.js rides in test:physics-core"],
  [/^js\/race\//, ["modes", "state-unit"], "session model: quali, reliability, race control"],

  // ── modes and their screens ─────────────────────────────────────────────
  // `ui` on the season files because the SETUP screen is DOM the menu specs
  // click through; `modes` is season+career+TT+quali.
  // career-ui / career-backup: modes alone is not enough — career.spec.js
  // declares over the selected-gate budget, so select-specs' SOURCE_AFFECTED
  // elevates it to oversize when these two change (PR #611 shipped green
  // without it). Keep this rule so pick-tests names the reason.
  [/^js\/career\/(career-ui|career-backup)\.js/, ["modes", "state-unit"],
   "career.spec.js — SOURCE_AFFECTED in select-specs elevates it past overBudget"],
  [/^js\/career\/season-(cal|ui)\.js/, ["modes", "ui", "state-unit"], "calendar + weekend format"],
  [/^js\/career\//, ["modes", "state-unit"], ""],

  // ── presentation ────────────────────────────────────────────────────────
  [/^js\/lighting\//, ["gfx"], ""],
  [/^js\/camera\/photo-cam\.js/, ["ui"], "a visual-only layer"],
  [/^js\/camera\/cockpit-opts\.js/, ["ui"], "DOM screens"],
  [/^js\/camera\//, ["input"], "camera vantage, offsets and mode switching"],
  [/^js\/audio\/audio-session-policy\.js$/, ["audio-unit"], "iOS session type policy for mix-with-other-apps"],
  [/^js\/audio\/spotify\.js/, ["ui", "audio-unit", "lifecycle-unit"], "token refresh races + browser integration"],
  [/^js\/audio\/battle-earcon\.js$/, ["audio-unit"], "finite battle motifs: selection, readiness and cancellation in its own unit suite"],
  [/^js\/audio\/radio-voice\.js/, ["audio-unit", "ui"], "the spoken radio: its own policy suite, and the mixer panel that toggles it"],
  [/^js\/audio\/voice-pack\.js/, ["audio-unit"], "the recorded radio voice: its composer, pack coverage and the RadioVoice hand-off"],
  [/^js\/audio\/announcer\.js/, ["audio-unit", "ui"], "the pre-race announcer: its own script+voice suite, and the loading screen and settings sheet that drive it"],
  [/^js\/audio\/panel\.js/, ["ui"], "mixer panel: audio behaviour + menu DOM"],
  [/^js\/audio\/rivals\.js/, ["audio-unit"], "rival-audio.test.mjs and the pass-by voice pool"],
  [/^js\/audio\/crowd\.js/, ["audio-unit"], "trackside crowd ambience bed + silence gates"],
  [/^js\/audio\/engine\.js/, ["audio-unit", "ui"], "GameAudio init, OfflineAudioContext pitch/layer spec, rival pass-by pool"],
  [/^js\/audio\/ers-layer\.js/, ["audio-unit"], "MGU-K electric deploy/harvest + overtake/boost cue"],
  // The catch-all skips the five files whose own rule above says audio-unit only (#7474): rules UNION, so
  // without this lookahead each still pulled the ui browser group (~423 s selected per audio-only PR).
  // lifecycle-unit reads music-lib, panel and radio-voice, none of these five.
  [/^js\/audio\/(?!(?:battle-earcon|voice-pack|rivals|crowd|ers-layer|audio-session-policy)\.js$)/, ["ui", "lifecycle-unit"], ""],
  [/^js\/perf\/(phone-recorder|soak-run)\.js/, ["phone-recorder"], "PHONE TEST recorder + AUTO SOAK (#1633)"],
  // Post-flag ceremony + finish journeys (#1584 slice 5 / #4071); FLOW.md and USAGE-PATHS.md folded into
  // ARCHITECTURE-MAP.md on 2026-11-03 (D-001 §4.9).
  [/^docs\/ARCHITECTURE-MAP\.md$/, ["results-flow"], "post-flag ceremony, ResultsCam finish table and the R11–R13 finish journeys"],
  [/^tests\/specs\/results-flow\.spec\.js$/, ["results-flow"], "ceremony browser gate"],
  [/^js\/race\/(cooldown-lap|parc-ferme|ceremony)\.js$/, ["results-flow"], "ceremony phase modules (slices 1–4)"],
  [/^js\/perf\/(metrics-overlay|race-entry-profile)\.js/, ["perf-frametime", "ui"], "frametime bench seam + metrics overlay"],
  [/^js\/perf\/governor\.js/, ["hooks", "modes", "state-unit"], ""],
  [/^tests\/specs\/perf-frametime\.spec\.js/, ["perf-frametime"], "SwiftShader frame-time regression lane (soft by default)"],
  [/^tests\/helpers\/perf-frametime\.mjs/, ["perf-frametime", "tooling-fast"], "frametime baseline compare math"],
  [/^tools\/perf\/session-budgets\.mjs|^tests\/helpers\/perf-session\.mjs/, ["perf-session", "tooling-fast"], "session hang ceilings and the software-GL session spec"],
  [/^tests\/data\/perf-frametime-baseline\.json/, ["perf-frametime"], "committed frametime baseline — regen via APEX_UPDATE_BASELINE"],
  [/^js\/perf\//, ["ui"], "the quality preset, renderer picker and the overlays — DOM screens"],
  [/^js\/input\//, ["input"], ""],
  [/^js\/input\/controller-profiles\.js$/, ["steering-unit"], "controller-profiles.test.mjs — per-device maps, legacy migration and input-owner release"],
  // PHONE AS CONTROLLER: its node suite (phone-pad.test.mjs) is in steering-unit,
  // and the roll math it shares with input.js is asserted there too.
  [/^js\/input\/(phone-pad(?:-codec|-page)?|pedal-travel|tilt-roll)\.js/, ["steering-unit"], "phone-pad.test.mjs — the wire, the roll math and the remote source over loopback"],
  // WebXR Phase 0: seated-rig math + controller remoteSample mapping + session
  // lifecycle. Pure Node suite (xr-phase0.test.mjs) in steering-unit / tooling-fast;
  // the optional iwer Playwright smoke is test:xr (not selected by path alone).
  [/^js\/xr\//, ["steering-unit", "tooling-fast"], "xr-phase0.test.mjs — rig compose, input map, sessionInit, vendored XR addons"],
  // WebKit iPhone-path proxy (#2705): opt-in project `webkit` (`npm run test:webkit`,
  // a macOS host; its never-run webkit-leg.yml was deleted 2026-10-27). Local Linux
  // cannot install WebKit host libs here; structural guards cover the config.
  [/^tests\/specs\/webkit-boot\.spec\.js$/, ["webkit", "tooling-fast"], "WebKit boot probe (project=webkit only)"],
  [/^js\/share\//, ["state-unit"], "share-card data/layout/painter and Daily Challenge delivery hook"],
  [/^js\/ui\/scale\.js/, ["ui"], "ui-scale.spec.js"],
  [/^js\/ui\/dock-layout\.js/, ["steering-unit", "ui"], "dock-layout.test.mjs + ui-button-touch reposition"],
  [/^js\/ui\/css-zoom\.js/, ["steering-unit", "ui"], "css-zoom.test.mjs (local-rect fallback) + the UI-scale menu specs"],
  [/^js\/ui\/hud-arrange\.js/, ["steering-unit", "ui"], "hud-arrange.test.mjs (pure drag / pinch / clash maths) + the pause-card editor"],
  [/^js\/ui\/share-code\.js/, ["steering-unit", "ui"], "share-code.test.mjs — APXS/APXL/APXD + Continue lastSession"],
  [/^js\/social\//, ["steering-unit", "ui"], "paddock-mini-league.test.mjs — invite links, result codes, standings"],
  [/^js\/ui\/visual-shift-cues\.js/, ["steering-unit", "ui"], "visual-shift-cues.test.mjs — peripheral shift/kerb edge cues"],
  [/^js\/ui\/update-check\.js$/, ["service-worker", "ui"], "UpdateCheck: service-worker.test.mjs + sw-update-machine.test.mjs drive it"],
  [/^js\/ui\//, ["ui"], "DOM screens"],
  [/^js\/fx\//, ["ui"], "visual-only layers"],

  // ── A FILE'S OWN UNIT TEST, where the generic rule above does not reach it ──
  // Each of these has a same-named suite that lives in a group the broader rule
  // never selects, so editing the source ran everything EXCEPT the test written
  // to guard it. `js/ui/driving-line-opts.js` is the one that proved it: it
  // matches "js/ui/ -> ui", its suite is in `sweeps`, and a rename of the store
  // key it owns went green locally and red in CI on that very suite.
  // tests/unit/pick-tests.test.mjs holds the invariant, so a thirteenth cannot
  // appear in silence — these twelve are what it measured.
  [/^js\/race\/race-settings\.js/, ["game-vm"], "race-settings-vm.test.mjs"],
  [/^js\/ui\/editor-workspace\.js$/, ["steering-unit", "ui"], "editor-workspace.test.mjs — tuner furniture and return lifecycle"],
  [/^js\/ui\/settings-tabs\.js/, ["steering-unit", "ui"], "settings-tabs.test.mjs (the page stack + LAZY_AUDIO gate); ui for the menu specs"],
  [/^js\/career\/custom-team\.js/, ["car"], "custom-team.spec.js"],
  [/^js\/car\/helmets\.js/, ["garage-unit"], "helmets.test.mjs"],
  [/^js\/car\/car-shade\.js/, ["garage-unit"], "car-shade.test.mjs"],
  [/^js\/car\/car-materials\.js/, ["garage-unit"], "car-materials.test.mjs"],
  [/^js\/car\/car-material-shade\.js/, ["garage-unit"], "car-materials.test.mjs"],
  [/^js\/garage\/setup-tune\.js/, ["garage-unit"], "setup-tune.test.mjs"],
  [/^js\/render\/shared\/driving-line\.js/, ["sweeps"], "driving-line.test.mjs"],
  [/^js\/ui\/driving-line-opts\.js/, ["sweeps"], "driving-line-opts.test.mjs"],
  [/^js\/ui\/post-fx-opts\.js/, ["state-unit"], "post-fx-opts.test.mjs + debris-opts.test.mjs (PostFxOpts.debris)"],
  [/^js\/ui\/appearance-opts\.js/, ["state-unit"], "appearance-opts.test.mjs"],
  [/^js\/ui\/a11y-opts\.js/, ["state-unit"], "a11y-opts.test.mjs"],
  [/^js\/ui\/hud-elements\.js/, ["state-unit", "ui"], "hud-elements.test.mjs"],
  [/^js\/ui\/hud-(relative|strategy|inputs|rel-energy)\.js/, ["state-unit", "ui"], "hud-relative / hud-strategy / hud-inputs / hud-rel-energy .test.mjs"],
  [/^js\/ui\/hud-tyres\.js/, ["state-unit", "ui"], "hud-tyres.test.mjs"],
  [/^js\/ui\/hud-readouts\.js/, ["state-unit", "ui"], "hud-readouts.test.mjs"],
  [/^js\/ui\/title-fx\.js/, ["state-unit"], "title-fx.test.mjs"],
  [/^js\/ui\/title-layout\.js/, ["state-unit"], "title-layout.test.mjs"],
  [/^js\/ui\/pause-opts\.js/, ["state-unit"], "pause-opts.test.mjs"],
  [/^js\/ui\/screen-looks\.js/, ["state-unit"], "screen-looks.test.mjs (also run title-layout + pause-opts: both peek through it)"],
  [/^js\/ui\/look-avail\.js/, ["state-unit"], "screen-looks.test.mjs (VM-loads look-avail.js beside screen-looks.js)"],
  [/^js\/ui\/layout-presets\.js/, ["state-unit"], "layout-presets.test.mjs (VM-loads screen-looks, pause-opts and title-layout too)"],
  [/^js\/ui\/track-maps\.js/, ["hooks", "circuits"], "map-hooks.spec.js reads __apex.mapPts; the layout metadata is per circuit"],
  // The SHIPPED default for any preference. Its own suite is settings-defaults
  // .test.mjs in steering-unit, but the file reaches further than that: it
  // outranks the call-site literal for every key it names, and some of those
  // keys are the driving model. It briefly carried steerRate, tiltDeg,
  // adaptiveButtons and pace, and that moved every scenario in the
  // characterization baseline — trail-brake rotation went from -0.628 rad of
  // yaw to exactly zero. They were dropped, so the file is handling-neutral
  // TODAY; physics-core stays on the rule because the next key added could put
  // them back, and this is the gate that noticed the first time.
  [/^js\/data\/settings-defaults\.js/, ["steering-unit", "physics-core"],
   "settings-defaults.test.mjs, plus the driving model: a steering default moves the characterization baseline"],
  // Shipped GARAGE defaults (parts / liveries / team). Same miss-path as
  // settings-defaults; the default team's parts kit moves the characterization
  // baseline the same way a steering default would.
  [/^js\/data\/garage-defaults\.js/, ["steering-unit", "physics-core"],
   "garage-defaults.test.mjs; game-vm and physics-characterization pin factory McLaren so the baseline does not follow the garage"],
  [/^js\/ui\/key-binds\.js/, ["steering-unit"], "key-binds.test.mjs"],
  [/^js\/ui\/onboard\.js/, ["steering-unit"], "onboard.test.mjs"],
  [/^js\/ui\/settings-export\.js/, ["steering-unit"], "settings-export.test.mjs"],
  [/^js\/ui\/visual-shift-cues\.js$/, ["steering-unit", "ui"], "visual-shift-cues.test.mjs — rumble edge mapping, defaults and reduced motion"],

  // ── core and the agent surface ──────────────────────────────────────────
  [/^js\/agent\/apex-gpu-capture/, ["hooks", "agent-contract"], "Spector/webgl-lint GPU capture toggle (#2964); gpu-capture.spec.js"],
  [/^js\/agent\//, ["hooks", "agent-contract"], "the __apex contract and the agent view"],
  [/^js\/render\/webgpu\/wgx-debug-labels\.js$/, ["gfx", "tooling-fast"], "WGX GPU object labels + pass debug groups; wgx-labels.test.mjs"],
  [/^js\/core\/store\.js/, ["hooks", "modes", "state-unit"], ""],
  [/^js\/core\/log\.js/, ["hooks", "tooling-fast"], "every module logs through it"],
  [/^js\/core\/native/, ["mobile-unit", "hooks"], "Native detect + NativeDownload; test:mobile-unit"],
  [/^js\/core\//, ["hooks"], "the shared floor every module stands on"],
  [/^mobile\//, ["mobile-unit"], "Capacitor Android project + sync-web; test:mobile-unit"],

  // ── the rest ────────────────────────────────────────────────────────────
  [/^js\/net\/scan\.js/, ["lifecycle-unit"], "camera cancellation is an async ownership boundary"],
  [/^js\/net\//, ["net-unit", "net"], "wire logic first (node only, no browser), then the browser session"],
  [/^vendor\/trystero-[^/]+\//, ["net-unit"], "vendored action framing, payload bounds and peer cleanup — net-trystero-api.test.mjs"],
  // The real-race suites live in state-unit: real-race, -script, -tab-no-race and
  // -tab-gap-refresh all load script, fetch and tab (tests/helpers/eval-real-race.mjs).
  // The directory rule below names hooks and lifecycle-unit, which do not run them.
  [/^js\/data\/real-race-(?:script|fetch|tab)\.js$/, ["state-unit"], "real-race*.test.mjs — the OpenF1 script builder, fetch and tab"],
  [/^js\/data\/real-race-[\w-]+\.js$/, ["modes"], "WATCH & DRIVE: real-race.spec.js (modes) is its browser proof"],
  [/^js\/data\//, ["hooks", "lifecycle-unit"], "the hook contracts (data-lifecycle + telemetry-compare ride test:hooks) and the async-lifecycle twins"],
  [/^sw\.js|^manifest\.json/, ["service-worker"], ""],
  // #7473 G4 (#8013 m3): the worker itself also runs its two browser groups (stalled-install repair, offline walk).
  [/^sw\.js$/, ["stall-reload-sw", "offline-precache"], "the real worker: stalled-install repair and the offline precache walk"],
  [/^worker\//, ["net-unit"], "the rendezvous Durable Object"],
  // menus.css and index.html carry the menu chrome and the #title-car art, and
  // menu-baseline.spec.js's six blessed PNGs are the ONLY thing that looks at
  // either. Without baseline here a type-metric or art change ships unseen:
  // that is incident 2026-09-16, where an 8 -> 9 px garage tab label went red
  // on the deploy branch and blocked five consecutive Pages runs.
  // carsetup/tokens/select/components.css paint the same blessed screens (the
  // garage panel, the global type and colour tokens, the picker, the shared
  // .screen/.sheet/.pane primitives every menu is built from), so they ride along.
  // menu-destinations.css restyles the title's doors (its coarse-pointer rules), on the same blessed title PNGs (#13163 m1).
  [/^css\/(menus|menu-destinations|carsetup|tokens|select|components)\.css/, ["ui", "baseline"], "the menu chrome: only the blessed PNGs in menu-baseline.spec.js see it"],
  // career.css owns #cr-left / #cr-right; phone overflow is pinned in career-hub
  // (modes), not only the generic ui screenshot group.
  [/^css\/career\.css$/, ["modes", "ui"], "career sheet: #cr-left phone overflow + hub still fit"],
  [/^css\//, ["ui"], "layout regressions are screenshot-visible only"],
  [/^js\/race\/setup-trial-session\.js$/, ["garage-unit"], "fresh solo setup-trial ownership and starting conditions"],
  [/^js\/ui\/touch-button-settings\.js$/, ["input", "steering-unit"], "per-button profiles in Controls and on the standalone wheel"],
  [/^js\/ui\/settings-search\.js$/, ["steering-unit"], "settings search ownership and focus regressions"],
  [/^js\/ui\/setting-deps\.js$/, ["steering-unit"], "settings grey-out dependency map: every rule greys with a reason"],
  // Two rules, because "script tags + DOM shell" is LOAD-BEARING: it is one of
  // select-specs' BOOT_FALLBACK_REASONS, the strings that let node-plan.mjs
  // drop the boot group from the VM plan when only a blanket rule named it
  // (select() keeps the group for the browser gate since round-3 8-F2).
  // Rewording it to mention the art would put vm-page — logging.spec.js's VM
  // twin — back into every source edit's node plan.
  [/^index\.html/, ["baseline"], "the #title-car art the baseline PNGs pixel-compare"],
  // index.html IS the precached shell: sw.js installs from the tags it names and its inline boot guard
  // (version check, broken-install repair) has unit coverage only in the service-worker group (#1704).
  [/^index\.html/, ["service-worker"], "the precached shell: the SW's install list and the boot guard's repair"],
  [/^(index|cockpit-view)\.html/, ["tiny", "ui"], "script tags + DOM shell"],
  [/^tools\/manifest\.cjs/, ["tooling-fast"], "load order is asserted against index.html"],
  [/^locales\//, ["tooling-fast"], "locale JSON: i18n-lint (unknown keys, placeholders, CLDR plurals)"],
  [/^tools\/check\/i18n-lint\.mjs$/, ["tooling-fast"], "i18n-lint.test.mjs — contribution lint + migrated-file guard"],
  [/^tools\//, ["tooling-fast"], "the tools index and every tool contract live in the tooling suite"],
  [/^assets\//, ["hooks"], "the baked pack loader"],
  [/^tests\//, ["audit"], "every test file must belong to a topical group"],
  [/^types\//, ["tooling-fast"], "the authored .d.ts contracts are checked by game-ctx-surface"],
  [/^desktop\//, ["desktop-unit", "tooling-fast"], "electron-builder config, identity, notices, version"],
  [/^(AGENTS|CLAUDE|README)\.md$|^docs\/|^\.claude\/(skills|agents|rules)\/|^\.agents\/skills\//, ["tooling-fast"], "docs integrity is a real test"],
  [/^package\.json$/, ["tooling-fast"], "gen scripts and test:* entries — tooling-fast + gen:check"],

  // ── vendored libraries, standalone pages, agent config ──────────────────
  // These lived in select-specs' EXTRA_ROUTES (audit W31 row 2), applied by its
  // pickAll() only, so pick() — this CLI, node-plan and select-recall — said
  // nothing for them while CI routed them. ONE router now (#7253 P3a).
  [/^vendor\/(three-[^/]+|three-patches)\//, ["tiny", "gfx"], "three.js: the shipped default renderer (TLX) boots on it"],
  [/^vendor\/rapier-[^/]+\//, ["physics-core", "collisions"], "Rapier: the debris world and the incident takeover"],
  [/^vendor\/(trystero-[^/]+|jsqr-[^/]+)\//, ["net"], "multiplayer signalling and the QR room-code scan"],
  [/^vendor\/gpu-capture\//, ["hooks"], "the GPU capture toggle (gpu-capture.spec.js)"],
  [/^vendor\//, ["tiny"], "a vendored script the page may load"],
  [/^controller\.html$/, ["tiny", "input"], "the phone-as-controller page"],
  [/^js\/overlay\//, ["modes", "state-unit"], "the same-browser overlay bridge (overlay-live.spec.js)"],
  [/^overlay\.html$/, ["modes"], "the stream overlay page (overlay-live.spec.js)"],
  [/^cockpit-view\.html$/, ["tiny", "ui"], "the cockpit-view page"],
  [/^bench\.html$/, ["perf-frametime"], "the benchmark page (perf-frametime.spec.js)"],
  // Executable agent config (change-kind: not prose): its suites are node
  // guards, so no browser group; claimed, so the diff is not "unmatched".
  [/^\.(claude|cursor|codex|agents)\/|^\.githooks\//, ["guards"], "agent hooks and config: the guard suites exec them"],
];
export const RULES = [...ALWAYS_RULES, ...SPECIFIC_RULES];

/* CI STEPS that are no `test:<group>` script: [matcher, step, why]. ci.yml's `select` job runs
   `pick-tests --json` and starts the step's job when `steps` names it, so this list is the one router
   for them too (tests/unit/pick-tests.test.mjs pins each route and the ci.yml wiring).
   rtc-e2e (#13163 m3): `npm run rtc:e2e`, two Chromium pages completing a REAL RTCPeerConnection on
   127.0.0.1. The net-unit suites run over the loopback transport (no SDP) and multiplayer-lobby.spec.js
   swaps in a fake transport, so only this proves an offer/answer, ICE and both DataChannels open. */
export const STEP_RULES = [
  [/^js\/net\/|^tools\/net\/rtc-e2e[\w-]*\.mjs$|^tests\/specs\/multiplayer-lobby\.spec\.js$/, "rtc-e2e",
   "a real WebRTC handshake between two pages: only rtc:e2e completes an RTCPeerConnection"],
];
/** The CI steps (STEP_RULES) `files` select: [{ step, because }], sorted by step. */
export function pickSteps(files) {
  const steps = new Map();
  for (const f of files) for (const [re, step, why] of STEP_RULES) if (re.test(f) && !steps.has(step)) steps.set(step, why);
  return [...steps].sort(([a], [b]) => a.localeCompare(b)).map(([step, because]) => ({ step, because }));
}

/** Manifest files that ONLY the two blanket rules (tiny / tooling-fast) reach:
 *  no rule names them or their directory, so an edit there is told "boot the
 *  page" and nothing topical. Ratcheted by COUNT in tests/data/ratchets.json
 *  (`blanketOnlyRoutes` on this file) rather than as a frozen path list — the
 *  Phase 2b window moves 91 files, and a list keyed on paths would need a hand
 *  edit per move while saying nothing a count does not. The count may shrink
 *  (a file gains a rule) and must not grow (a new or MOVED file that fell off
 *  every specific rule is exactly the regression a tree move causes); the
 *  guard prints the live list so the offender names itself.
 *  The two "always" rules are excluded on purpose. */
export function blanketOnly(manifest = createRequire(import.meta.url)("../manifest.cjs")) {
  const specific = SPECIFIC_RULES;
  const files = [
    ...manifest.FULL, ...Object.values(manifest.DEFERRED).flat(), ...manifest.LAZY_AGENT,
    ...manifest.LAZY_RACE, ...manifest.LAZY_SCENERY, ...manifest.LAZY_DATA, ...manifest.LAZY_NET,
    ...(manifest.LAZY_EDITOR || []), ...(manifest.LAZY_XR || []), ...(manifest.LAZY_CAM_EDITOR || []),
    ...(manifest.LAZY_CAREER_UI || []), ...(manifest.LAZY_CAREER || []), ...(manifest.LAZY_UI_PRESETS || []), ...(manifest.LAZY_SAVES_DATA || []), ...(manifest.LAZY_GARAGE_SETUP || []), ...(manifest.LAZY_RESULTS_SHEET || []), ...(manifest.LAZY_GFX_HI || []), ...(manifest.LAZY_PACK_DECODE || []), ...(manifest.LAZY_DECAL_CACHE || []),
    ...(manifest.LAZY_PERF || []),
    ...(manifest.LAZY_REAL_RACE || []),
    ...(manifest.LAZY_LEARN || []), ...(manifest.LAZY_DRILL_FORK || []), ...(manifest.LAZY_DEBRIS || []),
  ];
  return files.filter((f) => !specific.some(([re]) => re.test(f)));
}

/* A SPEC EDIT RUNS ITS OWN GROUP (test audit T10, 2026-10-05). `^tests/`
 * routes to `audit` only — the "is every test file grouped" check — so editing
 * a browser spec never named the group that RUNS it. The owner is read
 * from tests/groups.json (the source package.json's scripts are generated
 * from), globs expanded, so a regroup moves the route with the spec and no
 * RULE can go stale. Only browser groups own a spec; the multi-group boot
 * specs (smoke, logging, dev-tools) name every group they sit in.
 *
 * The CI selectors drop a group this alone named (stripSpecOwner):
 * select-specs already runs an edited spec FIRST (rank 0) and on its own, so
 * routing its group-mates would spend the budget on specs the diff never
 * touched, and node-plan has no VM work an edited browser spec can change. */
export const SPEC_OWNER_REASON = "the edited spec's own browser group (tests/groups.json)";
let _groupsJson = null;
const groupsJson = () => (_groupsJson ||= JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups);
const globRe = (g) => new RegExp("^" + g.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*") + "$");

/** The browser groups (names without `test:`) whose file list holds `spec`. */
export function specOwners(spec, groups = groupsJson()) {
  const out = [];
  for (const [script, v] of Object.entries(groups)) {
    if (v?.kind !== "browser" || !script.startsWith("test:")) continue;
    if ((v.files || []).some((g) => globRe(g).test(spec))) out.push(script.slice("test:".length));
  }
  return out.sort();
}

/** Undo the spec-owner routing for a CI selector: strip SPEC_OWNER_REASON
 *  from every group and drop a group it alone named, so the selection (and
 *  node-plan's dropBootFallback after it) sees exactly the RULES' answer. */
export function stripSpecOwner(groups) {
  const dropped = [];
  for (const [g, reasons] of groups) {
    if (!reasons.delete(SPEC_OWNER_REASON)) continue;
    if (!reasons.size) { groups.delete(g); dropped.push(g); }
  }
  return dropped;
}

/* A COMMENT-ONLY JS DIFF IS PROSE (#10572, fleet transcript review 2026-12-10 finding 8). A diff that only
 * rewords comments in a js/ file took the code path (12.1 minutes of CI) though no statement changed. When the
 * caller hands pick() the file's unified diff and every changed line is a comment or blank, the file gets the
 * docs tier (tooling-fast: docs integrity, the tools index's @doc lines, the type contracts) and no path rule.
 * The classifier is line-based and conservative: it tracks block comments through the hunk, and any changed
 * line it cannot prove is comment or blank is code. No diff (an explicit path, an untracked or binary file, a
 * hunkless rename) is code. */
export const COMMENT_ONLY_REASON = "comment-only JS diff: docs tier (no statement changed)";
const JS_FILE_RE = /\.(?:m|c)?js$/;

/** Block-comment state after a CODE line: true when it leaves a `/*` open, null when the line cannot be
 *  tokenised (a quote left open: a template literal or a line continuation), so the caller fails toward code.
 *  Skips '…', "…" and `…` spans and stops at a `//` tail, so a string holding "/*" opens nothing (#11484 m1). */
function codeLineOpensBlock(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += s[j] === "\\" ? 2 : 1;
      if (j >= s.length) return null;
      i = j;
    } else if (c === "/" && s[i + 1] === "/") return false;
    else if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      if (end < 0) return true;
      i = end + 1;
    }
  }
  return false;
}

/** The rest of a line after `inBlock` state: [isCommentOrBlank, inBlockAfter]; inBlockAfter null = unknown. */
function classifyLine(text, inBlock) {
  let s = text;
  for (;;) {
    if (inBlock) {
      const end = s.indexOf("*/");
      if (end < 0) return [true, true];
      s = s.slice(end + 2); inBlock = false;
      continue;
    }
    const t = s.trim();
    if (!t || t.startsWith("//")) return [true, false];
    if (t.startsWith("/*")) { s = t.slice(2); inBlock = true; continue; }
    // Code: carry an unclosed `/*` on it into the next line; quoted spans are skipped (#11484 m1).
    return [false, codeLineOpensBlock(s)];
  }
}

/** True when `diffText` (one file's unified diff) has hunks and every added or removed line is a comment
 *  or blank. Each side (old, new) tracks its own block-comment state; a hunk whose first comment marker on a
 *  side is a closing star-slash started inside a block comment. Pure. */
export function commentOnlyDiff(diffText) {
  const lines = String(diffText || "").split("\n");
  let hunks = 0, i = 0;
  while (i < lines.length) {
    if (!lines[i].startsWith("@@")) { i++; continue; }
    hunks++;
    const body = [];
    for (i++; i < lines.length && !lines[i].startsWith("@@") && !lines[i].startsWith("diff --git"); i++) {
      const c = lines[i][0];
      if (c === " " || c === "+" || c === "-") body.push(lines[i]);
      else if (lines[i] !== "" && c !== "\\") return false;   // an unknown line: not provably prose
    }
    for (const side of ["-", "+"]) {
      const own = body.filter((l) => l[0] === " " || l[0] === side);
      const firstMark = own.map((l) => { const o = l.indexOf("/*", 1), e = l.indexOf("*/", 1);
        return e >= 0 && (o < 0 || e < o) ? "close" : o >= 0 ? "open" : ""; }).find(Boolean);
      let inBlock = firstMark === "close";
      for (const l of own) {
        const [prose, after] = classifyLine(l.slice(1), inBlock);
        if (l[0] === side && !prose) return false;
        if (after === null) return false;   // a line it cannot tokenise: not provably prose (#11484 m1)
        inBlock = after;
      }
    }
  }
  return hunks > 0;
}

/** `opts.diffs`: changed path → its unified diff text. A JS path whose diff is comment-only routes to the
 *  docs tier alone (COMMENT_ONLY_REASON); a path with no diff keeps its path rules. */
export function pick(files, { diffs } = {}) {
  const groups = new Map();   // group -> reasons
  const add = (g, why) => {
    if (!groups.has(g)) groups.set(g, new Set());
    groups.get(g).add(why);
  };
  for (const f of files) {
    if (JS_FILE_RE.test(f) && diffs && diffs[f] != null && commentOnlyDiff(diffs[f])) { add("tooling-fast", COMMENT_ONLY_REASON); continue; }
    for (const [re, gs, why] of RULES) {
      if (!re.test(f)) continue;
      for (const g of gs) add(g, why || f);
    }
    if (/^tests\/specs\/[^/]+\.spec\.js$/.test(f)) for (const g of specOwners(f)) add(g, SPEC_OWNER_REASON);
  }
  return groups;
}

/** True when `groups` (a `pick()` result) is the docs tier alone: `tooling-fast`, and only because every
 *  changed line was a comment or blank. A code file that also lands in tooling-fast carries a path reason. */
export function commentOnlyGroups(groups) {
  if (!groups || groups.size !== 1 || !groups.has("tooling-fast")) return false;
  const reasons = groups.get("tooling-fast");
  return reasons.size === 1 && reasons.has(COMMENT_ONLY_REASON);
}

// SPECS THE GROUP RULES CANNOT NAME (orchestration review 2026-10-29, Part 2 finding 2).
// RULES map a path to a GROUP; two cases escape them and cost a CI cycle each:
//  1. a spec that loads a module STANDALONE (`addScriptTag({ url: "/js/ui/photo-studio.js" })`, a
//     readFileSync of a js path) breaks when that module gains a dependency the spec never loads (#4188:
//     photo-studio.spec.js needed a `DrivingLine` stub, found on the third CI cycle);
//  2. the shared UI layer (a module every menu/sheet spec exercises) lands in group `ui`, which a local floor
//     does not run (#4194: three full tiers on specs it could not run).
const SPEC_LOAD_LINE = /addScriptTag|readFileSync|require\(|import\(|\burl\s*:|\bpath\s*:|path\.join|\bgoto\(/;

/** Specs whose source loads a changed js/ or css/ file by path. @returns {{spec:string,module:string}[]} */
export function standaloneSpecs(files, opts = {}) {
  const mods = files.filter((f) => /^(?:js|css)\/.+\.(?:js|css)$/.test(f));
  if (!mods.length) return [];
  const matchers = mods.map((m) => ({ module: m, pattern: new RegExp(`["'\`](?:\\./|/)?${m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`) }));
  const dir = opts.specsDir || path.join(ROOT, "tests/specs");
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith(".spec.js")); } catch (_) { return []; }
  const read = opts.read || ((n) => fs.readFileSync(path.join(dir, n), "utf8"));
  const out = [];
  for (const n of names) {
    let text = "";
    try { text = read(n); } catch (_) { continue; }
    const lines = text.split("\n").filter((l) => SPEC_LOAD_LINE.test(l));
    for (const { module, pattern } of matchers) {
      const hit = lines.some((line) => pattern.test(line));
      if (hit) out.push({ spec: `tests/specs/${n}`, module });
    }
  }
  return out;
}

/** Idle pipeline churn: renderer / car-draw edits must run the WebGPU steady-state spec (#16429 m3).
 *  `js/game.js` is not routed yet — the idle spec's CI minutes are not budgeted on every loop touch. */
export const PERF_IDLE_PIPELINE_ROUTES = Object.freeze({
  spec: "tests/specs/perf-idle-pipeline-churn.spec.js",
  files: /^js\/render\/three\/|^js\/car\/car-draw\.js$/,
});
/** @returns {{spec:string,module:string,kind:string}[]} */
export function perfIdlePipelineSpecs(files) {
  const hit = files.find((f) => PERF_IDLE_PIPELINE_ROUTES.files.test(f));
  return hit ? [{ spec: PERF_IDLE_PIPELINE_ROUTES.spec, module: hit, kind: "perf-idle-pipeline-churn" }] : [];
}

/** The shared UI layer: modules every menu/sheet/settings spec runs through, and the specs that exercise them. */
export const SHARED_UI_LAYER = Object.freeze({
  files: /^js\/ui\/(?:dom|modal|setting-row|menu-nav|layers|aria-state|live-region|css-zoom|key-binds|experience|dock-layout|editor-workspace)\.js$/,
  specs: Object.freeze([
    "tests/specs/menu-keyboard.spec.js",
    "tests/specs/menu-traversal.spec.js",
    "tests/specs/menu-survey.spec.js",
    "tests/specs/settings-reload.spec.js",
    "tests/specs/ui-audit.spec.js",
    "tests/specs/ui-button-touch.spec.js",
    "tests/specs/ui-resize.spec.js",
    "tests/specs/ui-scale.spec.js",
    "tests/specs/photo-studio.spec.js",
  ]),
});

/** @returns {{spec:string,module:string}[]} the shared-UI specs a changed file reaches. */
export function sharedUiSpecs(files) {
  const hit = files.find((f) => SHARED_UI_LAYER.files.test(f));
  return hit ? SHARED_UI_LAYER.specs.map((spec) => ({ spec, module: hit })) : [];
}

// AN ASSET DIFF (audit 2026-11-09 W31, #5334): RULES send every assets/ path to `hooks` (the baked pack loader),
// so an assets/sfx/ edit never ran audio-smoke.spec.js, the one spec that asserts the engine sample is fetched.
// A spec whose source names `assets/<dir>/` (as a path or as an escaped regex) is named for a changed file there.
const ASSET_DIR = /^assets\/([^/]+)\//;

/** Specs whose source names the assets/ subdirectory of a changed file. @returns {{spec:string,module:string}[]} */
export function assetSpecs(files, opts = {}) {
  const dirs = new Map();
  for (const f of files) { const m = ASSET_DIR.exec(f); if (m && !dirs.has(m[1])) dirs.set(m[1], f); }
  if (!dirs.size) return [];
  const dir = opts.specsDir || path.join(ROOT, "tests/specs");
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith(".spec.js")).sort(); } catch (_) { return []; }
  const read = opts.read || ((n) => fs.readFileSync(path.join(dir, n), "utf8"));
  const out = [];
  for (const n of names) {
    let text = "";
    try { text = read(n); } catch (_) { continue; }
    for (const [d, f] of dirs) {
      if (text.includes(`assets/${d}/`) || text.includes(`assets\\/${d}\\/`)) out.push({ spec: `tests/specs/${n}`, module: f });
    }
  }
  return out;
}

/** Every spec to name for a diff, with why: standalone loaders, the shared UI layer, then asset readers (deduped by spec). */
export function extraSpecs(files, opts = {}) {
  const seen = new Map();
  for (const r of standaloneSpecs(files, opts)) if (!seen.has(r.spec)) seen.set(r.spec, { ...r, kind: "loads-module-standalone" });
  for (const r of sharedUiSpecs(files)) if (!seen.has(r.spec)) seen.set(r.spec, { ...r, kind: "shared-ui-layer" });
  for (const r of perfIdlePipelineSpecs(files)) if (!seen.has(r.spec)) seen.set(r.spec, { ...r });
  for (const r of assetSpecs(files, opts)) if (!seen.has(r.spec)) seen.set(r.spec, { ...r, kind: "names-asset-dir" });
  const selected = new Set(opts.selected || []);
  return [...seen.values()]
    .filter((r) => fs.existsSync(path.join(opts.root || ROOT, r.spec)) || opts.read)
    // A spec a selected group already runs is named, whatever rule picked the group (#5674: data-lifecycle in hooks).
    .filter((r) => !specOwners(r.spec, opts.groups).some((g) => selected.has(g)));
}

// NEW-MODULE / NEW-GLOBAL CHECKLIST. The same five-point list is one paragraph in .claude/rules/game-code.md.
export const NEW_MODULE_CHECKLIST = Object.freeze([
  "the eager shell is at its budget (tests/unit/boot-load-budget.test.mjs): prefer the LAZY lists in tools/manifest.cjs over EAGER",
  "VM stubs: race-session-lazy, results-cam and ui-sheets-audit load modules by hand; add the new module (and any global it reads) there",
  "types/game-ctx.d.ts: declare what the module takes from G / exposes on it",
  "a new __apex hook: docs/agent-index.json (`npm run gen`) and the agentHelp size ratchet (tests/unit/agent-help-size*.test.mjs)",
  "a new tools/perf/*.mjs also needs its entry in docs/agent-output/policies.json",
]);

/** Lines of a unified diff that add a top-level IIFE global or a `window.X =` assignment. */
export function addedGlobals(diffText) {
  const out = [];
  for (const line of String(diffText || "").split("\n")) {
    if (!line.startsWith("+") || line.startsWith("+++")) continue;
    const m = /^\+(?:(?:const|var|let)\s+([A-Z][A-Za-z0-9_]*)\s*=\s*(?:\(|function|async)|(?:window|globalThis)\.([A-Z][A-Za-z0-9_]*)\s*=)/.exec(line);
    if (m) out.push(m[1] || m[2]);
  }
  return out;
}

/** Added paths (new js/ modules, new tools/perf scripts) plus names of globals added in changed js. */
export function newModuleTriggers(added, globals = []) {
  const mods = added.filter((f) => /^js\/.+\.js$/.test(f) || /^tools\/perf\/[^/]+\.mjs$/.test(f));
  return { modules: mods, globals: [...new Set(globals)] };
}

/* TESTS COUPLED TO MOVED CODE (friction retro 2026-12-08 r2, row 2). The floor routes a test by the PATHS it names,
 * so two couplings escaped it and each cost a second CI round:
 *  1. a G member that left the façade: types/game-ctx.d.ts (the machine-checked G contract) loses `trackFrom`, and a
 *     VM suite that still stubs `trackFrom` on its fake G goes red (mechanics-race-vm, #9281). The suite named the
 *     changed module and was LISTED as an opt-in `--with-vm` suite, never run; a test that names the removed member is
 *     coupled to this exact change, so it runs.
 *  2. a roster change in tools/manifest.cjs moves the load-tick count a step-pinned golden asserts (`steps: 40` in
 *     drill-aero-golden-vm); it names no path the manifest edit touched.
 * Pure over the diff text and the candidate sources; tooling-fast-select runs these (promoted out of the opt-in VM
 * list) and the CLI below names them. `X.create(` routing was the third proposal: refuted, the suite in the evidence
 * already named the module's path, so the miss was the opt-in, not the route. */
export const G_CONTRACT = "types/game-ctx.d.ts";
export const ROSTER_MANIFEST = "tools/manifest.cjs";
/** A golden that pins a step count: a `steps: <n>,` row in a *golden* test file. */
export const STEP_GOLDEN_FILE_RE = /golden[^/]*\.test\.mjs$/;
export const STEP_GOLDEN_RE = /^\s*steps:\s*\d+\s*,/m;
/** A removed member name this short or a name more tests than this mention is noise, not a coupling. */
export const COUPLED_MIN_NAME = 4;
export const COUPLED_MAX_PER_MEMBER = 25;
/* 3. an added or changed tools/ script (#10707): tools-help-ratchet reads the git-tracked tools/ roster by regex,
 *    not by import, so no path pin selects it for a new CLI that must answer --help. */
export const TOOLS_HELP_RATCHET = "tests/unit/tools-help-ratchet.test.mjs";
export const TOOLS_SCRIPT_RE = /^tools\/.+\.(mjs|cjs|js)$/;
/** A tools/ script the ratchet may roster; the load-order roster (data, no argv) is case 2, not a CLI. */
export const isToolsScript = (f) => TOOLS_SCRIPT_RE.test(f) && f !== ROSTER_MANIFEST;
const D_TS_MEMBER_RE = /^[-+]\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*[:(]/;

/** Member names a game-ctx.d.ts diff removes and does not add back. Pure. */
export function removedGMembers(diffText) {
  const gone = new Set(), added = new Set();
  for (const line of String(diffText || "").split("\n")) {
    if (line.startsWith("---") || line.startsWith("+++")) continue;
    const m = D_TS_MEMBER_RE.exec(line);
    if (!m || m[1].length < COUPLED_MIN_NAME) continue;
    (line[0] === "-" ? gone : added).add(m[1]);
  }
  return [...gone].filter((n) => !added.has(n)).sort();
}

/** Tests coupled to the change that no path pin reaches. `diffs`: changed path → unified diff text (only
 *  types/game-ctx.d.ts is read); `sources`: candidate test file → source text (a Map or a function). Returns
 *  `[{ file, why }]` sorted by file, plus `skipped` members whose name more than COUPLED_MAX_PER_MEMBER tests use. */
export function coupledTests({ changed = [], diffs = {}, sources } = {}) {
  const norm = new Set(changed.map((f) => String(f).replace(/\\/g, "/")));
  const list = sources instanceof Map ? [...sources.keys()] : (sources?.files || []);
  const read = sources instanceof Map ? (f) => sources.get(f) || "" : (sources?.read || (() => ""));
  const out = new Map(), skipped = [];
  if (norm.has(G_CONTRACT)) {
    for (const name of removedGMembers(diffs[G_CONTRACT])) {
      const re = new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`);
      const hits = list.filter((f) => re.test(read(f)));
      if (hits.length > COUPLED_MAX_PER_MEMBER) { skipped.push({ member: name, tests: hits.length }); continue; }
      for (const f of hits) if (!out.has(f)) out.set(f, `names G.${name}, which ${G_CONTRACT} removes`);
    }
  }
  if (norm.has(ROSTER_MANIFEST)) {
    for (const f of list) if (STEP_GOLDEN_FILE_RE.test(f) && STEP_GOLDEN_RE.test(read(f)) && !out.has(f)) {
      out.set(f, `pins a load-step count, which a ${ROSTER_MANIFEST} roster change moves`);
    }
  }
  if ([...norm].some(isToolsScript) && !out.has(TOOLS_HELP_RATCHET)) {
    out.set(TOOLS_HELP_RATCHET, "scans every tracked tools/ script for a --help path by regex, so no path pin names a new CLI");
  }
  const rows = [...out].map(([file, why]) => ({ file, why })).sort((a, b) => a.file.localeCompare(b.file));
  return Object.assign(rows, { skipped });
}

function gitLines(args) {
  try { return gitOut(args, { stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean); }
  catch (_) { return []; }
}

/** Added-vs-deploy paths and added globals for the working diff (best effort: no git -> nothing). */
function addedSinceBase(explicit) {
  // No HEAD~1 fallback (audit W6): without a deploy base only the untracked files count as added.
  const base = resolveDeployBase(DEPLOY_BRANCH, { cwd: ROOT })?.sha || "";
  const added = new Set([...(base ? gitLines(["diff", "--name-only", "--diff-filter=A", base]) : []),
    ...gitLines(["ls-files", "--others", "--exclude-standard"])]);
  if (explicit) for (const f of explicit) if (fs.existsSync(path.join(ROOT, f)) && !gitLines(["cat-file", "-e", `HEAD:${f}`]).length && !gitLines(["ls-tree", "HEAD", f]).length) added.add(f);
  let globals = [];
  if (base) {
    const diff = gitLines(["diff", "-U0", base, "--", "js"]).join("\n");
    globals = addedGlobals(diff);
  }
  for (const f of added) if (/^js\/.+\.js$/.test(f)) {
    try { globals.push(...addedGlobals(fs.readFileSync(path.join(ROOT, f), "utf8").split("\n").map((l) => `+${l}`).join("\n"))); } catch (_) { /* gone */ }
  }
  return { added: [...added], globals };
}

// Validate the selector before consulting git or starting any verification.
// `--changed` is an explicit spelling of the default (deploy-base diff + working tree), matching tooling-fast's flag (#13442 m1).
export function validateSelectionArgs(argv, flags = ["--staged", "--changed", "--bg", "--json", "--help", "-h"]) {
  const allowed = new Set(flags);
  let sawSince = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--since") {
      if (sawSince) throw new Error("--since may be supplied only once");
      sawSince = true;
      if (!argv[i + 1] || argv[i + 1].startsWith("-")) throw new Error("--since requires a ref");
      i++;
    } else if (a.startsWith("-") && !allowed.has(a)) throw new Error(`Unknown option: ${a}`);
  }
  if (argv.includes("--staged") && argv.includes("--since")) throw new Error("Choose --staged or --since");
}

export function selectionReceipt(files, scripts, diffs) {
  const receipts = files.map((file) => {
    const selected = pick([file], { diffs });
    const groups = [...selected.keys()].filter((g) => scripts[`test:${g}`]).sort();
    return { file, claimed: groups.length > 0, groups,
      because: [...new Set(groups.flatMap((g) => [...selected.get(g)]))] };
  });
  const unclaimed = receipts.filter((r) => !r.claimed).map((r) => r.file);
  return { reason: !files.length ? "none" : unclaimed.length ? (unclaimed.length === files.length ? "unmatched" : "partial") : "matched",
    receipts, unclaimed };
}

function changedFiles(argv) {
  const since = argv.indexOf("--since");
  // `--since <ref>` TAKES A VALUE, and that value is not a path. Filtering on
  // `!a.startsWith("--")` alone swallowed the ref as an explicit file, so
  // `--since HEAD~3` reported the literal string "HEAD~3" as the only changed
  // file, matched no rule, and printed "nothing to run" — the one answer a test
  // selector must never give wrongly. It had never worked, and the change-aware
  // CI design in docs/archive/research/TEST-AUDIT-2026-08.md §3 is built entirely on it.
  //
  // The `since >= 0` guard is not decoration: `indexOf` returns -1 when --since
  // is ABSENT, so a bare `n !== since + 1` excludes index 0 unconditionally and
  // the documented `pick-tests.mjs <paths>` form silently lost its first path
  // (one path lost ALL of them and fell through to the git-diff default, which
  // answers a different question and looks like a real answer).
  const explicit = argv.filter((a, n) => !a.startsWith("--") && !(since >= 0 && n === since + 1));
  if (explicit.length) {
    // An explicit path that is not on disk matches no rule and is dropped silently; say so (a deleted file is legitimate, so warn only).
    for (const f of explicit) if (!fs.existsSync(path.join(ROOT, f))) console.error(`warning: ${f} does not exist — a typo selects nothing (a deleted file is fine)`);
    return explicit;
  }
  // Rename sources too (ledger M36): --name-only lists only the destination.
  if (argv.includes("--staged")) { changedFiles.diffArgs = ["--cached"]; return changedPaths(["--cached"], { cwd: ROOT }); }
  if (since >= 0 && argv[since + 1]) { changedFiles.diffArgs = [argv[since + 1]]; return changedPaths([argv[since + 1], "--"], { cwd: ROOT }); }
  // Default: everything not yet on the branch point, plus the working tree.
  //
  // THE DEPLOY BRANCH IS THE BASE, not `main`. main is a stale diverged fork
  // (AGENTS.md says so and nothing merges into it), so merge-basing against it
  // returns an ancient commit and the "changed files" set balloons to most of
  // the repo — which reads as "run everything", i.e. the tool silently gives up
  // exactly when it is asked the real question. It is kept as a fallback only
  // for a clone that has no deploy branch.
  // No base is a REFUSAL (audit W6, 2026-11-10). The chain used to fall through
  // origin/main, main and HEAD~1 — printing one `fatal: Not a valid object name`
  // per missing ref — and answered for the last commit only, which reads as a
  // real answer for the whole branch. origin/main is gone with it: main is a
  // stale fork, and a merge-base with it is not this branch's change either.
  const base = resolveDeployBase(DEPLOY_BRANCH, { cwd: ROOT });
  if (!base) { const e = new Error(noDeployBaseMessage(DEPLOY_BRANCH, "pick-tests")); e.code = "NO_DEPLOY_BASE"; throw e; }
  changedFiles.base = base;
  changedFiles.diffArgs = [base.sha];
  const out = new Set(changedPaths(["HEAD"], { cwd: ROOT }));
  for (const f of changedPaths([base.sha], { cwd: ROOT })) out.add(f);
  for (const f of untrackedPaths({ cwd: ROOT })) out.add(f);
  return [...out];
}

/** Each changed JS path → its unified diff. `diffArgs` is the revision list the caller already used for
 *  the name-only diff (`git diff <diffArgs> -- <file>`), with no trailing `--`. Explicit paths and a
 *  selector with no base pass no args: nothing is built, and the path rules answer. A path git gives no
 *  diff for (untracked, gone, clean) is left out: it stays on the code path. Shared by this CLI,
 *  node-plan, select-recall's callers and select-specs.
 *  One `git diff` per JS_DIFF_CHUNK paths, split on `diff --git` (#13690: one spawn per file was 522 spawns,
 *  4.2 s, on a stale base); `--no-renames` keeps each file's section what a one-path diff prints. A path whose
 *  header the split cannot match (git quotes odd names) falls back to its own one-path diff. */
export function jsDiffs(files, diffArgs) {
  const out = {};
  if (!diffArgs) return out;
  const js = [...new Set(files.filter((f) => JS_FILE_RE.test(f)))];
  const want = new Set(js);
  let unmatched = false;
  for (let i = 0; i < js.length; i += JS_DIFF_CHUNK) {
    const lines = gitLines(["diff", "--no-ext-diff", "--no-color", "--no-renames", "-U3", ...diffArgs, "--", ...js.slice(i, i + JS_DIFF_CHUNK)]);
    let cur = null;
    for (const l of lines) {
      if (l.startsWith("diff --git ")) {
        const m = /^diff --git a\/(.+) b\/(.+)$/.exec(l);
        cur = m && m[1] === m[2] && want.has(m[1]) && !out[m[1]] ? m[1] : null;
        if (!cur) unmatched = true;
        if (cur) out[cur] = [];
      }
      if (cur) out[cur].push(l);
    }
  }
  // gitOut trims a one-path diff's whole output (a last " " context line goes): trim each section the same way.
  for (const f of Object.keys(out)) out[f] = out[f].join("\n").trim().split("\n").filter(Boolean).join("\n");
  if (unmatched) for (const f of js) {
    if (out[f]) continue;
    const d = gitLines(["diff", "--no-ext-diff", "--no-color", "-U3", ...diffArgs, "--", f]).join("\n");
    if (d) out[f] = d;
  }
  return Object.fromEntries(js.filter((f) => out[f]).map((f) => [f, out[f]]));
}
const JS_DIFF_CHUNK = 200;

/** Each changed JS path → its diff, one spawn per path: the reference form `jsDiffs` must equal (pick-tests.test.mjs). */
export function jsDiffsPerFile(files, diffArgs) {
  const out = {};
  if (!diffArgs) return out;
  for (const f of files) {
    if (!JS_FILE_RE.test(f)) continue;
    const d = gitLines(["diff", "--no-ext-diff", "--no-color", "-U3", ...diffArgs, "--", f]).join("\n");
    if (d) out[f] = d;
  }
  return out;
}

/** Prose for the specs the group rules cannot name, and the new-module checklist when the diff adds one. */
function printExtras(files, argv, selected = []) {
  const specs = extraSpecs(files, { selected });
  if (specs.length) {
    console.log(`\n${specs.length} spec(s) the group rules do not name (the PR's selected shard runs them; one group on the pushed branch: node tools/ci/remote-group.mjs <group>; never run them locally, AGENTS.md rule 5):`);
    for (const r of specs) console.log(`    ${r.spec}  (${r.kind === "shared-ui-layer" ? "shared UI layer" : "loads"} ${r.module})`);
  }
  if (files.includes(G_CONTRACT) || files.includes(ROSTER_MANIFEST) || files.some(isToolsScript)) {
    const base = resolveDeployBase(DEPLOY_BRANCH, { cwd: ROOT })?.sha || "";
    const diffs = { [G_CONTRACT]: base ? gitLines(["diff", "-U0", base, "--", G_CONTRACT]).join("\n") : "" };
    const tests = gitLines(["ls-files", "tests/unit"]).filter((f) => f.endsWith(".test.mjs"));
    const read = (f) => { try { return fs.readFileSync(path.join(ROOT, f), "utf8"); } catch (_) { return ""; } };
    const coupled = coupledTests({ changed: files, diffs, sources: { files: tests, read } });
    if (coupled.length) {
      console.log(`\n${coupled.length} unit test(s) coupled to this change that no path names (tooling-fast --changed runs them):`);
      for (const r of coupled) console.log(`    ${r.file}  (${r.why})`);
    }
  }
  const explicit = argv.filter((a, n) => !a.startsWith("--") && !(argv.indexOf("--since") >= 0 && n === argv.indexOf("--since") + 1));
  const { added, globals } = addedSinceBase(explicit);
  const trig = newModuleTriggers(added, globals);
  if (trig.modules.length || trig.globals.length) {
    console.log(`\nNEW MODULE / GLOBAL (${[...trig.modules, ...trig.globals.map((g) => `global ${g}`)].join(", ")}) - checklist:`);
    for (const c of NEW_MODULE_CHECKLIST) console.log(`    [ ] ${c}`);
    console.log("    (.claude/rules/game-code.md §New module)");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);

  // --help must answer without consulting git. On a clean deploy tip,
  // changedFiles() is empty and the default prose is "no changed files" —
  // which does not contain `group`/`test:`, so the MCP smoke in
  // tools-runnable.test.mjs fails even though the selector itself is fine.
  // That smoke used to pass accidentally whenever the working tree had diffs.
  const USAGE = `Usage: node tools/ci/pick-tests.mjs [options] [paths…]
  (no args)     groups for files not yet on ${DEPLOY_BRANCH} (origin/, else local; neither: exit 4), plus the working tree and untracked files
  --changed     the same as no args (accepted so the tooling-fast --changed spelling works here)
  --staged      only staged files
  --since <ref> files changed since <ref>
  --bg          print tools/ci/remote-group.mjs commands only (one per browser group; dispatching is Bryce's opt-in)
  --json        machine-readable {reason,files,groups} (asserted by pick-tests.test.mjs)
  --changed     accepted no-op (same as the default merge-base selection)
  --help        this message

Each matched path maps to one or more test:<group> scripts (see RULES).
An unknown option prints this usage and exits 2.`;
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  try { validateSelectionArgs(argv); } catch (e) {
    const unk = /^Unknown option: (\S+)/.exec(e.message);
    const known = ["--staged", "--bg", "--json", "--changed", "--help", "-h", "--since"];
    const near = unk ? known.find((k) => k.startsWith(unk[1].slice(0, 5)) || unk[1].startsWith(k.slice(0, 5))) : null;
    const hint = unk ? `${e.message}${near ? ` — did you mean ${near}?` : ""}` : e.message;
    console.error(`${hint}\n${USAGE}`);
    process.exit(2);
  }

  let files;
  try { files = changedFiles(argv); }
  catch (e) {
    if (e.code !== "NO_DEPLOY_BASE") throw e;
    if (argv.includes("--json")) console.log(JSON.stringify({ reason: "no-deploy-base", files: [], groups: [], error: e.message }));
    else console.error(e.message);
    process.exit(4);
  }
  const base = changedFiles.base || null;
  const diffs = jsDiffs(files, changedFiles.diffArgs);

  // --json short-circuits BEFORE any prose path, deliberately. The two early
  // exits below ("no changed files", "no rule matched") are the cases a
  // consumer most needs to distinguish — one means run nothing, the other means
  // run everything — and the prose renders them as sentences that happen to
  // contain a `test:` token. Emitting the same three fields for all outcomes is
  // what lets CI branch on `reason` instead of grepping English.
  if (argv.includes("--json")) {
    const g = pick(files, { diffs });
    const pkgJ = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const named = [...g.keys()].filter((n) => pkgJ.scripts[`test:${n}`]).sort();
    const specs = extraSpecs(files).map((r) => ({ spec: r.spec, kind: r.kind, because: r.module }));
    const json = JSON.stringify({
      // "none" — nothing changed, run nothing. "unmatched" — files changed but
      // no rule claimed them, so the selection is NOT trustworthy and the
      // caller must fall back to a full run. "matched" — groups is the answer.
      ...selectionReceipt(files, pkgJ.scripts, diffs),
      ...(base ? { base: `${base.ref}@${base.sha}` } : {}),
      files,
      groups: named.map((n) => ({ group: n, script: `test:${n}`, because: [...g.get(n)][0] })),
      // CI steps outside the test:<group> scripts (STEP_RULES); ci.yml's select job reads it.
      steps: pickSteps(files),
      specs,
      // An empty list read as "no spec needed" to a cold agent (MCP-REFINE-2026-10-30): name where the spec comes from.
      ...(specs.length || !files.length ? {} : { specsNote: `groups, not specs: the browser specs CI routes for these files: select-specs --files ${files.slice(0, 3).join(",")}${files.length > 3 ? ",…" : ""} (its floor field is the cheapest; agents never run it locally, AGENTS.md rule 5)` }),
    });
    // No process.exit after a big write: a piped stdout is async and exit() cut it at 64 KiB (#4943, #13690).
    process.stdout.write(json + "\n");
    process.exitCode = 0;
  } else {
    if (!files.length) {
      console.log(`no changed files${base ? ` vs ${base.ref} (merge-base ${base.sha.slice(0, 12)})` : ""} — nothing to run`);
      process.exit(0);
    }
    const groups = pick(files, { diffs });
    console.log(`${files.length} changed file(s)${base ? ` vs ${base.ref} (merge-base ${base.sha.slice(0, 12)}, untracked included)` : ""}:`);
    for (const f of files.slice(0, 20)) console.log(`    ${f}`);
    if (files.length > 20) console.log(`    … and ${files.length - 20} more`);

    if (!groups.size) {
      console.log("\nno rule matched — run `npm run test:tiny` and use your judgement");
      printExtras(files, argv);
      process.exit(0);
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const names = [...groups.keys()].filter((g) => pkg.scripts[`test:${g}`]).sort();

    const receipt = selectionReceipt(files, pkg.scripts, diffs);
    if (receipt.unclaimed.length) console.error(`Unclaimed paths: ${receipt.unclaimed.join(", ")} — selection is ${receipt.reason}; additional verification required.`);
    console.log(`\n${names.length} group(s) to run:`);
    for (const g of names) console.log(`    test:${g.padEnd(14)} ${[...groups.get(g)][0]}`);

    // Browser groups run on GitHub's runners, never on this box (AGENTS.md rule 5,
    // 2026-11-03): the PR's tiers run what these rules name on every push, and
    // `remote-group.mjs <group>` answers "is this whole group green on my pushed
    // branch?" on four llvmpipe shards, but dispatches only with Bryce's own
    // APEX_GH_OWNER_WRITE=1 (#5524). The local floor stays `tooling-fast --changed`.
    const cmds = names.filter((g) => groupsJson()[`test:${g}`]?.kind === "browser").map((g) => `node tools/ci/remote-group.mjs ${g}`);
    if (argv.includes("--bg")) {
      console.log("\n" + cmds.join("\n"));
    } else if (cmds.length) {
      console.log(`\nthe PR run covers them (never locally); a whole group on the pushed branch is Bryce's opt-in (APEX_GH_OWNER_WRITE=1, his alone):`);
      for (const c of cmds) console.log(`    ${c}`);
    }
    printExtras(files, argv, names);
  }
}
