/* Apex 26 — versioned save migration (SaveMigrate). Career ladder and season
   points remaps extracted from js/core/store.js so persistence stays a cache
   wrapper and domain migration lives beside career. */
"use strict";

const SaveMigrate = (function () {

  // BUMP IT when an older build would LOSE the change (S3 of #16130): a new key in a record this file rebuilds
  // (briefStake, tally, talks, ended, winterReport, sponsorPicks, dev rows, seats, an aiParts bag), or a value over a cap it clamps (facility,
  // budgetLvl). An older build refuses a higher version whole. NO bump for a new top-level key, a new key in deal,
  // offers, obj or a results row, or a new part or team id: those survive an older build's save (`kept`, #16165).
  const CAREER_V = 5;
  // #10893. CAP mirrors career.js CAREER_SEASONS. SPARE_PAST_CAP false drops the mark.
  const SPARE_PAST_CAP = true;
  const CAREER_SEASON_CAP = 5;
  const CAREER_MIGRATIONS = [
    // v0 -> v1: the first shipped shape. A v0 save predates `v` entirely.
    (c) => { c.season = c.season || { round: 0, pts: {}, teamPts: {}, driverCodes: {} }; },
    // v1 -> v2: legacy Standard brief and original sponsor. No economy changes.
    (c) => { c.briefStake = null; c.sponsorPicks = {}; },
    // v2 -> v3: a save from before this rung may hold a pre-split bare "sport"
    // (#5043), so it owes cleanParts ONE split grant. A pending flag, not the
    // grant itself: the ladder can run before Parts loads (#8421).
    (c) => { c.splitGrant = true; },
    // v3 -> v4: live silly-season talks (#13586). Absent on an older save means no choice yet.
    (c) => { c.talks = obj(c.talks); },
    // v4 -> v5: post-race media — once-per-round marker (#13577).
    (c) => { if (!("mediaRound" in c)) c.mediaRound = null; },
  ];

  // VM harnesses may load this without js/core/log.js.
  function log(level, msg) { if (typeof Log !== "undefined") Log[level]("game", msg); }

  // A JSON object, else null.
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : null);

  // Disk JSON may contain objects with non-callable toString/valueOf fields.
  // Coerce scalar legacy numbers only; object coercion can throw during boot.
  function scalarNumber(value) {
    if (value !== null && value !== undefined && typeof value !== "number"
        && typeof value !== "string" && typeof value !== "boolean") return NaN;
    return Number(value);
  }

  // A legacy integer field: a number or a non-blank digit string, the shapes
  // roundMap/numMap accept. Booleans, null and blanks are NaN (absent), not 0/1.
  function legacyNumber(value) {
    if (typeof value === "number") return value;
    return typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  }

  function finiteNumber(value) {
    const n = scalarNumber(value);
    return Number.isFinite(n) ? n : 0;
  }

  // A version marker has one representation policy at every ingress. Missing
  // means the pre-versioned v0 shape; explicit markers must be non-negative
  // safe integers, with digit-only JSON strings accepted for compatibility.
  function careerVersion(value) {
    if (value === undefined) return 0;
    if (typeof value === "string") {
      if (!/^\d+$/.test(value)) return null;
      value = Number(value);
    }
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  // Mirrors of career.js's TDEV_MAX / DEV_MAX / EXP_MAX (this file loads first
  // and cannot read them; save-migrate.test.mjs pins the three pairs equal).
  const TDEV_LIMIT = 8;
  const DEV_LIMIT = 12;
  const EXP_LIMIT = 40;
  const FACILITY_LIMIT = 8;   // = career.js FACILITY_MAX (test-pinned)

  function clampTo(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  // The ranges play can reach (docs/CAREER.md §Import ranges).
  const MONEY_MAX = 1e9;
  const SALARY_MAX = 1e5;
  // career.js: bonusPtFor(tier 0), offer terms 1-3 seasons, BUDGET_UPGRADE.length;
  // PAID_SPONSORS_MAX = CAL_MAX / min SPONSOR_KINDS.window.
  const BONUS_MAX = 24, YEARS_MAX = 3, BUDGET_LVL_MAX = 3, PAID_SPONSORS_MAX = 16.;
  const salaryIn = (v) => clampTo(finiteNumber(v), 0, SALARY_MAX);
  const nonNeg = (v) => Math.max(0, finiteNumber(v));
  // Capped like remapPoints: two 1e308 rows summed to Infinity, saved as null, read back 0.
  const capAdd = (a, b) => Math.min(Number.MAX_VALUE, a + nonNeg(b));
  // Season years: 4 digits, the width sponsorPicks keys and the calendar carry.
  // 0 / junk answers 0 so the caller picks its default.
  const YEAR_MIN = 1950, YEAR_MAX = 9999;
  const yearIn = (v) => { const n = Math.trunc(finiteNumber(v)); return n ? clampTo(n, YEAR_MIN, YEAR_MAX) : 0; };
  // A sparse {key: number} map -> only the finite entries, clamped. Career
  // multiplies tdev into every AI car's pace and adds dev into every rating:
  // one "abc" or 1e308 there became NaN or an infinite lap time for the grid.
  // A non-numeric entry is DROPPED (absent reads as 0), not zeroed in place.
  function numMap(o, lo, hi) {
    const out = {};
    if (!o || typeof o !== "object" || Array.isArray(o)) return out;
    for (const k of Object.keys(o)) {
      if (k === "__proto__") continue;
      const v = o[k];
      const n = legacyNumber(v);
      if (Number.isFinite(n)) out[k] = clampTo(n, lo, hi);
    }
    return out;
  }

  // driverId -> per-axis deltas over the shipped DriverRatings table. Only the
  // five quality axes are authored by career; experience is the age proxy and
  // runs 0..EXP_LIMIT, the rest are signed.
  function devMap(o) {
    const out = {};
    if (!o || typeof o !== "object" || Array.isArray(o)) return out;
    for (const k of Object.keys(o)) {
      if (k === "__proto__" || !o[k] || typeof o[k] !== "object" || Array.isArray(o[k])) continue;
      const row = {};
      for (const axis of ["pace", "craft", "awareness", "consistency"])
        Object.assign(row, numMap({ [axis]: o[k][axis] }, -DEV_LIMIT, DEV_LIMIT));
      Object.assign(row, numMap({ experience: o[k].experience }, 0, EXP_LIMIT));
      out[k] = row;
    }
    return out;
  }

  const namedDriver = (d) => typeof d.name === "string" && !!d.name && typeof d.code === "string" && !!d.code;

  // driverId -> {name, code, num}: the AI driver a market move seated there.
  // An entry that is not a named, coded driver is dropped and the shipped
  // driver stays in the seat.
  function seatMap(o) {
    const out = {};
    if (!o || typeof o !== "object" || Array.isArray(o)) return out;
    for (const k of Object.keys(o)) {
      const d = o[k];
      if (k === "__proto__" || !d || typeof d !== "object" || Array.isArray(d)) continue;
      if (!namedDriver(d)) continue;
      out[k] = { name: d.name, code: d.code, num: clampTo(Math.trunc(finiteNumber(d.num)), 0, 999) };
    }
    return out;
  }

  // Offers are signed verbatim by acceptOffer(): a string salary there reached
  // settleRound as `money + "9"` and concatenated the balance.
  // Only keys that are present: a stub row stays a stub (acceptOffer refuses it).
  function cleanOffer(o) {
    if ("years" in o) o.years = clampTo(Math.round(finiteNumber(o.years)), 1, 3);
    if ("salary" in o) o.salary = salaryIn(o.salary);
    return o;
  }

  // A settled round's three numbers: round index, finishing position, points.
  // Only keys that are present are coerced, so a row never gains a round it did
  // not have (the season guard reads `row.r`).
  function cleanResult(row) {
    if ("r" in row) row.r = Math.max(0, Math.trunc(finiteNumber(row.r)));
    if ("p" in row) row.p = Math.max(0, Math.trunc(finiteNumber(row.p)));
    if ("pts" in row) row.pts = nonNeg(row.pts);
    return row;
  }

  // The cumulative career record. career.history is a rolling archive of the
  // last HISTORY_MAX seasons, so every "N seasons · M titles" total read off it
  // stopped climbing at 11 / 10. The tally outlives the archive: rollover() adds
  // each closing season to it, and a save from before it existed derives it once
  // here from whatever history it still has (a lower bound for a long career).
  const TALLY_KEYS = ["seasons", "wins", "podiums", "titles", "cTitles", "pts"];
  function tallyOf(history) {
    const t = { seasons: 0, wins: 0, podiums: 0, titles: 0, cTitles: 0, pts: 0 };
    for (const h of Array.isArray(history) ? history : []) {
      if (!h || typeof h !== "object") continue;
      t.seasons++;
      t.wins = capAdd(t.wins, h.wins);
      t.podiums = capAdd(t.podiums, h.podiums);
      t.pts = capAdd(t.pts, h.pts);
      if (h.pos === 1) t.titles++;
      if (h.cPos === 1) t.cTitles++;
    }
    return t;
  }
  function cleanTally(t, history) {
    if (!t || typeof t !== "object" || Array.isArray(t)) return tallyOf(history);
    const out = {};
    for (const k of TALLY_KEYS) out[k] = nonNeg(t[k]);
    // Races started in closed seasons, counted under each year's own calendar; absent on an older save.
    // Not derived here: history rows carry no per-season round count, so career-ui labels an estimate (#12869 R9).
    if (Number.isFinite(t.starts) && t.starts >= 0) out.starts = t.starts;
    return out;
  }

  function seasonDriverId(teamId, driverIndex) { return `${teamId}:${driverIndex}`; }

  // The two per-driver sparse arrays a championship carries beside `pts`:
  // finishes: driverId -> per-position counts (SeasonCal.award()).
  // roundPts: driverId -> points per ROUND (both legs of a sprint weekend land
  // in the same index); SeasonCal.netPts() reads it when scores are dropped,
  // so a string or a negative in a row must not reach the arithmetic raw.
  // Owned here so migrateCareer's remapPoints and SeasonCal.resume() sanitise
  // the same way; season-cal.js delegates to these.
  // Coerce digit strings the way scoreMap/numMap do: a JSON roundPts row that
  // landed as "18" must keep 18 for netPts, not be zeroed.
  function sparseNumRows(o, keep) {
    const out = {};
    if (!o || typeof o !== "object") return out;
    for (const k of Object.keys(o)) {
      if (k === "__proto__" || !Array.isArray(o[k])) continue;
      out[k] = o[k].map((v) => {
        const n = legacyNumber(v);
        return keep(n) ? n : 0;
      });
    }
    return out;
  }
  function roundMap(o) { return sparseNumRows(o, (n) => Number.isFinite(n) && n > 0); }
  function finishMap(o) { return sparseNumRows(o, (n) => Number.isInteger(n) && n > 0); }

  function seasonRoster() {
    const roster = [];
    Teams.LIST.forEach((team) => team.drivers.forEach((driver, driverIndex) => {
      roster.push({
        id: seasonDriverId(team.id, driverIndex),
        code: driver.code,
      });
    }));
    return roster;
  }

  // Remap a championship's points onto stable driver ids. PURE: mutates the passed
  // object and returns it, but never touches localStorage — career owns a championship
  // of the same shape nested inside its OWN save, and running the persisting variant
  // over it would overwrite the standalone `apex26.season` with career's standings.
  function remapPoints(season) {
    if (!season) return season;
    const round = legacyNumber(season.round);
    season.round = Number.isInteger(round) && round >= 0 ? round : 0;
    const oldPts = obj(season.pts) || {};
    const roster = seasonRoster();
    const nextPts = {};
    // Not Object.assign: an own "__proto__" re-prototyped the copy.
    const codes = {}, dc = season.driverCodes;
    if (dc && typeof dc === "object" && !Array.isArray(dc)) for (const k of Object.keys(dc)) if (k !== "__proto__" && typeof dc[k] === "string") codes[k] = dc[k];
    // Legacy display-code keys cannot be disambiguated after historical code collisions, so migration is best-effort.
    Object.entries(oldPts).forEach(([key, value]) => {
      const driver = roster.find((candidate) => candidate.id === key || candidate.code === key);
      const id = driver ? driver.id : key;
      nextPts[id] = Math.min(Number.MAX_VALUE, (Object.hasOwn(nextPts, id) ? nextPts[id] : 0) + Math.max(0, finiteNumber(value)));
      // A STORED code wins: award() files the player's seat as "YOU", market
      // moves and MY TEAM hires re-label seats, and rewriting them from the
      // shipped roster on every load named the player's row after the AI.
      if (!Object.hasOwn(codes, id) || !codes[id]) codes[id] = driver ? driver.code : key;
    });
    roster.forEach((driver) => {
      if (Object.hasOwn(nextPts, driver.id) && !codes[driver.id]) codes[driver.id] = driver.code;
    });
    season.pts = nextPts;
    season.driverCodes = codes;
    const oldTeams = obj(season.teamPts) || {};
    season.teamPts = {};
    Object.entries(oldTeams).forEach(([id, value]) => {
      const n = scalarNumber(value);
      if (id && isFinite(n)) season.teamPts[id] = Math.max(0, n);
    });
    season.finishes = finishMap(season.finishes);
    season.roundPts = roundMap(season.roundPts);
    return season;
  }

  // The contract's four numbers. A hand-edited or truncated save could carry
  // `salary: "x"` or JSON exponent overflow (1e309); reject non-finite values.
  function cleanDeal(deal) {
    if (!deal || typeof deal !== "object" || Array.isArray(deal)) return null;
    deal.salary = salaryIn(deal.salary);
    deal.bonusPt = clampTo(finiteNumber(deal.bonusPt), 0, BONUS_MAX);
    deal.left = clampTo(Math.trunc(finiteNumber(deal.left)), 0, YEARS_MAX);
    deal.years = clampTo(Math.trunc(finiteNumber(deal.years)), 0, YEARS_MAX);
    // A goal type that names an Object.prototype member ("constructor",
    // "__proto__") is junk: it is what Career.goalKind would have indexed a plain
    // table with. Unknown-but-plain types stay (they already resolve as champPos).
    const g = deal.goal;
    if (g && typeof g === "object" && !Array.isArray(g) && (typeof g.type !== "string" || g.type in Object.prototype)) g.type = "champPos";
    return deal;
  }

  function cleanTalks(t) {
    if (!t || typeof t !== "object" || Array.isArray(t)) return null;
    if (t.choice !== "loyal" && t.choice !== "open") return null;
    const teamId = t.choice === "open" && typeof t.teamId === "string" && t.teamId ? t.teamId.slice(0, 32) : null;
    if (t.choice === "open" && !teamId) return null;
    return { year: yearIn(t.year) || 0, choice: t.choice, teamId };
  }

  // Regulations.notePreseason's numbers, or null: a word in delta threw in the contract sheet.
  function cleanPreseason(p) {
    if (!obj(p)) return null;
    for (const k of ["last", "now", "delta"]) { const n = legacyNumber(p[k]); p[k] = Number.isFinite(n) ? n : null; }
    return p;
  }

  // Teams.LIST or null: VM harnesses may load this without js/data/teams.js.
  const teamList = () => (typeof Teams !== "undefined" && Teams && Array.isArray(Teams.LIST) ? Teams.LIST : null);
  function clampSeat(seat, teamId) {
    const L = teamList(), team = L ? L.find((t) => t && t.id === teamId) : null;
    const n = team && Array.isArray(team.drivers) && team.drivers.length ? team.drivers.length : 2;
    const i = Math.trunc(scalarNumber(seat)) || 0;
    return Math.max(0, Math.min(n - 1, i));
  }

  // Part ownership and fitted setup entries are player input too.  Keeping an
  // arbitrary string here used to be harmless until a catalog lookup changed:
  // an imported `owned: ["future-part"]` could never be bought again, while a
  // fitted `category: "future-part"` was handed to Parts.resolveSetup as if it
  // were a real option.  Normalize against the live catalog once it is loaded;
  // early schema validation can run before Parts, so leave the arrays alone in
  // that narrow case and let the boot-time Career.load pass do the filtering.
  function catalog() {
    if (typeof Parts === "undefined" || !Array.isArray(Parts.CATALOG) || !Parts.CATALOG.length) return null;
    const byCategory = new Map();
    const all = new Set();
    const split = [];
    for (const cat of Parts.CATALOG) {
      if (!cat || typeof cat.id !== "string" || !Array.isArray(cat.options)) continue;
      const ids = new Set();
      for (const opt of cat.options) {
        if (!opt || typeof opt.id !== "string") continue;
        ids.add(opt.id); all.add(opt.id);
        if (typeof opt.own === "string" && opt.own !== opt.id) { all.add(opt.own); split.push(opt); }
      }
      byCategory.set(cat.id, ids);
    }
    return { byCategory, all, split };
  }
  // WHAT THIS BUILD CANNOT NAME IS KEPT, NOT LOST (#16165). A part id or an offer's team that is not in the catalog
  // most likely came from a newer build, so each load moves it to `career.kept` {owned, fitted, aiParts, offers}, every
  // save writes it back, and the first load that knows it restores it. Absent when there is nothing to keep.
  const KEPT_MAX = 256;   // per list: a damaged file cannot grow a save without end
  const keepable = (id) => typeof id === "string" && !!id && id.length <= 64;
  function setKept(career, key, value) {
    const kept = obj(career.kept) || {};
    if (value && Object.keys(value).length) kept[key] = value; else delete kept[key];
    if (Object.keys(kept).length) career.kept = kept; else delete career.kept;
  }
  // The player's own choice ended these (a move leaves the parts behind; a signing or a new year closes the offers).
  function dropKept(career, ...keys) { for (const key of keys) setKept(career, key, null); }
  function cleanOffers(career) {
    const teams = teamList(), objs = (a) => (Array.isArray(a) ? a.filter(obj) : []);
    const now = objs(career.offers);
    if (!teams) { career.offers = now.map(cleanOffer); return; }
    const known = (o) => teams.some((t) => t && t.id === o.teamId);
    const extra = objs(obj(career.kept)?.offers).filter((o, i, a) => a.findIndex((x) => x.teamId === o.teamId) === i && !now.some((n) => n.teamId === o.teamId));
    const rows = now.concat(extra).map(cleanOffer);
    career.offers = rows.filter(known);
    setKept(career, "offers", rows.filter((o) => !known(o) && keepable(o.teamId)).slice(0, KEPT_MAX));
  }
  function cleanParts(career) {
    const known = catalog();
    if (!known) return;
    // #5043: a bare legacy "sport" unlocked both Sport rows; it also grants the
    // new key ONCE, on a save the v2->v3 rung flagged. Ungated, every reload
    // turned a suspension Sport bought after the split into free brakes (#8421).
    const { byCategory, all, split } = known;
    const pending = career.splitGrant === true;
    delete career.splitGrant;
    const grantSplit = (out) => {
      if (pending) for (const opt of split) if (out.includes(opt.id) && !out.includes(opt.own)) out.push(opt.own);
      return out;
    };
    const held = obj(career.kept) || {}, heldAi = obj(held.aiParts) || {};
    // The player's bag and a rival's sort alike. What the save holds NOW wins over what was kept for it.
    const sortOwned = (now, was) => {
      const ids = (Array.isArray(now) ? now : []).concat(Array.isArray(was) ? was : []).filter((id, i, a) => a.indexOf(id) === i);
      return [grantSplit(ids.filter((id) => typeof id === "string" && all.has(id))), ids.filter((id) => keepable(id) && !all.has(id)).slice(0, KEPT_MAX)];
    };
    const sortFit = (now, was) => {
      const out = {}, kept = {};
      for (const src of [obj(now) || {}, obj(was) || {}])
        for (const cat of Object.keys(src)) {
          const id = src[cat];
          if (cat === "__proto__" || Object.hasOwn(out, cat) || Object.hasOwn(kept, cat)) continue;
          if (typeof id === "string" && byCategory.has(cat) && byCategory.get(cat).has(id)) out[cat] = id;
          else if (keepable(cat) && keepable(id) && Object.keys(kept).length < KEPT_MAX) kept[cat] = id;
        }
      return [out, kept];
    };
    const some = (o) => (Object.keys(o).length ? o : null);
    let fitKept, ownKept;
    [career.owned, ownKept] = sortOwned(career.owned, held.owned);
    [career.fitted, fitKept] = sortFit(career.fitted, held.fitted);
    // AI bags are save input too (#11948 D1): an unknown id or a non-array
    // `owned` reached ai-dev's catalog walks. cleanAiBags shaped them already.
    const bags = career.aiParts || {}, aiKept = {};
    for (const id of new Set(Object.keys(bags).concat(Object.keys(heldAi)))) {
      if (id === "__proto__") continue;
      const was = obj(heldAi[id]) || {}, bag = Object.hasOwn(bags, id) ? bags[id] : { owned: [], fitted: null };
      const [owned, o] = sortOwned(bag.owned, was.owned), [fitted, f] = sortFit(bag.fitted, was.fitted), [shelved, sh] = sortFit(bag.shelved, was.shelved);
      bag.owned = owned;
      // An emptied map is null: ai-dev seeds the works build only when !bag.fitted.
      bag.fitted = some(fitted);
      if (some(shelved)) bag.shelved = shelved; else delete bag.shelved;
      if (owned.length || bag.fitted || bag.shelved) bags[id] = bag;
      const k = { ...(o.length ? { owned: o } : {}), ...(some(f) ? { fitted: f } : {}), ...(some(sh) ? { shelved: sh } : {}) };
      if (some(k)) aiKept[id] = k;
    }
    career.aiParts = bags;
    setKept(career, "owned", ownKept);
    setKept(career, "fitted", fitKept);
    setKept(career, "aiParts", aiKept);
  }

  // `career.aiParts` shape only: {teamId: {owned: [], fitted: {}|null, shelved?}}.
  // Catalog filtering is cleanParts' (it needs Parts loaded).
  function cleanAiBags(raw) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const id of Object.keys(raw)) {
      const bag = raw[id];
      if (id === "__proto__" || !bag || typeof bag !== "object" || Array.isArray(bag)) continue;
      out[id] = { owned: Array.isArray(bag.owned) ? bag.owned.filter((k) => typeof k === "string") : [], fitted: obj(bag.fitted) };
      if (obj(bag.shelved)) out[id].shelved = bag.shelved;
    }
    return out;
  }

  // #14980: a save at THIS version whose OWN team this build lacks came from a newer build (stale shell). It cannot be
  // played here, so Career refuses every write of the re-teamed shape while that holds for the raw slot (#16044 V1).
  // An unknown part id or offer needs no lock: `kept` carries it (#16165).
  // `custom` and `legends` join Teams.LIST at run time, so a list without them (or an empty one) proves nothing.
  const RUNTIME_TEAMS = ["custom", "legends"];
  function foreignIds(raw) {
    if (!raw || careerVersion(raw.v) !== CAREER_V || RUNTIME_TEAMS.includes(raw.team)) return false;
    const teams = teamList();
    return !!teams?.length && typeof raw.team === "string" && !!raw.team && !teams.some((t) => t && t.id === raw.team);
  }

  // #16298: a career this build must neither rewrite nor replace. Every file, import and restore path asks this.
  const newerBuild = (raw) => !!raw && (careerVersion(raw.v) > CAREER_V || foreignIds(raw));

  // Fill in every optional key so the rest of the code never guards for undefined,
  // and climb the migration ladder.
  //
  // PURE — it mutates the save it is handed and returns it, but it does NOT write.
  // Career.save() is the one thing that persists, and it knows the slot.
  function migrateCareer(career) {
    if (!career || typeof career !== "object" || Array.isArray(career)) {
      if (career != null) log("warn", "Career save rejected: not an object type=" + (Array.isArray(career) ? "array" : typeof career));
      return null;
    }
    const version = careerVersion(career.v);
    if (version === null) {
      log("warn", "Career save rejected: invalid version marker.");
      return null;
    }
    if (version > CAREER_V) {
      log("warn", "Career save requires a newer build (v" + version + "); update the game to open it. Save preserved.");
      return null;
    }
    let v = version;
    while (v < CAREER_V && CAREER_MIGRATIONS[v]) { CAREER_MIGRATIONS[v](career); log("info", "Career save migrated v" + v + "->v" + (v + 1)); v++; }
    career.v = CAREER_V;
    career.flavour = career.flavour === "myteam" ? "myteam" : "driver";
    // Clamp before truncating: `| 0` wrapped 3e9 to -1294967296 (#6327).
    career.year = yearIn(career.year) || 2026;
    // year0 absent reads as 2026 (Career.seasonsElapsed); a present one is clamped.
    if ("year0" in career) { const y0 = yearIn(career.year0); if (y0) career.year0 = y0; else delete career.year0; }
    career.money = clampTo(finiteNumber(career.money), 0, MONEY_MAX);
    career.rep = Math.max(0, Math.min(100, finiteNumber(career.rep)));
    // Driver identity is read by title/cards and by rating lookups. Keep a
    // malformed existing slot recoverable: JSON can persist objects/functions'
    // JSON-safe cousins in these leaves, and a later template interpolation
    // would throw before the player could reach the import/recovery controls.
    const driver = obj(career.driver) || {};
    driver.name = typeof driver.name === "string" && driver.name ? driver.name : "Your Name";
    driver.code = typeof driver.code === "string" && driver.code ? driver.code : "YOU";
    const num = legacyNumber(driver.num);
    driver.num = Number.isFinite(num) ? Math.max(0, Math.min(999, Math.trunc(num))) : 99;
    career.driver = driver;
    // A missing team defaults as Career.start does: a null here threw on the title
    // screen's `.toUpperCase()` at boot, from an imported row like {"money":100}
    // (slotPayloadOk does not look at the team).
    const teamKnown = (id) => !teamList() || teamList().some((t) => t && t.id === id);
    career.team = typeof career.team === "string" && career.team && teamKnown(career.team) ? career.team : (career.flavour === "myteam" ? "custom" : "haas");
    // THE SEAT IS AN INDEX INTO THE TEAM'S GRID ROW. game.js copies it straight
    // into driverIdx, and makeCars marks the player by `di === driverIdx`, so a
    // hand-edited or imported `seat: 5` / `-1` gridded a race with no player car.
    // MY TEAM's player is always seat 0; a DRIVER seat is clamped to the row.
    career.seat = career.flavour === "myteam" ? 0 : clampSeat(career.seat, career.team);
    career.deal = cleanDeal(career.deal);
    career.seed = finiteNumber(career.seed) | 0;
    // A plain object or the empty season: a number or string here (a hand edit,
    // a partial write) made remapPoints' `season.round =` throw in strict mode,
    // and Career.load() runs at boot uncaught — one bad slot stopped the game.
    career.season = remapPoints(obj(career.season) || { round: 0, pts: {}, teamPts: {}, driverCodes: {} });
    // A career season never carries a frozen rules snapshot (that is the
    // standalone Season screen's). An imported one with a huge `round` made
    // SeasonCal.netPts loop `round` times, so it is dropped on the way in.
    delete career.season.config;
    career.owned = Array.isArray(career.owned) ? career.owned : [];
    career.fitted = career.fitted && typeof career.fitted === "object" ? career.fitted : {};
    career.aiParts = cleanAiBags(career.aiParts);
    cleanParts(career);
    // Only object rows: a null or a number in the ledger threw on the first
    // `r.round` read in the history screen (and history on the title screen's
    // Career.slots(); offers and moves the same way).
    const rows = (a) => (Array.isArray(a) ? a.filter(obj) : []);
    // First row per round: sponsorAt sums every row, so a duplicate paid twice (#11205).
    // cleanResult leaves `r` an integer or absent; a row without one stays.
    const seen = new Set();
    career.results = rows(career.results).map(cleanResult).filter(({ r }) => {
      if (r == null) return true;
      if (seen.has(r)) return false;
      seen.add(r);
      // Advance past stamped rows as we go so a reset cannot block every race.
      if (career.season.round <= r) career.season.round = r + 1;
      return true;
    });
    career.history = rows(career.history);
    career.tally = cleanTally(career.tally, career.history);
    career.dev = devMap(career.dev);
    career.tdev = numMap(career.tdev, -TDEV_LIMIT, TDEV_LIMIT);
    career.seats = seatMap(career.seats);
    cleanOffers(career);
    career.obj = career.obj && typeof career.obj === "object" ? career.obj : null;
    // Which of the round's three briefs was chosen, {round, i}. No CAREER_V rung:
    // absent reads as index 0, which is the kind the single dealt brief always
    // was, so a save written before the choice existed keeps the brief it had.
    career.objPick = obj(career.objPick);
    // Last round that consumed the post-race media prompt; null = never (#13577).
    if (!("mediaRound" in career)) career.mediaRound = null;
    else if (career.mediaRound != null) {
      const mr = Math.trunc(finiteNumber(career.mediaRound));
      career.mediaRound = Number.isFinite(mr) && mr >= 0 ? mr : null;
    }
    // #13592, CareerMedia's ±50. No CAREER_V rung: absent is 0, so an older build still opens the save.
    // Present keys only: a legacy save keeps its exact bytes (save-file-golden round-trips).
    for (const k of ["rivalHeat", "mateRel"]) if (k in career) career[k] = clampTo(finiteNumber(career[k]), -50, 50);
    if ("rivalHeatId" in career && !(typeof career.rivalHeatId === "string" && career.rivalHeatId)) career.rivalHeatId = null;
    career.budgetLvl = clampTo(Math.trunc(finiteNumber(career.budgetLvl)), 0, BUDGET_LVL_MAX);
    career.facility = clampTo(Math.trunc(finiteNumber(career.facility)), 0, FACILITY_LIMIT);
    career.moves = rows(career.moves);
    career.talks = cleanTalks(career.talks);
    if ("preseason" in career) career.preseason = cleanPreseason(career.preseason);
    // MY TEAM's hired seat: rows or null — `roster: {}` threw in wageBill().
    // Its numbers as cleanDeal's: wageBill() sums `salary`, and one "x" turned
    // career.money into NaN, saved as null and read back as 0.
    career.roster = Array.isArray(career.roster) ? rows(career.roster).filter(namedDriver).map((d) => {
      d.num = clampTo(Math.trunc(finiteNumber(d.num)), 0, 999);
      d.salary = salaryIn(d.salary);
      d.left = clampTo(Math.trunc(finiteNumber(d.left)), 0, YEARS_MAX);
      if (obj(d.pending)) d.pending.ask = salaryIn(d.pending.ask);
      else d.pending = null;
      return d;
    }) : null;
    const stake = career.briefStake;
    career.briefStake = stake && Number.isInteger(stake.year) && Number.isInteger(stake.round) && stake.round >= 0
      ? { year: stake.year, round: stake.round, committed: stake.committed === true, escrow: stake.escrow === 50 ? 50 : 0,
        ...(stake.escrow === 50 && stake.taken === 0 ? { taken: 0 } : {}) } : null;
    const picks = career.sponsorPicks;
    career.sponsorPicks = {};
    if (picks && typeof picks === "object" && !Array.isArray(picks))
      for (const key of Object.keys(picks).slice(0, 1024))
        if (/^\d{4,8}:\d{1,3}$/.test(key) && (picks[key] === 0 || picks[key] === 1)) career.sponsorPicks[key] = picks[key];
    // Unique safe window ids — junk in paidSponsors permanently blocks settleSponsor.
    const paidRaw = Array.isArray(career.paidSponsors) ? career.paidSponsors : [];
    career.paidSponsors = [...new Set(paidRaw.filter((id) => Number.isSafeInteger(id) && id >= 0 && id < PAID_SPONSORS_MAX))].slice(0, PAID_SPONSORS_MAX);
    if (career.myTeamIdentity && typeof CareerTeamIdentity !== "undefined") career.myTeamIdentity = CareerTeamIdentity.sanitize(career.myTeamIdentity);
    const end = career.ended;   // #10581; absent = running
    if (typeof end?.reason === "string" && /^(cap|retired)$/.test(end.reason) && Number.isInteger(end.year)) career.ended = { reason: end.reason, year: end.year };
    else delete career.ended;
    // #10893: spare a running career already past the cap. One boolean. Ended stays ended.
    if (SPARE_PAST_CAP && career.tally.seasons >= CAREER_SEASON_CAP && (!career.ended || career.capExempt === true)) career.capExempt = true;
    else delete career.capExempt;
    const winter = career.winterReport;
    if (winter && typeof winter === "object" && Number.isInteger(winter.year)) {
      const text = (v) => typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, "").slice(0, 120) : "";
      const stat = (v) => Number.isFinite(v) ? Math.max(-100, Math.min(100, v)) : 0;
      career.winterReport = { year: winter.year, eraChanged: winter.eraChanged === true, explanation: typeof winter.explanation === "string" ? winter.explanation.slice(0, 500) : "", carBuildsChanged: winter.carBuildsChanged === true,
        team: winter.team && typeof winter.team === "object" ? { id: text(winter.team.id), before: stat(winter.team.before), after: stat(winter.team.after) } : null,
        drivers: rows(winter.drivers).slice(0, 2).map((d) => { const axes = {}; for (const key of ["pace", "craft", "awareness", "consistency", "experience"]) { const a = d.axes && d.axes[key] || {}; const before = stat(a.before), after = stat(a.after); axes[key] = { before, after, delta: after - before }; } return { code: text(d.code), name: text(d.name), player: d.player === true, axes }; }),
        teams: rows(winter.teams).slice(0, 3).map((t) => { const before = stat(t.before), after = stat(t.after); return { id: text(t.id), name: text(t.name), before, after, delta: after - before, rankBefore: Math.max(1, Math.min(30, finiteNumber(t.rankBefore) | 0)), rankAfter: Math.max(1, Math.min(30, finiteNumber(t.rankAfter) | 0)) }; }) };
    } else delete career.winterReport;
    return career;
  }

  function migrateSeasonPoints(season) {
    if (!season) return season;
    remapPoints(season);
    return season;
  }

  function migrateLicence(raw) {
    const stamped = {}, src = raw && raw.stamped && typeof raw.stamped === "object" ? raw.stamped : {};
    for (const id of ["club", "national", "super", "legend"]) {
      const ts = src[id];
      if (Number.isFinite(ts) && ts > 0) stamped[id] = ts;
    }
    return { v: 1, stamped };
  }
  const cloneJson=(v)=>JSON.parse(JSON.stringify(v));

  function sameSeasonValue(a, b) {
    const pending = [[a, b]];
    while (pending.length) {
      const [left, right] = pending.pop();
      if (Object.is(left, right) || left === right) continue;
      if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
      // {} and [] have the same key count; an array only matches an array (#10224 C18).
      if (Array.isArray(left) !== Array.isArray(right)) return false;
      const keys = Object.keys(left);
      if (keys.length !== Object.keys(right).length) return false;
      for (const key of keys) {
        if (!Object.hasOwn(right, key)) return false;
        pending.push([left[key], right[key]]);
      }
    }
    return true;
  }

  // Older recovery files sometimes copied the career's season into the standalone field.
  function recoverySeasonAlias(career, season) {
    return M4.isObj(career?.season) && sameSeasonValue(career.season, season);
  }
  // SaveSchemaRegistry career validator: clone before migrateCareer because the
  // ladder mutates in place and a validation pass must not touch live cache data.
  function validateCareerSave(v) {
    if (v == null) return true;
    if (typeof v !== "object" || Array.isArray(v)) return false;
    try {
      const c = cloneJson(v);
      return migrateCareer(c) !== null;
    } catch (_) { return false; }
  }

  // THE SEASON OBJECT'S ONE FIELD LIST (#7337). `apex26.season` and
  // `career.season` share this shape; every reader or cleaner used to keep its
  // own list, so a new field was lost on backup or recovery unless someone
  // updated the right one (`you`, #7309). scope: who writes it; backup: a
  // standalone backup/recovery file carries it; clean: the value or undefined
  // (drop), null where a dedicated cleaner owns the field (bounded maps,
  // config, the qualifying grid and its stamps); group "quali": the grid and
  // its ownership stamps, which travel together. Row order is the backup
  // output order. tests/unit/season-fields.test.mjs pins every write site.
  const SEASON_ID_RE = /^[A-Za-z0-9_.:-]{1,48}$/;
  const seasonId = (v) => (typeof v === "string" && SEASON_ID_RE.test(v) ? v : undefined);
  const row = (scope, backup, clean, group) => Object.freeze({ scope, backup, clean: clean || null, group: group || null });
  const quali = () => row("both", true, null, "quali");   // js/race/quali-model.js
  const SEASON_FIELDS = Object.freeze({
    round: row("both", true), pts: row("both", true), teamPts: row("both", true),
    driverCodes: row("both", true), finishes: row("both", true), roundPts: row("both", true),
    config: row("standalone", true),
    you: row("both", true, seasonId),                 // SeasonCal.seatPlayer
    stage: row("both", true, (v) => (v === "race" ? "race" : undefined)),
    lastFl: row("both", true, seasonId),
    seed: row("both", true, (v) => (Number.isInteger(v) && v > 0 && v <= 0xFFFFFFFF ? v : undefined)),
    qualiOrder: quali(), qualiTrack: quali(), qualiMode: quali(), qualiSeat: quali(),
    startedRound: row("career", false), calIds: row("career", false),   // career.js; ride the career slot
    sprintOrder: row("both", false),                  // legacy: SeasonCal.resume deletes it
  });
  const SEASON_BACKUP_KEYS = Object.freeze(Object.keys(SEASON_FIELDS)
    .filter((k) => SEASON_FIELDS[k].backup && SEASON_FIELDS[k].scope !== "career"));
  // A season's rules. opts[0] is the value an unknown one normalises to
  // (SeasonCal.normalize; laps' default is SeasonCal.DEFAULT_LAPS, also 3).
  // Id lists have no option set: both readers filter them to known circuits.
  const SEASON_CONFIG = Object.freeze({
    trackIds: Object.freeze({ ids: true }),
    quali: Object.freeze({ opts: Object.freeze([true, false]) }),
    sprint: Object.freeze({ opts: Object.freeze([false, true, "rounds"]) }),
    sprintIds: Object.freeze({ ids: true }),
    laps: Object.freeze({ opts: Object.freeze([3, 5, 10, 25, 57]) }),
    points: Object.freeze({ opts: Object.freeze(["modern", "classic"]) }),
    flPoint: Object.freeze({ opts: Object.freeze([false, true]) }),
    drop: Object.freeze({ opts: Object.freeze([0, 2, 3]) }),
  });

  // A SAVED SETUP SHEET (careerSetup.<flavour>.<slot>.<team>, #16337): its limits are written here once. The save
  // registry, CareerBackup, CareerRestorePoints and the FILES page read them, so a backup never holds a sheet a restore
  // refuses. What each does past PER_SLOT is its own (test-pinned: career-setup-file.test.mjs).
  const TEAM_ID = "[A-Za-z0-9_-]{1,64}", TEAM_RE = new RegExp("^" + TEAM_ID + "$"), CHARS_MAX = 4096;
  const plain = (v) => !!obj(v) && !Object.hasOwn(v, "__proto__");
  const SETUP = Object.freeze({ TEAM_ID, CHARS_MAX, PER_SLOT: 12, plain,
    ok: (team, v) => TEAM_RE.test(team) && plain(v) && JSON.stringify(v).length <= CHARS_MAX });

  // tallyOf derives a tally from history (cleanTally, and Career.tallyOf's fallback for a career without one, #10224 C17).
  return { migrateCareer, migrateLicence, tallyOf, migrateSeasonPoints, remapPoints, roundMap, finishMap, CAREER_V,
           SPARE_PAST_CAP, CAREER_SEASON_CAP,
           careerVersion,cloneJson,foreignIds,newerBuild,dropKept,SEASON_FIELDS, SEASON_BACKUP_KEYS, SEASON_CONFIG, SEASON_ID_RE,
           validateCareerSave, sameSeasonValue, recoverySeasonAlias, SETUP,
           LIMITS: Object.freeze({ TDEV_MAX: TDEV_LIMIT, DEV_MAX: DEV_LIMIT, EXP_MAX: EXP_LIMIT, MONEY_MAX, SALARY_MAX, FACILITY_MAX: FACILITY_LIMIT, BONUS_MAX, YEARS_MAX, BUDGET_LVL_MAX, PAID_SPONSORS_MAX, YEAR_MIN, YEAR_MAX,
             LOGO_CHARS_MAX: 400000 }) };   // the MY TEAM emblem as a data URL: upload shrinks to it, career and import check it (#16307)
})();
Object.freeze(SaveMigrate);
