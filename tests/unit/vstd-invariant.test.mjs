// vstd-invariant — the PACE invariant, asserted instead of written down.
//
// AGENTS.md, Physics: "Adding anything that divides a speed by VMAX, or
// compares one against a literal, means picking vTop() or vStd()." PACE is a
// GROUND-SPEED SCALE — the OVERALL SPEED slider multiplies the car's real m/s —
// so a threshold written against a raw speed means a different fraction of the
// car's envelope at every setting.
//
// That was prose, nothing checked it, and it has escaped TWICE:
//   A5  — the beached-rescue gate `GRASS_V * 0.6 + 1.5` was true only at PACE 1;
//         above ~1.14 a beached car was never rescued, below ~0.57 a driver in
//         full control was teleported to x = 0.
//   A13 — `c.otArmed` required a bare `c.speed > 15` while the active-aero floor
//         thirty lines below correctly read `vStd(c.speed) > X_MIN_SPEED`.
//         Overtake armed at 42 % of top speed at pace 0.5 and 16 % at pace 1.3,
//         against active aero's constant 35 %.
//
// So this is the guard, in the shape docs/notes/ARCHITECTURE-REVIEW.md records for
// A10 ("plus tests/unit/circuit-def-fields.test.mjs — the guard is the real fix").
// tools/check/vstd-lint.mjs finds every `.speed` compared against a numeric literal
// without vStd(); ALLOWED below is the set that is legitimately ABSOLUTE, each
// with a written reason. A new absolute speed threshold cannot be added without
// somebody writing down why it is allowed to be one.
//
// ── WHEN THIS TEST FAILS ──────────────────────────────────────────────────────
// It failed because you added (or moved) a `.speed` vs literal comparison.
// Decide which scale the number belongs on:
//
//   * "a fraction of what the car can do flat out" — overtake/active-aero
//     arming, brake-disc glow at racing speed, anything the DIAL would read
//     the same for at every pace — is on the STANDARD (pace-5) scale. Write
//     `vStd(c.speed) > N`. See OT_MIN_SPEED / X_MIN_SPEED in js/game.js.
//   * "crawling, stopped, reversing, or a divide-by-zero floor" is ABSOLUTE,
//     because the bottom of the speed range is GRIP-limited, not power-limited:
//     the AI's corner speed is sqrt(LAT_MAX·bankMu·grip / k) with no PACE in it,
//     and REVERSE_MAX is a flat -5 m/s. Add a row to ALLOWED with the reason.
//
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { speedLiteralViolations, stripNonCode, readFiles, violationKey, rosterFiles } from "../../tools/check/vstd-lint.mjs";
import { GAME_REL } from "../helpers/game-source.mjs";

