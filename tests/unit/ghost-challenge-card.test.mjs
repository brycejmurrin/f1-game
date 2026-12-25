// GhostChallengeCard (#13569): the BEAT THIS GHOST start card's model, the result strip's signed delta, and the
// CHALLENGE BACK envelope round-trip (the receiver's lap, signed with their name, decodes back to that lap).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function harness(extra = {}) {
  const sandbox = {
    module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, Blob, Response, CompressionStream, DecompressionStream,
    btoa, atob, URL,
    location: { origin: "https://example.test", pathname: "/f1-game/", href: "https://example.test/f1-game/", hash: "" },
    Tracks: { LIST: [{ id: "monza", name: "Monza" }, { id: "spa", name: "Spa-Francorchamps" }] },
    ...extra,
  };
  const ctx = vm.createContext(sandbox);
  seedHash32(ctx);
  vm.runInContext(read("js/ui/share-code.js"), ctx, { filename: absSrc("js/ui/share-code.js") });
  vm.runInContext(read("js/car/ghost-share.js") + ";globalThis.GhostShare = GhostShare;", ctx, { filename: absSrc("js/car/ghost-share.js") });
  vm.runInContext(read("js/ui/ghost-challenge-card.js") + ";globalThis.GhostChallengeCard = GhostChallengeCard;", ctx,
    { filename: absSrc("js/ui/ghost-challenge-card.js") });
  return { GhostShare: ctx.GhostShare, Card: ctx.GhostChallengeCard };
}

function trace(n, time) {
  const t = [], s = [], x = [];
  for (let i = 0; i < n; i++) { t.push(+(time * i / (n - 1)).toFixed(3)); s.push(i * 50); x.push(Math.sin(i) * 2); }
  return { time, t, s, x };
}

test("start card model: circuit, conditions, target and sender from a decoded envelope", async () => {
  const { GhostShare, Card } = harness();
  const lap = trace(40, 81.345);
  const enc = await GhostShare.encode(lap, { track: "spa", cond: { weather: "rain", tod: "dusk" }, name: "  Max\u0007 Racer  " });
  assert.equal(enc.ok, true);
  const decoded = await GhostShare.decode(enc.url);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.name, "Max Racer", "control chars dropped, whitespace trimmed");
  const card = Card.cardData(decoded);
  assert.equal(card.trackName, "SPA-FRANCORCHAMPS");
  assert.equal(card.conditions, "RAIN · DUSK");
  assert.equal(card.targetText, "1:21.345");
  assert.equal(card.target, 81.345);
  assert.equal(card.senderText, "MAX RACER");
  assert.equal(Card.cardData({ ok: false, reason: "corrupt" }), null);
});

test("sender name is capped at 16 characters", async () => {
  const { GhostShare } = harness();
  const enc = await GhostShare.encode(trace(20, 90), { track: "monza", name: "ABCDEFGHIJKLMNOPQRSTUVWXYZ" });
  const decoded = await GhostShare.decode(enc.code);
  assert.equal(decoded.name, "ABCDEFGHIJKLMNOP");
  assert.equal(GhostShare.cleanName("x".repeat(40)).length, 16);
  assert.equal(GhostShare.cleanName("   "), null);
  assert.equal(GhostShare.cleanName(42), null);
  assert.equal(GhostShare.cleanName("\u202eevil\u2066"), "evil", "bidi overrides dropped");
});

test("a link built with no explicit name is signed by the registered sender", async () => {
  const { GhostShare } = harness();
  GhostShare.setSender(() => "Bryce");
  const signed = await GhostShare.decode((await GhostShare.encode(trace(20, 90), { track: "monza" })).code);
  assert.equal(signed.name, "Bryce");
  GhostShare.setSender(() => undefined);   // no player car yet
  const unsigned = await GhostShare.decode((await GhostShare.encode(trace(20, 90), { track: "monza" })).code);
  assert.equal(unsigned.ok, true);
  assert.equal(unsigned.name, null);
});

test("an old envelope without a sender name still decodes, and the card falls back to A RIVAL", async () => {
  const { GhostShare, Card } = harness();
  const enc = await GhostShare.encode(trace(20, 90), { track: "monza" });
  const body = JSON.parse(enc.file.text);
  delete body.name;   // exactly what a pre-#13569 build wrote
  const decoded = await GhostShare.decode(JSON.stringify(body));
  assert.equal(decoded.ok, true);
  assert.equal(decoded.name, null);
  const card = Card.cardData(decoded);
  assert.equal(card.senderText, "A RIVAL");
  assert.equal(card.conditions, "AS RECORDED");
  // A name added to an old link's body does not break its hash: the name sits outside `h`.
  body.name = "Late Add";
  const renamed = await GhostShare.decode(JSON.stringify(body));
  assert.equal(renamed.ok, true);
  assert.equal(renamed.name, "Late Add");
});

