/* Apex 26 — explicit source-trace ↔ racing-lap coordinate transforms.
   Pure IIFE global; loaded before tracks.js. */
const TrackSpace = (function () {
  "use strict";

  const wrap01 = (v) => {
    const n = Number(v) || 0;
    return ((n % 1) + 1) % 1;
  };

  // Arc metres on a loop. One remainder, then add the length when it is
  // negative: the form game.js, extra-rigs, vantage and trackside used. A
  // second modulo (flyby's `((s % L) + L) % L`) moves an in-range value by an
  // ulp and changes the driving model. `|| 1` is the zero-total guard flyby
  // and trackside carried; a built lap throws unless total > 1 (tracks.js).
  function wrapS(track, s) {
    const total = track.total || 1;
    // Most physics samples are already on this lap. Leave coercion to % for other inputs.
    if (typeof s === "number" && typeof total === "number" && s >= 0 && s < total) return s;
    let v = s % total;
    if (!(v < 0)) return v;
    v += total; // -1e-14 + total rounds to total (#10718)
    return v < total ? v : 0;
  }

  // Camera tuner track id. Same short-circuit the panel wrote inline: def.id,
  // then the built id, then the stored pick. A missing track falls through.
  function currentId(G) {
    return G.track && G.track.def && G.track.def.id || G.track && G.track.id || G.store.get("trackId", null);
  }

  function toRacingFrac(def, sourceFrac) {
    const phi = wrap01(def && def.startFrac);
    const source = wrap01(sourceFrac);
    return wrap01(def && def.reverse ? phi - source : source - phi);
  }

  function toSourceFrac(def, racingFrac) {
    const phi = wrap01(def && def.startFrac);
    const racing = wrap01(racingFrac);
    return wrap01(def && def.reverse ? phi - racing : phi + racing);
  }

  function sourceNodeToRacing(def, node, count) {
    const n = Math.max(1, Math.round(count) || 1);
    const source = Math.round(Number(node) || 0);
    const offset = Math.round(wrap01(def && def.startFrac) * n) % n;
    const racing = def && def.reverse ? offset - source : source - offset;
    return ((racing % n) + n) % n;
  }

  function racingNodeToSource(def, node, count) {
    const n = Math.max(1, Math.round(count) || 1);
    const racing = Math.round(Number(node) || 0);
    const offset = Math.round(wrap01(def && def.startFrac) * n) % n;
    const source = def && def.reverse ? offset - racing : offset + racing;
    return ((source % n) + n) % n;
  }

  function scenerySpace(def) {
    const mode = def && def.sceneryCoordinates;
    if (mode === "racing" || mode === "source") return mode;
    return def && def.reverse ? "source" : "racing";
  }

  function lapMirror(def) {
    return !!(def && def.reverse && def.sceneryLapMirror);
  }

  // WHERE THE SCENERY'S s=0 IS, when that is not the start line's.
  //
  // `startFrac` positions the start/finish line, and RACING-space scenery is
  // written relative to it — so correcting a wrong line drags every landmark on
  // the circuit round the lap with it. Measured, not assumed: rebuilding COTA
  // with startFrac 0.515 -> 0 moved 6 583 prop vertices, Istanbul 34 318, and
  // it took SEVEN circuits' required landmarks (Marina Bay Sands, the Katara
  // Towers, the Pudong skyline, the Silverstone Wing) off their footprints and
  // into the road.
  //
  // The dressing is not re-derivable from the line. It was placed circuit by
  // circuit against whatever s=0 that def happened to define, tuned by eye
  // against the geometry that produced, and it is INCONSISTENT about it: most
  // briefs put the pit building at lap 0.95-1.00 as though s=0 were the real
  // line, while Silverstone's Wing sits at 0.45 and its brief says "S=0.0 at
  // start/finish on the National pit straight" — a straight 1.3 km from the
  // real one, and a claim untrue even of its own def. No reinterpretation of
  // those numbers is globally right, so the only safe move is to keep every
  // landmark exactly where it is and move the line alone. `sceneryStartFrac`
  // records the startFrac a circuit's scenery was authored against and does
  // precisely that. Absent, it is a no-op everywhere below.
  //
  // THE SHIFT IS NOT `startFrac - sceneryStartFrac`. That looks right and is
  // wrong, because the two live in different spaces: `startFrac` is a
  // CONTROL-POINT INDEX fraction (`fromRaw()` in core/def.js uses it as
  // `round(startFrac * points.length)`) while an authored scenery fraction is
  // an ARC-LENGTH fraction of the lap — and the control points are nowhere near
  // arc-uniform (Monaco's run 21 m apart, Baku's 70 m). Subtracting one from
  // the other slides every landmark by the difference between the two
  // parameterisations: plausible-looking everywhere, and still moving 34 k
  // vertices at Istanbul.
  //
  // The right shift is one number — the ARC-LENGTH fraction at which the OLD
  // origin sits in the NEW lap. A point that was `f` of a lap past the old line
  // is `shift + f` past the new one, which is direction-agnostic and so needs
  // no forward/reverse branch. Only the built centreline knows it (it is a
  // lookup into the arc-length table), so buildCenterline computes it and
  // stashes it as `_sceneryShift` (`_startFrac` is core/def.js's, set by materializeListPoints).
  function sceneryOriginDelta(def) {
    return (def && def._sceneryShift) || 0;
  }

  function sceneryFrac(def, authoredFrac) {
    const shift = sceneryOriginDelta(def);
    if (scenerySpace(def) !== "racing") return wrap01(toRacingFrac(def, authoredFrac) + shift);
    return wrap01((lapMirror(def) ? -authoredFrac : authoredFrac) + shift);
  }

  function sceneryNode(def, node, count) {
    const n = Math.max(1, Math.round(count) || 1);
    const shift = Math.round(sceneryOriginDelta(def) * n);
    if (scenerySpace(def) !== "racing") return ((sourceNodeToRacing(def, node, n) + shift) % n + n) % n;
    const k = Math.round(node) * (lapMirror(def) ? -1 : 1) + shift;
    return ((k % n) + n) % n;
  }

  // Inverse of sceneryNode for racing-space defs — used by transformSceneryApi's
  // along() wrapper so the callback receives AUTHORIZED-frame k and wrapped
  // helpers (anchor/tree/…) apply sceneryNode once, not twice (BUGS.md S1).
  function sceneryNodeToAuthored(def, engineNode, count) {
    const n = Math.max(1, Math.round(count) || 1);
    const shift = Math.round(sceneryOriginDelta(def) * n);
    if (scenerySpace(def) !== "racing") {
      // eng = sourceNodeToRacing(authored) + shift  →  authored ≈ racingNodeToSource(eng - shift)
      const racing = ((Math.round(engineNode) - shift) % n + n) % n;
      return racingNodeToSource(def, racing, n);
    }
    let k = Math.round(engineNode) - shift;
    if (lapMirror(def)) k = -k;
    return ((k % n) + n) % n;
  }

  // THE full-lap test for a lap-fraction span s0→s1 on an n-node lap: endpoints
  // ~a whole lap apart that round to one node (#12627 A1, #12687). The old
  // |s1-s0| >= 1-1e-9 form read s0=0, s1=0.9996 (n=1000) as ONE node. It lives
  // here, in the boot band, so core/mesh.js can read it; SceneryStructures.fullLap
  // is the same test for the lazy scenery bundle.
  function fullLap(s0, s1, n) {
    const node = (s) => ((Math.round(s * n) % n) + n) % n;   // M4.wrapIndex's rounding, with no forward read
    return node(s0) === node(s1) && Math.abs(s1 - s0) > 0.5;
  }
  // With no node count in scope (a caller that passes no n) only an exact
  // whole lap counts; with one, fullLap decides.
  function coversFullLap(s0, s1, n) {
    return n > 0 ? fullLap(s0, s1, n) : Math.abs(s1 - s0) >= 1 - 1e-9;
  }

  // The range twin of sceneryFrac. Every SCENERY call site must use this and
  // never range() directly. range() keeps its explicit space parameter because
  // `fromRaw()` in core/def.js hwZones remap is source-space by convention, and that
  // call has nothing to do with what a def says about its scenery.
  // `n` (optional): the lap's node count, so a span whose ends round to one
  // node reads as the whole lap rather than collapsing in the wrap.
  function sceneryRange(def, s0, s1, n) {
    // THE ENTIRE LAP IS THE ENTIRE LAP IN EVERY FRAME — mirror, reverse and
    // origin shift all map it onto itself. Short-circuit BEFORE range(): its
    // endpoint map wraps (wrap01(1) === 0), which collapses an authored 0→1
    // to a zero-width span, and no downstream guard can recover the intent.
    // Measured on Red Bull Ring: the full-lap guardrail (and its recordBarrier
    // tightening) built at ONE node per side — tightFrac 0.225 where the spec
    // wants > 0.99 — because 0→1 arrived here as 0.295→0.295.
    if (coversFullLap(s0, s1, n)) return { s0: 0, s1: 1 };
    // range() wraps both ends into [0, 1), so its span is always < 1 here — the
    // whole-lap case is fully handled by the short-circuit above.
    const r = range(def, s0, s1, scenerySpace(def));
    const shift = sceneryOriginDelta(def);
    if (!shift) return r;
    return { s0: wrap01(r.s0 + shift), s1: wrap01(r.s1 + shift) };
  }

  function range(def, s0, s1, coordinateSpace) {
    // Width zones call this directly in SOURCE space, without sceneryRange's
    // full-lap guard. Preserve coverage before wrapping 0 and 1 to the same
    // point, or rotating/reversing a def narrows only one point of the lap.
    if (coversFullLap(s0, s1)) return { s0: 0, s1: 1 };
    const racing = coordinateSpace === "racing";
    const mirror = racing && lapMirror(def);
    const map = racing
      ? (s) => wrap01(mirror ? -s : s)
      : (s) => toRacingFrac(def, s);
    const a = map(s0), b = map(s1);
    return (def && def.reverse && !racing) || mirror
      ? { s0: b, s1: a }
      : { s0: a, s1: b };
  }

  // One cosine bump window, shared by tracks.js (bridge decks and elevations,
  // sign +1) and TrackSurface.profile's bridge carve (sign -1): centred at lap
  // frac `s` (wrapped), half-width `halfM` metres, peak `rise`, on an array of
  // nodes `ds` apart around a `total`-metre loop (wrap-around distance).
  function bumpWindow(arr, s, halfM, rise, ds, total, sign) {
    const cs = wrap01(s) * total;
    for (let k = 0; k < arr.length; k++) {
      let d = Math.abs(k * ds - cs);
      d = Math.min(d, total - d);
      if (d < halfM) arr[k] += sign * (rise * 0.5 * (1 + Math.cos(Math.PI * d / halfM)));
    }
  }

  return {
    wrap01, wrapS, currentId, toRacingFrac, toSourceFrac,
    sourceNodeToRacing, racingNodeToSource, fullLap,
    scenerySpace, sceneryFrac, sceneryNode, sceneryNodeToAuthored, sceneryRange, sceneryOriginDelta, range, bumpWindow,
  };
})();
Object.freeze(TrackSpace);
