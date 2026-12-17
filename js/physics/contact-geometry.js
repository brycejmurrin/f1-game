/* Physical road boundaries and oriented boxes in the local road plane. No car mutation. */
"use strict";
const ContactGeometry = (function () {
  const HALF_LONG = 2.4, HALF_WIDE = 1;
  const INERTIA = (4.8 * 4.8 + 2 * 2) / 12;
  function radius(c, s, nx, ny) {
    return HALF_LONG * Math.abs(nx * c + ny * s) + HALF_WIDE * Math.abs(-nx * s + ny * c);
  }
  // Normal points from B to A. Four SAT axes give the exact rectangle test.
  function overlap(dx, dy, angleA, angleB, out = {}) {
    const ca = Math.cos(angleA), sa = Math.sin(angleA), cb = Math.cos(angleB), sb = Math.sin(angleB);
    let depth = Infinity, nx = 0, ny = 0;
    for (let i = 0; i < 4; i++) {
      const a = (i < 2 ? angleA : angleB) + (i % 2) * Math.PI / 2;
      const x = Math.cos(a), y = Math.sin(a), d = dx * x + dy * y;
      const p = radius(ca, sa, x, y) + radius(cb, sb, x, y) - Math.abs(d);
      if (!(p > 1e-9)) return null;
      if (p < depth) { depth = p; const sign = d < 0 ? -1 : 1; nx = x * sign; ny = y * sign; }
    }
    out.depth = depth; out.nx = nx; out.ny = ny;
    return out;
  }
  // Linear time-of-impact for fixed orientations. Angular sweeps need a
  // separate solver; callers reject a rapidly changing heading.
  function sweep(x0, y0, x1, y1, angleA, angleB, out = {}) {
    const ca = Math.cos(angleA), sa = Math.sin(angleA), cb = Math.cos(angleB), sb = Math.sin(angleB);
    let enter = 0, leave = 1, nx = 0, ny = 0;
    for (let i = 0; i < 4; i++) {
      const a = (i < 2 ? angleA : angleB) + (i % 2) * Math.PI / 2;
      const x = Math.cos(a), y = Math.sin(a);
      const r = radius(ca, sa, x, y) + radius(cb, sb, x, y);
      const start = x0 * x + y0 * y, delta = (x1 - x0) * x + (y1 - y0) * y;
      if (Math.abs(delta) < 1e-9) { if (Math.abs(start) >= r) return null; continue; }
      let lo = (-r - start) / delta, hi = (r - start) / delta;
      if (lo > hi) { const t = lo; lo = hi; hi = t; }   // no array-literal swap on a per-axis path (#7399 row 17)
      if (lo > enter) { enter = lo; const sign = delta > 0 ? -1 : 1; nx = x * sign; ny = y * sign; }
      leave = Math.min(leave, hi);
      if (enter > leave) return null;
    }
    if (!(enter > 0 && enter <= 1) || leave < 0) return null;
    out.time = enter; out.nx = nx; out.ny = ny; out.depth = 0;
    return out;
  }
  function support(angle, nx, ny, out) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const l = nx * c + ny * s, w = -nx * s + ny * c;
    // Face midpoint when parallel, rather than an arbitrary corner torque.
    const a = Math.abs(l) < 1e-8 ? 0 : Math.sign(l) * HALF_LONG;
    const b = Math.abs(w) < 1e-8 ? 0 : Math.sign(w) * HALF_WIDE;
    out.x = a * c - b * s; out.y = a * s + b * c;
  }
  // Side-rub deceleration, m/s^2 — a FORCE, absolute like BRAKE (ai-drive.js's
  // offroad block says why a scrub rate does not ride the pace scale). Bodywork
  // on bodywork costs little speed; wheels interlocking is the incident sim's job.
  // It replaced a proportional 0.5 %/frame (12 m/s^2 at 40 m/s, and applied per
  // relaxation pass, 48): the racecraft bench's alongside standoffs were pairs
  // sitting at the throttle-vs-scrub balance that rate produced.
  function rubDecel(street) {
    return street ? 3.5 : 3;
  }

  // Rear-end restitution by closing speed: 0 below 1 m/s (a resting contact —
  // Box2D's velocity threshold, so a car sitting on a bumper does not jitter
  // off it), 0.1 from 3 m/s up (crash reconstruction's floor for real cars at
  // speed), a ramp between. Zero to a tenth: bumps are near-inelastic.
  // DELIBERATELY GROUND SPEED, not PACE-scaled (#11365 R2): bounce is a material
  // property of the impact as the world simulates it (real m/s per step), like
  // Box2D's threshold. It is flat 0.1 above 3 m/s, so PACE could only move the
  // 1-3 m/s ramp edge. humanPuntCap below is a gameplay budget, so it is the one
  // that scales; collide.js multiplies the two on purpose (capOrientedPunt).
  function bumpRestitution(relV) {
    const v = relV || 0;
    if (v <= 1) return 0;
    if (v >= 3) return 0.1;
    return 0.1 * (v - 1) / 2;
  }
  // Closing speed (m/s at PACE 1) above which the player's forward punt from a
  // rear-end stops growing. The AI behind pays its full share regardless.
  function humanPuntCap() { return 8; }
  // CONTACT MATERIAL — restitution and Coulomb friction, ORIENTED PAIRS ONLY.
  //
  // Why the gate. Two call sites reach impulse(), and one of them (collide.js
  // sweepContacts) reaches it for an UNYAWED pair too: a linear time-of-impact
  // catch does not care how the cars are pointing. The unyawed field's contact
  // behaviour is what the AI instruments, the pace ladder and
  // physics-characterization are all baselined against, and giving it bounce
  // and side grip is the re-baseline the collision plan defers
  // (docs/notes/COLLISION-CULLING-PLAN-2026-09-16.md §3). `angle` is
  // `psi * yawMix(psi)` in collide.js — exactly zero for every AI car and for a
  // player under 20 degrees of yaw — so `oriented` is false for precisely the
  // pairs that must not move, and those come out bit-identical: `-(1 + 0) * r`
  // is `-r` in IEEE754, and the friction block does not run.
  //
  // RESTITUTION is `bumpRestitution` above, the SAME ramp the heuristic
  // rear-end path in collide.js has used since the bump was measured: zero
  // under 1 m/s of closing so a car resting on a bumper cannot jitter off it,
  // reaching 0.1 by 3 m/s (docs/PHYSICS.md, "Car-to-car contact"). One curve,
  // two paths — a second restitution constant here would be a second answer to
  // the same question, and the first one has measurements behind it.
  //
  // FRICTION is what lets leaning on a rival transfer lateral momentum and yaw
  // at all; without it the resolver can only ever push along the normal. 0.5
  // is a first value with no measurement behind it yet, chosen as a plausible
  // carbon-on-carbon coefficient — the clamp shape is the part that matters.
  // Exported as a test seam (only tests/unit/contact-geometry.test.mjs reads it).
  //
  // THE TANGENTIAL IMPULSE IS SOLVED FROM THE POST-NORMAL VELOCITIES, and that
  // ordering is what keeps the pair's kinetic energy monotonically falling
  // (the assertion in tests/unit/contact-geometry.test.mjs, unchanged). Each
  // impulse then lies along a single direction d, so its energy change is
  // exactly `jd*vd + jd*jd*(d.K.d)/2` — a parabola through the origin whose
  // minimum is the unclamped solution, so clamping toward zero stays inside
  // it, and the normal step's own value is -(1-e*e)*vn*vn/(2*denom) <= 0.
  // Solving both at once from the same pre-velocities does NOT: the cross term
  // `j*jt*(n.K.t)` is then unaccounted for and can be positive.
  const FRICTION = 0.5;               // Coulomb clamp: |jt| <= FRICTION * j
  const pa = {}, pb = {};
  function impulse(a, b, dx, dy, contact, out = {}) {
    const { nx, ny } = contact;
    support(a.angle, -nx, -ny, pa); support(b.angle, nx, ny, pb);
    const px = (dx + pa.x + pb.x) / 2, py = (dy + pa.y + pb.y) / 2;
    const ax = px - dx, ay = py - dy, bx = px, by = py;
    const ca = ax * ny - ay * nx, cb = bx * ny - by * nx;
    const relative = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny + a.omega * ca - b.omega * cb;
    const denom = a.invMass + b.invMass + ca * ca * a.invInertia + cb * cb * b.invInertia;
    const oriented = a.angle !== 0 || b.angle !== 0;
    const closing = relative < 0 ? -relative : 0;
    const e = oriented ? bumpRestitution(closing) : 0;
    const j = relative < 0 && denom > 0 ? -(1 + e) * relative / denom : 0;
    let jax = j * a.invMass * nx, jay = j * a.invMass * ny, jaw = j * ca * a.invInertia;
    let jbx = -j * b.invMass * nx, jby = -j * b.invMass * ny, jbw = -j * cb * b.invInertia;
    if (oriented && j > 0) {
      const tx = -ny, ty = nx;
      const ta = ax * ty - ay * tx, tb = bx * ty - by * tx;
      const denomT = a.invMass + b.invMass + ta * ta * a.invInertia + tb * tb * b.invInertia;
      if (denomT > 0) {
        const slide = (a.vx + jax - b.vx - jbx) * tx + (a.vy + jay - b.vy - jby) * ty
          + (a.omega + jaw) * ta - (b.omega + jbw) * tb;
        const lim = FRICTION * j, want = -slide / denomT;
        const jt = want > lim ? lim : want < -lim ? -lim : want;
        jax += jt * a.invMass * tx; jay += jt * a.invMass * ty; jaw += jt * ta * a.invInertia;
        jbx -= jt * b.invMass * tx; jby -= jt * b.invMass * ty; jbw -= jt * tb * b.invInertia;
        out.slide = jt;
      } else out.slide = 0;
    } else out.slide = 0;
    out.ax = jax; out.ay = jay; out.aw = jaw;
    out.bx = jbx; out.by = jby; out.bw = jbw;
    out.closing = closing; out.magnitude = j;
    return out;
  }
  // Pit face (v >= 0.98, inset 1.1) or exit wall (wide band inside exitRoadM,
  // inset 1.15), plus the wrapped station index. One scratch: copy `lat` out
  // before the next call. wallLimits reads it twice (previous, then s); pitWallX once.
  const _face = { k: 0, lat: 0, inset: 0, pit: 0 };
  function pitFaceAt(track, s) {
    const p = track.pit;
    if (!p || p.painted) return null;
    const n = track.n;
    const k = ((Math.round(s / track.total * n) % n) + n) % n;
    const along = ((s - p.sOut) % track.total + track.total) % track.total;
    if (p.v[k] >= 0.98) {
      _face.k = k; _face.lat = track.hw[k] + p.bands.verge; _face.inset = 1.1; _face.pit = 1;
      return _face;
    }
    if (p.w[k] >= TrackPit.EXIT_WALL_W && along < p.exitRoadM) {
      _face.k = k; _face.lat = track.hw[k] + p.bands.verge * p.v[k]; _face.inset = 1.15; _face.pit = 0;
      return _face;
    }
    return null;
  }
  // Shared driving/contact/takeover boundary. Caller-owned output and post scratch;
  // preserve side classification from the candidate x before any clamping.
  function wallLimits(track, s, x, out, postLim, previous) {
    let wallR = Tracks.wallAt(track, s, 1), wallL = Tracks.wallAt(track, s, -1);
    let laneMin = 0, pitSd = 0;
    const p = track.pit;
    // Takeover raw bodies have no scenery colliders. Preserve the validated
    // side across a solid feature, including a changing wall face along s.
    let pitX = previous ? previous.x : x, previousFace = null;
    if (previous) {
      const prev = pitFaceAt(track, previous.s);
      if (prev) previousFace = prev.lat;
    }
    const hit = pitFaceAt(track, s);
    if (hit) {
      pitSd = p.side;
      const face = hit.lat;
      const inside = previousFace === null ? pitX * pitSd < face + 0.125 : pitX * pitSd < previousFace + 0.125;
      if (inside) {
        const lim = face - hit.inset;
        if (pitSd > 0) wallR = Math.min(wallR, lim); else wallL = Math.min(wallL, lim);
      } else if (hit.pit) laneMin = track.hw[hit.k] + p.off.fastIn + 1.0;
      else laneMin = face + 0.30 + 1.0;
    }
    if (track.posts && track.posts.length) {
      Tracks.postLimits(track, s, previous ? previous.x : x, postLim);
      if (postLim.r < wallR) wallR = postLim.r;
      if (postLim.l < wallL) wallL = postLim.l;
      if (postLim.minOut > laneMin) { laneMin = postLim.minOut; pitSd = postLim.side; }
    }
    out.r = wallR; out.l = wallL; out.laneMin = laneMin; out.side = pitSd;
    return out;
  }

  // AI aim only (#5997): the road-side car-centre line wallLimits holds beside the pit / exit wall
  // (signed, 0 = none); pitWallAim keeps an aim 0.35 m inside it, here and `ahead`.
  function pitWallX(t, s) {
    const hit = pitFaceAt(t, s);
    return hit ? t.pit.side * (hit.lat - hit.inset) : 0;
  }
  function pitWallAim(t, s, ahead, x) {
    const a = pitWallX(t, s), b = pitWallX(t, ahead), w = a && (!b || Math.abs(a) < Math.abs(b)) ? a : b;
    return !w ? x : w > 0 ? Math.min(x, w - 0.35) : Math.max(x, w + 0.35);
  }

  // `radius` is internal to overlap()/sweep(); nothing outside ever read it.
  return Object.freeze({ overlap, sweep, impulse, wallLimits, pitWallX, pitWallAim, rubDecel, bumpRestitution, humanPuntCap, INERTIA, HALF_LONG, HALF_WIDE, FRICTION });
})();
Object.freeze(ContactGeometry);