// ── the approved absolute sites ───────────────────────────────────────────────
// Every row is a speed that is legitimately NOT pace-normalised, and says why.
// `code` is the line it lives on, so moving code around does not silently widen
// the exemption: a threshold that migrates to a new line must be re-justified.
const ALLOWED = [
  {"file": "js/perf/soak-run.js", "expr": "p.speed > 0.2", "code": "return { steer, throttle: p.speed < vT, brake: p.speed > vT * 1.04 && p.speed > 0.2 };", "why": "the bridge drive's stopping car (#6397): a standstill floor so a held brake never backs it out of its pit box (brake at speed <= 0 is reverse), absolute m/s like the launch-grid check"},
  {"file": "js/perf/soak-run.js", "expr": "Math.abs(c.speed) < 0.3", "code": "still = Math.abs(c.speed) < 0.3 ? still + dt : still;", "why": "the bridge drive's stopped-short detector at its pit box (#6397): an absolute standstill tolerance in m/s, never a fraction of racing speed"},
  {"file": "js/perf/soak-run.js", "expr": "Math.abs(c.speed) < 0.3", "code": "if (still > 1.5 && Math.abs(c.speed) < 0.3) aim.vMax = PitGeom.CRAWL_V;", "why": "the bay crawl latch only while nearly stopped (#12612 S1): same standstill tolerance as the still accumulator, not pace-scaled"},
  {"file": "js/perf/soak-run.js", "expr": "Math.abs(c.speed) >= 0.3", "code": "if (Math.abs(c.speed) >= 0.3) still = 0;", "why": "clear a stale bay still timer once the car is moving in the fast lane (#12612 S1), absolute m/s like the latch band"},
  {"file": "js/race/stopped-cars.js", "expr": "Math.abs(c.speed || 0) < STOP_V", "code": "if (!c || c.finished || !(Math.abs(c.speed || 0) < STOP_V) || !Number.isFinite(c.s)) continue;", "why": "race control's stopped-car hazard (W34): a car standing still on the road, an absolute standstill tolerance in metres per second like the launch-grid check above, never a fraction of racing speed"},
  {"file": "js/race/setup-trial-session.js", "expr": "Math.abs(c.speed) > 1", "code": "![\"count\", \"race\"].includes(G.state) || !Number.isFinite(c.speed) || Math.abs(c.speed) > 1 ||", "why": "absolute standstill verification for a fresh launch grid, matching the launch drill; this is motion tolerance in metres per second, not a fraction of racing speed"},
  // ── relative closing speed between two cars in contact ──
  // (Was: (dProg >= 0 ? b.speed - a.speed : …) > 0.5 — now uses hoisted
  // aSp/bSp on _ct, so the .speed-literal scanner no longer sees it. The
  // 0.5 m/s noise floor remains a relative closing-direction test.)

  {
    file: "js/game.js",
    expr: "c.speed > 1",
    code: "gapAhead = ahead && c.speed > 1 ? gapAhead / c.speed : Infinity;",
    // Re-keyed 2026-09-02: `ahead` is now the car ahead ON THE ROAD (a scan
    // above this line), so the metres are already in gapAhead; the guard is the same.
    why: "divide-by-zero guard — the same expression divides by c.speed",
  },
  {
    file: "js/game.js",
    expr: "player.speed > 1",
    code: "const slipRaw = player && player.speed > 1 ? (player.vLat || 0) / player.speed : 0;",
    why: "divide-by-zero guard — the same expression divides by player.speed",
  },

  // ── sign tests: direction, not magnitude ──
  {
    file: "js/physics/ai-drive.js", expr: "o.speed < 0",
    code: "if (!live || !slowHazard(o, vTop) || !(o.speed < 0 || stoppedHazard(o, vTop))) return 0;",
    why: "sign test — a reversing car is a hazard to the AI at any reverse speed (#14341); the magnitudes beside it are PACE-scaled fractions",
  },
  {
    file: "js/race/coach-tips.js", expr: "c.speed <= 0",
    code: 'if (!c || c.finished || c.retired || (c.pitState && c.pitState !== "none") || c.speed <= 0) return "";',
    why: "sign test — driving advice applies only while moving forwards; zero and reverse are excluded at every pace",
  },
  {
    file: "js/game.js", expr: "c.speed > 0", code: "if (c.speed > 0) {",
    why: "sign test — braking forwards vs. dropping into the reverse crawl",
  },
  {
    file: "js/game.js", expr: "c.speed > 0",
    code: "if (c.speed > 0) c.speed = Math.max(0, c.speed - cd * dt);",
    why: "sign test — coast drag decelerates toward zero from the positive side",
  },
  {
    file: "js/game.js", expr: "c.speed < 0",
    code: "else if (c.speed < 0) c.speed = Math.min(0, c.speed + cd * dt);",
    why: "sign test — the negative half of the same coast-drag branch",
  },
  {
    file: "js/game.js", expr: "c.speed > 0",
    code: ": braking ? (c.speed > 0 ? -brakeDecel : (c.speed > REVERSE_MAX ? -REVERSE_ACCEL * surfaceMu : 0))",
    why: "sign test — brake held at a standstill is reverse (REVERSE_ACCEL), not a stop; REVERSE_MAX is the flat reverse crawl",
  },
  {
    file: "js/physics/collide.js", expr: "c.speed < 0",
    code: "function floorFwd(c, v) { return c.human && c.speed < 0 ? v : Math.max(0, v); }",
    why: "sign test — a human already reversing keeps its sign through a contact",
  },
  {
    file: "js/physics/player-forces.js", expr: "c.speed > 0",
    code: "c.wheelLock = braking && c.speed > 0 && afF > lockOn",
    why: "sign test — wheels lock only while rolling forwards; brake-held reverse is not a lock-up",
  },
  {
    file: "js/game.js", expr: "c.speed < 0",
    code: "if (c.speed < 0) gearMult = Math.max(gearMult, 0.7);",
    why: "sign test — reversing sits below every gear band; hold the 1st-gear bog floor so throttle drives forward again",
  },
  {
    file: "js/game.js", expr: "c.speed > 0",
    code: "if (c.speed > 0) c.speed = Math.max(0, c.speed + a * dt);",
    why: "sign test — uphill slope bleed applies only while moving forwards",
  },
  // player-forces.js dirS was `c.speed < 0 ? -1 : 1` (sign test, approved here);
  // soft-blended to clamp(c.speed / DIR_BLEND, -1, 1) — a division, not a
  // speed-literal comparison, so no ALLOWED row.
  // incident-sim.js handback `dir = c.speed < 0 ? -1 : 1` removed 2026-10-04
  // (verify-physics #5): the handback no longer keeps a settled roll's sign;
  // its tests compare a local `v` against 0 and REVERSE_MAX, no speed literal.
  {
    file: "js/physics/wall-clamp.js", expr: "c.speed > 0",
    code: "if (c.speed > 0) c.speed = Math.max(0, c.speed - scrub);",
    why: "sign test — wall scrub bleeds toward zero from the positive side",
  },
  {
    file: "js/physics/wall-clamp.js", expr: "c.speed < 0",
    code: "else if (c.speed < 0) c.speed = Math.min(0, c.speed + scrub);",
    why: "sign test — the negative half of the same wall-scrub branch",
  },
  {
    file: "js/physics/wall-clamp.js", expr: "c.speed < 0",
    code: "const travelIn = noseIn !== c.speed < 0;   // reversing nose-in moves AWAY from the wall",
    why: "sign test — reversing means the tail leads into the wall (#6546 P6); reversing nose-in moves away (#11366)",
  },
  {
    file: "js/game.js", expr: "c.speed > 0.5", code: "if (c.speed > 0.5 && c.speed < 12)",
    why: "sign test with a noise floor — 'the car is actually moving' before the launch window",
  },

  // ── the reverse-crawl regime: stopped / wedged / spun ──
  // REVERSE_MAX is a flat -5 m/s and REVERSE_ACCEL a flat 5 m/s^2, neither
  // PACE-scaled, so "stopped" and "crawling" are absolute by construction. Each
  // of these gates exists to sit inside or just outside that crawl.
  // (stoppedOnTrack left this list 2026-11-25, #6546 P3: it reads vStd now, so a car pulling away at a low
  // OVERALL SPEED is not read as parked.)
  {
    file: "js/game.js", expr: "c.speed < 4",
    code: "(beached || c.wrongWay || (c.speed < 4 && (c.wallT || 0) > 0) || stoppedOnTrack);",
    // Re-keyed 2026-09-16: the conjunction is gated on "not serving a stop"
    // on the line above (a car held in its box is parked, not stuck).
    // Its sibling on the very next line, `beached`, IS pace-scaled
    // (GRASS_V * 0.6 * max(PACE, 0.05) + 1.5) — because that one must clear the
    // grass-drag FLOOR, which is pace-scaled. This one must clear a standstill,
    // which is not. The two being different is correct, not an oversight.
    why: "pinned-against-a-wall standstill detector, same absolute regime as REVERSE_MAX",
  },
  // ── world-space visual emission ──
  // These gate PARTICLES and MARKS that live in world metres, and each one's own
  // emission velocity is real ground speed (c.speed * 0.35, 4 + c.speed * 0.22,
  // …). At low pace the car genuinely covers less ground per second, so it
  // genuinely throws less. Normalising the gate but not the velocity it feeds
  // would make the two disagree. All sit below the grip-limited corner floor,
  // i.e. they separate "crawling" from "driving" at every pace.
  {
    file: "js/game.js", expr: "c.speed > 10",
    code: "skids.stamp(_groundMat, (skid > 0.25 || c.offroad) && c.speed > 10, fxDt);",
    // The justification did not change when the SkidMarks extraction rewrote this
    // line from an `if` into a stamp() argument — but the `code` match did, and the
    // lint correctly reported the site as unapproved until this text followed it.
    // That is the guard working: an approval that survives a refactor without being
    // re-read is an approval nobody has actually re-granted.
    why: "world-space emission gate — skid marks are laid at real ground travel",
  },
  {
    file: "js/game.js", expr: "c.speed > 14",
    code: "if (c.isPlayer && c.speed > 14 && Math.random() < dt * 22) {",
    why: "world-space emission gate — wall-scrape sparks fly at 4 + c.speed * 0.22 real m/s",
  },
  {
    file: "js/game.js", expr: "c.speed > 10",
    code: "if (c.speed > 10) smokeI = Math.max(smokeI, clamp((_pvl - 3) / 5, 0, 1));",
    why: "world-space emission gate — modulated by lateral slip (m/s), itself grip-limited and absolute",
  },
  {
    file: "js/game.js", expr: "c.speed < 12", code: "if (c.speed > 0.5 && c.speed < 12)",
    // The launch-wheelspin window. Pulling away from a standstill is an
    // ACCEL/grip event in the absolute regime, and 12 m/s is below the
    // grip-limited corner floor at every pace.
    why: "upper bound of the launch window — the standstill/getaway regime, below the grip floor",
  },
  {
    file: "js/game.js", expr: "c.speed > 10", code: "if (c.offroad && c.speed > 10) {",
    why: "world-space emission gate — kickup flies at c.speed * 0.35 real m/s",
  },

  // ── exhaust after-fire, and the test hook that must mirror it ──
  {
    file: "js/game.js", expr: "c.speed > 8",
    code: "const lifted = !!c.wasOnThrottle && !thr && c.speed > 8;",
    why: "'not parked' floor for the lift-off after-fire — below the grip-limited corner floor",
  },
  {
    file: "js/agent/apex.js", expr: "G.player.speed > 8",
    code: "if (G.player && G._testInput && G._testInput.throttle && next && !next.throttle && G.player.speed > 8)",
    // setInput() reproduces the `lifted` condition in js/game.js so a scripted
    // throttle lift pops the exhaust the same way a real one does. It must use
    // the SAME number as the site above: normalising one and not the other would
    // make the debug hook and the driving model disagree about what a lift is.
    why: "mirrors the exhaustPop gate in js/game.js and must carry the identical number",
  },
  // ── the standing-start goals: the car must be STOPPED before either arms ──
  {
    file: "js/race/race-insights.js",
    expr: "Math.abs(c.speed) > 1",
    code: 'if (["launch", "start"].includes(mode) && Math.abs(c.speed) > 1) { G.announce(mode === "start" ? "SET THIS ON THE GRID, BEFORE THE LIGHTS" : "STOP THE CAR BEFORE SETTING THIS DRILL", 2, "practice"); return false; }',
    // A standing start is a standing start at every OVERALL SPEED setting: the
    // gate asks "is the car still?", the same 1 m/s floor the braking goal's
    // stop test uses, not a fraction of what the car can do.
    // ONE test for BOTH standing-start goals (launch and start) on purpose —
    // the RACE START drill needs the identical question, and duplicating the
    // literal would have meant a second approval for the same physics.
    why: "standstill test — a standing start must begin from rest, which carries no PACE term",
  },
  // ── named absolute constants (the UPPER_SNAKE form of the same rule) ──
  {
    file: "js/game.js", expr: "c.speed > REVERSE_MAX",
    code: ": braking ? (c.speed > 0 ? -brakeDecel : (c.speed > REVERSE_MAX ? -REVERSE_ACCEL * surfaceMu : 0))",
    why: "the reverse-crawl limit: REVERSE_MAX is a flat -5 m/s, deliberately not PACE-scaled",
  },
  {
    file: "js/game.js", expr: "c.speed < GRASS_V",
    code: "function beachedAt(c) { return c.offroad && c.speed < GRASS_V * 0.6 * pace.k + 1.5 * pace.k; }",
    why: "already PACE-scaled by hand (the A5 repair): GRASS_V is a pace-1 number and the bound multiplies it by max(PACE, 0.05) to clear the pace-scaled grass-drag floor",
  },
  {
    file: "js/physics/debris-pools.js", expr: "(m.speed || 0) < MARBLE_MIN_SPEED",
    code: "if ((m.speed || 0) < MARBLE_MIN_SPEED) return;",
    why: "a debris MARBLE's own ground speed (8 m/s, 'no marbles when crawling') — world-space emission, not a car-envelope fraction",
  },
  {
    file: "js/physics/wall-clamp.js", expr: "Math.abs(c.speed) >= WALL_SCRAPE_SPEED",
    code: "const grindScrape = c.wasOnWall && Math.abs(c.speed) >= WALL_SCRAPE_SPEED;",
    why: "standstill floor (2 m/s) — a car stopped against the barrier stays quiet at every pace",
  },
  {
    file: "js/race/real-replay.js", expr: "run.speed <= SPOKEN_RATE_MAX",
    code: "if (rr && rr.replayEvent && rr.commentates && rr.commentates() && run.speed <= SPOKEN_RATE_MAX) {",
    why: "not a car speed at all: run.speed is the replay playback RATE (1x, 2x), above which the commentator cannot keep up",
  },
  // ── a raw speed held in a local or a `speed` parameter, and dotted constants (#14929) ──
  // Unseen until the lint followed the name. `n` = how many byte-identical lines the row covers.
  {"file": GAME_REL, "expr": "c.speed < Quali.OT_FIRE_V", "code": ": (c.otArmed && raceCtl.level < FLAG.VSC && !aiYellowHold(c, blocker || ahead) && (isQuali() ? c.lap > 0 && c.accSm > 0 && c.speed < Quali.OT_FIRE_V * vT : gapAhead < OT_GAP) && (isQuali() || (_aiOtFire.traits = aiT,   // on a car it can attack; never under a VSC (#5715: held to the delta, it buys nothing; otGate holds the human too)", "why": "already PACE-scaled: OT_FIRE_V is a fraction (0.9) and the expression multiplies it by vT, this car's own top speed"},
  {"file": GAME_REL, "expr": "vAbs > 1", "code": "c.aiHead = vAbs > 1 ? clamp(Math.asin(clamp(vl / vAbs, -1, 1)), -AI_HEAD_MAX, AI_HEAD_MAX) : 0; c.aiHeadV = vAbs;", "why": "divide-by-zero guard — the same expression divides the lateral speed by vAbs"},
  {"file": "js/input/adaptive-assists.js", "expr": "(G && G.pace ? G.pace.vStd(v) : v) > ROLLING_V", "code": "return (G && G.pace ? G.pace.vStd(v) : v) > ROLLING_V;", "why": "pace-normalised through G.pace.vStd; the bare v is only the fallback for a caller with no game attached (the module's own unit rig)"},
  {"file": "js/net/interp.js", "expr": "v > 0", "code": "const a = decelMs2 > 0 && v > 0 ? decelMs2 : 0;", "why": "sign test — a braking rival is extrapolated toward rest only while it rolls forwards"},
  {"file": "js/physics/ai-drive.js", "expr": "Math.abs(speed || 0) < STALL_V", "code": "return live && Math.abs(speed || 0) < STALL_V ? (t || 0) + dt : 0;", "why": "standstill test for retiring a parked car — a stopped car is stopped at every pace, the same absolute regime as REVERSE_MAX"},
  {"file": "js/physics/brake-cue.js", "expr": "v < 8", "code": "if (v < 8 || !(dist > 0)) return 0;", "why": "crawl floor for the braking cue — the corner speed it is compared with is grip-limited with no PACE in it, and 8 m/s is walking the car, not a fraction of its top speed"},
  {"file": "js/physics/grip-steer.js", "expr": "speed > 0", "code": "if (!(speed > 0)) return res(driverDelta, 0);   // rest + reverse", "why": "sign test — GRIP STEER is disengaged at rest and in reverse"},
  {"file": "js/physics/player-forces.js", "expr": "vAbs >= LOW_YAW_V", "code": "if (vAbs >= LOW_YAW_V) {", "why": "numerical-stability bound — explicit Euler on yaw chatters below a real ground speed, which the time step fixes and the pace setting does not"},
  {"file": "js/physics/player-forces.js", "expr": "vAbs >= COUPLE_V_MIN", "code": "if (vAbs >= COUPLE_V_MIN) {", "why": "numerical-stability floor — the coupling term is skipped near rest so explicit Euler cannot reverse the car through zero"},
  {"file": "js/physics/player-forces.js", "expr": "u0 > 0", "code": "if (u0 > 0) u1 = Math.max(0, u1);", "why": "sign test — the coupling term may slow the car to rest but not carry it through zero, from either side"},
  {"file": "js/physics/player-forces.js", "expr": "u0 < 0", "code": "else if (u0 < 0) u1 = Math.min(0, u1);", "why": "sign test — the coupling term may slow the car to rest but not carry it through zero, from either side"},
  {"file": "js/physics/wheel-state.js", "expr": "vx > 0", "code": "if (vx > 0 && aReq < 0 && vw < 0) vw = 0;   // the KAPPA_VMIN floor must not push a braked rim below 0 (G471)", "why": "sign test — which way the body rolls decides which way the rim may lock or spin; zero is zero at every pace"},
  {"file": "js/physics/wheel-state.js", "expr": "vx >= 0", "code": "if (vx >= 0 && vw > vx && vw1 < vx) vw1 = vx;", "why": "sign test — which way the body rolls decides which way the rim may lock or spin; zero is zero at every pace"},
  {"file": "js/physics/wheel-state.js", "expr": "vx >= 0", "code": "if (vx >= 0 && vw < vx && vw1 > vx) vw1 = vx;", "why": "sign test — which way the body rolls decides which way the rim may lock or spin; zero is zero at every pace"},
  {"file": "js/physics/wheel-state.js", "expr": "vx < 0", "code": "if (vx < 0 && vw < vx && vw1 > vx) vw1 = vx;", "why": "sign test — which way the body rolls decides which way the rim may lock or spin; zero is zero at every pace"},
  {"file": "js/physics/wheel-state.js", "expr": "vx < 0", "code": "if (vx < 0 && vw > vx && vw1 < vx) vw1 = vx;", "why": "sign test — which way the body rolls decides which way the rim may lock or spin; zero is zero at every pace"},
  {"file": "js/physics/wheel-state.js", "expr": "vx > 0", "code": "if (vx > 0 && aReq < 0 && vw1 < 0) vw1 = 0;", "why": "sign test — which way the body rolls decides which way the rim may lock or spin; zero is zero at every pace"},
  {"file": "js/physics/wheel-state.js", "expr": "vx < 0", "code": "const kDir = vx < 0 ? -kappa : kappa;", "why": "sign test — which way the body rolls decides which way the rim may lock or spin; zero is zero at every pace"},
  {"file": "js/physics/wheel-state.js", "expr": "vx > KAPPA_VMIN", "code": "if (aReqF < 0 && vx > KAPPA_VMIN) aReqF = clampDemand(lf, c.kappaF, c.kappaF < 0, aReqF, A.abs, A.cut, dt, +opts.muLongF || 0);", "why": "divide-by-zero floor of the slip ratio (vw - vx) / |vx|: ABS has no usable kappa below it at any pace"},
  {"file": "js/physics/wheel-state.js", "expr": "vx > KAPPA_VMIN", "code": "if (aReqR < 0 && vx > KAPPA_VMIN) aReqR = clampDemand(lb, c.kappaR, c.kappaR < 0, aReqR, A.abs, A.cut, dt, +opts.muLongR || 0);", "why": "divide-by-zero floor of the slip ratio (vw - vx) / |vx|: ABS has no usable kappa below it at any pace"},
  {"file": "js/race/damage.js", "expr": "spd < 0", "code": "if (inc > 0.3) apply(r, spd < 0 ? -LCAR : LCAR, side * WCAR * 0.4, part, sev);", "why": "sign test — which end of the car leads into the wall"},
  {"file": "js/race/race-insights.js", "expr": "v > 1", "code": "if (brake > FIRM_BRAKE && v > 1 && !drill.brakeSeen) { drill.brakeSeen = true; drill.brakeProg = current.prog; drill.brakeSpeed = v; }", "why": "standstill floor of a LEARN drill — braking counts only while the car still moves, the same 1 m/s as the drills' stop test"},
  {"file": "js/race/race-insights.js", "expr": "v > 1", "code": "if (drill.brakeSeen && v > 1) {", "why": "standstill floor of a LEARN drill — braking counts only while the car still moves, the same 1 m/s as the drills' stop test"},
  {"file": "js/race/race-insights.js", "expr": "v < 1", "code": "else if (v < 1) { failDrill(drill.phase ? \"stopped in the corner\" : \"stopped before the corner\"); finishDrill(current, c); }", "why": "standstill test of a LEARN drill — the attempt ends when the car has stopped, which carries no PACE term"},
  {"file": "js/race/race-insights.js", "expr": "v < 1", "code": "else if (v < 1 && now - drill.time > 6) { failDrill(\"the car never got away\"); finishDrill(current, c); }", "why": "standstill test of a LEARN drill — the attempt ends when the car has stopped, which carries no PACE term"},
  {"file": "js/race/race-insights.js", "expr": "v < 1", "code": "if (v < 1) {", "why": "standstill test of a LEARN drill — the attempt ends when the car has stopped, which carries no PACE term"},
  {"file": "js/race/race-insights.js", "expr": "v < 1", "code": "else if (v < 1) { failDrill(\"stopped before releasing the brake\"); finishDrill(current, c); }", "why": "standstill test of a LEARN drill — the attempt ends when the car has stopped, which carries no PACE term"},
  {"file": "js/race/race-insights.js", "expr": "v < 1", "code": "else if (v < 1) { failDrill(\"stopped before the gate\"); finishDrill(current, c); }", "n": 3, "why": "standstill test of a LEARN drill — the attempt ends when the car has stopped, which carries no PACE term"},
  {"file": "js/race/race-insights.js", "expr": "v < 1", "code": "if (v < 1) { if (!drill.brakeSeen) failDrill(\"stopped without firm braking\"); finishDrill(current, c); }", "why": "standstill test of a LEARN drill — the attempt ends when the car has stopped, which carries no PACE term"},
  {"file": "js/race/race-insights.js", "expr": "v < 1", "code": "else if (v < 1) { failDrill(\"stopped before the taper\"); finishDrill(current, c); }", "why": "standstill test of a LEARN drill — the attempt ends when the car has stopped, which carries no PACE term"},
  {"file": "js/race/race-insights.js", "expr": "v < 1", "code": "else if (v < 1 && now - drill.time > 3) { failDrill(\"the car stopped\"); finishDrill(current, c); }", "why": "standstill test of a LEARN drill — the attempt ends when the car has stopped, which carries no PACE term"},
];

