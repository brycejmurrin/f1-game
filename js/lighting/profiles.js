/* Apex 26 — LIGHTING PROFILE STORE (LightStore.create(G)): the resolution and
   persistence half of the lighting tuner. js/lighting/knobs.js owns the
   registry (TUNE_DEFS + the live LT object); this file layers shipped
   LightPresets (global, shared condition, then per-track), the "*|<tod>"
   conditional layer, and the player's own overrides (global then
   per-condition) over each knob's default into LT, and persists only the
   deltas from default to localStorage (apex26.lightTune).
   js/lighting/tuner-panel.js and __apex.lightTune / lightCopy are the only
   callers of set() / copyToTracks() / restore(). */
"use strict";
const LightStore = (() => {
  // THE profile key, "<track>|<tod>|<weather>" (#7927 m7c): key(), garageLamps()
  // and copyToTracks() all build it here. tod "default" is the circuit's own
  // (night ? "night" : "day"); a STORM resolves (and tunes) the RAIN profile: it is
  // rain with Atmosphere's storm effects and an optional shipped colour grade.
  function profileKey(id, tod, night, w) {
    if (tod === "default") tod = night ? "night" : "day";
    return `${id}|${tod}|${w === "storm" ? "rain" : w}`;
  }
  function create(G) {
    Log.info("game", "LightStore.create");
    const { TUNE_DEFS, LT } = LightTune;
    const DEF = new Map(TUNE_DEFS.map((d) => [d.id, d]));
    const { store, clamp } = G;

    const APPLY_RACE_IDS = new Set(["sunTemp", "sunElev", "sunAzim", "cloudCover",
      "moonBright", "cityGlowMul", "cityGlowTint", "ambTemp", "ambBalance",
      "skyColorSat", "fogColorSat",
      // These five's ONLY consumer is inside applyRaceSettings() (game.js _nightAmbientBand, atmosphere.js): left out,
      // dragging them stored a value and changed nothing until another slider re-ran it. A knob consumed there goes here too.
      "nightAmbLift", "cityGlowWarm", "weatherSunMute", "overcastFogMul", "fogWxMul"]);

    let profiles = {};
    // Only the live renderer resolves these temporary layers. Copy, export,
    // persist and garage previews always read the player's tuner profiles.
    let photo = null, look = null;
    {
      const saved = store.get("lightTune", null);
      if (saved && typeof saved === "object") {
        const vals = Object.values(saved);
        // Legacy flat format was {id:number}. Current format nests {key:{id:number}}.
        if (vals.length && vals.every((v) => typeof v === "number")) profiles = { "*": saved };
        else {
          // Only plain objects of finite numbers: an imported settings file
          // passes typeof checks, and a string profile made the next knob
          // move throw (`id in "x"` inside put()).
          for (const [k, prof] of Object.entries(saved)) {
            if (!prof || typeof prof !== "object" || Array.isArray(prof)) continue;
            const clean = {};
            for (const [id, v] of Object.entries(prof)) if (typeof v === "number" && isFinite(v)) clean[id] = v;
            if (Object.keys(clean).length) profiles[k] = clean;
          }
        }
      }
    }
    // The page asks for the lights before any profile is applied: seed the stored choice (#15115).
    if (typeof profiles["*"]?.festive === "number") LT.festive = clamp(profiles["*"].festive, 0, 2);

    function key() {
      const track = G.track;
      if (!track || !track.def) return null;
      return profileKey(track.def.id, G.raceTimeOfDay, track.def.night, G.raceWeather);
    }

    // WEATHER DOES NOT MOVE THE SUN. The sun's direction is keyed by track x
    // time of day only: every weather resolves sunElev/sunAzim from the
    // "<track>|<tod>|dry" profile (shipped and player alike), and the tuner
    // writes them there whatever the weather on screen. Until 2026-10-04 each
    // weather carried its own offsets (paul_ricard dawn swung 144.5 degrees
    // dry->wet), so a weather-arc stage flip swung the shadows mid-race; the
    // weather's look is its tint (sunTemp, keyMul, weatherSunMute), which the
    // arc cross-fades (js/lighting/atmosphere.js).
    const TOD_KEYED = new Set(["sunElev", "sunAzim"]);
    // FESTIVE LIGHTS is one choice for every circuit (#15115): the player "*" slot, whatever is on screen.
    function keyFor(id, k) {
      if (id === "festive") return "*";
      return k && TOD_KEYED.has(id) ? k.slice(0, k.lastIndexOf("|")) + "|dry" : k;
    }

    // A save from before that change still holds sun edits under the weather's
    // own key ("monza|dawn|wet"), where the resolver no longer looks: dead, yet
    // counted by tuned() and re-exported by persist(). Move each to its "|dry"
    // slot when that is unambiguous (the slot lacks the id and every weather of
    // that track x time agrees on the value); otherwise drop it. Persist once.
    {
      const moved = new Map();   // "<dry key>\u0000<id>" -> value, or NaN on disagreement
      let changed = 0;
      for (const k of Object.keys(profiles)) {
        const parts = k.split("|");
        if (parts.length !== 3 || parts[2] === "dry") continue;
        for (const id of TOD_KEYED) {
          if (!(id in profiles[k])) continue;
          const dk = keyFor(id, k), mk = dk + "\u0000" + id, v = profiles[k][id];
          if (!(profiles[dk] && id in profiles[dk])) moved.set(mk, moved.has(mk) && moved.get(mk) !== v ? NaN : v);
          delete profiles[k][id]; changed++;
        }
        if (!Object.keys(profiles[k]).length) delete profiles[k];
      }
      for (const [mk, v] of moved) {
        if (Number.isNaN(v)) continue;
        const [dk, id] = mk.split("\u0000");
        (profiles[dk] || (profiles[dk] = {}))[id] = v;
      }
      if (changed) {
        Log.info("game", "LightStore: moved " + [...moved.values()].filter((v) => !Number.isNaN(v)).length +
          " of " + changed + " legacy per-weather sun edits to the |dry slot");
        store.set("lightTune", profiles);
      }
    }

    // Conditional shipped layer: LightPresets["*|<tod>"] (e.g. "*|night"),
    // keyed by time of day alone. Resolution order for most knobs: global "*",
    // shared "*|<tod>|<wx>", per-track "<id>|<tod>|<wx>", then this cond layer,
    // then player "*", then player per-condition. perChunkLights alone breaks
    // step four when the per-track profile pins it: condLayer may raise the value
    // but never lower a track-authored pin (Math.max(trackPin, condValue));
    // unpinned tracks take condLayer. Player layers still come last and win.
    // No capability or device gate: every backend (GLX, TLX, WGX) binds per-chunk
    // lamps, and what bounds the cost lives where the cost is — the resolved gate
    // in game.js sheds on the governor's measured tier and the crash floor.
    // Every key carries its resolved time of day, so the layer is read off k alone.
    const condLayer = (F, k) => k && F?.["*|" + k.split("|")[1]];

    // Shared condition stamp: LightPresets["*|<tod>|<wx>"] (e.g. "*|dawn|dry").
    // Sits between the global "*" baseline and the per-track key so one fleet
    // look can land without 52 identical pins — a track profile still wins.
    function sharedCond(F, k) {
      if (!F || !k) return null;
      const i = k.indexOf("|");
      if (i < 0) return null;
      return F["*" + k.slice(i)] || null;
    }

    function pin(row, id) {
      const v = row?.[id];
      return typeof v === "number" ? v : undefined;
    }

    // The SHIPPED value of one knob at key k (already keyFor()-mapped): the
    // presets' layers over the knob default, before any player layer. A knob's
    // `shippedMax` (knobs.js: carEnvCube on phones) caps what a preset may stamp
    // there; the player's own layers may still exceed it.
    function shippedAt(k, d, wx = G.raceWeather) {
      const F = window.LightPresets, id = d.id;
      const track = pin(F?.[k], id), time = pin(condLayer(F, k), id);
      // A storm borrows rain's save slot. Its optional colour grade only
      // overrides shipped defaults, so tuner and photo edits still win.
      const storm = wx === "storm" && k?.endsWith("|rain")
        ? F?.[k.slice(0, -4) + "storm"] : null;
      let v = time ?? pin(storm, id) ?? track ?? pin(sharedCond(F, k), id) ?? pin(F?.["*"], id) ?? d.def;
      if (id === "perChunkLights" && track != null) v = Math.max(v, track);
      if (typeof d.shippedMax === "number") v = Math.min(v, d.shippedMax);
      return v;
    }

    // wx "rain" gives the save SLOT's value, without a live storm's grade (reset, isMask).
    const shipVal = (k, d, wx) => clamp(shippedAt(k, d, wx), d.min, d.max);
    function base(k, d) {
      const globalValue = profiles["*"]?.[d.id];
      return typeof globalValue === "number" ? clamp(globalValue, d.min, d.max) : shipVal(keyFor(d.id, k), d);
    }

    // The live condition's shipped value of `id` (clamped), without the player's
    // layers — what Atmosphere divides out of a band-clamped fog density so the
    // player's FOG DENSITY scale survives every re-apply and a reload.
    function shipped(id) {
      const d = DEF.get(id);
      if (!d) return undefined;
      return shipVal(keyFor(id, key()), d);
    }

    function put(prof, k, d, v) {
      v = clamp(v, d.min, d.max);
      if (v === base(k, d)) {
        if (!(d.id in prof)) return false;
        delete prof[d.id]; return true;
      }
      if (prof[d.id] === v) return false;
      prof[d.id] = v; return true;
    }

    // Once per call, however many knobs moved. The order of the last two only
    // matters if a reinitRain knob ever joins APPLY_RACE_IDS (none does).
    function liveEffects(rebuilt, reapply, reinit, fromApplyRace) {
      const track = G.track;
      if (rebuilt && track) { track._lights = null; track._alwaysLights = null; }
      if (reapply && !fromApplyRace && track && (photo || (G.state !== "menu" && G.state !== "select")))
        G.applyRaceSettings();
      if (reinit && (G.viewRainfall ? G.viewRainfall() > 0.01 : G.wxArc.isWetRoad())) G.wxArc.seedDrizzle();
    }

    // opts.holdRebuild (the arc's blended re-apply, atmosphere.js) leaves the
    // `rebuild` knobs and the bake inputs (LampBake.forTrack keys on lampNearClamp;
    // lampBake / tailLightEmit gate it) live, so a mid-race flip never nulls
    // track._lights; opts.heldOnly lands just those at the fade's end (#5990).
    const BAKE_IDS = new Set(["lampNearClamp", "lampBake", "tailLightEmit"]);
    const held = (d) => !!d.rebuild || BAKE_IDS.has(d.id);
    function valueAt(k, d, rows = profiles) {
      const kk = keyFor(d.id, k);
      let v = shippedAt(kk, d);
      if (typeof rows["*"]?.[d.id] === "number") v = rows["*"][d.id];
      if (typeof rows[kk]?.[d.id] === "number") v = rows[kk][d.id];
      return clamp(v, d.min, d.max);
    }

    // Photo mode starts from the shipped look, not the player's saves, except where a
    // save is a performance choice: perChunkLights holds it until edited in the photo.
    const photoRows = (k, id) => id === "perChunkLights" && !(id in (photo[k] || {})) ? profiles : photo;

    const lampKnobs = TUNE_DEFS.filter(d => d.id === "lampLevel" || d.id === "poolEnergy");
    function garageLamps(selection, out) {
      const k = profileKey(selection.trackId, selection.tod, selection.night, selection.weather);
      for (const d of lampKnobs) out[d.id] = valueAt(k, d);
      return out;
    }

    function apply(fromApplyRace, opts) {
      if (Log.enabled("game", Log.DEBUG)) Log.debug("game", "LightStore.apply");
      const k = key();
      const hold = !!(opts && opts.holdRebuild), only = !!(opts && opts.heldOnly);
      let rebuilt = false, reapply = false, reinit = false;
      for (const d of TUNE_DEFS) {
        if (hold && held(d)) continue;
        if (only && !held(d)) continue;
        // Festive geometry is baked on track load and has no photo preview.
        const v = photo && d.id !== "festive" ? valueAt(k, d, photoRows(k, d.id)) : look?.[d.id] ?? valueAt(k, d);
        if (LT[d.id] === v) continue;
        LT[d.id] = v;
        if (d.rebuild) rebuilt = true;
        if (d.reinitRain) reinit = true;
        if (APPLY_RACE_IDS.has(d.id)) reapply = true;
      }
      liveEffects(rebuilt, reapply, reinit, fromApplyRace);
    }

    function beginPhoto() {
      photo = {};
      try { apply(); } catch (err) { photo = null; apply(); throw err; }
    }
    function endPhoto() {
      if (!photo) return;
      photo = null;
      apply();
      if (G.track && (G.state === "menu" || G.state === "select")) G.applyRaceSettings();
    }
    function resetPhoto() { if (photo) { photo = {}; apply(); } }
    function photoDirty() { return !!photo && Object.keys(photo).length > 0; }
    function setLook(id, v) {
      const d = DEF.get(id);
      if (!d || !Number.isFinite(v)) return;
      v = clamp(v, d.min, d.max);
      (look ||= {})[id] = v;
      if (photo || LT[id] === v) return;
      LT[id] = v;
      liveEffects(!!d.rebuild, APPLY_RACE_IDS.has(id), !!d.reinitRain, false);
    }
    function clearLook() { look = null; if (!photo) apply(); }
    function setPhoto(id, v) {
      const d = DEF.get(id), k = keyFor(id, key());
      if (!photo || !d || !k || id === "festive" || !Number.isFinite(v)) return false;
      v = clamp(v, d.min, d.max);
      const row = photo[k] ||= {};
      delete row[id];
      if (v !== valueAt(k, d, photoRows(k, id))) row[id] = v;
      if (!Object.keys(row).length) delete photo[k];
      if (LT[id] !== v) {
        LT[id] = v;
        liveEffects(!!d.rebuild, APPLY_RACE_IDS.has(id), !!d.reinitRain, false);
      }
      return true;
    }

    function set(id, v) {
      const d = DEF.get(id);
      if (!d || typeof v !== "number" || !isFinite(v)) return false;
      v = clamp(v, d.min, d.max);
      // Skip liveEffects when the live value did not move: a no-op slider tick
      // (or a panel re-write of the current number) used to re-run
      // applyRaceSettings / null track._lights / re-seed rain every time —
      // lighting applied twice for one setting.
      const changed = !photo && LT[id] !== v;
      if (look) delete look[id];
      if (!photo) LT[id] = v;
      const k = keyFor(id, key());
      if (k) {
        const prof = profiles[k] || (profiles[k] = {});
        // put() drops a value equal to base(), and a "*" value IS its own base: write that slot directly.
        if (id !== "festive") put(prof, k, d, v);
        else { if (v === d.def) delete prof[id]; else prof[id] = v; if (changed && G.track) G.track.festiveStale = true; }
        if (!Object.keys(prof).length) delete profiles[k];
      }
      if (changed) liveEffects(!!d.rebuild, APPLY_RACE_IDS.has(id), !!d.reinitRain, false);
      return true;
    }

    // The tuner edits ONE (track, time, weather) profile at a time. That is right
    // for dialling a circuit in and wrong for the other thing people do with it:
    // settle a look for "dusk in the wet" and want it on all 40 circuits. By hand
    // that is 39 more tuning sessions, so it is one action here — in two flavours,
    // because "copy my settings" means two different things:
    //
    //   "edits" — copy only THIS profile's stored overrides (the knobs that
    //             differ from what this condition resolves to on its own),
    //             MERGED over each target's own overrides. Every other track
    //             keeps its shipped character for the knobs you never touched.
    //   "look"  — copy every LIVE value, so each track at that time and weather
    //             resolves identically to this one. It overrides the per-track
    //             presets in js/lighting/presets.js by design; that is the only thing
    //             "make them all look like this" can mean.
    //
    // Both write through put(), so a copy stores an entry only where the target
    // would not have resolved there anyway: "look" does not stamp 40 copies of
    // the defaults into localStorage, and a knob sitting at its default is still
    // written explicitly where a file preset would otherwise win.
    //
    // "look" copies the source key's settled profile (valueAt), never live LT, which
    // holds blended values while the weather arc fades. Only OTHER tracks are
    // touched, and only at the source's own time+weather —
    // the live LT values therefore cannot change, which is why nothing here
    // re-applies or invalidates anything. The caller persists (the panel and
    // __apex.lightCopy both do), and hands `undo` back to restore() to revert.
    function copyToTracks(mode) {
      const src = key();
      if (!src) return { ok: false, error: "no-track", tracks: 0, changed: 0 };
      const [srcId, tod, weather] = src.split("|");
      mode = mode === "look" ? "look" : "edits";
      // Driven off TUNE_DEFS in both modes, so a stored id the registry no longer
      // has is left behind rather than copied onto every other circuit's profile.
      const from = [];
      for (const d of TUNE_DEFS) {
        if (d.id === "festive") continue;   // one global choice: never fanned out (every target is the same "*" slot)
        const k = keyFor(d.id, src);
        // "look": settled profile, not blended LT
        const v = mode === "look" ? valueAt(src, d) : profiles[k]?.[d.id];
        if (Number.isFinite(v) && (mode === "look" || !isMask(k, d.id))) from.push([d, v]);
      }
      if (!from.length) return { ok: false, error: "no-edits", mode, key: src, tod, weather, tracks: 0, changed: 0 };
      const out = { ok: true, mode, key: src, tod, weather, knobs: from.length, tracks: 0, changed: 0, undo: {} };
      const list = (typeof Tracks !== "undefined" && Tracks.LIST) || [];
      for (const t of list) {
        if (!t || !t.id || t.id === srcId) continue;
        const k = profileKey(t.id, tod, 0, weather);
        // A sun knob lands on the target's "|dry" profile (keyFor), which may be
        // a second key — snapshot each key once, before the first write.
        for (const [d, v] of from) {
          const kk = keyFor(d.id, k);
          if (!(kk in out.undo)) out.undo[kk] = profiles[kk] ? Object.assign({}, profiles[kk]) : null;
          const prof = profiles[kk] || (profiles[kk] = {});
          if (put(prof, k, d, v)) out.changed++;
          if (!Object.keys(prof).length) delete profiles[kk];
        }
        out.tracks++;
      }
      return out;
    }

    // Put back exactly what copyToTracks() found — a null entry means the target
    // had no local profile at all, so the key goes away rather than to {}.
    // Re-applies, because a snapshot is allowed to name the live condition even
    // though the copy that produced it never does.
    // #7092: undo may come from __apex.lightCopy(obj); validate it whole before any write.
    const validUndo = (u) => !Array.isArray(u) && Object.keys(u).every((k) => {
      const p = u[k];
      return k !== "__proto__" && (p === null || (typeof p === "object" && !Array.isArray(p) && Object.values(p).every(Number.isFinite)));
    });
    function restore(undo) {
      if (!undo || typeof undo !== "object" || !validUndo(undo)) return false;
      for (const k of Object.keys(undo)) {
        const prev = undo[k];
        if (prev && typeof prev === "object" && Object.keys(prev).length) profiles[k] = Object.assign({}, prev);
        else delete profiles[k];
      }
      apply();
      return true;
    }

    function persist() { store.set("lightTune", profiles); }

    // RESET and the "(N tuned)" label must see the SAME slots set() writes: the
    // condition's own key, plus the "|dry" slot that holds the TOD_KEYED sun knobs
    // whatever the weather. Only those ids leave the dry slot on a wet RESET —
    // a dry-weather edit of any other knob is a different condition's edit.
    function sunSlot(k) { const s = keyFor("sunElev", k); return s !== k ? s : null; }
    // A mask: reset() pins the shipped value where the global "*" layer reaches.
    function isMask(kk, id) {
      if (typeof profiles["*"]?.[id] !== "number") return false;
      const d = DEF.get(id);
      return !!d && profiles[kk][id] === shipVal(kk, d, "rain");
    }
    function tuned() {
      const k = key();
      if (!k) return 0;
      const s = sunSlot(k), p = s && profiles[s];
      // In the wet, a TOD_KEYED id under the weather's own key is never resolved.
      const own = Object.keys(profiles[k] || {}).filter((id) => (!s || !TOD_KEYED.has(id)) && !isMask(k, id));
      return own.length + (p ? [...TOD_KEYED].filter((id) => id in p && !isMask(s, id)).length : 0);
    }
    // RESET keeps the global "*" layer every other condition resolves through (#5990).
    function reset() {
      const k = key();
      if (k) delete profiles[k];
      const s = k && sunSlot(k);
      if (s && profiles[s]) {
        for (const id of TOD_KEYED) delete profiles[s][id];
        if (!Object.keys(profiles[s]).length) delete profiles[s];
      }
      const g = profiles["*"];
      if (!k || !g) return;
      for (const d of TUNE_DEFS) {
        if (d.id === "festive" || typeof g[d.id] !== "number") continue;   // RESET is per circuit; the festive choice is not
        const kk = keyFor(d.id, k), sv = shipVal(kk, d, "rain");
        if (sv !== clamp(g[d.id], d.min, d.max)) (profiles[kk] || (profiles[kk] = {}))[d.id] = sv;
      }
    }

    const api = {
      beginPhoto, endPhoto, resetPhoto, photoDirty, setPhoto, setLook, clearLook,
      key, garageLamps, apply, set, persist, copyToTracks, restore, tuned, reset, shipped,
      get profiles() { return profiles; },
      set profiles(v) { profiles = v || {}; },
    };
    _live = api;   // game.js creates exactly one store; reapply() targets it
    return api;
  }
  // GfxQuality.set() calls this lazily (typeof-guarded) so a graphics-preset
  // flip re-resolves LT live — a soft hook, not an eval-time edge.
  let _live = null;
  function reapply() { if (_live) _live.apply(); }
  // The tuner panel reaches the live store through these (no G member for them).
  function reset() { if (_live) _live.reset(); }
  function tuned() { return _live ? _live.tuned() : 0; }
  function shipped(id) { return _live ? _live.shipped(id) : undefined; }
  function garageLamps(selection, out) { return _live ? _live.garageLamps(selection, out) : out; }
  return { create, reapply, reset, tuned, shipped, garageLamps, profileKey };
})();
