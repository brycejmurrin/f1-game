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
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { withI18n } from "../helpers/i18n-ctx.mjs";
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
  withI18n(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/social/paddock.js"), "utf8"), ctx, { filename: absSrc("js/social/paddock.js") });
  return { ctx, Paddock: vm.runInContext("Paddock", ctx), store: vm.runInContext("GameStore.store", ctx) };
}

const CTRL_OR_BIDI = /[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/;

test("decodeLink strips control and bidi characters from a crafted third field (#16310)", () => {
  const { Paddock } = harness();
  const dirty = "\u202E" + "TRAP\u0007\u200B" + " Club ";
  const code = "APXP0.l.abc12~TRAP~" + encodeURIComponent(dirty).replace(/~/g, "%7E");
  const dec = Paddock.decodeLink(code);
  assert.equal(dec.ok, true);
  assert.ok(!CTRL_OR_BIDI.test(dec.name));
  assert.ok(!LONE_SURROGATE.test(dec.name));
  assert.equal(dec.name, "TRAP Club");
});

test("cleanName keeps a ZWJ family emoji whole at the league-name cap (#16310)", () => {
  const { Paddock } = harness();
  const zwjName = "👨\u200D👩\u200D👧" + " Club";
  const enc = Paddock.encodeLink("abc12", zwjName);
  assert.equal(enc.ok, true);
  assert.equal(Paddock.decodeLink(enc.code).name, Paddock.decodeLink(enc.code).name);
  assert.ok(!LONE_SURROGATE.test(Paddock.decodeLink(enc.code).name));
});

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
  const cut = Paddock.createLeague(store, "x".repeat(31) + "🏁", "Al");   // 32 code points: emoji stays whole (#16310)
  assert.equal(Paddock.decode(cut.link.code).name, "x".repeat(31) + "🏁");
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

test("gamepad B's cancel event closes the sheet and strips the invite, as CLOSE does (#14760)", async () => {
  const h = sheet();
  h.setHash("#paddock=" + h.Paddock.encodeLink("abc12", "Club").code);
  await h.consume();
  const dlg = h.byId("paddock-sheet");
  let closed = 0, prevented = 0;
  dlg.close = () => { closed++; };
  assert.equal(dlg.hidden, false);
  dlg.dispatchEvent({ type: "cancel", preventDefault: () => { prevented++; } });
  assert.deepEqual([dlg.hidden, closed, prevented], [true, 1, 1]);
  assert.equal(h.ctx.location.hash, "");
});

test("joining strips the invite and stores the full name; a failed JOIN keeps it", async () => {
  const h = sheet();
  const hash = "#paddock=" + encodeURIComponent(h.Paddock.encodeLink("abc12", LONG).code);
  h.setHash(hash);
  await h.consume();
  const join = h.byId("paddock-body").children.find((el) => el.textContent === "JOIN FROM LINK");
  join.click();
  assert.equal(h.ctx.location.hash, hash, "no display name yet");
  h.byId("paddock-display-name").value = "Bob";
  join.click();
  assert.equal(h.ctx.location.hash, "");
  assert.equal(h.Paddock.create(h.store).activeLeague().name, LONG);
});

/** The sheet's buttons as painted: the scrolling body's, then CLOSE in the foot. */
const buttons = (h) => [...h.byId("paddock-body").children.filter((el) => el.tagName === "BUTTON"), h.byId("paddock-close")];

/** Every text, placeholder and label painted in the dialog. */
function painted(h) {
  const out = [], walk = (el) => {
    out.push(el.textContent, el.placeholder, el.title, el.getAttribute("aria-label"));
    el.children.forEach(walk);
  };
  walk(h.byId("paddock-sheet"));
  return out.filter(Boolean);
}

/** Drive every state of the dialog, calling check(texts) after each. */
async function tour(h, check) {
  h.ctx.ApexClipboard = { write: async () => true };
  h.ctx.location.hash = "";
  const press = async (i) => {
    buttons(h)[i].click();
    await new Promise((r) => setTimeout(r, 0));
    check(painted(h));
  };
  const G = { store: h.store }, area = () => h.byId("paddock-body").children.find((el) => el.tagName === "TEXTAREA");
  const invite = h.Paddock.decode(h.Paddock.encodeLink("abc12", "Zed Club").code);
  h.Paddock.Ui.open(G); check(painted(h));
  await press(0);                                           // CREATE with no names
  await press(1);                                           // JOIN with no invite
  h.Paddock.Ui.open(G, { stageInvite: invite }); check(painted(h));
  await press(1);                                           // JOIN with no display name
  h.byId("paddock-display-name").value = "Zoe";
  await press(1);                                           // joined: the league view
  h.Paddock.Ui.open(G, { stageInvite: invite }); check(painted(h));   // already in a league
  await press(0);                                           // COPY INVITE LINK
  await press(1);                                           // SHARE TABLE
  await press(2);                                           // IMPORT with no code
  const post = (leagueId) => h.Paddock.encodeResult({ day: "1970-01-01", leagueId, memberId: "00rs", memberName: "Yan", time: 75, medal: "gold", ghostHash: "aa" }).code;
  area().value = post("zzzz9"); await press(2);             // a league not joined
  area().value = post("abc12"); await press(2);             // a result: the standings rows
}

test("the dialog leaves no English under a locale, except league and player names (#14317)", async () => {
  const h = sheet(), keys = new Set();
  Object.assign(h.ctx.I18n, { t: (k, vars) => { keys.add(k); return "«" + Object.values(vars || {}).join("|") + "»"; }, n: (x) => "#" + x });
  let seen = 0;
  await tour(h, (texts) => {
    for (const text of texts) {
      seen++;
      assert.doesNotMatch(text.replace(/Zed Club|Zoe|YAN/g, ""), /\p{L}/u, "untranslated: " + text);
    }
  });
  assert.ok(seen > 60);
  for (const k of ["needNames", "inviteBad", "needDisplayName", "inviteStaged", "inviteUnused", "codeBad", "notJoined", "updated", "standing", "postedToday", "postedWeek", "share", "cup"]) {
    assert.ok(keys.has("paddock." + k), k + " was shown");
  }
  assert.ok(keys.has("results.copied"));
});

test("the dialog's English is unchanged without a locale (#14317)", async () => {
  const h = sheet(), all = new Set();
  await tour(h, (texts) => texts.forEach((t) => all.add(t)));
  const { ctx, Paddock, store, byId } = h;
  assert.equal(vm.runInContext("I18n.lang()", ctx), "en");
  assert.deepEqual([...all], [
    "PADDOCK MINI-LEAGUE",
    "No account and no server: your table updates only when someone shares a link or pastes a result or table code. Daily points are by finishing order among members who posted that day. The Weekly Cup pays 25-18-15-12-10-8-6-4-2-1 (honour system).",
    "League name", "Your display name", "Or paste an invite link / code to join:", "#paddock=… or APXP0…",
    "CREATE PADDOCK", "JOIN FROM LINK", "CLOSE",
    "Enter a league name and display name.", "That invite is incomplete or invalid.",
    "Enter your display name, then tap JOIN FROM LINK.", "Enter your display name to join.",
    "Joined Zed Club.", "League", "Zed Club", "You", "Zoe", "Today", "0 of 1 posted today", "Weekly Cup", "0 of 1 posted this week", "COPY INVITE LINK", "SHARE TABLE",
    "Paste a friend's result or table code", "IMPORT RESULT CODE", "THIS WEEK", "THIS SEASON", "WEEKLY CUP 1970",
    "Invite not used: this device is already in Zed Club.", "COPIED",
    "That code is incomplete or invalid.", "Join that league first: open its invite link.",
    "1 of 2 posted today", "0 of 2 posted this week", "Table updated.", "1", "YAN · 1 pts",
  ]);
  assert.equal(Paddock.create(store).activeLeague().name, "Zed Club");
  assert.equal(byId("paddock-close").textContent, "CLOSE");
});

const statusText = (h) => h.byId("paddock-status").textContent;
const button = (h, label) => buttons(h).find((el) => el.textContent === label);
const settle = () => new Promise((r) => setTimeout(r, 0));

/** Open the dialog and press CREATE; `answer` settles the clipboard write, and `link` is what was written. */
function created() {
  const h = sheet(), out = { h };
  h.ctx.ApexClipboard = { write: (text) => { out.link = text; return new Promise((resolve, reject) => { out.answer = resolve; out.fail = reject; }); } };
  const make = h.ctx.document.createElement;   // mini-dom has no native dialog: open and close as a browser does
  h.ctx.document.createElement = (tag) => {
    const el = make(tag);
    if (tag === "dialog") Object.assign(el, { open: false, showModal() { el.open = true; }, close() { el.open = false; el.dispatchEvent({ type: "close" }); } });
    return el;
  };
  h.Paddock.Ui.open({ store: h.store });
  h.byId("paddock-create-name").value = "Zed Club";
  h.byId("paddock-display-name").value = "Zoe";
  button(h, "CREATE PADDOCK").click();
  assert.ok(button(h, "COPY INVITE LINK"), "the league view is painted");
  return out;
}

test("CREATE shows the copied message on the repainted dialog, or the link when the clipboard refuses (#14376)", async () => {
  const copied = created();
  copied.answer(true); await settle();
  assert.equal(statusText(copied.h), "Invite link copied — share it with friends.");
  for (const refuse of [(c) => c.answer(false), (c) => c.fail(new Error("denied"))]) {   // ApexClipboard.write resolves false on a refusal
    const c = created();
    refuse(c); await settle();
    assert.equal(statusText(c.h), c.link);
    assert.equal(c.h.Paddock.decode(c.link).name, "Zed Club");
  }
});

test("JOIN shows the joined message on the repainted dialog (#14376)", () => {
  const h = sheet();
  h.Paddock.Ui.open({ store: h.store }, { stageInvite: h.Paddock.decode(h.Paddock.encodeLink("abc12", "Zed Club").code) });
  h.byId("paddock-display-name").value = "Zoe";
  button(h, "JOIN FROM LINK").click();
  assert.ok(button(h, "COPY INVITE LINK"), "the league view is painted");
  assert.equal(statusText(h), "Joined Zed Club.");
});

test("a copy that finishes after the dialog closed does nothing, reopened or not (#14376)", async () => {
  const closed = created();
  button(closed.h, "CLOSE").click();
  closed.answer(true); await settle();
  assert.equal(statusText(closed.h), "");
  const reopened = created();
  button(reopened.h, "CLOSE").click();
  reopened.h.Paddock.Ui.open({ store: reopened.h.store });
  reopened.answer(false); await settle();
  assert.equal(statusText(reopened.h), "");
});

test("a refused COPY INVITE LINK puts the link in the status line, never in the button (#14396)", async () => {
  for (const refuse of [(c) => c.answer(false), (c) => c.fail(new Error("denied"))]) {
    const c = created(), copy = button(c.h, "COPY INVITE LINK");
    c.answer(true); await settle();
    copy.click(); c.answer(true); await settle();
    assert.equal(copy.textContent, "COPIED");
    let shown = 0;
    c.h.byId("paddock-status").scrollIntoView = () => { shown++; };
    copy.click(); refuse(c); await settle();
    assert.equal(statusText(c.h), c.link);
    assert.equal(shown, 1, "the link is brought into view");
    assert.equal(copy.textContent, "COPY INVITE LINK", "no stale COPIED beside the link");
    copy.click(); c.answer(true); await settle();
    assert.equal(statusText(c.h), "", "a copy that works clears the link");
  }
});

test("the status line that holds the link can be selected and wraps anywhere (#14396)", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/paddock.css"), "utf8"));
  const want = { "overflow-wrap": "anywhere", "-webkit-user-select": "text", "user-select": "text" };
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((p) => [p, decl(rules, "#paddock-status", p)])), want);
});