// ── open findings ─────────────────────────────────────────────────────────────
// Sites the audit could NOT justify as absolute. They are recorded rather than
// silently exempted, and deliberately NOT fixed here: this file is the guard,
// not the repair. Fixing one means deleting its row.
//
// EMPTY, and that is the point: the one finding this list ever held — the rain
// spray's `wet && c.speed > 15` with its `clamp((c.speed - 15) / 45, 0, 1)` ramp,
// which capped spray strength at 0.47 at pace 0.5 — was repaired as A16 in
// docs/notes/ARCHITECTURE-REVIEW.md and both halves now read vStd(c.speed). A row here
// is a debt, not a licence; deleting one is what closing it looks like.
const SUSPECT = [];

const APPROVED = [...ALLOWED, ...SUSPECT];

// ── unit tests: the matcher itself ────────────────────────────────────────────
const scan = (src) => speedLiteralViolations(new Map([["synthetic.js", src]])).map((v) => v.expr);

test("flags the A13 shape — a bare speed against a literal", () => {
  assert.deepEqual(
    scan("c.otArmed = otEnabled() && gap < OT_GAP && c.speed > 15;"),
    ["c.speed > 15"],
  );
});

test("accepts the A13 fix and every other vStd()-wrapped threshold", () => {
  assert.deepEqual(scan("c.otArmed = otEnabled() && vStd(c.speed) > OT_MIN_SPEED;"), []);
  assert.deepEqual(scan("const heating = braking && vStd(c.speed) > 12;"), []);
  assert.deepEqual(scan("const lockTaper = 1 - vStd(Math.abs(c.speed)) / STEER_SPEED_REF;"), []);
  assert.deepEqual(scan("if (vStd(Math.abs(c.speed)) > 25) foo();"), []);
});

