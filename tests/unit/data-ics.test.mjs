// THE SCHEDULE TAB'S CALENDAR EXPORT IS RFC 5545, NOT "A TEXT FILE THAT LOOKS LIKE ONE".
// js/data/ics.js builds the .ics the ADD RACE WEEKEND / ADD WHOLE SEASON buttons save.
// Phone calendars are strict about the parts pinned here: CRLF, 75-OCTET folding that
// never splits a UTF-8 sequence, TEXT escaping, UTC DTSTART, and a UID that names the
// session (so a corrected time re-imports as an update, not a duplicate).
// https://datatracker.ietf.org/doc/html/rfc5545 §3.1, §3.3.5, §3.3.11, §3.8.4.7
process.env.TZ = "America/Los_Angeles";

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const ctx = vm.createContext({});
for (const f of ["js/data/tab-utils.js", "js/data/schedule.js", "js/data/ics.js"]) {
  vm.runInContext(readFileSync(new URL("../../" + f, import.meta.url), "utf8"), ctx, { filename: absSrc(f) });
}
vm.runInContext("globalThis.DataIcs = DataIcs;", ctx);
const I = ctx.DataIcs;
const NOW = Date.parse("2026-10-27T12:00:00Z");

const SPRINT = {
  round: 21, name: "São Paulo Grand Prix", circuit: "Autódromo José Carlos Pace", locality: "São Paulo", country: "Brazil",
  date: "2026-11-08", time: "17:00:00Z", hasSprint: true,
  sessions: { fp1: { date: "2026-11-06", time: "14:30:00Z" }, sq: { date: "2026-11-06", time: "18:30:00Z" },
    s: { date: "2026-11-07", time: "14:00:00Z" }, q: { date: "2026-11-07", time: "18:00:00Z" },
    r: { date: "2026-11-08", time: "17:00:00Z" } }
};
const CONVENTIONAL = {
  round: 7, name: "Emilia Romagna Grand Prix", circuit: "Imola", locality: "Imola", country: "Italy",
  date: "2026-05-17", time: "13:00:00Z",
  sessions: { fp1: { date: "2026-05-15", time: "11:30:00Z" }, fp2: { date: "2026-05-15", time: "15:00:00Z" },
    fp3: { date: "2026-05-16", time: "10:30:00Z" }, q: { date: "2026-05-16", time: "14:00:00Z" },
    r: { date: "2026-05-17", time: "13:00:00Z" } }
};
const DATE_ONLY = { round: 24, name: "Abu Dhabi Grand Prix", date: "2026-12-06" };

const unfold = (ics) => ics.replace(/\r\n /g, "");
const props = (ics, name) => unfold(ics).split("\r\n").filter((l) => l.startsWith(name + ":") || l.startsWith(name + ";"));
const octets = (s) => Buffer.byteLength(s, "utf8");

test("every line ends CRLF, no bare LF, and the calendar is framed", () => {
  const ics = I.build([SPRINT, CONVENTIONAL], { now: NOW, alarmMin: 30 });
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Apex 26//Race Weekend//EN\r\n"));
  assert.equal(/[^\r]\n/.test(ics), false, "a bare LF");
  assert.equal(props(ics, "BEGIN").filter((l) => l === "BEGIN:VEVENT").length, 10);
});

test("folding: no physical line over 75 octets, multibyte characters are never split, unfold restores", () => {
  const long = Object.assign({}, SPRINT, { name: "Grande Prêmio de São Paulo — Fórmula 1 MSC Cruises 🇧🇷 Ñandú Ünïcödé São São São São" });
  const ics = I.build([long], { now: NOW });
  for (const line of ics.split("\r\n")) {
    assert.ok(octets(line) <= 75, `${octets(line)} octets: ${line}`);
    assert.equal(line.includes("�"), false);
  }
  assert.ok(ics.split("\r\n").some((l) => l.startsWith(" ")), "the long SUMMARY folded");
  assert.ok(props(ics, "SUMMARY")[0].includes("🇧🇷 Ñandú"), "unfolding gives the name back whole");
  // octet, not character, counting: 40 three-byte chars = 120 octets must fold
  const f = I.fold("X:" + "€".repeat(40));
  assert.ok(f.split("\r\n")[0].length < 40, "folded by octets");
});

