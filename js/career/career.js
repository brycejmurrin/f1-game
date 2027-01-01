/* Apex 26 — CAREER core: the `apex26.career.<flavour>.0..2` saves (three DRIVER slots and three MY TEAM slots, one live at a time), the credits economy, driver an… */
const Career = (function () {
  "use strict";


const { store, seasonDriverId, migrateCareer } = GameStore;
const clamp = M4.clamp;


const START_MONEY = { driver: 1200, myteam: 2000 };
const START_REP = { driver: 30, myteam: 50 };


const PRIZE = [900, 700, 560, 460, 380, 320, 270, 230, 200, 170];
const PRIZE_MID = 120;    // P11..P15
const PRIZE_TAIL = 80;    // P16+


// Research costs a multiple of the catalog price: the catalog says what a part
// is WORTH, this one number sets the pace of the whole economy.
const RESEARCH_MULT = 3;


const BUDGET_MULT = [1.0, 1.15, 1.35, 1.6];
const BUDGET_UPGRADE = [2500, 5000, 9000];   // cost to reach level 1 / 2 / 3




// Team development: stat points, 0.25 % pace each. TDEV_MAX is the import clamp;
// a winter climbs to TDEV_REACH ±3 (±0.75 %, ~0.8 of a tier step as raced; #5047, docs/CAREER.md).
const TDEV_MAX = 8;
const TDEV_SHOVE = 2;
const TDEV_REACH = 3;   // the fixed point of tdevStep(x, ±TDEV_SHOVE); pinned by career-parts-regs.test.mjs
const TDEV_TO_PACE = 0.0025;
// One skill for every team when the winter report ranks cars: the grid mean (SKILL_BASE + 0.84 x SKILL_SPAN, js/data/driver-ratings.js).
const RANK_SKILL = 0.968;

const MYTEAM_WORKS = 900;

const FREE_AGENTS = [
  { name: "Matteo Ferrante", code: "FER2", num: 21, tier: 1, ask: 95 },
  { name: "Kai Lindqvist",   code: "LNQ",  num: 34, tier: 1, ask: 84 },
  { name: "Diego Salazar",   code: "SLZ",  num: 19, tier: 2, ask: 62 },
  { name: "Tom Ashcroft",    code: "ASH",  num: 46, tier: 2, ask: 55 },
  { name: "Yuki Nakamura",   code: "NKM",  num: 52, tier: 3, ask: 38 },
  { name: "Pierre Duval",    code: "DVL",  num: 28, tier: 3, ask: 33 },
  { name: "Ravi Chandra",    code: "CHD",  num: 61, tier: 4, ask: 22 },
  { name: "Sam Okonkwo",     code: "OKO",  num: 73, tier: 4, ask: 18 },
];
function freeAgents() { return FREE_AGENTS.slice(); }

const OBJ_BONUS = 150;
const OBJ_REP = 2;




// RACE CRAFT — HOW the result was obtained, paid in REPUTATION and never in money.
// Reputation is the seat gate and money is the parts gate; charging a scruffy race
// to the balance would bill it twice, since a scruffy race already cost positions
// and therefore prize money. Deductions are limited to what the sim can attribute
// to the PLAYER'S OWN INPUTS: track limits, the time penalties those earned, and
// wall contact. There is deliberately NO retirement term — every DNF here is a
// Reliability.arm() draw, "accident" included (js/race/reliability.js), so nothing
// retires a car for how it was driven and a DNF term would price a dice roll.
// Car-to-car contact is the one term we cannot apportion (being hit looks exactly
// like hitting), so it is the lightest and is scaled by the worst impact.
const CRAFT_CUT = 0.10;      // per counted track-limits cut
const CRAFT_PEN = 0.07;      // per second of time penalty — one +5s is 0.35
const CRAFT_HIT = 0.12;      // per car contact, times the worst impact (0..1)
const CRAFT_WALL = 0.20;     // per fresh wall strike above a graze
const CRAFT_BASE = 0.75;     // the score a round must beat to pay anything at all
const CRAFT_REP = 6;         // reputation per unit of craft either side of BASE
// Asymmetric on purpose: a faultless race is worth twice what the scruffiest one
// costs, because the contact term can fire on a driver who was merely hit. BOTH
// bounds must be reachable — CRAFT_REP has to be at least 1/(1-BASE) times MAX or
// the ceiling is decorative and the channel is silently symmetric.
const CRAFT_REP_MIN = -0.75, CRAFT_REP_MAX = 1.5;

const HISTORY_MAX = 10;
const CAREER_SEASONS = 5;   // then read-only (#10581)
const DEV_MAX = 12;
const EXP_MAX = 40;


const teamOf = (id) => Teams.LIST.find((t) => t.id === id);
const driverRec = (d) => ({ name: d.name, code: d.code, num: d.num });


let career = null;        // the loaded save, or null
let engaged = false;
function engage(on) { engaged = !!on && !calendarProtection && writerStatus().ok; adoptTeamIdentity(); if (applyRegs()) save({ migration: true }); identityChanged(); }
function inCareer() { return engaged && career != null && !calendarProtection; }


// Career draws never touch simRnd(): consuming that stream here would make a
// career's existence change seeded race results. A STATELESS hash has no cursor
// to persist, so a save/load round-trip cannot desync it.
function hash(seed, ...parts) {
  return Hash32.unit(seed, ...parts);
}
function rnd(...parts) {
  return hash(career ? career.seed : 0, ...parts);
}
// The seed for draws keyed only by (seed, round, driver) — qualifying luck and
// reliability. season.round resets at rollover and career.seed never changes,
// so without the year every season would replay the same retirements at the
// same rounds. The first season (2026) keeps the bare seed.
function seasonSeed() {
  if (!career) return 0;
  const k = (career.year | 0) - 2026;
  return (k ? (career.seed ^ Math.imul(k, 0x9E3779B1)) : career.seed) >>> 0;
}




// SIX SAVES: three DRIVER slots and three MY TEAM slots, `apex26.career.<flavour>.<i>`
// one key each, `apex26.careerSlot` naming the live one as "flavour:index".
// Separate keys, not one array: localStorage writes the WHOLE value per save(),
// and a quota failure would lose six saves instead of one. Separate SETS, not
// six shared slots: the two modes are different games and must never compete
// for room.
const SLOTS = 3;                                  // per flavour
const FLAVOURS = ["driver", "myteam"];
const flavourIn = (f) => (f === "myteam" ? "myteam" : "driver");
const slotKey = (f, i) => `career.${flavourIn(f)}.${i | 0}`;
const slotIn = (i) => clamp(i | 0, 0, SLOTS - 1);
// THE scoring predicate (#10580): classified (or, unstamped, not retired) and
// not disqualified. settleRound's prize/points, the objectives, the season
// table, the experience sheet and the ceremony podium all read this one gate.
const scored = (c) => !c.dsq && (c.classified != null ? !!c.classified : !c.retired);
// The round brief ("clean") and the stored clean fact. A zero cut or penalty
// is clean; a retired or DSQ car is not.
const cleanRace = (pl) => !pl.retired && !pl.dsq && !(pl.cuts | 0) && !(pl.penalty | 0);
// Ahead of the team-mate. n is the season-goal rule (matePos == null is met).
// The race brief passes n false: only a missing mate object is met, and
// matePos null or 0 compares as a number. The two rules are pinned.
const ahead = (pos, mp, n, mate) => (n ? mp == null : !mate) || pos < mp;
let slotIdx = 0;
let slotFlavour = "driver";
let careerRevision = null;
let careerConflict = false;
let calendarProtection = null;
const protectedRaw = new Map();
function writerStatus() { return store.careerWriteStatus ? store.careerWriteStatus() : { ok: true }; }
function blocked() { return careerConflict || !!calendarProtection || !writerStatus().ok; }


const liveSlotKey = () => slotKey(slotFlavour, slotIdx);
const currentRevision = () => store.keyRevision ? store.keyRevision(liveSlotKey()) : null;
function armRevision() { careerRevision = currentRevision(); careerConflict = false; }
// Another tab wrote the live slot since this one last read or wrote it.
const stale = () => careerRevision != null && currentRevision() !== careerRevision;

const identityListeners = new Set();
let identityRevision = 0;
function identityChanged() { ++identityRevision; for (const fn of identityListeners) fn(); }
function onIdentityChange(fn) { identityListeners.add(fn); return () => identityListeners.delete(fn); }
function adoptTeamIdentity() {
  if (career && career.flavour === "myteam" && typeof CareerTeamIdentity !== "undefined") {
    career.myTeamIdentity = career.myTeamIdentity ? CareerTeamIdentity.sanitize(career.myTeamIdentity) : CareerTeamIdentity.capture(store);
  }
}
// A held null logo is "no logo", never the GP one (#5657).
function identityValue(key, fallback) {
  const id = inCareer() && career.flavour === "myteam" && career.myTeamIdentity;
  if (!id || !Object.hasOwn(id, key)) return fallback;
  return id[key] != null || key === "customLogo" ? id[key] : fallback;
}
function setIdentityValues(values, driver) {
  if (!inCareer() || career.flavour !== "myteam" || blocked() || stale() || typeof CareerTeamIdentity === "undefined") return false;
  const cleaned = {};
  for (const [key, value] of Object.entries(values)) {
    const field = CareerTeamIdentity.value(key, value);
    if (field === undefined) return false;
    // The import sanitizer can trim an oversized list. An explicit Garage save
    // must refuse the operation instead of fitting an id the slot discarded.
    if (Array.isArray(value) && Array.isArray(field) && value.length !== field.length) return false;
    cleaned[key] = field;
  }
  if (driver != null && !career.driver) return false;
  if (!commit(() => {
    adoptTeamIdentity();
    Object.assign(career.myTeamIdentity, cleaned);
    if (driver != null) {
      const d = career.driver;
      career.driver = {
        name: String(driver.name || d.name).slice(0, 22),
        code: String(driver.code || d.code || "YOU").toUpperCase().slice(0, 3),
        num: clamp((driver.num | 0) || d.num || 99, 1, 99)
      };
    }
  })) return false;
  identityChanged(); return true;
}
function setIdentityValue(key, value, driver) { return setIdentityValues({ [key]: value }, driver); }
function data() { return career; }
function conflicted() { return blocked(); }
// A career EXISTS (save on disk). For "career rules apply now", use inCareer().
function active() { return career != null; }
function slot() { return { flavour: slotFlavour, i: slotIdx }; }

function saveVersion(raw) {
  return typeof SaveMigrate !== "undefined" && SaveMigrate.careerVersion ? SaveMigrate.careerVersion(raw.v) : Number(raw.v);
}
function migrateSlots() {
  const found = [];
  const legacy = store.get("career", null);
  if (legacy) found.push({ source: "career", value: legacy });
  for (let i = 0; i < SLOTS; i++) {
    const c = store.get(`career.${i}`, null);
    if (c) found.push({ source: `career.${i}`, value: c });
  }
  if (!found.length) return;
  for (const item of found) {
    const c = item.value;
    if (typeof CareerPlanning !== "undefined" && CareerPlanning.protect(c, Tracks.LIST || [])) continue;
    // A save this build cannot open stays at its source key (#6327): moving a
    // "damaged" marker cleared the legacy key and left a slot nothing reads.
    if (!c || typeof c !== "object" || Array.isArray(c)) continue;
    const v = saveVersion(c);
    if (v == null || Number.isNaN(v) || v > GameStore.CAREER_V) continue;
    const f = flavourIn(c && c.flavour);
    // A migration killed between its two writes left the copy in a slot: clear the
    // source, never relocate it twice (#11281 H5).
    const json = JSON.stringify(c);
    if (Array.from({ length: SLOTS }, (_, k) => store.get(slotKey(f, k), null)).some((s) => s && JSON.stringify(s) === json)) {
      store.set(item.source, null, { migration: true }); continue;
    }
    // Never overwrite: a set that already holds saves is the current layout, and
    // a stale key left behind by a half-finished migration must not clobber it.
    const i = firstFree(f);
    if (i < 0 || !store.set(slotKey(f, i), c, { migration: true })) continue;
    store.set(item.source, null, { migration: true });
  }
}
// "newer" | "damaged" (JSON migrateCareer rejects): OCCUPIED, never empty (B1 #4535).
const blockedSlot = (f, i) => {
  const raw = store.get(slotKey(f, i), null);
  if (raw == null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return "damaged";
  const v = saveVersion(raw);
  if (v == null || Number.isNaN(v)) return "damaged";
  return v > GameStore.CAREER_V ? "newer" : null;
};
const unsupportedSlot = (f, i) => blockedSlot(f, i) != null;
// #16044 V1: a newer build's career for a team this build lacks. It plays a re-teamed copy but never writes over it.
const foreignSlot = (f, i) => SaveMigrate.foreignIds(store.get(slotKey(f, i), null));
const heldSlot = (f, i) => unsupportedSlot(f, i) || foreignSlot(f, i);
const newerSave = () => !!career && foreignSlot(slotFlavour, slotIdx);
const blockedReason = (f, i) => (blockedSlot(f, i) === "damaged" ? "damaged" : "newer-version");
// #3559: only trust a string captured raw — null means cache-only (quota write-back failed).
const readSlot = (f, i) => { const key = slotKey(f, i); let c = store.get(key, null); const pr = protectedRaw.get(key); if (typeof pr === "string" && store.raw && store.raw(key) === pr) c = JSON.parse(pr); return migrateCareer(c && SaveMigrate.cloneJson(c)); };


if (store.subscribe) store.subscribe((change) => {
  // RETRY SAVE rewrites our own object: not a foreign change (#4823).
  if (change.local && career && change.key === liveSlotKey() && store.get(change.key, null) === career) {
    if (!careerConflict) armRevision();
    return;
  }
  if (!change.foreign) return;
  if (change.restoredBatch) {
    const keys = Array.isArray(change.keys) ? change.keys : [];
    if (!keys.some((k) => k === "careerSlot" || k.indexOf("career.") === 0)) return;
    // Mirror restoration writes the whole batch before this notification. A
    // non-default slot and its pointer can therefore be loaded coherently now;
    // the per-key notifications above cannot do that because careerSlot is not
    // itself the live save key. Never switch an engaged career underneath play.
    if ((engaged || calendarProtection) && career) {
      const mine = keys.indexOf(liveSlotKey()) !== -1;
      // #14980: the boot restore of this slot is no second tab: with nothing saved since load(), take it in place.
      const live = String(store.get("careerSlot", "driver:0")).split(":");
      const fresh = mine && engaged && !calendarProtection && !careerConflict && !touched &&
        flavourIn(live[0]) === slotFlavour && slotIn(live[1]) === slotIdx && readSlot(slotFlavour, slotIdx);
      if (fresh) {
        career = adoptCalendar(fresh); engaged = !calendarProtection;
        adoptTeamIdentity(); armRevision(); applyRegs(); identityChanged();
      } else if (mine || keys.indexOf("careerSlot") !== -1) careerConflict = true;
      return;
    }
    load();
    return;
  }
  if (!change.clear && change.key !== liveSlotKey()) return;
  if ((engaged || calendarProtection) && career) {
    // A restored key is judged by its restoredBatch, which always follows.
    if (!change.restored) careerConflict = true;
    return;
  }
  calendarProtection = null;
  career = change.clear ? null : adoptCalendar(readSlot(slotFlavour, slotIdx));
  armRevision();
  identityChanged(); applyRegs();   // like every other swap (#12894 R1)
});


// Reading a save never writes (#7338 C): a menu hint, an import refresh or a
// restored batch may call load() at any time and storage stays byte-identical.
// The boot's persistMigrations() is the one place the climbed shapes reach disk.
let pendingPointer = null;   // the slot load() fell back FROM, for persistMigrations to repoint
let touched = false;         // a non-migration save since load() (#14980)
// The first readable slot in FLAVOURS order: where load() lands when the pointed slot is empty.
function firstSaved() {
  for (const f of FLAVOURS) for (let i = 0; i < SLOTS; i++) { const c = readSlot(f, i); if (c) return [f, i, c]; }
  return null;
}
function load() {
  const live = String(store.get("careerSlot", "driver:0")).split(":");
  slotFlavour = flavourIn(live[0]);
  slotIdx = slotIn(live[1]);
  pointerHeld = false;
  pendingPointer = null;
  touched = false;
  const wanted = [slotFlavour, slotIdx];
  career = readSlot(slotFlavour, slotIdx);
  const keepPointer = !career && unsupportedSlot(slotFlavour, slotIdx);
  const first = !career && firstSaved();
  if (first) { [slotFlavour, slotIdx, career] = first; if (!keepPointer) pendingPointer = wanted; }
  calendarProtection = null;
  adoptCalendar(career);
  adoptTeamIdentity();
  armRevision();
  applyRegs();
  identityChanged();
  return career;
}
// Boot, once: move legacy keys into slots, load, repoint a fallen-back pointer and
// persist the migrated shape. migrateCareer() is pure (it must not write, or
// reading a slot would rewrite the key it was migrated FROM), so without this a
// v0 save would migrate in memory on every boot and never on disk, and the next
// build's ladder would start from v0 again.
function persistMigrations() {
  migrateSlots(); load();
  const wanted = pendingPointer;
  pendingPointer = null;
  if (wanted) holdPointer(wanted) || setLive({ migration: true });
  booting = true;
  try { save({ migration: true }); } finally { booting = false; }
  return career;
}
function setLive(options) { pointerHeld = false; store.set("careerSlot", `${slotFlavour}:${slotIdx}`, options); }
// #2193: a live slot whose key is missing at boot may still be in the IndexedDB
// mirror. Falling through to another slot must not durably repoint careerSlot
// before that restore runs (it skips a present key), or the player lands in a
// different career for good. Play the fallback in memory; once the mirror
// settles, persist it only if the wanted slot never came back — a restoredBatch
// load() in between re-reads the untouched pointer and selects the original.
let pointerHeld = false;
function holdPointer(wanted) {
  const m = store.mirror;
  if (!m || m.settled !== false || !m.ready || typeof m.ready.then !== "function") return false;
  pointerHeld = true;
  m.ready.then(() => { if (!pointerHeld) return; pointerHeld = false; if (!readSlot(wanted[0], wanted[1])) setLive({ migration: true }); });
  return true;
}
let lastSave = { ok: true, durable: true, reason: null };
let sealing = false, booting = false;
const isEnded = () => !!(career && career.ended);
function writeResult(key, value, options) {
  if (typeof store.write === "function") return store.write(key, value, options);
  const durable = store.set(key, value, options) !== false;
  return { ok: true, durable, reason: durable ? null : (store.broken || "Error") };
}
function save(options) {
  const ownership = writerStatus();
  if (!ownership.ok) { lastSave = ownership; return career; }
  if (calendarProtection) { lastSave = { ok: false, durable: false, reason: "calendar-unavailable" }; return career; }
  if (unsupportedSlot(slotFlavour, slotIdx)) {
    lastSave = { ok: false, durable: false, reason: blockedReason(slotFlavour, slotIdx) };
    return career;
  }
  const endedMig = isEnded() && !sealing;   // persistMigrations still writes an ended save (#14127)
  if (endedMig && !booting) {
    if (!options?.migration) lastSave = { ok: false, durable: false, reason: "ended" };
    return career;
  }
  const auto = options?.migration || options?.leaving;   // not a player's own change
  if (newerSave()) {
    if (!auto) lastSave = { ok: false, durable: false, reason: "newer-version" };
    return career;
  }
  const kept = lastSave;
  if (!auto) touched = true;
  if (career) {
    // A storage event invalidates GameStore's parsed cache, but this module owns a
    // long-lived object reference. Never write that reference over a newer save
    // from another tab. There is no meaningful merge for two diverged seasons;
    // refusing the stale write is the only lossless choice.
    const now = currentRevision();
    if (careerConflict || (careerRevision != null && now !== careerRevision)) { careerConflict = true; lastSave = { ok: false, durable: false, reason: "conflict" }; }
    else { lastSave = writeResult(liveSlotKey(), career, options); armRevision(); }
  }
  if (endedMig && !careerConflict) lastSave = kept;
  return career;
}
function saveStatus() { return { ...lastSave }; }
const saveKept = () => lastSave.ok !== false && lastSave.durable !== false;
// A decision is kept durably or restored in place (season alias kept) (#5657).
const snap = () => SaveMigrate.cloneJson(career);
function commit(apply) { const before = snap(); apply(); return keep(before); }
function copyOwn(target, source) {
  for (const k of Object.keys(target)) if (!Object.hasOwn(source, k)) delete target[k];
  Object.assign(target, source);
}
function keep(before) {
  save({ requireDurable: true });
  if (saveKept()) return true;
  const seasonRef = career.season;
  copyOwn(career, before);
  if (seasonRef && career.season) { copyOwn(seasonRef, career.season); career.season = seasonRef; }
  return false;
}
// A deleted slot's setup sheets go with it.
function dropSheets(f, n) {
  if (typeof store.knownKeys !== "function") return;
  const prefix = `careerSetup.${f}.${n}.`;
  for (const k of store.knownKeys()) if (k.startsWith(prefix)) store.set(k, undefined);
}
// Wipes the LIVE slot only. The other five are untouched — deleting one career
// must never be a way to lose the others.
function clear() {
  // deleteSlot() of the live slot nulls the career and repoints the slot: a clear() then
  // would wipe the OTHER save it now names (#11945 A3).
  if (!career) return { ok: false, durable: false, reason: "no-career" };
  const ownership = writerStatus();
  if (!ownership.ok) return (lastSave = ownership);
  if (calendarProtection) return { ok: false, durable: false, reason: "calendar-unavailable" };
  const now = currentRevision();
  if (careerConflict || (careerRevision != null && now !== careerRevision)) {
    careerConflict = true;
    lastSave = { ok: false, durable: false, reason: "conflict" };
    return lastSave;
  }
  // Write first: a refused delete leaves the career in memory (still on disk), not a ghost-cleared one.
  lastSave = writeResult(liveSlotKey(), null);
  if (!lastSave.ok) return lastSave;
  if (lastSave.durable) dropSheets(slotFlavour, slotIdx);
  career = null; armRevision(); applyRegs(); identityChanged();
  return lastSave;
}

function slotInfo(c, f, i) {
  const blocked = blockedSlot(f, i);
  if (blocked) {
    const damaged = blocked === "damaged";
    return {
      flavour: f, i, used: true, unsupported: true,
      ...(damaged ? { damaged: true } : {}),
      live: false,
      teamName: damaged ? "DAMAGED SAVE" : "UPDATE REQUIRED",
      code: "", name: damaged ? "Unreadable save" : "Newer save",
      year: damaged ? "Kept on device" : "Newer build",
      round: 0, rounds: 0, money: 0, seasons: 0, wins: 0, titles: 0
    };
  }
  if (!c) return { flavour: f, i, used: false };
  const team = teamOf(c.team);
  const { seasons, titles, wins } = recordOf(c);
  return {
    flavour: f, i, used: true, year: c.year,
    live: f === slotFlavour && i === slotIdx,
    round: c.season.round, rounds: calendarOf(c).length,
    pendingOffers: !!c.offers?.length,
    team: c.team,
    teamName: c.myTeamIdentity?.customTeam?.name
      || (f === "myteam" ? Teams.DEFAULT_CUSTOM?.name || "My Team" : team?.name || (c.team == null ? "" : String(c.team))),
    code: c.driver ? c.driver.code : "", name: c.driver ? c.driver.name : "",
    money: c.money, rep: c.rep,
    ended: c.ended?.reason,
    seasons, titles, wins
  };
}
// One flavour's three, or all six when asked for neither.
function slots(flavour) {
  const fl = flavour == null ? FLAVOURS : [flavourIn(flavour)];
  const out = [];
  for (const f of fl)
    for (let i = 0; i < SLOTS; i++) {
      const live = f === slotFlavour && i === slotIdx && career;
      out.push(slotInfo(live ? career : readSlot(f, i), f, i));
    }
  return out;
}
// Occupancy only: a damaged or newer slot holds a value, so it stays "used" as in slotInfo.
const occupied = (f, i) => (f === slotFlavour && i === slotIdx && career) || store.get(slotKey(f, i), null) != null;
function firstFree(flavour) {
  const f = flavourIn(flavour);
  for (let i = 0; i < SLOTS; i++) if (!occupied(f, i)) return i;
  return -1;
}
// slots(flavour).filter(used).length without a clone and migrate per slot (#12468 P1):
// a slot is used exactly when it holds a value (an empty key is the only used:false).
function usedCount(flavour) {
  const fl = flavour == null ? FLAVOURS : [flavourIn(flavour)];
  let n = 0;
  for (const f of fl) for (let i = 0; i < SLOTS; i++) if (occupied(f, i)) n++;
  return n;
}

function selectSlot(flavour, i) {
  const f = flavourIn(flavour);
  const n = slotIn(i);
  if (unsupportedSlot(f, n)) {
    lastSave = { ok: false, durable: false, reason: blockedReason(f, n) };
    return saveStatus();
  }
  if (career && (f !== slotFlavour || n !== slotIdx)) {
    // Durable or no switch: a quota miss reads ok:true, durable:false and the slot
    // left behind would reload its pre-race save (#8328 row 1).
    save({ requireDurable: true, leaving: true });
    // A refused departing write must not drop the live career silently (#6478
    // row 6). A read-only career (revision conflict, calendar protection,
    // newer-build slot) holds nothing newer than disk, so it may leave with a
    // warning; any other refusal (the writer lock) keeps the switch from happening.
    if (!saveKept() && !careerConflict && !calendarProtection && !isEnded() && !heldSlot(slotFlavour, slotIdx)) return { ...saveStatus(), ok: false };
  }
  slotFlavour = f;
  slotIdx = n;
  setLive();
  calendarProtection = null;
  career = adoptCalendar(readSlot(f, n));
  adoptTeamIdentity();
  armRevision();
  // The slot left behind owns its refusal: a conflict or "ended" status must not
  // read as NOT SAVED on this one (#12465 B3). The migration saves below still win.
  lastSave = { ok: true, durable: true, reason: null };
  if (career && career.flavour === "myteam" && !calendarProtection) save({ migration: true });
  identityChanged();
  if (applyRegs()) save({ migration: true });   // a different save can have a lower cap
  return { ok: true, career };
}


function useSlot(flavour, i) {
  const result = selectSlot(flavour, i);
  return result.ok ? result.career : null;
}


function deleteSlot(flavour, i, expectedRevision, options) {
  const ownership = writerStatus();
  if (!ownership.ok) return (lastSave = ownership);
  const f = flavourIn(flavour), n = slotIn(i), key = slotKey(f, n);
  // The slot card can outlive a foreign write. Its observed revision must
  // still be current when the second DELETE tap commits.
  // Another slot's result never touches the live save's status (#10656 K3).
  const live = f === slotFlavour && n === slotIdx;
  if ((live && (careerConflict || stale())) ||
      (expectedRevision != null && (store.keyRevision?.(key) ?? expectedRevision) !== expectedRevision)) {
    const refused = { ok: false, durable: false, reason: "conflict" };
    if (live) { lastSave = refused; careerConflict = true; }
    return { ...refused };
  }
  const res = writeResult(key, null, options);
  if (live) lastSave = res;
  if (!res.ok) return { ...res };
  protectedRaw.delete(key);
  if (res.durable) dropSheets(f, n);
  if (live) {
    career = null; calendarProtection = null;
    // load() is pure (#7338 C), so the delete owns the repoint: the pointer names the slot
    // the next load() lands on, never the deleted one (other tabs and exports read it).
    // slot() follows the pointer, and the revision is armed for that slot.
    const first = res.durable && firstSaved();
    if (first) { store.set("careerSlot", `${first[0]}:${first[1]}`); slotFlavour = first[0]; slotIdx = first[1]; }
  armRevision();
  applyRegs();
  identityChanged();
  }
  return { ...res };
}
function slotRevision(flavour, i) { return store.keyRevision?.(slotKey(flavourIn(flavour), slotIn(i))) ?? null; }
// The live slot's revision as this module last ARMED it (load / own save), or
// null. slotRevision() is the store's CURRENT one, so comparing the two is the
// "did someone else write the live slot?" test (CareerBackup.liveConflict).
function armedRevision() { return careerRevision; }


function rosterEntry(agent, left) {
  return { name: agent.name, code: agent.code, num: agent.num,
           tier: agent.tier, salary: agent.ask, left, pending: null };
}

function start(opts) {
  const ownership = writerStatus();
  if (!ownership.ok) { lastSave = ownership; return null; }
  const o = opts || {}, flavour = flavourIn(o.flavour);
  // A new career may not overwrite a protected target, even through the public API.
  const target = o.slot != null ? slotIn(o.slot) : firstFree(flavour);
  if (target < 0 || unsupportedSlot(flavour, target)) return null;
  if (foreignSlot(flavour, target)) { lastSave = { ok: false, durable: false, reason: "newer-version" }; return null; }
  const targetSave = readSlot(flavour, target);
  if (o.newSlotOnly && targetSave) return null;
  if ((calendarProtection && flavour === slotFlavour && target === slotIdx) ||
      (typeof CareerPlanning !== "undefined" && CareerPlanning.protect(targetSave, Tracks.LIST || []))) {
    lastSave = { ok: false, durable: false, reason: "calendar-unavailable" }; return null;
  }
  // Save ordinary departing careers; protected originals must remain untouched.
  if (career && !calendarProtection && (flavour !== slotFlavour || target !== slotIdx)) {
    save({ requireDurable: !!o.newSlotOnly, leaving: true });
    // An ended save is refused by design, not lost (G244).
    if (o.newSlotOnly && !saveKept() && !careerConflict && !isEnded() && !heldSlot(slotFlavour, slotIdx)) return null;
  }
  const left = { career, flavour: slotFlavour, idx: slotIdx, protection: calendarProtection, revision: careerRevision, conflict: careerConflict };
  calendarProtection = null;
  slotFlavour = flavour;
  slotIdx = target;
  setLive();
  armRevision();
  const teamId = o.teamId || (flavour === "myteam" ? "custom" : "haas");
  // LIST's tail is whatever booted last — custom-team.js appends MY TEAM and
  // then LEGENDS, so falling back to the tail would hand an unknown id Legends'
  // factory setup.
  const team = teamOf(teamId) || teamOf("custom") || Teams.LIST[0];
  // CLEAR THE RULESET BEFORE RESOLVING THE FACTORY: `career` is still the one being
  // LEFT, whose era bans would write DEFAULT parts into owned/fitted. Season 0 is
  // unrestricted; __apex.career() reaches here without useSlot() clearing it.
  if (typeof Parts !== "undefined" && Parts.setLegality) Parts.setLegality(null, "");
  const factory = Parts.getFactorySetup(team);

  // MY TEAM IS ALWAYS SEAT 0 (driverOverride maps seat 0 to you, seat 1 to the
  // hire). Forced HERE, not in the draft: freshDraft() starts at seat 1 and the
  // MY TEAM form never reset it, so every MY TEAM save raced under the hired
  // driver's name while the AI drove yours; __apex.career() omits seat too.
  career = {
    v: GameStore.CAREER_V,
    flavour,
    year: 2026,
    seed: (o.seed | 0) || (Hash32.fnv1a(`${team.id}:${flavour}:${Date.now()}`) % 1000000),
    team: team.id,
    seat: flavour === "myteam" ? 0 : (o.seat | 0),
    driver: {
      name: (o.name || "Your Name").slice(0, 22),
      code: (o.code || "YOU").toUpperCase().slice(0, 3),
      num: clamp(o.num | 0 || 99, 1, 99)
    },
    money: START_MONEY[flavour],
    rep: START_REP[flavour],
    budgetLvl: 0,
    facility: 0,
    season: { round: 0, pts: {}, teamPts: {}, driverCodes: {} },
    results: [],
    owned: ownedOf(factory),
    fitted: { ...factory },
    deal: null,
    offers: [],
    dev: {}, tdev: {}, seats: {},
    moves: [],
    talks: null,
    paidSponsors: [],
    obj: null,
    objPick: null,
    mediaRound: null,
    rivalHeat: 0, mateRel: 0, rivalHeatId: null,
    history: [],
    tally: { seasons: 0, wins: 0, podiums: 0, titles: 0, cTitles: 0, pts: 0 },
    roster: null
  };
  if (flavour === "myteam") {
    adoptTeamIdentity();
    identityChanged();
    const hired = FREE_AGENTS.find((a) => a.code === o.hire) || FREE_AGENTS[FREE_AGENTS.length - 3];
    career.roster = [rosterEntry(hired, 1)];
  }
  career.year0 = YEAR0;
  // calSet (absent = "24"): docs/CAREER.md §Calendar.
  career.calSet = o.calendar === "24" ? "24" : "real2026";
  stampCalendar(career.season, career.calSet);
  career.amb = flavour === "myteam" ? AMBITION_DEF : ambIdx(o.amb);
  applyRegs();
  career.deal = newDeal(startDealTeam(team), 1);
  // The opening brief is stored HERE, at a write point: objective() is a pure read
  // since #7366, so nothing else stores it before the first pick (#7485).
  career.obj = objective();
  if (career.obj == null) objOwed = career;   // the bundle has not landed: objectives() stores it when it does
  Log.info("game", `Career.start flavour=${flavour} team=${teamId}`);
  // Quota plays on session-only (persistence-dom.spec); a refusal puts the old career back (#5657).
  save();
  if (lastSave.ok !== false) return career;
  const refused = lastSave;
  career = left.career; slotFlavour = left.flavour; slotIdx = left.idx; calendarProtection = left.protection;
  setLive();
  careerRevision = left.revision; careerConflict = left.conflict;
  applyRegs();
  lastSave = refused;
  return null;
}


function salaryFor(team, rep) {
  return Math.round(20 + rep * 1.2 + team.tier * 15);
}
// Ambition: the promise you sign, paid in reputation; index 1 is the legacy contract.
// Design: docs/CAREER.md §Design notes (ambition).
const AMBITION = [
  { key: "modest", name: "PLAY IT SAFE", delta: 3, rep: 3, mv: 6,
    blurb: "A softer target. The paddock shrugs either way." },
  { key: "expected", name: "WHAT THEY ASK", delta: 0, rep: 5, mv: 12,
    blurb: "The finish this team expects from this car." },
  { key: "ambitious", name: "PROMISE MORE", delta: -3, rep: 8, mv: 20,
    blurb: "Beat the car. Worth more if you manage it, and costlier if you do not." },
];
const AMBITION_DEF = 1;
function ambIdx(i) {
  return Number.isInteger(i) && i >= 0 && i < AMBITION.length ? i : AMBITION_DEF;
}
function ambitionOf(deal) { return ambIdx(deal && deal.ambition); }
// The PENDING pick — what the NEXT contract gets signed at. It lives on the
// career rather than the deal so the choice survives a winter and the picker
// opens where you left it; the deal stores what was actually signed, because
// resolving a season against a promise you changed in March is not a promise.
function ambition() { return career ? ambIdx(career.amb) : AMBITION_DEF; }
function goalValueFor(team, amb) {
  return clamp(expectedFinish(team) + AMBITION[ambIdx(amb)].delta, 1, 22);
}


// THE GOAL IS A KIND, NOT ONE RULE. A single promise — a championship
// position — gives the ambition rungs above one sentence to scale and makes
// five seasons at a team read identically. Each kind
// derives its target from an expectation THAT ALREADY EXISTS, and the ambition
// delta shifts it the same way it shifts champPos: no invented balance numbers.
//
// `met` takes (value, result) where result is assembled at rollover from the
// season entry, so a kind can only ask about things the archive already knows.
// `now` is the same question against the LIVE season, for the hub's progress
// line — null when a kind cannot be read mid-season.
//
// CHAMPPOS IS FIRST AND IS THE FALLBACK. Every deal signed before this existed
// carries `type: "champPos"`, and an unknown type resolves as champPos rather
// than silently passing, so no save changes meaning.
const GOAL_KINDS = {
  champPos: { value: (team, amb) => goalValueFor(team, amb), met: (v, r) => r.pos <= v, label: (v) => `Finish P${v} or better in the championship`, now: (c) => { const r = myStandingRow(); return r ? `P${r.pos}` : null; }, onTrack: (v) => { const r = myStandingRow(); return r ? r.pos <= v : null; } },
  teamPos: {
    // expectedConstructor() ranks every real team by tier; that IS the
    // expectation rolloverTeams develops against, so the goal and the
    // development model agree about what a team was supposed to do.
    value: (team, amb) => clamp((expectedConstructor().get(team.id) || 11)
                                + AMBITION[ambIdx(amb)].delta, 1, 11),
    met: (v, r) => r.cPos <= v,
    label: (v) => `Take the team to P${v} or better in the constructors'`,
    now: () => { const r = myTeamStandingRow(); return r ? `P${r.pos}` : null; },
    onTrack: (v) => { const r = myTeamStandingRow(); return r ? r.pos <= v : null; },
  },
  beatMate: {
    // No value to derive: the benchmark is the other side of the garage, which
    // is what most of the per-round briefs already measure against.
    value: () => 0,
    met: (v, r) => ahead(r.pos, r.matePos, /* nil */ true),
    label: () => "Finish the season ahead of your team-mate",
    now: () => {
      const me = myStandingRow(), mate = mateStandingRow();
      return me && mate ? `P${me.pos} to their P${mate.pos}` : null;
    },
    onTrack: () => {
      const me = myStandingRow(), mate = mateStandingRow();
      return me && mate ? me.pos < mate.pos : null;
    },
  },
  beatRival: {
    // THE RIVAL IS THE VALUE, not a field beside it. Every other site that
    // rebuilds a goal — the offer refresh at setAmbition, acceptOffer — writes
    // `{ type, value }` and nothing else, so a `goal.rival` alongside them would
    // be dropped on signing. That is precisely the defect acceptOffer shipped
    // with (it redrew the KIND the same way), and the cheapest way not to repeat
    // it is to leave those sites nothing extra to forget: seasonDriverId is a
    // string, so the seat id fits where champPos keeps a number.
    value: (team, amb) => rivalSeatFor(team, amb),
    met: (v, r) => r.rivalPos == null || r.pos < r.rivalPos,
    // The code is passed in at rollover, where it must come from the PRE-rollover
    // standings: rolloverDrivers() has already moved the grid by the time the
    // goal resolves, so resolving the seat live would name whoever INHERITED it.
    label: (v, code) => `Finish the season ahead of ${code || codeOfSeat(v) || "your rival"}`,
    now: (c, v) => {
      const me = myStandingRow(), riv = rivalStandingRow(v);
      return me && riv ? `P${me.pos} to ${riv.code} P${riv.pos}` : null;
    },
    onTrack: (v) => {
      const me = myStandingRow(), riv = rivalStandingRow(v);
      return me && riv ? me.pos < riv.pos : null;
    },
  },
};
// The three kinds a contract could always be. beatRival is deliberately NOT in
// here — see goalTypeFor for why that matters.
const GOAL_BASE = ["champPos", "teamPos", "beatMate"];
// Every declared kind, for the contract tests and anything enumerating them.
const GOAL_ORDER = GOAL_BASE.concat(["beatRival"]);
// Own keys only: a persisted "constructor" / "__proto__" resolved to Object's
// function and the first `.label(...)` threw.
function goalKind(type) { return Object.hasOwn(GOAL_KINDS, type) ? GOAL_KINDS[type] : GOAL_KINDS.champPos; }
// The kind NAME to store: an offer's type comes from a save (or an import), and a
// hostile one ("constructor") must not be copied into the signed deal.
function goalTypeOk(type) { return Object.hasOwn(GOAL_KINDS, type) ? type : "champPos"; }
// Drawn from the career seed and the YEAR, so a career is not the same promise
// five seasons running and a reload cannot reroll it.
// A FOURTH KIND MUST NOT RE-PROMISE THE OTHER THREE. This was
// `floor(roll * GOAL_ORDER.length)`, so adding a kind changed the DIVISOR and
// every seed and year re-bucketed at once: careers promised a championship
// position were quietly promised something else, and two career specs that read
// `deal.goal.value` as a position bar went red because they were handed
// beatMate's 0 instead. Appending to an array preserves its INDICES, not its
// DRAWS — measured, after committing a comment that claimed otherwise.
//
// So beatRival takes its OWN independent roll and the original three keep
// dividing by three. Three draws in four are byte-identical to what they were.
const RIVAL_SHARE = 0.25;
function goalTypeFor(year) {
  if (rnd(year, "goalrival") < RIVAL_SHARE) return "beatRival";
  const i = Math.floor(rnd(year, "goalkind") * GOAL_BASE.length);
  return GOAL_BASE[clamp(i, 0, GOAL_BASE.length - 1)];
}
function goalFor(team, amb, year) {
  const type = goalTypeFor(year);
  return { type, value: goalKind(type).value(team, amb) };
}
// `code` is only ever passed by rollover, which holds the PRE-rollover driver
// for a beatRival goal; every other caller reads the live grid, where the seat
// still holds the driver the season was raced against.
function goalLabel(goal, code) {
  if (!goal) return "";
  return goalKind(goal.type).label(goal.value, code);
}
// Live standings helpers — the hub asks these every build, the resolution does not.
// driverStandings() rows carry `team` as the Teams.LIST object; career.team is
// the string id. Comparing object === string always missed, so goalNow /
// goalOnTrack for champPos / beatMate / beatRival returned null on the hub.
function standingTeamId(r) { return r && r.team ? (typeof r.team === "string" ? r.team : r.team.id) : null; }
function myStandingRow() {
  return career ? driverStandings().find((r) => standingTeamId(r) === career.team && r.seat === career.seat) || null : null;
}
function mateStandingRow() {
  return career ? driverStandings().find((r) => standingTeamId(r) === career.team && r.seat === (career.seat === 0 ? 1 : 0)) || null : null;
}
function rivalStandingRow(id) {
  return career && id ? driverStandings().find((r) => r.id === id) || null : null;
}
function codeOfSeat(id) {
  const s = career && id && gridSeats().find((g) => g.id === id);
  return s ? s.driver.code : "";
}
// The contract rival: ranked by rating at the OFFERED team's tier, own garage excluded;
// AMBITION walks the ranked list. Design: docs/CAREER.md §Design notes (rival).
function rivalSeatFor(team, amb) {
  if (!career) return "";
  const forId = team && team.id ? team.id : career.team;
  const tier = team && Number.isFinite(team.tier) ? team.tier : null;
  const pool = gridSeats().filter((s) => s.team.id !== forId && !isPlayerSeat(s));
  if (!pool.length) return "";
  // overall(), not ratingOf(): ratingOf returns the five-axis OBJECT, so
  // comparing two of them is NaN and the sort silently keeps grid order. This is
  // the same rate() the silly-season market ranks with (career.js ~1168), so the
  // rival you are measured against is quick by the grid's own yardstick.
  const rate = (s) => DriverRatings.overall(ratingOf(s));
  pool.sort((a, b) => rate(b) - rate(a));
  const meSeat = gridSeats().find(isPlayerSeat);
  const mine = meSeat ? DriverRatings.overall(DriverRatings.get(
    meSeat.driver.code, tier != null ? tier : meSeat.team.tier, career.dev[meSeat.id])) : 0;
  return pool[clamp(pool.filter((s) => rate(s) > mine).length + AMBITION[ambIdx(amb)].delta, 0, pool.length - 1)].id;
}
function myTeamStandingRow() {
  return career ? teamStandings().find((r) => r.id === career.team) || null : null;
}
// Before scoring, standings only reflect the grid's tie-break order. A sprint
// can score at round 0; award() records every entrant in pts, even on zero.
function goalHasResult() {
  const s = career && career.season;
  return !!(s && (s.round > 0 || Object.keys(s.pts || {}).length));
}
function goalNow(goal) { return goal && goalHasResult() ? goalKind(goal.type).now(career, goal.value) : null; }
function goalOnTrack(goal) { return goal && goalHasResult() ? goalKind(goal.type).onTrack(goal.value) : null; }
function setAmbition(i) {
  if (!career || blocked()) return ambition();
  const before = snap();
  career.amb = ambIdx(clamp(i | 0, 0, AMBITION.length - 1));
  // RE-STAMP THE OFFERS: they are drawn at rollover, before this pick exists.
  for (const o of career.offers || []) {
    const t = teamOf(o.teamId);
    // Only the TARGET moves with the rung; the kind is part of the offer (drawn
    // once at rollover, so re-deriving it could change the seat's promise).
    if (t && o.goal) { const type = goalTypeOk(o.goal.type); o.goal = { type, value: goalKind(type).value(t, career.amb) }; }
  }
  keep(before);
  return career.amb;
}


function bonusPtFor(team) { return 8 + (4 - team.tier) * 4; }
function newDeal(team, years) {
  const amb = ambition();
  return {
    team: team.id,
    seat: career ? career.seat : 0,
    years, left: years,
    salary: salaryFor(team, career ? career.rep : 30),
    bonusPt: bonusPtFor(team),
    ambition: amb,
    goal: goalFor(team, amb, career ? career.year : 2026),
  };
}
function startDealTeam(fallback) {
  if (career?.flavour !== "myteam") return fallback;
  const live = teamOf("custom") || fallback, ident = career.myTeamIdentity?.customTeam;
  return Number.isInteger(ident?.tier) ? { id: live.id, tier: ident.tier } : live;
}
function followBeatRival(dStand) {
  const g = career?.deal?.goal;
  if (!g || goalTypeOk(g.type) !== "beatRival" || typeof g.value !== "string") return;
  const code = dStand?.find((r) => r.id === g.value)?.code;
  const now = code && gridSeats().find((s) => s.driver?.code === code && !isPlayerSeat(s));
  if (now) g.value = now.id;
}
function tierFinish(team) { return 2 + team.tier * 4; }
function expectedFinish(team) {
  return clamp(tierFinish(team) - Math.round(((career ? career.rep : 30) - 50) / 25), 1, 22);
}



function seatDriver(teamId, seatIdx, fallback) {
  if (!career) return fallback;
  if (career.flavour === "driver" && teamId === career.team && seatIdx === career.seat)
    return career.driver;
  return career.seats[seasonDriverId(teamId, seatIdx)] || fallback;
}
function driverOverride(teamId, seatIdx) {
  if (!inCareer()) return null;
  if (career.flavour === "myteam" && teamId === career.team) return seatIdx === 0 ? career.driver : (career.roster?.[0] ? driverRec(career.roster[0]) : null);
  return seatDriver(teamId, seatIdx, null);
}
function gridDrivers(team) {
  if (!inCareer() || !team) return team?.drivers;
  if (career.flavour !== "myteam" || team.id !== career.team) return team.drivers;
  const hired = career.roster?.[0];
  return hired ? [career.driver, driverRec(hired)] : team.drivers;
}


function wageBill() {
  return !inCareer() || career.flavour !== "myteam" || !career.roster ? 0
    : career.roster.reduce((n, d) => n + (Number(d.salary) || 0), 0);
}


function devFor(teamId, seatIdx) {
  return inCareer() ? career.dev[seasonDriverId(teamId, seatIdx)] || null : null;
}




// Neutral outside career. `tdev` is an additive delta in stat points; Teams.LIST is
// NEVER mutated, so a save can't corrupt the shipped grid.
// Clamped as well as migrated: this multiplies every AI car's tier speed, so a
// poisoned tdev that slipped past the importer must not outrun the physics.
function paceMult(teamId) {
  if (!inCareer()) return 1;
  const d = Number(career.tdev[teamId]);
  return clamp(1 + (Number.isFinite(d) ? d : 0) * TDEV_TO_PACE, 0.9, 1.1);
}
function teamStats(team) {
  if (!inCareer() || !team) return team && team.stats;
  const d = Number(career.tdev[team.id]) || 0;
  if (!d) return team.stats;
  const out = {};
  for (const k in team.stats) out[k] = clamp(team.stats[k] + d, 0, 100);
  return out;
}




// The option ids this team may fit. Every cost-0 option is always owned: Parts.DEFAULTS
// are all cost-0, so Parts._resolve()'s fallback always lands on something owned
// and a save can never produce an illegal car.
// Memoised (perf hunt 9): the pit HUD asks every 10 Hz tick and the garage every
// frame. The catalog is fixed after load, so the set moves only with the save
// object, its owned array (reassigned on load/migrate, push on research) and the
// team. Callers only read the set (.has / truthiness); never mutate it.
const _owned = { career: null, arr: null, len: -1, team: null, set: null };
function owned(teamId) {
  if (!inCareer() || teamId !== career.team) return null;
  const m = _owned, arr = career.owned;
  if (m.set && m.career === career && m.arr === arr && m.len === arr.length && m.team === teamId) return m.set;
  const s = new Set(arr);
  for (const cat of Parts.CATALOG)
    for (const o of cat.options) if (!o.cost) s.add(o.id);
  m.career = career; m.arr = arr; m.len = arr.length; m.team = teamId; m.set = s;
  return s;
}
// The facility discount lands HERE, not at the point of sale, so the garage's
// RESEARCH price and the balance charged can never disagree. `level` quotes another
// facility level (CareerPlanning.factory); the default is the one the career has.
function researchCost(opt, level = facility()) {
  return Math.round((opt.cost || 0) * RESEARCH_MULT * (1 - facilityDiscount(level)));
}


// What the team's own works car costs — the baseline every career budget is
// measured against. Memoised: getCost walks all 12 categories and the garage
// asks on every render.
const _worksCost = new Map();
function worksCost(teamId) {
  // Keyed on the ERA too: a works car's cost moves with the regulations
  // (Ferrari 1830 open vs 1630 powertrain), exactly as budgetCap() below is.
  const legal = Parts.legalityKey ? Parts.legalityKey() : "";
  const key = teamId + "|" + legal;
  if (_worksCost.has(key)) return _worksCost.get(key);
  const team = teamOf(teamId);
  const c = !team ? 0
    : team.custom ? MYTEAM_WORKS
    : Parts.getCost(Parts.getFactorySetup(team), team);
  _worksCost.set(key, c);
  return c;
}
// ── REGULATION ERAS ────────────────────────────────────────────────────────
// The second act for car development. js/career/regulations.js holds the table
// and the reasoning; this is the wiring: which era a career is in, and pushing
// it into Parts so EVERY resolution — the player's build and every AI factory
// build alike — obeys the same ruleset.
const YEAR0 = 2026;
function seasonsElapsed() {
  // Not history.length: HISTORY_MAX caps the archive at 10, so a long career
  // would stop advancing its era. year0 is stamped at start(); an older save
  // has none and every one of those started in 2026.
  if (!career) return 0;
  return Math.max(0, (career.year | 0) - ((career.year0 | 0) || YEAR0));
}
// NULL UNLESS A CAREER IS THE THING BEING PLAYED, not merely loaded. Describing
// a ruleset when nothing is ruled reads as "a Grand Prix is under OPEN
// REGULATIONS", which is a category error.
//
// THE GUARD IS inCareer(), NOT `career != null`, and the difference is a real
// desync rather than pedantry. load() runs at boot and populates `career`
// whatever the flow, so a save parked in a restricted era made this report that
// era from the main menu — while applyRegs(), correctly gated on inCareer(),
// had installed NO predicate and the Grand Prix you were actually playing
// resolved unrestricted. The readout said "banned" and the resolution said
// "legal". An earlier pass fixed the open-era-vs-null half of this and left the
// guard one condition short.
function era() {
  if (!inCareer() || typeof Regulations === "undefined") return null;
  return Regulations.eraFor(seasonsElapsed());
}
function eraSeasonsLeft() {
  if (!inCareer() || typeof Regulations === "undefined") return 0;
  return Regulations.seasonsLeft(seasonsElapsed());
}
// Installed on engage and after any change to the year or the loaded save;
// CLEARED the moment a career is not the thing being played, so a Grand Prix
// and a standalone Season are never regulated.
function applyRegs() {
  if (typeof Parts === "undefined" || !Parts.setLegality) return;
  const e = inCareer() ? era() : null;
  if (!e || !Regulations) { Parts.setLegality(null, ""); return; }
  Parts.setLegality(Regulations.legalityFor(e.id), e.id);
  return !blocked() && refitBudget();
}




// An era can lower the works-based cap even when every fitted part stays legal.
// Refit only OWNED legal options, preserving research and banned stored ids that
// resolve freely. Prefer the smallest single-category saving covering the excess;
// otherwise take the largest available saving and repeat. No automatic upgrades.
function refitBudget() {
  if (!Parts.resolveSetup) return false;   // rules-only harnesses may omit the catalog resolver
  const team = teamOf(career.team), cap = budget(), have = owned(career.team);
  let fit = Parts.resolveSetup(career.fitted, team), changed = false;
  while (fit.cost > cap) {
    const excess = fit.cost - cap;
    let best = null;
    for (const cat of Parts.CATALOG) for (const opt of cat.options) {
      if (!Parts.isOptionAvailable(opt, team, have)) continue;
      const saving = (fit.options[cat.id].cost || 0) - (opt.cost || 0);
      if (saving <= 0) continue;
      const covers = saving >= excess, distance = Math.abs(saving - excess);
      const id = cat.id + ":" + opt.id;
      if (!best || (covers && !best.covers) || (covers === best.covers &&
          (distance < best.distance || (distance === best.distance && id < best.id))))
        best = { cat: cat.id, opt: opt.id, covers, distance, id };
    }
    if (!best) break;   // every real category has a free default; defensive for incomplete catalogs
    career.fitted[best.cat] = best.opt;
    fit = Parts.resolveSetup(career.fitted, team);
    changed = true;
  }
  return changed;
}


// The ceiling every career budget obeys: the whole top shelf minus its dearest
// single part, DERIVED from the catalog so repricing moves it. Without it a
// front-running works car (~86% of the top shelf) at budgetLvl 1 could fit the
// dearest option in every category (measured: 2035 * 1.15 = 2340 = the top
// shelf, exactly) and the economy constrained nothing. Call-time read of Parts.
// KEYED ON THE RULESET, not memoised once. An era bans the dearest options in
// three categories, so a cap computed from the open catalog would let a player
// fit a top shelf that no longer exists — and the memo would hold that wrong
// number for the rest of the session.
let _budgetCap = null;
let _budgetCapKey = null;
function budgetCap() {
  const e = inCareer() ? era() : null;
  const key = e ? e.id : "";
  if (_budgetCap == null || _budgetCapKey !== key) {
    const legal = (cat, o) => !e || typeof Regulations === "undefined"
      || Regulations.isLegal(cat.id, o.id, e.id);
    let all = 0;
    let top = 0;
    for (const cat of Parts.CATALOG) {
      let hi = 0;
      for (const o of cat.options) if (legal(cat, o)) hi = Math.max(hi, o.cost || 0);
      all += hi;
      top = Math.max(top, hi);
    }
    _budgetCap = all - top;
    _budgetCapKey = key;
  }
  return _budgetCap;
}
function budgetAt(lvl) {
  const l = clamp(lvl | 0, 0, BUDGET_MULT.length - 1);
  const works = worksCost(career.team);
  const raw = Math.round(works * BUDGET_MULT[l]);
  // A team can always rebuild its own works car, cap or no cap; parts-ladder.test
  // asserts the cap clears the dearest preset, so this only bites if one outgrows it.
  return Math.min(raw, Math.max(budgetCap(), works));
}
function budget() { return career ? budgetAt(career.budgetLvl) : 0; }
function budgetUpgradeCost() {
  if (!career || career.budgetLvl >= BUDGET_UPGRADE.length) return null;
  // A rung that raises nothing is not for sale (the cap already binds for a
  // front-running works car: Ferrari 1830 / McLaren 2000 against a 2105 cap).
  if (budgetAt(career.budgetLvl + 1) <= budgetAt(career.budgetLvl)) return null;
  return BUDGET_UPGRADE[career.budgetLvl];
}

const GRANT = 5000;
function freeMoney(on) {
  if (on !== undefined) {
    // A career key: refused without the writer lock, before the cache (#6478 row 10).
    const r = writeResult("career.freeMoney", !!on);
    if (!r.ok) lastSave = r;
  }
  return !!store.get("career.freeMoney", false);
}
// Hand yourself credits. Returns the new balance, or null with no career loaded.
function grant(n) {
  if (!career || blocked()) return null;
  // Only an omitted amount means the default: grant(0) granted GRANT (#7366).
  // Nothing to add (0, negative, not a number) is a refusal, not a success.
  const add = n === undefined ? GRANT : Math.round(Number(n));
  // Infinity passes `add > 0` and poisons career.money. apex.js filters its
  // own caller; the rule itself refuses anything that is not a finite credit.
  if (!Number.isFinite(add) || !(add > 0)) return null;
  return commit(() => { career.money = capMoney(career.money + add); }) ? career.money : null;
}
// Load's MONEY_MAX cap, so a balance survives a reload.
const capMoney = (m) => Math.min(SaveMigrate.LIMITS.MONEY_MAX, m);
const charge = (cost) => (freeMoney() ? 0 : cost);


// A fitted {cat: id} build as ownership keys (Parts.ownId, #5043).
function ownedOf(setup) {
  return [...new Set(Object.keys(setup).map((cat) => (Parts.ownIdOf ? Parts.ownIdOf(cat, setup[cat]) : setup[cat])))];
}
// "Parts owned": what this team can fit, of what it can get (#14941).
function partsCount() {
  let owned = 0, total = 0;
  for (const cat of Parts.CATALOG) for (const o of cat.options) if (Parts.isOptionAvailable(o, teamOf(career.team))) {
    total++;
    if (!o.cost || career.owned.includes(Parts.ownId(o))) owned++;
  }
  return { owned, total };
}
function research(opt) {
  if (!career || !opt || blocked()) return false;
  const key = Parts.ownId ? Parts.ownId(opt) : opt.id;
  if (career.owned.indexOf(key) >= 0) return false;
  // The garage lists only legal rows; the console must not buy an era-banned or other team's part (#12404 S3).
  if (Parts.isOptionAvailable && !Parts.isOptionAvailable(opt, teamOf(career.team))) return false;
  const cost = charge(researchCost(opt));
  if (cost > career.money) return false;
  // A refused or non-durable write keeps no purchase (#5575).
  return commit(() => { career.money -= cost; career.owned.push(key); });
}
// RAISE THE CAP: one rung of BUDGET_MULT on what you may BOLT ON AT ONCE (three
// rungs); a different sink from the factory, which cuts what FUTURE parts cost.
function upgradeBudget() {
  const cost = charge(budgetUpgradeCost());
  if (!career || blocked() || budgetUpgradeCost() == null || cost > career.money) return false;
  return commit(() => { career.money -= cost; career.budgetLvl++; });
}

const SPONSOR_KINDS = [
  // Every one is measured over a WINDOW of consecutive rounds, not one race. One
  // big result can still meet `points` (P5 is 10, a tier-2 ask), and one unclean round fails `clean`.
  { type: "points", window: 5, value: (t) => Math.max(2, 14 - t.tier * 2), pay: 600 },
  { type: "finishes", window: 4, value: () => 3, pay: 450 },
  { type: "double", window: 6, value: () => 2, pay: 800 },
  { type: "clean", window: 4, value: () => 4, pay: 400 },
];
const SPONSOR_LABELS = {
  points: (v, w) => `Score ${v} points across ${w} rounds`,
  finishes: (v, w) => `Finish ${v} of the next ${w} rounds in the points`,
  double: (v, w) => `Get BOTH cars home in the points ${v} times in ${w} rounds`,
  clean: (v, w) => `Keep it clean — no retirements, no penalties — for ${w} rounds`,
};
function sponsorLabel(sp) {
  const f = sp && SPONSOR_LABELS[sp.type];
  return f ? f(sp.value, sp.window) : "";
}


// Keyed on c's own seed: adoptCalendar runs on a slot being loaded while
// `career` still holds the one being left (#12465 L1).
function sponsorKind(c, idx) {
  return SPONSOR_KINDS[Math.min(Math.floor(hash(c ? c.seed : 0, c && c.year, "spon", idx) * SPONSOR_KINDS.length), SPONSOR_KINDS.length - 1)];
}
// Which window a round falls in (they tile the season from round 0) and its original kind.
// A round off the calendar (non-integer, negative, past the finale; 256 with no calendar)
// has none: a save's Infinity would otherwise never leave the loop (#12439).
function sponsorSlot(round) {
  let start = 0, idx = 0, kind = null;
  if (!Number.isInteger(round) || round < 0 || round >= (calendarOf(career).length || 256)) return { start, idx, kind };
  while (start <= round) {
    kind = sponsorKind(career, idx);
    if (start + kind.window > round) break;
    start += kind.window;
    idx++;
  }
  return { start, idx, kind };
}
// The slot is tiled by the primary kind, then cut at the finale. A pick can
// shorten it to the kind actually running (double's 6 → clean's 4) and never
// extends it. Scan, ask, settlement and adoption all use that length.
function sponsorCut(c, start, idx, kind) {
  const rounds = calendarOf(c).length;   // 0: no calendar known, leave the window whole
  const slot = rounds > 0 ? Math.max(1, Math.min(kind.window, rounds - start)) : kind.window;
  const selected = c.sponsorPicks && c.sponsorPicks[c.year + ":" + idx];
  if (selected === 1) kind = SPONSOR_KINDS[(SPONSOR_KINDS.indexOf(kind) + 1) % SPONSOR_KINDS.length];
  return { kind, selected, window: Math.min(slot, kind.window) };
}
function sponsorAt(round) {
  if (!career || career.flavour !== "myteam") return null;
  const team = teamOf(career.team) || { tier: 2 };
  let { start, idx, kind } = sponsorSlot(round);
  if (!kind) return null;
  const cut = sponsorCut(career, start, idx, kind);
  const { window, pay, need, value } = CareerMarket.quote(calendarOf(career).length, kind, start, cut.kind, team, cut.selected !== 1);
  kind = cut.kind;
  const rows = (career.results || []).filter((r) => r.r >= start && r.r < start + window);
  let done = 0;
  for (const r of rows) {
    if (kind.type === "points") done += r.pts || 0;
    else if (kind.type === "finishes") done += (r.pts || 0) > 0 ? 1 : 0;
    else if (kind.type === "double") done += r.double ? 1 : 0;
    else if (kind.type === "clean") done += (!r.dnf && r.clean) ? 1 : 0;
  }
  return {
    type: kind.type, value, window, pay,
    start, end: start + window - 1, idx,
    done, need, met: done >= need,
    possible: kind.type === "points" || done + Math.max(0, window - rows.length) >= need,
    roundsLeft: Math.max(0, start + window - 1 - round),
    label: sponsorLabel({ type: kind.type, value, window: kind.type === "clean" ? need : window }),
  };
}
function sponsor() {
  // None past the finale. A shortened pick also closes before the primary slot
  // ends: those later rounds are not this contract's last round.
  if (!career || seasonDone()) return null;
  const round = career.season.round;
  const sp = sponsorAt(round);
  return sp && round <= sp.end ? sp : null;
}
function settleSponsor() {
  // The round just RACED, not the one the calendar has moved on to.
  const raced = career.season.round - 1;
  const sp = sponsorAt(raced);
  if (!sp || raced < sp.end) return 0;
  career.paidSponsors = career.paidSponsors || [];
  if (career.paidSponsors.indexOf(sp.idx) >= 0) return 0;
  career.paidSponsors.push(sp.idx);
  if (!sp.met) return 0;
  career.money = capMoney(career.money + sp.pay);
  return sp.pay;
}




// Factory discounts only future research; planning quotes the remaining catalog.
const FACILITY_MAX = 8;
const FACILITY_BASE = 3000;
const FACILITY_STEP = 1.6;          // each level costs 1.6x the last
const FACILITY_DISCOUNT = 0.05;     // per level, off research cost
const FACILITY_DISCOUNT_MAX = 0.40;




function facility() { return career ? clamp(career.facility | 0, 0, FACILITY_MAX) : 0; }
function facilityCost() {
  const lvl = facility();
  return lvl >= FACILITY_MAX ? null
    : Math.round(FACILITY_BASE * Math.pow(FACILITY_STEP, lvl) / 50) * 50;
}
// What the facility takes off a research bill, 0..FACILITY_DISCOUNT_MAX.
function facilityDiscount(level = facility()) {
  return Math.min(FACILITY_DISCOUNT_MAX, level * FACILITY_DISCOUNT);
}
function upgradeFacility() {
  const raw = facilityCost();
  if (!career || blocked() || raw == null) return false;
  const cost = charge(raw);
  if (cost > career.money) return false;
  return commit(() => { career.money -= cost; career.facility = facility() + 1; });
}






// The round brief is LAZY_CAREER (career-objectives.js, #9277 m2). Every door that reads one awaits that bundle
// (the career screen mounts after it; startRaceBody refuses a career race without it); before it lands a read
// answers null / "" / false, as era() does for Regulations, and settleRound refuses to settle.
const OBJ_CHOICES = 3;
let objs = null, objOwed = null;   // objOwed: the career start() could not store its opening brief in (cold __apex door)
function objectives() {
  if (!objs && typeof CareerObjectives !== "undefined") {
    objs = CareerObjectives.create({ data: () => career, CHOICES: OBJ_CHOICES, teamOf, rnd, expectedFinish, scored, cleanRace, ahead, seasonDone });
    // start()'s write, deferred to the bundle (#7485): only for the career it was owed to.
    if (objOwed && objOwed === career && career.obj == null) { career.obj = objs.objective(); save(); }
    objOwed = null;
  }
  return objs;
}
const viaObj = (name, none) => (...a) => { const o = /** @type {any} */ (objectives()); return o ? o[name](...a) : none; };
const objective = viaObj("objective", null), objectiveFor = viaObj("objectiveFor", null);
const objectiveLabel = viaObj("objectiveLabel", ""), objectiveMet = viaObj("objectiveMet", false);
const objectiveChoices = viaObj("objectiveChoices", []), objectivePick = viaObj("objectivePick", 0);
const objectiveLocked = viaObj("objectiveLocked", false);
// A SIMULATED qualifying is never persisted (qualiOrder stays empty) and a career
// has no sprint stage, so simulating quali — or starting the race and quitting —
// unlocked the briefs again with the grid already known. Stamp the round as under
// way at either; keyed on the round, so the next round starts unlocked. Durable
// or rolled back with its escrow (#13904); refused, the weekend still runs.
function markWeekendStarted() {
  const s = career && career.season;
  if (!s || blocked() || s.startedRound === s.round) return;
  return commit(() => { planning()?.escrow(s.round); s.startedRound = s.round; });
}
function chooseObjective(i) {
  if (!career || blocked() || seasonDone() || !objectives() || objectiveLocked()) return false;
  const pick = clamp(i | 0, 0, OBJ_CHOICES - 1);
  const r = career.season.round;
  if (objectivePick(r) === pick && career.obj && career.obj.round === r) return true;
  return commit(() => { career.objPick = { round: r, i: pick }; career.obj = objectiveFor(r); });
}

function prizeFor(pos) {
  // pos 0 (player not in the order) must pay 0, not PRIZE[-1]: undefined made money NaN.
  if (pos < 1) return 0;
  if (pos <= PRIZE.length) return PRIZE[pos - 1];
  return pos <= 15 ? PRIZE_MID : PRIZE_TAIL;
}




// #12245: a shortened race's prize scales by the paid table's share of the points.
const ptSum = (t) => (Array.isArray(t) ? t.reduce((a, p) => a + (+p || 0), 0) : 0);
function prizeScale(t) { const f = ptSum(Teams.POINTS); return f > 0 ? clamp(ptSum(t) / f, 0, 1) : 1; }




// Pure: 1.0 is a faultless race, 0 the floor. Reads only fields game.js sets on
// the player car (cuts/penalty from track limits, hits/hitSev from collideFx,
// wallHits from the wall model); a car that never had them scores 1.
function craftScore(p) {
  if (!p) return 1;
  const loss = CRAFT_CUT * (p.cuts | 0)
             + CRAFT_PEN * Math.max(0, p.penalty || 0)
             + CRAFT_HIT * (p.hits | 0) * clamp(p.hitSev || 0, 0, 1)
             + CRAFT_WALL * (p.wallHits | 0);
  return clamp(1 - loss, 0, 1);
}

function seasonCraft() {
  const rows = career ? career.results.filter((r) => typeof r.craft === "number") : [];
  if (!rows.length) return null;
  return rows.reduce((a, r) => a + r.craft, 0) / rows.length;
}


/** Pure: tallies `clean` flags on stored round results (#13575). */
function cleanRacingTally(results) {
  const rows = Array.isArray(results) ? results : (career ? career.results : []);
  if (!rows.length) return { clean: 0, total: 0 };
  let clean = 0;
  for (const r of rows) { if (r && r.clean === true) clean++; }
  return { clean, total: rows.length };
}


// Post-race press: session contact ids for rival-collision facts (#13577).
let mediaContacts = null;
function mediaResetSession() { mediaContacts = new Set(); }
function mediaNoteContact(driverId) {
  if (!driverId) return;
  if (!mediaContacts) mediaContacts = new Set();
  mediaContacts.add(driverId);
}
function mediaSessionContacts() { return mediaContacts || new Set(); }






const rivalHeat = () => typeof RivalHeat !== "undefined";   // #13592: rides the race-session bundle
function settleRound(order, player, table = Teams.POINTS) {   // table: a shortened race pays SeasonCal.payTable
  if (!inCareer() || !player || blocked()) return null;
  if (!objectives()) { Log.warn("game", "settleRound: the career bundle (objectives) has not landed"); return null; }
  // The calendar has already moved on, so the brief that was live for this race is
  // the PREVIOUS round's. Idempotent: a second call for the same raced round must
  // not re-pay prize/salary/wages (half-written saves + re-entry would double it).
  const raced = career.season.round - 1;
  if (career.results.some((row) => row.r === raced)) return null;
  const pos = order.indexOf(player) + 1;
  const team = teamOf(career.team);
  // Prize and points need a classified, non-DSQ car: scored() is that gate.
  const paid = scored;
  const pts = paid(player) ? (table[pos - 1] || 0) : 0;
  const prizeK = prizeScale(table);
  const prize = paid(player) ? Math.round(prizeFor(pos) * prizeK) : 0;
  // AN OWNER IS NOT ON THE PAYROLL. The guide (career-ui "how the money works")
  // and docs/CAREER.md: a driver is paid a salary, an owner by sponsors. MY TEAM
  // still paid the start() deal's salary + points bonus every round, under a
  // contract rollover() never runs down for an owner.
  const owner = career.flavour === "myteam";
  // Number(): a string salary (an offer signed before the importer coerced it)
  // made `money + salary` a concatenation, not a sum.
  const dealSalary = career.deal ? Number(career.deal.salary) : 0;
  const salary = career.deal && !owner && Number.isFinite(dealSalary) ? dealSalary : 0;
  const bonus = career.deal && !owner ? career.deal.bonusPt * pts : 0;


  // Recomputed rather than read off career.obj: the draw is pure, so this can
  // never disagree with what the hub showed.
  const obj = objectiveFor(raced);
  const mate = order.find((c) => c !== player && c.team && c.team.id === career.team);
  const matePos = mate ? order.indexOf(mate) + 1 : 0;
  obj.done = objectiveMet(obj, {
    pos, pts, player, mate, matePos,
  });
  // ...and owns BOTH cars, so both earn prize money ("two cars in the points is
  // two payments"): the hired team-mate's finish was paid to nobody.
  const matePrize = owner && mate && paid(mate) ? Math.round(prizeFor(matePos) * prizeK) : 0;


  // MY TEAM's wage bill comes off the balance, never the fitted cap. Wages can
  // exceed a round's income, so the balance floors at zero.
  const wages = wageBill();
  const p = planning(), stake = p?.escrow(raced) || 0, back = p?.refund(raced) || 0, stakeNet = obj.done ? stake : 0 - back;
  // stakeNet: the sheet's row, +won or -what escrow took (#14940).
  // Floored after sponsor pay, below.
  career.money = capMoney(career.money + prize + matePrize + salary + bonus + (obj.done ? OBJ_BONUS + stake + back : 0) - wages);
  // THREE reputation channels: the result term is relative to the CAR
  // (expectedFinish encodes the tier), the objective term is flat, and race craft
  // is HOW the result was obtained. A team id no longer on Teams.LIST degrades to
  // a mid-grid expectation rather than throwing in endRace. Craft is bounded well
  // inside the other two so it colours a season rather than deciding it — and it
  // lands on rep only: `career.money` above is already final.
  const craft = craftScore(player);
  const repDelta = clamp(((team ? expectedFinish(team) : 11) - pos) * 0.6, -4, 6)
                 + (obj.done ? OBJ_REP : -OBJ_REP)
                 + clamp((craft - CRAFT_BASE) * CRAFT_REP, CRAFT_REP_MIN, CRAFT_REP_MAX);
  career.rep = clamp(career.rep + repDelta, 0, 100);
  const dnf = player.retired ? (player.dnf || "mechanical") : null;
  // The sponsor "double" means both cars banked points — the same gate as matePrize.
  const matePts = mate && paid(mate) ? (table[order.indexOf(mate)] || 0) : 0;
  const dbl = owner && pts > 0 && matePts > 0;
  career.results.push({ r: raced, p: pos, pts, obj: obj.done, dnf,
                        double: dbl, clean: cleanRace(player),
                        craft: Math.round(craft * 100) / 100 });
  career.obj = null;          // the next round draws its own brief on demand
  // The PRE-SEASON TEST's reference (#13578): this circuit's best lap, per year (era() is set only once Regulations loads).
  const ranAt = calendarOf(career)[raced];
  if (ranAt && era()) Regulations.noteBest(career, ranAt.id, career.year, player.best);
  const sp = sponsorAt(raced);
  const sponsorVerdict = sp && raced === sp.end ? { met: sp.met, label: sp.label, reason: sp.met ? "Target met" : "Target missed", pay: sp.met ? sp.pay : 0 } : null;
  const sponsorPay = settleSponsor();
  // Only wages go under zero; the rest is forgiven (#14940).
  const short = Math.min(0, career.money);
  career.money -= short;
  if (rivalHeat()) RivalHeat.settle(career, RivalHeat.factsFrom(career, order, player, mediaSessionContacts()));
  save();
  const persisted = saveStatus();
  if (persisted.ok && persisted.durable && typeof CareerRestorePoints !== "undefined") CareerRestorePoints.capture(slotFlavour, slotIdx, career, { reason: "round" });
  Log.info("game", `Career.settleRound pos=${pos}${dnf ? ` dnf=${dnf}` : ""}`);
  return { pos, pts, prize, matePos, matePrize, salary, bonus, wages, wagesPaid: wages + short, stakeNet, obj, dnf, sponsorPay, craft,
           money: career.money, rep: career.rep, sponsorVerdict, stake, save: persisted,
           unsaved: !persisted.durable };
}


// The season object is also game.js's live `season` alias. Score a detached
// copy, check the revision again, then keep that alias while settling. A
// rejected save restores the whole career in place (including economy/sponsors)
// so a foreign write cannot leave phantom points or prize money in this tab.
function scoreRound(order, player, fastestId, run) {   // run: RaceControl.shortRun
  if (!inCareer() || !player) return null;   // no conflict (G245)
  // Only a foreign write latches the conflict; a writer lock or calendar protection
  // lifts by itself, so it reports its own reason (as clear() does; #11945 A1).
  if (stale()) careerConflict = true;
  if (blocked()) {
    const ownership = writerStatus();
    lastSave = careerConflict ? { ok: false, durable: false, reason: "conflict" }
      : !ownership.ok ? { ...ownership }
      : { ok: false, durable: false, reason: "calendar-unavailable" };
    return null;
  }
  // Rows are stamped with the round just RACED (season.round - 1 once award() has run), so a
  // row AT the live round exists only in a corrupt save; a re-score of the finished round is
  // refused by settleRound's own check, and SeasonCal.award's canRace(season) stage gate keeps
  // it unreachable (endRace itself gates only on `state`).
  if (career.results.some((row) => row.r === career.season.round)) return null;
  const original = SaveMigrate.cloneJson(career);
  const seasonRef = career.season;
  const staged = SaveMigrate.cloneJson(seasonRef);
  if (SeasonCal.award(staged, order, fastestId, run) !== "race") return null;
  if (careerConflict || stale()) {
    careerConflict = true;
    lastSave = { ok: false, durable: false, reason: "conflict" };
    return null;
  }
  copyOwn(seasonRef, staged);
  const result = settleRound(order, player, SeasonCal.payTable(Teams.POINTS, "race", run));
  if (result && result.save && result.save.ok) return result;
  copyOwn(career, original);
  copyOwn(seasonRef, original.season);
  career.season = seasonRef;
  if (stale()) careerConflict = true;
  return null;
}

function gridSeats() {
  const out = [];
  for (const team of Teams.LIST) {
    if (!Teams.isReal(team) && team.id !== career.team) continue;
    gridDrivers(team).forEach((d, i) => out.push({ id: seasonDriverId(team.id, i), team, seat: i, driver: seatDriver(team.id, i, d) }));
  }
  return out;
}
const isPlayerSeat = (s) => s.team.id === career.team && s.seat === career.seat;
function ratingOf(s) { return DriverRatings.get(s.driver.code, s.team.tier, career.dev[s.id]); }

function driverStandings() {
  const rows = gridSeats().map((s) => ({ id: s.id, team: s.team, seat: s.seat, code: s.driver.code, pts: career.season.pts[s.id] || 0 }));
  // Same tie-break as the WORLD CHAMPION screen (SeasonCal.rank: points, then
  // countback) — a points-only sort here crowned a different driver in
  // history/contract goals than the one the results sheet showed.
  rows.sort((a, b) => (typeof SeasonCal !== "undefined" && SeasonCal.rank)
    ? SeasonCal.rank(career.season, a.id, b.id)
    : (b.pts - a.pts || (a.id < b.id ? -1 : 1)));
  rows.forEach((r, i) => { r.pos = i + 1; });
  return rows;
}
function teamStandings() {
  const rows = Teams.LIST.filter((t) => Teams.isReal(t) || t.id === career.team)
    .map((t) => ({ id: t.id, tier: t.tier, pts: career.season.teamPts[t.id] || 0 }));
  // SeasonCal.rankTeams: the results sheet's order too (points, countback, tier, id).
  rows.sort((a, b) => (typeof SeasonCal !== "undefined" && SeasonCal.rankTeams)
    ? SeasonCal.rankTeams(career.season, a.id, b.id)
    : (b.pts - a.pts || a.tier - b.tier || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
  rows.forEach((r, i) => { r.pos = i + 1; });
  return rows;
}
function expectedConstructor() {
  return new Map(Teams.LIST.filter((t) => Teams.isReal(t) || t.id === career.team)
    .slice().sort((a, b) => a.tier - b.tier).map((t, i) => [t.id, i + 1]));
}






function bumpAxis(d, axis, by) { d[axis] = clamp(Math.round((d[axis] || 0) + by), -DEV_MAX, DEV_MAX); }




// Winter driver development: GROWTH + FORM (±3) + NOISE (±2); the player's craft drifts from
// their recorded race craft. Deltas over DriverRatings. Design: docs/CAREER.md §Design notes (development).
const CRAFT_DEV = 12;     // rating points per unit of craft either side of BASE
function rolloverDrivers(dStand) {
  const posOf = new Map(dStand.map((r) => [r.id, r.pos]));
  const seasonMark = seasonCraft();
  for (const s of gridSeats()) {
    const r = ratingOf(s);
    const drift = (1 - r.experience / 100) * 6 - 1.5
      + clamp((tierFinish(s.team) - (posOf.get(s.id) || 22)) * 0.25, -3, 3)
      + (rnd(career.year, "dev", s.id) - 0.5) * 4;
    const d = career.dev[s.id] || (career.dev[s.id] = {});
    // Pace takes the whole drift; craft (the other developed axis) takes half —
    // or the player's season craft mark when one exists. Awareness and
    // consistency stay at the shipped rating for the career; the winter report
    // still lists them so a zero delta is visible. Experience is a flat +4.
    bumpAxis(d, "pace", drift);
    // `seasonMark` is null for a season raced entirely before craft existed, and
    // for one settled only through simCareerRound before it drew the fields —
    // both fall back to the inferred drift rather than reading as a bad year.
    bumpAxis(d, "craft", isPlayerSeat(s) && seasonMark != null
      ? clamp((seasonMark - CRAFT_BASE) * CRAFT_DEV, -3, 3) : drift * 0.5);
    d.experience = clamp(Math.round((d.experience || 0) + 4), 0, EXP_MAX);
  }
}


function rolloverTeams(tStand, expectedPos) {
  const posOf = new Map(tStand.map((r) => [r.id, r.pos]));
  for (const team of Teams.LIST) {
    if (!Teams.isReal(team) && team.id !== career.team) continue;
    const next = tdevStep(career.tdev[team.id] || 0, ((expectedPos.get(team.id) || 11) - (posOf.get(team.id) || 11)) * 0.5);
    if (next) career.tdev[team.id] = next; else delete career.tdev[team.id];
  }
}
// One winter: half the carry plus the shove, rounded half TOWARD ZERO so ±1
// decays alike (Math.round kept +1 and dropped -1, #5047).
function tdevStep(prev, shove) {
  const v = (Number(prev) || 0) * 0.5 + clamp(Number(shove) || 0, -TDEV_SHOVE, TDEV_SHOVE);
  return clamp(Math.sign(v) * Math.ceil(Math.abs(v) - 0.5), -TDEV_MAX, TDEV_MAX) || 0;
}


/** Fitted setup an AI car should resolve in career, or null → factory. */
function aiSetup(team) {
  return inCareer() && team && typeof CareerAiDev !== "undefined" ? CareerAiDev.fittedOf(career, team) : null;
}


const HIRE_MIN = 12;          // nobody drives for nothing
const HIRE_RAISE_MAX = 0.45;  // the steepest ask a good year can produce

function hireAsk(hire, pos, expected) {
  return Math.max(HIRE_MIN, Math.round((hire.salary || HIRE_MIN) * (1 + clamp((expected - pos) / 8, -0.35, HIRE_RAISE_MAX))));
}

function rolloverHire(dStand) {
  if (career.flavour !== "myteam" || !career.roster?.[0]) return;
  const hire = career.roster[0];
  if (hire.left > 0) hire.left--;
  if (hire.left > 0) { hire.pending = null; return; }
  const team = teamOf(career.team);
  const id = seasonDriverId(career.team, 1);
  const rowOf = dStand.find((r) => r.id === id);
  const pos = rowOf ? rowOf.pos : dStand.length;
  const expected = team ? tierFinish(team) : 12;
  // A driver who had a genuinely good year in a startup team gets looked at by
  // the rest of the grid, and sometimes simply goes. Deterministic off the
  // career seed, and only ever possible when they OUTPERFORMED — losing a driver
  // who was beaten all year would read as a bug rather than a story.
  const poached = pos < expected - 4
    && rnd(career.year, "hire", "poach") < 0.35;
  hire.pending = poached
    ? { kind: "left", ask: 0 }
    : { kind: "renew", ask: hireAsk(hire, pos, expected) };
}


// Take the pending offer: pay the new figure and re-sign for a year.
function renewHire(years) {
  if (!career || blocked()) return false;
  const hire = career.roster?.[0];
  if (hire?.pending?.kind !== "renew") return false;
  return commit(() => {
    hire.salary = hire.pending.ask;
    hire.left = clamp(years | 0 || 1, 1, 3);
    hire.pending = null;
  });
}
function hireDriver(code, years) {
  if (!career || blocked() || career.flavour !== "myteam") return false;
  const hire = career.roster?.[0];
  // The sitting hire is renewHire()'s: re-signing here paid the base ask instead of
  // the renewal figure and wiped their development.
  if (hire && hire.code === code) return false;
  const agent = FREE_AGENTS.find((x) => x.code === code);
  if (!agent) return false;
  return commit(() => {
    career.roster = [rosterEntry(agent, clamp(years | 0 || 1, 1, 3))];
    if (career.dev) delete career.dev[seasonDriverId(career.team, 1)];
  });
}
// Whether the seat needs a decision before the season can start.
function hirePending() {
  const hire = career?.roster?.[0];
  // A save that lost its hire row (#15173): the seat is as empty as a poached driver's, with nobody to name.
  if (!hire) return career?.flavour === "myteam" && !isEnded() ? { code: "", name: "", salary: 0, kind: "left", ask: 0 } : null;
  return hire.pending ? { code: hire.code, name: hire.name,
    salary: hire.salary, ...hire.pending } : null;
}






// The driver market lives in js/career/career-market.js (#7879 m2); Career hands it its own helpers.
// Built once at eval (CareerMarket is FULL and loads first); every ctx read happens at call time.
const market = CareerMarket.create({
  data: () => career, rnd, gridSeats, isPlayerSeat, ratingOf, driverRec,
  seasonDriverId, salaryFor, goalFor, ambition, teamOf,
  driverStandings, roundsTotal, seasonDone, era, eraSeasonsLeft, sponsorAt, tierFinish,
});
const { rolloverMarket, marketValue, makeOffers, paddock, chooseTalks: chooseTalksMarket,
  settleTalks, lockTalksOffer, settleTalksAccept, sillyOpen, drawRumours } = market;
const offerBar = (tier) => CareerMarket.offerBar(tier);
function offers() { return career ? career.offers : []; }
function chooseTalks(choice, teamId) {
  if (!career || blocked() || stale()) return false;
  let ok = false;
  return commit(() => { ok = chooseTalksMarket(choice, teamId); }) && ok;
}

function weakerSeat(team) {
  if (!team.drivers || team.drivers.length < 2) return 0;
  const rate = (i) => DriverRatings.overall(DriverRatings.get(seatDriver(team.id, i, team.drivers[i]).code, team.tier, career.dev[seasonDriverId(team.id, i)]));
  return rate(0) <= rate(1) ? 0 : 1;
}


// Read-only offer calculation, shared by the comparison and final signature.
function worksSnapshot(team) {
  const raw = team.factory || (Parts.FACTORY_PRESETS && Parts.FACTORY_PRESETS[team.id]) || Parts.DEFAULTS;
  const out = {};
  const allowed = (o) => (!o.teams || o.teams.includes(team.id)) && (!o.team || o.team === team.id) && (!o.suppliers || o.suppliers.includes(team.engine)) && (!o.supplier || o.supplier === team.engine);
  for (const cat of Parts.CATALOG) {
    let opt = cat.options.find((o) => o.id === raw[cat.id]);
    if (opt && !allowed(opt)) opt = cat.options.find((o) => o.id === opt.equivalent && allowed(o));
    out[cat.id] = (opt || cat.options.find((o) => o.id === Parts.DEFAULTS[cat.id]) || cat.options[0]).id;
  }
  return out;
}
function offerPreview(i) {
  if (!career || blocked()) return null;
  const o = career.offers && career.offers[i | 0], team = o && teamOf(o.teamId);
  if (!team) return null;
  const moving = team.id !== career.team, seat = moving ? weakerSeat(team) : career.seat;
  const fitted = moving ? worksSnapshot(team) : { ...career.fitted };
  const owned = moving ? ownedOf(fitted) : career.owned.slice();
  const kind = goalTypeOk(o.goal && o.goal.type), amb = ambition();
  const keep = kind === "beatRival" && o.goal && typeof o.goal.value === "string" && o.goal.value;
  const goal = { type: kind, value: keep || goalKind(kind).value(team, amb) };
  const mate = team.drivers && team.drivers[seat === 0 ? 1 : 0];
  const teammate = mate && seatDriver(team.id, seat === 0 ? 1 : 0, mate);
  const works = worksCost(team.id);
  const cap = Math.min(Math.round(works * BUDGET_MULT[clamp(career.budgetLvl | 0, 0, BUDGET_MULT.length - 1)]), Math.max(budgetCap(), works));
  return { index: i | 0, moving, teamId: team.id, teamName: team.name, seat,
    teammate: teammate ? { name: teammate.name, code: teammate.code } : null,
    fitted, resolvedFitted: Parts.resolveSetup ? { ...Parts.resolveSetup(fitted, team).setup } : { ...fitted }, currentFitted: { ...career.fitted }, currentCap: budget(), owned, cap, lostResearch: moving ? career.owned.filter((id) => !owned.includes(id)) : [],
    retained: { money: career.money, facility: career.facility, development: { ...(career.dev[seasonDriverId(career.team, career.seat)] || {}) } },
    deal: { team: team.id, seat, years: o.years, left: o.years, salary: Number.isFinite(Number(o.salary)) ? Number(o.salary) : 0, bonusPt: bonusPtFor(team), ambition: amb, goal },
    revision: careerRevision, signature: JSON.stringify([career.year, career.team, career.seat, career.rep, career.amb, career.offers, career.fitted, career.owned, career.dev, career.seats, career.money, career.facility, career.budgetLvl, Parts.legalityKey ? Parts.legalityKey() : ""]) };
}
function acceptOffer(i, reviewed) {
  if (!career || blocked() || stale()) return null;
  const preview = offerPreview(i);
  if (!preview || (reviewed && (reviewed.signature !== preview.signature || reviewed.revision !== preview.revision))) return null;
  const o = career.offers ? career.offers[i | 0] : null;
  const team = o && teamOf(o.teamId);
  if (!team) return null;
  const before = snap();
  if (team.id !== career.team) {
    const oldId = seasonDriverId(career.team, career.seat);
    // Read BEFORE career.team moves: seatDriver() answers "the player" for (team, seat).
    const seat = preview.seat;
    career.team = team.id;
    career.seat = seat;
    // DEVELOPMENT FOLLOWS THE DRIVER (docs/CAREER.md); unlike CareerMarket's swapSeats() the seats
    // do not trade, so the AI taking the old seat starts clean.
    const newId = seasonDriverId(career.team, career.seat);
    if (career.dev && oldId !== newId) {
      const mine = career.dev[oldId];
      if (mine) career.dev[newId] = mine; else delete career.dev[newId];
      delete career.dev[oldId];
    }
    // THE WORKS BUILD IS READ OUTSIDE THE ERA (as start()): rollover() already
    // installed the new bans, which would write DEFAULT parts into owned/fitted.
    career.owned = preview.owned.slice();
    career.fitted = { ...preview.fitted };
    SaveMigrate.dropKept(career, "owned", "fitted");   // research stays with the old team, unknown ids too (#16165)
  }
  career.deal = SaveMigrate.cloneJson(preview.deal);
  career.offers = [];
  SaveMigrate.dropKept(career, "offers");
  settleTalksAccept(team.id);
  if (!keep(before)) return null;
  Log.info("game", `Career.acceptOffer team=${team.id} years=${o.years}`);
  return career.deal;
}




// The code in a seat, for a driverId the championship recorded but whose display
// code the save never captured (a season settled entirely through careerSim).
function codeOf(id) {
  const [teamId, seat] = String(id).split(":");
  const t = teamOf(teamId);
  const d = t && seatDriver(teamId, seat | 0, t.drivers[seat | 0]);
  return (d && d.code) || id;
}


// The cumulative career record (seasons closed out, wins, podiums, titles,
// constructors' titles, points), which outlives the trimmed history archive.
// migrateCareer derives it for older saves; the fallback serves a career built
// without it (a test harness whose migrateCareer is the identity).
function tallyOf(c) {
  // The guarded sum (object rows only, capped adds) is SaveMigrate's: one copy (#10224 C17).
  return c.tally && typeof c.tally === "object" ? c.tally : SaveMigrate.tallyOf(c.history);
}
// The record every screen shows: the closed seasons' tally plus the season in progress, which counts as one
// unless the career ended with no races run since its last rollover (#10581, G253). By place, a classified DNF
// included, as archiveSeason counts it. A missing or non-number tally field is 0, never NaN (#10290 C8).
function recordOf(c) {
  const t = c ? tallyOf(c) : {}, rows = c?.results || [];
  const n = (k) => (Number.isFinite(t[k]) ? t[k] : 0), top = (p) => rows.filter((r) => r?.p >= 1 && r.p <= p).length;
  return { seasons: n("seasons") + (c && (!c.ended || rows.length) ? 1 : 0), wins: n("wins") + top(1),
    podiums: n("podiums") + top(3), titles: n("titles"), cTitles: n("cTitles") };
}




// Guarded like scoreRound: a refused save restores in place (season alias kept) (#4825).
function rollover() {
  // A partial season is never archived (__apex.careerRollover reaches here unguarded).
  if (!career || isEnded() || blocked() || stale() || !seasonDone()) {
    if (career && stale()) {
      careerConflict = true;
      lastSave = { ok: false, durable: false, reason: "conflict" };
    }
    return null;
  }
  const original = SaveMigrate.cloneJson(career);
  const seasonRef = career.season;
  // A throw mid-winter (year bumped, results not reset) restores like a refused
  // save, so the next hub save cannot persist a half-rolled career (#7750).
  let result = null, threw = false;
  try { result = rolloverApply(); } catch (e) { threw = true; Log.warn("game", "Career.rollover threw; restored", e); }
  if (!threw && lastSave && lastSave.ok && lastSave.durable) return result;
  const reason = threw ? "error" : (lastSave && lastSave.reason) || "conflict";
  const restoredSeason = original.season;
  copyOwn(career, original);
  career.season = seasonRef;
  copyOwn(seasonRef, restoredSeason);
  // Only a revision conflict poisons later saves; a full store or a lost lock
  // keeps its own reason so the next save can retry (#6744). The year went back,
  // so the era's legality does too, before anything reads Parts (#6478 row 5).
  if (reason === "conflict") careerConflict = true;
  lastSave = { ok: false, durable: false, reason };
  applyRegs();
  return null;
}

function retire() {
  if (!career || isEnded()) return false;
  const before = snap();
  // A finished year is closed first; results go, as at the cap (#14939).
  if (seasonDone() && career.results.length) { archiveSeason(driverStandings(), teamStandings()); career.results = []; }
  career.ended = { reason: "retired", year: career.year };
  career.offers = [];
  SaveMigrate.dropKept(career, "offers");
  sealing = true;
  try { return keep(before); } finally { sealing = false; }
}
const ended = () => (isEnded() ? { ...career.ended } : null);
// #10893. The mark is written once by SaveMigrate. SPARE_PAST_CAP is the only
// reversal: false and this is never true, so the cap applies again.
function capSpared(c) {
  return !!(c && c.capExempt === true && !c.ended && SaveMigrate.SPARE_PAST_CAP === true);
}
const seasonsLeft = () => {
  const done = tallyOf(career).seasons;
  // career-ui.js retireButton(): >1 is "N seasons left", else "final season". A spared
  // career reports CAREER_SEASONS. slotInfo reads tally.seasons, not this.
  if (capSpared(career)) return CAREER_SEASONS;
  return Math.max(0, CAREER_SEASONS - done);
};




// The season's history row and tally share, once: rolloverApply or a post-finale retire().
function archiveSeason(dStand, tStand) {
  const me = seasonDriverId(career.team, career.seat);
  const myRow = dStand.find((r) => r.id === me);
  const myTeam = tStand.find((r) => r.id === career.team);
  const champ = dStand[0];

  const entry = {
    year: career.year, team: career.team,
    pos: myRow ? myRow.pos : dStand.length, pts: myRow ? myRow.pts : 0,
    cPos: myTeam ? myTeam.pos : tStand.length, cPts: myTeam ? myTeam.pts : 0,
    champion: champ ? (career.season.driverCodes[champ.id] || codeOf(champ.id)) : "",
    wins: career.results.filter((r) => r.p === 1).length,
    podiums: career.results.filter((r) => r.p > 0 && r.p <= 3).length,
    // The season's race craft, rounded, or null for a year raced before it
    // existed. Read straight after this by rolloverDrivers, which develops the
    // player's craft axis from it; `career.results` is cleared further down.
      craft: (sc => sc == null ? null : Math.round(sc * 100) / 100)(seasonCraft()),
  };
  // The cumulative record is taken BEFORE the archive is trimmed: HISTORY_MAX
  // keeps the last ten seasons for the screen, the tally keeps all of them.
  const tally = career.tally = tallyOf(career);
  // Races started, each season under its own calendar; a save from before it takes today's once.
  tally.starts = (tally.starts ?? tally.seasons * roundsTotal()) + career.results.length;
  tally.seasons++;
  tally.wins += entry.wins;
  tally.podiums += entry.podiums;
  tally.pts += entry.pts;
  if (entry.pos === 1) tally.titles++;
  if (entry.cPos === 1) tally.cTitles++;
  career.history.push(entry);
    if (career.history.length > HISTORY_MAX) career.history.splice(0, career.history.length - HISTORY_MAX);
  return entry;
}

function rolloverApply() {
  const dStand = driverStandings();
  const tStand = teamStandings();
  // Dice and the expected order belong to the year that just ended. year++
  // and applyRegs() below can ban a step that was legal a line earlier.
  const devYear = career.year;
  const devExpect = expectedConstructor();
  const entry = archiveSeason(dStand, tStand), tally = career.tally;




  const winterSeats = gridSeats().filter((seat) => seat.team.id === career.team);
  const winterBefore = winterSeats.map((seat) => ({ seat, rating: ratingOf(seat) }));
  const teamBefore = { ...career.tdev };
  const seasonGrid = Teams.LIST.filter((t) => Teams.isReal(t) || t.id === career.team);
  // The race's own scale (AiPace.base): the trim reads the bare tier, development multiplies outside it.
  const racePace = (t, dev) => {
    const v = Teams.TIER_V && Teams.TIER_V[t.tier] || 1;
    return v * (1 + (dev[t.id] || 0) * TDEV_TO_PACE) * (typeof AiDrive !== "undefined" ? AiDrive.paceTrim(v * RANK_SKILL) : 1);
  };
  const teamOrder = (dev) => seasonGrid.slice().sort((a, b) => racePace(b, dev) - racePace(a, dev) || a.id.localeCompare(b.id)).map((t) => t.id);
  const ranksBefore = teamOrder(teamBefore);
  const buildsBefore = JSON.stringify(career.aiParts || {});
  const oldEra = era();
  rolloverDrivers(dStand);
  rolloverTeams(tStand, devExpect);
  const ranksAfter = teamOrder(career.tdev);
  career.winterReport = { year: devYear, drivers: winterBefore.map(({ seat, rating }) => {
    const after = ratingOf(seat), axes = {};
    for (const key of ["pace", "craft", "awareness", "consistency", "experience"]) axes[key] = { before: rating[key], after: after[key], delta: after[key] - rating[key] };
    return { code: seat.driver.code, name: seat.driver.name, player: isPlayerSeat(seat), axes };
  }), team: { id: career.team, before: teamBefore[career.team] || 0, after: career.tdev[career.team] || 0 },
  teams: seasonGrid.map((t) => ({ id: t.id, name: t.name, before: teamBefore[t.id] || 0, after: career.tdev[t.id] || 0, rankBefore: ranksBefore.indexOf(t.id) + 1, rankAfter: ranksAfter.indexOf(t.id) + 1, delta: (career.tdev[t.id] || 0) - (teamBefore[t.id] || 0) })).sort((a, b) => Math.abs(b.rankAfter - b.rankBefore) - Math.abs(a.rankAfter - a.rankBefore) || Math.abs(b.delta) - Math.abs(a.delta) || a.id.localeCompare(b.id)).slice(0, 3),
  explanation: "Driver pace combines experience, season results and form; your craft also uses settled driving. Team development reflects constructors performance and previous development decay." };
  rolloverMarket();




  // The market value is read AFTER the goal's reputation moves below: it used to be
  // snapshotted first, so a missed goal cost this winter's offers at once while a
  // met one only paid out next year. `mvPenalty` is the miss's extra cut.
  let mvPenalty = 0;
  // THE CONTRACT'S SEASON GOAL, RESOLVED. Met is worth reputation; missed costs
  // reputation AND market value, so next winter's offers come from further down
  // the offerBar() ladder the hub shows all season. No money either way:
  // tools/car/career-economy.mjs does not model a per-season bonus and every
  // figure in docs/CAREER.md would go stale. MY TEAM has nobody to promise to.
  if (career.flavour !== "myteam" && career.deal && career.deal.goal) {
    // ASSEMBLED FROM THE ARCHIVE, so a kind can only ask what the season entry
    // already knows. matePos is the one extra: the other side of your own
    // garage, which `entry` has no reason to carry.
    const mateId = seasonDriverId(career.team, career.seat === 0 ? 1 : 0);
    const mateRow = dStand.find((r) => r.id === mateId);
    // The rival is read from dStand for the same reason the mate is: these rows
    // are the season that was just RACED. rolloverDrivers() has already shuffled
    // the grid by the time this runs, so asking the live grid for the seat would
    // measure — and name — whoever moved into it over the winter.
    const rivalRow = career.deal.goal.type === "beatRival"
      ? dStand.find((r) => r.id === career.deal.goal.value) : null;
    const res = { pos: entry.pos, cPos: entry.cPos, wins: entry.wins,
                  podiums: entry.podiums, matePos: mateRow ? mateRow.pos : null,
                  rivalPos: rivalRow ? rivalRow.pos : null };
    const met = goalKind(career.deal.goal.type).met(career.deal.goal.value, res);
    // Priced by the promise that was SIGNED (deal.ambition), never by whatever
    // the picker happens to show now — career.amb is the pick for the NEXT deal.
    const A = AMBITION[ambitionOf(career.deal)];
    career.rep = clamp(career.rep + (met ? A.rep : -A.rep), 0, 100);
    if (!met) mvPenalty = A.mv;
    // Transient, like career.moves: drawn once on the end-of-season sheet, absent
    // on an older save (the sheet skips the line), so no CAREER_V rung is owed.
    career.goalResult = { value: career.deal.goal.value, pos: entry.pos, met,
                          type: career.deal.goal.type,
                          label: goalLabel(career.deal.goal, rivalRow && rivalRow.code),
                          ambition: ambitionOf(career.deal) };
  } else {
    career.goalResult = null;
  }
  followBeatRival(dStand);
  settleTalks();
  const mv = Math.max(0, marketValue(dStand) - mvPenalty);
  if (career.flavour !== "myteam" && career.deal && career.deal.left > 0) career.deal.left--;
  rolloverHire(dStand);
  // A CONTRACT THAT RUNS IS A CONTRACT: offers are drawn only in the winter the
  // term expires. Running makeOffers every winter beside `left--` would reset
  // the term on re-signing, so "3 seasons" could never become 2. Until then
  // the hub goes straight to NEXT RACE (the empty-list path MY TEAM always took).
  // The year turns first: an offer is for the season it starts, and its goal and dice read career.year (#11564 S4.4-1).
  career.year++;
  if (career.flavour === "myteam" && career.deal && teamOf(career.team))
    career.deal.goal = goalFor(teamOf(career.team), ambitionOf(career.deal), career.year);
  career.offers = career.deal?.left > 0 ? [] : makeOffers(mv);
  SaveMigrate.dropKept(career, "offers");   // last winter's
  lockTalksOffer();


  // A NEW YEAR CAN BE A NEW RULESET. Pushed here rather than left to the next
  // engage(): rollover() runs while the career is still the thing being played,
  // and budgetCap()/the garage read the era on the very next hub build.
  applyRegs();
  // A step fitted under last year's rules can be illegal the moment the era
  // flips. Strip those, then develop against the ruleset that is now in force.
  // The dice stay on devYear so an existing save's winter stream does not jump.
  if (typeof CareerAiDev !== "undefined") {
    if (CareerAiDev.scrubFitted) CareerAiDev.scrubFitted(career);
    if (CareerAiDev.developWinter) CareerAiDev.developWinter(career, tStand, devExpect, rnd, devYear);
  }
  career.winterReport.carBuildsChanged = buildsBefore !== JSON.stringify(career.aiParts || {});
  career.winterReport.eraChanged = !!(oldEra && era() && oldEra.id !== era().id);
  // MUTATED IN PLACE, never reassigned: game.js aliases this exact object as its
  // `season` (openCareer does `season = c.season`), and a fresh object would
  // orphan that alias so the next race wrote its points into a dead one.
  const s = career.season;
  s.round = 0; s.pts = {}; s.teamPts = {}; s.driverCodes = {};
  // SeasonCal.award accumulates the countback histogram here; left alone, a
  // points tie in season N was broken by season N-1's wins. The weekend
  // staging fields are last season's too.
  s.finishes = {};
  // …and the per-round tallies: award() ADDS into roundPts[id][round], so each
  // index kept summing across years, and objPick is keyed by round alone, so
  // last season's round-1 brief was pre-selected for the new round 1.
  s.roundPts = {};
  // startedRound is markWeekendStarted's stamp: kept, it locked the same round's brief next year.
  for (const k of ["lastFl", "stage", "sprintOrder", "qualiOrder", "qualiTrack", "qualiMode", "qualiSeat", "startedRound"]) delete s[k];
  stampCalendar(s, career.calSet);
  career.results = [];
  // mediaRound is a round index: kept, it skipped the same round's PRESS card next year (#14745).
  career.obj = career.objPick = career.mediaRound = null;
  career.paidSponsors = [];
  if (rivalHeat()) RivalHeat.rollover(career);   // #13592
  if (tally.seasons >= CAREER_SEASONS && !capSpared(career)) {
    career.ended = { reason: "cap", year: devYear };
    career.offers = [];
  }
  // Season boundary is one-way: a quota-refused session-only write must not
  // leave year++ / winter transfers that vanish on reload (adoption uses the
  // same requireDurable gate).
  sealing = isEnded();
  try { save({ requireDurable: true }); } finally { sealing = false; }
  return { year: career.year, champion: entry.champion, summary: entry,
           offers: career.offers, history: career.history, moves: career.moves };
}




// THE SEASON'S CALENDAR IS STAMPED, because the save holds only `season.round` (an
// index) and Tracks.SEASON is whatever this build ships: a circuit added, a
// `classic` flip or a reorder between two visits made the next race the wrong
// circuit (one skipped, or the one just raced again) and moved the finale.
// start() and rollover() stamp the ids; every reader below resolves them. The
// standalone Season does the same with `config.trackIds` + resume()'s remap.
function calIdsNow(set) {
  if (set === "real2026" && typeof SeasonCal !== "undefined" && SeasonCal.presetIds) {
    const real = SeasonCal.presetIds("real2026");
    if (real.length && real.length === (SeasonCal.REAL_2026 || []).length) return real.slice();
  }
  const ids = (Tracks.SEASON || []).map((t) => t && t.id);
  return ids.length && ids.every((id) => typeof id === "string") ? ids : null;   // null: a stub catalogue without ids
}
function stampCalendar(season, set) {
  const ids = calIdsNow(set);
  if (ids) season.calIds = ids; else delete season.calIds;
}
// The tracks this career's season is raced on, in order. Tracks.SEASON itself when
// the save carries no stamp (or the stamp cannot be resolved), so nothing else moves.
let calMemo = null;
function calendarOf(c) {
  const all = Tracks.SEASON || [], ids = c && c.season && c.season.calIds;
  if (!Array.isArray(ids) || !ids.length) return all;
  const list = Tracks.LIST || [];
  if (calMemo && calMemo.ids === ids && calMemo.list === list && calMemo.n === list.length) return calMemo.cal;
  const byId = new Map(list.map((t) => [t.id, t]));
  const cal = ids.map((id) => byId.get(id)).filter(Boolean);
  const out = cal.length === ids.length ? cal : all;
  calMemo = { ids, list, n: list.length, cal: out };
  return out;
}
const CAL_MAX = 64;
// A legacy round is bounded only below; migrate re-raises it past a stray r (#14127 R4).
function capRound(c) {
  const len = calendarOf(c).length, s = c.season;
  if (len && Number.isInteger(s.round) && s.round > len) s.round = len;
  return c;
}
function restartSeason(c) {
  const s = c.season;
  if (typeof CareerPlanning !== "undefined") CareerPlanning.remapWeekend(c, s.round, 0);
  s.round = 0; s.pts = {}; s.teamPts = {}; s.roundPts = {}; s.finishes = {};
  c.results = []; c.paidSponsors = []; c.mediaRound = null;
}
// Missing stamped circuits stay read-only until explicit adoption.
function adoptCalendar(c, explicit) {
  const s = c && c.season;
  if (!s || typeof s !== "object") return c;
  const ids = s.calIds;
  if (!explicit && typeof CareerPlanning !== "undefined" && CareerPlanning.protect(c, Tracks.LIST || [])) {
    calendarProtection = { raw: store.raw ? store.raw(liveSlotKey()) : JSON.stringify(c), missing: CareerPlanning.missing(c, Tracks.LIST || []) };
    protectedRaw.set(liveSlotKey(), calendarProtection.raw);
    return c;
  }
  if (!Array.isArray(ids) || !ids.length || ids.length > CAL_MAX ||
      ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length) {
    if (explicit) restartSeason(c);
    stampCalendar(s, c.calSet);
    return capRound(c);
  }
  const known = new Set((Tracks.LIST || []).map((t) => t && t.id));
  if (!known.size || ids.every((id) => known.has(id))) return capRound(c);
  const keep = ids.filter((id) => known.has(id));
  if (!keep.length) { restartSeason(c); stampCalendar(s, c.calSet); return c; }
  const done = Number.isInteger(s.round) ? Math.min(Math.max(s.round, 0), ids.length) : 0;
  const to = []; let n = 0;                       // old round -> new round, or -1 (dropped)
  ids.forEach((id, i) => { to[i] = known.has(id) ? n++ : -1; });
  s.round = ids.slice(0, done).filter((id) => known.has(id)).length;
  s.calIds = keep;
  // The shown PRESS card follows its race; left alone, it hid the next race's card (#14812).
  c.mediaRound = to[c.mediaRound] >= 0 ? to[c.mediaRound] : null;
  if (s.roundPts && typeof s.roundPts === "object") {
    for (const id of Object.keys(s.roundPts)) {
      const row = [];
      (Array.isArray(s.roundPts[id]) ? s.roundPts[id] : []).forEach((v, r) => { if (to[r] >= 0) row[to[r]] = v; });
      s.roundPts[id] = row;
    }
  }
  if (Array.isArray(c.results)) {
    c.results = c.results.filter((r) => r &&
      (!("r" in r) || Number.isInteger(r.r) && r.r >= 0 && r.r < ids.length));
    c.results.forEach((r) => {
      if (!("r" in r)) return;
      if (to[r.r] >= 0) r.r = to[r.r];
      else {
        // Scored races remain career achievements, but have no index in the
        // shortened schedule. Absent r survives migration without becoming 0
        // and cannot satisfy a settlement guard or a sponsor/calendar window.
        r.archivedCircuit = ids[r.r];
        delete r.r;
      }
    });
  }
  if (typeof CareerPlanning !== "undefined") CareerPlanning.remapWeekend(c, done, s.round);
  else { c.objPick = null; delete s.startedRound; }
  keepClosedSponsors(c);
  return c;
}
// A window open again on the adopted calendar is unpaid (G247).
function keepClosedSponsors(c) {
  if (!Array.isArray(c.paidSponsors) || !c.paidSponsors.length) return;
  const round = Number.isInteger(c.season.round) ? c.season.round : 0;
  const closed = new Set();
  for (let start = 0, idx = 0; start < round; idx++) {
    const kind = sponsorKind(c, idx);
    if (start + sponsorCut(c, start, idx, kind).window <= round) closed.add(idx);
    start += kind.window;
  }
  c.paidSponsors = c.paidSponsors.filter((idx) => closed.has(idx));
}

function planning() {
  if (typeof CareerPlanning === "undefined") return null;
  return CareerPlanning.create({
    data: () => career, blocked, commit, api: () => Career,
    raw: () => store.raw ? store.raw(liveSlotKey()) : null,
    protection: () => calendarProtection, revision: currentRevision, armed: () => careerRevision,
    adopt: () => {
      if (!calendarProtection || careerConflict || currentRevision() !== careerRevision ||
          (store.raw && store.raw(liveSlotKey()) !== calendarProtection.raw) ||
          (typeof SaveMigrate !== "undefined" && career.v > SaveMigrate.CAREER_V)) return false;
      const original = career, protection = calendarProtection;
      career = adoptCalendar(SaveMigrate.cloneJson(career), true);
      // Adoption is accepted only after durable storage; refusal must not queue a session-only replacement.
      calendarProtection = null; save({ requireDurable: true });
      if (!lastSave.durable) { career = original; calendarProtection = protection; return false; }
      protectedRaw.delete(liveSlotKey()); return true;
    },
  });
}
function round() { return career ? career.season.round : 0; }
function roundsTotal() { return calendarOf(career).length; }
function seasonDone() { return career ? career.season.round >= calendarOf(career).length : false; }
function calendar() { return calendarOf(career); }
// LIST index of the round about to be raced. Once the calendar is exhausted
// (`seasonDone`), clamp to the LAST valid round — callers (openCareer / #res-next
// → scheduleFlybyTrack → loadTrack) must never see -1, which crashes on `def.night`.
function trackIndex() {
  const cal = calendarOf(career);
  const n = cal.length;
  if (!n) return -1;
  const r = career ? career.season.round : 0;
  const i = Math.min(Math.max(0, r), n - 1);
  return cal === Tracks.SEASON ? Tracks.seasonIndex(i) : Tracks.LIST.indexOf(cal[i]);
}


// A compact snapshot for the HUD, the hub header and __apex.careerState().
function state() {
  if (!career) return null;
  const team = teamOf(career.team);
  return {
    flavour: career.flavour, year: career.year,
    round: career.season.round, rounds: calendarOf(career).length,
    team: career.team, teamName: team ? team.name : career.team,
    money: career.money, rep: career.rep,
    budget: budget(), budgetLvl: career.budgetLvl,
    budgetCost: budgetUpgradeCost(), budgetMax: BUDGET_MULT.length - 1,
    budgetNext: budgetAt(career.budgetLvl + 1),
    facility: facility(), facilityCost: facilityCost(),
    facilityDiscount: facilityDiscount(),
    owned: career.owned.length,
    deal: career.deal, obj: objective(),
    // A COPY, not the table's own row: ERAS entries are shared and only the
    // Regulations object itself is frozen.
    era: (() => {
      const e = era();
      return e ? { id: e.id, name: e.name, blurb: e.blurb, cats: e.cats.slice(),
                   left: eraSeasonsLeft(), banned: Regulations.bannedIds(e.id).size } : null;
    })(),
    // The PENDING pick (what the next contract signs at). What the CURRENT deal
    // was signed at is deal.ambition, one line up — the two differ for a whole
    // season whenever the player moves the picker mid-term.
    amb: ambition(),
    dnfs: career.results.filter((r) => r.dnf).length,
    // Season race-craft average, or null before the first race. Rounds saved
    // before craft existed have no `craft` key and are skipped rather than
    // counted as zero, which would read as a season of wall-scraping.
    craft: seasonCraft(), roster: career.roster, wages: wageBill(), hire: hirePending(), sponsor: sponsor(), offers: career.offers.length, moves: (career.moves || []).length, seasons: tallyOf(career).seasons, ended: ended(), seasonsLeft: seasonsLeft(), slot: slotIdx, slotFlavour, slotsTotal: SLOTS };
}

return {
  PRIZE, RESEARCH_MULT, TDEV_MAX, TDEV_REACH, TDEV_TO_PACE, START_MONEY, tdevStep,
  planning,
  OBJ_BONUS, OBJ_REP, HISTORY_MAX, CAREER_SEASONS, retire, ended, seasonsLeft, craftScore, seasonCraft, cleanRacingTally,
  SLOTS, FLAVOURS, slotKey, flavourIn, slotIn, scored, slot, slots, selectSlot, useSlot, deleteSlot, slotRevision, armedRevision, firstFree, usedCount,
  data, active, inCareer, conflicted, engage, load, persistMigrations, save, saveStatus, newerSave, clear, start, state, rnd, hash, seasonSeed,
  GRANT, freeMoney, grant, partsCount,
  sponsor, sponsorAt, sponsorSlot, sponsorLabel,
  FACILITY_MAX, FACILITY_DISCOUNT, FACILITY_DISCOUNT_MAX, facility, facilityCost, facilityDiscount,
  upgradeFacility, SPONSOR_KINDS,
  renewHire, hireDriver, hirePending, HIRE_MIN,
  salaryFor, expectedFinish, tierFinish, driverOverride, devFor,
  AMBITION, ambition, ambitionOf, setAmbition, goalValueFor,
  GOAL_KINDS, GOAL_ORDER, goalLabel, goalNow, goalOnTrack, goalTypeFor,
  era, eraSeasonsLeft, seasonsElapsed, applyRegs,
  gridDrivers, freeAgents, MYTEAM_WORKS,
  paceMult, teamStats, aiSetup,
  owned, researchCost, research, budget, upgradeBudget,
  identityValue, setIdentityValue, setIdentityValues, onIdentityChange, identityRevision: () => identityRevision,
  objective, objectiveFor, objectiveLabel, objectiveMet, prizeFor, settleRound, scoreRound, budgetCap,
  OBJ_CHOICES, objectiveChoices, objectivePick, chooseObjective, objectiveLocked, markWeekendStarted,
  driverStandings, teamStandings, rollover, offers, offerPreview, acceptOffer, marketValue, offerBar,
  paddock, chooseTalks, sillyOpen, drawRumours,
  round, roundsTotal, seasonDone, trackIndex, calendar, tallyOf, recordOf,
  mediaResetSession, mediaNoteContact, mediaSessionContacts,
};
})();
Object.freeze(Career);