test("flags every comparison operator, in both operand orders", () => {
  assert.deepEqual(scan("if (c.speed >= 20) f();"), ["c.speed >= 20"]);
  assert.deepEqual(scan("if (player.speed <= 4.5) f();"), ["player.speed <= 4.5"]);
  assert.deepEqual(scan("if (15 < c.speed) f();"), ["15 < c.speed"]);
  assert.deepEqual(scan("if (0 > c.speed) f();"), ["0 > c.speed"]);
});

test("sees through Math.abs / a || 0 default / a wrapping paren", () => {
  assert.deepEqual(scan("const lifted = Math.abs(c.speed) > 8;"), ["Math.abs(c.speed) > 8"]);
  assert.deepEqual(scan("if ((c.speed || 0) > 8) f();"), ["(c.speed || 0) > 8"]);
  assert.deepEqual(scan("if (Math.max(0, c.speed) > 12) f();"), ["Math.max(0, c.speed) > 12"]);
  assert.deepEqual(scan("if (ds < -0.03 &&\n    c.speed >\n    15) f();"), ["c.speed > 15"]);
});

test("flags a raw speed against an UPPER_SNAKE constant — the A13 shape with the number hidden behind a name", () => {
  // `vStd(c.speed) > OT_MIN_SPEED` was fine; the same line WITHOUT vStd compares a raw
  // ground speed to a pace-5-scale number and used to pass because only digits matched.
  assert.deepEqual(scan("if (c.speed > OT_MIN_SPEED) f();"), ["c.speed > OT_MIN_SPEED"]);
  assert.deepEqual(scan("c.xArmed = !braking && c.speed > X_MIN_SPEED;"), ["c.speed > X_MIN_SPEED"]);
  assert.deepEqual(scan("if (Math.abs(c.speed) >= GRASS_V) f();"), ["Math.abs(c.speed) >= GRASS_V"]);
  assert.deepEqual(scan("if (OT_MIN_SPEED < c.speed) f();"), ["OT_MIN_SPEED < c.speed"]);
  // ...and the wrapped forms stay clean.
  assert.deepEqual(scan("if (vStd(c.speed) > OT_MIN_SPEED) f();"), []);
  assert.deepEqual(scan("if (vStd(c.speed) > X_MIN_SPEED) f();"), []);
});