test("TEXT escaping of backslash, semicolon, comma and newline", () => {
  assert.equal(I.text("a\\b;c,d\ne"), "a\\\\b\\;c\\,d\\ne");
  const ics = I.build([CONVENTIONAL], { now: NOW });
  assert.ok(props(ics, "LOCATION")[0] === "LOCATION:Imola\\, Imola\\, Italy");
});

test("DTSTART is UTC with a Z; the UID names the session and survives a changed time", () => {
  const a = I.build([CONVENTIONAL], { now: NOW });
  const moved = JSON.parse(JSON.stringify(CONVENTIONAL));
  moved.sessions.q.time = "15:00:00Z";
  const b = I.build([moved], { now: NOW + 86400000 });
  assert.deepEqual(props(a, "UID"), props(b, "UID"));
  assert.ok(props(a, "UID").includes("UID:2026-r7-q@apex26"));
  for (const l of props(a, "DTSTART")) assert.match(l, /^DTSTART:\d{8}T\d{6}Z$/);
  assert.ok(props(a, "DTSTART").includes("DTSTART:20260516T140000Z"));
  assert.ok(props(b, "DTSTART").includes("DTSTART:20260516T150000Z"));
  assert.ok(Number(props(b, "SEQUENCE")[0].split(":")[1]) > Number(props(a, "SEQUENCE")[0].split(":")[1]), "the newer export wins");
});

// #13141: SEQUENCE counted days, so two exports on one UTC day tied and a client could keep the stale event.
test("a same-day re-export an hour later carries a greater SEQUENCE", () => {
  const seq = (now) => Number(props(I.build([CONVENTIONAL], { now }), "SEQUENCE")[0].split(":")[1]);
  const first = seq(NOW), second = seq(NOW + 3600000);
  assert.equal(new Date(NOW).getUTCDate(), new Date(NOW + 3600000).getUTCDate(), "both exports fall on one UTC day");
  assert.ok(second > first, `second SEQUENCE ${second} > first ${first}`);
});

test("sprint weekend carries SQ and Sprint; conventional carries FP2/FP3", () => {
  const uids = (r) => props(I.build([r], { now: NOW }), "UID").map((l) => l.slice(4).split("@")[0].split("-").pop());
  assert.deepEqual(uids(SPRINT), ["fp1", "sq", "s", "q", "r"]);
  assert.deepEqual(uids(CONVENTIONAL), ["fp1", "fp2", "fp3", "q", "r"]);
  assert.ok(props(I.build([SPRINT], { now: NOW }), "SUMMARY").some((l) => l.endsWith("· Sprint Qualifying")));
});

test("date-only race: one all-day VALUE=DATE event, no 00:00Z instant, no alarm", () => {
  const ics = I.build([DATE_ONLY], { now: NOW, alarmMin: 60 });
  assert.deepEqual(props(ics, "DTSTART"), ["DTSTART;VALUE=DATE:20261206"]);
  assert.deepEqual(props(ics, "DTEND"), ["DTEND;VALUE=DATE:20261207"]);
  assert.equal(ics.includes("VALARM"), false);
  assert.deepEqual(props(ics, "UID"), ["UID:2026-r24-r@apex26"]);
});

test("the reminder picker feeds VALARM; an unknown offset means none", () => {
  assert.equal(I.trigger(15), "-PT15M");
  assert.equal(I.trigger(60), "-PT1H");
  assert.equal(I.trigger(1440), "-P1D");
  const ics = I.build([CONVENTIONAL], { now: NOW, alarmMin: 1440 });
  assert.equal(props(ics, "TRIGGER").length, 5);
  assert.ok(props(ics, "TRIGGER").every((l) => l === "TRIGGER:-P1D"));
  assert.equal(I.build([CONVENTIONAL], { now: NOW, alarmMin: 0 }).includes("VALARM"), false);
  assert.equal(I.build([CONVENTIONAL], { now: NOW, alarmMin: 7 }).includes("VALARM"), false);
});

