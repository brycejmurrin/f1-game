/* paddock-mini-league.test.mjs — Paddock league flows: join, points, daily post (#13585).
 * Link round-trip and the posted-today nudge live in paddock.test.mjs.
 * Run: node --test tests/unit/paddock-mini-league.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

function harness() {
  const ctx = vm.createContext({ localStorage: makeStorage(), DailyChallenge: {
    dayKey: () => "2026-12-18",
    weekKey: (d) => {
      const t = d || new Date("2026-12-18T12:00:00");
      return t.getFullYear() + "-W51";
    },
  }, location: { origin: "https://example.test", pathname: "/f1/", href: "https://example.test/f1/" } });
  seedHash32(ctx);
  seedStore(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/social/paddock.js"), "utf8"), ctx, { filename: absSrc("js/social/paddock.js") });
  return { ctx, Paddock: vm.runInContext("Paddock", ctx), store: vm.runInContext("GameStore.store", ctx) };
}

test("join, result code, points by finishing order", () => {
  const { Paddock, store } = harness();
  const created = Paddock.createLeague(store, "Test League", "Alice");
  assert.equal(created.ok, true);
  const leagueId = created.league.id;
  Paddock.joinLeague(store, Paddock.decodeLink(created.link.code), "Bob");
  const aliceId = Paddock.memberIdFor(leagueId, "Alice");
  const bobId = Paddock.memberIdFor(leagueId, "Bob");
  const day = "2026-12-18";
  Paddock.applyResult(store, Paddock.decodeResult(Paddock.encodeResult({
    day, leagueId, memberId: aliceId, memberName: "Alice", time: 81.234, medal: "gold", ghostHash: "ab12",
  }).code));
  Paddock.applyResult(store, Paddock.decodeResult(Paddock.encodeResult({
    day, leagueId, memberId: bobId, memberName: "Bob", time: 82.5, medal: "silver", ghostHash: "cd34",
  }).code));
  const league = Paddock.create(store).activeLeague();
  const pts = Paddock.pointsForDay(league.posts[day]);
  assert.equal(pts[aliceId].points, 2);
  assert.equal(pts[bobId].points, 1);
  assert.equal(league.members[aliceId].name, "Alice");
  assert.equal(Paddock.joinLeague(store, Paddock.decodeResult(Paddock.encodeResult({
    day, leagueId, memberId: aliceId, memberName: "Alice", time: 80, medal: "gold", ghostHash: "x",
  }).code), "Zed").ok, false);
});

test("buildDaily post applies result locally", () => {
  const { Paddock, store } = harness();
  const G = {
    daily: {
      shareResult: () => ({ day: "2026-12-18", best: 88.5, medal: "gold", track: "monza" }),
    },
  };
  Paddock.createLeague(store, "Post League", "Pat");
  const league = Paddock.create(store).activeLeague();
  const built = Paddock.create(store).buildDailyResult(G, { time: 88.5 });
  assert.equal(built.ok, true);
  const decoded = Paddock.decodeResult(built.code);
  Paddock.create(store).applyResult(decoded);
  const again = Paddock.create(store).activeLeague();
  assert.equal(again.posts["2026-12-18"][league.selfId].time, 88.5);
});

test("a result for an unjoined league is refused and never becomes active", () => {
  const { Paddock, store } = harness();
  const mine = Paddock.createLeague(store, "Mine", "Ana").league;
  const res = Paddock.applyResult(store, Paddock.decodeResult(Paddock.encodeResult({
    day: "2026-12-18", leagueId: "zz999", memberId: "abcd12", memberName: "Eve", time: 70, medal: "gold", ghostHash: "ee",
  }).code));
  assert.equal(res.ok, false);
  assert.equal(res.reason, "not-joined");
  const pad = Paddock.create(store);
  assert.equal(pad.activeLeague().id, mine.id);
  assert.equal(pad.activeLeague().selfId != null, true);
  assert.deepEqual(Object.keys(pad.read().leagues), [mine.id]);
});

test("a slower or equal lap says the existing time is kept, by import and by link (#14810)", async () => {
  const { ctx, Paddock, store } = harness(), dom = makeDom(), said = [];
  ctx.document = dom.document;
  ctx.URL = URL;
  withI18n(ctx);
  loadDom(ctx);
  const G = { store, announce: (...a) => said.push(a) }, kept = "Existing time kept: that lap is not faster.";
  const { league } = Paddock.createLeague(store, "Mine", "Ana");
  const code = (time) => Paddock.encodeResult({ day: "2026-12-18", leagueId: league.id, memberId: "00rs", memberName: "Yan", time, medal: "gold", ghostHash: "aa" }).code;
  const time = () => Paddock.create(store).activeLeague().posts["2026-12-18"]["00rs"].time;
  const byLink = async (t) => { ctx.location.hash = "#paddock=" + code(t); await Paddock.Ui.consumeLink(G, () => true); return said.pop(); };
  const byImport = (t) => {
    Paddock.Ui.open(G);
    const sheet = dom.document.getElementById("paddock-sheet");
    dom.document.getElementById("paddock-body").children.find((el) => el.tagName === "TEXTAREA").value = code(t);
    dom.document.getElementById("paddock-import").click();
    return dom.document.getElementById("paddock-import-status").textContent;
  };
  assert.equal(byImport(75), "Table updated.");
  for (const t of [75, 76]) {
    assert.equal(byImport(t), kept);
    assert.deepEqual(await byLink(t), [kept, 4, "info"]);
    assert.equal(time(), 75);
  }
  assert.deepEqual(await byLink(74), ["Paddock updated — open PADDOCK for standings.", 3, "info"]);
  assert.equal(time(), 74);
});

/** The real DailyChallenge.weekKey, so a day falls in its true ISO week. */
function cupHarness() {
  const h = harness();
  vm.runInContext("var M4 = { isObj: (v) => !!v && typeof v === 'object' && !Array.isArray(v) }; var Log = { info() {} };", h.ctx);
  delete h.ctx.DailyChallenge;
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/daily-challenge.js"), "utf8"), h.ctx, { filename: absSrc("js/race/daily-challenge.js") });
  withI18n(h.ctx);
  return h;
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const LEAGUE = "abc12";
/** A phone that joined the shared league as `name`, with post(name, key, time) for a day or a week. */
function phone(name) {
  const h = cupHarness(), pad = h.Paddock.create(h.store);
  pad.joinLeague(h.Paddock.decodeLink("APXP0.l." + LEAGUE + "~CLUB"), name);
  const id = (who) => h.Paddock.memberIdFor(LEAGUE, who);
  const code = (who, key, time) => h.Paddock.encodeResult({ [key.includes("W") ? "week" : "day"]: key, leagueId: LEAGUE, memberId: id(who), memberName: who, time, medal: "gold", ghostHash: "aa" }).code;
  const table = (day = "2026-12-18") => plain(["week", "season", "cup"].map((scope) => pad.standings(pad.activeLeague(), scope, day)));
  return { ...h, pad, id, code, table, post: (who, key, time) => pad.importCode(code(who, key, time)), share: () => h.Paddock.encodeTable(pad.activeLeague()), saved: () => JSON.stringify(pad.read()) };
}

test("a Weekly Cup result is stored under its week and a friend's code is read back (#16443 m1)", () => {
  const me = phone("Ana"), friend = phone("Bob");
  const G = { daily: { shareResult: () => ({ day: "2026-W51", weekly: true, best: 81.5, medal: "gold", track: "monza" }) } };
  const built = friend.pad.buildDailyResult(G, null);
  assert.equal(built.ok, true);
  assert.equal(built.code.slice(0, 16), "APXP2.w.2026W51~");
  assert.equal(me.pad.importCode(built.code).ok, true);
  const league = me.pad.activeLeague();
  assert.equal(league.weeks["2026-W51"][me.id("Bob")].time, 81.5);
  assert.deepEqual(plain(league.posts), {}, "no Daily day was touched");
  assert.equal(me.pad.postedTodayNudge(league, "2026-W51").label, "1 of 2 posted this week");
  assert.equal(me.pad.postedTodayNudge(league, "2026-12-18").label, "0 of 2 posted today");
  assert.equal(me.post("Bob", "2026-W51", 82).skipped, "slower-or-tie");
  assert.equal(me.pad.activeLeague().weeks["2026-W51"][me.id("Bob")].time, 81.5);
  me.post("Bob", "2026-W51", 80);
  assert.equal(me.pad.activeLeague().weeks["2026-W51"][me.id("Bob")].time, 80, "posting again keeps the faster lap");
  for (const week of ["2026W00", "2026W54", "2025W53"]) assert.equal(me.Paddock.decode(built.code.replace("2026W51", week)).ok, false, week);
  assert.equal(me.Paddock.decode(built.code.replace("2026W51", "2026W53")).ok, true, "2026 has a week 53");
  for (const mixed of [built.code.replace("APXP2.w", "APXP1.r"), me.code("Bob", "2026-12-18", 80).replace("APXP1.r", "APXP2.w")]) assert.equal(me.Paddock.decode(mixed).ok, false, mixed);
  assert.equal(friend.pad.buildDailyResult({ daily: { shareResult: () => ({ day: "2026-12-18", evening: true, best: 80 }) } }, null).ok, false);
});

test("an old save and an old APXP1 code keep their Daily tables (#16443 m1)", () => {
  const h = cupHarness();
  const row = (time) => ({ time, medal: null, gh: "0", at: 1 });
  h.store.set("paddock.v1", { v: 1, active: LEAGUE, leagues: { [LEAGUE]: {
    id: LEAGUE, name: "Club", selfId: "aaaa", selfName: "Ana", members: { aaaa: { name: "Ana" }, bbbb: { name: "Bob" } },
    posts: { "2026-12-17": { aaaa: row(80), bbbb: row(81) }, "2026-12-18": { bbbb: row(79) }, "2026-11-02": { aaaa: row(70) } },
  } } });
  const pad = h.Paddock.create(h.store);
  assert.equal(pad.importCode("APXP1.r.20261218~" + LEAGUE + "~aaaa~78500~g~aa~ANA").ok, true);
  const points = (scope) => plain(pad.standings(pad.activeLeague(), scope, "2026-12-18")).map((e) => [e.name, e.points]);
  assert.deepEqual(points("week"), [["Ana", 4], ["Bob", 2]]);
  assert.deepEqual(points("season"), [["Ana", 5], ["Bob", 2]]);
  assert.deepEqual(points("cup"), []);
  assert.equal(pad.importCode("APXP2.w.2026W51~" + LEAGUE + "~aaaa~78500~g~aa~ANA").ok, true, "an old save takes a week");
  assert.deepEqual(points("cup"), [["Ana", 25]]);
});

test("the Weekly Cup table pays 25-18-15 per week, shares a tie, and leaves the Daily tables alone (#16443 m2)", () => {
  const p = phone("Ana");
  p.post("Ana", "2026-12-17", 80); p.post("Bob", "2026-12-17", 81);
  const daily = p.table().slice(0, 2);
  p.post("Ana", "2026-W49", 80); p.post("Bob", "2026-W49", 81); p.post("Cy", "2026-W49", 82);
  p.post("Bob", "2026-W50", 81); p.post("Cy", "2026-W50", 82);                                   // Ana missed it
  p.post("Ana", "2026-W51", 80); p.post("Bob", "2026-W51", 80); p.post("Cy", "2026-W51", 82);   // a tie for the win
  const [week, season, cup] = p.table();
  assert.deepEqual(cup.map((e) => [e.name, e.points]), [["BOB", 18 + 25 + 25], ["Ana", 25 + 25], ["CY", 15 + 18 + 15]]);
  assert.deepEqual([week, season], daily);
  const field = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ["m" + i, { time: 80 + i }]));
  assert.deepEqual(Object.values(plain(p.Paddock.pointsForWeek(field))).map((r) => r.points), [25, 18, 15, 12, 10, 8, 6, 4, 2, 1, 0, 0]);
});