test("does not flag a division, a shift, a lowercase identifier or a member of a constant", () => {
  assert.deepEqual(scan("if (c.speed > limit) f();"), []);
  assert.deepEqual(scan("if (c.speed > OT_MIN_SPEED.value) f();"), []);
  assert.deepEqual(scan("const spN = clamp(c.speed / vTop(), 0, 1);"), []);
  assert.deepEqual(scan("const n = c.speed >> 2;"), []);
  assert.deepEqual(scan("const f = (c) => c.speed;"), []);
});

test("flags a raw speed against a file-local numeric const — the A13 shape behind a lowercase name (#3009)", () => {
  // Red before #3009: a local initialised from a literal hid the raw m/s number.
  assert.deepEqual(scan("const lim = 30;\nif (c.speed > lim) f();"), ["c.speed > lim"]);
  assert.deepEqual(scan("const otMin = 15.5;\nc.otArmed = gap < 1 && c.speed >= otMin;"), ["c.speed >= otMin"]);
  assert.deepEqual(scan("const crawl = 7;\nif (Math.abs(c.speed) < crawl) f();"), ["Math.abs(c.speed) < crawl"]);
  assert.deepEqual(scan("const lim = 30;\nif (lim < c.speed) f();"), ["lim < c.speed"]);
  assert.deepEqual(scan("function g(c) {\n  const v0 = 12;\n  return (c.speed || 0) > v0;\n}"), ["(c.speed || 0) > v0"]);
  // ...and the wrapped form stays clean.
  assert.deepEqual(scan("const lim = 30;\nif (vStd(c.speed) > lim) f();"), []);
});

