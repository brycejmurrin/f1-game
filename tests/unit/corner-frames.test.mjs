// corner-frames.test.mjs — corner-anchored circuit data must sit on the corner it names.
//
// Fleet guard for the stale-lap-frame class (audit 2026-11-09, W5): a start-line
// move or a re-traced path leaves turns[], bankZones and corner-labelled scenery
// kits keyed to the OLD centreline, so each lands on a real piece of road — the
// wrong one. tools/track/corner-frames.cjs measures every circuit against its
// BUILT curvature; this test pins today's offenders in a SHRINK-ONLY baseline
// (tests/data/corner-frames-baseline.json: stable key -> measured offset m):
//   - a row that is not in the baseline and offends is red (a new offender);
//   - a baselined row that grew by more than SLACK_M is red;
//   - a baselined row that no longer offends is red until its row is deleted
//     (so a fix always shrinks the list and nothing re-grows into the gap).
// Print the table: node tools/track/corner-frames.cjs [--md]
// Rewrite the baseline after a fix: node tools/track/corner-frames.cjs --baseline
//
// TIERS (#6569 rank 3, Bryce's option B, 2026-11-25): the two whole-roster baseline checks above
// live in corner-frames-roster.test.mjs, in test:sweeps, which CI runs on every diff that can move
// them (the fleet trigger covers js/track/, js/circuits/ and tools/track/; a HAND_TARGETED rule in
// tools/ci/geometry-paths.mjs covers the baseline). This file keeps the parser, kinkAt and the
// named-circuit pins on the floor, auditing only the circuits they name (the roster audit was
// ~60 s at module load, outside any test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs, { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const CF = require("../../tools/track/corner-frames.cjs");

// Every circuit a test below reads a row of, audited once before any test mutates a def
// (measure() is per circuit, so these rows are the roster audit's rows for these circuits).
const rows = CF.audit(["okayama", "istanbul", "baku", "redbull", "mosport", "spa"]);

test("Attwood banking peaks at the surveyed exit station", () => {
  const row = rows.find(r => r.stable === "okayama|bank:frac0.895");
  assert.ok(row && !row.bad && row.offsetM <= 2, row?.detail);
  const tracks = CF.context();
  const def = tracks.LIST.find(d => d.id === "okayama");
  const tr = tracks.buildCenterline(def, { line: false });
  const lift = tr.bankP.lift;
  const peak = lift.indexOf(Math.max(...lift));
  const exitM = (peak / tr.n - def.turns[10]) * tr.total;
  assert.ok(Math.abs(exitM - 100) <= tr.total / tr.n / 2, `Attwood peak is ${exitM} m beyond T11`);
  const zone = def.bankZones[0];
  const measuredRow = () => CF.measure(tracks, "okayama").find(r => r.kind === "bank");
  zone.widthM = 80;
  assert.equal(measuredRow().bad, true, "an exit zone must still cover the apex");
  zone.widthM = 570;
  zone.frac = 0.89;
  assert.equal(measuredRow().bad, true, "a measured peak moving several road nodes fails");
});

test("Istanbul Turn 8 banking covers its first and last apex and the road between them", () => {
  const stable = "istanbul|bank:frac0.457";
  const row = rows.find(r => r.stable === stable);
  assert.ok(row && !row.bad && row.offsetM === 0, row?.detail);
  const tracks = CF.context();
  const def = tracks.LIST.find(d => d.id === "istanbul");
  const zone = def.bankZones.find(z => z.frac === 0.457);
  const measuredRow = () => CF.measure(tracks, "istanbul").find(r => CF.stableKey(r) === stable);

  zone.widthM = 80;
  assert.equal(measuredRow().bad, true, "a narrower zone under the same peak leaves the apexes flat");
  def.bankZones.push({ ...zone, widthM: 300 });
  assert.equal(measuredRow().bad, true, "another zone cannot supply the missing camber");
  def.bankZones.pop();
  zone.widthM = 300;
  zone.angleDeg = -7;
  assert.equal(measuredRow().bad, true, "continuous adverse camber fails");
});

