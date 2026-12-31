/* Apex 26 — ProgressBackup: the `progress` section of the SAVES & DATA settings file (#5992).
   Six kinds of player progress were in no export: the standalone season setup (seasonCfg),
   circuit mastery, ghosts (ghost.v1), the onboarding marks (onboarded + onboardRaces, pitTaught)
   and the player's own circuits (customTracks, carried in their own `apex26.tracks` collection
   format). collect() reads them; apply() MERGES, never overwriting progress blindly:
   - seasonCfg: the file's setup wins (normalized by SeasonCal when it is loaded);
   - circuitMastery: per entry key, the better best and the larger completed count;
   - ghosts: per circuit/context id, the faster valid trace, inside Ghost's 512 KiB budget;
   - onboarding: a mark seen on either device stays seen;
   - ttMedals: per circuit × record class, the better TT medal (#9564);
   - circuits: screened ONE DESIGN AT A TIME (#11226): a design that fails CustomTracks.sanitize, or
     TrackValidate.check when the lazy editor bundle is resident, is skipped and named with its reason
     in circuitNote; the rest go through CustomTracks.importCollection (existing designs win). With the
     editor not loaded, judgeStored flags a stale design once the stored designs are re-checked.
   Input-tape ghosts (inputGhost.v1) stay device-local: EXCLUDED says why (#13123).
   Old settings files without `progress` still import. Career, the season save itself, photos and
   replays are not here. Needs GameStore at call time; SeasonCal, CustomTracks and TrackValidate
   are optional. */
const ProgressBackup = (function () {
"use strict";

const GHOST_KEY = "ghost.v1", GHOST_MAX_BYTES = 512 * 1024, GHOST_MIN_SAMPLES = 8;
const GHOST_CLASS_ID_MAX = 4096;
const ghostEncoder = typeof TextEncoder === "function" ? new TextEncoder() : null;
const ID_RE = /^[\x20-\x7E]{1,256}$/;
const isObj = M4.isObj;
const nonNegInt = (v) => Number.isInteger(v) && v >= 0;
const store = () => (typeof GameStore !== "undefined" && GameStore.store) || null;
const customTracks = () => (typeof CustomTracks !== "undefined" && CustomTracks) || null;
const clone = (v) => SaveMigrate.cloneJson(v);

function ghostIdOk(id) {
  if (ID_RE.test(id)) return id !== "__proto__";
  // Expanded IDs are Ghost.setTrack()'s v2:<circuit>:<canonical class JSON> keys.
  if (id.length > GHOST_CLASS_ID_MAX || !id.startsWith("v2:")) return false;
  const sep = id.indexOf(":", 3);
  if (sep < 0 || !ID_RE.test(id.slice(3, sep)) || id[sep + 1] !== "{") return false;
  try { return isObj(JSON.parse(id.slice(sep + 1))); } catch (_) { return false; }
}

// A ghost this device already holds: the same validity rule as js/car/ghost.js valid(), a finite positive
// time and three equal-length monotone sample arrays.
function ghostOk(g) {
  if (!isObj(g) || !(g.time > 0) || !Number.isFinite(g.time)) return false;
  const { t, s, x } = g;
  if (!Array.isArray(t) || !Array.isArray(s) || !Array.isArray(x) || s.length < GHOST_MIN_SAMPLES
    || t.length !== s.length || x.length !== s.length) return false;
  for (let i = 0; i < t.length; i++) {
    if (!Number.isFinite(t[i]) || !Number.isFinite(s[i]) || !Number.isFinite(x[i]) || t[i] < 0) return false;
    if (i && (t[i] < t[i - 1] || s[i] < s[i - 1])) return false;
  }
  return true;
}
// A ghost that travels in a file is outside input: the share link's bounds too (#16069), so an edited lap time
// can never replace the player's own best. The circuit is the id, or the middle of a v2:<circuit>:<class> id.
const ghostTravels = (id, g) => ghostOk(g)
  && GhostShare.validFor(g, id.startsWith("v2:") ? id.slice(3, id.indexOf(":", 3)) : id);
function masteryOk(e) {
  // RaceInsights negates places gained, metres closed and seconds defended so lower is better.
  // Historical keys include the serialized TT class. Bound that input before parsing it.
  return isObj(e) && typeof e.key === "string" && e.key.length <= 4096 && Number.isFinite(e.best)
    && (e.best >= 0 || /:(?:start|slipstream|defend):all$/.test(e.key));
}
function masteryEntries(raw) {
  if (!isObj(raw) || raw.version !== 1 || !Array.isArray(raw.entries)) return [];
  // Fold a single device's old tune classes before comparing devices by max completed.
  return MasteryStore.normalizeMasteryEntries(raw.entries.filter(masteryOk).map(e =>
    nonNegInt(e.completed) ? e : { ...e, completed: 0 })).filter(e => e.key.length <= 512);
}

// TT medals (#9564, js/race/session-records.js): {"<circuit>": {"<class key>": "platinum"|"gold"|"silver"|"bronze"}}.
// Only well-formed rows travel (256 circuits × 64 classes, #10482); a merge keeps the better medal per circuit × class.
const TT_MEDALS_KEY = "ttMedals.v1", MEDAL_RANK = { bronze: 1, silver: 2, gold: 3, platinum: 4 };
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const medalRank = (m) => (typeof m === "string" && own(MEDAL_RANK, m) ? MEDAL_RANK[m] : 0);
function ttMedalsOf(raw) {
  const out = {};
  if (!isObj(raw)) return out;
  let n = 0;
  for (const [id, row] of Object.entries(raw)) {
    if (n >= 256) break;
    if (!ID_RE.test(id) || id === "__proto__" || !isObj(row)) continue;
    const keep = {};
    let k = 0;
    for (const [cls, m] of Object.entries(row)) {
      if (k >= 64) break;
      if (cls.length <= GHOST_CLASS_ID_MAX && cls !== "__proto__" && medalRank(m)) { keep[cls] = m; k++; }
    }
    if (k) { out[id] = keep; n++; }
  }
  return out;
}

const LEARN_MEDALS_KEY = "learnMedals.v1";
// DrillCard's RANK: LEARN has no platinum (#11027).
const LEARN_RANK = { bronze: 1, silver: 2, gold: 3 };
const learnRank = (m) => (typeof m === "string" && own(LEARN_RANK, m) ? LEARN_RANK[m] : 0);
function learnMedalsOf(raw) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const [id, row] of Object.entries(raw).slice(0, 256)) {
    if (!/^[a-z0-9_-]+\|[^|]{1,160}$/i.test(id) || !isObj(row) ||
        !Number.isFinite(row.best) || !nonNegInt(row.n) || row.n > 9999 ||
        (row.medal !== null && !learnRank(row.medal))) continue;
    out[id] = { best: row.best, medal: row.medal, n: row.n };
  }
  return out;
}