test("a local threshold that is not a bare numeric const stays unflagged (#3009 negatives)", () => {
  assert.deepEqual(scan("const lim = vTop() * 0.3;\nif (c.speed > lim) f();"), []);   // scale-aware initialiser
  assert.deepEqual(scan("let lim = 30;\nif (c.speed > lim) f();"), []);               // reassignable
  assert.deepEqual(scan("const lim = 30;\nfunction g(lim) { return c.speed > lim; }"), []);   // parameter shadows it
  assert.deepEqual(scan("const lim = 30;\n{ const lim = vTop(); if (c.speed > lim) f(); }"), []); // second declaration
  assert.deepEqual(scan("const lim = 30;\nif (c.speed > limit) f();"), []);           // a different name
  assert.deepEqual(scan("const lim = 30;\nif (c.speed > lim.max) f();"), []);         // a property of it
  assert.deepEqual(scan("const lim = 30;\nif (c.speed > lim(c)) f();"), []);          // a call
});

test("flags a raw speed against a dotted or one-word constant (#14929)", () => {
  assert.deepEqual(scan("if (c.speed > PC.OT_MIN_SPEED) f();"), ["c.speed > PC.OT_MIN_SPEED"]);
  assert.deepEqual(scan("if (c.speed > VMAX) f();"), ["c.speed > VMAX"]);
  assert.deepEqual(scan("if (c.speed > PhysicsConsts.VMAX) f();"), ["c.speed > PhysicsConsts.VMAX"]);
  assert.deepEqual(scan("if (PC.X_MIN_SPEED < c.speed) f();"), ["PC.X_MIN_SPEED < c.speed"]);
  assert.deepEqual(scan("if (vStd(c.speed) > PC.OT_MIN_SPEED) f();"), []);
  assert.deepEqual(scan("if (c.speed > PC.OT_MIN_SPEED.value || c.speed > PC.MAX(c)) f();"), []);
});