test("a one-turn continuous bank rejects outward camber, a span off its apex and a wrong turn", (t) => {
  const tracks = CF.context();
  const def = tracks.LIST.find(d => d.id === "istanbul");
  const zone = def.bankZones.find(z => z.frac === 0.457);
  const LABEL = "// T8 continuous bank 0.4386-0.4764";
  const read = fs.readFileSync;
  // measure() reads the label from the circuit source, so swap the label there.
  const rowWith = (label) => {
    let swapped = false;
    const mock = t.mock.method(fs, "readFileSync", (file, ...rest) => {
      const text = read.call(fs, file, ...rest);
      if (typeof text !== "string" || !text.includes(LABEL)) return text;
      swapped = true;
      return text.replace(LABEL, label);
    });
    try {
      const row = CF.measure(tracks, "istanbul").find(r => CF.stableKey(r) === "istanbul|bank:frac0.457");
      assert.ok(swapped, "the label was swapped in the source measure() read");
      return row;
    } finally { mock.mock.restore(); }
  };
  // [bad, the reason the audit gives in its closing brackets]
  const verdict = (label) => { const r = rowWith(label); return [r.bad, r.detail.replace(/ — ".*$/, "").split("(").pop()]; };
  const off = [true, "not that turn's span)"], loose = [true, "span ends off the apexes)"];
  assert.deepEqual({
    own: verdict(LABEL),
    wrongTurnBefore: verdict("// T7 continuous bank 0.4386-0.4764"),
    wrongTurnAfter: verdict("// T9 continuous bank 0.4386-0.4764"),
    spanShortOfApex: verdict("// T8 continuous bank 0.4386-0.4650"),
    startOffApex: verdict("// T8 continuous bank 0.4500-0.4764"),
    endOffApex: verdict("// T8 continuous bank 0.4386-0.4850"),
    spanOverNextTurn: verdict("// T8 continuous bank 0.4386-0.6234"),
  }, { own: [false, "continuous camber)"], wrongTurnBefore: off, wrongTurnAfter: off, spanShortOfApex: off,
    startOffApex: loose, endOffApex: loose, spanOverNextTurn: off });

  zone.angleDeg = -7;
  assert.deepEqual(verdict(LABEL), [true, "span not covered)"], "outward camber fails");
});

test("corner-frames: label parsing names the corners a comment means", () => {
  const def = { turns: new Array(20).fill(0) };
  assert.deepEqual(CF.cornersIn("// T2/3 apron", def, {}), [2, 3]);
  assert.deepEqual(CF.cornersIn("// Turns 9-10 chicane", def, {}), [9, 10]);
  assert.deepEqual(CF.cornersIn("// banked final right", def, {}), [20]);
  assert.deepEqual(CF.cornersIn("// Adelaide hairpin", def, { Adelaide: 6 }), [6]);
  assert.deepEqual(CF.cornersIn("// T45 is not a turn here", def, {}), []);
  const lab = CF.lineLabels("// TURN 8 kit\n// (real: footbridge at T7)\nfoo();\nbar(); // T3\n\nbaz();");
  assert.equal(lab[3].head, "// TURN 8 kit");
  assert.equal(lab[4].own, "// T3");
  assert.equal(lab[6].head, null);
});

test("corner-frames finds the actual bankZones property after prose and other arrays", () => {
  const source = `
    // The bankZones stay separate from the dressing.
    const def = {
      dressingExclusions: [
        { s0: 0, s1: 1 },
      ],
      /*
      bankZones: [
        { frac: .1 }, // T1 in the example
      ],
      */
      bankZones: [
        // Older station was { frac: .2 } at T2.
        { frac: .3, angleDeg: 3, widthM: 120 }, // T3
        { turn: 4, angleDeg: 3, widthM: 120 },
      ],
      anotherArray: [
        { frac: .5 }, // T5 belongs to another array
      ],
    };`;
  assert.deepEqual(CF.bankZoneComments(source), ["T3", ""]);

  const tracks = CF.context();
  const comments = (id) => CF.bankZoneComments(readFileSync(new URL(`../../js/circuits/${id}.js`, import.meta.url), "utf8"));
  const bahrain = tracks.LIST.find((def) => def.id === "bahrain");
  assert.equal(comments(bahrain.id).length, bahrain.bankZones.length);
  assert.equal(comments("silverstone")[0], "Loop");
  assert.equal(comments("monza")[1], "T6 Lesmo 1, between both curvature peaks");
});

// Sub-PEAK_K kinks (#5287): a numbered corner gentler than PEAK_K passes only on
// its OWN local curvature extremum within TURN_M — never by being near nothing.
test("corner-frames: the four real sub-threshold kinks count as on their corner", () => {
  const want = ["baku|T9", "redbull|T2", "mosport|T6", "mosport|T7"];
  const got = want.map((k) => rows.find((r) => r.stable === k)).map((r) => r && r.bad);
  assert.deepEqual(got, [false, false, false, false]);
});

function fakeTrack(n, total, kAt) {
  const curv = new Float64Array(n);
  for (let i = 0; i < n; i++) curv[i] = kAt(i);
  return { n, total, curv };
}
// 4 m nodes; a gentle 5e-4 rad/m bump (≈ Mosport's T6) centred on node 500.
const N = 1000, LAP = 4000, BUMP = (i) => 5e-4 * Math.exp(-((((i - 500) * 4) / 30) ** 2));

test("corner-frames kinkAt: a turn on a gentle kink is on it", () => {
  const tr = fakeTrack(N, LAP, BUMP);
  const k = CF.kinkAt(tr, 500 / N, tr.curv);
  assert.equal(k && k.m, 0);
});

test("corner-frames kinkAt: a turn 30 m off its kink still fails", () => {
  const tr = fakeTrack(N, LAP, BUMP);
  assert.equal(CF.kinkAt(tr, (500 + 30 / 4) / N, tr.curv), null);
});

test("corner-frames kinkAt: a turn on a featureless straight still fails", () => {
  // deterministic ±1e-5 rad/m ripple: OSM-spline noise, no corner
  const tr = fakeTrack(N, LAP, (i) => 1e-5 * Math.sin(i * 1.7) + 5e-6 * Math.sin(i * 0.37));
  assert.equal(CF.kinkAt(tr, 300 / N, tr.curv), null);
});

// The loophole the "gentle or flick" clause shuts (fleet run 1 flipped buddh,
// imola T7 and mugello T9 this way): a FULL-strength corner whose turn misses
// its |k| peak by 15 m but sits on the signed-curvature extremum must still fail.
test("corner-frames: a strong corner 15 m off its |k| peak still fails on the signed extremum", () => {
  // signed curvature: a 2e-2 rad/m corner at node 500; |k| carries a sharper
  // spike 15 m (≈4 nodes) later, so the |k| peak and the signed extremum differ
  const strong = (i) => 2e-2 * Math.exp(-((((i - 500) * 4) / 30) ** 2));
  const tr = fakeTrack(N, LAP, strong);
  assert.equal(CF.kinkAt(tr, 500 / N, tr.curv), null, "|k| ≥ PEAK_K and no sign flick: kinkAt never vouches for it");
  // and a true flick of the same strength (opposite sign to both sides) still counts
  const flick = fakeTrack(N, LAP, (i) => 9e-3 - 1.8e-2 * Math.exp(-((((i - 500) * 4) / 12) ** 2)));
  const f = CF.kinkAt(flick, 500 / N, flick.curv);
  assert.equal(f && f.m, 0);
});

test("broad turn-anchored banks measure their own peak beside taller neighbours", () => {
  // The combined Spa profile also contains the Les Combes and Fagnes banks.
  // Searching it for the greatest lift attributed those peaks to T8/T10/T11.
  for (const turn of [8, 10, 11]) {
    const row = rows.find(r => r.stable === `spa|bank:turn${turn}`);
    assert.ok(row && row.offsetM <= 2, `T${turn}: ${row?.detail}`);
  }
});

test("a named fraction bank measures its own peak beside a taller neighbour", () => {
  const banks = CF.audit(["cota", "sepang", "mexico"]).filter(row => row.kind === "bank");
  for (const [key, turn, maxOffset] of [
    ["cota|bank:frac0.23206", 6, 5],
    ["cota|bank:frac0.25896", 7, 2],
    ["sepang|bank:frac0.66", 12, CF.BANK_M],
  ]) {
    const row = banks.find(bank => bank.stable === key);
    assert.ok(row && !row.bad && row.offsetM <= maxOffset, `${key}: ${row?.detail}`);
    assert.match(row.detail, new RegExp(`claims T${turn} builds`));
  }
  const link = banks.find(bank => bank.stable === "mexico|bank:frac0.7311");
  assert.ok(link && !link.bad && link.offsetM === 0, link?.detail);
  assert.match(link.detail, /claims T11-T12 link, builds at 0\.7313/);
});

test("an explicitly named adjacent-turn link measures the forward interval including wrap", () => {
  const turns = [.04, .20, .60, .95];
  assert.equal(CF.bankLinkGap("T2-T3 link", turns, .35), 0);
  assert.ok(Math.abs(CF.bankLinkGap("T2-T3 link", turns, .65) - .05) < 1e-9);
  assert.equal(CF.bankLinkGap("T4-T1 link", turns, .99), 0);
  assert.equal(CF.bankLinkGap("T4-T1 link", turns, .01), 0);
  assert.ok(Math.abs(CF.bankLinkGap("T4-T1 link", turns, .94) - .01) < 1e-9);
  assert.ok(Math.abs(CF.bankLinkGap("T4-T1 link", turns, .05) - .01) < 1e-9);
  assert.equal(CF.bankLinkGap("T2-T3 sweep", turns, .35), null);
  assert.equal(CF.bankLinkGap("T1-T3 link", turns, .35), null);
});

// #5652 close-out (Bryce: "Allow-list all 3"): every baselined offender carries a reason, and the
// allow map names exactly the baseline rows. With corner-frames-roster.test.mjs (offenders ⊆ rows)
// that means zero non-allow-listed offenders on the roster.
test("corner-frames: every baselined offender is allow-listed with a reason", async () => {
  const { readFileSync } = await import("node:fs");
  const BASE = JSON.parse(readFileSync(new URL("../data/corner-frames-baseline.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(BASE.allow || {}).sort(), Object.keys(BASE.rows).sort());
  for (const [k, why] of Object.entries(BASE.allow)) assert.ok(typeof why === "string" && why.length > 20, `${k} needs a reason`);
  const off = CF.audit(["bahrain", "imola"]).filter((r) => r.bad && !(r.stable in BASE.allow));
  assert.deepEqual(off.map((r) => r.stable), []);
});