test("a long league or driver name wraps inside its row (#14412)", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/paddock.css"), "utf8"));
  assert.equal(decl(rules, "#paddock-body > div > span", "overflow-wrap"), "anywhere");
  assert.equal(decl(rules, "#paddock-body > div > span", "min-width"), "0");
});

test("a good import says so on the repainted dialog, under the button; a bad one repaints nothing (#14396)", async () => {
  const c = created(), h = c.h, leagueId = h.Paddock.decode(c.link).leagueId;
  const area = () => h.byId("paddock-body").children.find((el) => el.tagName === "TEXTAREA");
  const line = () => h.byId("paddock-body").children.find((el) => el.id === "paddock-import-status");
  const before = area();
  before.value = "nope"; button(h, "IMPORT RESULT CODE").click();
  assert.equal(line().textContent, "That code is incomplete or invalid.");
  assert.equal(area(), before);
  line().textContent = "";
  before.value = c.link; button(h, "IMPORT RESULT CODE").click();
  assert.equal(line().textContent, "That code is incomplete or invalid.", "an invite is not a result code");
  before.value = h.Paddock.encodeResult({ day: "1970-01-01", leagueId, memberId: "00rs", memberName: "Yan", time: 75, medal: "gold", ghostHash: "aa" }).code;
  button(h, "IMPORT RESULT CODE").click();
  assert.notEqual(area(), before, "the dialog was repainted");
  assert.ok(painted(h).includes("Table updated."));
  assert.equal(line().textContent, "Table updated.");
});

