/* cam-motion.test.mjs — each camera's live motion has its own signature. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCamMotion } from "../../tools/shot/cam-motion.mjs";
import { loadRig, makeTrack, BEND } from "../helpers/camera-rig.mjs";

// checkCamMotion() solves every mode on a STRAIGHT road with the corner knobs
// zeroed: it owns speed-open, braking and slide signatures, not corners.
test("on a straight, each camera moves differently through speed, a brake, and a slide", () => {
  const r = checkCamMotion();
  assert.equal(r.ok, true, r.failures.join("\n"));
  assert.equal(r.rows.length, 18);
  assert.ok(r.rows.some(row => row.mode === "helmet"));
});

// The corner half: the same chase rig on a curved road (shared fixture) with
// the shipped corner lead. The aim must swing into the bend, to the side the
// bend turns, and sit centred on the straights.
function chaseAimLat(rig, track, s, lead) {
  const sm = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  rig.ctx.Tracks.sample(track, s, sm);
  rig.ctx.CamTune.cornerLead = () => lead;   // null = the rig's shipped default
  rig.feel.resetFollow();
  const v = rig.cams.vantage(track, "chase", s, 0, 60, 0, { snap: true, att: {}, carPos: [sm.p[0], sm.p[2]], carHead: Math.atan2(sm.t[0], sm.t[2]) });
  return (v.tgt[0] - sm.p[0]) * sm.r[0] + (v.tgt[2] - sm.p[2]) * sm.r[2];
}

test("chase corner lead swings the aim into a bend, left bend one way, right the other, none on a straight", () => {
  const rig = loadRig(), track = makeTrack(BEND);
  const K = (s) => rig.ctx.Tracks.curvature(track, s);
  const left = 480, right = 1000, straight = 700;
  assert.ok(K(left) > 0.01 && K(right) < -0.01 && Math.abs(K(straight)) < 1e-9, "fixture: left bend, right bend, straight");
  const swing = (s) => chaseAimLat(rig, track, s, null) - chaseAimLat(rig, track, s, 0);
  assert.ok(swing(left) < -0.1, `left bend aims left, got ${swing(left).toFixed(3)} m`);
  assert.ok(swing(right) > 0.1, `right bend aims right, got ${swing(right).toFixed(3)} m`);
  assert.ok(Math.abs(swing(straight)) < 0.02, `straight stays centred, got ${swing(straight).toFixed(3)} m`);
});

// #10913: TURN CHASING yaws camTgt - camEye, which is the seated XR anchor's forward (XrBoot.applyEyes). While an
// XR session presents, or under reduce-motion, the onboard aim stays nose-locked whatever the slider says.
test("cockpit turn chasing is nose-locked while XR presents and under reduce-motion, in both onboard branches", () => {
  const opts = { lead: 0.35, turnChaseLead() { return this.lead; }, layout: () => ({ eyeF: 0.2, eyeU: 0.85 }), shakeScale: () => 1 };
  const rig = loadRig({ CockpitOpts: opts }), track = makeTrack(BEND);
  const aimLat = (s, extra, carPos) => {
    const sm = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
    rig.ctx.Tracks.sample(track, s, sm);
    if (rig.feel) rig.feel.resetFollow();
    const base = { snap: true, att: {} };
    if (carPos) Object.assign(base, { carPos: [sm.p[0], sm.p[2]], carHead: Math.atan2(sm.t[0], sm.t[2]) });
    const v = rig.cams.vantage(track, "cockpit", s, 0, 60, 0, Object.assign(base, extra));
    return (v.tgt[0] - v.eye[0]) * sm.r[0] + (v.tgt[2] - v.eye[2]) * sm.r[2];
  };
  for (const carPos of [true, false]) {
    opts.lead = 0; const locked = aimLat(480, {}, carPos); opts.lead = 0.35;
    assert.ok(Math.abs(aimLat(480, {}, carPos) - locked) > 0.5, `anti-vacuity (carPos ${carPos}): the shipped lead swings the aim in a bend`);
    assert.ok(Math.abs(aimLat(480, { reduceMotion: true }, carPos) - locked) < 1e-9, `reduce-motion is nose-locked (carPos ${carPos})`);
    rig.ctx.XrBoot = { comfort: () => true };
    try { assert.ok(Math.abs(aimLat(480, {}, carPos) - locked) < 1e-9, `an XR session is nose-locked: the anchor never yaws with the head still (carPos ${carPos})`); }
    finally { delete rig.ctx.XrBoot; }
  }
});