test("flags a raw speed held in a local, a destructured name or a `speed` parameter (#14929)", () => {
  assert.deepEqual(scan("const v = c.speed; if (v > 60) f();"), ["v > 60"]);
  assert.deepEqual(scan("let v = Math.abs(c.speed || 0); if (v > OT_MIN_SPEED) f();"), ["v > OT_MIN_SPEED"]);
  assert.deepEqual(scan("const a = 1, v = +p?.speed || 0; if (15 < v) f();"), ["15 < v"]);
  assert.deepEqual(scan("const { gear, speed } = c; if (speed > 60) f();"), ["speed > 60"]);
  assert.deepEqual(scan("const { speed: v } = c; if (Math.abs(v) >= PC.VMAX) f();"), ["Math.abs(v) >= PC.VMAX"]);
  assert.deepEqual(scan("function u(speed, k) { const v = Math.abs(speed || 0); if (v < 8) return 0; }"), ["v < 8"]);
  assert.deepEqual(scan("if (Math.abs(c.vx) > 40) f();"), ["Math.abs(c.vx) > 40"]);
});

test("a local that is not a raw speed, or is out of scope, stays unflagged (#14929 negatives)", () => {
  assert.deepEqual(scan("const v = vStd(c.speed); if (v > 60) f();"), []);            // normalised at the declaration
  assert.deepEqual(scan("const v = c.speed; if (vStd(v) > 60) f();"), []);            // normalised at the use
  assert.deepEqual(scan("const v = c.speed / vTop(); if (v > 0.5) f();"), []);        // a ratio
  assert.deepEqual(scan("{ const v = c.speed; g(v); } if (v > 60) f();"), []);        // the block has ended
  assert.deepEqual(scan("const v = c.speed; { const v = w.gap; if (v > 60) f(); }"), []);   // re-declared
  assert.deepEqual(scan("const v = c.speed; if (o.v > 60 || v2 > 60) f();"), []);     // other names
  assert.deepEqual(scan("const v = c.speed; if (v * v > 60) f();"), []);              // a product
  assert.deepEqual(scan("const v = c.speed; if (v1 < v) f();"), []);                  // a digit that ends a name is no literal
  assert.deepEqual(scan("o.v = c.speed; if (v > 60) f();"), []);                      // a property, not a local
});

