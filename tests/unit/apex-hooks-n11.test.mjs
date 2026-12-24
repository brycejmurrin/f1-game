// #7605 (hunt #7490 rows 20, 21, 22): three __apex hook contracts, each failing on the base it fixes.
//   20. stats(): the overlay's ticker read `this`, so a detached call printed "stats error" every
//       250 ms, and only stats(false) cleared the interval (a removed overlay leaked it).
//   21. the def() registry called drillLaunch / drillRetry / drillFinish / drillEnd `readOnly`
//       though they start or quit a race: the flag meant "no lazy track build", now `noTrackBuild`.
//   22. trackGeometry(keep) set a global flag the result never named: `keep` and `kept` now say it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

test("hunt #7490 row 20: a detached stats() ticks without `this`, and a removed overlay stops its interval", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    const S = g.sandbox, A = S.__apex;
    const stats = A.stats;   // detached: `this` is undefined inside a strict IIFE
    const cleared = [];
    const clear = S.clearInterval;
    S.clearInterval = (id) => { cleared.push(id); return clear(id); };
    assert.equal(stats(true), true);
    const el = S.document.body.children.find((c) => c.id === "__apexStats");
    assert.ok(el, "the overlay is on the page");
    g.flushTimers();
    assert.equal(String(el.textContent).split(" ")[0], "fps", "the ticker read the api, not `this`: " + el.textContent);
    assert.equal(stats(true), true, "a second on keeps the one overlay");
    assert.equal(S.document.body.children.filter((c) => c.id === "__apexStats").length, 1);

    el.remove();   // something else took the overlay off the page
    el.parentNode = null;   // as a browser's remove() does (the VM stub's removeChild leaves it set)
    g.flushTimers();
    assert.ok(cleared.includes(el._t), "the orphaned ticker cleared its own interval");
    assert.equal(stats(), true, "a toggle after the removal builds a fresh overlay");
    const fresh = S.document.body.children.find((c) => c.id === "__apexStats" && c !== el);
    fresh.remove(); fresh.parentNode = null;   // removed again, and no tick has run since
    assert.equal(stats(true), true);
    assert.ok(cleared.includes(fresh._t), "stats() itself drops a detached overlay's ticker");
    assert.ok(S.document.body.children.some((c) => c.id === "__apexStats" && c !== fresh && c !== el), "and builds one on the page");
    assert.equal(stats(false), false);
  } finally { g.close(); }
});

test("hunt #7490 row 21: drill hooks that start or end a race are not readOnly, and still skip the track build", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    const S = g.sandbox;
    const rows = Object.fromEntries(S.ApexPlay.rows().map((r) => [r.name, r]));
    for (const n of ["drillLaunch", "drillRetry", "drillFinish", "drillEnd"]) {
      assert.ok(rows[n], n + " is registered");
      assert.equal(rows[n].readOnly, false, n + " changes game state: not readOnly");
      assert.equal(rows[n].noTrackBuild, true, n + " still builds no picked circuit first");
      assert.equal(S.ApexPlay.skipsTrackBuild(n), true);
    }
    for (const n of ["drillList", "drillState"]) {
      assert.equal(rows[n].readOnly, true, n + " only reads");
      assert.equal(rows[n].noTrackBuild, true, "readOnly implies noTrackBuild");
    }
    // the lazy track build exemption follows noTrackBuild, not readOnly
    S.ApexPlay.def("n11NoBuild", { noTrackBuild: true, doc: "fixture", fn: (gg) => ({ track: !!gg.track }) });
    const A = S.ApexApi.create(g.G);
    let builds = 0;
    const build = S.Tracks.build;
    S.Tracks.build = function () { builds++; return build.apply(this, arguments); };
    assert.equal(A.n11NoBuild().track, false);
    assert.equal(builds, 0, "a noTrackBuild def at the title built no track");
  } finally { g.close(); }
});

test("hunt #7490 row 22: trackGeometry names the global keep flag and whether this build kept its geometry", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    const S = g.sandbox, A = S.__apex;
    const prior = S.Tracks.keepGeometry();
    try {
      A.trackGeometry(false);
      A.physState();   // a track-needing hook builds the title track
      const off = A.trackGeometry();
      assert.ok(off, "a built track has geometry");
      assert.equal(off.keep, false, "the flag reads off");
      assert.equal(off.kept, false, "this build did not keep its full geometry");
      const on = A.trackGeometry(true);
      assert.equal(on.keep, true, "trackGeometry(true) sets the global flag and says so");
      assert.equal(on.kept, false, "the flag only affects builds that start afterwards");
      assert.equal(A.trackGeometry(false).keep, false, "trackGeometry(false) restores it");
    } finally { S.Tracks.setKeepGeometry(prior); }
  } finally { g.close(); }
});