test("result strip: signed delta and format", () => {
  const { Card } = harness();
  const win = Card.stripData(81.102, 81.345);
  assert.equal(win.text, "YOU 1:21.102 · RIVAL 1:21.345 · \u22120.243");
  assert.equal(win.sign, "faster");
  assert.equal(win.delta, -0.243);
  const loss = Card.stripData(82, 81.5);
  assert.equal(loss.deltaText, "+0.500");
  assert.equal(loss.sign, "slower");
  assert.equal(loss.verdict, "THE GHOST WINS");
  const tie = Card.stripData(80.0004, 80);
  assert.equal(tie.sign, "tied");
  assert.equal(tie.deltaText, "±0.000");
  assert.equal(Card.stripData(Infinity, 80), null, "no valid lap, no strip");
  assert.equal(Card.fmt(59.9996), "1:00.000");
  assert.equal(Card.fmt(NaN), "-");
});

test("CHALLENGE BACK builds a #ghost= link that decodes to the receiver's lap", async () => {
  const { GhostShare, Card } = harness();
  const mine = trace(60, 79.876);
  const back = await Card.challengeBack(mine, { track: "monza", cond: { weather: "dry", tod: "night" }, name: "Receiver" });
  assert.equal(back.ok, true);
  assert.equal(new URL(back.url).hash.slice(0, 13), "#ghost=APXG1.");
  const decoded = await GhostShare.decode(back.url);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.track, "monza");
  assert.equal(decoded.ghost.time, 79.876);
  assert.deepEqual([...decoded.ghost.t], mine.t);   // a vm-realm array: copy it into this one
  assert.deepEqual([...decoded.ghost.s], mine.s);
  assert.equal(decoded.name, "Receiver");
  assert.deepEqual({ ...decoded.cond }, { weather: "dry", tod: "night" });
  const none = await Card.challengeBack(null, { track: "monza" });
  assert.equal(none.ok, false);
});

test("a refused CHALLENGE BACK copy keeps the label and shows the whole link in a line after it (#14412)", async () => {
  for (const refuse of [async () => false, async () => { throw new Error("denied"); }]) {
    const dom = makeDom(), mine = trace(60, 79.876), selected = [];
    let write = refuse, link = null;
    dom.document.getSelection = () => ({ selectAllChildren: (el) => selected.push(el) });
    const navigator = {};
    const { GhostShare, Card } = harness({
      document: dom.document, navigator,
      MutationObserver: class { observe() {} disconnect() {} },
      ApexClipboard: { write: (text) => { link = text; return write(text); } },
      Ghost: { snapshot: () => mine, context: () => null },
    });
    const decoded = await GhostShare.decode((await GhostShare.encode(trace(40, 81.345), { track: "monza" })).code);
    assert.equal(GhostShare.installGuest(decoded), true);
    const G = { timeTrial: true, player: { best: 79.876 }, track: { def: { id: "monza" } }, raceWeather: "dry", raceTimeOfDay: "day",
      els: { select: dom.byId("select"), selGo: dom.byId("sel-go") } };
    assert.ok(Card.show(G, decoded), "the link arms the strip");
    const strip = Card.strip(G), btn = strip.children.find((c) => c.id === "gc-back");
    const tap = async () => { btn.onclick(); for (let i = 0; i < 200 && btn.disabled; i++) await new Promise((r) => setTimeout(r, 5)); };
    await tap(); await tap();
    const line = strip.children[strip.children.indexOf(btn) + 1];
    assert.equal(btn.textContent, "CHALLENGE BACK");
    assert.equal(btn.disabled, false);
    assert.equal(line.textContent, link);
    assert.equal((await GhostShare.decode(line.textContent)).ghost.time, 79.876, "the shown link is the whole link");
    assert.ok("copyRefused" in line.dataset);
    assert.equal(selected.at(-1), line, "selected, ready for the player's own Copy");
    assert.equal(strip.children.filter((c) => "copyRefused" in c.dataset).length, 1);
    write = async () => true;
    await tap();
    assert.equal(btn.textContent, "LINK COPIED");
    assert.equal(strip.children.at(-1), btn, "a copy that works clears the line");
    write = refuse;
    await tap();
    navigator.share = async () => {};
    await tap();
    assert.equal(btn.textContent, "SENT");
    assert.equal(strip.children.at(-1), btn, "a share that works clears the line too");
  }
});