test("Jolpica attribution rides every event; file names are stable", () => {
  const ics = I.build([SPRINT], { now: NOW });
  assert.ok(props(ics, "DESCRIPTION").every((l) => l.includes("Jolpica F1")));
  assert.equal(props(ics, "DESCRIPTION")[0], "DESCRIPTION:Times from Jolpica F1 schedule data (CC BY-NC-SA 4.0)\\; unofficial\\, verify with F1.com. End times are estimates.");
  assert.equal(I.fileName([SPRINT], false), "apex26-f1-2026-r21.ics");
  assert.equal(I.fileName([CONVENTIONAL, SPRINT], true), "apex26-f1-2026.ics");
  assert.match(I.build([], { now: NOW }), /^BEGIN:VCALENDAR[\s\S]*END:VCALENDAR\r\n$/);
});

// D-032: rows F1API.schedule() built from OpenF1 credit OpenF1, timed and date-only alike.
test("OpenF1 rows credit OpenF1 on every event and never Jolpica", () => {
  const ics = I.build([{ ...SPRINT, source: "openf1" }, { ...DATE_ONLY, source: "openf1" }], { now: NOW });
  const credits = props(ics, "DESCRIPTION");
  assert.equal(credits.length, 6, "five sessions and one all-day race");
  assert.deepEqual(credits.filter((l) => !l.startsWith("DESCRIPTION:Times from OpenF1 schedule data (CC BY-NC-SA 4.0)")), []);
  assert.equal(/Jolpica/.test(unfold(ics)), false);
});

// W23 #7: 2026 was renumbered in-season (Bahrain and Saudi Arabia cancelled), so
// a ROUND-keyed UID re-imported as an update to a different race and left the
// dropped rounds behind. The UID names year + Jolpica circuitId, escaped as TEXT.
test("the UID is keyed on year + circuitId, so a renumbered calendar keeps each race's events", () => {
  const before = { round: 7, circuitId: "villeneuve", name: "Canadian Grand Prix", date: "2026-06-21" };
  const after = { ...before, round: 5 };
  const uid = (r) => props(I.build([r], { now: NOW }), "UID");
  assert.deepEqual(uid(before), uid(after), "the renumber does not move the UID");
  assert.ok(uid(before)[0].startsWith("UID:2026-c-villeneuve-"), uid(before)[0]);
  const other = { round: 7, circuitId: "monaco", name: "Monaco Grand Prix", date: "2026-06-07" };
  assert.notDeepEqual(uid(other), uid(before), "another race that takes round 7 gets its own UID");
  const odd = { circuitId: "a,b;c", name: "X", date: "2026-06-07" };
  assert.equal(uid(odd)[0], "UID:2026-c-a\\,b\\;c-r@apex26", "UID text is escaped per RFC 5545 §3.3.11");
});

// #6835 (#6544 r6): timed practice with an untimed race used to drop the race event entirely.
test("#6835 timed practice with a TBC race time still emits the all-day Race (time TBC) event", () => {
  const row = { date: "2026-03-15", name: "X", sessions: { fp1: { date: "2026-03-13", time: "01:30:00Z" } } };
  const out = unfold(I.build([row], { now: NOW }));
  assert.deepEqual(props(out, "SUMMARY").sort(), ["SUMMARY:X · Practice 1", "SUMMARY:X · Race (time TBC)"]);
  assert.deepEqual(props(out, "DTSTART").sort(), ["DTSTART:20260313T013000Z", "DTSTART;VALUE=DATE:20260315"]);
});

