/* Apex 26 — CAREER BACKUP MERGE: how an imported backup's standalone extras
   meet this device's (#7879 / #7351 C5, carved from career-backup.js). Newer
   local season progress is kept, badges and Daily days are unions, records only
   fill gaps. Pure over its inputs: CareerBackup owns the cleaners and passes
   cleanExtra / DAY_RE in; SaveMigrate and Teams are read at call time. */
const CareerBackupMerge = (function () {
  "use strict";

  // deps: { cleanExtra(name, raw) -> { ok, value | reason }, DAY_RE }
  function create(deps) {
    const cleanExtra = deps.cleanExtra, DAY_RE = deps.DAY_RE;
    const isObj = M4.isObj;

    // A standalone season further along than the backup's (a later round, or
    // more points at the same round) is newer progress: keep it.
    function seasonPts(sz) {
      let n = 0;
      if (isObj(sz.pts)) for (const k of Object.keys(sz.pts)) n += Number.isFinite(sz.pts[k]) ? sz.pts[k] : 0;
      return n;
    }
    function completeSeasonGrid(order, seat) {
      if (typeof Teams === "undefined" || !Teams.isReal || !Array.isArray(Teams.LIST)) return false;
      if (!Teams.LIST.some(team => team.id === seat[1])) return false;
      const ids = new Set(order.map(row => typeof row === "string" ? row : row.id));
      if (!ids.has(seat[0]) || !seat[0].startsWith(seat[1] + ":")) return false;
      // game.js gridTeams/seatsFor: standalone races use every real team plus
      // the player's custom/Legends team. Legends contributes ONE car, with
      // seat ID 0 regardless of the selected legend; Career's hired seat is out.
      let count = 0;
      for (const team of Teams.LIST) if (Teams.isReal(team) || team.id === seat[1]) {
        const n = Array.isArray(team.drivers) ? (team.legends ? Math.min(1, team.drivers.length) : team.drivers.length) : 0;
        if (!n) return false;
        for (let i = 0; i < n; i++) if (!ids.has(team.id + ":" + i)) return false;
        count += n;
      }
      return ids.size === count;
    }
    // The qualifying grid and its stamps, from SaveMigrate.SEASON_FIELDS (#7337).
    function qualiKeys() { return Object.keys(SaveMigrate.SEASON_FIELDS).filter((k) => SaveMigrate.SEASON_FIELDS[k].group === "quali"); }
    function qualifyingAhead(local, incoming) {
      // Qualifying adds progress without changing the round or points. Only
      // protect an intact, stamped grid for the same championship/weekend;
      // a backup carrying its own grid remains an intentional replacement.
      if (incoming.qualiOrder != null && (!Array.isArray(incoming.qualiOrder) || incoming.qualiOrder.length)) return false;
      const a = cleanExtra("season", local), b = cleanExtra("season", incoming);
      if (!a.ok || !b.ok) return false;
      const mine = a.value, theirs = b.value, order = mine.qualiOrder;
      if (!order || !order.length || mine.qualiMode !== "season" || !mine.qualiSeat
          || !mine.config || !mine.config.quali || mine.qualiTrack !== mine.config.trackIds[mine.round]) return false;
      const seat = mine.qualiSeat.split("|");
      if (!completeSeasonGrid(order, seat)) return false;
      for (const key of qualiKeys().filter((k) => k !== "qualiOrder")) {
        if (incoming[key] != null && incoming[key] !== mine[key]) return false;
      }
      // A first racing draw stamps the seed after a pre-weekend export. Once
      // the backup has one, a different/missing local seed means another season.
      if (incoming.seed != null && incoming.seed !== mine.seed) return false;
      if (local.seed != null && local.seed !== mine.seed) return false;
      // `you` is the seat, not progress: an older backup has none (#7309).
      for (const key of [...qualiKeys(), "seed", "you"]) {
        delete mine[key]; delete theirs[key];
      }
      return SaveMigrate.sameSeasonValue(mine, theirs);
    }
    function seasonAhead(local, incoming) {
      if (!isObj(local)) return false;
      // apply() writes the CLEANED season; compare that round, not a raw outlier.
      // (round > 200 / non-integer is refused by cleanExtra as season-invalid.)
      if (isObj(incoming)) { const c = cleanExtra("season", incoming); if (c && c.value) incoming = Object.assign({}, incoming, { round: c.value.round }); }
      const a = local.round | 0, b = incoming.round | 0;
      return a !== b ? a > b : seasonPts(local) > seasonPts(incoming)
        || qualifyingAhead(local, incoming) || sprintAhead(local, incoming);
    }
    function sprintAhead(local, incoming) {
      // A shortened sprint can award zero points but still advance to the GP.
      // Protect that stage only within the same championship and weekend.
      if (local.stage !== "race" || incoming.stage === "race") return false;
      const a = cleanExtra("season", local), b = cleanExtra("season", incoming);
      if (!a.ok || !b.ok) return false;
      const mine = a.value, theirs = b.value, c = mine.config;
      const id = c && c.trackIds[mine.round];
      if (!id || !(c.sprint === true || (c.sprint === "rounds" && c.sprintIds.includes(id)))
          || !SaveMigrate.sameSeasonValue(c, theirs.config) || mine.round !== theirs.round) return false;
      if ((incoming.seed != null && incoming.seed !== mine.seed)
          || (local.seed != null && local.seed !== mine.seed)) return false;
      // award() adds zero-valued rows and display codes even when nobody scores.
      const nonzero = (map) => Object.fromEntries(Object.entries(map).flatMap(([key, value]) => {
        if (Array.isArray(value)) {
          value = value.slice();
          while (value.length && !value[value.length - 1]) value.pop();
        }
        return (Array.isArray(value) ? value.length : value) ? [[key, value]] : [];
      }));
      for (const key of ["pts", "teamPts", "finishes", "roundPts"]) {
        if (!SaveMigrate.sameSeasonValue(nonzero(mine[key]), nonzero(theirs[key]))) return false;
        delete mine[key]; delete theirs[key];
      }
      for (const id of Object.keys(theirs.driverCodes)) if (mine.driverCodes[id] !== theirs.driverCodes[id]) return false;
      // award() clears the previous GP's fastest-lap marker even on a
      // scoreless sprint. Its bonus is already in the ledgers checked above.
      for (const key of ["stage", "seed", "driverCodes", "lastFl", ...qualiKeys(), "you"]) {
        delete mine[key]; delete theirs[key];
      }
      return SaveMigrate.sameSeasonValue(mine, theirs);
    }

    // Badges are earned once and never revoked: import is a UNION of the two
    // { got: { id: ts } } maps, the earlier unlock time winning.
    function mergeBadges(local, incoming) {
      if (!isObj(local)) return incoming;
      const out = Object.assign({}, incoming, local);
      if (isObj(local.got) || isObj(incoming.got)) {
        const got = Object.assign({}, isObj(incoming.got) ? incoming.got : {});
        const mine = isObj(local.got) ? local.got : {};
        for (const id of Object.keys(mine)) {
          const t = mine[id];
          if (Number.isFinite(t) && (!Number.isFinite(got[id]) || t < got[id])) got[id] = t;
        }
        out.got = got;
      }
      // BEST OVERTAKE is a record: the larger climb wins, this device's on a tie.
      const gained = (b) => isObj(b.climb) && Number.isFinite(b.climb.gained) ? b.climb.gained : 0;
      if (gained(incoming) > gained(local)) out.climb = incoming.climb;
      return out;
    }

    // THE DAILY CHALLENGE MERGES PER DAY, like badges: a day's best is the
    // faster of the two (each class too), laps the larger count, and the streak
    // is the one with the later `last` day (the longer one on the same day).
    // Writing the backup wholesale reset today's streak and bests to last week's.
    function betterBest(a, b) {
      const fa = Number.isFinite(a) && a > 0, fb = Number.isFinite(b) && b > 0;
      if (fa && fb) return Math.min(a, b);
      return fa ? a : (fb ? b : null);
    }
    function mergeDayEntry(mine, theirs) {
      if (!isObj(mine)) return theirs;
      if (!isObj(theirs)) return mine;
      const out = Object.assign({}, theirs, mine);
      // No side has a best: invent none (cleanDayEntry emits best only when present; #11604 H8).
      if (Object.prototype.hasOwnProperty.call(out, "best")) out.best = betterBest(mine.best, theirs.best);
      // No side has laps: invent none (#12466 B4).
      if ("laps" in mine || "laps" in theirs) out.laps = Math.max(mine.laps | 0, theirs.laps | 0);
      if (isObj(mine.classes) || isObj(theirs.classes)) {
        const a = isObj(mine.classes) ? mine.classes : {}, b = isObj(theirs.classes) ? theirs.classes : {};
        out.classes = {};
        for (const k of Object.keys(Object.assign({}, b, a))) out.classes[k] = mergeDayEntry(a[k], b[k]);
      }
      return out;
    }
    function mergeDaily(local, incoming) {
      if (!isObj(local)) return incoming;
      const out = Object.assign({}, incoming, local);
      const a = isObj(local.days) ? local.days : {}, b = isObj(incoming.days) ? incoming.days : {};
      if (isObj(local.days) || isObj(incoming.days)) {
        out.days = {};
        for (const day of Object.keys(Object.assign({}, b, a)).sort()) out.days[day] = mergeDayEntry(a[day], b[day]);
      }
      const sa = isObj(local.streak) ? local.streak : null, sb = isObj(incoming.streak) ? incoming.streak : null;
      if (sa || sb) out.streak = mergeStreak(sa, sb, out.days);
      return out;
    }
    // #8161: a streak is the run of played days ending at `last`. Picking the later of the two
    // streaks dropped the other side's run: a Nov 26–30 file restored into a Dec 1 profile read
    // 1, not 6. Union both runs with every played day either side kept, then count back from the
    // newer `last`: adjacent runs join, a real gap still breaks, a longer saved run is kept.
    const DAY_MS = 86400000;
    function dayNum(day) {
      const t = typeof day === "string" && DAY_RE.test(day) ? Date.parse(day + "T00:00:00Z") : NaN;
      // A real calendar day only: "2026-02-31" parses (as Mar 3) but no lap ever wrote it.
      return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day ? Math.round(t / DAY_MS) : null;
    }
    function mergeStreak(sa, sb, days) {
      const runs = [];
      let last = null, lastKey = null;
      for (const st of [sa, sb]) {
        const end = st ? dayNum(st.last) : null;
        if (end == null) continue;
        const n = Number.isInteger(st.count) && st.count > 0 ? st.count : 0;
        if (n) runs.push([end - n + 1, end]);
        if (last == null || end > last || (end === last && n > (lastKey.count | 0))) { last = end; lastKey = st; }
      }
      if (last == null) return sa || sb;
      for (const k of Object.keys(isObj(days) ? days : {})) {
        if (!isObj(days[k]) || !((days[k].laps | 0) > 0)) continue;   // recordDay writes laps >= 1
        const d = dayNum(k);
        if (d != null && d <= last) runs.push([d, d]);
      }
      runs.sort((x, y) => y[1] - x[1]);   // newest end first
      let start = null;   // the earliest day of the run that reaches `last`
      for (const [a, b] of runs) {
        if (start == null) { if (b >= last && a <= last) start = a; continue; }
        if (b >= start - 1) start = Math.min(start, a);
      }
      // No played day reaches `last` (a count-0 streak): keep it as saved.
      const kept = Number.isInteger(lastKey.count) && lastKey.count > 0 ? lastKey.count : 0;
      // cleanDaily drops a count past 1e5 (the local side never passed it: clamp both branches).
      return { count: Math.min(start == null ? kept : last - start + 1, 1e5), last: lastKey.last };
    }
    // The records book has no first-class writer yet (a pass-through key), so
    // there is no "better" to compute: the import fills only the entries this
    // device lacks and never replaces one it has.
    function mergeRecords(local, incoming) {
      return isObj(local) ? Object.assign({}, incoming, local) : incoming;
    }

    return { seasonAhead: seasonAhead, mergeBadges: mergeBadges, mergeDaily: mergeDaily, mergeRecords: mergeRecords };
  }

  return { create: create };
})();
Object.freeze(CareerBackupMerge);