// The strip as results-sheet.js asks for it: a guest installed from a link, the player's session best and stored ghost.
async function stripFor({ best = 82, stored = 82, context = "ctx-a", matches = true, daily = null } = {}) {
  const dom = makeDom(), sent = [];
  const { GhostShare, Card } = harness({
    document: dom.document, navigator: {},
    MutationObserver: class { observe() {} disconnect() {} },
    ApexClipboard: { write: async (text) => { sent.push(text); return true; } },
    Ghost: { snapshot: () => trace(60, stored), context: () => null },
  });
  const decoded = await GhostShare.decode((await GhostShare.encode(trace(40, 81.345), { track: "monza", context })).code);
  assert.equal(GhostShare.installGuest(decoded), true);
  const asked = [];
  const G = { timeTrial: true, player: { best }, track: { def: { id: "monza" } }, raceWeather: "dry", raceTimeOfDay: "day",
    records: { acceptedBest: () => best, matchesContext: (c) => { asked.push(c); return matches; } },
    daily: { current: () => daily },
    els: { select: dom.byId("select"), selGo: dom.byId("sel-go") } };
  assert.ok(Card.show(G, decoded), "the link arms the strip");
  const strip = Card.strip(G), btn = strip.children.find((c) => c.id === "gc-back");
  const link = async () => {
    btn.onclick();
    for (let i = 0; i < 200 && btn.disabled; i++) await new Promise((r) => setTimeout(r, 5));
    return GhostShare.decode(sent.at(-1));
  };
  return { strip, btn, link, asked, verdict: strip.children[0].textContent, times: strip.children[1].textContent };
}

test("CHALLENGE BACK carries the Daily's day, and none for an Evening Run, a Weekly Cup or a plain time trial (#14887)", async () => {
  const day = "2026-12-24";
  const dayOf = async (daily) => (await (await stripFor({ daily })).link()).day;
  assert.equal(await dayOf({ day, class: "open" }), day);
  assert.equal(await dayOf({ day, evening: true }), null);
  assert.equal(await dayOf({ day, weekly: true }), null);
  assert.equal(await dayOf(null), null);
});

test("CHALLENGE BACK carries the Daily's class, so an open-setup Daily goes back as one (#14994)", async () => {
  const day = "2026-12-24";
  const classOf = async (daily) => (await (await stripFor({ daily })).link()).class;
  assert.equal(await classOf({ day, class: "open" }), "open");
  assert.equal(await classOf({ day, class: "standard" }), "standard");
  assert.equal(await classOf(null), undefined, "a plain time trial names no class");
});

test("the strip names the lap CHALLENGE BACK sends when it is not the YOU lap (#14887)", async () => {
  const older = await stripFor({ best: 88.5, stored: 83.5 });
  const sent = (await older.link()).ghost.time;
  assert.equal(sent, 83.5, "the stored best is still what is sent");
  const note = older.strip.children.find((c) => c.id === "gc-back-lap");
  assert.equal(older.times, "YOU 1:28.500 · RIVAL 1:21.345 · +7.155");
  assert.equal(note.textContent, "SENDS YOUR SAVED LAP 1:23.500");
  assert.equal(older.btn.getAttribute("aria-describedby"), "gc-back-lap");
  const same = await stripFor({ best: 82, stored: 82 });
  assert.equal(same.strip.children.some((c) => c.id === "gc-back-lap"), false, "the same lap needs no note");
});

test("the strip gives no verdict or gap when the rival's settings differ (#14887)", async () => {
  for (const best of [80, 83]) {
    const other = await stripFor({ best, matches: false });
    assert.deepEqual(other.asked, ["ctx-a"], "asked about the guest's own context");
    assert.equal(other.verdict, "DIFFERENT SETTINGS");
    assert.equal(other.times, best === 80 ? "YOU 1:20.000 · RIVAL 1:21.345" : "YOU 1:23.000 · RIVAL 1:21.345");
    assert.equal(other.strip.dataset.sign, "unmatched", "no win or lose colour");
  }
  assert.equal((await stripFor({ context: null, matches: false })).verdict, "SETTINGS NOT COMPARED", "an old link records none");
  const same = await stripFor({ best: 80 });
  assert.equal(same.verdict, "YOU BEAT THE GHOST");
  assert.equal(same.times, "YOU 1:20.000 · RIVAL 1:21.345 · \u22121.345");
  assert.equal(same.strip.dataset.sign, "faster");
  assert.equal((await stripFor({ best: 83 })).verdict, "THE GHOST WINS");
});

test("disarm clears armed so a pasted code after a link does not show the result strip", async () => {
  const { GhostShare, Card } = harness({
    document: makeDom().document,
    MutationObserver: class { observe() {} disconnect() {} },
    Ghost: { snapshot: () => null, context: () => null },
  });
  const decoded = await GhostShare.decode((await GhostShare.encode(trace(40, 81.345), { track: "monza" })).code);
  assert.equal(GhostShare.installGuest(decoded).ok ?? true, true);
  const G = { timeTrial: true, player: { best: 79.876 }, track: { def: { id: "monza" } },
    els: { select: { hidden: false, appendChild() {} }, selGo: { hidden: false, disabled: false, focus() {} } } };
  assert.ok(Card.show(G, decoded), "the link arms the strip");
  assert.ok(Card.strip(G), "an opened link shows the strip");
  Card.disarm();
  assert.equal(Card.strip(G), null, "a pasted code resets armed");
});
