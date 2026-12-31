/* Apex 26 — marshal light panels. Every marshal post carries an FIA-style
   light panel that shows what race control is showing: a waved (2 Hz) yellow
   at the posts of the sector under a local yellow, a steady yellow at every
   post under VSC or the safety car, a waved red under a red flag, and a green
   at every post for a few seconds when a caution clears. Until 2026-10-01 the
   post flags were coloured at build by a hash and never changed (the second
   graphics-detail survey, item 4) — and until 2026-10-04 that waving hash flag
   still stood on every post beside these panels, yellow on ~72 % of them. The
   post now carries a dark panel board (`panel` on its registry record) and
   the glow lights exactly that board.

   The lamps work like js/race/start-lights.js. In addition the nearest active
   post the camera can see flies a folded flag on its existing mast for local yellows, reds and
   the all-clear. The steady VSC and SC signals remain panel-only. Each lit
   frame issues one additive ONE-FRAME disc per panel (Particles.flare, from
   the flare budget's lamp reserve), capped to the NEAREST_N posts to the eye.
   Until 2026-10-04 each panel was a pooled particle of life 0.05 s re-spawned
   every frame: the brightness scaled with the refresh rate (0.38× at 30 Hz,
   1.14× at 60, 3.5× at 144) and at 120 Hz the panels held 96 slots, the whole
   mobile pool, through every SC/VSC. GAIN keeps the 60 Hz look at every rate.
   Posts come from the scenery registry (track.props.list, kind "marshalPost"); a post's sector
   follows race control's convention (the circuit's authored splits or thirds). Race control is
   read through G.cautionLevel (allocation-free, every frame) and
   G.cautionInfo (the sector; polled at 4 Hz under a local yellow only).
   Read by js/game.js: MarshalPanels.create(G).update(dt) each frame before
   Particles.draw. */