test("a Weekly Cup week across New Year counts whole in its ISO year (#16443 m2)", () => {
  const p = phone("Ana");
  p.post("Ana", "2026-W53", 80); p.post("Ana", "2027-W01", 80); p.post("Ana", "2027-W02", 80);
  const points = (day) => p.table(day)[2].map((e) => e.points);
  assert.deepEqual(points("2026-12-31"), [25]);
  assert.deepEqual(points("2027-01-03"), [25], "Sunday 3 Jan 2027 is still week 53 of 2026");
  assert.deepEqual(points("2027-01-04"), [50]);
});

test("two phones show the same tables after swapping one table code each (#16443 m3)", () => {
  const a = phone("Zoë ~ Ana-Lee Long"), b = phone("Bob");
  a.post("Zoë ~ Ana-Lee Long", "2026-12-18", 80); a.post("Zoë ~ Ana-Lee Long", "2026-W51", 80); a.post("Bob", "2026-12-16", 90);
  a.post("Cy", "2026-12-17", 75); a.post("Dee", "2026-12-17", 75);
  b.post("Dee", "2026-12-17", 75); b.post("Cy", "2026-12-17", 75);   // the same tie, imported the other way round
  b.post("Bob", "2026-12-16", 85); b.post("Bob", "2026-W51", 81); b.post("Zoë ~ Ana-Lee Long", "2026-12-18", 84);
  const fromA = a.share(), fromB = b.share();
  assert.deepEqual([fromA.ok, fromA.trimmed, fromB.ok], [true, false, true]);
  assert.equal(fromA.code.slice(0, 8), "APXP3.t.");
  assert.equal(a.pad.importCode(fromB.code).ok, true);
  assert.equal(b.pad.importCode(b.Paddock.paddockUrl(fromA.code)).ok, true, "a link works as well as the code");
  assert.deepEqual(a.table(), b.table());
  assert.equal(a.table()[2][0].name, "Zoë ~ Ana-Lee Long");
  assert.equal(a.pad.activeLeague().posts["2026-12-18"][a.id("Zoë ~ Ana-Lee Long")].time, 80);
  assert.equal(b.pad.activeLeague().posts["2026-12-18"][a.id("Zoë ~ Ana-Lee Long")].time, 80);
  assert.equal(a.pad.activeLeague().posts["2026-12-16"][a.id("Bob")].time, 85);
  assert.equal(b.pad.activeLeague().selfName, "Bob");
  const before = a.saved();
  assert.equal(a.pad.importCode(fromB.code).skipped, "nothing-new");
  assert.equal(a.saved(), before, "importing twice changes nothing");
});

