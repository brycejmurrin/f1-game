/* Apex 26 — LobbySettings: VS FRIEND race-settings normalise + custom-circuit
   wire payload. Peeled from NetLobby so room/transport state stays there and the
   settings schema (including size-bounded designer circuits for #1587) lives
   here. Follows the lobby-codes / lobby-roster peel pattern (#1655). */
"use strict";

const LobbySettings = (function () {

  const WEATHER = new Set(["dry", "wet", "rain", "overcast", "fog", "storm", "snow"]);
  // The fixed times only: SUNSET → NIGHT (#13589) is solo-only, so a room's SETTINGS never carry "sunset"
  // (a host who staged it sends plain "dusk", and Atmosphere skips the arc while netPlay is active).
  const TIME_OF_DAY = new Set(["default", "dawn", "day", "dusk", "night"]);
  const DIFFICULTY = new Set(["easy", "normal", "hard"]);
  const hasWind = () => typeof Wind !== "undefined";
  const GRID = new Set(["tier", "quali", "rev10", "revchamp", "random"]);   // game.js GRID_RULES
  const GRID_LABEL = Object.freeze({
    tier: "Pace order", quali: "Qualifying lap", rev10: "Reverse top 10",
    revchamp: "Reverse standings", random: "Random",
  });
  // [wire key, G prop, optional store key]. roomOnly rules keep the guest's
  // persisting tyre/reliability/dirtyAir/aiPace choice intact after the room.
  const RULES = Object.freeze([
    ["track", "trackIdx"], ["laps", "raceLaps"], ["quali", "raceQuali"], ["grid", "raceGrid"],
    ["changeable", "raceChangeable"], ["weather", "raceWeather"], ["tod", "raceTimeOfDay"], ["difficulty", "difficulty"],
    ["tyres", "raceTyreWear", "tyreWear"], ["reliab", "raceReliability", "reliability"],
    ["dirtyAir", "raceDirtyAir", "dirtyAir"], ["aiPace", "aiPace", "aiPace"],
    ["damage", "raceDamage", "damageHandling"], ["seed", "seed"], ["round", "raceRound"],
  ]);
  // Sanitised design JSON on the SETTINGS event — well under a data-channel
  // frame, and the same order of magnitude as TrackCodec.MAX_BYTES (16 KiB of
  // packed bytes expands when named). Hostile / oversized payloads are refused.
  const MAX_CIRCUIT_JSON = 24576;

  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function customPicked(G) {
    return !!(Tracks.LIST && Tracks.LIST[G.trackIdx] && Tracks.LIST[G.trackIdx].custom);
  }

  /** Sanitise a stored design for the wire, or null when it will not travel. */
  function circuitPayload(design) {
    if (typeof CustomTracks === "undefined" || !CustomTracks.sanitize) return null;
    const it = CustomTracks.sanitize(design);
    if (!it) return null;
    let json;
    try { json = JSON.stringify(it); } catch (_) { return null; }
    if (!json || json.length > MAX_CIRCUIT_JSON) return null;
    return it;
  }

  let ephemeralId = null;   // id of the one circuit this module pushed
  /** Install a wire design into Tracks.LIST (ephemeral — not written to storage). */
  function installCircuit(design) {
    if (typeof CustomTracks === "undefined" || typeof TrackDef === "undefined" || !Tracks.LIST) return -1;
    const it = CustomTracks.sanitize(design);
    if (!it) return -1;
    let def;
    try { def = TrackDef.fromRaw(CustomTracks.toRaw(it)); }
    catch (_) { return -1; }
    // Same id = same content (a content hash): reuse the entry in place, never
    // overwrite it — a local design of that id would otherwise be lost when
    // releaseEphemeral() drops the slot.
    let idx = Tracks.LIST.findIndex((t) => t && t.id === it.id);
    if (idx >= 0) return idx;
    // The id is a content hash, so a hostile host varying `seed` mints a fresh
    // id per SETTINGS: reuse the slot of the circuit WE pushed last time
    // rather than growing Tracks.LIST without bound.
    const prev = ephemeralId == null ? -1 : Tracks.LIST.findIndex((t) => t && t.id === ephemeralId);
    if (prev >= 0) { Tracks.LIST[prev] = def; idx = prev; }
    else { Tracks.LIST.push(def); idx = Tracks.LIST.length - 1; }
    ephemeralId = it.id;
    return idx;
  }

  /** Drop the circuit installCircuit pushed (leaving the lobby). Returns true when a slot was removed. */
  function releaseEphemeral() {
    const id = ephemeralId;
    ephemeralId = null;
    if (id == null || !Tracks.LIST) return false;
    const i = Tracks.LIST.findIndex((t) => t && t.id === id);
    if (i < 0) return false;
    Tracks.LIST.splice(i, 1);
    return true;
  }

  function raceRuleRows(G) {
    const track = (Tracks.LIST && Tracks.LIST[G.trackIdx]) || null;
    const WX_LABEL = { dry: "Dry", wet: "Wet", rain: "Rain", overcast: "Cloudy", fog: "Fog", storm: "Storm", snow: "Snow" };
    const arc = G.raceChangeable && G.raceWeather !== "snow" && G.wxArcPlan;
    const wx = (WX_LABEL[G.raceWeather] || "Mixed") + (arc && WX_LABEL[arc.to] ? " → " + WX_LABEL[arc.to] : "");
    const tod = G.raceTimeOfDay && G.raceTimeOfDay !== "default"
      ? G.raceTimeOfDay.charAt(0).toUpperCase() + G.raceTimeOfDay.slice(1) : "Default";
    const display = (v) => {
      if (!v) return "—";
      if (v === "catchup") return "Catch-up";
      if (v === "cfd") return "CFD";
      return v.charAt(0).toUpperCase() + v.slice(1);
    };
    const rows = [
      ["Circuit", track ? (track.name || track.id) : "—"], ["Laps", G.raceLaps],
      ["Qualifying lap", G.raceQuali ? "On" : "Off"],
      ["Grid", GRID_LABEL[G.raceGrid] || (G.raceQuali ? "Qualifying lap" : "Pace order")],
      ["Weather", wx], ["Conditions", G.raceChangeable ? "Changeable" : "Stable"], ["Time", tod],
      ["Difficulty", display(G.difficulty)], ["Tyre wear", display(G.raceTyreWear)],
      ["Reliability", display(G.raceReliability)], ["Dirty air", display(G.raceDirtyAir)], ["AI pace", display(G.aiPace)],
      ["Damage", G.raceDamage ? "On" : "Off"],
    ];
    if (hasWind()) rows.push(["Wind", display(Wind.level())]);
    if (arc && arc.dur) rows.push(["Weather transition", arc.dur + " s"]);
    return rows;
  }

  // ROOM RULES ARE IN MEMORY ONLY. G.raceTyreWear / G.raceReliability are
  // the PERSISTING setters (store "tyreWear" / "reliability"), so a guest's
  // own saved choice was overwritten for good by any room it joined. The
  // race reads the in-memory value; the save is put back exactly as it was
  // (unset stays unset). The other rules' G setters do not touch the store.
  function roomOnly(st, key, apply) {
    const before = st && st.get ? st.get(key, undefined) : undefined;
    apply();
    if (!st) return;
    if (before === undefined) { if (st.rawDel) st.rawDel(key); }
    else if (st.set) st.set(key, before);
  }

  // WIND is not a G rule: its level lives in Wind, and setLevel never writes the store, so a room's is in memory only.
  const windLevel = () => (hasWind() ? Wind.level() : undefined);
  const setWind = (v) => { if (hasWind() && v !== undefined) Wind.setLevel(v); };

  function normaliseSettings(d) {
    if (!d || typeof d !== "object" || Array.isArray(d)) return null;
    const out = {};
    if (own(d, "circuit") && d.circuit != null) {
      if (typeof d.circuit !== "object" || Array.isArray(d.circuit)) return null;
      let json;
      try { json = JSON.stringify(d.circuit); } catch (_) { return null; }
      if (!json || json.length > MAX_CIRCUIT_JSON) return null;
      const it = circuitPayload(d.circuit);
      if (!it) return null;
      out.circuit = it;
    }
    if (own(d, "track")) {
      if (out.circuit) {
        // Host publishes track:-1 with a circuit body; ignore a shipped index.
        if (!Number.isInteger(d.track) || d.track < -1) return null;
      } else {
        if (!Number.isInteger(d.track) || d.track < 0 || !Tracks.LIST || d.track >= Tracks.LIST.length || Tracks.LIST[d.track].custom) return null;
        out.track = d.track;
      }
    }
    if (own(d, "laps")) {
      // Friend races normally offer 3..the circuit's GP distance. Keep a
      // little protocol headroom for older/custom builds, but never accept a
      // fraction, infinity, string or session large enough to be abusive.
      if (!Number.isInteger(d.laps) || d.laps < 1 || d.laps > 200) return null;
      out.laps = d.laps;
    }
    if (own(d, "quali")) {
      if (typeof d.quali !== "boolean") return null;
      out.quali = d.quali;
    }
    if (own(d, "grid")) {
      if (typeof d.grid !== "string" || !GRID.has(d.grid)) return null;
      out.grid = d.grid;
    }
    if (own(d, "changeable")) {
      if (typeof d.changeable !== "boolean") return null;
      out.changeable = d.changeable;
    }
    if (own(d, "wxArc")) {
      const a = d.wxArc;
      if (a !== null) {
        if (!a || typeof a !== "object" || Array.isArray(a)) return null;
        if (typeof a.to !== "string" || !WEATHER.has(a.to)) return null;
        if (!Number.isInteger(a.dur) || a.dur < 30 || a.dur > 3600) return null;
      }
      out.wxArc = a === null ? null : { to: a.to, dur: a.dur };
    }
    if (own(d, "weather")) {
      if (typeof d.weather !== "string" || !WEATHER.has(d.weather)) return null;
      out.weather = d.weather;
    }
    if (own(d, "tod")) {
      if (typeof d.tod !== "string" || !TIME_OF_DAY.has(d.tod)) return null;
      out.tod = d.tod;
    }
    if (own(d, "difficulty")) {
      if (typeof d.difficulty !== "string" || !DIFFICULTY.has(d.difficulty)) return null;
      out.difficulty = d.difficulty;
    }
    if (own(d, "tyres") && d.tyres != null) {   // absent from an older host: keep ours
      if (typeof d.tyres !== "string" || (typeof TyreModel !== "undefined" && !TyreModel.isLevel(d.tyres))) return null;
      out.tyres = d.tyres;
    }
    if (own(d, "reliab") && d.reliab != null) {
      if (typeof d.reliab !== "string" || (typeof Reliability !== "undefined" && !Reliability.isLevel(d.reliab))) return null;
      out.reliab = d.reliab;
    }
    if (own(d, "dirtyAir") && d.dirtyAir != null) {
      if (typeof d.dirtyAir !== "string" || (typeof PhysicsConsts !== "undefined" && !PhysicsConsts.DirtyAir.isLevel(d.dirtyAir))) return null;
      out.dirtyAir = d.dirtyAir;
    }
    if (own(d, "aiPace") && d.aiPace != null) {
      if (typeof d.aiPace !== "string" || (typeof AiBand !== "undefined" && !AiBand.isMode(d.aiPace))) return null;
      out.aiPace = d.aiPace;
    }
    if (own(d, "damage") && d.damage != null) {   // DAMAGE: HANDLING (#3971); absent from an older host: keep ours
      if (typeof d.damage !== "boolean") return null;
      out.damage = d.damage;
    }
    if (own(d, "wind") && d.wind != null) {   // absent from an older host: keep ours
      if (typeof d.wind !== "string" || (hasWind() && !Wind.isLevel(d.wind))) return null;
      out.wind = d.wind;
    }
    // simSeed() stores a uint32 and treats 0 as "unset" (game.js): accept
    // exactly the values the setter would keep.
    if (own(d, "seed")) {
      if (!Number.isInteger(d.seed) || d.seed < 1 || d.seed > 0xFFFFFFFF) return null;
      out.seed = d.seed;
    }
    if (own(d, "round")) {
      if (!Number.isInteger(d.round) || d.round < 0 || d.round > 1e6) return null;
      out.round = d.round;
    }
    return out;
  }

  // WEATHER / TIME_OF_DAY / DIFFICULTY / GRID stay module-local (normaliseSettings); GRID_LABEL feeds raceRuleRows only.
  return {
    RULES, MAX_CIRCUIT_JSON, raceRuleRows, roomOnly, windLevel, setWind,
    own, customPicked, circuitPayload, installCircuit, releaseEphemeral, normaliseSettings,
  };
})();
Object.freeze(LobbySettings);