test("comments and strings are not code", () => {
  assert.deepEqual(scan("// the old gate was c.speed > 15, see A13\nconst a = 1;"), []);
  assert.deepEqual(scan("/* c.speed > 15 */ const a = 1;"), []);
  assert.deepEqual(scan('Log.warn("game", "c.speed > 15");'), []);
  assert.deepEqual(scan("Log.warn(`game`, `c.speed > 15`);"), []);
});

test("stripNonCode preserves every byte offset", () => {
  const src = 'const a = 1; // c.speed > 15\nconst b = "c.speed > 15";\n/* x */\n';
  const out = stripNonCode(src);
  assert.equal(out.length, src.length);
  assert.equal(out.split("\n").length, src.split("\n").length);
  const [l0, l1, l2] = out.split("\n");
  assert.equal(l0.trimEnd(), "const a = 1;");        // code kept, comment blanked
  assert.equal(l1.replace(/ +/g, " "), 'const b = " ";');
  assert.equal(l2.trim(), "");
});

// ── the real thing ────────────────────────────────────────────────────────────
test("js/game.js and every manifest module that reads a speed contain only APPROVED absolute speed thresholds", () => {
  const found = speedLiteralViolations(readFiles());
  const approved = new Set(APPROVED.map(violationKey));
  const unapproved = found.filter((v) => !approved.has(violationKey(v)));

  assert.deepEqual(
    unapproved.map((v) => `${v.file}:${v.line}  ${v.expr}`),
    [],
    "A speed compared against a numeric literal is PACE-sensitive: the OVERALL SPEED\n" +
    "slider scales real m/s, so this threshold is a different fraction of the car's\n" +
    "envelope at every setting. Wrap it in vStd() — or, if it is genuinely absolute\n" +
    "(a force, a divide-by-zero floor, a sign test, the reverse crawl), add it to\n" +
    "ALLOWED in tests/unit/vstd-invariant.test.mjs WITH the reason.",
  );

  // The exemption must not outlive the code it exempts.
  const seen = new Set(found.map(violationKey));
  assert.deepEqual(
    APPROVED.filter((a) => !seen.has(violationKey(a))).map((a) => `${a.file}  ${a.expr}`),
    [],
    "stale entry: this site no longer exists (or its line changed). Delete the row.",
  );

  // Set comparison alone would hide a second, byte-identical copy of an already
  // approved line, so pin the count too. (The `closing` test used to appear
  // twice — once per collision pass — until the passes were deduplicated into
  // pairContact(); every approved expression is unique in the source now.)
  assert.equal(found.length, APPROVED.reduce((n, a) => n + (a.n || 1), 0));
});

test("every approved site carries a written justification", () => {
  for (const a of APPROVED) {
    assert.ok(a.why && a.why.length > 20, `${a.file} ${a.expr}: no justification`);
    assert.ok(a.file && a.expr && a.code, `${a.file} ${a.expr}: incomplete row`);
  }
});

test("open findings are recorded, not quietly exempted", () => {
  // SUSPECT is a defect register, not a second allow-list: each row must explain
  // the arithmetic, so "we already know" never decays into "we accepted it".
  for (const s of SUSPECT) {
    assert.match(s.why, /UNJUSTIFIED/, `${s.file} ${s.expr}: SUSPECT rows must say so`);
    assert.ok(s.note && s.note.length > 200, `${s.file} ${s.expr}: needs the measured detail`);
  }
  assert.ok(SUSPECT.length <= 1, "a growing suspect list means the guard is being used as an allow-list");
});

test("the lint's roster is every manifest file list: FULL, DEFERRED and every LAZY_* (js/race/* included)", () => {
  const manifest = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const roster = new Set(rosterFiles());
  const all = [...manifest.FULL, ...Object.values(manifest.DEFERRED).flat()];
  for (const [k, v] of Object.entries(manifest)) if (/^LAZY_/.test(k) && Array.isArray(v) && v.every((f) => typeof f === "string")) all.push(...v);
  assert.deepEqual(all.filter((f) => !roster.has(f)), [], "a manifest list the lint does not read");
  const race = all.filter((f) => /^js\/race\/[^/]+\.js$/.test(f));
  assert.ok(race.length > 10, `js/race/* is in the manifest (${race.length})`);
  assert.deepEqual(race.filter((f) => !roster.has(f)), []);
  for (const k of ["LAZY_RACE_SESSION", "LAZY_AUDIO", "LAZY_TRACK_BUILD", "LAZY_WORKER", "LAZY_DEV", "LAZY_GARAGE_EXTERIOR"]) {
    for (const f of manifest[k] || []) assert.ok(roster.has(f), `${k}: ${f}`);
  }
  assert.equal(roster.size, new Set(all).size, "deduplicated");
  // a synthetic manifest: a new LAZY_ list is picked up with no edit to the lint; *_EDGES pair lists are not files
  assert.deepEqual(rosterFiles({ FULL: ["a.js"], DEFERRED: { x: ["b.js"] }, LAZY_NEW: ["c.js", "a.js"], LAZY_NEW_EDGES: [["c.js", "a.js"]] }),
    ["a.js", "b.js", "c.js"]);
});