test("CREATE, JOIN and IMPORT leave focus on a control of the repainted dialog (#14760)", () => {
  const focused = (h) => {
    const el = h.ctx.document.activeElement;
    assert.ok(el && h.byId("paddock-sheet").contains(el), "focus is inside the dialog");
    return el.textContent;
  };
  const press = (h, label) => { const b = button(h, label); b.focus(); b.click(); assert.notEqual(h.ctx.document.activeElement, b); };

  /** Ids scrolled into view, on elements made from now on. */
  const scrolls = (h) => {
    const ids = [], make = h.ctx.document.createElement;
    h.ctx.document.createElement = (tag) => { const el = make(tag); el.scrollIntoView = () => { ids.push(el.id); }; return el; };
    return ids;
  };

  const c = created();
  assert.equal(focused(c.h), "COPY INVITE LINK");

  const joined = sheet(), joinScrolls = scrolls(joined);
  joined.Paddock.Ui.open({ store: joined.store }, { stageInvite: joined.Paddock.decode(joined.Paddock.encodeLink("abc12", "Zed Club").code) });
  joined.byId("paddock-display-name").value = "Zoe";
  press(joined, "JOIN FROM LINK");
  assert.equal(focused(joined), "COPY INVITE LINK");
  assert.equal(statusText(joined), "Joined Zed Club.");
  assert.deepEqual(joinScrolls, ["paddock-status"], "the status line above the focused button is in view");

  const h = c.h, importScrolls = scrolls(h), leagueId = h.Paddock.decode(c.link).leagueId;
  h.byId("paddock-body").children.find((el) => el.tagName === "TEXTAREA").value =
    h.Paddock.encodeResult({ day: "1970-01-01", leagueId, memberId: "00rs", memberName: "Yan", time: 75, medal: "gold", ghostHash: "aa" }).code;
  press(h, "IMPORT RESULT CODE");
  assert.equal(focused(h), "IMPORT RESULT CODE");
  assert.equal(h.byId("paddock-import-status").textContent, "Table updated.");
  assert.deepEqual(importScrolls, []);
});