// The registry's EXACT `progress` rows (SaveSchemaRegistry, #13123) → the bag key collect() writes them under.
// Every such row is in CARRIED or EXCLUDED; tests/unit/progress-backup.test.mjs pins it.
const CARRIED = Object.freeze({
  seasonCfg: "seasonCfg", circuitMastery: "circuitMastery", [TT_MEDALS_KEY]: "ttMedals",
  [LEARN_MEDALS_KEY]: "learnMedals", onboarded: "onboarded", onboardRaces: "onboardRaces",
  pitTaught: "pitTaught", customTracks: "circuits",
});
// Progress rows deliberately left out of the settings file, with the reason.
const EXCLUDED = Object.freeze({
  // Input tapes replay only on the exact physics/build that recorded them (InputGhost envelope), carry
  // up to 256 KiB on top of the 512 KiB pose ghosts, and no in-game car drives one yet: device-local.
  "inputGhost.v1": "build-bound input tapes; device-local",
});

function collect() {
  const s = store();
  if (!s) return {};
  const out = {};
  const season = s.get("seasonCfg", null);
  if (isObj(season)) out.seasonCfg = clone(season);
  const mastery = masteryEntries(s.get("circuitMastery", null));
  if (mastery.length) out.circuitMastery = { version: 1, entries: clone(mastery) };
  const ghosts = s.get(GHOST_KEY, null);
  if (isObj(ghosts)) {
    const keep = {};
    for (const [id, g] of Object.entries(ghosts)) if (ghostIdOk(id) && ghostTravels(id, g)) keep[id] = g;
    if (Object.keys(keep).length) out.ghosts = clone(keep);
  }
  const medals = ttMedalsOf(s.get(TT_MEDALS_KEY, null));
  if (Object.keys(medals).length) out.ttMedals = medals;
  const learnMedals = learnMedalsOf(s.get(LEARN_MEDALS_KEY, null));
  if (Object.keys(learnMedals).length) out.learnMedals = learnMedals;
  for (const k of ["onboarded", "onboardRaces", "pitTaught"]) {
    const v = s.get(k, null);
    if (nonNegInt(v) && v > 0) out[k] = v;
  }
  const ct = customTracks();
  if (ct && ct.exportCollection) {
    try {
      const c = ct.exportCollection();
      if (c && Array.isArray(c.items) && c.items.length) out.circuits = clone(c);
    } catch (_) { /* a broken registry exports nothing rather than failing the file */ }
  }
  return out;
}

