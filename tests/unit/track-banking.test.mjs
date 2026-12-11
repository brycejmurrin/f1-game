/* track-banking.test.mjs — characterization pin for the banking carve (#9330).
 * bankingProfile / bankAngle / banking moved out of js/track/core/mesh.js into
 * js/track/core/surface.js with no behaviour change. This table was recorded on
 * the pre-move code and must pass unchanged after it:
 *   - zandvoort: `bankZones` turn anchors, one with insideAngleDeg (a `varying` bowl);
 *   - singapore: frac zones with a non-zero `_sceneryShift` and `sceneryLapMirror`;
 *   - zandvoort with `banked: true` and no zones: the legacy two-corner auto-pick.
 * #10881 re-recorded the legacy lift digest and Bahrain T6: the sign-flip blend
 * lowers shoulder lift. Peak samples (the rows below) stayed put.
 * Each row samples the profile's peak node and its neighbours: bankingProfile's
 * arrays (digest + peak), bankAngle at x = 0 / ±0.6 w / off the road, banking()
 * lerp and smooth at the same points.
 * Run: node --test tests/unit/track-banking.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");
const Tracks = buildContext();

// `+ 0` folds -0 into 0: the golden is JSON, which has no -0.
const r9 = (v) => (v === null || v === undefined ? v : Math.round(v * 1e9) / 1e9 + 0);

function digest(arr) {
  if (!arr) return null;
  let sum = 0, wsum = 0, nz = 0;
  for (let i = 0; i < arr.length; i++) { sum += arr[i]; wsum += arr[i] * ((i % 97) + 1); if (arr[i]) nz++; }
  return [r9(sum), r9(wsum), nz];
}

function measure(def) {
  const track = Tracks.buildCenterline(def);
  const bp = track.bankP;
  if (!bp) return null;
  const { n, total } = track, ds = total / n;
  let peak = 0;
  for (let k = 1; k < n; k++) if (bp.lift[k] > bp.lift[peak]) peak = k;
  // The bowl's own peak too, where bankAngle/banking take their `varying` branch.
  let bowl = -1;
  if (bp.varying) for (let k = 0; k < n; k++) if (bp.varying[k] && (bowl < 0 || bp.varying[k] * bp.lift[k] > bp.varying[bowl] * bp.lift[bowl])) bowl = k;
  const rows = [];
  const scratch = {};
  for (const [at, dk] of [[peak, -7], [peak, -1], [peak, 0], [peak, 3], [bowl, -2], [bowl, 0]]) {
    if (at < 0) continue;
    const k = (at + dk + n) % n, s = (k + 0.37) * ds, w = track.hw[k];
    for (const x of [0, -0.6 * w, 0.6 * w, w + 3]) {
      const lerp = Tracks.banking(track, s, x);
      const smooth = Tracks.banking(track, s, x, scratch, true);
      rows.push([k, r9(x / w), r9(Tracks.bankAngle(track, s, x)),
        lerp && [r9(lerp.dy), r9(lerp.roll)], smooth && [r9(smooth.dy), r9(smooth.roll)]]);
    }
  }
  // Off any bank: the flat path returns 0 / null.
  let flat = 0;
  while (flat < n && bp.lift[flat] !== 0) flat++;
  const fs = (flat + 0.5) * ds;
  return {
    n, peak, bowl, peakLift: r9(bp.lift[peak]), peakSign: bp.bsign[peak],
    lift: digest(bp.lift), bsign: digest(bp.bsign), varying: digest(bp.varying || null),
    flat: [Tracks.bankAngle(track, fs, 0), Tracks.banking(track, fs, 0)],
    rows,
  };
}

const byId = (id) => Tracks.LIST.find((d) => d.id === id);

// GOLDEN: recorded on the pre-move tree (mesh.js owner), see the header.
const GOLDEN = JSON.parse(String.raw`
{
  "zandvoort": {"n":1054,"peak":960,"bowl":220,"peakLift":4.548875809,"peakSign":-1,"lift":[165.435160393,9420.422726954,175],"bsign":[-43,-4002,175],"varying":[20.721152544,559.471118689,33],"flat":[0,null], "rows": [
    [953,0,-0.213937754,[0,-0.213937754],[0,-0.21414545]],
    [953,-0.6,-0.213937754,[0.912502788,-0.213937754],[0.913416329,-0.21414545]],
    [953,0.6,-0.213937754,[-0.912502788,-0.213937754],[-0.913416329,-0.21414545]],
    [953,1.428571429,0,[-1.520837981,0],[-1.522360548,0]],
    [959,0,-0.31258217,[0,-0.31258217],[0,-0.313159622]],
    [959,-0.6,-0.31258217,[1.357343376,-0.31258217],[1.360022478,-0.313159622]],
    [959,0.6,-0.31258217,[-1.357343376,-0.31258217],[-1.360022478,-0.313159622]],
    [959,1.428571429,0,[-2.26223896,0],[-2.26670413,0]],
    [960,0,-0.313233232,[0,-0.313233232],[0,-0.313813023]],
    [960,-0.6,-0.313233232,[1.360364067,-0.313233232],[1.363055163,-0.313813023]],
    [960,0.6,-0.313233232,[-1.360364067,-0.313233232],[-1.363055163,-0.313813023]],
    [960,1.428571429,0,[-2.267273445,0],[-2.271758606,0]],
    [963,0,-0.285852257,[0,-0.285852257],[0,-0.286332396]],
    [963,-0.6,-0.285852257,[1.234385228,-0.285852257],[1.236576309,-0.286332396]],
    [963,0.6,-0.285852257,[-1.234385228,-0.285852257],[-1.236576309,-0.286332396]],
    [963,1.428571429,0,[-2.057308713,0],[-2.060960515,0]],
    [218,0,0.203493058,[0,0.203493058],[0,0.20387597]],
    [218,-0.6,0.12790542,[-0.612970819,0.12790542],[-0.614156803,0.128150195]],
    [218,0.6,0.276798171,[0.897505447,0.276798171],[0.899241953,0.277306712]],
    [218,1.491803286,0,[1.653917206,0],[1.657117227,0]],
    [220,0,0.207804621,[0,0.207804621],[0,0.208203937]],
    [220,-0.6,0.130662931,[-0.62633586,0.130662931],[-0.627574888,0.13091847]],
    [220,0.6,0.282520441,[0.917074401,0.282520441],[0.918888572,0.283049978]],
    [220,1.491803286,0,[1.689978746,0],[1.693321888,0]]
  ]},
  "singapore": {"n":1227,"peak":113,"bowl":-1,"peakLift":0.628893375,"peakSign":1,"lift":[44.938846955,1654.33058691,146],"bsign":[82,4273,146],"varying":null,"flat":[0,null], "rows": [
    [106,0,0.017964293,[0,0.017964293],[0,0.017886537]],
    [106,-0.6,0.017964293,[-0.064678413,0.017964293],[-0.064398399,0.017886537]],
    [106,0.6,0.017964293,[0.064678413,0.017964293],[0.064398399,0.017886537]],
    [106,1.5,0,[0.107797355,0],[0.107330665,0]],
    [112,0,0.051692978,[0,0.051692978],[0,0.051933439]],
    [112,-0.6,0.051692978,[-0.186260657,0.051692978],[-0.187128646,0.051933439]],
    [112,0.6,0.051692978,[0.186260657,0.051692978],[0.187128646,0.051933439]],
    [112,1.5,0,[0.310434428,0],[0.311881076,0]],
    [113,0,0.051968213,[0,0.051968213],[0,0.052211266]],
    [113,-0.6,0.051968213,[-0.187254169,0.051968213],[-0.188131539,0.052211266]],
    [113,0.6,0.051968213,[0.187254169,0.051968213],[0.188131539,0.052211266]],
    [113,1.5,0,[0.312090281,0],[0.313552566,0]],
    [116,0,0.041019236,[0,0.041019236],[0,0.041159106]],
    [116,-0.6,0.041019236,[-0.147752126,0.041019236],[-0.148256511,0.041159106]],
    [116,0.6,0.041019236,[0.147752126,0.041019236],[0.148256511,0.041159106]],
    [116,1.5,0,[0.246253543,0],[0.247094185,0]]
  ]},
  "legacy": {"n":1054,"peak":563,"bowl":-1,"peakLift":4.548875809,"peakSign":-1,"lift":[68.02433664,5397.531345543,42],"bsign":[-38,-3204,42],"varying":null,"flat":[0,null], "rows": [
    [556,0,-0.110930409,[0,-0.110930409],[0,-0.110454061]],
    [556,-0.6,-0.110930409,[0.467828258,-0.110930409],[0.465802881,-0.110454061]],
    [556,0.6,-0.110930409,[-0.467828258,-0.110930409],[-0.465802881,-0.110454061]],
    [556,1.428571429,0,[-0.779713764,0],[-0.776338135,0]],
    [562,0,-0.310404729,[0,-0.310404729],[0,-0.31164111]],
    [562,-0.6,-0.310404729,[1.347250048,-0.310404729],[1.352979441,-0.31164111]],
    [562,0.6,-0.310404729,[-1.347250048,-0.310404729],[-1.352979441,-0.31164111]],
    [562,1.428571429,0,[-2.245416746,0],[-2.254965734,0]],
    [563,0,-0.312970687,[0,-0.312970687],[0,-0.313914867]],
    [563,-0.6,-0.312970687,[1.359145802,-0.312970687],[1.363527976,-0.313914867]],
    [563,0.6,-0.312970687,[-1.359145802,-0.312970687],[-1.363527976,-0.313914867]],
    [563,1.428571429,0,[-2.265243003,0],[-2.272546626,0]],
    [566,0,-0.278086769,[0,-0.278086769],[0,-0.278666108]],
    [566,-0.6,-0.278086769,[1.199032928,-0.278086769],[1.201664901,-0.278666108]],
    [566,0.6,-0.278086769,[-1.199032928,-0.278086769],[-1.201664901,-0.278666108]],
    [566,1.428571429,0,[-1.998388214,0],[-2.002774835,0]]
  ]}
}
`);

test("zandvoort: turn-anchored bankZones with a varying bowl", () => {
  const got = measure(byId("zandvoort"));
  assert.ok(got && got.varying, "zandvoort carries insideAngleDeg, so the profile has a varying array");
  assert.deepEqual(got, GOLDEN.zandvoort);
});

test("singapore: frac bankZones under _sceneryShift and sceneryLapMirror", () => {
  const def = byId("singapore");
  const got = measure(def);
  assert.ok(def._sceneryShift > 0 && def.reverse && def.sceneryLapMirror, "the case needs a shifted, mirrored frac circuit");
  assert.deepEqual(got, GOLDEN.singapore);
});

test("Bahrain banking sits on T1, T4, the T5–T7 sweep and T15 and preserves adverse T10", () => {
  const def = byId("bahrain");
  const track = Tracks.buildCenterline(def);
  const angleAt = (f) => Tracks.bankAngle(track, f * track.total) * 180 / Math.PI;
  for (const turn of [1, 4, 10, 15]) {
    const angle = angleAt(def.turns[turn - 1]);
    assert.ok(Math.abs(angle + 3) < 0.05, `T${turn} should have 3° of left-high roll at its apex, got ${angle}°`);
  }
  assert.ok(Tracks.curvature(track, def.turns[9] * track.total) > 0, "the left-high bank at the left-hand T10 is adverse");

  // T6 sits on the sign flip. #10881's wider blend lowers that apex from -4° to -2.56°
  // so the edge grade holds 0.05; T5 and T7 stay on their authored shoulders.
  for (const [turn, expected] of [[5, 0.56], [6, -2.56], [7, 0.89]]) {
    const angle = angleAt(def.turns[turn - 1]);
    assert.ok(Math.abs(angle - expected) < 0.1, `T${turn} belongs to the alternating tapered sweep, got ${angle}°`);
  }
  assert.equal(angleAt(def.turns[7]), 0, "the sweep ends before T8");
  assert.ok(Math.abs(angleAt((0.4064 + def._sceneryShift) % 1) + 3.5) < 0.05, "the unnamed bank keeps its existing station");
  assert.ok(angleAt((0.0475 + def._sceneryShift) % 1) > 0, "the old T1 station now follows the right-high sweep approach");

  for (const authored of [0.1166, 0.3373, 0.9799]) {
    const angle = angleAt((authored + def._sceneryShift) % 1);
    assert.ok(Math.abs(angle) < 0.05, `the old fraction ${authored} should not carry the bank, got ${angle}°`);
  }
});

test("legacy banked:true without zones auto-picks two corners", () => {
  const def = Object.assign({}, byId("zandvoort"), { bankZones: null });
  const got = measure(def);
  assert.ok(got && !got.varying, "the legacy branch has no varying array");
  assert.deepEqual(got, GOLDEN.legacy);
});