test("#14568: trackGeometry reports the pit rooms, and props + bays are the props total of an unsplit build", async () => {
  const g = await createGame({ track: "okayama", carMeshes: false });
  try {
    const S = g.sandbox, T = S.Tracks, def = g.G.track.def;
    const prior = T.keepGeometry();
    const read = () => S.ApexTrack.hooks({ track: T.build(def, {}) }, {}).trackGeometry(true);
    try {
      T.setKeepGeometry(true);
      const { props, bays } = read();
      assert.ok(bays && bays.idx.length > 0, "the rooms are reported");
      T.setCompactProps(false);   // one props buffer, as before the split
      const old = read();
      assert.equal(old.bays, null, "an unsplit build has no rooms buffer");
      assert.equal(props.idx.length + bays.idx.length, old.props.idx.length);
    } finally { T.setCompactProps(true); T.setKeepGeometry(prior); }
  } finally { g.close(); }
});

test("hunt #7490 rows 20-22: DEBUG-HOOKS.md documents what the hooks now do", () => {
  const doc = readFileSync(new URL("../../docs/DEBUG-HOOKS.md", import.meta.url), "utf8");
  // the play-hooks table's noTrackBuild column is pinned by generated-docs + hooks-documented (the generator)
  const geo = doc.slice(doc.indexOf("### `trackGeometry(keep?)")).slice(0, 1200);
  assert.match(geo, /`keep` is that flag now; `kept` says whether/);
  assert.match(doc.slice(doc.indexOf("### `stats(on?)")).slice(0, 900), /Works detached/);
});

// #12598 (hunt #12596 rows 2-4): view eye/target args, drillList read-only, the dead isReadOnly export.
test("#12598 row 1 (cam args): view({eye,target}) and view({eye,yaw}) refuse a non-finite or non-array vector, leaving G.dbgCam", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    const S = g.sandbox, A = S.__apex;
    A.physState();   // a track-needing hook builds the title track; view() needs one
    const ok = A.view({ eye: [0, 20, 0], target: [0, 0, 0] });
    assert.deepEqual(Array.from(ok.eye), [0, 20, 0]);
    const prior = g.G.dbgCam;
    const cases = [
      { eye: [NaN, 1, 1], target: [0, 0, 0] }, { eye: [0, 1, 1], target: [0, Infinity, 0] },
      { eye: "0,1,1", target: [0, 0, 0] }, { eye: [0, 1], target: [0, 0, 0] }, { eye: { x: 1 }, target: [0, 0, 0] },
      { eye: [NaN, 1, 1], yaw: 90 }, { eye: 5, pitch: 10 }, { eye: [0, 1, 1], yaw: NaN }, { eye: [0, 1, 1], pitch: Infinity },
    ];
    for (const c of cases) {
      let r;
      assert.doesNotThrow(() => { r = A.view(c); }, "no TypeError for " + JSON.stringify(c));
      assert.equal(r.ok, false, JSON.stringify(c));
      assert.equal(r.error, "bad_argument", JSON.stringify(c));
      assert.equal(g.G.dbgCam, prior, "G.dbgCam unchanged by " + JSON.stringify(c));
    }
    const look = A.view({ eye: [0, 20, 0], yaw: 90, pitch: -10 });
    assert.deepEqual(Array.from(look.eye), [0, 20, 0]);
    assert.ok(g.G.dbgCam.target.every(Number.isFinite), "a valid free-look still aims");
  } finally { g.close(); }
});

test("#12598 rows 2-3: readOnly drillList registers no drills, and ApexPlay exports no dead isReadOnly", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    const S = g.sandbox;
    assert.equal(S.ApexPlay.isReadOnly, undefined, "hook gating reads skipsTrackBuild; isReadOnly had no caller");
    assert.equal(Object.fromEntries(S.ApexPlay.rows().map((r) => [r.name, r])).drillList.readOnly, true);
    const src = readFileSync(new URL("../../js/agent/apex-drill.js", import.meta.url), "utf8");
    const list = src.slice(src.indexOf('ApexPlay.def("drillList"'), src.indexOf('ApexPlay.def("drillLaunch"'));
    assert.ok(list.length > 0, "drillList def found");
    assert.doesNotMatch(list, /defineDrills|ensureDefined|\.define\(/, "a readOnly hook defines no drills");
  } finally { g.close(); }
});
