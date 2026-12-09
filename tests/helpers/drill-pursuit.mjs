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