var MarshalPanels = (function () {
  "use strict";
  const GAIN = 1.14;        // the pooled glow's additive sum at 60 Hz (life 0.05 s), now one disc
  const NEAREST_N = 16;     // panels lit per frame — inside Particles' LAMP_RESERVE with the start lights' 5
  const GREEN_S = 4;        // s of green after a caution clears
  const INFO_EVERY = 0.25;  // s between cautionInfo() reads under a local yellow
  const COL = { yellow: [1.0, 0.78, 0.08], red: [1.0, 0.12, 0.06], green: [0.15, 1.0, 0.25] };

  // Four creases with separate front/back normals. One immutable mesh per colour.
  function flagMesh(gfx, col) {
    const data = { pos: [], nrm: [], col: [], mat: [], idx: [] };
    TrackGeom.addCyl(data, [0, -.04, 0], .027, .97, [.35,.35,.38], 5);
    // Match scenery flags. Zero displacement at the pole, full flutter at the fly.
    data._matAt = x => TrackGeom.MAT.FLAG + .4*(x/1.08);
    const edge = (u, y) => [1.08*u, y - .13*u*u, .075*Math.sin(u*8)];
    for (let i = 0; i < 4; i++) {
      const a = i/4, b = (i+1)/4;
      const strip = [edge(a,.24), edge(b,.24), edge(b,.9), edge(a,.9)];
      TrackGeom.emit(data, strip, col);
      TrackGeom.emit(data, strip.reverse(), col);
    }
    delete data._matAt;
    return gfx.createMesh(data);
  }

  function create(G, deps) {
    const P = (deps && deps.Particles) || (typeof Particles !== "undefined" ? Particles : null);
    const _postsBy = new WeakMap();   // per track object, weakly: never pins a dropped world
    const flags = new Map(), model = new Float32Array(16);
    let backend;
    function releaseFlags() {
      if (backend?.freeMesh && !backend.ctxLost?.()) {
        for (const mesh of flags.values()) backend.freeMesh(mesh);
      }
      flags.clear();
      backend = null;
    }
    // Reverse the board offsets from structures.js to seat the pole on the
    // roof mast. Use the actual local up even at a hill crest.
    function wave(post, col) {
      const gfx = G.gfx, track = G.track, k = post.k;
      if (!gfx?.createMesh || !gfx.draw || !track.rx || gfx.ctxLost?.()) return;
      if (gfx !== backend) { releaseFlags(); backend = gfx; }
      const x = track.rx[k], y = track.ry?.[k] ?? 0, z = track.rz?.[k];
      const tx = track.tx?.[k], ty = track.ty?.[k], tz = track.tz?.[k];
      if (!Number.isFinite(x + y + z + tx + ty + tz)) return;
      let mesh = flags.get(col);
      if (!mesh) {
        mesh = flagMesh(gfx, col);
        if (!mesh) return;
        flags.set(col, mesh);
      }
      const ux = y*tz - z*ty, uy = z*tx - x*tz, uz = x*ty - y*tx;
      const a = (.38 + .08*Math.sin(2.1*_t))*Math.sin(_t*5.7 + k), c = -post.side*Math.cos(a), s = Math.sin(a);
      model[0] = x*c + tx*s; model[1] = y*c + ty*s; model[2] = z*c + tz*s;
      model[4] = ux; model[5] = uy; model[6] = uz;
      model[8] = x*s - tx*c; model[9] = y*s - ty*c; model[10] = z*s - tz*c;
      model[12] = post.x - .525*tx + .12*post.side*x + .39*ux;
      model[13] = post.y - .525*ty + .12*post.side*y + .39*uy;
      model[14] = post.z - .525*tz + .12*post.side*z + .39*uz;
      model[15] = 1;
      gfx.draw(mesh, model);
    }
    let _t = 0, _prevLevel = 0, _greenT = 0, _sector = -1, _infoT = -1, _cars;
    // Pooled (perf hunt 2 F7): the answer showing() hands back, and the nearest-N
    // selection's distances and post indices. A caution ran a filter, a copy, a
    // full sort with a closure and a slice over every post, every frame.
    const _show = { col: null, flash: 1, sector: -1 };
    const _selD = new Float64Array(NEAREST_N), _selI = new Int32Array(NEAREST_N);

    // Every marshal post's panel position and sector, or null; memoised per track.
    function postsFor(track) {
      if (!track) return null;
      if (_postsBy.has(track)) return _postsBy.get(track);
      const list = track.props && track.props.list;
      // A miss is remembered only once the props list exists to have been searched:
      // a call before the build populates it (props.list not there yet) is transient,
      // and a memoised null would leave this track's panels dark for the whole session
      // (same class as StartLights.lampsFor).
      if (!list || !(track.n > 2)) return null;
      // Race control's sector convention (js/physics/debris-world.js hazards()):
      // the circuit's authored splits (def.sectors, two lap fractions) or thirds.
      const sec = track.def && track.def.sectors;
      const splits = (sec && sec.length === 2) ? [sec[0], sec[1]] : [1 / 3, 2 / 3];
      const posts = [];
      for (const r of list) {
        if (r.kind !== "marshalPost" || !(r.k >= 0)) continue;
        const frac = r.k / track.n;
        const sector = frac < splits[0] ? 0 : frac < splits[1] ? 1 : 2;
        // The post's own dark panel (`panel`, js/track/scenery/structures.js
        // marshalPost) lights up; a record without one glows above the roof
        // (the registry's y is the hut's centre, h tall).
        const pp = r.panel;
        posts.push(pp ? { x: pp[0], y: pp[1], z: pp[2], sector, k: r.k, side: r.side }
                      : { x: r.x, y: r.y + r.h / 2 + 0.45, z: r.z, sector });
      }
      const out = posts.length ? posts : null;
      _postsBy.set(track, out);
      return out;
    }

    // What the panels show this frame: { col, flash, sector } or null for dark.
    // ONE pooled object, rewritten by the next call: read it before calling again.
    function showing(dt) {
      const { LEVEL } = RaceControl;
      const lvl = G.cautionLevel ? G.cautionLevel() : LEVEL.GREEN;
      if (lvl === LEVEL.GREEN && _prevLevel > LEVEL.GREEN) _greenT = GREEN_S;
      _prevLevel = lvl;
      if (lvl === LEVEL.GREEN) {
        if (!(_greenT > 0)) return null;
        _greenT -= dt;
        _show.col = COL.green; _show.flash = 1; _show.sector = -1;
        return _show;
      }
      let sector = -1;
      if (lvl === LEVEL.YELLOW) {
        if (_infoT < 0 || _t - _infoT >= INFO_EVERY) {
          const info = G.cautionInfo ? G.cautionInfo() : null;
          _sector = info && info.sector != null ? info.sector : -1;
          _infoT = _t;
        }
        sector = _sector;
      } else {
        _infoT = -1;
      }
      const waved = lvl === LEVEL.YELLOW || lvl === LEVEL.RED;
      const flash = waved ? (Math.sin(_t * Math.PI * 4) > 0 ? 1 : 0.25) : 1;   // 2 Hz
      _show.col = lvl === LEVEL.RED ? COL.red : COL.yellow; _show.flash = flash; _show.sector = sector;
      return _show;
    }

    function update(dt) {
      _t += dt > 0 ? dt : 0;
      if (!P || !P.flare) return;
      // showing() arms the 4 s green on the level->0 edge and spends it as it draws, so it runs in the
      // race only: a red-flag restart reads level 0 on the 'count' grid, where the green would be spent
      // unseen. Between sessions (menu/results) the edge state resets so a quit under a caution cannot
      // hand the next race a stale green. RESTART rebuilds G.cars (makeCars) while the path stays
      // race → count → race, so a new cars array is a new session: drop the edge (#14962). A red-flag
      // restart keeps the same G.cars and still shows the green.
      if (backend && (G.cars !== _cars || (G.state !== "race" && G.state !== "count"))) releaseFlags();
      if (G.cars !== _cars) { _cars = G.cars; _prevLevel = 0; _greenT = 0; }
      if (G.state !== "race") { if (G.state !== "count") { _prevLevel = 0; _greenT = 0; } return; }
      const show = showing(dt > 0 ? dt : 0);
      if (!show) return;
      const posts = postsFor(G.track);
      if (!posts) return;
      const eye = (G.frame && G.frame.eye) || null;
      const sec = show.sector, c = show.col, a = 0.9 * show.flash;
      const r = c[0] * GAIN, g = c[1] * GAIN, b = c[2] * GAIN;
      const flag = eye && (c !== COL.yellow || _prevLevel === RaceControl.LEVEL.YELLOW)
        && globalThis.document?.documentElement?.dataset?.motion !== "reduce";   // TitleFx keeps it: the player's choice, else the OS
      let lit = 0, nearest = null, best = 90*90, seen = false;
      const vp = G.frame && G.frame.viewProj;
      for (let i = 0; i < posts.length; i++) {
        const p = posts[i];
        if (sec >= 0 && p.sector !== sec) continue;
        lit++;
        if (!flag || !p.side) continue;
        const d = (p.x-eye[0])**2 + (p.z-eye[2])**2;
        if (!(d < 90*90)) continue;
        // A post in view beats a nearer one behind the car. Clip w is the depth
        // ahead of the eye; 2 m of slack covers the cloth beside its mast.
        const w = vp ? vp[3]*p.x + vp[7]*p.y + vp[11]*p.z + vp[15] : 1;
        const inView = !vp || (w > 0 && Math.abs(vp[0]*p.x + vp[4]*p.y + vp[8]*p.z + vp[12]) < w + 2);
        if (inView === seen ? d < best : inView) { best = d; nearest = p; seen = inView; }
      }
      if (nearest) wave(nearest, c);
      // Every post fits (or there is no eye to rank from): all of them, in registry order.
      if (!eye || lit <= NEAREST_N) {
        for (let i = 0; i < posts.length; i++) {
          const p = posts[i];
          if (sec < 0 || p.sector === sec) P.flare(p.x, p.y, p.z, 0.45, r, g, b, a, true);
        }
        return;
      }
      // The NEAREST_N to the eye, nearest first: an insertion select over the
      // candidates in registry order that places a tie AFTER its equals, so the
      // panels and their order are exactly what the stable sort + slice gave.
      let n = 0;
      for (let i = 0; i < posts.length; i++) {
        const p = posts[i];
        if (sec >= 0 && p.sector !== sec) continue;
        const d = (p.x - eye[0]) ** 2 + (p.z - eye[2]) ** 2;
        if (n === NEAREST_N && !(d < _selD[n - 1])) continue;
        let j = n < NEAREST_N ? n++ : n - 1;
        while (j > 0 && _selD[j - 1] > d) { _selD[j] = _selD[j - 1]; _selI[j] = _selI[j - 1]; j--; }
        _selD[j] = d; _selI[j] = i;
      }
      for (let k = 0; k < n; k++) { const p = posts[_selI[k]]; P.flare(p.x, p.y, p.z, 0.45, r, g, b, a, true); }
    }

    return { update, postsFor, showing };
  }

  return { create };
})();
Object.freeze(MarshalPanels);
