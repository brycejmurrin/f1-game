/* Apex 26 — CustomTracks: the registry of the player's OWN circuits. A design
   saved by the track designer (the TrackDesigner screen, LAZY_EDITOR) is a small
   record under apex26.customTracks — a closed control-point loop on a 0.25 m
   lattice plus a theme id and a few zone lists. sync() turns every stored
   record into a Tracks.LIST entry through the same factory the 52 shipped
   circuits use (TrackDef.fromRaw), appended AFTER them with `custom: true`, so
   the picker, race settings, time trial boards and the AI see an ordinary
   circuit while SEASON, career, the online lobby and the roster-count pins see
   none of them. Runs sync() at EVAL — this file loads after tracks.js and
   before game.js, whose `trackIdx = storedTrackIndex()` resolves a stored
   custom id on the very first read. Mirrors js/career/custom-team.js, which
   splices MY TEAM into Teams.LIST the same way.
   Needs GameStore, Tracks, TrackDef, TrackThemes, Hash32 at eval (HARD_EDGES). */
const CustomTracks = (function () {
  "use strict";
  const store = GameStore.store;
  // DRAFT_PREV_KEY holds the unsaved design a load replaced (a share link, an
  // EDIT, an IMPORT), so the 600 ms autosave of the new one cannot clobber it.
  const KEY = "customTracks", DRAFT_KEY = "customTrackDraft", DRAFT_PREV_KEY = "customTrackDraftPrev", V = 1;
  // A STORED DESIGN IS PLAYER INPUT (and, via a share code, someone else's):
  // every field is rebuilt to these limits on load, never trusted off disk.
  const LIMITS = Object.freeze({
    items: 24, name: 24, country: 32, ptsMin: 8, ptsMax: 200, coord: 10000,
    hwMin: 5, hwMax: 8, zones: 24, halfM: 2000, rise: 60, angleDeg: 30,
    // A stored loop must be one the engine can build: no two consecutive
    // control points closer than the editor's spacing (8 coincident points
    // registered as raceable with curvature NaN), and a control polygon no
    // shorter than this (validate.js's lap floor is 2.5 km on the BUILT road).
    spacing: 8, loopMin: 1000,
    // ...and no longer than this. validate.js caps the BUILT lap at lenMax 7 km, and
    // the control polygon (chords cut the corners) runs a little longer than the
    // road it makes, so 2x that cap is generous for a sound design. Without a
    // ceiling a share code / import / autosaved draft of a 2,000 km star made
    // validate.check build and scan a half-million-node centreline on open (7 s,
    // 388 MB). The loose ceiling lets a red work-in-progress build while still
    // refusing the tab-freezing ones. The player's OWN draft has no ceiling (draft).
    // validate.check now calls an over-long loop red from its polygon, building nothing.
    loopMax: 14000, loopMaxLoose: 20000,
    // Steepest chord a stored design keeps (capGrade, #12607): the validator's
    // red, 15 % over 40 m, allows at most 6 m on one 8 m chord, so a sound
    // design keeps its id; a 0/60 m zigzag (750 %) is rescaled.
    gradeMax: 0.75,
  });
  // Road-edge styles the designer authors (mesh.js buildKerbs). Default flat
  // matches the engine's historic ribbon so older saves keep their look + id.
  const KERB_STYLES = Object.freeze(["flat", "sausage", "rumble"]);
  // ONE LATTICE for storage and the share code (js/editor/codec.js): points on
  // 0.25 m, lap fractions on 1/65535, widths and ease on 0.1 / 0.001, angles and
  // rises on 0.25, lengths on 1 m — so a design's content id is the same on
  // both ends of a code, and the TT board and ghosts that key on it line up.
  // Exported beside LIMITS: the designer, fixes, elevation presets and the
  // profile strip call this one function.
  const q = (v) => Math.round(v * 4) / 4;
  const fin = Number.isFinite;
  const num = (v, lo, hi, dflt) => (fin(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
  // A fraction that rounds up to 1.0 wraps to 0 (the loop is closed), so a
  // stored design's id is the same after upsert() and after the next load().
  const frac = (v) => (fin(v) ? (Math.round((v - Math.floor(v)) * 65535) % 65535) / 65535 : null);
  const dm = (v) => Math.round(v * 10) / 10, mil = (v) => Math.round(v * 1000) / 1000;

  function sanitizeName(s) {
    let t = String(s == null ? "" : s);
    try { t = t.normalize("NFC"); } catch (_) { /* no ICU */ }
    t = t.replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim().toUpperCase().slice(0, LIMITS.name);
    return t || "MY CIRCUIT";
  }

  /** The circuit's country: a LABEL (the picker's flag and LOCATION row), like
   *  the name kept out of the content id. A display name the flag table knows
   *  ("Italy", "UK"); the designer offers only those, and an unknown name still
   *  shows the chequered fallback flag. "" when unset. */
  function sanitizeCountry(s) {
    if (typeof s !== "string") return "";
    const t = s.normalize("NFC").replace(/[^\p{L}\p{N} .'-]/gu, "").replace(/\s+/g, " ").trim();
    return Array.from(t).slice(0, LIMITS.country).join("");
  }
  function sanitizePts(pts) {
    if (!Array.isArray(pts) || pts.length < LIMITS.ptsMin || pts.length > LIMITS.ptsMax) return null;
    const out = [];
    for (const p of pts) {
      if (!Array.isArray(p) || p.length < 2) return null;
      // Numbers only: `+null` and `+""` are a finite 0, which moved a corrupt or
      // hostile point to the map origin instead of refusing the design (#12607).
      const x = p[0], z = p[1];
      if (typeof x !== "number" || typeof z !== "number") return null;
      if (!fin(x) || !fin(z) || Math.abs(x) > LIMITS.coord || Math.abs(z) > LIMITS.coord) return null;
      out.push([q(x), q(z)]);
    }
    return out;
  }
  /** One height onto the ±rise lattice (ElevPresets.clampH is this). */
  const clampRise = (h) => q(Math.min(LIMITS.rise, Math.max(-LIMITS.rise, h))) || 0;
  /** Steepest node-to-node grade of heights h over pts, closing chord included. */
  function steepestChord(pts, h) {
    let worst = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d > 0) worst = Math.max(worst, Math.abs(h[(i + 1) % pts.length] - h[i]) / d);
    }
    return worst;
  }
  /** ElevPresets.sample's grade rule (keep in step): rescale the profile until
   *  the steepest chord is ≤ max (re-quantising can push one back over), else
   *  flat. A profile already under max is returned as is. */
  function capGrade(pts, h, max) {
    let out = h;
    for (let pass = 0; pass < 8; pass++) {
      const worst = steepestChord(pts, out);
      if (!(worst > max)) return out;
      const k = max / worst;
      out = out.map((v) => clampRise(v * k));
    }
    return steepestChord(pts, out) > max ? out.map(() => 0) : out;
  }
  /** Parallel node heights (metres). Missing / short → zeros (old saves load flat).
   *  Same ±rise lattice as a cosine bump's rise. Always length === pts.length.
   *  No grade cap: sanitize() applies capGrade on the strict path. */
  function sanitizeHeights(pts, heights) {
    const n = pts.length, out = new Array(n);
    const src = Array.isArray(heights) ? heights : null;
    for (let i = 0; i < n; i++) out[i] = clampRise(src && i < src.length && fin(+src[i]) ? +src[i] : 0);
    return out;
  }
  const heightsFlat = (h) => { for (let i = 0; i < h.length; i++) if (h[i]) return false; return true; };

  function sanitizeZones(list, shape) {
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const z of list.slice(0, LIMITS.zones)) {
      if (!z || typeof z !== "object") continue;
      const row = shape(z);
      if (row) out.push(row);
    }
    return out.length ? out : null;
  }
  // A cosine bump's steepest grade is π·rise / (2·halfM): hold it under 8 %
  // (halfM ≥ 19.6·|rise|) by shrinking the rise, so a stored spike cannot
  // build a wall the car launches off (the engine itself caps nothing here).
  const BUMP = (z) => {
    const s = frac(z.s), halfM = num(z.halfM, 20, LIMITS.halfM, null);
    let rise = num(z.rise, -LIMITS.rise, LIMITS.rise, null);
    if (s == null || halfM == null || rise == null) return null;
    // Cap on the STORED length: clamping before rounding it could shave the
    // rise again on reload. Keep nearest-quarter rounding so legacy ids hold.
    const length = Math.round(halfM), cap = length / 19.6;
    if (Math.abs(rise) > cap) rise = Math.sign(rise) * cap;
    return { s, halfM: length, rise: q(rise) };
  };
  // A narrowing never takes the road under the registry's own width floor, and
  // `ease` is ALWAYS stored (the engine's 0.025 default when absent): the share
  // code always carries one, so an absent ease gave the receiver another id. A
  // zero ease is a step in the road edge, so it floors above 0.
  // Codec decode of u16 65535 (authored s1=1) lands a quarter-step below 1.
  const HWZ_FULL_END = (65535 - 0.25) / 65535;
  const HWZ = (z) => {
    const hw = num(z.hw, LIMITS.hwMin, LIMITS.hwMax, null);
    if (hw == null || !fin(+z.s0) || !fin(+z.s1)) return null;
    let s0 = +z.s0, s1 = +z.s1;
    // Full-lap window: applyHwZones / TrackSpace treat 0→1 as the whole road.
    // frac() maps 1→0 (closed loop), which collapsed that to a zero-width notch
    // at the start — a share/import of {s0:0,s1:1} silently did almost nothing.
    if ((s0 === 1 && s1 === 0) || (s0 === 0 && s1 >= HWZ_FULL_END && s1 <= 1)) {
      return { s0: 0, s1: 1, hw: dm(hw), ease: mil(num(z.ease, 0.005, 0.2, 0.025)) };
    }
    s0 = frac(s0); s1 = frac(s1);
    if (s0 == null || s1 == null || s0 === s1) return null;
    return { s0, s1, hw: dm(hw), ease: mil(num(z.ease, 0.005, 0.2, 0.025)) };
  };
  const BANK = (z) => {
    const f = frac(z.frac), angleDeg = num(z.angleDeg, -LIMITS.angleDeg, LIMITS.angleDeg, null), widthM = num(z.widthM, 20, 600, null);
    return f == null || angleDeg == null || widthM == null ? null : { frac: f, angleDeg: q(angleDeg), widthM: Math.round(widthM) };
  };

  /** The content id: everything that shapes the built circuit, nothing that
   *  only labels it. The theme is in it on purpose — game.js skips a rebuild
   *  when builtTrackId matches, and a theme change must rebuild. */
  function sanitizeKerbStyle(v) {
    return KERB_STYLES.includes(v) ? v : "flat";
  }
  function sanitizeBerms(v) {
    // Default ON: berms dress banked corners (surface.js). Explicit false opts out.
    return v === false ? false : true;
  }

  function canonical(it) {
    const parts = [it.theme, it.baseHW, it.seed, it.pts.map((p) => p[0] + "," + p[1]).join(";"),
      JSON.stringify([it.hwZones, it.bankZones, it.elevations, it.bridges])];
    // Per-node heights rebuild the centreline; omitted when flat so older flat ids hold.
    if (it.heights && !heightsFlat(it.heights)) parts.push("h:" + it.heights.join(","));
    // The scenery options rebuild the circuit too; absent at their defaults, so older ids hold.
    if (it.look) parts.push("look:" + it.look.time + "," + it.look.trees + "," + it.look.crowd);
    // Kerb / berm surface opts rebuild the mesh; omitted at defaults so older ids hold.
    const kerb = sanitizeKerbStyle(it.kerbStyle);
    if (kerb !== "flat") parts.push("kerb:" + kerb);
    if (it.berms === false) parts.push("berms:0");
    // Authored props (slice H) rebuild scenery; absent when empty so older ids hold.
    if (it.props && it.props.length) {
      parts.push("props:" + it.props.map((p) => p.kind + "@" + p.s + ":" + p.side + ":" + p.gap).join(","));
    }
    return parts.join("|");
  }
  /** What a lap is driven on: the road, its kerbs, and whether the theme lines it with street walls and pits. The
   *  rest of the content id (time of day, trees, crowd, props, seed) counts as scenery: #16388 keeps the records
   *  through it, though the id also seeds a height ripple (tracks.js, under 0.5 m) and props can narrow the run-off. */
  function roadOf(it) {
    const t = TrackThemes.defFields(it.theme);
    return JSON.stringify([t.street, t.pit || null, it.baseHW, it.pts, it.heights && !heightsFlat(it.heights) ? it.heights : null,
      it.hwZones, it.bankZones, it.elevations, it.bridges, sanitizeKerbStyle(it.kerbStyle)]);
  }
  function idOf(it) { return "custom-" + ("00000000" + Hash32.fnv1a(canonical(it)).toString(16)).slice(-8); }

  /** Control-polygon perimeter (m, the closing chord included). O(points): no
   *  centreline is built, so it is safe to ask of hostile input. TrackShape is
   *  lazy, and sync() at eval measures stored designs before that bundle loads. */
  function polyLength(pts) {
    if (typeof TrackShape !== "undefined") return TrackShape.polyLen(pts, true);
    let C = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; C += Math.hypot(b[0] - a[0], b[1] - a[1]); }
    return C;
  }
  const lengthOf = (claimed, perimeter) => (fin(claimed) && claimed >= 0.75 * perimeter && claimed <= 1.25 * perimeter ? Math.round(claimed) : Math.round(perimeter));
  /** Control-polygon perimeter (the closing chord included), or -1 when two
   *  consecutive points sit closer than LIMITS.spacing. */
  function loopLength(pts) {
    let L = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d < LIMITS.spacing) return -1;
      L += d;
    }
    return L;
  }

  /** Repair rather than discard where the geometry is sound; null when it is not.
   *  opts.loose: a WORK IN PROGRESS — the designer's autosaved draft, and the
   *  validator's preview build — may have two points too close or a loop too
   *  small (the CHECKS list says so in red); restoring or judging it must not
   *  throw it away. Never for storage or a share code.
   *  opts.draft: loose, and of any length — the editor lets a drag pass the ceiling,
   *  so reopening must hand that design back (#15374 A10). */
  function sanitize(raw, opts) {
    if (!raw || typeof raw !== "object") return null;
    const pts = sanitizePts(raw.pts);
    if (!pts) return null;
    const draft = opts?.draft, loose = draft || opts?.loose;
    const L = loopLength(pts), perimeter = polyLength(pts);
    if (!loose && L < LIMITS.loopMin) return null;
    // Before anything walks this design: a loop thousands of km long is refused here.
    if (!draft && perimeter > (loose ? LIMITS.loopMaxLoose : LIMITS.loopMax)) return null;
    const rawHeights = sanitizeHeights(pts, raw.heights);
    // Grade-capped like BUMP: a share code or lobby design goes from here to
    // TrackDef.fromRaw unvalidated (#12607). Loose (draft, validator preview)
    // keeps the authored profile so CHECKS shows the wall red.
    const heights = loose ? rawHeights : capGrade(pts, rawHeights, LIMITS.gradeMax);
    // Node heights and cosine elevations both raise the built road. The designer
    // clears elevations whenever it writes heights (elev:node / elev:span /
    // presets); enforce the same on load / share so a mixed record cannot stack
    // both and launch the car over a wall the strip never showed.
    // Judged on the authored heights: a wall capped all the way to flat must
    // not bring its stacked elevations back.
    const elevations = heightsFlat(rawHeights) ? sanitizeZones(raw.elevations, BUMP) : null;
    const it = {
      name: sanitizeName(raw.name),
      seed: fin(raw.seed) ? (Math.floor(raw.seed) >>> 0) : 1,
      theme: TrackThemes.has(raw.theme) ? raw.theme : TrackThemes.ORDER[0],
      baseHW: Math.round(num(raw.baseHW, LIMITS.hwMin, LIMITS.hwMax, 7) * 10) / 10,
      pts,
      heights,
      hwZones: sanitizeZones(raw.hwZones, HWZ),
      bankZones: sanitizeZones(raw.bankZones, BANK),
      elevations,
      bridges: sanitizeZones(raw.bridges, BUMP),
      turns: Array.isArray(raw.turns) ? raw.turns.map(frac).filter((v) => v != null).slice(0, 40) : [],
      // The record's lengthM is the designer's BUILT lap, a few per cent off the
      // polygon, so it is kept while it is plausible; an imported 1 gave lengthKm
      // 0.1 and 3,050 laps for the full-distance preset (gpLaps), so anything far
      // from the polygon's own perimeter is replaced by it.
      lengthM: lengthOf(raw.lengthM, perimeter),
      created: num(raw.created, 0, 8.64e15, Date.now()),
      updated: num(raw.updated, 0, 8.64e15, Date.now()),
    };
    const look = TrackThemes.sanitizeLook(raw.look);
    if (look) it.look = look;
    const country = sanitizeCountry(raw.country);
    if (country) it.country = country;
    const kerb = sanitizeKerbStyle(raw.kerbStyle);
    if (kerb !== "flat") it.kerbStyle = kerb;
    if (sanitizeBerms(raw.berms) === false) it.berms = false;
    // Authored scenery props (TrackDesignerProps): absent when empty / all invalid.
    if (typeof TrackDesignerProps !== "undefined" && TrackDesignerProps.sanitize) {
      const props = TrackDesignerProps.sanitize(raw.props);
      if (props) it.props = props;
    }
    it.id = idOf(it);
    return it;
  }

  /** Stored records split into the designs today's sanitize accepts (`items`)
   *  and the raw records it refuses or that overflow the cap (`held`). A held
   *  record was accepted by some earlier validation; every writer carries it
   *  through byte for byte (write), so a stricter sanitize hides a circuit but
   *  never erases it, and a later fix can load it again (#6871). */
  function scan(v) {
    const items = [], held = [];
    const seen = new Set();
    if (v && typeof v === "object" && Array.isArray(v.items)) {
      for (const raw of v.items.slice(0, LIMITS.items * 2)) {
        let it = null;
        try { it = sanitize(raw); } catch (e) { Log.warn("track", "customTracks: unreadable design held: " + (e && e.message || e)); }
        if (!it || (!seen.has(it.id) && items.length >= LIMITS.items)) {
          // Only a record shape is worth keeping: a bare number or string was never a design.
          if (raw && typeof raw === "object" && !Array.isArray(raw) && held.length < LIMITS.items) held.push(raw);
          continue;
        }
        // Two records with one content id: the newer edit wins.
        if (seen.has(it.id)) { const i = items.findIndex((x) => x.id === it.id); if (items[i].updated < it.updated) items[i] = it; continue; }
        seen.add(it.id); items.push(it);
      }
    }
    return { items, held };
  }
  function load() {
    const { items, held } = scan(store.get(KEY, null));
    if (held.length) Log.warn("track", "customTracks: " + held.length + " stored design(s) need repair; kept in storage, hidden from the list");
    return { v: V, items };
  }
  // Edits whose records wait on a durable write (#2192): a refused write (quota) leaves the old design on disk, so
  // its runs must outlive it. { from, to, road }: `to` null = deleted; `road` = the lap is no longer the same one.
  const pending = [];
  /** Persist `items` (sanitized designs) AFTER the held raw records read fresh
   *  from storage: no writer can drop a record it could not read. */
  function write(items) {
    const held = scan(store.get(KEY, null)).held;
    const r = store.write(KEY, { v: V, items: held.length ? items.concat(held) : items });
    if (r && r.durable) for (const p of pending.splice(0)) if (!items.some((x) => x.id === p.from)) {
      if (p.road) dropRuns(p.from); else moveRuns(p.from, p.to);
      if (p.to) moveStar(p.from, p.to);
    }
    return r;
  }
  /** How many stored records are held for repair (hidden, never dropped). */
  function heldCount() { return scan(store.get(KEY, null)).held.length; }

  /** A lap fraction measured along the CONTROL POLYGON's arc → the control
   *  INDEX fraction ((i + t) / N) at the same place, interpolated inside the
   *  segment. applyHwZones keys its windows on i / N; the designer (START HERE,
   *  REVERSE, the stamp remap) works in arc fractions — exact for any spacing. */
  function arcToIndexFrac(pts, f) {
    const N = pts.length, cum = [0];
    for (let i = 0; i < N; i++) { const a = pts[i], b = pts[(i + 1) % N]; cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    const L = cum[N];
    if (!(L > 0)) return f;
    const x = Math.min(1, Math.max(0, f)) * L;
    let i = 0;
    while (i < N - 1 && cum[i + 1] < x) i++;
    const seg = cum[i + 1] - cum[i];
    return (i + (seg > 0 ? (x - cum[i]) / seg : 0)) / N;
  }

  /** Design record → the raw def shape js/circuits/<id>.js authors, ready for TrackDef.fromRaw. */
  function toRaw(it) {
    const theme = TrackThemes.defFields(it.theme, it);   // the design: the street presets thin their city past cityM of lap
    const hs = Array.isArray(it.heights) ? it.heights : null;
    // path.pts stay [x, z]; optional [x, z, y] when any node height is non-zero
    // (TrackDef.realPoints reads p[2] as authored Y for custom circuits).
    const pathPts = it.pts.map((p, i) => {
      const y = hs && fin(+hs[i]) ? +hs[i] : 0;
      return y ? [p[0], p[1], y] : [p[0], p[1]];
    });
    const raw = Object.assign({
      id: it.id, custom: true, name: it.name, gp: it.name + " GP", country: it.country || "",
      lengthKm: Math.round(it.lengthM / 100) / 10 || 0.1, classic: false,
      sceneryCoordinates: "racing", startFrac: 0, undulate: true,
      baseHW: it.baseHW,
      path: { len: it.lengthM, pts: pathPts },
      turns: it.turns && it.turns.length ? it.turns.slice() : null, sectors: null,
      bankZones: it.bankZones,
      // Prefer node heights when both exist (sanitize already drops the other).
      elevations: (it.heights && !heightsFlat(it.heights)) ? null : it.elevations,
      bridges: it.bridges,
    }, theme);
    // applyHwZones keys its windows on the CONTROL INDEX fraction (i / N); the
    // designer authors arc fractions, so map each end through the polygon's
    // cumulative length rather than assume equal spacing.
    if (it.hwZones) raw.hwZones = it.hwZones.map((z) => Object.assign({}, z, { s0: arcToIndexFrac(it.pts, z.s0), s1: arcToIndexFrac(it.pts, z.s1) }));
    const kerb = sanitizeKerbStyle(it.kerbStyle);
    if (kerb !== "flat") raw.kerbStyle = kerb;
    // Berms dress banked corners; explicit false opts out. Default ON when any
    // bankZones exist so a banked custom circuit gets the catch-fence mound.
    if (it.berms === false) raw.berms = false;
    else if (it.bankZones && it.bankZones.length) raw.berms = true;
    raw.scenery = TrackThemes.sceneryFor(it);
    return raw;
  }

  const _verdicts = new Map();
  const _badgeRequests = new Map();

  /** Rebuild the custom tail of Tracks.LIST from storage. Never mid-race: the
   *  race holds its def by reference and an index shift would re-point trackIdx. */
  function sync() {
    if (typeof UiLayers !== "undefined" && UiLayers.inRace && UiLayers.inRace()) return -1;
    for (let i = Tracks.LIST.length - 1; i >= 0; i--) if (Tracks.LIST[i].custom) Tracks.LIST.splice(i, 1);
    const items = load().items;
    // Per record: this runs at script EVAL, and one stored design that throws
    // (a hostile shape the sanitiser missed, a theme that cannot build) must not
    // take game.js's boot down with it. A skipped record stays in storage.
    let n = 0;
    for (const it of items) {
      try { Tracks.LIST.push(TrackDef.fromRaw(toRaw(it))); n++; }
      catch (e) { Log.warn("track", "customTracks: skipped " + it.id + ": " + (e && e.message || e)); }
    }
    for (const cache of [_verdicts, _badgeRequests]) {
      for (const id of cache.keys()) if (!items.some((it) => it.id === id)) cache.delete(id);
    }
    return n;
  }

  function list() { return load().items; }
  function get(id) { return load().items.find((x) => x.id === id) || null; }

  /** The selected circuit's id: the façade's trackIdx when game.js handed it
   *  over (create), else the stored stable id. */
  function selectedId() {
    const t = _G && Number.isInteger(_G.trackIdx) ? Tracks.LIST[_G.trackIdx] : null;
    const id = t ? t.id : store.get("trackId", null);
    // Only a CUSTOM selection can move: the shipped 52 sit ahead of the tail.
    return typeof id === "string" && id.startsWith("custom-") ? id : null;
  }
  /** After the custom tail changed: put the selection back on `id` (or index
   *  0 when it is gone) and rewrite BOTH stored keys, so neither the façade
   *  nor a reload's positional fallback lands on whatever slid into its slot. */
  function reselect(id) {
    let idx = id ? Tracks.LIST.findIndex((t) => t.id === id) : -1;
    if (idx < 0) idx = 0;
    if (_G) _G.trackIdx = idx;
    if (Tracks.LIST[idx]) { store.set("trackId", Tracks.LIST[idx].id); store.set("track", idx); }
    return idx;
  }

  /** A circuit's time-trial board and recorded runs go with it: a stale pose or
   *  input ghost would otherwise haunt a different circuit that reuses the id's
   *  slot, or a replaced geometry it no longer fits. Each module is optional
   *  (the registry loads alone in a unit test) and a failed clear never blocks
   *  the save / delete. */
  const ghostModules = () => [typeof Ghost !== "undefined" ? Ghost : null, typeof InputGhost !== "undefined" ? InputGhost : null];
  const setPhoto = (id, still) => (still ? store.rawSet("trackPhoto." + id, still) : store.rawDel("trackPhoto." + id));
  function dropRuns(id) {
    try { if (/^custom-/.test(id)) setPhoto(id); } catch (_) { /* optional still */ }
    try { store.rawDel("ttlb." + id); } catch (_) { /* never had one */ }
    for (const M of ghostModules()) {
      try { if (M && typeof M.clear === "function") M.clear(id); } catch (e) { Log.warn("track", "customTracks: ghost not cleared for " + id + ": " + (e && e.message || e)); }
    }
  }

  /** The road is the same under a new content id (#16388 P3): its board, ghosts and picture move to it. A record's
   *  class names its circuit inside its own text, so the id is rewritten there too; the old
   *  copy goes once the new one is on disk. One that cannot be moved stays where it is and never blocks the
   *  save. clear() after a ghost store's write is what makes that module read the store again. */
  function moveRuns(from, to) {
    const rename = (v) => JSON.parse(JSON.stringify(v).split(from).join(to));
    const board = () => {
      if (store.refreshLaps) for (const id of [from, to]) store.refreshLaps("ttlb." + id);
      const b = store.get("ttlb." + from, null);
      if (b == null) return;
      const moved = store.get("ttlb." + to, null) == null ? store.write("ttlb." + to, rename(b)).durable
        : GameStore.ttBoard(from).every((lap) => GameStore.ttBoardAddResult(to, rename(lap)).durable);   // the same road was saved twice: one board holds both
      if (moved) store.rawDel("ttlb." + from);
    };
    const photo = () => { const still = store.raw("trackPhoto." + from); if (still && (store.raw("trackPhoto." + to) || setPhoto(to, still))) setPhoto(from); };
    const ghosts = (M, key, save) => {
      if (!M) return;
      if (M.flush) M.flush();   // a lap still waiting for an idle write
      if (store.refreshLaps) store.refreshLaps(key);   // another tab may have saved a lap
      const all = store.get(key, null) || {}, next = {}, mine = (k) => k === from || k.startsWith("v2:" + from + ":");
      if (!Object.keys(all).some(mine)) return;
      for (const k of Object.keys(all)) {
        const at = mine(k) ? rename(k) : k, g = mine(k) ? rename(all[k]) : all[k];
        if (!next[at] || (g && g.time < next[at].time)) next[at] = g;
      }
      if (save(next).durable) M.clear(from);
    };
    const [pose, tape] = ghostModules();
    for (const move of [board, photo, () => ghosts(pose, "ghost.v1", (v) => store.write("ghost.v1", v)), () => ghosts(tape, "inputGhost.v1", (v) => store.write("inputGhost.v1", v))]) {
      try { move(); } catch (e) { Log.warn("track", "customTracks: a record stayed with " + from + ": " + (e && e.message || e)); }
    }
  }
  /** The favourite star follows the circuit through any edit, a new road included. */
  function moveStar(from, to) {
    const favs = store.get("favTracks", null);
    if (Array.isArray(favs) && favs.includes(from)) store.set("favTracks", [...new Set(favs.map((id) => (id === from ? to : id)))]);
  }

  /** Save (new id = new entry; same content id = refresh the label).
   *  opts.replace: the id this design was opened from (the designer's EDIT) —
   *  a geometry change makes a new content id, and the edited circuit is
   *  REPLACED in place instead of gaining a duplicate per change. */
  function upsert(design, opts) {
    const it = sanitize(design);
    if (!it) return { ok: false, reason: "geometry" };
    const sel = selectedId();
    const items = load().items;
    const origin = opts && typeof opts.replace === "string" && opts.replace !== it.id ? items.findIndex((x) => x.id === opts.replace) : -1;
    const i = items.findIndex((x) => x.id === it.id);
    if (origin >= 0) pending.push({ from: opts.replace, to: it.id, road: roadOf(items[origin]) !== roadOf(it) });
    if (i >= 0) { it.created = items[i].created; items[i] = it; if (origin >= 0) items.splice(origin, 1); }
    else if (origin >= 0) { it.created = items[origin].created; items[origin] = it; }
    else { if (items.length >= LIMITS.items) return { ok: false, reason: "full", limit: LIMITS.items }; items.push(it); }
    it.updated = Date.now();
    const r = write(items);
    if (sync() >= 0 && sel) reselect(sel === (opts && opts.replace) ? it.id : sel);
    return { ok: true, id: it.id, replaced: origin >= 0 ? opts.replace : null, durable: !!(r && r.durable), reason: r && r.reason };
  }

  function remove(id) {
    const sel = selectedId();
    const items = load().items.filter((x) => x.id !== id);
    pending.push({ from: id, to: null, road: true });   // its picture, time-trial board and ghosts go with it
    const r = write(items);
    // Re-resolve by id: the tail re-syncs, so the removed circuit's index now
    // names its successor (or nothing) and every later custom slid down one.
    if (sync() >= 0 && sel) reselect(sel === id ? null : sel);
    return { ok: true, durable: !!(r && r.durable) };
  }

  const COLLECTION_FORMAT = "apex26.tracks";
  function exportCollection() { return { format: COLLECTION_FORMAT, v: 1, items: list() }; }
  /** Preflight the entire collection before one write. Existing content wins
   *  duplicates, including its label; a hash collision refuses the import.
   *  The optional validator adds full editor raceability checks to registry checks. */
  function importCollection(raw, validate) {
    if (!raw || raw.format !== COLLECTION_FORMAT || raw.v !== 1 || !Array.isArray(raw.items)) return { ok: false, reason: "format" };
    if (raw.items.length > LIMITS.items) return { ok: false, reason: "full", limit: LIMITS.items };
    const items = list(), known = new Map(items.map((it) => [it.id, it]));
    let added = 0, skipped = 0;
    for (const [index, row] of raw.items.entries()) {
      let it;
      try {
        it = sanitize(row);
        // Bound engine work before validation, even with hostile coordinates.
        if (!it || loopLength(it.pts) > LIMITS.loopMax || (validate && !validate(it).ok)) return { ok: false, reason: "invalid", index };
        TrackDef.fromRaw(toRaw(it));
      } catch (_) { return { ok: false, reason: "invalid", index }; }
      const existing = known.get(it.id);
      if (existing) {
        if (canonical(existing) !== canonical(it)) return { ok: false, reason: "collision", index };
        skipped++; continue;
      }
      known.set(it.id, it); items.push(it); added++;
    }
    if (items.length > LIMITS.items) return { ok: false, reason: "full", limit: LIMITS.items, needed: items.length };
    return commitCollection(items, added, skipped);
  }

  function commitCollection(items, added, skipped) {
    const receipt = { ok: true, added, skipped, durable: true };
    if (!added) {
      if (!skipped || !store.failedKeys().some((f) => f.key === KEY)) return receipt;
      // A duplicate in GameStore's session cache may still be absent on disk.
      receipt.retried = true;
    }
    const selected = added && selectedId(), result = write(items);
    if (!result || !result.ok) return { ok: false, reason: "write" };
    if (added && sync() >= 0 && selected) reselect(selected);
    receipt.durable = !!result.durable;
    return receipt;
  }

  // Prepared imports own private sanitized data. UI summaries are inspectable
  // but cannot edit the eventual write. An exact library snapshot catches local
  // and cross-tab changes without invalidating on unrelated settings writes.
  const collectionPlans = new WeakMap();
  const collectionRevision = () => JSON.stringify(store.get(KEY, null));
  async function preflightCollection(raw, validate, options) {
    const opt = options || {}, valid = () => !opt.valid || opt.valid();
    const records = [], summary = { ok: false, added: 0, skipped: 0, records };
    if (!raw || raw.format !== COLLECTION_FORMAT || raw.v !== 1 || !Array.isArray(raw.items)) return Object.assign(summary, { reason: "format" });
    if (raw.items.length > LIMITS.items) return Object.assign(summary, { reason: "full" });
    // Snapshot input too: a caller mutating its file object during a yielded
    // preflight must not silently change what the review screen approves.
    const incoming = JSON.parse(JSON.stringify(raw.items)), revision = collectionRevision();
    const items = list(), known = new Map(items.map((it) => [it.id, it]));
    const pause = opt.yieldTask || (() => new Promise((resolve) => setTimeout(resolve, 0)));
    for (const [index, row] of incoming.entries()) {
      if (!valid()) return Object.assign(summary, { reason: "canceled" });
      await pause();
      if (!valid()) return Object.assign(summary, { reason: "canceled" });
      let it, reason = null;
      try {
        it = sanitize(row);
        if (!it || loopLength(it.pts) > LIMITS.loopMax || (validate && !validate(it).ok)) reason = "invalid";
        else TrackDef.fromRaw(toRaw(it));
      } catch (_) { reason = "invalid"; }
      const existing = it && known.get(it.id);
      if (!reason && existing && canonical(existing) !== canonical(it)) reason = "collision";
      const status = reason ? "error" : existing ? "duplicate" : "add";
      records.push({ index, name: it ? it.name : sanitizeName(row && row.name), status, reason });
      if (!reason) {
        if (existing) summary.skipped++;
        else { known.set(it.id, it); items.push(it); summary.added++; }
      }
      if (opt.onProgress) opt.onProgress({ done: index + 1, total: incoming.length, added: summary.added, skipped: summary.skipped, records: records.map((r) => Object.assign({}, r)) });
    }
    if (!valid()) return Object.assign(summary, { reason: "canceled" });
    const bad = records.find((r) => r.status === "error");
    if (bad) return Object.assign(summary, { reason: bad.reason, index: bad.index });
    if (items.length > LIMITS.items) return Object.assign(summary, { reason: "full" });
    if (revision !== collectionRevision()) return Object.assign(summary, { reason: "changed" });
    summary.ok = true;
    collectionPlans.set(summary, { items, revision, added: summary.added, skipped: summary.skipped });
    return summary;
  }
  function cancelCollectionPreflight(plan) { if (plan) collectionPlans.delete(plan); }
  function commitCollectionPreflight(plan) {
    const prepared = collectionPlans.get(plan);
    if (!prepared) return { ok: false, reason: "canceled" };
    collectionPlans.delete(plan);   // one explicit approval can write at most once
    if (prepared.revision !== collectionRevision()) return { ok: false, reason: "changed" };
    return commitCollection(prepared.items, prepared.added, prepared.skipped);
  }

  /** Make a custom circuit the current selection (what the picker click does). */
  function select(id) {
    const idx = Tracks.LIST.findIndex((t) => t.id === id);
    if (idx < 0) return -1;
    store.set("trackId", id); store.set("track", idx);
    return idx;
  }

  // Both draft writers answer whether the change is on disk; false = this visit only (#15804).
  function draft() { return store.get(DRAFT_KEY, null); }
  function setDraft(d) { return (d == null ? store.rawDel(DRAFT_KEY) : store.set(DRAFT_KEY, d)) !== false; }
  function draftPrev() { return store.get(DRAFT_PREV_KEY, null); }
  function setDraftPrev(d) { return (d == null ? store.rawDel(DRAFT_PREV_KEY) : store.set(DRAFT_PREV_KEY, d)) !== false; }

  /** game.js hands the façade + the lazy loader; the designer screen (PR4) and
   *  the #track= share link (PR5) hang off this. Idempotent, DOM-optional. */
  // _editorFailed: the last bundle load failed. badge() (a picker repaint) does not
  // retry until a load succeeds (the door's tap, a share link); #11666 E2.
  let _editorLoad = null, _editorFailed = false, _G = null, _hooks = null, _doorFail = (_failed) => {};
  const racing = () => typeof UiLayers !== "undefined" && !!UiLayers.inRace && UiLayers.inRace();
  const say = (msg) => !!(_G && typeof _G.announce === "function") && _G.announce(msg, 5, "info") !== false;
  // Files that evaluated on an earlier (failed) attempt: each opens with a
  // script-level `const`, so re-injecting one on the retry tap threw "already
  // declared" and raised the red error overlay over the designer.
  const _editorLoaded = new Set();
  function ensureEditor() {
    if (_editorLoad) return _editorLoad;
    const files = typeof ApexRoster !== "undefined" && ApexRoster.LAZY_EDITOR, edges = (typeof ApexRoster !== "undefined" && ApexRoster.LAZY_EDITOR_EDGES) || [];
    if (!files || !_hooks || typeof _hooks.load !== "function") { Log.warn("track", "track designer bundle is not in this build"); return Promise.resolve(false); }
    _editorLoad = _hooks.load(files, edges, { strict: true, loaded: _editorLoaded }).then((ok) => {
      if (!ok) { _editorLoad = null; _editorFailed = true; Log.warn("track", "the track designer bundle did not load"); return false; }
      _editorFailed = false;
      _doorFail(false);   // loaded by any route (picker, share link): the title door is not broken
      if (typeof TrackDesigner !== "undefined" && TrackDesigner.init) TrackDesigner.init(_G, { custom: CustomTracks });
      return true;
    }).catch((e) => { _editorLoad = null; _editorFailed = true; throw e; });   // a load rejection or an init throw: retry next call (#11791 A1)
    return _editorLoad;
  }
  // STALE DESIGNS (#5048): today's verdict (first RED message or null) by content id.
  const _staleTold = new Set();
  const later = (fn, ms) => { if (typeof setTimeout === "function") setTimeout(fn, ms); else fn(); };
  let _judging = null, _sweepFailed = false;
  const unjudged = () => load().items.filter((it) => !_verdicts.has(it.id));
  function stale(id) { return _verdicts.get(id) || null; }
  /** Resolves the count judged, -1 when the validator did not load. */
  function judgeStored() {
    if (_judging) return _judging;
    if (!unjudged().length) return Promise.resolve(0);
    const run = _judging = ensureEditor().then(async (ok) => {
      if (!ok || typeof TrackValidate === "undefined") return -1;
      let n = 0;
      // One store read per pass (#11799 E1)
      for (let pass = unjudged(); pass.length && !racing(); pass = unjudged()) {
        for (const it of pass) {
          if (racing()) break;
          if (_verdicts.has(it.id)) continue;
          let red;
          try { const v = TrackValidate.check(it), bad = v.issues.find((i) => i.level === "red"); red = v.ok ? null : (bad && bad.msg) || "This loop cannot be built"; }
          catch (e) { red = "This loop cannot be checked: " + (e && e.message || e); }
          _verdicts.set(it.id, red);
          n++;
          await new Promise((r) => later(r, 0));
        }
      }
      return n;
    }).catch((e) => { Log.warn("track", "stored designs not re-checked: " + (e && e.message || e)); return -1; })
      .finally(() => { if (_judging === run) _judging = null; });
    return run;
  }
  function tellStale(id) {
    id = id || selectedId();
    if (!id || !stale(id) || _staleTold.has(id) || racing()) return false;
    const def = Tracks.LIST.find((t) => t.id === id);
    if (!say(String(def && def.name || "THIS CIRCUIT").toUpperCase() + " BREAKS TODAY'S TRACK RULES — FIX IT IN TRACK DESIGNER")) return false;
    Log.warn("track", "stored design " + id + " fails today's rules: " + stale(id));
    _staleTold.add(id);
    return true;
  }
  function badge(id, again) {
    const why = stale(id);
    if (why || _verdicts.has(id) || _badgeRequests.has(id) || racing() || _editorFailed) return why;
    const request = {};
    _badgeRequests.set(id, request);
    judgeStored().then(() => {
      if (_badgeRequests.get(id) !== request) return; // removed or restored during validation
      _badgeRequests.delete(id);
      if (stale(id) && !racing()) {
        tellStale(id);
        if (again) again();
      }
    });
    return null;
  }
  function staleSweep() {
    const resident = typeof TrackValidate !== "undefined";
    if (racing() || !(resident || (selectedId() && !_sweepFailed))) return Promise.resolve(false);
    return new Promise((res) => { if (typeof requestIdleCallback === "function") requestIdleCallback(() => res(), { timeout: 4000 }); else later(res, 800); })
      .then(() => judgeStored()).then((n) => { _sweepFailed = n === -1; return tellStale(); }).catch(() => false);
  }
  // TEST HERE's way back (TrackDesigner.testHere): { id, sel, span, s } of the
  // design the test drive left from. MEMORY ONLY, never localStorage — a reload
  // must not reopen the designer over the title screen.
  // _retLost: a return whose designer load failed (#11666 E1). Only the next
  // consumeTrackHash() takes it; afterStart() never places a start on it.
  let _ret = null, _retLost = null;
  /** Arm the return the next consumeTrackHash() outside a race takes (quitToMenu calls it). */
  function armReturn(r) { _ret = r && typeof r === "object" ? r : null; _retLost = null; }
  /** A start just reached its countdown (game.js startRace): while a test drive's return is armed, every start
   *  — TRY AGAIN, the pause RESTART — goes back onto the test point, not the grid line. */
  function afterStart() {
    if (_ret && typeof TrackDesigner !== "undefined" && TrackDesigner.placeTest) TrackDesigner.placeTest(_ret);
  }
  /** A #track=<APXT1 code> link (TrackCodec.shareUrl): load the designer and
   *  open the shared design in it, then strip the fragment so a reload does not
   *  re-open it. Mid-race it waits, fragment intact, for the menu (game.js
   *  re-reads it on quit, as it does the #ghost= link). Resolves true when a
   *  design opened, false when the link was refused or absent, null when deferred. */
  let hashGeneration = 0, _lostLink = null;
  // The bundle did not load: strip the link, say so once; the door retries (#5048).
  function loseLink(hash) {
    _lostLink = hash;
    const rest = hash.replace(/^#/, "").split("&").filter((p) => p && !p.startsWith("track="));
    try { history.replaceState(history.state, "", location.pathname + location.search + (rest.length ? "#" + rest.join("&") : "")); } catch (_) { /* a sandboxed page */ }
    say("TRACK LINK DID NOT LOAD — TAP TRACK DESIGNER TO RETRY");
  }
  function consumeTrackHash() {
    const generation = ++hashGeneration;
    // An armed test-drive return goes first: mid-race it waits (kept armed),
    // else it is taken once and the designer reopens on the same point.
    if (_ret || _retLost) {
      if (racing()) return Promise.resolve(null);
      const lost = !_ret, r = _ret || _retLost; _ret = _retLost = null;
      const keep = () => { if (!_ret && !_retLost) _retLost = r; };
      return ensureEditor().then((ok) => {
        // Mid-race after the await: re-arm and wait; do not open the designer.
        if (racing()) {
          if (lost) keep(); else _ret = r;
          return null;
        }
        // The bundle did not load: keep the return for the next try, off the start path (#11666 E1).
        if (!ok || typeof TrackDesigner === "undefined") { keep(); return false; }
        Log.info("track", "back from the test drive on " + r.id);
        TrackDesigner.open({ resume: r });
        return true;
      }).catch((e) => { keep(); Log.warn("track", "test drive return failed: " + (e && e.message || e)); return false; });
    }
    const hash = typeof location !== "undefined" ? String(location.hash || "") : "";
    if (!/[#&]track=/.test(hash)) { staleSweep(); return Promise.resolve(false); }
    if (racing()) { Log.info("track", "share link deferred: racing"); return Promise.resolve(null); }
    return ensureEditor().then(async (ok) => {
      if (!ok || typeof TrackCodec === "undefined" || typeof TrackDesigner === "undefined") {
        if (generation === hashGeneration && location.hash === hash && !racing()) loseLink(hash);
        return false;
      }
      // A malformed fragment (`%E0%A4%A`) must not throw: the strip below would never run.
      let code = null;
      try { code = TrackCodec.fromHash(hash); } catch (_) { code = null; }
      const r = code ? await TrackCodec.decode(code) : { ok: false, reason: "malformed" };
      // A race that started while we awaited keeps the fragment (the pre-await gate).
      if (racing()) {
        Log.info("track", "share link deferred: racing after decode");
        return null;
      }
      if (generation !== hashGeneration || location.hash !== hash) return false;
      try { history.replaceState(history.state, "", location.pathname + location.search + TrackCodec.withoutTrack(hash)); } catch (_) { /* a sandboxed page */ }
      if (!r.ok) { Log.warn("track", "share link refused: " + r.reason); say("THAT TRACK LINK IS INCOMPLETE OR CORRUPT"); return false; }
      Log.info("track", "share link opened " + r.id);
      TrackDesigner.open({ design: r.design, shared: true });
      return true;
    }).catch((e) => {
      if (generation !== hashGeneration || location.hash !== hash) return false;
      Log.warn("track", "share link failed: " + (e && e.message || e));
      if (!racing()) loseLink(hash);
      return false;
    });
  }
  function create(G, hooks) {
    _G = G; _hooks = hooks || {};
    // The TRACK DESIGNER title door is handed in as an element (game.js `$()`),
    // not looked up by id here: the shell gains it with the screen (PR4), and
    // the shell-id guard holds every literal lookup to an id that exists.
    const door = _hooks.door || null;
    let doorGeneration = 0, doorRest = null;
    // A failed load is told on the door itself (#16203 U1): the race card #announce is painted
    // under #overlay, and a saved cinematic camera drops its "info" lines. The label is the
    // button's own text node, so no sheet is needed (editor.css is not applied on the title).
    const doorFail = _doorFail = (failed) => {
      const text = door && door.childNodes && Array.from(door.childNodes).find((n) => n.nodeType === 3 && n.nodeValue.trim());
      if (!text || failed === !!doorRest) return;
      if (failed) {
        doorRest = [text.nodeValue, door.getAttribute("aria-label")];
        text.nodeValue = "COULD NOT OPEN — TAP TO RETRY";
        door.setAttribute("aria-label", "Track designer could not open. Tap to retry.");
        LiveRegion.say("Track designer could not open. Tap to retry.", "hud");
      } else {
        text.nodeValue = doorRest[0];
        door.setAttribute("aria-label", doorRest[1]);
        doorRest = null;
      }
    };
    if (door) door.onclick = () => {
      if (G.soundOn && typeof GameAudio !== "undefined") GameAudio.uiSelect();
      doorFail(false);
      const generation = ++doorGeneration;
      const layers = typeof UiLayers !== "undefined" ? UiLayers : null;
      const owner = layers && layers.top ? layers.top() : null;
      let cancelled = false;
      // Loading is only preparation: another navigation owns the next screen.
      // Remember an intervening click even if that screen closes before load.
      const current = () => !cancelled && generation === doorGeneration
        && !(layers && ((layers.inRace && layers.inRace()) || (layers.top && layers.top() !== owner)));
      const cancel = (event) => {
        if (event.type === "keydown" ? event.key === "Escape" : event.target !== door && !(door.contains && door.contains(event.target))) cancelled = true;
      };
      const doc = typeof document !== "undefined" ? document : null;
      if (doc && doc.addEventListener) {
        doc.addEventListener("click", cancel, true);
        doc.addEventListener("keydown", cancel, true);
      }
      return ensureEditor().then((ok) => {
        if (!current()) return;
        if (!ok || typeof TrackDesigner === "undefined") { doorFail(true); return; }
        if (_lostLink && !/[#&]track=/.test(String(location.hash || ""))) {
          const rest = String(location.hash || "").replace(/^#/, ""), link = _lostLink.replace(/^#/, "").split("&").filter((p) => p.startsWith("track="))[0];
          _lostLink = null;
          try { history.replaceState(history.state, "", location.pathname + location.search + "#" + (rest ? rest + "&" : "") + link); } catch (_) { /* a sandboxed page */ }
          return consumeTrackHash().then((opened) => { if (opened === false) TrackDesigner.open(); });
        }
        TrackDesigner.open();
      }).catch((e) => { if (current()) doorFail(true); Log.warn("track", "the track designer did not open: " + (e && e.message || e)); }).finally(() => {
        if (doc && doc.removeEventListener) {
          doc.removeEventListener("click", cancel, true);
          doc.removeEventListener("keydown", cancel, true);
        }
      });
    };
    if (typeof window !== "undefined" && window.addEventListener) { consumeTrackHash(); window.addEventListener("hashchange", consumeTrackHash); }
    return { ensureEditor, consumeTrackHash };
  }

  sync();   // at EVAL: before game.js resolves the stored trackId

  return { COLLECTION_FORMAT, exportCollection, importCollection, preflightCollection, commitCollectionPreflight, cancelCollectionPreflight, LIMITS, q, KERB_STYLES, stale, badge, judgeStored, tellStale, sanitize, heldCount, sanitizeName, sanitizeCountry, sanitizeHeights, canonical, toRaw, arcToIndexFrac, sync, list, get, upsert, remove, select, draft, setDraft, draftPrev, setDraftPrev, ensureEditor, consumeTrackHash, create, armReturn, afterStart };
})();
Object.freeze(CustomTracks);
