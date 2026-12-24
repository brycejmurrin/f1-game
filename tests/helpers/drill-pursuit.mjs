// Test-side centerline pursuit for the charge and tyre-heat drill VMs.
export function createPursuitInput(G, Tracks) {
  const a = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  const b = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  const wrap = (angle) => {
    while (angle > Math.PI) angle -= 2 * Math.PI;
    while (angle < -Math.PI) angle += 2 * Math.PI;
    return angle;
  };

  function turnAhead(s) {
    const L = G.track.total;
    Tracks.sample(G.track, s % L, a);
    const heading = Math.atan2(a.t[0], a.t[2]);
    let turn = 0;
    for (let d = 20; d <= 160; d += 20) {
      Tracks.sample(G.track, (s + d) % L, b);
      turn = Math.max(turn, Math.abs(wrap(Math.atan2(b.t[0], b.t[2]) - heading)) / (1 + d / 80));
    }
    return turn;
  }

  return function input(pace, weave, t) {
    const p = G.player, look = Math.max(15, p.speed * 0.9);
    Tracks.sample(G.track, (p.s + look) % G.track.total, a);
    const err = wrap(Math.atan2(a.p[0] - p.px, a.p[2] - p.pz) - p.head);
    const vt = G.vTop() * pace / (1 + turnAhead(p.s));
    let steer = -err * 2.5;
    // Thermal supplies a weave (or null); charge keeps its original steering exactly.
    if (weave !== undefined) steer += weave && t < weave.s ? weave.amp * Math.sin(t * 2 * Math.PI * weave.hz) : 0;
    return { steer: Math.max(-1, Math.min(1, steer)), throttle: p.speed < vt, brake: p.speed > vt * 1.05 };
  };
}

/** The reference driver for the slower classes (#14699): it follows the baked racing line at the speed DrivingLine
 *  gives the car's OWN class (grip, wing, brakes), scaled by `push`. The centreline driver above knows only F1's vTop:
 *  a GT car it drives fast enough to heat a tyre runs wide on cold rubber. Test side only: a harness may read the
 *  curvature, game code may not (docs/PHYSICS.md §Curvature channels). */
export function createLineInput(G, { Tracks, TrackLine, DrivingLine, PhysicsConsts }) {
  const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  let built = 0;
  return function input(push) {
    const p = G.player, trk = G.track, L = trk.total, drive = p.tyreBaseMods?.drive;
    const top = G.vTop() * (drive?.speed ?? 1);
    if (built !== push) {
      DrivingLine.reset();
      DrivingLine.prepare({ id: trk.def.id, total: L, track: trk, sample: (s, o) => Tracks.sample(trk, s, o),
        curvature: (s) => Tracks.curvature(trk, s), lineAt: (s) => TrackLine.at(trk, s),
        accel: G.aTop(), vTop: top, grip: push, latMax: PhysicsConsts.LAT_MAX * (drive?.cornering ?? 1),
        downforce: PhysicsConsts.DOWNFORCE * (drive?.aero ?? 1), brake: PhysicsConsts.BRAKE * (drive?.braking ?? 1) });
      built = push;
    }
    const at = (p.s + Math.max(12, p.speed * 0.6)) % L, x = 0.7 * TrackLine.at(trk, at).x;   // inside the line: the car runs wide of its aim at a chicane exit
    Tracks.sample(trk, at, smp);
    const err = Math.atan2(smp.p[0] + smp.r[0] * x - p.px, smp.p[2] + smp.r[2] * x - p.pz) - p.head;
    const steer = -Math.atan2(Math.sin(err), Math.cos(err)) * 2.5;
    const vt = Math.min(DrivingLine.speedAt(p.s), DrivingLine.speedAt((p.s + p.speed * 0.25) % L));
    return { steer: Math.max(-1, Math.min(1, steer)), throttle: p.speed < vt, brake: p.speed > vt * 1.03 };
  };
}