test("a cut, oversized, edited or foreign table code is refused and the save is untouched (#16443 m3)", () => {
  const a = phone("Ana"), b = phone("Bob");
  a.post("Ana", "2026-12-18", 80); a.post("Ana", "2026-W51", 80); a.post("Cy", "2026-W51", 81);
  const { code } = a.share(), before = b.saved();
  const refused = (text, why) => { assert.equal(b.pad.importCode(text).ok, false, why); assert.equal(b.saved(), before, why); };
  for (let i = 1; i < code.length; i++) refused(code.slice(0, i), "cut at " + i);
  for (let i = 0; i < code.length; i++) refused(code.slice(0, i) + (code[i] === "1" ? "2" : "1") + code.slice(i + 1), "edited at " + i);
  refused(code + "a".repeat(5000), "over the code cap");
  refused(code + " ".repeat(20000), "over the input cap");
  let hashed = 0;
  const real = b.ctx.Hash32;
  b.ctx.Hash32 = { ...real, fnv1a: (s) => { hashed++; return real.fnv1a(s); } };
  refused("APXP3.t." + LEAGUE + "~" + "a".repeat(5000), "too long");
  assert.equal(hashed, 0, "length is checked before any decoding");
  b.ctx.Hash32 = real;
  // A right checksum does not excuse a bad body.
  const sign = (body) => body + real.fnv1a(body).toString(36).padStart(7, "0");
  const head = "APXP3.t." + LEAGUE + "~aaaa-Ana~";
  assert.equal(b.Paddock.decode(sign(head + "20261218-0001ps0g~")).ok, true);
  for (const rows of ["20261218-0101ps0g", "20261218-0000000g", "20261218-00zzzzzg", "20261318-0001ps0g", "2026W54-0001ps0g", "20261218-0001ps0", "20261218-" + "0001ps0g".repeat(481)]) refused(sign(head + rows + "~"), rows.slice(0, 40));
  for (const members of ["aaaa", "aaaa-", "a-Ana", "aaaa-%E0%A4%A", Array.from({ length: 65 }, () => "aaaa-A").join(".")]) refused(sign("APXP3.t." + LEAGUE + "~" + members + "~0~"), members.slice(0, 40));
  refused(sign("APXP3.t.zzzz9~aaaa-Ana~0~"), "a league not joined");
  assert.equal(b.pad.importCode(sign("APXP3.t.zzzz9~aaaa-Ana~0~")).reason, "not-joined");
  assert.equal(b.pad.importCode(code).ok, true);
});

