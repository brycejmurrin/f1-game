/* Apex 26 — shared terrain ribbon and prop-grounding profile.
   Pure IIFE global; loaded before tracks.js. */
const TrackSurface = (function () {
  "use strict";

  const clamp01 = (v) => M4.clamp(v, 0, 1);
  const lerp = M4.lerp;
  const SHELF_END = 12, SHELF_BLEND = 30;   // metres past the road edge (run-off shelf)

  function monotonicRails(def, outerW, street, flat, extra) {
    const seeds = (street
      ? [5, 10, 16, 22, outerW]
      : flat
        ? [2.2, outerW * 0.3, outerW * 0.55, outerW * 0.8, outerW]
        : [2.2, 7, 14, 48, outerW]).concat(extra || []).sort((x, y) => x - y);
    const clipped = [];
    for (const value of seeds) {
      const v = Math.max(0.25, Math.min(outerW, value));
      if (!clipped.length || v - clipped[clipped.length - 1] > 1e-6) clipped.push(v);
    }
    if (!clipped.length || Math.abs(clipped[clipped.length - 1] - outerW) > 1e-6)
      clipped.push(outerW);

    const rails = [];
    let previous = 0;
    for (const end of clipped) {
      const pieces = Math.max(1, Math.ceil((end - previous) / 16));
      for (let i = 1; i <= pieces; i++) rails.push(lerp(previous, end, i / pieces));
      previous = end;
    }
    return rails.filter((v, i, a) => i === 0 || v - a[i - 1] > 1e-6);
  }

  function profile(def, track) {
    def = def || {};
    Log.info("track", "surface profile " + def.id);
    const street = !!def.street;
    const flat = !!def.flatTerrain;
    const outerW = Math.max(0.5, Number(def.terrainOuter) || (street ? 28 : 120));
    const falloffStart = Number.isFinite(def.terrainFalloffStart) &&
      def.terrainFalloffStart >= SHELF_BLEND && def.terrainFalloffStart < outerW
      ? def.terrainFalloffStart : null;
    // The ribbon samples heightAt() only at its rails, and is linear between
    // them. The pit complex flattens the ground to its keep-out edge and eases
    // it back over 8 m (heightAt below), so the edges are rails too: sampled
    // at 14 and 25 m only, a circuit that falls 3 m beside its pit straight
    // (Catalunya) drew the ease as one chord and every prop grounded on the
    // closed form beside it floated 2 m over the mesh.
    const pit = track && track.pit && !track.pit.painted ? track.pit : null;
    const pitRails = pit ? [pit.off.outer + 0.3, pit.off.outer + 8.3,
                            pit.off.outer + 0.3 + pit.bay.depth + 3, pit.off.outer + 8.3 + pit.bay.depth + 3] : null;
    // The gravel band ends at the rail 22% of the way out the BASE rails (the
    // seeds without the pit's): an edge in metres, so the pit rails, which only
    // refine the ribbon for the pit ease, never move it (#7611 A1). The drawn
    // band (terrain mesh: rail index < gravelRails) ends on the rail nearest
    // the edge: the seeds are always rails, but an interpolated edge rail can
    // be replaced by pit rails, and adding it back costs 1-3 % of a circuit's
    // triangles (#7871 sweeps). The road mesh covers the first 2.2 m beside
    // the asphalt with its own verge.
    const rails = monotonicRails(def, outerW, street, flat, pitRails);
    const baseRails = pitRails ? monotonicRails(def, outerW, street, flat) : rails;
    const gravelIdx = Math.ceil(0.22 * (baseRails.length - 1));
    const gravelEdge = gravelIdx > 0 ? baseRails[gravelIdx - 1] : 0;   // one rail: no band
    let near = 0;
    for (let i = 1; i < rails.length; i++)
      if (Math.abs(rails[i] - gravelEdge) < Math.abs(rails[near] - gravelEdge)) near = i;
    const gravelRails = gravelIdx > 0 ? near + 1 : 0;
    const n = track.n;
    // pyMin must be the lowest point of the ROAD SURFACE, not of the centreline.
    // Banking pivots about the centre, so a banked node's low edge sits lift/2
    // BELOW py[k] — and floorY is the flat world slab every circuit is drawn on.
    // Measuring the centreline alone let that slab cover the bottom of a banked
    // corner: at Zandvoort the deepest banking (4.82 m lift) coincides with the
    // lowest part of the lap, putting the low edge 1.37 m under the floor, which
    // reads on screen as the ground swallowing the inside of the bank.
    const bp = track.bankP;
    let pyMin = Infinity;
    for (let k = 0; k < n; k++) {
      const lift = bp && bp.lift[k] > 0 ? bp.lift[k] / 2 : 0;
      pyMin = Math.min(pyMin, track.py[k] - lift);
    }
    const floorY = pyMin - 1;
    const ground = new Float32Array(track.py);

    // Bridges lift the deck but not the terrain beneath it.
    // The bridge fracs were authored in pre-rotation racing space; buildCenterline
    // raises the deck at `(b.s + def._sceneryShift) % 1` (tracks.js), so this carve
    // has to use the SAME shift or the flat-terrain window lands somewhere else on
    // the lap — on Suzuka (shift 0.6198) it carved a 13.5 m trench under plain road
    // at frac 0.817 and left the real crossover at 0.437 with zero clearance.
    // Same omission class as the bankZones fix (ed5a310f).
    if (def.bridges) {
      const ds = track.total / n;
      for (const b of def.bridges)
        TrackSpace.bumpWindow(ground, b.s + TrackSpace.sceneryOriginDelta(def), b.halfM, b.rise, ds, track.total, -1);
    }

    const bermLiftAt = (i, dist, side) => {
      if (!def.berms || flat || street || !bp) return 0;
      const lift = bp.lift[i] || 0;
      if (!(lift > 0.15)) return 0;
      const outer = bp.bsign[i] || 0;
      if (!outer || !side || side !== outer) return 0;
      // Peak just past the verge; hold to ~10 m, ease out by ~22 m.
      if (dist < 2.0 || dist > 22) return 0;
      const peak = Math.min(2.4, 0.55 + lift * 0.35);
      let w = 1;
      if (dist < 6) w = clamp01((dist - 2.0) / 4);
      else if (dist > 10) w = 1 - clamp01((dist - 10) / 12);
      const e = w * w * (3 - 2 * w);
      return peak * e;
    };

    const p = {
      outerW, rails, gravelRails, gravelEdge, street, flat, pyMin, floorY, ground,
      gravelAt(k, x) {
        if (street || def.terrainMat === "CONCRETE" || (pit && Math.sign(x) === pit.side && pit.w[k] > 0.01)) return false;
        const distance = Math.abs(x) - track.hw[k];
        return distance > 2.2 && distance <= gravelEdge;
      },
      heightAt(k, lateralDistance, side) {
        const i = ((Math.round(k) % n) + n) % n;
        const dist = Math.max(0, Math.abs(Number(lateralDistance) || 0));
        const base = ground[i];
        // FLAT UNDER THE PIT COMPLEX. The lane, the apron and the garages sit
        // on the road plane, so on the pit side the ground holds level out to
        // the complex's edge and eases down to the normal profile over 8 m
        // beyond it — otherwise the apron floats over a slope that has fallen
        // half a metre by the garage line. `side` is the caller's lateral sign;
        // a call without one is the symmetric cross-section it always was.
        // Along the track it eases with the lane itself (`w`, 0 at the peel,
        // 1 in the window): a flattening that began at full depth on the
        // first node of the entry road stepped 3 m in one node at Catalunya,
        // and a hedge across that step floated over the far half of it.
        const pit = track && track.pit;
        if (pit && side === pit.side && pit.keep[i] > 0) {
          const edge = pit.keep[i], wk = pit.w[i], ew = wk * wk * (3 - 2 * wk);
          const level = lerp(p.heightAt(k, dist, 0), base - 0.03, ew);
          if (dist <= edge) return level;
          if (dist < edge + 8) {
            const t = (dist - edge) / 8, e = t * t * (3 - 2 * t);
            return lerp(level, p.heightAt(k, dist, 0), e);
          }
        }
        if (dist >= outerW) return floorY;
        // BERMS ON BANKED CORNERS (designer / def.berms). A catch-fence mound
        // on the OUTER (high) side only — rise peaks ~6–10 m past the edge and
        // fades by ~22 m. Street / flatTerrain circuits skip berms; shipped
        // defs without berms:true are unchanged.
        if (flat || street) {
          const shelf = base - 0.12 - dist * 0.004;
          const edgeStart = outerW * 0.72;
          if (dist <= edgeStart) return shelf + bermLiftAt(i, dist, side);
          const t = clamp01((dist - edgeStart) / Math.max(0.01, outerW - edgeStart));
          const ease = t * t * (3 - 2 * t);
          return lerp(shelf, floorY, ease) + bermLiftAt(i, dist, side);
        }
        const t = clamp01(dist / outerW);
        const ease = t * t * (3 - 2 * t);
        const localFloor = Math.max(base - 10, Math.min(ground[i], pyMin));
        let slope = lerp(base - 0.3 - dist * 0.018, localFloor, ease);
        // RUN-OFF SHELF. A car off the tarmac rides the ROAD PLANE (render-
        // only; the grass verge is road mesh to hw + 2.2), so ground starting
        // 0.3 m under the verge's outer edge behind a vertical skirt leaves it
        // hanging 0.35 m over the gravel at 2 m and 0.6 m at 12 m. Meet the
        // verge 5 cm under its edge, hold nearly flat to SHELF_END, then ease
        // into the base fall-off by SHELF_BLEND so the far landscape is unchanged.
        if (dist < SHELF_BLEND) {
          const shelf = base - 0.08 - Math.max(0, dist - 2.2) * 0.004;
          const u = clamp01((dist - SHELF_END) / (SHELF_BLEND - SHELF_END));
          slope = lerp(shelf, slope, u * u * (3 - 2 * u));
        }
        slope += bermLiftAt(i, dist, side);
        // High-relief opt-in: distribute the outer drop over the remaining
        // ribbon, preserving the road shelf, rails and bank attenuation.
        // Both the visible mesh and grounding fallback use this profile.
        if (falloffStart !== null) {
          const edgeT = clamp01((dist - falloffStart) / (outerW - falloffStart));
          return lerp(slope, floorY, edgeT * edgeT * (3 - 2 * edgeT));
        }
        // Last 18% meets the universal floor exactly; no hanging ribbon edge.
        const edgeT = clamp01((t - 0.82) / 0.18);
        return lerp(slope, floorY, edgeT * edgeT * (3 - 2 * edgeT));
      },
    };
    return p;
  }

  return { profile };
})();
Object.freeze(TrackSurface);