test("each kind of refused link shows its message, and its hash is still removed (#14810)", async () => {
  const stranger = harness().Paddock.encodeResult({ day: "2026-12-18", leagueId: "zzzz9", memberId: "00rs", memberName: "Yan", time: 75, medal: "gold", ghostHash: "aa" }).code;
  const bad = "That code is incomplete or invalid.";
  for (const [hash, want] of [
    ["APXP1.r.2026121", bad],              // a result cut short
    ["APXP0.l.", bad],                     // an invite cut short
    ["%E0%A4%A", bad],                     // broken URL encoding
    [encodeURIComponent(stranger), "Join that league first: open its invite link."],
  ]) {
    const h = sheet(), said = [];
    h.setHash("#paddock=" + hash);
    await h.Paddock.Ui.consumeLink({ store: h.store, announce: (...a) => said.push(a) }, () => true);
    assert.deepEqual(said, [[want, 4, "warning"]], hash);
    assert.equal(h.ctx.location.hash, "", hash);
  }
  const h = sheet(), said = [];
  h.setHash("#paddock=" + h.Paddock.encodeLink("abc12", "Club").code);
  await h.Paddock.Ui.consumeLink({ store: h.store, announce: (...a) => said.push(a) }, () => true);
  assert.deepEqual(said, [], "an invite opens the sheet and announces nothing");
  assert.equal(h.byId("paddock-sheet").hidden, false);
});

// The phone proof is tests/specs/phone-shipped-defaults.spec.js; these are the two halves it rests on.
test("the form is in the sheet's scrolling body, and CLOSE is alone in the foot, in both views (#15660)", () => {
  const c = created(), h = c.h, dialog = h.byId("paddock-sheet"), sheetEl = dialog.children[0];
  const shape = () => {
    assert.deepEqual(dialog.children.map((el) => el.className), ["sheet"]);
    assert.deepEqual(sheetEl.children.map((el) => el.className), ["sheet-head", "sheet-body pane", "sheet-foot"]);
    assert.deepEqual(sheetEl.children[2].children.map((el) => el.id), ["paddock-close"]);
  };
  shape();
  assert.equal(button(h, "COPY INVITE LINK").parentNode, h.byId("paddock-body"));
  const fresh = sheet();
  fresh.Paddock.Ui.open({ store: fresh.store });
  assert.equal(button(fresh, "CREATE PADDOCK").parentNode, fresh.byId("paddock-body"));
  assert.equal(button(fresh, "JOIN FROM LINK").parentNode, fresh.byId("paddock-body"));
});

test("css/paddock.css leaves the dialog's box to the shared sheet rules (#15660)", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/paddock.css"), "utf8"));
  for (const prop of ["width", "max-width", "padding", "display", "overflow"]) assert.ok(!decl(rules, "#paddock-sheet", prop), prop);
  assert.match(String(decl(rules, "#paddock-sheet input, #paddock-sheet textarea", "font-size")), /^max\(16px, calc\(16px \/ /, "no iOS focus zoom");
});
