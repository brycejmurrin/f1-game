/* Apex 26 — the paced-build lifecycle: run Tracks.buildSteps straight through (build) or a few ms per frame
   (buildPaced), the generation counter by which a newer build abandons an older paced one, the in-flight flag
   (building), and the free of a partial track a throw or an abandon leaves. An async driver with no track maths,
   moved verbatim from tracks.js (#7927 m1). Tracks keeps build/buildPaced/building as its public entries and
   hands buildSteps and free in through create() (no cycle). LAZY_TRACK_BUILD + TRACK_VM: nothing reads it at
   eval, and every build path awaits ensureScenery, which loads this bundle, before its first Tracks.build. */
const TrackBuildRun = (function () {
  "use strict";
  // performance.now where it exists and Date.now otherwise, as tracks.js has it (the Node-VM build guard).
  const _now = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());

  function create(deps) {
    const { buildSteps, free } = deps;
    let _buildGen = 0, _pacing = 0;   // bumped by every build (a newer one abandons a paced one); paced in flight
    // A throw mid-build (an OOM RangeError, a scenery closure fault) frees what the
    // steps had already uploaded: the caller has no handle to the partial track, so
    // every retry of a failed preparation would otherwise stack another orphaned world.
    function build(def, opts) {
      _buildGen++;
      const it = buildSteps(def, opts);
      let partial = null;
      try {
        for (;;) { const r = it.next(); if (r.done) return r.value; if (r.value) partial = r.value; }
      } catch (e) { freePartial(partial, opts); throw e; }
    }
    function freePartial(partial, opts) {
      const G = partial && partial._gfx || (opts && opts.gfx);
      if (!partial || !G) return;
      try { free(partial, G); if (typeof PitSigns !== "undefined") PitSigns.free(G, partial); } catch (_) { /* best effort: the build's own error is the one to surface */ }
    }
    // ~budgetMs per frame, a paint between slices. Resolves the track, or null once alive() is
    // false or a newer build started — after handing onAbandon the partial track to free.
    // pace.rafEvery (default 1): UNDER THE RACE COVER the paint between slices is the cost — 8 ms of steps, then a
    // whole frame: 1.5 s of CPU took 3.9–4.4 s on SwiftShader and a 60 Hz phone pays ~190 frames (~3 s) of idle
    // (race-entry CPU profile, B·H14 2026-10-21). With rafEvery N the build keeps a frame every Nth slice, so the
    // cover still animates, and yields to a task (scheduler.yield, else a 0 ms timer) in between. The menu's
    // picker build keeps every frame (rafEvery 1): a tap there is answered mid-build.
    // `pace` is an object or a FUNCTION read before every slice: a menu build that RACE! joins mid-flight
    // (game.js introBuild) moves to the cover's pace at its next slice instead of keeping the picker's.
    async function buildPaced(def, opts, alive, onAbandon, budgetMs, pace) {
      const gen = ++_buildGen, it = buildSteps(def, opts);
      const paceNow = () => (typeof pace === "function" ? pace() : pace) || null;
      const nextFrame = () => new Promise((res) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(res) : setTimeout(res, 16)));
      const nextTask = () => (typeof scheduler !== "undefined" && scheduler && typeof scheduler.yield === "function") ? scheduler.yield() : new Promise((res) => setTimeout(res, 0));
      let partial = null, r, slices = 0;
      _pacing++;
      try {
        for (;;) {
          const p = paceNow(), budget = p && p.budgetMs > 0 ? p.budgetMs : budgetMs > 0 ? budgetMs : 8, rafEvery = p && p.rafEvery > 0 ? p.rafEvery | 0 : 1;
          const t0 = _now();
          do { r = it.next(); if (r.value) partial = r.value; } while (!r.done && _now() - t0 < budget);
          if (r.done) return r.value;
          await (++slices % rafEvery === 0 ? nextFrame() : nextTask());
          if (gen !== _buildGen || !alive()) { it.return(); if (onAbandon) onAbandon(partial); return null; }
        }
      } catch (e) { if (onAbandon) onAbandon(partial); throw e; }
      finally { _pacing--; }
    }
    const building = () => _pacing > 0;   // a paced build is in flight (its caller's world is null till it lands)
    return Object.freeze({ build, buildPaced, building });
  }

  return Object.freeze({ create });
})();