// #10221 D5: the tab falls back to LAST season until the new calendar is published, so the whole-season
// calendar is named from the exported races, never today's year.
test("#10221 a 2026 schedule exported in 2027 names the calendar 2026", () => {
  const RealDate = vm.runInContext("Date", ctx);
  const clock = vm.runInContext(`(function (now) {
    const D = Date;
    function Fake(...a) { return a.length ? new D(...a) : new D(now); }
    Fake.now = () => now; Fake.UTC = D.UTC; Fake.parse = D.parse; Fake.prototype = D.prototype;
    return Fake;
  })`, ctx)(Date.parse("2027-01-01T08:00:00Z"));
  vm.runInContext("(D) => { globalThis.Date = D; }", ctx)(clock);
  try {
    assert.equal(vm.runInContext("new Date().getFullYear()", ctx), 2027, "the fake clock reads 2027");
    const name = I.calName([CONVENTIONAL, SPRINT, DATE_ONLY], true);
    assert.equal(name, "F1 2026 · Apex 26");
    assert.deepEqual(props(I.build([CONVENTIONAL, SPRINT], { name }), "X-WR-CALNAME"), ["X-WR-CALNAME:F1 2026 · Apex 26"]);
    assert.equal(I.calName([SPRINT], false), "São Paulo Grand Prix", "a weekend export is named for its race");
  } finally {
    vm.runInContext("(D) => { globalThis.Date = D; }", ctx)(RealDate);
  }
});

// #10221 D6: 2020 ran two rounds each at Red Bull Ring, Silverstone and Bahrain; a year+circuit UID
// made a calendar app merge each pair into one event.
test("#10221 two rounds at one circuit in a season get distinct UIDs", () => {
  const a = { round: 1, circuitId: "red_bull_ring", name: "Austrian Grand Prix", date: "2020-07-05" };
  const b = { round: 2, circuitId: "red_bull_ring", name: "Styrian Grand Prix", date: "2020-07-12" };
  const season = props(I.build([b, a], { now: NOW }), "UID");
  assert.equal(new Set(season).size, season.length, season.join(" "));
  assert.deepEqual(season.sort(), ["UID:2020-c-red_bull_ring-2-r@apex26", "UID:2020-c-red_bull_ring-r@apex26"]);
  // A one-weekend export of the second race keys it as the season export does.
  assert.deepEqual(props(I.build([b], { now: NOW, season: [a, b] }), "UID"), ["UID:2020-c-red_bull_ring-2-r@apex26"]);
  // A single race at its circuit keeps the plain UID (already-imported calendars still update).
  assert.deepEqual(props(I.build([a], { now: NOW, season: [a, b] }), "UID"), ["UID:2020-c-red_bull_ring-r@apex26"]);
});

test("#11947 C1 a race dated 2026-13-01 is omitted instead of throwing RangeError", () => {
  const bad = { round: 3, name: "Bad", date: "2026-13-01" };
  const timed = { round: 4, name: "BadTimed", date: "2026-13-01", time: "13:00:00Z" };
  const rolled = { round: 5, name: "Rolled", date: "2026-02-30" };
  let out;
  assert.doesNotThrow(() => { out = unfold(I.build([bad, timed, rolled, DATE_ONLY], { now: NOW })); });
  assert.deepEqual(props(out, "SUMMARY"), ["SUMMARY:Abu Dhabi Grand Prix · Race (time TBC)"],
    "the bad-dated rows emit no VEVENT; the good row still does");
  assert.equal(props(out, "BEGIN").filter((l) => l === "BEGIN:VEVENT").length, 1);
});

test("#11947 C1 an out-of-range `now` falls back to the clock, never DTSTAMP:null", () => {
  const out = unfold(I.build([DATE_ONLY], { now: 9e15 }));
  const [stamp] = props(out, "DTSTAMP");
  assert.notEqual(stamp, "DTSTAMP:null");
  assert.equal(stamp.length, "DTSTAMP:".length + "20261027T120000Z".length, "a real UTC stamp");
});
