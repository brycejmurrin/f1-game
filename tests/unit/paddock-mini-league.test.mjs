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