function apply(bag) {
  const r = { applied: 0, skipped: 0, rejected: 0, failed: 0 };
  const s = store();
  if (!isObj(bag) || !s) return r;
  // GameStore retains refused writes in memory. A matching merge must still reach disk before reload.
  const pending = new Set(s.failedKeys ? s.failedKeys().map((f) => f.key) : []);
  const put = (k, v) => {
    let res;
    try { res = s.write ? s.write(k, v) : { durable: s.set(k, v) }; } catch (_) { res = null; }
    if (res && res.durable) r.applied++; else r.failed++;
  };

  if ("seasonCfg" in bag) {
    let v = bag.seasonCfg;
    if (isObj(v) && typeof SeasonCal !== "undefined" && SeasonCal.normalize) {
      try { v = SeasonCal.normalize(v); } catch (_) { v = null; }
    }
    if (isObj(v)) put("seasonCfg", clone(v)); else r.rejected++;
  }

  if ("circuitMastery" in bag) {
    const incoming = masteryEntries(bag.circuitMastery);
    if (!incoming.length) r.rejected++;
    else {
      const local = masteryEntries(s.get("circuitMastery", null));
      const byKey = new Map(local.map((e) => [e.key, clone(e)]));
      let moved = false;
      for (const e of incoming) {
        const have = byKey.get(e.key);
        const completed = nonNegInt(e.completed) ? e.completed : 0;
        if (!have) { byKey.set(e.key, { key: e.key, best: e.best, completed: Math.min(9999, completed) }); moved = true; continue; }
        const best = Math.min(have.best, e.best), done = Math.min(9999, Math.max(nonNegInt(have.completed) ? have.completed : 0, completed));
        if (best !== have.best || done !== have.completed) { have.best = best; have.completed = done; moved = true; }
      }
      if (moved || pending.has("circuitMastery")) put("circuitMastery", { version: 1, entries: Array.from(byKey.values()).slice(-MasteryStore.KEEP) });
      else r.skipped++;
    }
  }

  if ("ghosts" in bag) {
    if (!isObj(bag.ghosts)) r.rejected++;
    else {
      const local = s.get(GHOST_KEY, null);
      const merged = isObj(local) ? clone(local) : {};
      let moved = false;
      // Running byte total of JSON.stringify(merged): "{" + entries joined by "," + "}". Each ghost is
      // stringified once, not the whole map per ghost (#10715). Ghost's UTF-8 budget, with its
      // fallback (2 bytes per UTF-16 unit) where TextEncoder is absent.
      const size = (str) => ghostEncoder ? ghostEncoder.encode(str).byteLength : str.length * 2;
      const unit = size(","), entry = new Map();
      let sum = 0;
      for (const [id, g] of Object.entries(merged)) {
        const json = JSON.stringify(g);
        if (json === undefined) continue;   // JSON.stringify drops such a key from the map too
        const e = size(JSON.stringify(id) + ":" + json);
        entry.set(id, e); sum += e;
      }
      for (const [id, g] of Object.entries(bag.ghosts)) {
        if (!ghostIdOk(id) || !ghostTravels(id, g)) { r.rejected++; continue; }
        const have = own(merged, id) ? merged[id] : null;
        if (ghostOk(have) && have.time <= g.time) {
          // Retry the merged map once, preserving the faster session lap.
          if (!moved && pending.has(GHOST_KEY)) moved = true;
          else r.skipped++;
          continue;
        }
        const e = size(JSON.stringify(id) + ":" + JSON.stringify(g)), old = entry.get(id) || 0;
        const n = entry.size + (entry.has(id) ? 0 : 1), nextSum = sum - old + e;
        const bytes = nextSum + unit * (2 + Math.max(0, n - 1));
        if (bytes > GHOST_MAX_BYTES) { r.skipped++; continue; }   // local ghosts keep the budget
        merged[id] = clone(g); entry.set(id, e); sum = nextSum; moved = true;
      }
      if (moved) put(GHOST_KEY, merged);
    }
  }

  if ("ttMedals" in bag) {
    const incoming = ttMedalsOf(bag.ttMedals);
    if (!Object.keys(incoming).length) r.rejected++;
    else {
      const merged = ttMedalsOf(s.get(TT_MEDALS_KEY, null));
      let moved = false;
      // Own-key reads only: an id like "toString" must not resolve to an inherited member (#10825).
      for (const [id, row] of Object.entries(incoming)) {
        if (!own(merged, id) && Object.keys(merged).length >= 256) continue;
        const have = own(merged, id) ? merged[id] : (merged[id] = {});
        for (const [cls, m] of Object.entries(row)) {
          const had = own(have, cls);
          if (!had && Object.keys(have).length >= 64) continue;
          if (medalRank(m) > (had ? medalRank(have[cls]) : 0)) { have[cls] = m; moved = true; }
        }
      }
      if (moved || pending.has(TT_MEDALS_KEY)) put(TT_MEDALS_KEY, merged); else r.skipped++;
    }
  }

  if ("learnMedals" in bag) {
    const incoming = Object.entries(learnMedalsOf(bag.learnMedals));
    if (!incoming.length) r.rejected++;
    else {
      const merged = learnMedalsOf(s.get(LEARN_MEDALS_KEY, null));
      let count = Object.keys(merged).length, moved = false;
      for (const [id, row] of incoming) {
        const old = merged[id];
        if (!old && count >= 256) { r.skipped++; continue; }
        if (!old) count++;
        const best = old ? Math.max(old.best, row.best) : row.best;
        const medal = old && learnRank(old.medal) >= learnRank(row.medal) ? old.medal : row.medal;
        const n = old ? Math.max(old.n, row.n) : row.n;
        if (!old || old.best !== best || old.medal !== medal || old.n !== n) {
          merged[id] = { best, medal, n };
          moved = true;
        }
      }
      if (moved || pending.has(LEARN_MEDALS_KEY)) put(LEARN_MEDALS_KEY, merged); else r.skipped++;
    }
  }

  const flag = (k, merge) => {
    if (!(k in bag)) return;
    const v = bag[k];
    if (!nonNegInt(v)) { r.rejected++; return; }
    const have = s.get(k, 0), cur = nonNegInt(have) ? have : 0, next = merge(cur, v);
    if (next === cur && !pending.has(k)) r.skipped++; else put(k, next);
  };
  flag("onboarded", (a, b) => (a | b) >>> 0);
  flag("onboardRaces", (a, b) => Math.max(a, b));
  flag("pitTaught", (a, b) => (Math.max(a, b) ? 1 : 0));

  if ("circuits" in bag) {
    const ct = customTracks();
    if (!ct || !ct.importCollection) r.skipped++;
    else {
      const { coll, dropped } = screenCircuits(ct, bag.circuits);
      let res = null;
      try { res = ct.importCollection(coll); } catch (_) { res = null; }
      const notes = [];
      if (!res || !res.ok) {
        r.rejected++;
        notes.push(res && res.reason === "full" ? "Custom circuits omitted (library limit " + res.limit + ")"
          : "Custom circuits omitted (" + ((res && res.reason) || "unavailable") + ")");
      }
      else if (!res.durable) r.failed++;
      else if (res.added || res.retried) r.applied++;
      else if (!dropped.length) r.skipped++;
      if (dropped.length) {
        r.rejected += dropped.length;
        const shown = dropped.slice(0, NOTE_NAMES), more = dropped.length - shown.length;
        notes.push("Custom circuits skipped: " + shown.join("; ") + (more > 0 ? "; +" + more + " more" : ""));
      }
      if (notes.length) r.circuitNote = notes.join(" · ");
    }
  }
  return r;
}

