/* Apex 26 — the GARAGE SETUP-PREVIEW CAMERA for js/game.js (#carsetup): the turntable/orbit rig, its presets, pan and zoom, the active-aero demo, the preview mesh cache and the whole non-track render path the garage draws through — plus the #cs-view / #cs-cam-panel controls that drive it. The ROOM it renders into is js/garage/scene.js; the sheet beside it is js/garage/setup-sheet.js. */
const SetupCamera = (function () {
  "use strict";

// Read at EVAL time, exactly as js/game.js reads its own physics constants —
// the garage eases the flaps at the rates the car uses on track, so there is
// one source for them. See the HARD_EDGES pair in tools/manifest.cjs.
const { X_OPEN_RATE, X_CLOSE_RATE } = PhysicsConsts;

// WHERE THE DOCKED PANEL LEAVES THE CAR ITS ROOM — pure, so it is testable
// without a canvas (tests/unit/garage-panel-side.test.mjs). `pr` is the
// panel's visual rect, `cr` the canvas rect, cw/ch the canvas size, `camTop` a
// thunk for the open camera panel's top (read only on the portrait axis).
// Returns { x, y } as fractions of the canvas: x is SIGNED by which half the
// panel's centre sits in (+ right, the shipped dock, - left), so a right dock
// returns exactly the unsigned number it always did; y is the portrait band.
function panelCover(pr, cr, cw, ch, camTop, arranged) {
  if (arranged) {
    // A translated sheet can float in the middle. Fit the camera in the
    // largest clear strip at either edge, using its actual on-screen depth.
    const left = Math.min(cw, Math.max(0, pr.left - cr.left));
    const right = Math.min(cw, Math.max(0, cr.right - pr.right));
    const top = Math.min(ch, Math.max(0, pr.top - cr.top));
    const bottom = Math.min(ch, Math.max(0, cr.bottom - pr.bottom));
    if (Math.max(left, right) >= Math.max(top, bottom)) {
      const depth = Math.min(.85, 1 - Math.max(left, right) / cw);
      return { x: left >= right ? depth : -depth, y: 0 };
    }
    const cameraInset = Math.max(0, cr.bottom - camTop());
    const visibleBottom = Math.max(0, bottom - cameraInset);
    const y = top > visibleBottom ? top / ch - 1 : 1 - (bottom + cameraInset) / ch;
    return { x: 0, y: Math.max(-.85, Math.min(.85, y)) };
  }
  const lim = (v) => (v < 0 ? 0 : v > 0.85 ? 0.85 : v);   // M4.clamp(v, 0, 0.85), the clamp this replaced
  if (cw - pr.width >= ch - pr.height) {
    const f = lim(pr.width / cw);
    return { x: f > 0 && pr.left + pr.right < cr.left + cr.right ? -f : f, y: 0 };
  }
  return { x: 0, y: lim((pr.bottom + Math.min(camTop(), ch) - ch) / ch) };
}

// Garage present, in the same units as the race path (game.js):
//   exposure  = base * LT.exposureMul
//   bloom     = base * LT.bloomMul   (off on a phone, and shed when lookPostShed)
//   threshold = clamp(base + LT.threshOff, 0.4, 1.2) * baseExposure
//   tune.sunShaftMul and opts.flareMul are FORCED OFF. The bay's "sun" is a
//   soft roof fill
//   (GarageScene.SKYLIGHT, dir Y≈0.86) — PostCommon.sunScreen still arms a
//   ~0.35 screen-shaft from that fill, and the composite then marches bloom
//   toward the skylight UV. After #1025 restored glossy dry-day paint, those
//   crepuscular rays washed liveries white/sky-blue once the camera (or a
//   team switch + orbit) put the fill on-screen. A closed pit bay has no sun
//   disc; SCREEN SUN-SHAFT is a race/outdoor knob. Exposure / bloom / glare
//   still route through LT so the Lighting Tuner can dial the bay.
// Bases are a showroom, not a night-bloom track: 1.04 / 0.20 / 0.86, not the
// old hardcoded 1.28 / 0.70 / 0.62. Slider 1 / glare 0.12 = these defaults.
const SP_EXPOSURE = 1.04;
const SP_BLOOM = 0.20;
const SP_THRESH = 0.86;
const RACE_GLARE_DEF = 0.12;
function liveTune() {
  if (typeof LightTune !== "undefined" && LightTune.LT) return LightTune.LT;
  if (typeof LightKnobs !== "undefined" && LightKnobs.LT) return LightKnobs.LT;
  return null;
}
function _tuneNum(T, id, fallback) {
  return T && Number.isFinite(T[id]) ? T[id] : fallback;
}
// Reused every garage frame — gfx.present / begin consume opts synchronously.
const _presentOpts = {
  exposure: 0, bloom: 0, threshold: 0, contact: 0, reflect: 0, carReflect: 0,
  ssao: 0, godray: 0, bloomLevels: 0, flareMul: 0, tune: null, photoFocus: undefined,
};
const _presentTune = { sunShaftMul: 0 };
// A phone boots GRAPHICS MEDIUM, and the governor never ticks in the bay, so
// autoTier stays 0. Without this the present runs the full bloom mip chain
// (bloomLevels 0 means "all of them") plus the 0.05 car-paint SSR default.
function garagePhone() {
  return typeof GLX !== "undefined" && !!(GLX && GLX.isMobile);
}
// The shipped look when GarageScene carries no mood table (older stubs, headless VMs).
const NO_MOOD = Object.freeze({ exposure: 1, bloom: 1, glare: 1, sun: null });
const moodDef = () => (typeof GarageScene !== "undefined" && GarageScene.moodDef && GarageScene.moodDef()) || NO_MOOD;

function presentOpts(tune, photoFocus = undefined) {
  const T = tune === undefined ? liveTune() : tune;
  const exposureMul = _tuneNum(T, "exposureMul", 1);
  const bloomMul = _tuneNum(T, "bloomMul", 1);
  const threshOff = _tuneNum(T, "threshOff", 0);
  const phone = garagePhone();
  const shed = phone || (typeof PerfGov !== "undefined" && PerfGov.lookPostShed && PerfGov.lookPostShed());
  const t = SP_THRESH + threshOff;
  const threshold = (t < 0.4 ? 0.4 : t > 1.2 ? 1.2 : t) * SP_EXPOSURE;
  // Kill screen sun-shafts regardless of the race slider / track preset.
  // Prototype chain carries the rest of the image-grade knobs (no Object.create).
  Object.setPrototypeOf(_presentTune, T && typeof T === "object" ? T : null);
  _presentTune.sunShaftMul = 0;
  // Lens flare stays armed from the roof fill unless zeroed — the TYRES side
  // framing pegged peak luma at 255 while sunShaftMul was already off.
  _presentOpts.flareMul = 0;
  // The garage lighting mood (identity when shipped). Inline, not moodDef():
  // tests run this function sliced out of the file.
  const md = (typeof GarageScene !== "undefined" && GarageScene.moodDef && GarageScene.moodDef()) || { exposure: 1, bloom: 1 };
  _presentOpts.exposure = SP_EXPOSURE * exposureMul * md.exposure;
  _presentOpts.bloom = shed ? 0 : SP_BLOOM * bloomMul * md.bloom;
  _presentOpts.threshold = threshold;
  _presentOpts.contact = 0;
  // A closed bay has no wet road and no env probe. Omitted carReflect is the
  // 0.05 tuner default, which still marches car-paint SSR and blits depth.
  _presentOpts.reflect = 0;
  _presentOpts.carReflect = 0;
  _presentOpts.ssao = 0;
  _presentOpts.godray = 0;
  let levels = 0;
  if (!shed && typeof PerfGov !== "undefined" && PerfGov.userTier) {
    const ut = PerfGov.userTier() | 0, as = PerfGov.autoShed ? PerfGov.autoShed() | 0 : 0;
    levels = (as >= 3 || ut >= 4) ? 2 : ((as >= 1 || ut >= 2) ? 3 : 0);
  }
  _presentOpts.bloomLevels = levels;
  _presentOpts.tune = _presentTune;
  _presentOpts.photoFocus = photoFocus;
  return _presentOpts;
}
function glareScale(tune) {
  const T = tune === undefined ? liveTune() : tune;
  return _tuneNum(T, "glareStr", RACE_GLARE_DEF) / RACE_GLARE_DEF;
}

// Which livery fields can MOVE a vertex, as opposed to only recolouring one.
// Measured (tests/unit/setup-preview-hull.test.mjs builds the car both ways and
// compares positions byte for byte): a hue change never moves anything, and only
// the PRESENCE of these four does — they gate optional strip geometry. finShape
// is the one non-colour entry: it picks the shark fin's outline (or no fin).
// coverVents and spineHeight are the other enums that move a vertex, and
// spineSide moves the service panels aft of its flank band; spineLogo's WRAP
// also moves the flank trim, even when vertex and triangle counts stay equal.
const SP_HULL_GEOM_FIELDS = ["stripe", "noseStripe", "nose", "pod", "finShape", "coverVents", "spineHeight", "spineSide", "spineLogo", "bodyStyle", "aeroShape", "floorShape", "engineShape", "suspensionShape", "brakesShape", "tyresShape", "ersShape", "gearboxShape", "fuelShape", "exhaustShape", "cockpitShape", "wheelsShape"];
// The turntable silhouette's cache key. The hull depends on POSITIONS ONLY, so it is the
// preview key WITHOUT the livery id (partsVisualKey ends "|L:<id>"; the catalog option ids
// before it never hold "|L:") plus the geometry-gating fields: it survives the per-value
// colour-drag busts livePreviewDraft issues, and a livery PICK whose fields match reuses it.
// Keyed on the id, every first visit to a livery re-walked ~19k points in framingHull:
// ~260 ms of a phone-throttled pick (CPU x4, B·H32 2026-10-21). Pure: tests/unit/setup-preview-hull.test.mjs.
function hullKeyOf(teamId, partsKey, seat, liv) {
  const at = partsKey.indexOf("|L:");
  return teamId + ":" + (at < 0 ? partsKey : partsKey.slice(0, at)) + ":" + seat + "|"
    + SP_HULL_GEOM_FIELDS.map((f) => (typeof liv[f] === "string" ? liv[f] : liv[f] ? 1 : 0)).join(",");
}

// #8462 (Bryce's A, relayed 2026-12-04): the turntable radius is never under SP_DIST_DEF 8.35, so its front arc left
// the bay through the door plane. Through the 5.4 m opening that looked in; BESIDE it the camera stood in the pit lane
// facing the building's unlit front, a flat luma-12 frame (the garage's first pose, az 33 deg, was one: the
// garage-first-frame red). Pull an eye past Z_DOOR - SP_DOOR_IN back along its own ray to that plane: the aim is
// unchanged, only the distance shortens, and it is continuous as the orbit turns. Returns the distance scale (1 =
// untouched). Pure: tests/unit/garage-panel-side.test.mjs.
const SP_DOOR_IN = 0.65;   // #11237: 0.35 -> 0.65, probed on TLX/WGX
function keepInsideDoor(eye, ox, oy, oz, zDoor) {
  const zMax = zDoor - SP_DOOR_IN;
  if (!(eye[2] > zMax) || !(oz < zMax)) return 1;
  const k = (zMax - oz) / (eye[2] - oz);
  eye[0] = ox + (eye[0] - ox) * k; eye[1] = oy + (eye[1] - oy) * k; eye[2] = zMax;
  return k;
}
// Module scope: tests project wall boards through these (#13408).
// az 0 = ahead of the nose (+Z), PI = behind the wing; see the eye vector below.
// Distances are per-view because the car is 5.4 m long and 1.9 m wide, and the
// sheet takes the right ~40% of the canvas: head-on it fits close, broadside it
// does not. SIDE and TOP get the extra pull-back their aspect actually needs
// rather than one nominal distance that crops the nose off two of the five.
const SP_VIEWS = {
  hero:  { az: Math.PI * 0.78, el: 0.30, dist: 8.35 },   // rear three-quarter
  // A SURVEY FRAMING IS NOT A GAME PRESET. `bay` / `bayFront` lived here with
  // no #cs-stack button — production data carrying a shot tool's camera. They
  // are `az` / `el` / `dist` parameters now (garage-angles CAM_ALIAS), which
  // also lets the tool sweep between them; anything a PLAYER can pick belongs
  // in this table, and everything else is a parameter.
  front: { az: 0,              el: 0.20, dist: 8.2 },
  side:  { az: Math.PI * 0.5,  el: 0.10, dist: 11.2 },
  rear:  { az: Math.PI,        el: 0.22, dist: 8.4 },
  top:   { az: Math.PI * 0.5,  el: 1.20, dist: 11.5 },
  // WING views: framed for watching the active-aero flaps travel. Both are
  // deliberately three-quarter, never head-on — the flaps rotate about the
  // car's X axis, so a dead-on view looks straight down that axis and hides
  // the travel. `aim` names the wing the camera orbits (see setSetupView);
  // `minDist` lets them sit closer than the whole-car floor. Distances come
  // from the frustum (36 deg vertical fov, ~62% usable canvas width at the
  // target). REAR-WING used to sit at 2.8 m / el 0.36 — that cropped the far
  // endplate and parked the number board in the left half. 4.6 m back and a
  // little above wing height keeps both endplates, the main plane and the
  // beam wing in the visible half.
  wingFront: { az: Math.PI * 0.30, el: 0.34, dist: 3.6, aim: "front", minDist: 2.0 },
  wingRear:  { az: Math.PI * 0.72, el: 0.50, dist: 4.6, aim: "rear",  minDist: 2.4 },
};
// The point the preview camera ORBITS and LOOKS AT. ORBIT AND AIM ARE THE SAME
// POINT, AND IT IS THE CAR'S CENTRE. These used to be [0, 0.35, -1.0] and
// [0, 0.35, 0] — a camera circling a point 1 m BEHIND the one it looked at,
// swinging the car across the frame instead of rotating it in place. The drawn
// body spans z -2.69..2.72, centre z ≈ +0.015, not 0 and not -1.
const SP_CAR_CTR = [0, 0.45, 0.245];
/** @param {*} G the js/game.js ctx façade.
 *  @param {*} deps car-drawing helpers that stay in game.js (the garage and the
 *  race share them) — the same seam js/car/car-draw.js and
 *  js/render/shared/shadow-pass.js are handed — plus game.js's render(), for
 *  the one frame a paused race needs after the arrival preview (stopPreview). */
function create(G, deps) {
Log.info("game", "SetupCamera.create");
// Stable bindings from the game.js closure.
const { $, gfx, clamp, getTeamParts } = G;
const { resolveLivery, partsVisualKey, drawAeroFlaps, teamDecalState, carDecalNum,
        drawCarDecals, carPaintMat, PAINT_DRY_DAY, MAT_REFLECT_X, render } = deps;
const surfaceOutline = typeof GarageSurfaceOutline !== "undefined" ? GarageSurfaceOutline.create(gfx) : null;

const reducedMotion = () => {
  const mv = G.store.get("motion", null);
  if (mv === "off") return false;
  if (mv === "reduce") return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
};
const arrival = GarageArrival.create($, reducedMotion, GarageArrival.bindSettings($, G.store, { preview: startArrivalPreview, changed: () => refreshPreview() }));
// THE PRE-RACE DRIVE-OUT (GarageArrival.poseOut): this room, the car rolling out,
// played by js/game.js on every RACE! with no card up (LoadingScreen.garage) while
// the circuit builds. Its pose stays "active" until stopDriveOut(), so the camera
// never falls back to the turntable framing on the held last frame.
let driveOut = null;
function startDriveOut() {
  const cfg = GarageArrival.settings(G.store.get("garageArrival", null), "raceStart");
  endHome();
  driveOutEngine(false);   // repeated launch releases its previous audio graph
  if (typeof clearSetupGestures === "function") clearSetupGestures();
  driveOut = null;
  if (!GarageArrival.plays(cfg, "raceStart")) return 0;
  // AUTOMATION skips it (LoadingScreen.isAutomation, the one gate #1294's 700 ms
  // card uses): a harness launch on software GL spent the ~10.6 s drive-out (up to 3x
  // on a stalled clock) plus awaitSoftPresent on top of a 30-90 s build and blew
  // the specs' 45 s grid wait (steering, quali). No drive-out means no studio and no
  // soft-present wait: game.js introGarage flies straight on, as with the tuner off.
  if (typeof LoadingScreen !== "undefined" && LoadingScreen.isAutomation && LoadingScreen.isAutomation()) return 0;
  // Reduce-motion plays it too, at the tuner's own pace (cfg.speed), never a
  // sped-up cut and never skipped — Start Race awaits this before the race/session
  // card (js/game.js studioDone → afterGarageOut → raceIntro).
  const play = Object.assign({}, cfg, { enabled: true });
  driveOut = { t: 0, cfg: play, motion: { eye: [0, 0, 0], aim: [0, 0, 0] } };
  if (play.sound) driveOutEngine(true);
  return Math.round(GarageArrival.wallSeconds(play, "out") * 1000 / play.speed);   // SLOW-MO included
}
// Wall ms of the drive-out still to play: stepDriveOut advances on the wall clock
// (gap capped at 0.1 s), so a stalled frame delays it rather than skipping it.
// Will a RACE! drive-out play (startDriveOut's gates)? The race-entry prewarm built an exterior nobody saw (hunt 2026-11-24 #3).
const driveOutPlays = () => !G.headlessMode && GarageArrival.plays(GarageArrival.settings(G.store.get("garageArrival", null), "raceStart"), "raceStart") &&
  !(typeof LoadingScreen !== "undefined" && LoadingScreen.isAutomation());
function driveOutLeft() {
  return driveOut ? Math.max(0, GarageArrival.wallLeft(driveOut.cfg, "out", driveOut.t) * 1000 / driveOut.cfg.speed) : 0;
}
// Stepped on the WALL clock, not the render dt the menu loop caps at 1/20 s: under
// 20 fps that cap played the car in slow motion. A gap over 0.1 s (a synchronous
// build) still only advances it 0.1 s, so a stall delays the car, never skips it.
// CUT pose from the plain GarageDepartureMotion table: the fallback when GarageDepartureWheels.samplePose is
// absent. ONE copy for the drive-out and the preview (they had drifted: only one guarded `rolling`).
function cutFallbackPose(pose, t, cfg, prev) {
  if (typeof GarageDepartureMotion === "undefined") return prev;
  const T = GarageArrival.timeline(cfg, "out"), delay = GarageArrival.duration(cfg, "out") - T.base;
  const go = T.door + T.hold + delay, rolling = Math.max(1e-9, T.settle - T.door - T.hold);
  const u = Math.max(0, Math.min(1, (t - go) / rolling));
  const motion = GarageDepartureMotion.sample(u, pose.side, prev);
  pose.x = motion.x; pose.z = motion.z; pose.yaw = motion.yaw; pose.distance = motion.distance;
  if (reducedMotion()) {
    motion.eye[0] = -4 * pose.side; motion.eye[1] = 3.2; motion.eye[2] = 15.7;
    motion.aim[0] = 3.5 * pose.side; motion.aim[1] = .65; motion.aim[2] = 7;
    pose.eye = motion.eye; pose.aim = motion.aim; pose.fov = 75;
  } else {
    pose.eye = motion.eye; pose.aim = motion.aim; pose.fov = motion.fov + cfg.fov - 54;
  }
  return motion;
}
function stepDriveOut(held = false) {
  const now = performance.now(), gap = driveOut.last ? (now - driveOut.last) / 1000 : 0;
  driveOut.last = now;
  if (!held) driveOut.t += Math.min(0.1, Math.max(0, gap)) * driveOut.cfg.speed * GarageArrival.rate(driveOut.cfg, "out", driveOut.t);
  // One pose per drive-out, filled in place (#5462 out-param); nothing keeps it past the frame.
  const pose = driveOut.pose = GarageArrival.poseOut(driveOut.t, driveOut.cfg, reducedMotion(), driveOut.pose || {});
  pose.active = true;
  // CUT: Blender table owns x/z/yaw/distance (+ camera). Other angles fall through
  // to horizontal travel below so the split wheel layers still roll.
  if (typeof GarageDepartureWheels !== "undefined" && GarageDepartureWheels.samplePose) {
    const motion = GarageDepartureWheels.samplePose(pose, driveOut.t, driveOut.cfg, driveOut.motion, { calm: reducedMotion() });
    if (motion) driveOut.motion = motion;
  } else if (driveOut.cfg.angle === "cut") driveOut.motion = cutFallbackPose(pose, driveOut.t, driveOut.cfg, driveOut.motion);
  driveOutSound(pose, gap);
  return pose;
}
// THE ENGINE ON THE WAY OUT (sound on): an idle while the shutter lifts, revs
// with the car's speed as it rolls, a chirp of wheelspin as it pulls away. Its
// own start/stop, so the race's startEngine (js/game.js, with its venue) builds
// a fresh graph exactly as it did before: stopDriveOut always stops this one.
let _outEngine = false, _outPrev = null, _outDrive = null;
// false: a start threw (#12476 R3).
function driveOutEngine(on) {
  if (on && G.soundOn && typeof GameAudio !== "undefined" && GameAudio.startEngine) {
    try {
      const team = Teams.LIST[G.teamIdx];
      if (GameAudio.setVoice) GameAudio.setVoice(team && team.engine);
      _outDrive = deps.classOn() && pickCar()?.drive || null;
      GameAudio.startEngine(); _outEngine = true; _outPrev = null;
    } catch (e) { _outEngine = false; Log.warn("audio", "garage engine failed", e); return false; }
  } else if (!on && _outEngine) {
    _outEngine = false; _outPrev = null;
    try { GameAudio.stopEngine(); if (GameAudio.setSkid) GameAudio.setSkid(0, false); } catch (_) { /* already down */ }
  }
  return true;
}
function driveOutSound(pose, gap) {
  const p = _outPrev, dx = p ? pose.x - p.x : 0, dz = p ? pose.z - p.z : 0;
  // The renderer fits this pose to the selected lane after audio samples it.
  if (!p) _outPrev = { x: pose.x, z: pose.z };
  else { p.x = pose.x; p.z = pose.z; }
  if (!_outEngine || !(gap > 0) || !p) return;
  const v = Math.hypot(dx, dz) / Math.min(0.1, gap);   // m/s along the path
  const s01 = Math.min(1, v / 12), rolling = v > 0.2;
  try {
    GameAudio.setEngine(rolling ? 0.22 + 0.35 * s01 : 0.12, 0, false, s01 * 0.2, 1,
      { throttle: rolling ? 0.45 : 0, brake: 0, slip: 0, wet: false, powertrain: _outDrive });
    if (GameAudio.setSkid) GameAudio.setSkid(rolling && v < 2.5 ? 0.35 : 0, false);
  } catch (_) { /* audio is decoration here */ }
}
// THE ARRIVAL PREVIEW (#garrival's PREVIEW IN / OUT): the tuner's saved settings
// played in this room, from the settings page — the title screen or a paused
// race — so a speed, angle or lens is judged by eye. An explicit click, so it plays
// with PLAY ARRIVAL off or reduced motion on. Its own clock on the render dt, as the
// WORK ON CAR arrival runs; it never calls arrival.start()/chrome(), whose sheet is
// not up. Played straight through it ends by itself, or on STOP PREVIEW or Escape.
// The playback controls are outside the hidden panel so touch and keyboard users
// retain an exit.
// THE EDITING TRANSPORT around STOP: PAUSE / PLAY, a frame back and forward, a
// SCRUB over the whole show with its time and caption, LOOP (play it again rather
// than end), and EDIT, which holds the frame and brings the panel back over the
// room: a setting changed there (angle, lens, crew, speed) re-poses the held frame
// at once (bindSettings' `changed`), and PREVIEW IN / OUT switch direction without
// leaving. A scrubbed or paused show holds its frame at the end instead of closing.
// Built here, once, around the shell's STOP, as arrival.js builds its angle map
// (index.html's DOM is at its shellNodes ceiling).
// THE PHASE MARKS: ticks under the scrub at each beat of the sequence (shutter,
// lane run, pause, back-in, parked, crew; going out: shutter, hold or crew clear,
// roll-out, empty lane), from GarageArrival.timeline, so a timing setting changed
// in EDIT moves them. In EDIT, JUMP TO seeks to a phase and names the held one.
// Safari draws no <datalist> ticks on a range, hence the drawn ones.
const FRAME_S = 1 / 24;
let preview = null;
function previewCfg(sequence) {
  const cfg = GarageArrival.settings(G.store.get("garageArrival", null), GarageArrival.EDIT_MOMENT[sequence]);
  cfg.enabled = true;
  if (sequence === "pitExit") cfg.speed = Math.min(4, cfg.speed * GarageArrival.PIT_EXIT_RATE);
  return cfg;
}
const previewLen = (p) => GarageArrival.duration(p.cfg, p.dir);
function previewPose(p) {
  const t = Math.min(p.t, previewLen(p));
  const pose = p.pose = GarageArrival.poseFor(p.dir)(t, p.cfg, reducedMotion(), p.pose || {});
  // PREVIEW OUT must apply the same CUT sampler as Start Race, including distance
  // for the split wheel layers — otherwise the body rolls and the spokes stay put.
  if (p.sequence === "out") {
    if (typeof GarageDepartureWheels !== "undefined" && GarageDepartureWheels.samplePose) {
      const motion = GarageDepartureWheels.samplePose(pose, t, p.cfg, p.motion || (p.motion = { eye: [0, 0, 0], aim: [0, 0, 0] }), { calm: reducedMotion() });
      if (motion) p.motion = motion;
    } else if (p.cfg.angle === "cut") p.motion = cutFallbackPose(pose, t, p.cfg, p.motion || { eye: [0, 0, 0], aim: [0, 0, 0] });
  }
  return pose;
}
/** The phases of a preview's sequence: [{ id, name, t }] by start time, inside its length. */
function previewPhases(p) {
  const T = GarageArrival.timeline(p.cfg, p.dir), len = previewLen(p), extra = len - T.base;
  const marks = p.dir === "out"
    ? [["door", "SHUTTER", 0], ["hold", extra > 0 ? "CREW CLEAR" : "HOLD", T.door], ["run", "ROLL OUT", T.door + T.hold + extra], ["gone", "EMPTY LANE", T.settle + extra]]
    : [["door", "SHUTTER", 0], ["lane", "LANE RUN", T.door], ["pause", "PAUSE", T.door + T.lane], ["back", "BACK IN", T.door + T.lane + T.pause],
      ["park", "PARKED", T.park], ["crew", "CREW", T.base]];
  // A zero-length phase (HOLD BEAT 0, no crew) gives way to the one that starts with it.
  return marks.map(([id, name, t]) => ({ id, name, t }))
    .filter((m, i, a) => m.t < len - 1e-3 && !(a[i + 1] && a[i + 1].t - m.t < 1e-3));
}
const phaseAt = (marks, t) => marks.reduce((on, m) => (m.t <= t + 1e-6 ? m : on), marks[0]);
let _tx = null;   // the bar's nodes, resolved once (#12476 R6)
function transport() {
  const stop = $("ga-preview-stop");
  if (typeof document === "undefined" || !stop || !stop.insertAdjacentHTML || $("ga-transport")) return;
  stop.insertAdjacentHTML("beforebegin", '<div id="ga-transport" role="group" aria-label="Preview playback" hidden>'
    + '<button id="ga-play" type="button" aria-pressed="false">PAUSE</button>'
    + '<button id="ga-back" type="button" aria-label="Back one frame">&lsaquo;</button>'
    + '<span id="ga-scrubber"><input id="ga-scrub" type="range" min="0" max="1000" step="1" value="0" aria-label="Preview time">'
    + '<span id="ga-marks" aria-hidden="true"></span></span>'
    + '<button id="ga-fwd" type="button" aria-label="Forward one frame">&rsaquo;</button>'
    + '<output id="ga-time"></output>'
    + '<select id="ga-phase" aria-label="Jump to phase" hidden></select>'
    + '<button id="ga-loop" type="button" aria-pressed="false">LOOP</button>'
    + '<button id="ga-edit" type="button" aria-pressed="false">EDIT</button></div>');
  $("ga-transport").appendChild(stop);
  $("ga-play").onclick = () => previewPause(!(preview && preview.paused));
  $("ga-back").onclick = () => previewSeek(preview ? preview.t - FRAME_S : 0);
  $("ga-fwd").onclick = () => previewSeek(preview ? preview.t + FRAME_S : 0);
  $("ga-scrub").oninput = (e) => previewSeek(preview ? Number(e.target.value) / 1000 * previewLen(preview) : 0);
  $("ga-phase").onchange = (e) => previewPhase(e.target.value);
  $("ga-loop").onclick = () => { if (preview) { preview.loop = !preview.loop; previewSync(); } };
  $("ga-edit").onclick = () => previewEdit(!(preview && preview.editing));
}
// The bar's readout: the play state, the scrub position, the time and the caption,
// and the phase marks, built once per cfg and direction (p.phases is cleared when either changes).
function previewSync(pose) {
  const p = preview;
  if (!p) return;
  if (!_tx) { _tx = {}; for (const k of ["transport", "play", "loop", "edit", "scrub", "time", "marks", "phase"]) _tx[k] = $("ga-" + k); }
  const n = _tx, len = previewLen(p), t = Math.min(p.t, len), set = (el, k, v) => { if (el && el[k] !== v) el[k] = v; };
  const press = (el, on) => { if (el && el.setAttribute) Dom.paintPressed(el, on); };
  set(n.play, "textContent", p.paused ? "PLAY" : "PAUSE"); press(n.play, p.paused);
  press(n.loop, p.loop); press(n.edit, p.editing);
  set(n.scrub, "value", String(Math.round(t / (len || 1) * 1000)));
  set(n.time, "textContent", t.toFixed(1) + " / " + len.toFixed(1) + " s \u00b7 " + (pose || previewPose(p)).label);
  if (!p.phases) {
    const marks = p.phases = previewPhases(p);
    set(n.marks, "innerHTML", marks.map((m) => '<i data-phase="' + m.id + '" style="left:'
      + (m.t / (len || 1) * 100).toFixed(2) + '%"></i>').join(""));
    set(n.phase, "innerHTML", marks.map((m) => '<option value="' + m.id + '">' + m.name + " \u00b7 " + m.t.toFixed(1) + " s</option>").join(""));
  }
  set(n.phase, "value", phaseAt(p.phases, t).id);
  set(n.phase, "hidden", !p.editing);
  if (n.transport && n.transport.toggleAttribute) n.transport.toggleAttribute("data-editing", p.editing);
}
/** JUMP TO: hold the first frame of a phase (by id). */
function previewPhase(id) {
  if (!preview) return;
  const m = previewPhases(preview).find((x) => x.id === id);
  if (m) previewSeek(m.t);
}
function previewPause(on) {
  if (!preview) return;
  preview.paused = !!on;
  if (!on) { if (preview.t >= previewLen(preview)) previewRewind(preview, 0); if (preview.editing) previewEdit(false); }
  previewSync();
}
// A clock jump (seek, PLAY at the end, LOOP): travel accumulators must not keep it (#12476 R2).
function previewRewind(p, t) {
  p.t = t;
  if (typeof GarageDepartureWheels !== "undefined" && GarageDepartureWheels.resetTravel) GarageDepartureWheels.resetTravel(p);
  else if (p.travel) p.travel.primed = false;
}
// A NaN dt would stick in setupPreviewAz: steppers read it as 0 (#10168 G5). Here, inside the
// ARRIVAL PREVIEW slice garage-arrival.test.mjs loads.
function finiteDt(dt) { return Number.isFinite(dt) ? dt : 0; }
function previewSeek(t) {
  if (!preview) return;
  preview.paused = true;
  previewRewind(preview, Math.max(0, Math.min(previewLen(preview), finiteDt(t))));
  previewSync();
}
// EDIT: hold the frame and show the panel over the room; off hides it again.
function previewEdit(on) {
  if (!preview) return;
  preview.editing = !!on;
  if (on) preview.paused = true;
  const inner = $("garrival-inner");
  if (inner) inner.hidden = !on;
  previewSync();
}
/** bindSettings' `changed`: a setting edited mid-preview re-poses the held frame. */
function refreshPreview() {
  if (!preview) return;
  preview.cfg = GarageArrival.carryPlayback(preview.cfg, previewCfg(preview.sequence));
  preview.phases = preview.pose = null;
  preview.t = Math.min(preview.t, previewLen(preview));
  previewSync();
}
function startArrivalPreview(dir, btn) {
  if (!dir) return stopPreview();
  const d = dir === "pitExit" || dir === "out" ? "out" : dir === "home" ? "home" : "in";
  // From EDIT, PREVIEW IN / OUT switch the running preview's direction.
  if (preview && preview.editing) {
    Object.assign(preview, { dir: d, sequence: dir, cfg: previewCfg(dir), motion: null, travel: null, phases: null, pose: null, t: 0, btn: btn || preview.btn });
    previewEdit(false); previewPause(false);
    return true;
  }
  endHome();
  const cs = $("carsetup");
  if (preview || driveOut || (cs && !cs.hidden)) return false;   // the garage or the RACE! drive-out owns the room
  transport();
  preview = { t: 0, cfg: previewCfg(dir), sequence: dir, dir: d, was: G.setupPreviewOn, btn, paused: false, loop: false, editing: false };
  Log.info("game", "SetupCamera.preview " + preview.dir);
  G.setupPreviewOn = true;
  const inner = $("garrival-inner");
  if (inner) inner.hidden = true;
  const bar = $("ga-transport");
  if (bar) bar.hidden = false;
  const stop = $("ga-preview-stop");
  if (stop) { stop.hidden = false; if (stop.focus) stop.focus(); }
  previewSync();
  return true;
}
function stepPreview(dt) {   // dt: renderSetupPreview's, already finite (#10168 G5)
  const p = preview;
  if (!p.paused) p.t += Math.min(0.1, Math.max(0, dt)) * p.cfg.speed * GarageArrival.rate(p.cfg, p.dir, p.t);
  if (p.loop && !p.paused && p.t >= previewLen(p)) previewRewind(p, 0);
  const pose = previewPose(p);
  previewSync(pose);
  if (pose.active) return pose;
  if (!p.paused) stopPreview();   // a paused or scrubbed show holds its last frame
  // This frame still holds the last pose, not the turntable's; when the show closed, its mood and bars
  // are gone already (stopPreview restored them, and no garage frame follows).
  return p.paused ? Object.assign(pose, { active: true }) : Object.assign(pose, { active: true, mood: null, bars: false });
}
function stopPreview() {
  if (!preview) return false;
  const p = preview;
  preview = null;
  sequenceLook(null);
  G.setupPreviewOn = p.was;
  const inner = $("garrival-inner");
  if (inner) inner.hidden = false;
  const stop = $("ga-preview-stop");
  if (stop) stop.hidden = true;
  const bar = $("ga-transport");
  if (bar) bar.hidden = true;
  if (p.btn && p.btn.focus) p.btn.focus();
  // A PAUSED RACE renders nothing while no tuner is open, so the garage would
  // stay on the canvas: one more frame, outside the render this may be called from.
  if (!p.was && typeof requestAnimationFrame === "function") requestAnimationFrame(() => render(0));
  return true;
}
const previewStop = $("ga-preview-stop");
if (previewStop) previewStop.onclick = stopPreview;
window.addEventListener("keydown", (e) => {
  if (!preview || e.target?.closest?.("#screen-arranger")) return;
  // Space plays / pauses and the arrows step a frame, unless a control has the key.
  const own = e.target && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName || "");
  if (e.key === " " && !own) previewPause(!preview.paused);
  else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !own && !preview.editing) previewSeek(preview.t + (e.key === "ArrowLeft" ? -FRAME_S : FRAME_S));
  else if (e.key === "Escape") stopPreview();
  else return;
  e.preventDefault();
  e.stopPropagation();   // not the settings page's door as well
}, true);
// AFTER THE RACE: endRace notes the player's result (noteResult); the next
// garage visit that is not a pit stop or a friend's lobby plays the car brought
// home, flavoured by it (GarageArrival RESULTS), once. A note over half an hour
// old is stale. PLAY ANIMATIONS and AFTER THE RACE gate it, and the harness skips
// it through LoadingScreen.isAutomation like the drive-out.
let pendingHome = null;
function noteResult(order, meta) {
  const pl = G.player;
  pendingHome = null;
  if (!pl || !Array.isArray(order) || typeof RaceCeremony === "undefined" || !RaceCeremony.eligible(G, meta)) return null;
  const pos = order.indexOf(pl) + 1;
  // The race's facts for the held title and BY RESULT lighting: the driver, the
  // fastest lap (the quickest finite best of a classified car), wet, night.
  let fast = null;
  for (const c of order) if (c && !c.retired && !c.dsq && Number.isFinite(c.best) && c.best > 0 && (!fast || c.best < fast.best)) fast = c;
  const t = typeof Tracks !== "undefined" && Tracks.LIST ? Tracks.LIST[G.trackIdx] : null, night = GarageExperience.isNight(G.raceTimeOfDay, t);
  // A season may pay a shorter table (10-6-4: six places); a sprint and a one-off race keep resultKind's default.
  const paid = G.seasonMode && !meta?.sprint && typeof SeasonCal !== "undefined" ? SeasonCal.pointsTable().length : undefined;
  return pendingHome = { result: GarageArrival.resultKind(pos, pl.dsq || pl.retired && !ResultsStory.placeLabel(pl, pl.dnf, 0), meta?.sprint, paid), pos, at: performance.now(),
    driver: String(pl.name || pl.code || ""), fastest: fast === pl, wet: /rain|wet|storm|snow/.test(G.raceWeather), night,
    grid: Number.isFinite(pl.gridPos) ? pl.gridPos : null, sprint: !!meta?.sprint,
    scene: { track: t, weather: G.raceWeather || "dry", tod: G.raceTimeOfDay || "default" } };
}
function startHome(from) {
  const p = pendingHome;
  if (!p || from === "pit" || from === "vsfriend" || from === "tt-results") return false;
  pendingHome = null;
  const cfg = GarageArrival.settings(G.store.get("garageArrival", null));
  if (!GarageArrival.plays(cfg, "afterRace") || performance.now() - p.at > 30 * 60e3) return false;
  if (typeof LoadingScreen !== "undefined" && LoadingScreen.isAutomation && LoadingScreen.isAutomation()) return false;
  endHome();
  homeScene = p.scene || null;
  arrival.start({ home: p });
  return true;
}
// PIT OUT (#4745): a stop's release, the drive-out at 1.6x in the paused bay, then done() once (closePitWork), on
// its end, SKIP / Esc or a second DONE. Tuner off, reduced motion and automation hand back at once. Bay-local and
// paused: no control to move (docs/PHYSICS.md).
let handoff = null;
const auto = () => typeof LoadingScreen !== "undefined" && LoadingScreen.isAutomation && LoadingScreen.isAutomation();
function fireHandoff(to) { const p = handoff; handoff = null; if (p) p.done(to); }
function startPitOut(done) {
  handoff = { done };
  if (!GarageArrival.plays(GarageArrival.settings(G.store.get("garageArrival", null)), "pitOut") || reducedMotion() || auto()) { fireHandoff(); return false; }
  endHome(); homeScene = null; arrival.start({ out: true, rate: GarageArrival.PIT_EXIT_RATE, skip: G.timeTrial ? "SKIP TO TIME TRIAL" : undefined });
  return true;
}
function skipPitOut() { if (!handoff) return false; arrival.finish(); fireHandoff(); return true; }
// END TIME TRIAL (#5789): the drive-in, then done() once (end, SKIP, DONE); gated as startPitOut, on PIT IN.
// SKIP TO RESULTS (#6390, Bryce's "b"): the same hand-back, done({ results: true }), straight to the lap sheet.
function startPitIn(done) {
  handoff = { done };
  if (!GarageArrival.plays(GarageArrival.settings(G.store.get("garageArrival", null)), "pitIn") || reducedMotion() || auto()) { fireHandoff(); return false; }
  endHome(); homeScene = null; arrival.start({ skip: "SKIP TO GARAGE", alt: "SKIP TO RESULTS", onAlt: () => { if (handoff) { arrival.finish(); fireHandoff({ results: true }); } } });
  return true;
}
const arrivalCar = new Float32Array(MAT_REFLECT_X);
Scopes.register("race", { id: "garage-home", on: ["start"], exit: () => { pendingHome = null; } });
// A standalone, non-track, non-player render path for the #carsetup screen:
// openSetup() has no `player`/`cars` yet (makeCars() only runs at race-start),
// so the studio() rig (buildStudioRig in js/game.js) can't be reused — it hard-depends
// on player.px/track. This is the same ring-of-lamps energy math, anchored at
// the world origin instead of the player's track position.
let setupPreviewAz = 0.6;
// Preview CAMERA state. az/el/dist are a real orbit the player drives (drag on
// the canvas, wheel/pinch to zoom, preset chips in #cs-view), and SPIN is a
// toggle over the top of it rather than the whole interaction — a fixed
// turntable makes inspecting the part you just bought a wait for it to come
// back around.
// Defaults: eye y 2.0 at dist 8.35 over a target at y 0.35 is an elevation of
// atan2(1.65, 8.5).
const SP_EL_DEF = Math.atan2(1.65, 8.5), SP_DIST_DEF = 8.35;
// Half the car's BROADSIDE footprint (~5.95 m drawn) plus ~5% margin.
// Was 3.35 (~12%), then 3.15 after honest WGX off-axis projection. 3.10 is a
// hair closer on desktop after the view-matrix fix landed (1440x900 ~8.40 m).
const SP_FIT_HALF_W = 3.10;
// How far the AUTOMATIC turntable may back off. Deliberately under the MANUAL
// zoom ceiling SP_DIST_MAX: a player who zooms out that far asked for the wide
// shot, whereas the auto fit reaching it means the fit diverged. js/garage/scene.js
// notes a camera at 15 m "is outside the bay on at least one axis nearly
// always". Any turntable radius past 6.4 m crosses the door plane (Z_DOOR) on the
// front arc; keepInsideDoor below holds the eye inside it.
const SP_FIT_DIST_MAX = 11;
// The garage environment — bay shell, truss, LED fixtures, pit equipment, team
// dress, floor and light rig — lives in js/garage/scene.js. It owns the
// frame clear colour too: every surface in there fades to exactly BACKDROP at
// its far edge, so the room has no silhouette against the void.
let setupPreviewEl = SP_EL_DEF, setupPreviewDist = SP_DIST_DEF;
// PHOTO STUDIO backs a whole-car view off once, to fit beside its panel (#16042); after that the zoom is the player's.
let _photoFit = false;
let setupPreviewSpin = true;
// GARAGE active-aero demo. `setupPreviewXOn` is the button; `setupPreviewAeroX`
// is the flap TRAVEL that the draw reads, eased toward it at the same rates the
// car uses on track — so the garage shows the wings MOVING, at the real speed,
// rather than snapping between two poses.
let setupPreviewXOn = false, setupPreviewAeroX = 0;
// Orbit limits: never underneath the floor plane, never past straight down, and
// close enough to read a decal without clipping into the nose.
const SP_EL_MIN = 0, SP_EL_MAX = 1.30, SP_DIST_MIN = 4.6, SP_DIST_MAX = 15, SP_DIST_FREE_MIN = 0.3;
const SP_ORBIT_DEF = SP_CAR_CTR.slice(), SP_TGT_DEF = SP_CAR_CTR.slice();
let setupPreviewOrbit = SP_ORBIT_DEF.slice(), setupPreviewTgt = SP_TGT_DEF.slice();
let setupPreviewMinDist = 0, setupPreviewFree = false;   // 0 = use the global SP_DIST_MIN; free = a dev shot may leave the player's range
// lens (dev shot only, __apex.garageFrame fov/centre): { fov deg, centre } — a matched-lens
// reference frame: its own vertical fov, no panel lens shift, no auto recentre. null = the player's camera.
let setupPreviewLens = null;
// The player's orbit floor is 0 (never under the car) and a view's minDist; a
// survey tool asking to look UP at a wing from the floor needs neither, and
// setSetupFree lifts both until the next preset. Nothing the player can reach.
const spElMin = () => (setupPreviewFree ? -SP_EL_MAX : SP_EL_MIN);
const spDistMin = () => (setupPreviewFree ? SP_DIST_FREE_MIN : (setupPreviewMinDist || SP_DIST_MIN));
// Last frame's RESOLVED framing, for __apex.garageCam(). Read-only telemetry.
let _spEffDist = 0, _spEffFit = 0, _spEffPanel = 0;
// THE GARAGE'S CLOCK. The bay's washer flickers on three sines of whatever
// clock live() gets, so under performance.now() two captures at different WALL
// instants light the room differently — a held render clock did not hold the
// garage. Measurements: tools/shot/garage-angles.mjs header.
const ambientClock = GarageExperience.clock(performance.now());
function garageNow() {
  return G.skyHold ? G.skyT * 1000 : ambientClock.step(performance.now(), !document.hidden && !reducedMotion() && (!home.active || home.moving));
}
// PAN — a translation of the whole rig (orbit centre AND look-at) in car-local
// metres. Orbit and zoom alone can only ever circle the same point, so there is
// no way to walk along the car and study one end of it up close; you can only
// back off until the whole car fits. Pan is what makes the preview a camera you
// move rather than a turntable you watch.
let setupPreviewPan = [0, 0, 0];
const _spAim = [0, 0, 0];
// Bounds are a box around the car (~5.4 m long, ~1.9 m wide), sized so you can
// reach past either end and either flank but not lose the car off screen.
const SP_PAN_X = 2.2, SP_PAN_Z = 3.4;
// Mid-chord of one flap, in car-local metres — what a wing view aims at. Read
// from the same Car3D anchors the flaps are drawn from, so the framing follows
// the player's own AERO part instead of a fixed guess.
function flapAimPoint(which) {
  const aSt = teamDecalState(Teams.LIST[G.teamIdx], true);
  return Car3D.aeroFlapAim(aSt.val, which, aSt.aero);
}
let setupPreviewView = "hero";
function setSetupView(name) {
  const v = SP_VIEWS[name];
  if (!v) return;
  setupPreviewView = name;
  GarageScene.spot(name);   // the work lamp wheels over to what the preset frames
  setupPreviewFree = false;   // a preset is the player's range again
  setupPreviewLens = null;   // and its own lens
  setupPreviewAz = v.az; setupPreviewEl = v.el; setupPreviewDist = v.dist;
  // A preset is an absolute framing, so it also drops any pan the player had
  // walked in — otherwise "show me the rear wing" shows them the rear wing plus
  // whatever two metres of offset they were still carrying.
  setupPreviewPan[0] = setupPreviewPan[1] = setupPreviewPan[2] = 0;
  if (v.aim) {
    // Orbit AND look at the flap itself, so the wing stays centred at every
    // turntable angle instead of swinging out of frame the way a car-centred
    // orbit does once you are 2.5 m away.
    const p = flapAimPoint(v.aim);
    setupPreviewOrbit = p.slice(); setupPreviewTgt = p.slice();
    setupPreviewMinDist = v.minDist || 0;
  } else {
    setupPreviewOrbit = SP_ORBIT_DEF.slice(); setupPreviewTgt = SP_TGT_DEF.slice();
    setupPreviewMinDist = 0;
  }
  _photoFit = !v.aim;   // a close-up keeps its own distance
  // Picking a view means "hold it there" — leaving the turntable running would
  // immediately rotate away from the angle that was just asked for.
  setSetupSpin(false);
}
function setSetupSpin(on) {
  setupPreviewSpin = !!on;
  const b = $("cs-view-spin");
  // `active` drives the lit style (and is what AriaState reads); the attribute
  // is set here too so the state is correct before AriaState's observer fires.
  if (b) {
    b.classList.toggle("active", setupPreviewSpin);
    Dom.paintPressed(b, setupPreviewSpin);
  }
}
// Ease the garage flaps at the SAME asymmetric rates the car uses on track (see
// X_OPEN_RATE / X_CLOSE_RATE) — the snap-shut is half the character of the
// system, and a garage that opened and closed at one speed would missell it.
// Its own function so the frame loop and __apex.garageStep() cannot drift:
// reachable only from inside the rAF render, the preview animation would be
// untestable, and an untested animation is one you find out about from a player.
function stepSetupAero(dt) {
  const want = setupPreviewXOn ? 1 : 0;
  const rate = want > setupPreviewAeroX ? X_OPEN_RATE : X_CLOSE_RATE;
  const step = rate * Math.min(dt, 0.1);
  setupPreviewAeroX = clamp(setupPreviewAeroX + Math.sign(want - setupPreviewAeroX) * step,
                            Math.min(setupPreviewAeroX, want), Math.max(setupPreviewAeroX, want));
}
function setSetupAero(on, opts) {
  setupPreviewXOn = !!on;
  // The button changes the flaps ONLY. It used to snap the view to wingRear;
  // the player's camera (turntable, preset, zoom, pan) stays where they left it
  // (Bryce 2026-10-20). `opts` stays for callers that still pass keepCam.
  const b = $("cs-aero");
  if (b) {
    // `active` drives the lit style (and is what AriaState reads); the attribute
    // is set here too so the state is correct before AriaState's observer fires.
    b.classList.toggle("active", setupPreviewXOn);
    Dom.paintPressed(b, setupPreviewXOn);
    const v = b.querySelector(".cs-aero-val");
    if (v) v.textContent = setupPreviewXOn ? "STRAIGHT MODE" : "CORNER MODE";
  }
}
function setupZoom(mul) {
  // A zoom takes the distance off the turntable (#5034). While it spins the frame draws
  // max(stored, fit), so a press moved a number the camera did not use: start from the
  // DRAWN distance and stop the spin, as an orbit, a pan and a preset already do.
  if (setupPreviewSpin && !home.active) { if (_spEffDist > 0) setupPreviewDist = _spEffDist; setSetupSpin(false); }
  setupPreviewDist = clamp(setupPreviewDist * mul, spDistMin(), SP_DIST_MAX);
}
// Move the rig sideways / along the car, in the SCREEN's frame rather than the
// car's: "left" has to mean left as seen, or the control inverts itself as soon
// as the turntable carries you past the nose. At azimuth `az` the camera's
// horizontal right vector is (cos az, 0, -sin az) and its forward is
// (-sin az, 0, -cos az); strafe and dolly ride those.
function setupPan(strafe, dolly) {
  if (!strafe && !dolly) return;
  const ca = Math.cos(setupPreviewAz), sa = Math.sin(setupPreviewAz);
  setupPreviewPan[0] = clamp(setupPreviewPan[0] + strafe * ca - dolly * sa, -SP_PAN_X, SP_PAN_X);
  setupPreviewPan[2] = clamp(setupPreviewPan[2] - strafe * sa - dolly * ca, -SP_PAN_Z, SP_PAN_Z);
  // Panning is aiming. Leaving the turntable running would immediately carry the
  // camera away from whatever was just framed, exactly as picking a view does.
  setSetupSpin(false);
}
// One discrete step of the on-screen orbit controls (keyboard activation).
function nudgeSetupCam(dAz, dEl, zoom) {
  if (dAz) { setupPreviewAz += dAz; setSetupSpin(false); }
  if (dEl) { setupPreviewEl = clamp(setupPreviewEl + dEl, spElMin(), SP_EL_MAX); setSetupSpin(false); }
  if (zoom) setupZoom(zoom);
}
// A HELD control, as per-second rates applied by the frame loop. This started as
// a setInterval and read as a stutter: the render loop saturates the main thread
// under software GL, so a 55 ms timer was only serviced every ~240 ms. Rates on
// the frame clock are smooth at any frame rate and correct on a fast machine
// too, where a fixed timer would instead have moved in visible jumps.
let spHeld = null;   // {az, el, zoom, strafe, dolly} — per second
const SP_RATE = { az: 1.8, el: 1.0, zoom: 2.4, pan: 1.5 };
function applyHeldSetupCam(dt) {
  if (!spHeld) return;
  dt = finiteDt(dt);
  if (spHeld.az) { setupPreviewAz += spHeld.az * dt; setSetupSpin(false); }
  if (spHeld.el) {
    setupPreviewEl = clamp(setupPreviewEl + spHeld.el * dt, spElMin(), SP_EL_MAX);
    setSetupSpin(false);
  }
  if (spHeld.zoom) setupZoom(Math.pow(spHeld.zoom, dt));
  if (spHeld.strafe || spHeld.dolly)
    setupPan((spHeld.strafe || 0) * dt, (spHeld.dolly || 0) * dt);
}
function resetSetupCam() {
  clearSetupGestures();
  endHome();
  arrival.cancel();
  setupPreviewAz = 0.6;
  setupPreviewEl = SP_EL_DEF;
  setupPreviewDist = SP_DIST_DEF;
  setupPreviewPan[0] = setupPreviewPan[1] = setupPreviewPan[2] = 0;
  // …and the FRAMING, which az/el/dist do not carry. A WING or BRAKES preset
  // aims the camera by moving the orbit point and the look-at (setSetupAim /
  // garageFrame) and tightens minDist; resetting only the three angles left the
  // turntable spinning about the wing with a close-up minimum, which is exactly
  // the "reopened on somebody's last drag" state this reset exists to prevent.
  setupPreviewOrbit = SP_ORBIT_DEF.slice();
  setupPreviewTgt = SP_TGT_DEF.slice();
  setupPreviewMinDist = 0;
  setupPreviewFree = false;
  setSetupSpin(true);
}
// Rebuild-on-change only (not per-frame): keyed by team + resolved parts tiers,
// mirroring the playerBodyMesh/cockpitBodyMesh cache-key pattern. The meshes
// live in GarageScene's six-slot LRU, which frees what it evicts — no leak.
let _spMesh = null, _spMeshKey = "", _spHull = null, _spBase = null, departureWheels = null;
let previewWorn = false, appliedWorn = false;
let _spWheelDistance = 0, _spWheelSteer = 0;
// The key carries the livery ID, not its colours: a paint edit drops EVERY cached car.
// The wings are drawn beside the mesh (drawAeroFlaps), from CarMesh's flap caches
// keyed on colour and finish: the old paint job's flaps go too, or a session of
// edits kept every one (M1). Released on the first garage frame AFTER the bust,
// right after drawAeroFlaps stamped the new paint job: every set not drawn since
// the bust goes. Released at the bust itself, the old job (drawn a frame ago)
// survived unless frames had stalled 2 s, so 1 or 2 sets stayed by frame timing.
let _flapBustAt = 0;
const _pk = { now: [], was: [], val: null };   // previewKey's stamp memo (below)
function spMeshBust() {
  _spMeshKey = ""; _pk.val = null; GarageScene.dropPreviewMeshes();
  if (departureWheels) departureWheels.release();
  _flapBustAt = typeof performance !== "undefined" ? performance.now() : 0;
}
function garageSeat() {
  const team = Teams.LIST[G.teamIdx];
  if (typeof GarageScene !== "undefined" && GarageScene.seatDriverAt)
    return GarageScene.seatDriverAt(team, G.driverIdx);
  const seats = (typeof Career !== "undefined" && Career.gridDrivers)
    ? (Career.gridDrivers(team) || team.drivers) : team.drivers;
  return (seats && seats[G.driverIdx]) || (seats && seats[0]) || null;
}
// driverIdx, not drivers[0]: the turntable shows YOUR car, so it wears the
// helmet of the seat you picked. In the key too, or switching seats keeps
// the mesh you were already looking at. Career.gridDrivers() is the MY TEAM
// pair when a second driver is hired.
// Ten legends share num 1, so the player's Legends slot keys on the code too.
function seatTag(team, seat) { return (seat && seat.num) + (team.legends && seat ? ":" + seat.code : ""); }
// previewKey runs 2x per Home frame (getSetupPreviewMesh, prebuildKey) and
// partsVisualKey resolves the whole setup (Parts.getVisualTiers) each time. A
// raw-input stamp gates it (perf hunt 9): the team (its engine picks the
// supplier-locked fallbacks; legends what seatTag adds), every fitted part id, the
// legality era, the livery id, the seat (num + code, what seatTag reads), the
// career save (and its fitted-parts object), the store revision, the live paint draft and classOn (off, a picked class's
// parts give way to the F1 build's, #14516, #14592). spMeshBust clears it.
// The fitted parts themselves are NOT re-read per frame (getTeamParts returns a fresh spread): every write
// goes through saveTeamParts (a store.set bumping store.rev, or a new c.fitted + Career.save), so the stamp
// misses and the parts are read only on a miss (via partsVisualKey).
function previewKey() {
  const team = Teams.LIST[G.teamIdx], seat = garageSeat(), st = _pk.now;
  st.length = 0;
  st.push(team, team.id, team.engine, team.legends, G.getLiveryId(team.id), seat && seat.num, seat && seat.code,
    Parts.legalityKey ? Parts.legalityKey() : "", typeof GameStore !== "undefined" && GameStore.store?.rev,
    Career.inCareer() && Career.data(), Career.inCareer() && Career.data()?.fitted, G.livDraftOverride, deps.classOn());
  if (_pk.val !== null && st.length === _pk.was.length) {
    let i = 0;
    while (i < st.length && st[i] === _pk.was[i]) i++;
    if (i === st.length) return _pk.val;
  }
  _pk.was.length = st.length;
  for (let i = 0; i < st.length; i++) _pk.was[i] = st[i];
  _pk.val = team.id + ":" + partsVisualKey(team.id) + ":" + seatTag(team, seat);
  return _pk.val;
}
function getSetupPreviewMesh() {
  const team = Teams.LIST[G.teamIdx];
  const seat = garageSeat();
  const createWheels = (typeof GarageDepartureWheels !== "undefined" && GarageDepartureWheels.create)
    || (typeof CarWheels !== "undefined" && CarWheels.createGarage);
  const split = typeof createWheels === "function";
  const key = previewKey() + (split ? "|wheels" : "");
  const worn = previewWorn && GfxQuality.feature("tyreWearVisual");
  if (key !== _spMeshKey || worn !== appliedWorn) {
    const liv = resolveLivery(team);
    const parts = Parts.getVisualTiers(getTeamParts(team.id), team);
    const hullKey = hullKeyOf(team.id, partsVisualKey(team.id), seatTag(team, seat), liv) + (split ? "|wheels" : "");
    // A FINISH tap changes surface ids only: when every other build input matches the last build, re-finish
    // its kept pre-finish surfaces (Car3D.refinish, a full build's output) instead of rebuilding the car.
    const skip = new Set(Car3D.FINISH_FIELDS), baseKey = key + "|" + (typeof CarShade !== "undefined" && CarShade.on(team.id)) + "|" + JSON.stringify(liv, function (k, v) { return this === liv && skip.has(k) ? undefined : v; });
    // Car3D.heroCopy / garageDetail: the EXTREME (heroCar) body here, the car seen closest; an unchanged build below.
    const ent = GarageScene.previewMesh(key, hullKey, () => (Car3D.heroCopy || ((d) => d))(_spBase && _spBase.key === baseKey ? Car3D.refinish(_spBase.data, liv)
      : (_spBase = { key: baseKey, hullKey, data: Car3D.build(liv.c1, liv.c2, {
        livery: liv, refinish: true, noWheels: split,
        // Same hull key = same geometry (a colour-only livery change): the last build's smoothing prep carries
        // over (Car3D.build shadeKeep), ~60% of a first-visit build. No extra cache: _spBase already holds it.
        shadeKeep: _spBase && _spBase.hullKey === hullKey && _spBase.data._refinish ? _spBase.data._refinish.keep : undefined,
        teamId: team.id,   // per-team chassis style shows in the setup turntable too
        num: seat && seat.num,
        helmetKey: team.legends && seat ? seat.code : undefined,   // the legend's own lid, not a shared #1
        parts,
        ...(Car3D.garageDetail ? Car3D.garageDetail() : null),
      }) }).data));
    if (split) {
      if (!departureWheels) departureWheels = createWheels(gfx);
      departureWheels.prepare(key, liv, Car3D.appearanceParts(parts, liv), worn);
    }
    appliedWorn = worn;
    _spMesh = ent.mesh; _spHull = ent.hull;   // hull: silhouette proxy for the turntable re-centre
    _spMeshKey = key;
  }
  return _spMesh;
}
// Optional, detached circuit slice shared by every garage camera/animation.
const exteriorLamps = { lampLevel: .26, poolEnergy: .55 };
let /** @type {ReturnType<typeof GarageExterior.create> | null} */ exterior = null, exteriorBoot = null, exteriorBootKey = "", exteriorEpoch = 0, exteriorDrawn = false;
let exteriorSelection = null, exteriorRequested = null, exteriorHeld = null, exteriorSequence = false, exteriorVisible = false, exteriorLight = null, exteriorAnchor = null;
const exteriorSkyInv = new Float32Array(16);
// OUTSIDE (#5660): a drive-out / pit drive-in shows the session's circuit (trackIdx), not the garage's next race;
// the way home, the one it ended in. `session`: a race-settings prewarm, keyed as RACE! will key it.
let homeScene = null;
function exteriorPick(ctx, session) {
  const arriving = !driveOut && !!(arrival.state && arrival.state.active), seq = !!driveOut || arriving, pin = arriving && homeScene;
  const t = pin ? pin.track : (session || seq) && Tracks.LIST[G.trackIdx] || ctx.track, team = Teams.LIST[G.teamIdx];
  const tod = pin ? pin.tod : home.active && home.mode === "night" ? "night" : G.raceTimeOfDay || "default", weather = pin ? pin.weather : G.raceWeather || "dry";
  const night = GarageExperience.isNight(tod, t);
  const p = exteriorSelection;
  if (!p || p.trackId !== (t && t.id) || p.teamId !== (team && team.id) || p.weather !== weather || p.tod !== tod || p.night !== night)
    exteriorSelection = { trackId: t && t.id, teamId: team && team.id, def: t, weather, tod, night };
  return exteriorSelection;
}
function prepareExterior(ctx, pose, session) {
  if (!deps.prepareExterior || ctx.studio) return false;
  const selection = exteriorPick(ctx, session), sequence = !!(pose && pose.active);
  if (sequence && !exteriorSequence) { exteriorHeld = selection; exteriorVisible = !!(exterior && exterior.ready(selection)); }
  if (!sequence) { exteriorHeld = null; exteriorVisible = true; }
  exteriorSequence = sequence;
  const pick = exteriorHeld || selection;
  if (!exterior && !exteriorBoot && exteriorBootKey !== pick.trackId) {
    const generation = ++exteriorEpoch; exteriorBootKey = pick.trackId;
    exteriorBoot = deps.prepareExterior(pick.trackId).then((def) => {
      if (generation !== exteriorEpoch || !def || typeof GarageExterior === "undefined") return;
      exterior = GarageExterior.create({ gfx, load: (choice) => deps.prepareExterior(choice.trackId), sliceMs: exteriorSliceMs,
        onChange: (state) => { exteriorLight = null; exteriorAnchor = state.anchor || null; if (state.status === "failed") Log.warn("game", "garage exterior unavailable: " + state.error); } });
      exteriorRequested = exteriorHeld || exteriorSelection; exterior.request(exteriorRequested);
    }).catch((e) => { Log.warn("game", "garage exterior preparation failed: " + e.message); })
      .finally(() => { if (generation === exteriorEpoch) exteriorBoot = null; });
  }
  if (exterior && exteriorRequested !== pick) { exteriorRequested = pick; exteriorLight = null; exterior.request(pick); }
  // A late result may appear behind a CLOSED shutter, never halfway through a shot.
  if (sequence && pose.door < .02 && exterior && exterior.ready()) exteriorVisible = true;
  return !!(exterior && exterior.ready() && exteriorVisible);
}
// READY TO SHOW (#5660): the drive-out's cover (game.js studioShown) and an arrival's clock wait on this: built for
// this pick, or never buildable. A load past EXTERIOR_WAIT_MS releases the show on the room's backdrop, logged.
const EXTERIOR_WAIT_MS = 12000;
let exteriorWait = { pick: null, at: 0 }, exteriorWaitSeen = -Infinity;
// Only a held show hurries the build: a sliced prewarm starved the setup garage (garage-pick-cost).
function exteriorSliceMs() { return performance.now() - exteriorWaitSeen < 250 ? 6 : 0; }
function exteriorSettled(built) {
  const ctx = deps.prepareExterior ? built || garageCtx() : null;   // `built`: the frame's own ctx, so an arrival frame builds it once
  if (!ctx || ctx.studio) return true;
  const pick = exteriorHeld || exteriorPick(ctx), st = exterior ? exterior.state() : null;
  const dead = st ? st.trackId === pick.trackId && (st.status === "unsupported" || st.status === "failed")
    : !exteriorBoot && exteriorBootKey === pick.trackId;
  if (dead || (exterior && exterior.ready(pick))) { exteriorWait.pick = null; return true; }
  const now = performance.now();
  if (exteriorWait.pick !== pick) exteriorWait = { pick, at: now };
  if (now - exteriorWait.at < EXTERIOR_WAIT_MS) { exteriorWaitSeen = now; return false; }
  if (exteriorWait.at > 0) { exteriorWait.at = -Infinity; Log.warn("game", "garage exterior not ready: the sequence plays without it", st); }
  return true;
}
// THE RACE! DRIVE-OUT UNDER ITS COVER (game.js render → studioShown lifts the cover on a frame that reports drawn):
// a held frame reports not drawn until the circuit outside is ready, so the car's first visible frame has it.
function driveOutCovered(hold) { return !!(hold && driveOut) && !exteriorSettled(); }
function exteriorLighting() {
  if (exteriorLight) return exteriorLight;
  const light = exterior.lighting(), yaw = exteriorAnchor ? exteriorAnchor.yaw : 0;
  const c = Math.cos(yaw), s = Math.sin(yaw), x = light.sunDir[0], z = light.sunDir[2];
  light.sunDir[0] = x * c - z * s; light.sunDir[2] = x * s + z * c;
  light.sky.sunDir = light.sunDir;
  // Interior lamp rig stays the key; selected exterior conditions supply daylight/fog.
  for (let i = 0; i < 3; i++) { light.sunColor[i] *= .55; light.ambientSky[i] *= .55; light.ambientGround[i] *= .55; }
  return exteriorLight = light;
}
// `hard`: free the built set too (race start). A garage close parks it for the next open (exterior.js park, #6401).
function releaseExterior(hard) {
  exteriorEpoch++; exteriorBoot = null; exteriorBootKey = ""; exteriorDrawn = false;
  if (exterior) exterior.release(hard);
  exteriorRequested = null; exteriorHeld = null; exteriorSequence = false; exteriorVisible = false; exteriorLight = null; exteriorAnchor = null;
}
// The ROOM's view of the game beyond the car (GarageScene.draw's ctx): the
// circuit the next race runs at — the career's calendar, the free-play season's,
// else the picker's — its weather and hour, and the career's tally for the wall.
// `asSetup`: the ctx the SETUP garage will draw with, even while the title's
// Home session borrows the room (GaragePrebuild keys and builds the room on it).
// One reused ctx object per frame — GarageScene.draw / live / ctxKey read it
// synchronously, so a fresh {} (+ results.filter) every orbit frame was GC only.
const _garageCtx = {
  track: null, weather: null, tod: null, night: false, wins: 0, licenceTrophies: 0, last: null,
  sponsor: null, career: false, round: 0, spin: false, achievements: null,
  sceneNow: 0, ambient: true, studio: false, unlimited: false,
};
let _winsCacheRef = null, _winsCacheN = -1, _winsCacheV = 0;
// Career.sponsor() and CareerExperience.garageMetadata() (state() + totals) were
// re-derived on EVERY garage frame; they only move with a save write (store.rev),
// a different career/results array, a new result or history row, or a round.
let _cmRev = -1, _cmC = null, _cmN = -1, _cmH = -1, _cmRound = -1, _cmSponsor = null, _cmAch = null;
let _licRev = -1, _licV = 0;   // DriverLicence.extraTrophies, keyed on G.store.rev
function garageCtx(asSetup = false) {
  const c = Career.inCareer() ? Career.data() : null, h = home.active && !asSetup;
  const t = c ? (Career.calendar ? Career.calendar() : Tracks.SEASON)[c.season.round % (Career.calendar ? Career.calendar() : Tracks.SEASON).length]
          : (G.seasonMode && G.season) ? SeasonCal.track(G.season.round) : Tracks.LIST[G.trackIdx];
  const ctx = _garageCtx;
  ctx.track = t;
  ctx.weather = G.raceWeather;
  ctx.tod = G.raceTimeOfDay;
  ctx.night = h ? home.mode === "night"
    : GarageExperience.isNight(G.raceTimeOfDay, t);   // dusk and dawn light the bay as night, like exteriorPick (#6885 1B)
  ctx.bayNight = ctx.night;   // the garage's own hour: GarageScene.moodCtx keys the bay geometry on it (#4965)
  if (c) {
    const n = c.results.length;
    // Keyed on the array too: another slot with the same result count kept the
    // previous slot's win tally on the wall.
    if (n !== _winsCacheN || c.results !== _winsCacheRef) {
      let w = 0;
      for (let i = 0; i < n; i++) if (c.results[i].p === 1) w++;
      _winsCacheRef = c.results; _winsCacheN = n; _winsCacheV = w;
    }
    ctx.wins = _winsCacheV;
    ctx.last = n ? c.results[n - 1] : null;
    const hn = Array.isArray(c.history) ? c.history.length : 0;
    if (G.store.rev !== _cmRev || c !== _cmC || n !== _cmN || hn !== _cmH || c.season.round !== _cmRound) {
      _cmRev = G.store.rev; _cmC = c; _cmN = n; _cmH = hn; _cmRound = c.season.round;
      _cmSponsor = Career.sponsor();
      _cmAch = typeof CareerExperience !== "undefined" ? CareerExperience.garageMetadata() : null;
    }
    ctx.sponsor = _cmSponsor;
    ctx.career = true;
    ctx.round = c.season.round;
  } else {
    ctx.wins = 0; ctx.last = null; ctx.sponsor = null; ctx.career = false; ctx.round = 0;
  }
  if (G.store.rev !== _licRev) {   // a full licence snapshot reads five save rows: once per store write, not per frame
    try { _licV = DriverLicence.extraTrophies() | 0; _licRev = G.store.rev; } catch (_) { _licV = 0; /* LAZY_CAREER */ }
  }
  ctx.licenceTrophies = _licV;
  ctx.spin = setupPreviewSpin;
  ctx.achievements = c ? _cmAch : typeof CareerExperience !== "undefined" ? CareerExperience.garageMetadata() : null;
  ctx.sceneNow = asSetup ? ambientClock.value : garageNow();
  ctx.ambient = !reducedMotion() && (!h || home.moving);
  ctx.studio = !!(h && home.mode === "studio");
  ctx.unlimited = !!G.unlimitedBudget;   // the wall BUDGET board reads FREE BUILD, like the DOM sheet
  return typeof GarageScene !== "undefined" && GarageScene.moodCtx ? GarageScene.moodCtx(ctx) : ctx;
}
function captureCamera() {
  return { az: setupPreviewAz, el: setupPreviewEl, dist: setupPreviewDist, spin: setupPreviewSpin,
    orbit: setupPreviewOrbit.slice(), target: setupPreviewTgt.slice(), pan: setupPreviewPan.slice(),
    minDist: setupPreviewMinDist, photoFit: _photoFit, free: setupPreviewFree, xOn: setupPreviewXOn, aeroX: setupPreviewAeroX, view: setupPreviewView };
}
function restoreCamera(s) {
  if (!s) return;
  setupPreviewAz = s.az; setupPreviewEl = s.el; setupPreviewDist = s.dist;
  setupPreviewOrbit = s.orbit.slice(); setupPreviewTgt = s.target.slice(); setupPreviewPan = s.pan.slice();
  _photoFit = !!s.photoFit; setupPreviewMinDist = s.minDist; setupPreviewFree = s.free; setupPreviewAeroX = s.aeroX;
  setSetupAero(s.xOn);   // through the button: its label and aria-pressed follow the flaps (#5045)
  setupPreviewView = s.view; GarageScene.spot(s.view); setSetupSpin(s.spin);
}
function setHomeView(name, pose) {
  setSetupView(name);
  setupPreviewAz = pose.az; setupPreviewEl = pose.el; setupPreviewDist = pose.dist;
}
const home = GarageExperience.homeSession({ capture: captureCamera, restore: restoreCamera, view: setHomeView }, reducedMotion);
function beginHome(mode, opts) {
  if (preview || driveOut || ($("carsetup") && !$("carsetup").hidden)) return false;
  return home.begin(mode, opts);
}
function endHome() { return home.end(); }
const _spProj = new Float32Array(16), _spView = new Float32Array(16), _spVP = new Float32Array(16);
let _spStockFov = 36;
const _spInvProj = new Float32Array(16);
const _spEye = [0, 0, 0], _spUp = [0, 1, 0], _spSun = [0, 0.86, 0.51];
const _spLiv = () => resolveLivery(Teams.LIST[G.teamIdx]);   // memoised on store.rev
// Phone fill-rate. The bay shares the race framebuffer and the governor never
// ticks here, so 0.72 brings a 1.5× phone back to about 1× CSS pixels, including
// the pixels hidden by the sheet. RESOLUTION on HIGH or MAX is the player asking
// for a sharp picture, so the bay then keeps the race's scale (#15768). Restored
// on the first world frame (endGarageRes). Photo studio stays sharp.
const GARAGE_PHONE_SCALE = 0.72;
let _resPinned = false, _resPrev = 1, _resSet = 1, _resPick = "";
const resPick = () => { const { defaultResMode } = UiScale; return G.store.get("resMode", defaultResMode()); };   // as js/ui/scale.js reads it
function pinGarageRes() {
  if (!gfx.isMobile || !gfx.setRenderScale || !gfx.getRenderScale) return;
  const pick = resPick();
  if (_resPinned && pick !== _resPick) endGarageRes();
  if (_resPinned || pick === "high" || pick === "max") return;
  const cur = gfx.getRenderScale();
  _resPrev = cur;
  _resPick = pick;
  _resPinned = true;
  if (cur > GARAGE_PHONE_SCALE + 0.02) gfx.setRenderScale(GARAGE_PHONE_SCALE);
  _resSet = gfx.getRenderScale();
}
function endGarageRes() {
  if (!_resPinned) return;
  _resPinned = false;
  // A RESOLUTION pick under the pin has set its own scale (applyResMode): keep that one.
  if (Math.abs(gfx.getRenderScale() - _resSet) < 0.01) gfx.setRenderScale(_resPrev || 1);
}
// Panel coverage does not move with the turntable. Cache the rects until the
// canvas, the sheet, the camera strip, or CSS zoom actually changes.
const _covPr = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
const _covCr = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
// #4974: the size/zoom stamp is compared as scalars in two reused arrays (the scene.js roomStamp
// idiom), not joined into a ~60-char key string every turntable frame.
const _covNow = [], _covWas = [];
let _covX = 0, _covY = 0, _covPane = null, _covPanel = null, _covCanvas = null, _covCam = null;
function _stampRect(out, r) {
  out.left = r.left; out.top = r.top; out.width = r.width; out.height = r.height;
  out.right = r.right; out.bottom = r.bottom;
  return out;
}
const BAY_MIN_MS = 24, BAY_GAP_MS = 250;
let _bayAt = 0, _bayAcc = 0, _bayBusy = true, refusal = "";   // refusal: why the last bay frame drew nothing (the curtain's hold reason, #7908)
let pickCar = (_update = false) => null;
// Load on the first menu visit, independent of renderer readiness or a trip to the bay.
const modelBay = $("carsetup");
if (modelBay?.ownerDocument?.baseURI && typeof MutationObserver !== "undefined") {
  const menus = [modelBay, G.els.select, $("race-settings")].filter(Boolean);
  const loadPicker = () => {
    if (menus.every(el => el.hidden)) return;
    bayWatch.disconnect();
    const base = new URL("car-studio/", document.baseURI);
    // The per-class cockpit scope (#12898, js/camera/cockpit-class.js) lands beside the class picker; a miss keeps F1's.
    // Some engines cache a failed import() until reload, so offline asks fetch() first (the SW cache still answers).
    const reach = globalThis.navigator?.onLine === false
      ? Promise.all(["garage.mjs", "race.mjs", "handling.mjs"].map(f => fetch(new URL(f, base).href).then(r => { if (!r.ok) throw new Error(f + " " + r.status); })))
      : Promise.resolve();
    reach.then(() => Promise.all([import(new URL("garage.mjs", base).href), import(new URL("race.mjs", base).href),
      import(new URL("handling.mjs", base).href), ScriptLoader.create().load(["js/camera/cockpit-class.js"], [], { strict: true }).catch(() => 0)]))
      // A failed load is tried again when the network returns; a throwing install is not.
      .then(([m, race, hand, ok]) => { if (ok) CockpitClass.bind(G, hand.handling); pickCar = m.installFrom(modelBay, G, deps, { previewKey, garageSeat, getTeamParts, raceModel: race.raceModel }); },
        err => { globalThis.addEventListener?.("online", retryPicker, { once: true }); throw err; })
      .catch(err => Log.warn("game", "Model picker unavailable", err));
  };
  const retryPicker = () => {
    for (const el of menus) bayWatch.observe(el, { attributeFilter: ["hidden"] });
    loadPicker();
  };
  const bayWatch = new MutationObserver(loadPicker);
  for (const el of menus) bayWatch.observe(el, { attributeFilter: ["hidden"] });
  loadPicker();
}

// SEQUENCE LIGHTING and CINEMA BARS (GARAGE ENTER & LEAVE): a playing sequence's
// pose names a GarageScene mood and the bars; the garage's own mood comes back
// (mood(), never setMood: nothing is saved) on the first frame without one.
// ENGINE SOUND ON ARRIVAL: the drive-out's engine voice (driveOutEngine/Sound)
// for a car driven IN (pit stop, after the race, a preview), revving with its
// speed. Never a pushed car (pose.engine false), never over the RACE! drive-out
// (which runs its own), and never a preview over a race in progress, whose own
// engine graph it would stop.
// _seqDead: a throwing start is tried once per sequence (#12476 R3).
let _seqMoodWas = null, _seqBars = false, _seqSound = false, _seqSoundAt = 0, _seqDead = false;
const _seqCue = { id: null, t: 0 };   // the ctx.cue record, reused every frame
function sequenceLook(p) {
  const on = !!(p && p.active), want = on && p.mood;
  if (!on) { exteriorHeld = null; exteriorSequence = false; exteriorVisible = false; }
  const sound = on && !!p.sound && p.engine !== false && !driveOut && !(preview && G.state === "race");
  if (sound && !_seqSound && !_outEngine && !_seqDead) { _seqDead = !driveOutEngine(true); _seqSound = _outEngine; _seqSoundAt = 0; }
  else if (!sound) { _seqDead = false; if (_seqSound) { _seqSound = false; driveOutEngine(false); } }
  if (sound && _seqSound) { const now = performance.now(); driveOutSound(p, _seqSoundAt ? (now - _seqSoundAt) / 1000 : 0); _seqSoundAt = now; }
  if (typeof GarageScene !== "undefined" && GarageScene.mood) {
    if (want && GarageScene.mood() !== want) { if (_seqMoodWas === null) _seqMoodWas = GarageScene.mood(); GarageScene.mood(want); }
    else if (!want && _seqMoodWas !== null) { GarageScene.mood(_seqMoodWas); _seqMoodWas = null; }
  }
  const bars = on && !!p.bars;
  if (bars !== _seqBars && typeof document !== "undefined" && document.body) { _seqBars = bars; document.body.toggleAttribute("data-ga-bars", bars); }
}
function drawDepartureReflection(matrix, material) {
  if (departureWheels) departureWheels.draw(matrix, _spWheelDistance, _spWheelSteer, material);
}
// THE HOME FRAMING RIG: one, refilled per frame; fitHome's memo keys on values (#13028).
// 16:9 until the backend has a real aspect (#16221).
function viewAspect() { const a = gfx.aspect; return Number.isFinite(a) && a > 0 ? a : 16 / 9; }
const _homeRig = {};
const _bayFrame = {};   // the one frame object gfx.begin gets (#15231)
function homeRig(fov, maxDist) {
  const r = _homeRig;
  r.az = setupPreviewAz; r.el = setupPreviewEl; r.center = setupPreviewTgt; r.aspect = viewAspect();
  r.fov = fov; r.minDist = SP_DIST_MIN; r.maxDist = maxDist;
  return r;
}
/** PHOTO STUDIO's open space: what its panel leaves of the canvas, inside the photo's own crop while the two still overlap. */
function photoPane(studio, panel, canvas) {
  const free = studio.dataset.sheet === "collapsed" && canvas.width > canvas.height
    ? { left: 0, right: 1, top: 0, bottom: 1 } : GarageExperience.freePane(panel, canvas);
  const c = PhotoStudio.crop(canvas.width, canvas.height, studio.dataset.aspect);
  const crop = { left: Math.max(free.left, c.x / canvas.width), right: Math.min(free.right, (c.x + c.width) / canvas.width),
    top: Math.max(free.top, c.y / canvas.height), bottom: Math.min(free.bottom, (c.y + c.height) / canvas.height) };
  return crop.right - crop.left > 0.2 && crop.bottom - crop.top > 0.2 ? crop : free;
}
function renderSetupPreview(dt, holdDriveOut = false) {
  dt = finiteDt(dt);
  exteriorDrawn = false; refusal = "";
  // SETUP bay only (not title Home): wait out an in-flight material-pack upload
  // before the first garage present. Measured on tip a52e9108 at 4× CPU: tapping
  // #mb-garage while Assets.createTextureArray was still uploading produced one
  // 5–12 s long task (pack upload + setup present colliding on the main thread);
  // the same pack on the idle title alone was ~0.4–0.6 s. The sheet (openSetup)
  // is already up; returning false keeps firstFrame unmarked until a later tick
  // draws after packSettled. Home keeps drawing through the upload — that path
  // never showed the multi-second stall.
  if (G.setupPreviewOn && !home.active && typeof GaragePrebuild !== "undefined" && GaragePrebuild.packSettled) {
    const pack = typeof Assets !== "undefined" && Assets.state ? Assets.state() : null;
    if (!GaragePrebuild.packSettled(pack)) { refusal = "pack"; return false; }
  }
  // PHONE BAY CAP (perf hunt 4): the governor never ticks here, so the bay redrew the whole scene on
  // every rAF. On a phone a settled bay (no arrival, drive-out, playing preview or Home) draws at ~30 Hz with the
  // skipped dt carried into the next draw, so the turntable speed is unchanged. A gap > BAY_GAP_MS means the
  // bay was not running: draw at once (first present, reopen), which keeps the garageReady handshake.
  if (G.setupPreviewOn && dt > 0 && gfx.isMobile) {
    const t = performance.now(), gap = t - _bayAt;
    if (gap < BAY_GAP_MS) {
      if (!_bayBusy && !holdDriveOut && gap < BAY_MIN_MS) { _bayAcc += dt; refusal = "bay-cap"; return false; }
      dt += _bayAcc;
    }
    _bayAcc = 0; _bayAt = t;
  }
  // The race's HUD mirror: render() never reaches its slot on a garage frame,
  // so its rect stayed set and present() composited it over the car.
  if (typeof MirrorPass !== "undefined" && MirrorPass.instance()) MirrorPass.instance().standDown();
  // Photo studio stays at the race resolution; every other bay frame sheds.
  const studio = $("photo-studio");
  if (home.active && studio && !studio.hidden) endGarageRes();
  else pinGarageRes();
  gfx.resize();
  // An arrival waits on its first pose for the circuit outside (#5660); `typeof`: the tick harness runs this dispatch alone.
  // The hold check's ctx is reused below: one garageCtx (one moodCtx) per frame.
  const heldCtx = !home.active && !driveOut && !preview && arrival.state && arrival.state.active ? garageCtx() : null;
  const arriving = home.active ? null : driveOut ? stepDriveOut(holdDriveOut) : preview ? stepPreview(dt) : arrival.step(dt, !!heldCtx && !exteriorSettled(heldCtx));
  if (handoff && !driveOut && !preview && !home.active && !(arriving && arriving.active)) fireHandoff();   // the show ended or was skipped
  const context = heldCtx || garageCtx();
  const photoSample = typeof PhotoStudio !== "undefined" && PhotoStudio.sampling ? PhotoStudio.sampling() : null;
  if (photoSample) context.sceneNow = photoSample.garageTime ??= context.sceneNow;
  const sceneTime = context.sceneNow;
  context.showLaneBays = !!(arriving && arriving.active);
  context.realExterior = prepareExterior(context, arriving);
  if (context.realExterior && arriving && typeof GarageExterior.fitPose === "function") {
    GarageExterior.fitPose(arriving, exteriorAnchor, !!driveOut && driveOut.cfg.angle === "cut");
    if (arriving.exteriorUnsupported) context.realExterior = false;
    else exterior.groundPose(arriving, !!driveOut && driveOut.cfg.angle === "cut" && !reducedMotion());
  }
  // Wheel roll: prefer Blender arc length; otherwise accumulate horizontal travel on
  // the live drive-out OR the PREVIEW OUT owner (the tuner was leaving distance at 0).
  if (arriving) {
    const owner = driveOut || ((preview && (preview.dir === "out" || preview.dir === "home")) ? preview : null);
    if (owner && !Number.isFinite(arriving.distance)) {
      // The one helper rides the garage tables (LAZY_RACE, idle / garage door); until it lands the rims hold.
      if (typeof GarageEntranceMotion !== "undefined") arriving.distance = GarageEntranceMotion.accumulateTravel(owner, arriving);
    }
    if (driveOut && driveOut.motion) {
      if (Number.isFinite(arriving.distance)) driveOut.motion.distance = arriving.distance;
      driveOut.motion.yaw = arriving.yaw;
    }
  }
  _spWheelDistance = finiteDt(arriving?.distance);
  _spWheelSteer = arriving ? -.45 * Math.sin(2 * (arriving.yaw || 0)) : 0;
  sequenceLook(arriving);
  // This frame's ctx was made before the moment set (or restored) its mood: re-read the hour so the
  // first and last frames of a show light with the right one (#4965).
  if (typeof GarageScene !== "undefined" && GarageScene.moodCtx) GarageScene.moodCtx(context);
  // A paused show (scrubbed, or in EDIT) holds one pose, though stepPreview keeps it active: capped like a settled bay.
  _bayBusy = home.active || !!driveOut || (preview ? !preview.paused : !!(arriving && arriving.active));
  if (!home.active && (!arriving || !arriving.active)) applyHeldSetupCam(dt);                               // held on-screen controls
  // Title Home ambient is already gated by home.moving (respects OS / Menu
  // motion: reduce). The #carsetup turntable is an EXPLICIT inspection control
  // (SPIN / RESET / openGarage) — gating it on prefers-reduced-motion left the
  // SPIN chip lit while the bay sat frozen (Playwright pins reduce; so do many
  // macOS "Reduce motion" users). Decorative bay props still freeze via ctx.ambient.
  if ((home.active ? home.moving : setupPreviewSpin) && !(arriving && arriving.active)) setupPreviewAz += dt * (home.active ? 0.035 : 0.35);   // slow turntable
  if (!home.active) stepSetupAero(dt);
  // The orbit radius is horizontal, so raising the camera does not walk it away
  // from the car: at el 0 this is the turntable ring, at el 1.2 it is overhead.
  const spCe = Math.cos(setupPreviewEl), spSe = Math.sin(setupPreviewEl);
  // The docked #cs-inner panel covers one side of the canvas, so the car only
  // ever gets (1 - |panelFrac|) of the frustum. Read the panel's live pixel
  // width so this tracks every breakpoint/viewport automatically. SIGNED: the
  // panel docks RIGHT (+) by default and LEFT (-) under APPEARANCE › GARAGE ›
  // PANEL SIDE; the lens shift and GarageScene.recentre take the sign as is
  // (the car lands at -panelFrac either way), the fit takes the magnitude.
  // WHICH WAY DOES THE PANEL LEAVE ROOM? It docks to the RIGHT on a wide screen
  // and to the TOP on a tall one, because a portrait phone has no width to give
  // and plenty of height — so the gap the car gets is either beside the panel or
  // below it. Measure both and shift along the axis that actually has the room;
  // shifting the wrong one is what left the car invisible behind a full-width
  // sheet in portrait.
  const canvasEl = $("game"), panelEl = (home.active && studio && !studio.hidden && $("ps-panel")) || (home.active ? home.panel : $("cs-inner"));
  const photoOpen = home.active && studio && !studio.hidden;
  const autoFrame = !photoOpen && (setupPreviewSpin || home.active);
  let homePane = null;
  if (home.active) getSetupPreviewMesh();   // the first held home frame needs its silhouette now, before framing
  let panelFrac = 0, panelFracY = 0;
  if (!(arriving && arriving.active) && canvasEl && panelEl && canvasEl.clientWidth > 0 && canvasEl.clientHeight > 0) {
    // Visual coverage vs the unzoomed canvas (A13). viewportRect scales up on
    // engines where gBCR is still local under CSS zoom. The dock does not move
    // with the turntable, so a matching size/zoom key keeps the last rects.
    const cam = home.active ? null : $("cs-cam-panel");
    const camOn = !!(cam && !cam.hidden && cam.offsetParent !== null);
    const zP = window.CssZoom ? CssZoom.of(panelEl) : 1;
    const zC = window.CssZoom ? CssZoom.of(canvasEl) : 1;
    const st = _covNow;
    st[0] = canvasEl.clientWidth; st[1] = canvasEl.clientHeight; st[2] = panelEl.clientWidth; st[3] = panelEl.clientHeight;
    st[4] = camOn ? cam.clientWidth : -1; st[5] = camOn ? cam.clientHeight : -1; st[6] = zP; st[7] = zC; st[8] = home.active;
    st[9] = document.documentElement.getAttribute("data-look-garage-side");
    st[10] = home.active ? 0 : window.ScreenPlacement?.garageRevision || 0;
    const shot = photoOpen ? studio.dataset : null;
    st[11] = shot && shot.aspect; st[12] = shot && shot.sheet; st[13] = shot && shot.dock;
    st[14] = shot && panelEl.offsetLeft; st[15] = shot && panelEl.offsetTop;   // a safe-area change moves the dock at one size
    let same = _covWas.length === st.length;
    for (let i = 0; same && i < st.length; i++) if (st[i] !== _covWas[i]) same = false;
    // YOUR PHOTO widens the panel over the finished shot: the framing under it holds still.
    if ((!same || panelEl !== _covPanel || canvasEl !== _covCanvas || cam !== _covCam) && !(shot && shot.review && panelEl === _covPanel)) {
      for (let i = 0; i < st.length; i++) _covWas[i] = st[i];
      _covPanel = panelEl; _covCanvas = canvasEl; _covCam = cam;
      const pr = _stampRect(_covPr, (window.CssZoom && CssZoom.viewportRect(panelEl)) || panelEl.getBoundingClientRect());
      const cr = _stampRect(_covCr, canvasEl.getBoundingClientRect());
      const ch = canvasEl.clientHeight;   // block-local: camTop capturing canvasEl gave every frame a scope
      const camTop = () => camOn
        ? ((window.CssZoom && CssZoom.viewportRect(cam)) || cam.getBoundingClientRect()).top
        : ch;
      const cover = panelCover(pr, cr, canvasEl.clientWidth, ch, camTop, !home.active && window.ScreenPlacement?.garagePanelMoved);
      _covX = cover.x; _covY = cover.y;
      _covPane = !home.active ? null : shot ? photoPane(studio, _covPr, _covCr) : GarageExperience.freePane(_covPr, _covCr);
      if (shot) { _covX = 1 - _covPane.left - _covPane.right; _covY = _covPane.top + _covPane.bottom - 1; }
    }
    if (home.active) homePane = _covPane;
    panelFrac = _covX; panelFracY = _covY;
  }
  // FIT THE VISIBLE REGION, NOT THE WHOLE CANVAS. SP_DIST_DEF clears the full
  // frustum — but a third of that frustum is behind the panel, so there the
  // turntable puts the front wing off the left edge and the rear wing under
  // the panel every time it swings broadside (measured at 1440x900). The drawn
  // car is ~5.95 m across at broadside (the wings are the wide part), and the
  // margin has to come out of the VISIBLE half-width. Hold the turntable at whatever distance
  // keeps that inside it. Only the AUTOMATIC view self-frames — picking a preset
  // or zooming clears setupPreviewSpin, and from there the distance is theirs.
  // THIS BACKS OFF WITHOUT BOUND. The visible half-angle is
  // atan(tan18 * aspect * (1 - |panelFrac|)), so as the region narrows the
  // distance diverges, and otherwise only the MANUAL zoom's SP_DIST_MAX stops
  // it. Measured at 900x820 with the panel over half the width: the
  // fit asks for 17.6 m and pins on 15 — outside the bay's 5.4 m side wall, the
  // near wall culled away, the car a small object in a dollhouse of the whole
  // garage ("the camera is further back and rotates around the outside of the
  // room"). Cap the AUTO fit; past it, crop the wings at broadside rather than
  // leave the room. Only viewports that pin are affected (1440x900, 1280x800
  // and 844x390 are unchanged to 2 dp).
  //
  // panelFracY is NOT a term here and that is not the oversight it looks like:
  // it constrains the car's on-screen HEIGHT (~1.8 m projected against 6.7 m
  // wide), so the horizontal axis binds everywhere. Fitting the half-WIDTH
  // against the vertical half-angle was tried and measured wrong — a constant
  // 10.31 m floor that pushed 1440x900 from 9.10 to 10.31.
  const spFitD = Math.min(SP_FIT_DIST_MAX,
    SP_FIT_HALF_W / Math.max(Math.tan(18 * Math.PI / 180) * viewAspect() * (1 - Math.abs(panelFrac)), 0.05));
  const homeFov = homePane && viewAspect() < 1 ? 72 : (home.lens && home.lens.fov) || 36;
  const photoLens = typeof PhotoStudio !== "undefined" ? PhotoStudio.lens?.() : null;
  const photoFov = photoLens?.mm ? PhotoStudio.focalFov(photoLens.mm, viewAspect()) : null;
  // Upright keeps the view's distance: a whole car needs more room than the bay has, and the eye went through its wall.
  const backOff = photoOpen && homePane && _spHull && _photoFit;
  if (backOff) _photoFit = false;
  if (backOff && viewAspect() >= 1) {
    // The car's middle, not the default look-at ahead of it: a side view otherwise runs its tail under the panel.
    for (const a of [0, 2]) {
      let lo = Infinity, hi = -Infinity;
      for (let i = a; i < _spHull.length; i += 3) { lo = Math.min(lo, _spHull[i]); hi = Math.max(hi, _spHull[i]); }
      if (hi >= lo) setupPreviewPan[a] = (lo + hi) / 2 - setupPreviewTgt[a];
    }
    const rig = homeRig(photoFov ? photoFov * 180 / Math.PI : homeFov, home.lens.maxDist || SP_FIT_DIST_MAX);
    rig.center = setupPreviewTgt.map((v, i) => v + setupPreviewPan[i]);
    const fit = GarageExperience.fitHome(_spHull, rig, homePane);
    if (fit) setupPreviewDist = Math.max(setupPreviewDist, fit.dist);
  }
  const homeFit = !photoOpen && homePane && GarageExperience.fitHome(_spHull, homeRig(homeFov, home.lens.maxDist || SP_FIT_DIST_MAX), homePane);
  const spDist = homeFit ? homeFit.dist : autoFrame
    ? clamp(Math.max(setupPreviewDist, spFitD), SP_DIST_MIN, SP_DIST_MAX) : setupPreviewDist;
  // Publish what the camera USES: garageCam() reported setupPreviewDist, which
  // is the effective distance only when the turntable is off — so on the auto
  // path, the one that can misframe, it read 8.5 while the camera sat at 15.
  _spEffDist = spDist; _spEffFit = homeFit ? homeFit.dist : spFitD; _spEffPanel = panelFrac;
  // PAN shifts the orbit centre and the look-at together, so strafing tracks
  // along the car instead of swinging the aim off it — the difference between
  // "walk down the flank" and "turn your head at the far end of the pit box".
  const eye = _spEye;
  eye[0] = setupPreviewOrbit[0] + setupPreviewPan[0] + Math.sin(setupPreviewAz) * spDist * spCe;
  eye[1] = setupPreviewOrbit[1] + setupPreviewPan[1] + spDist * spSe;
  eye[2] = setupPreviewOrbit[2] + setupPreviewPan[2] + Math.cos(setupPreviewAz) * spDist * spCe;
  const lens = setupPreviewLens;
  // The AUTO turntable only: presets, the player's zoom, lenses, Home and arrivals keep their framing (#8462).
  if (setupPreviewSpin && !home.active && !lens)
    _spEffDist *= keepInsideDoor(eye, setupPreviewOrbit[0] + setupPreviewPan[0], setupPreviewOrbit[1] + setupPreviewPan[1],
      setupPreviewOrbit[2] + setupPreviewPan[2], GaragePrims.Z_DOOR);
  _spStockFov = lens && lens.fov || homeFov;
  M4.perspectiveTo(_spProj, photoFov ?? _spStockFov * Math.PI / 180, viewAspect(), 0.1, 800);
  // An on-axis camera centers the car behind the panel, half-cropped. Shift the
  // frustum (off-axis / "lens shift") so the car renders centered in the VISIBLE
  // region instead — sideways when the panel is docked to an edge, downwards
  // when it sits across the top. col2 row0 shifts NDC.x, col2 row1 shifts NDC.y;
  // in both cases a positive value moves the image the OTHER way, which is why
  // the car ends up at -frac, the centre of the gap the panel is not covering.
  _spProj[8] = panelFrac;
  _spProj[9] = panelFracY;
  if (homeFit) { _spProj[8] = homeFit.shiftX; _spProj[9] = homeFit.shiftY; }
  if (lens && lens.centre) { _spProj[8] = 0; _spProj[9] = 0; }
  _spAim[0] = setupPreviewTgt[0] + setupPreviewPan[0];
  _spAim[1] = setupPreviewTgt[1] + setupPreviewPan[1];
  _spAim[2] = setupPreviewTgt[2] + setupPreviewPan[2];
  if (arriving && arriving.active) {
    eye[0] = arriving.eye[0]; eye[1] = arriving.eye[1]; eye[2] = arriving.eye[2];
    _spAim[0] = arriving.aim[0]; _spAim[1] = arriving.aim[1]; _spAim[2] = arriving.aim[2];
    _spStockFov = viewAspect() < 1 ? Math.min(85, arriving.fov + 14) : arriving.fov;
    M4.perspectiveTo(_spProj, photoFov ?? _spStockFov * Math.PI / 180, viewAspect(), 0.1, 800);
  }
  M4.lookAtTo(_spView, eye, _spAim, _spUp);
  M4.mulTo(_spVP, _spProj, _spView);
  GarageScene.recentre(_spProj, _spView, _spVP, panelFrac, !homeFit && autoFrame && !(lens && lens.centre) && !(arriving && arriving.active), _spHull);
  if (photoSample) {
    photoSample.project(_spProj, _spView, gfx.width, gfx.height);
    M4.mulTo(_spVP, _spProj, _spView);
  }
  M4.invertTo(_spInvProj, _spProj);
  const outside = context.realExterior ? exteriorLighting() : null;
  context.door = arriving && arriving.active ? arriving.door : 1;   // GarageScene.live's shutter swell
  context.swell = arriving && arriving.active && Number.isFinite(arriving.swell) ? arriving.swell : 1;   // its DOOR GLOW size
  // Its LIGHT CUE (scene.js live: { id, t } in seconds since the sequence began; null = none).
  if (arriving && arriving.active && arriving.cue) { _seqCue.id = arriving.cue; _seqCue.t = arriving.seconds || 0; context.cue = _seqCue; }
  else context.cue = null;
  const liv = _spLiv();
  const lightsRig = GarageScene.live(liv, sceneTime, context);
  if (context.realExterior && context.showLaneBays) {
    const tune = typeof LightStore !== "undefined" && exteriorRequested ? LightStore.garageLamps(exteriorRequested, exteriorLamps) : liveTune();
    exterior.appendLights(lightsRig, _tuneNum(tune, "lampLevel", .26), _tuneNum(tune, "poolEnergy", .55));
  }
  // One frame object, refilled whole just before begin: WGX keeps it until the next begin.
  // Sun with NO sideways component. The shark fin is a thin blade whose two
  // flanks carry opposite normals (+X and -X), so any X in the sun direction
  // lights one face and leaves the other on ambient — the same badge came out
  // two different shades depending on which side you orbited to. On a thick
  // body that asymmetry is correct; on a blade being inspected in a showroom
  // it just reads as a bug. Front-and-above keeps the modelling (the ring of
  // studio lamps below is already symmetric) without favouring a side.
  // The sun is now a SKYLIGHT — a soft roof fill, not the key. See
  // GarageScene.SKYLIGHT: no lamp can contribute more than 1/17 of albedo, so
  // as long as the sun stayed at full white it owned the picture and the bay's
  // ten fixtures were decoration. proj/invProj are what unlock SSAO in
  // present(), and an interior lives or dies on its corner darkening.
  const garageProbe = gfx.garageProbeEnabled === true ? GarageScene.reflectionProbe(Teams.LIST[G.teamIdx], liv, getTeamParts, G.driverIdx, context) : null;
  const F = _bayFrame;
  F.viewProj = _spVP; F.view = _spView; F.eye = eye; F.proj = _spProj; F.invProj = _spInvProj;
  F.sunDir = outside ? outside.sunDir : (GarageScene.moodDef && GarageScene.moodDef().sun) || _spSun; F.sunColor = outside ? outside.sunColor : GarageScene.SKYLIGHT;
  F.ambientSky = outside ? outside.ambientSky : GarageScene.AMB_SKY; F.ambientGround = outside ? outside.ambientGround : GarageScene.AMB_GROUND;
  F.fogColor = outside ? outside.fogColor : GarageScene.BACKDROP; F.fogDensity = outside ? outside.fogDensity : 0; F.lights = lightsRig;
  F.noEnv = true;   // keep the garage post path and exclude the race cube
  F.garageProbe = garageProbe;
  if (gfx.begin(F) === false) { refusal = "present"; return false; }
  if (context.realExterior) exteriorDrawn = exterior.draw(context.showLaneBays);
  const spMat = carPaintMat(PAINT_DRY_DAY);
  spMat.sparkle = 0.12;   // near-kill the metallic-flake glitter so the slow turntable doesn't "twinkle"
  // Paint stays the race dry-day material. The old matte override (clearcoat 0.1,
  // roughness × 2.4) hid a present wash; presentOpts() now owns bloom / exposure.
  // The car's matrix from the pose: translate (x, 0, z), turn by yaw about +Y, then the
  // preview's X mirror (MAT_REFLECT_X). The arrival in, and the parked car, have no x/yaw.
  const ay = (arriving && arriving.yaw) || 0, ac = Math.cos(ay), as = Math.sin(ay);
  arrivalCar[0] = -ac; arrivalCar[2] = as; arrivalCar[8] = as; arrivalCar[10] = ac;
  arrivalCar[12] = (arriving && arriving.x) || 0; arrivalCar[14] = arriving ? arriving.z : 0;
  arrivalCar[1] = arrivalCar[4] = arrivalCar[6] = arrivalCar[9] = arrivalCar[13] = 0; arrivalCar[5] = 1;
  if (context.realExterior && arriving) GarageExterior.poseMatrix(arriving, arrivalCar);
  const team = Teams.LIST[G.teamIdx];
  // The bay uses a static copy. Only the player gets the animated model on track.
  // Where the F1 set races (js/game.js classOn), draw that car, not the F2/F3/GT pick (#14516, #14592).
  const model = (driveOut || (!home.active && !preview && !arriving?.active && $("carsetup")?.hidden === false)) &&
    deps.classOn() && pickCar(true);
  const concept = model && GarageScene.previewMesh(model.key, model.key, model.build);
  if (concept) _spMeshKey = "";   // concept variants can evict the previously parked F1 from the shared preview LRU
  const carMesh = concept ? concept.mesh : getSetupPreviewMesh();
  context.reflectionHull = concept ? concept.hull : _spHull;
  context.departureWheels = !concept && departureWheels ? drawDepartureReflection : null;
  // GarageScene.draw paints this sky before the see-through floor, which writes no depth to hold it off (#15843).
  context.outsideSky = outside ? outside.sky : null;
  if (outside) { M4.invertTo(exteriorSkyInv, _spVP); outside.sky.invViewProj = exteriorSkyInv; outside.sky.time = sceneTime / 1000; }
  GarageScene.draw(team, liv, eye, getTeamParts, G.driverIdx, context, carMesh, arriving, arrivalCar);
  if (model && driveOut) model.departure(gfx, arrivalCar, spMat, team, garageSeat(), liv, _spWheelDistance, _spWheelSteer);
  else { gfx.draw(carMesh, arrivalCar, spMat); if (concept) model.drawGlass(gfx, arrivalCar); }
  if (!concept) drawDepartureReflection(arrivalCar, spMat);
  // Rolling in or out at NIGHT or in the WET, the rain light is on, as it is on
  // the grid (js/game.js drawRearLights); parked in the bay it stays dark. The
  // tuner's REAR LIGHT can force it on, off or flashing (GarageArrival.rearLightOn).
  if (!concept && arriving && arriving.active && GarageArrival.rearLightOn(arriving, context.night || /rain|wet|storm|snow/.test(String(context.weather || ""))) && CarMesh.drawRearLights)
    CarMesh.drawRearLights(arrivalCar, 1);
  // The moveable wings, so a player can watch active aero work before ever
  // driving — and see what their own AERO parts choice did to the flap size.
  if (!concept) {
    const aSt = teamDecalState(team, true);
    drawAeroFlaps(team, aSt.val, setupPreviewAeroX, arrivalCar, spMat,
      aSt.aero);
    if (_flapBustAt && typeof CarMesh !== "undefined" && CarMesh.releaseIdleFlaps) {
      CarMesh.releaseIdleFlaps(Math.max(0, performance.now() - _flapBustAt));
      _flapBustAt = 0;
    }
  }
  // `night` here means "the sun is not the key" — which in a garage it is not.
  // The decal shader is sun + ambient + glow only, so without this the liveries'
  // logos and numbers would darken with the skylight and nothing would lift them.
  const gSeat = garageSeat();
  if (!concept || model.decals) drawCarDecals(team, model?.decals ? model.transform(arrivalCar) : arrivalCar, true,
    (gSeat && gSeat.num) || carDecalNum(team, null), false, true, model?.decals);
  if (!concept && surfaceOutline && typeof GarageSurfaceInspection !== "undefined" && GarageSurfaceInspection.field()) {
    // The injected getter uses the same body-mode decision as drawCarDecals.
    // In particular a loaded GLB must borrow its legacy-anchor decal mesh.
    const mesh = deps.previewDecalMesh ? deps.previewDecalMesh(team) : null;
    if (mesh) surfaceOutline.draw(mesh, arrivalCar);
  }
  // AFTER the car: glare billboards are additive with depth-write off, so drawn
  // any earlier the opaque car would paint straight over them — and at high
  // elevation the ceiling fixtures sit between the eye and the car.
  gfx.drawGlow(lightsRig, PostCommon.softwareGlowScale(GarageScene.glareStr() * glareScale() * moodDef().glare));
  if (outside && exterior.drawWeather) exterior.drawWeather(sceneTime, reducedMotion());
  const photoFocus = photoLens && gfx.photoFocusAvailable?.() ? photoLens.focus : undefined;
  gfx.present(presentOpts(undefined, photoFocus));
  return !(gfx.warming && gfx.warming());
}

// The chips in #cs-view, plus orbit-by-drag and zoom on the canvas itself. All
// of it is gated on G.setupPreviewOn, so none of these listeners can touch the
// camera during a race — the canvas is shared with the track render and, on
// touch, with the steering.
// The panel holds the whole camera set; only CAMERA and ACTIVE AERO show at
// rest. Closing is driven by INTENT, not by "a click happened": a preset is an
// aim-and-leave choice so it closes, while MOVE/zoom/SPIN repeat and must not
// pull the panel out from under the finger mid-adjustment.
function setSetupCamPanel(open) {
  const b = $("cs-cam"), p = $("cs-cam-panel");
  if (!b || !p) return;
  if (open) {
    const enabled = typeof GfxQuality !== "undefined" && GfxQuality.feature("tyreWearVisual");
    let wear = $("cs-preview-worn");
    if (enabled && !wear) {
      wear = document.createElement("button");
      wear.type = "button";
      wear.id = "cs-preview-worn";
      wear.className = "cs-view-btn";
      wear.textContent = "Preview worn tyres";
      Dom.paintPressed(wear, previewWorn);
      wear.onclick = () => {
        previewWorn = !previewWorn;
        wear.classList.toggle("active", previewWorn);
        Dom.paintPressed(wear, previewWorn);
      };
      p.firstElementChild.after(wear);
    }
    if (wear) wear.hidden = !enabled;
  }
  p.hidden = !open;
  b.setAttribute("aria-expanded", open ? "true" : "false");
}
const setupCamPanelOpen = () => !$("cs-cam-panel").hidden;
$("cs-cam").onclick = () => {
  setSetupCamPanel(!setupCamPanelOpen());
  if (G.soundOn) GameAudio.uiTick();
};
// Outside-click and Escape, the two ways every disclosure is expected to shut.
// Pointerdown rather than click so a drag STARTING on the car closes the panel
// before the orbit begins, instead of leaving it hanging over the car you are
// now turning.
document.addEventListener("pointerdown", (e) => {
  if (!G.setupPreviewOn || !setupCamPanelOpen()) return;
  // Layout tools edit this disclosure in place. Preserve it from the first
  // finger-down on Start arranging through the editor’s final Apply or Cancel.
  if (!e.target.closest?.("#cs-stack, #arrange-prepare, #screen-arranger")) setSetupCamPanel(false);
}, true);
// AN INNER DISCLOSURE CLAIMS ESCAPE BEFORE ITS SCREEN DOES. The generic layer
// handler in js/ui/modal.js is on document/capture and bails on an event
// already marked handled; this one must run before it (see below). stopPropagation alone did NOT mark it: it stops the
// event descending but says nothing to a sibling listener on this same node, so
// preventDefault is what actually keeps Escape from ALSO pressing the GARAGE's
// BACK button and closing the screen behind the panel.
// ON WINDOW, NOT DOCUMENT. Since the extraction this registers when game.js
// calls create(), which can be after js/ui/modal.js has registered its own
// document/capture Escape handler — and then modal ran FIRST and pressed the
// garage's BACK (cs-back) with the panel open. Window capture precedes every
// document listener whatever the registration order, so the inner disclosure
// always claims the key first (parts-setup-ids.spec.js "the panel starts shut…").
window.addEventListener("keydown", (e) => {
  // …but only when the GARAGE is the top layer: keyboard-opened EDIT MY TEAM
  // (a <dialog> over the garage) left the panel open behind it, and Escape shut
  // the hidden panel instead of the dialog the player was looking at.
  if (e.key === "Escape" && G.setupPreviewOn && setupCamPanelOpen() && !e.defaultPrevented /* the preview took it, #10168 */
      && !document.querySelector("dialog[open], dialog.screen:not([hidden])")) {
    setSetupCamPanel(false);
    e.preventDefault();
    e.stopPropagation();   // don't also close the GARAGE behind it
  }
}, true);

for (const btn of document.querySelectorAll("#cs-stack [data-cs-view]")) {
  btn.onclick = () => {
    setSetupView(btn.dataset.csView);
    setSetupCamPanel(false);
    if (G.soundOn) GameAudio.uiTick();
  };
}
$("cs-view-spin").onclick = () => { setSetupSpin(!setupPreviewSpin); if (G.soundOn) GameAudio.uiTick(); };
$("cs-view-reset").onclick = () => { resetSetupCam(); if (G.soundOn) GameAudio.uiTick(); };
try { const cab = () => { try { DriverLicence.paintGarage(null, $("cs-view-reset")); } catch (_) { /* LAZY_CAREER */ } }; cab(); LazyBundles.live().ensureCareerBody().then(cab); } catch (_) { /* no bundle yet */ }
// Hold a control to move continuously; the frame loop reads spHeld. A camera
// control that only moves on click is one you have to jab at twenty times to get
// round the car, so press-and-hold is the primary interaction and the discrete
// step is what a keyboard activation gets.
const setupGestureResets = [];
function clearSetupGestures() {
  spHeld = null;
  for (const reset of setupGestureResets) reset();
}
function holdSetupCtl(id, rates, step) {
  const el = $(id);
  if (!el) return;
  let pointerId = null;
  const release = (e) => {
    if (e && e.type !== "blur" && e.pointerId !== pointerId) return;
    pointerId = null;
    if (spHeld === rates) spHeld = null;
  };
  setupGestureResets.push(() => release());
  el.addEventListener("pointerdown", (e) => {
    if (!G.setupPreviewOn || driveOut || preview || (arrival.state && arrival.state.active)) return;
    if (pointerId !== null) return;
    e.preventDefault();
    pointerId = e.pointerId;
    // Capture so a finger sliding off the chip still releases here. NOT
    // pointerleave for the release: setPointerCapture fires a boundary event as
    // it retargets, which would stop the motion on its very first frame.
    try { el.setPointerCapture(e.pointerId); } catch (_) { /* capture can refuse (pointer already gone); the drag still runs on move events */ }
    // One discrete step up front, THEN the held rate. Without the step a quick
    // tap moved by whatever fraction of a frame it happened to span — i.e.
    // visibly nothing — so the buttons only worked if you knew to hold them.
    step();
    spHeld = rates;
    if (G.soundOn) GameAudio.uiTick();
  });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(ev, release);
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  window.addEventListener("blur", release);
  // Enter/Space activate as a click with detail 0 and never send a pointerdown,
  // so the keyboard gets a discrete nudge rather than nothing at all.
  el.addEventListener("click", (e) => { if (e.detail === 0) step(); });
}
holdSetupCtl("cs-view-in",    { zoom: 1 / SP_RATE.zoom }, () => nudgeSetupCam(0, 0, 1 / 1.12));
holdSetupCtl("cs-view-out",   { zoom: SP_RATE.zoom },     () => nudgeSetupCam(0, 0, 1.12));
holdSetupCtl("cs-view-left",  { az: -SP_RATE.az },        () => nudgeSetupCam(-0.18, 0, 0));
holdSetupCtl("cs-view-right", { az: SP_RATE.az },         () => nudgeSetupCam(0.18, 0, 0));
holdSetupCtl("cs-view-up",    { el: SP_RATE.el },         () => nudgeSetupCam(0, 0.12, 0));
holdSetupCtl("cs-view-down",  { el: -SP_RATE.el },        () => nudgeSetupCam(0, -0.12, 0));
holdSetupCtl("cs-pan-left",   { strafe: -SP_RATE.pan },   () => setupPan(-0.15, 0));
holdSetupCtl("cs-pan-right",  { strafe: SP_RATE.pan },    () => setupPan(0.15, 0));
holdSetupCtl("cs-pan-fwd",    { dolly: SP_RATE.pan },     () => setupPan(0, 0.15));
holdSetupCtl("cs-pan-back",   { dolly: -SP_RATE.pan },    () => setupPan(0, -0.15));
$("cs-aero").onclick = () => { setSetupAero(!setupPreviewXOn); if (G.soundOn) GameAudio.uiTick(); };
{
  const canvas = $("game");
  // Live pointers by id, so a two-finger pinch is separable from a one-finger
  // orbit without a separate touch-event path.
  const spPtr = new Map();
  let spPinch = 0;
  setupGestureResets.push(() => { spPtr.clear(); spPinch = 0; });
  const pinchGap = () => {
    const p = [...spPtr.values()];
    return p.length >= 2 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0;
  };
  function canPointerOrbit(e) {
    const photo = $("photo-studio"), photoOpen = !!photo && !photo.hidden;
    const panel = photoOpen && $("ps-panel");
    const r = panel && ((window.CssZoom && CssZoom.viewportRect(panel)) || panel.getBoundingClientRect());
    const inPanel = r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    return GarageExperience.canOrbit(G.setupPreviewOn, home.active, photoOpen,
      !!driveOut || !!preview || !!(arrival.state && arrival.state.active) || !!inPanel
        || !!(e.target && e.target.closest && e.target.closest("#ps-panel")));
  }
  if (canvas) {
    canvas.addEventListener("pointerdown", (e) => {
      if (!canPointerOrbit(e)) return;
      spPtr.set(e.pointerId, { x: e.clientX, y: e.clientY });
      spPinch = pinchGap();
      // Taking hold of the car is itself the instruction to stop the turntable —
      // dragging against a rotation that keeps adding to your input is horrible.
      if (spPtr.size === 1) setSetupSpin(false);
    });
    window.addEventListener("pointermove", (e) => {
      if (!spPtr.has(e.pointerId)) return;
      const p = spPtr.get(e.pointerId);
      if (!canPointerOrbit(e)) {
        p.x = e.clientX; p.y = e.clientY; spPinch = pinchGap(); return;
      }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (spPtr.size >= 2) {
        // Pinch: the gap between the two fingers drives distance directly.
        const gap = pinchGap();
        if (spPinch > 0 && gap > 0) setupZoom(spPinch / gap);
        spPinch = gap;
        return;
      }
      // Drag: horizontal spins, vertical raises/lowers. Scaled by viewport width
      // so the same swipe travels the same arc on a phone and on a desktop.
      const span = Math.max(1, canvas.clientWidth);
      setupPreviewAz -= dx * (Math.PI * 1.6) / span;
      setupPreviewEl = clamp(setupPreviewEl + dy * (Math.PI * 0.9) / span, spElMin(), SP_EL_MAX);
    });
    const release = (e) => {
      spPtr.delete(e.pointerId);
      spPinch = pinchGap();
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    canvas.addEventListener("lostpointercapture", release);
    canvas.addEventListener("wheel", (e) => {
      if (!canPointerOrbit(e)) return;
      const dy = +e.deltaY || 0;
      if (!dy) return;
      let n = dy;
      const ph = (typeof document !== "undefined" && document.documentElement?.clientHeight) || window.innerHeight || 800;
      if (e.deltaMode === 1) n *= 16;
      else if (e.deltaMode === 2) n *= ph * 0.9;
      e.preventDefault();
      setupZoom(Math.exp(Math.max(-120, Math.min(120, n)) * (Math.log(1.1) / 100)));
    }, { passive: false });
  }
}
window.addEventListener("blur", clearSetupGestures);
window.addEventListener("pagehide", clearSetupGestures);
document.addEventListener("visibilitychange", () => { if (document.hidden) clearSetupGestures(); });
// Exiting the garage/photo studio can hide the surface before a finger lifts.
// Drop its gesture now, so a later visit never inherits that finger's baseline.
if (typeof MutationObserver === "function") {
  for (const surface of [$("carsetup"), $("photo-studio")]) {
    if (surface) new MutationObserver(() => { if (surface.hidden) { clearSetupGestures(); if (!home.active && !driveOut) releaseExterior(); } })
      .observe(surface, { attributes: true, attributeFilter: ["hidden"] });
  }
}

// Preset jumps are immediate even with reduced motion; the full camera snapshot
// is restored on DONE, tab change or garage exit. No draft/material mutation.
if (typeof GarageSurfaceInspection !== "undefined") GarageSurfaceInspection.bind({
  capture: captureCamera, restore: restoreCamera, show: setSetupView,
  highlight(field) {
    if (!surfaceOutline) return false;
    if (!field) { surfaceOutline.clear(); return false; }
    if (!deps.previewDecalMesh) return false;
    const team = Teams.LIST[G.teamIdx], seat = garageSeat();
    return surfaceOutline.set(field, team, resolveLivery(team), (seat && seat.num) || carDecalNum(team, null));
  },
  eligible: () => !!$("carsetup") && !$("carsetup").hidden,
});

// The camera's own state, published for the G façade (js/game.js keeps the
// spellings __apex.garageCam() and types/game-ctx.d.ts already name).
return {
  raceModel: () => pickCar(),
  beginHome, endHome, renderHome(dt) { return home.active && renderSetupPreview(dt); }, homeState: () => home.state(),
  captureCamera, restoreCamera, currentFov: () => _spStockFov,
  // A sequence's bars and mood go with it even when no garage frame follows (the race, a quit).
  startArrival(...args) { endHome(); homeScene = null; return arrival.start(...args); }, cancelArrival() { handoff = null; arrival.cancel(); sequenceLook(null); }, startPitOut, startPitIn, skipPitOut, noteResult, startHome,
  startDriveOut, driveOutLeft, driveOutPlays, stopDriveOut() { driveOut = null; driveOutEngine(false); clearSetupGestures(); if (departureWheels) departureWheels.release(); _spMeshKey = ""; sequenceLook(null); },
  renderSetupPreview: (dt, hold) => renderSetupPreview(dt, hold) && !(driveOutCovered(hold) && (refusal = "drive-out")), refusal: () => refusal, resetSetupCam, setSetupCamPanel, spMeshBust, endGarageRes,
  stepSetupAero, setSetupView, setSetupAero, setupPan, nudgeSetupCam,
  setSetupAim(p) { setupPreviewOrbit = p.slice(); setupPreviewTgt = p.slice(); },
  // on: boolean, or a lens {fov, centre} (a matched-lens dev shot, which is free too).
  setSetupFree(on) { setupPreviewFree = !!on; setupPreviewLens = on && typeof on === "object" ? on : null; },
  get spin() { return setupPreviewSpin; },
  get az() { return setupPreviewAz; },
  get el() { return setupPreviewEl; },
  get dist() { return setupPreviewDist; },
  get pan() { return setupPreviewPan; },
  get aeroX() { return setupPreviewAeroX; },
  get xOn() { return setupPreviewXOn; },
  get effDist() { return _spEffDist; },
  get effFit() { return _spEffFit; },
  get effPanel() { return _spEffPanel; },
  prewarmExterior() { if (!driveOut && !(arrival.state && arrival.state.active) && driveOutPlays()) prepareExterior(garageCtx(true), null, true); },   // never re-picks a playing sequence
  exteriorState: () => exterior ? Object.assign(exterior.state(), { visible: exteriorDrawn }) : { status: exteriorBoot ? "loading" : "idle", visible: false },
  // GaragePrebuild (js/garage/prebuild.js): the setup garage's car and room,
  // built ahead of the GARAGE tap — keyed exactly as the first garage frame keys them.
  previewKey, prebuildKey: () => previewKey() + "|" + GarageScene.ctxKey(garageCtx(true)),
  prebuild(part) {
    if (part === "car") return !!getSetupPreviewMesh();
    const team = Teams.LIST[G.teamIdx], ctx = garageCtx(true), rs = $("race-settings");
    prepareExterior(ctx, null, !!(rs && !rs.hidden));   // race settings: keyed as its RACE! drive-out (#5660)
    return GarageScene.prepare(team, _spLiv(), getTeamParts, G.driverIdx, ctx);
  },
  roomReady() { return GarageScene.prepared(Teams.LIST[G.teamIdx], _spLiv(), getTeamParts, G.driverIdx, garageCtx(true)); },
  // Race start (GaragePrebuild.release): free the room and every cached car, unless a
  // garage is on screen. The cleared key makes the next getSetupPreviewMesh rebuild.
  release() {
    if (G.setupPreviewOn) return false;
    pickCar(true);   // settle edits made just before leaving the setup sheet
    if (departureWheels) departureWheels.release();
    releaseExterior(true); GarageScene.release(); _spMesh = null; _spMeshKey = ""; _spBase = null;   // the hull is CPU-only and frames the next visit
    return true;
  },
  get meshKey() { return _spMeshKey.endsWith("|wheels") ? _spMeshKey.slice(0, -7) : _spMeshKey; },   // the split-wheels suffix is internal: callers compare this to previewKey()
  set meshKey(v) { if (v === "") spMeshBust(); else _spMeshKey = v; },
};
}

return { create, panelCover, presentOpts, glareScale, hullKeyOf, keepInsideDoor, SP_VIEWS, SP_CAR_CTR };
})();
Object.freeze(SetupCamera);
