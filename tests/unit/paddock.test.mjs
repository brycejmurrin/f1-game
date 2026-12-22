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
import { loadDom } from "../helpers/dom-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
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
  return { ctx, Paddock: vm.runInContext("Paddock", ctx), store: vm.runInContext("GameStore.store", ctx) };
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

const LONG = "Équipe Zoë ~ Sunday & 100% Night";   // 32 characters, the longest a league may be

test("a long name with spaces and accents survives encode, join and re-encode", () => {
  const { Paddock, store } = harness();
  assert.equal(LONG.length, 32);
  const enc = Paddock.encodeLink("abc12", LONG);
  // A plain code, the full URL, and a code a chat app wrapped onto two lines.
  for (const input of [enc.code, enc.url, enc.code.slice(0, 20) + "\n " + enc.code.slice(20)]) {
    const dec = Paddock.decode(input);
    assert.equal(dec.ok, true, input);
    assert.equal(dec.name, LONG);
  }
  const punct = Paddock.encodeLink("abc12", "Go (Team)!");
  assert.equal(punct.url.slice(-5), "%2521", "no bare punctuation for a chat app to trim: ");
  assert.equal(Paddock.decode(punct.url).name, "Go (Team)!");
  const { league } = Paddock.joinLeague(store, Paddock.decode(enc.url), "Bob");
  assert.equal(league.name, LONG);
  assert.equal(Paddock.encodeLink(league.id, league.name).code, enc.code);
});

test("an old two-field code still joins, and a mangled or half-emoji name never throws", () => {
  const { Paddock, store } = harness();
  const old = Paddock.decode("APXP0.l.abc12~SUNDAYNI");
  assert.equal(old.ok, true);
  assert.equal(Paddock.joinLeague(store, old, "Bob").league.name, "SUNDAYNI");
  assert.equal(Paddock.encodeLink("abc12", "SUNDAYNI").code, "APXP0.l.abc12~SUNDAYNI", "a name equal to its tag keeps the old form");
  assert.equal(Paddock.decode("APXP0.l.abc12~SUNDAYNI~%E0%A4%A").name, "SUNDAYNI");
  const cut = Paddock.createLeague(store, "x".repeat(31) + "🏁", "Al");   // the 32-char cut lands inside the emoji
  assert.equal(Paddock.decode(cut.link.code).name, "x".repeat(31));
});

function sheet() {
  const h = harness(), { ctx } = h, dom = makeDom();
  const setHash = (hash) => { ctx.location.hash = hash; ctx.location.href = "https://example.test/f1/" + hash; };
  Object.assign(ctx, { document: dom.document, URL, history: { state: null, replaceState: (_s, _t, url) => setHash(new URL(url, "https://example.test").hash) } });
  loadDom(ctx);
  const G = { store: h.store };
  let opened = 0;
  const consume = () => h.Paddock.create(h.store).consumeHash({ onLink: (link) => {
    opened++; h.Paddock.Ui.open(G, { stageInvite: link });
    return { ok: false, reason: "needs-display-name", link };
  } });
  return { ...h, setHash, consume, byId: dom.byId || ((id) => dom.document.getElementById(id)), opened: () => opened };
}

test("an untouched invite keeps the hash and is not reopened; close strips it and the link works again", async () => {
  const h = sheet(), hash = "#paddock=" + encodeURIComponent(h.Paddock.encodeLink("abc12", LONG).code);
  const both = "#ghost=keep&" + hash.slice(1);
  h.setHash(both);
  await h.consume(); await h.consume();
  assert.equal(h.opened(), 1);
  assert.equal(h.ctx.location.hash, both);
  h.byId("paddock-close").click();
  assert.equal(h.ctx.location.hash, "#ghost=keep");
  h.setHash(hash); await h.consume();
  assert.equal(h.opened(), 2, "tapping the same link after CLOSE opens it again");
  const newer = "#paddock=" + h.Paddock.encodeLink("def34", "Other").code;
  h.setHash(newer);
  h.byId("paddock-close").click();
  assert.equal(h.ctx.location.hash, newer, "CLOSE never drops an invite that was not shown");
});

test("a platform close with no CLOSE press also strips the invite", async () => {
  const h = sheet();
  h.setHash("#paddock=" + h.Paddock.encodeLink("abc12", "Club").code);
  await h.consume();
  h.byId("paddock-sheet").dispatchEvent({ type: "close" });
  assert.equal(h.ctx.location.hash, "");
});

test("joining strips the invite and stores the full name; a failed JOIN keeps it", async () => {
  const h = sheet();
  const hash = "#paddock=" + encodeURIComponent(h.Paddock.encodeLink("abc12", LONG).code);
  h.setHash(hash);
  await h.consume();
  const join = h.byId("paddock-sheet").children.find((el) => el.textContent === "JOIN FROM LINK");
  join.click();
  assert.equal(h.ctx.location.hash, hash, "no display name yet");
  h.byId("paddock-display-name").value = "Bob";
  join.click();
  assert.equal(h.ctx.location.hash, "");
  assert.equal(h.Paddock.create(h.store).activeLeague().name, LONG);
});