/** One design at a time: a row that sanitize refuses or TrackValidate (when resident) judges RED is
 *  dropped and named, so one stale design never refuses the whole collection (#11226). A malformed
 *  envelope passes through for importCollection to refuse. */
const NOTE_NAMES = 5;
function screenCircuits(ct, raw) {
  if (!raw || !Array.isArray(raw.items) || !ct.sanitize) return { coll: raw, dropped: [] };
  const check = typeof TrackValidate !== "undefined" && TrackValidate.check;
  const items = [], dropped = [];
  raw.items.forEach((row, i) => {
    let it = null, why = null;
    try { it = ct.sanitize(row); } catch (_) { it = null; }
    if (!it) why = "unreadable or out of bounds";
    else if (check) {
      try {
        const v = check(it), bad = !v.ok && v.issues.find((x) => x.level === "red");
        if (!v.ok) why = (bad && bad.msg) || "cannot be built";
      } catch (_) { why = "cannot be checked"; }
    }
    if (!why) { items.push(row); return; }
    const label = it && it.name ? it.name : (isObj(row) && typeof row.name === "string" && row.name.trim().slice(0, 40)) || "circuit " + (i + 1);
    dropped.push(label + " (" + why + ")");
  });
  const out = { coll: dropped.length ? Object.assign({}, raw, { items }) : raw, dropped };
  return out;
}

return Object.freeze({ collect, apply, ghostOk, CARRIED, EXCLUDED });
})();
