/* paddock.test.mjs — Paddock invite links, posted-today nudge, invalid codes (#13585).
 * League join/points/daily-post flows: paddock-mini-league.test.mjs.
 * Run: node --test tests/unit/paddock.test.mjs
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
import { makeStorage } from "../helpers/storage-faults.mjs";

function harness(fnv1a) {
  const ctx = vm.createContext({ localStorage: makeStorage(), DailyChallenge: {
    dayKey: () => "2026-12-18",
    weekKey: (d) => {
      const t = d || new Date("2026-12-18T12:00:00");
      return t.getFullYear() + "-W51";
    },
  }, location: { origin: "https://example.test", pathname: "/f1/", href: "https://example.test/f1/" } });
  seedHash32(ctx);
  if (fnv1a) ctx.Hash32 = { ...ctx.Hash32, fnv1a };   // paddock.js reads the Hash32 global at call time
  seedStore(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/social/paddock.js"), "utf8"), ctx, { filename: absSrc("js/social/paddock.js") });
  return { Paddock: vm.runInContext("Paddock", ctx), store: vm.runInContext("GameStore.store", ctx) };
}

test("paddock invite link round-trip", () => {
  const { Paddock } = harness();
  const enc = Paddock.encodeLink("abc12", "Sunday Club");
  assert.equal(enc.ok, true);
  const dec = Paddock.decodeLink(enc.code);
  assert.equal(dec.ok, true);
  assert.equal(dec.leagueId, "abc12");
  const hash = Paddock.decode("https://example.test/f1/#paddock=" + encodeURIComponent(enc.code));
  assert.equal(hash.ok, true);
  assert.equal(hash.kind, "link");
});

test("posted-today nudge and invalid code", () => {
  const { Paddock, store } = harness();
  Paddock.createLeague(store, "Nudge League", "Al");
  const league = Paddock.create(store).activeLeague();
  const day = "2026-12-18";
  Paddock.applyResult(store, Paddock.decodeResult(Paddock.encodeResult({
    day, leagueId: league.id, memberId: league.selfId, memberName: "Al", time: 90, medal: "bronze", ghostHash: "zz",
  }).code));
  const nudge = Paddock.postedTodayNudge(league, day);
  assert.equal(nudge.label, "1 of 1 posted today");
  assert.equal(Paddock.decode("garbage").ok, false);
  assert.equal(Paddock.importCode(store, "APXP1.r.20261399~x~y~0~g~0~A").ok, false);
});

test("a member id from a small hash is padded and its result code round-trips", () => {
  const { Paddock } = harness(() => 1000);   // 1000 is "rs" in base 36: too short for decodeResult unpadded
  const id = Paddock.memberIdFor("abc12", "Ana");
  assert.equal(id, "00rs");
  const enc = Paddock.encodeResult({ day: "2026-12-18", leagueId: "abc12", memberId: id, memberName: "Ana", time: 75, medal: "gold", ghostHash: "aa" });
  assert.equal(enc.ok, true);
  const dec = Paddock.decodeResult(enc.code);
  assert.equal(dec.ok, true);
  assert.equal(dec.memberId, id);
});