test("a season too long for one code sends the newest whole weeks and says so (#16443 m3)", async () => {
  const a = phone("Ana"), b = phone("Bob"), dom = makeDom();
  for (let d = 0; d < 300; d++) for (const who of ["Ana", "Cy", "Dee"]) a.post(who, new Date(Date.UTC(2026, 0, 5 + d)).toISOString().slice(0, 10), 80 + d / 100);
  const table = a.share();
  assert.equal(table.trimmed, true);
  assert.ok(table.code.length <= 4000 && table.weeks > 10, table.code.length + " characters, " + table.weeks + " weeks");
  assert.equal(b.pad.importCode(table.code).ok, true);
  const mine = a.pad.activeLeague().posts, got = b.pad.activeLeague().posts, days = Object.keys(got).sort();
  assert.deepEqual(days, Object.keys(mine).sort().slice(-days.length), "the newest days, with none missing");
  assert.equal(new Date(days[0] + "T00:00:00Z").getUTCDay(), 1, "the oldest week sent starts on its Monday");
  a.ctx.document = dom.document;
  loadDom(a.ctx);
  let copied = null, works = true;
  a.ctx.ApexClipboard = { write: async (text) => { copied = text; return works; } };
  a.Paddock.Ui.open({ store: a.store });
  const press = async () => { dom.document.getElementById("paddock-share").click(); await new Promise((r) => setTimeout(r, 0)); return dom.document.getElementById("paddock-status").textContent; };
  const note = "The whole table is too long for one code. This one has the newest weeks only: " + table.weeks + ".";
  assert.equal(await press(), note);
  assert.equal(copied, table.code);
  assert.equal(dom.document.getElementById("paddock-share").textContent, "COPIED");
  works = false;
  assert.equal(await press(), note + " " + table.code, "a refused copy shows the code to select");
  assert.equal(dom.document.getElementById("paddock-share").textContent, "SHARE TABLE");
});

test("a newest week too big for one code copies nothing and gives the reason (#16443 m3)", () => {
  const a = phone("Ana"), dom = makeDom();
  for (let i = 0; i < 70; i++) a.post("Driver " + i, "2026-W51", 80 + i / 10);
  assert.equal(a.share().ok, false);
  a.ctx.document = dom.document;
  loadDom(a.ctx);
  a.ctx.ApexClipboard = { write: () => { throw new Error("nothing may be copied"); } };
  a.Paddock.Ui.open({ store: a.store });
  dom.document.getElementById("paddock-share").click();
  assert.equal(dom.document.getElementById("paddock-status").textContent, "The newest week alone is too long for one code. Share single result codes instead.");
});
