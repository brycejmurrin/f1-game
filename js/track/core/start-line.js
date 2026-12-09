/* Apex 26 — the start gantry (gate) and the start-line decal: the chequered line, then the pit lane, the pit boxes
   and the grid boxes painted onto the same buffer (the grid stays the tail). buildGate also sets track.startGate,
   the beam the start lamps hang from when no gantry is at the line (js/race/start-lights.js). Moved verbatim from
   tracks.js (#7927 m1d); Tracks.buildSteps calls both. LAZY_TRACK_BUILD + TRACK_VM: nothing reads it at eval, and
   every build path awaits ensureScenery, which loads this bundle, before its first Tracks.build. */
const TrackStartLine = (function () {
  "use strict";

  function buildGate(track) {
    const { cross, norm, addBox } = TrackGeom;
    const out = { pos: [], nrm: [], col: [], idx: [] };
    // Match the scenery-gantry eligibility in StartLights.anchorFor. Track
    // geometry is also built before the race-session bundle has loaded.
    const authored = track.props?.list?.some((prop) => prop.kind === "gantry" && prop.side === 0 &&
      prop.k >= 0 && Math.min(prop.k, track.n - prop.k) <= track.n * 0.03);
    // Leave the separate decorative gate alone when scenery has the lamps.
    // The fallback needs enough forward distance from pole to frame the beam in the cockpit.
    const station = authored ? track.total - 15 : 12;
    const tmp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    TrackSpline.sample(track, station, tmp);
    const r = norm(tmp.r), t = norm(tmp.t), u = norm(cross(r, t));
    const w = tmp.hw;
    const gateX = tmp.p[0], gateY = tmp.p[1], gateZ = tmp.p[2];
    const basis = [r, u, t];
    for (const side of [-1, 1]) {
      const o = side * (w + 1.5);
      // Legs sit on the road plane (u-up from the sampled centreline).
      addBox(out,
        [gateX + r[0] * o + u[0] * 3, gateY + r[1] * o + u[1] * 3, gateZ + r[2] * o + u[2] * 3],
        [1, 6, 1], [0.85, 0.1, 0.1], basis);
    }
    const beam = [gateX + u[0] * 6.2, gateY + u[1] * 6.2, gateZ + u[2] * 6.2];
    track.startGate = { c: beam, t, face: 0.65 };   // start lamps on the beam's grid face when no gantry is at the line (js/race/start-lights.js)
    addBox(out, beam, [w * 2 + 4, 0.8, 1.2], [0.1, 0.1, 0.12], basis);
    addBox(out,
      [gateX + u[0] * 6.8, gateY + u[1] * 6.8, gateZ + u[2] * 6.8],
      [w * 1.4, 0.6, 0.6], [0.95, 0.95, 0.97], basis);
    return out;
  }

  function buildStartLine(track) {
    const out = { pos: [], nrm: [], col: [], idx: [] };
    const r = [track.rx[0], track.ry[0], track.rz[0]];
    const t = [track.tx[0], track.ty[0], track.tz[0]];
    const u = TrackMesh.upOf(track, 0);
    const w = track.hw[0];
    const P = [track.px[0], track.py[0], track.pz[0]];
    const white = track.def.palette.line || [0.95, 0.95, 0.98];
    const dark = [0.05, 0.05, 0.06];
    const SQ = 0.5;                          // square size (m)
    const rows = 2;                          // two squares deep (~1 m line)
    const depth = rows * SQ;
    const cols = Math.max(2, Math.round((2 * w) / SQ));
    const colW = (2 * w) / cols;
    const lift = 0.05;                        // along the road normal, just above the asphalt
    let base = 0;
    for (let ri = 0; ri < rows; ri++) {
      for (let ci = 0; ci < cols; ci++) {
        const c = (((ri + ci) & 1) === 0) ? white : dark;
        const o0 = -w + ci * colW, o1 = o0 + colW;
        const d0 = -depth / 2 + ri * SQ, d1 = d0 + SQ;
        const vert = (o, d) => {
          out.pos.push(P[0] + r[0] * o + t[0] * d + u[0] * lift,
                       P[1] + r[1] * o + t[1] * d + u[1] * lift,
                       P[2] + r[2] * o + t[2] * d + u[2] * lift);
          out.nrm.push(u[0], u[1], u[2]);
          out.col.push(c[0], c[1], c[2]);
        };
        // verts: (o0,d0) (o1,d0) (o0,d1) (o1,d1) — same CCW winding as the road
        vert(o0, d0); vert(o1, d0); vert(o0, d1); vert(o1, d1);
        out.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        base += 4;
      }
    }
    // The pit lane's tarmac rides this decal too — but BEFORE the grid, because
    // tests/unit/grid-boxes.test.mjs reads the boxes as the TAIL of this buffer
    // and that is a real invariant, not an accident of order: the grid is the
    // last thing appended so a reader can slice it off without knowing what
    // came before.
    TrackMesh.buildPitLane(track, out);
    TrackMesh.buildPitBoxes(track, out);
    TrackMesh.buildGridBoxes(track, out);   // …and the grid stays the tail
    return out;
  }

  return { buildGate, buildStartLine };
})();
Object.freeze(TrackStartLine);
