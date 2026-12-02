/* Apex 26 — SkidMarks: the tyre-mark ring buffer and its batched draw. */
const SkidMarks = (function () {
  "use strict";

  const MAX_SKID = 120;
  const _SKID_W = 0.6, _SKID_L = 2.2;
  // 6 verts (two tris) — matches the shadowVAO quad winding [0,1,2, 0,2,3].
  const _SKID_CORNERS = [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, -0.5];
  const SKID_CULL = 170 * 170;
  // Seconds between stamps. This was 5 FRAMES: at the same speed a 144 Hz
  // display packed marks 2.4x denser than 60 fps and a 30 fps device left
  // dashes, while the particle emitters beside it in render() were already
  // rate·dt gated. The physics step is the natural unit — 5 steps at 60 Hz.
  const STAMP_EVERY_S = 5 / 60;
  // Other cars' marks (stampFor: an AI lock-up, js/fx/car-fx.js) may hold at
  // most this many slots of the shared ring at once — a third — so a field of
  // locking rivals never flushes the player's own trail.
  const AI_CAP = 40;

  function create() {
    Log.info("game", "SkidMarks.create");
    const marks = Array.from({ length: MAX_SKID }, () => new Float32Array(16));
    let active = 0;               // how many marks are live (grows to MAX_SKID then stays)
    let idx = 0;
    const own = { t: 0 };         // the player's cadence: seconds until the next stamp may be laid
    const other = new Uint8Array(MAX_SKID);   // 1 = the slot holds another car's mark
    let otherLive = 0, age = 0;
    const ages = new Float64Array(MAX_SKID);

    const verts = new Float32Array(MAX_SKID * 6 * 5);
    let vertCount = 0;
    let dirty = false;

    // Batched trail is culled here, around the camera at rebuild time; draw() re-runs it once the eye
    // has moved REBUILD_MOVE, so every mark inside SKID_CULL stays in the batch.
    // A laid mark never changes, so its 6 world-space verts are packed once into `quads[slot]` and
    // reused until the slot is overwritten or reset (#7943 m3): a rebuild after an eye move copies
    // 30 floats per kept mark instead of re-deriving them. The cache travels with its mark when
    // stampFor() shifts the ring; packing through the Float32 cache rounds exactly as the direct
    // write did, so the batch bytes are identical. Cost: MAX_SKID x 30 floats (14.4 KB).
    const REBUILD_MOVE = 16, BATCH_CULL = (170 + REBUILD_MOVE) * (170 + REBUILD_MOVE);
    const QUAD = 6 * 5;
    const quads = Array.from({ length: MAX_SKID }, () => new Float32Array(QUAD));
    const packed = new Uint8Array(MAX_SKID);   // 1 = quads[slot] holds marks[slot]'s verts
    let rbX = 0, rbZ = 0;
    function pack(M, q) {
      const m0 = M[0], m1 = M[1], m2 = M[2], m4 = M[4], m5 = M[5], m6 = M[6],
            m8 = M[8], m9 = M[9], m10 = M[10], m12 = M[12], m13 = M[13], m14 = M[14];
      let o = 0;
      for (let v = 0; v < 6; v++) {
        const ax = _SKID_CORNERS[v * 2], ay = _SKID_CORNERS[v * 2 + 1];
        const lx = ax * _SKID_W, lz = ay * _SKID_L;
        q[o++] = m0 * lx + m4 * 0.02 + m8 * lz + m12;
        q[o++] = m1 * lx + m5 * 0.02 + m9 * lz + m13;
        q[o++] = m2 * lx + m6 * 0.02 + m10 * lz + m14;
        q[o++] = ax * 2;
        q[o++] = ay * 2;
      }
    }
    function rebuild(ex, ez) {
      rbX = ex; rbZ = ez;
      const full = active >= MAX_SKID, cnt = full ? MAX_SKID : active;
      let o = 0;
      for (let i = 0; i < cnt; i++) {
        const s = full ? (idx + i) % MAX_SKID : i, M = marks[s];
        { const dx = M[12] - ex, dz = M[14] - ez; if (dx * dx + dz * dz > BATCH_CULL) continue; }
        if (!packed[s]) { pack(M, quads[s]); packed[s] = 1; }
        verts.set(quads[s], o);
        o += QUAD;
      }
      vertCount = o / 5;
      dirty = false;
    }

    // Clear the trail. Called from startRace() — marks are per-session, and a
    // second race on the same circuit must not inherit the first one's rubber.
    function reset() {
      active = 0; idx = 0; own.t = 0; other.fill(0); otherLive = 0; age = 0; ages.fill(0); packed.fill(0); dirty = true;
    }

    // One car's cadence: true when a stamp is due. `timer.t` is its countdown.
    function due(timer, laying, dt) {
      if (!laying) { timer.t = 0; return false; }
      timer.t -= dt === undefined ? 1 / 60 : Math.max(0, +dt || 0);   // no dt (an old caller) charges one nominal frame; a paused dt of 0 charges nothing
      if (timer.t > 0) return false;
      // Carry the remainder, so a 30 Hz frame (33 ms) does not round the 83 ms
      // period up to 100 ms — but never more than one period of debt, so a
      // long frame after a stall does not lay a burst of catch-up marks.
      timer.t = Math.max(-STAMP_EVERY_S, timer.t) + STAMP_EVERY_S;
      return true;
    }
    function lay(mat, isOther) {
      if (active >= MAX_SKID && other[idx]) otherLive--;   // overwriting the oldest
      other[idx] = isOther ? 1 : 0;
      if (isOther) otherLive++;
      marks[idx].set(mat);
      packed[idx] = 0;
      ages[idx] = ++age;
      idx = (idx + 1) % MAX_SKID;
      if (active < MAX_SKID) active++;
      dirty = true;               // rebuild the batched trail next render
    }

    // The player's marks.
    function stamp(mat, laying, dt) {
      if (due(own, laying, dt)) lay(mat, false);
    }
    // Another car's marks, on its OWN cadence (`timer` = { t: 0 }, one per car,
    // owned by the caller) and inside the AI_CAP share. True when one was laid.
    function stampFor(timer, mat, laying, dt) {
      if (!timer || !due(timer, laying, dt)) return false;
      if (otherLive >= AI_CAP) {
        // Drop the oldest rival (first in ring order); the new mark goes to the head (#7348).
        const full = active >= MAX_SKID, cnt = full ? MAX_SKID : active;
        const at = (k) => full ? (idx + k) % MAX_SKID : k;
        let j = 0;
        while (j < cnt && !other[at(j)]) j++;
        // A full player trail has priority over a new rival mark.
        if (j >= cnt) return false;
        const slot = marks[at(j)], q = quads[at(j)];
        for (; j < cnt - 1; j++) {
          const a = at(j), b = at(j + 1);
          marks[a] = marks[b]; other[a] = other[b]; ages[a] = ages[b];
          quads[a] = quads[b]; packed[a] = packed[b];
        }
        const h = at(cnt - 1);
        marks[h] = slot; slot.set(mat); other[h] = 1; ages[h] = ++age; dirty = true;
        quads[h] = q; packed[h] = 0;
        return true;
      }
      lay(mat, true);
      return true;
    }

    function draw(gfx, camEye) {
      let rebuilt = false;
      const ex = (camEye && camEye[0]) || 0, ez = (camEye && camEye[2]) || 0;
      if (dirty || Math.abs(ex - rbX) + Math.abs(ez - rbZ) > REBUILD_MOVE) { rebuild(ex, ez); rebuilt = true; }
      if (gfx.drawSkidBatch(verts, vertCount, rebuilt)) return;
      const full = active >= MAX_SKID, cnt = full ? MAX_SKID : active;
      for (let i = 0; i < cnt; i++) {
        const m = full ? marks[(idx + i) % MAX_SKID] : marks[i];
        const dx = m[12] - ex, dz = m[14] - ez;
        if (dx * dx + dz * dz > SKID_CULL) continue;
        gfx.drawMark(m, _SKID_W, _SKID_L);
      }
    }

    return { reset, stamp, stampFor, draw, get count() { return active; }, get otherCount() { return otherLive; } };
  }

  return { create, MAX_SKID, AI_CAP };
})();
Object.freeze(SkidMarks);
