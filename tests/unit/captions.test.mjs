/* captions.test.mjs — spotter/announcer caption emission + speaker table (#1597).
 * Run: node --test tests/unit/captions.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
const SRC = fs.readFileSync(path.join(ROOT, "js/ui/captions.js"), "utf8");

function memStore(init = {}) {
  const bag = { ...init };
  return {
    get(k, d) { return Object.prototype.hasOwnProperty.call(bag, k) ? bag[k] : d; },
    set(k, v) { bag[k] = v; return true; },
  };
}

// The strip's attributes as the shell ships them: captions.js sets none of its own.
const [, SHELL] = /<div id="captions"([^>]*)>/.exec(fs.readFileSync(path.join(ROOT, "index.html"), "utf8"));
const shellAttrs = () => Object.fromEntries([...SHELL.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, k, v]) => [k, v ?? ""]));

function loadCaptions(store, extra = {}) {
  const strip = {
    hidden: true,
    parts: { ".cap-who": { textContent: "" }, ".cap-text": { textContent: "" }, ".cap-side": { textContent: "", hidden: true } },
    querySelector(sel) { return this.parts[sel] || null; },
    attrs: shellAttrs(),
    setAttribute(k, v) { this.attrs[k] = v; },
  };
  const doc = {
    documentElement: { style: { setProperty() {}, removeProperty() {} }, dataset: {}, removeAttribute() {} },
    readyState: "complete",
    addEventListener() {},
    getElementById(id) {
      if (id === "captions") return strip;
      if (id === "ld-caption") {
        return {
          hidden: true,
          querySelector(sel) {
            if (sel === ".ld-caption-who") return { textContent: "" };
            if (sel === ".ld-caption-text") return { textContent: "" };
            return null;
          },
        };
      }
      return null;
    },
  };
  const ctx = {
    Math, Object, Array, Number, JSON, String, Date,
    GameStore: { store },
    AppearanceOpts: { textSize: () => "large" },
    RadioVoice: { SPEAKERS: { control: "control", coach: "coach", comm: "announcer", race: "radio" } },
    document: doc,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    SettingRow: undefined,
    LiveRegion: { say() {} },   // a sibling global: called at run time only
    ...extra,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  seedDom(ctx);   // mode / size / position tokens go through Dom.oneOf at eval
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx);
  const emitted = [];
  ctx.Captions._test.onEmit((rec) => emitted.push(rec));   // the test-only emission seam (#12511)
  return Object.assign({ __strip: strip, emitted }, ctx.Captions);   // Captions is frozen
}

test("source never names Tracks, curvature, or player.", () => {
  assert.equal(/Tracks/.test(SRC), false);
  assert.equal(/curvature/.test(SRC), false);
  assert.doesNotMatch(SRC, /\bplayer\./);
});

test("radioWho maps control/coach/comm and driver radio", () => {
  const C = loadCaptions(memStore());
  assert.equal(C.radioWho("control", null), "RACE CONTROL");
  assert.equal(C.radioWho("coach", null), "COACH");
  assert.equal(C.radioWho("comm", null), "COMMENTARY");
  const who = C.radioWho("race", { name: "Lewis Hamilton", code: "HAM", num: 44 });
  assert.equal(who, "HAMILTON · RADIO");
  assert.equal(C.radioWho("race", { name: "Nyck De Vries", surname: "De Vries", code: "DEV" }), "DE VRIES · RADIO");
  assert.equal(C.radioWho("race", { name: "Zhou Guanyu", surname: "Zhou", code: "ZHO" }), "ZHOU · RADIO");
});

test("each source emits one caption record with its speaker and kind", () => {
  const C = loadCaptions(memStore({ captions: "on" }));
  C.onSpotter("Car left", "car left");
  C.onAnnouncerLine("  Welcome to Monza.  ");
  C.onRadio({ who: "COACH", text: "Box this lap", kind: "coach" });
  C.onRadio({ who: "COACH", text: "quiet", quiet: true });
  C.onAnnouncerLine("   ");
  assert.deepEqual(C.emitted.map((r) => [r.who, r.text, r.kind]), [
    ["SPOTTER", "Car left", "spotter"],
    ["ANNOUNCER", "Welcome to Monza.", "announcer"],
    ["COACH", "Box this lap", "coach"],
  ]);
  assert.equal(C.__strip.parts[".cap-text"].textContent, "Car left", "the spotter line reaches the strip");
  assert.equal("ring" in C || "RING_MAX" in C || "push" in C, false, "no caption history is kept in production");
});

// #15390 U17: the announce card already shows and speaks a radio line; a second copy here would double it.
test("a radio line paints no strip and speaks nothing: the announce card owns it", () => {
  const said = [];
  const C = loadCaptions(memStore({ captions: "on" }), { LiveRegion: { say: (t) => said.push(t) } });
  C.onSpotter("Car left", "car left");
  C.onRadio({ who: "COACH", text: "Box this lap", kind: "coach" });
  assert.equal(C.__strip.parts[".cap-text"].textContent, "Car left", "the spotter call keeps the strip");
  assert.deepEqual(said, ["SPOTTER: Car left"]);
});

test("settings keys round-trip through the store API", () => {
  const store = memStore();
  const C = loadCaptions(store);
  C.setMode("spoken");
  C.setSize("large");
  C.setPos("bottom");
  C.setBg(55);
  C.setSpeakerInk("off");
  assert.equal(store.get("captions"), "spoken");
  assert.equal(store.get("captionSize"), "large");
  assert.equal(store.get("captionPos"), "bottom");
  assert.equal(store.get("captionBg"), 55);
  assert.equal(store.get("captionSpeakerInk"), "off");
});

test("live Text Size changes give captions the same scale as reload", () => {
  const store = memStore({ textSize: "normal", captionSize: "large" });
  const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
  const appearance = read("js/ui/appearance-opts.js");
  const cvd = read("js/ui/cvd-palette.js");
  const tokens = cssRules(read("css/tokens.css"));
  for (const [surface, selector, font] of [
    ["css/hud.css", ".cap-strip", "--fs-3"],
    ["css/loading.css", "#ld-caption.ld-caption", "--fs-2"],
  ]) {
    assert.equal(decl(cssRules(read(surface)), selector, "font-size"),
      `calc(var(${font}) * var(--caption-scale, 1) * var(--caption-text-scale, 1))`);
  }
  function boot() {
    const style = new Map();
    const ready = [];
    const dataset = {};
    const document = {
      documentElement: { dataset, getAttribute: () => null, removeAttribute() {}, style: {
        setProperty: (key, value) => style.set(key, value),
        removeProperty: (key) => style.delete(key),
      } },
      getElementById: () => null,
      readyState: "loading",
      addEventListener: (type, listener) => { if (type === "DOMContentLoaded") ready.push(listener); },
    };
    const ctx = vm.createContext({ document, window: {}, GameStore: { store } });
    seedDom(ctx);
    vm.runInContext(cvd, ctx, { filename: absSrc("js/ui/cvd-palette.js") });
    vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/captions.js") });
    vm.runInContext(appearance, ctx, { filename: absSrc("js/ui/appearance-opts.js") });
    for (const listener of ready) listener();
    return { opts: vm.runInContext("AppearanceOpts", ctx), factors: () => [
      style.get("--caption-scale"),
      decl(tokens, `:root[data-text-size="${dataset.textSize}"]`, "--caption-text-scale") ?? "1",
    ] };
  }
  const live = boot();
  assert.deepEqual(live.factors(), ["1.14", "1"]);
  live.opts.setTextSize("larger");
  assert.deepEqual(live.factors(), ["1.14", "1.12"]);
  assert.deepEqual(live.factors(), boot().factors());
  assert.equal(store.get("captionSize"), "large");

  live.opts.restore({ textSize: "large" });
  assert.deepEqual(live.factors(), ["1.14", "1.06"]);
  assert.equal(store.get("textSize"), "larger", "restore only repaints live preferences");
});

test("large caption scale fits phone-landscape width budget at 38ch", () => {
  const C = loadCaptions(memStore({ captionSize: "large", textSize: "larger" }));
  C.setSize("large");
  const css = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");
  assert.match(css, /max-width: min\(440px, calc\(var\(--caption-ch, 38\) \* 1ch \+ 4rem\)\)/);
  assert.equal(C.TEXT_CH_MAX, 38);
});

// #captions sits outside #hud: nothing else hid a spotter call, so the last one
// stayed on screen through the finish and over the menus.
test("spotter strip auto-hides after its hold, and each call re-arms the timer", () => {
  const timers = new Map();
  let next = 1;
  const C = loadCaptions(memStore(), {
    setTimeout: (fn, ms) => { timers.set(next, { fn, ms }); return next++; },
    clearTimeout: (id) => { timers.delete(id); },
  });
  const strip = C.__strip;
  C.onSpotter("Car left", "car left");
  assert.equal(strip.hidden, false);
  assert.equal(timers.size, 1);
  C.onSpotter("Clear", "clear");
  assert.equal(timers.size, 1, "the previous hold is cleared, not stacked");
  const [{ fn, ms }] = [...timers.values()];
  assert.ok(ms >= 2000 && ms <= 3000, "hold is ~2.5 s");
  fn();
  assert.equal(strip.hidden, true, "the strip hides when its hold ends");
});

test("clear() hides the strip and drops a pending hold (race reset / quit to menu)", () => {
  const timers = new Map();
  let next = 1;
  const C = loadCaptions(memStore(), {
    setTimeout: (fn) => { timers.set(next, fn); return next++; },
    clearTimeout: (id) => { timers.delete(id); },
  });
  C.onSpotter("Three wide", "three wide");
  assert.equal(C.__strip.hidden, false);
  C.clear();
  assert.equal(C.__strip.hidden, true);
  assert.equal(timers.size, 0);
});

test("the loading caption re-fits the loading card on show and on hide (UI scaling contract gap 22)", () => {
  let fits = 0;
  const C = loadCaptions(memStore({ captions: "on" }), { LoadingScreen: { fitCard() { fits++; } } });
  C.onAnnouncerLine("Radio check.");
  assert.equal(fits, 1, "shown: the card measures itself around the caption");
  C.announcerDone();
  assert.equal(fits, 2, "hidden: and grows back");
  const bare = loadCaptions(memStore({ captions: "on" }));
  bare.onAnnouncerLine("Radio check.");   // no LoadingScreen global (a page without the screen): no throw
});

test("SPOKEN ONLY captions only the lines actually heard; ON captions every line (#5946 2A)", () => {
  const on = loadCaptions(memStore({ captions: "on" }));
  on.onSpotter("Car left", "car left");
  on.onAnnouncerLine("Welcome to Monza.");
  assert.equal(on.emitted.length, 2, "ON captions a line whether or not it was voiced");

  const store = memStore({ captions: "spoken", sound: true });   // SOUND ships off (game.js): this player turned it on
  const C = loadCaptions(store);
  C.onSpotter("Car left", "car left");
  C.onAnnouncerLine("Welcome to Monza.");
  assert.equal(C.emitted.length, 0, "a source that reports no voice line is not captioned");
  assert.equal(C.__strip.hidden, true);
  C.onSpotter("Car left", "car left", true);
  C.onAnnouncerLine("Welcome to Monza.", true);
  assert.equal(C.emitted.length, 2, "a heard line is captioned");
  assert.equal(C.__strip.hidden, false);

  store.set("volRadio", 0);
  C.onSpotter("Clear", "clear", true);
  assert.equal(C.emitted.length, 2, "a line that plays with VOICE VOLUME at 0 is not heard");
  store.set("volRadio", 0.8); store.set("sound", false);
  C.onAnnouncerLine("Lights out.", true);
  assert.equal(C.emitted.length, 2, "…nor one with master SOUND off");
  store.set("sound", true);
  C.onAnnouncerLine("Lights out.", true);
  assert.equal(C.emitted.length, 3);
});

// #14663: the strip was a live region filled while hidden, which readers do not announce.
test("a spotter caption is spoken once through LiveRegion, and the strip itself is silent", () => {
  const said = [];
  const store = memStore({ captions: "on" });
  const C = loadCaptions(store, { LiveRegion: { say: (text, kind) => said.push([text, kind]) } });
  C.onSpotter("Car left", "car left");
  assert.deepEqual(said, [["SPOTTER: Car left", "spotter"]]);
  assert.equal(C.__strip.hidden, false, "the strip still shows");
  assert.equal(C.__strip.attrs["aria-hidden"], "true", "a visible strip stays out of the accessibility tree");
  assert.equal(C.__strip.attrs["aria-live"], "off");
  assert.equal("role" in C.__strip.attrs, false, "no implicit live role");
  C.clear();
  assert.equal(said.length, 1, "hiding the strip says nothing");
  C.setMode("off");
  C.onSpotter("Clear", "clear");
  assert.equal(said.length, 1, "captions OFF: nothing is spoken");
});

// #16424 m1: the loading card is hidden by the results, and #results is a modal dialog, so a line anywhere else is unseen.
// mini-dom has no layout: the button row's box is given here, `footTop` px down a 393 px window.
function resultsPage(footTop) {
  const dom = makeDom();
  const add = (id, parent = dom.body) => { const el = dom.document.createElement("div"); el.id = id; parent.appendChild(el); return el; };
  const loading = add("loading"), ld = add("ld-caption", loading), results = add("results");
  const foot = dom.document.createElement("div");
  foot.className = "sheet-foot";
  foot.getBoundingClientRect = () => ({ top: footTop, height: footTop == null ? 0 : 60 });
  results.appendChild(foot);
  loading.hidden = ld.hidden = results.hidden = true;
  const document = Object.assign(Object.create(dom.document), {
    readyState: "complete", getElementById: (id) => dom.document.querySelector("#" + id),
  });
  const frames = [], watched = [];
  function Watch(fn) { this.observe = (el, o) => watched.push({ fn, el, attrs: o.attributeFilter }); }
  const C = loadCaptions(memStore({ captions: "on" }), { document, innerHeight: 393, addEventListener() {}, MutationObserver: Watch, requestAnimationFrame: (fn) => frames.push(fn) });
  return { C, say: (t) => C.onAnnouncerLine(t, false, results), dom, loading, ld, results, foot, frames, watched, line: () => results.querySelector("#res-caption") };
}

test("the results read is drawn inside the open #results, and hidden when it ends (#16424 m1)", () => {
  const p = resultsPage(8);
  p.say("Lights out at Monza.");
  assert.equal(p.line(), null, "results closed: the loading card keeps the line");
  p.results.hidden = false;
  p.say("Norris wins the Italian Grand Prix.");
  const el = p.line();
  assert.ok(el, "the line is inside the dialog");
  assert.equal(el.hidden, false);
  assert.equal(el.querySelector(".cap-who").textContent, "ANNOUNCER");
  assert.equal(el.querySelector(".cap-text").textContent, "Norris wins the Italian Grand Prix.");
  p.say("You finished third.");
  assert.equal(p.results.querySelectorAll(".cap-strip").length, 1, "one strip, reused");
  assert.equal(el.querySelector(".cap-text").textContent, "You finished third.");
  p.C.announcerDone();
  assert.equal(el.hidden, true, "announcerDone() hides it");
  for (const end of [() => p.C.clear(), () => p.C.setMode("off")]) {
    p.C.setMode("on"); p.say("Again.");
    assert.equal(el.hidden, false);
    end();
    assert.equal(el.hidden, true);
  }
});

test("the results caption stands above MENU / NEXT when they are the bottom row (#16424 m1)", () => {
  const top = resultsPage(8);   // a landscape phone: the buttons share the title row
  top.results.hidden = false;
  top.say("Norris wins.");
  assert.equal(top.line().style.bottom, "", "nothing below to avoid");
  const low = resultsPage(null);   // the first line arrives before the sheet has a box
  low.results.hidden = false;
  low.say("Norris wins.");
  low.foot.getBoundingClientRect = () => ({ top: 320, height: 60 });
  low.frames.forEach((fn) => fn());
  assert.equal(low.line().style.bottom, "81px", "8 px over the button row");
  low.foot.getBoundingClientRect = () => ({ top: 303, height: 60 });
  low.dom.dispatch(low.results, { type: "animationend" });
  assert.equal(low.line().style.bottom, "98px", "and still clear of it once the sheet has slid in");
  const w = low.watched.find((x) => x.el === low.results && x.attrs.includes("data-results-playback"));
  low.foot.getBoundingClientRect = () => ({ top: 340, height: 50 });
  w.fn();
  assert.equal(low.line().style.bottom, "61px", "HIGHLIGHTS moves the row: measured again");
});

// #16576: the read starts while the ceremony plays, before the sheet opens.
test("a results line shows on the ceremony beat on screen, and moves to the sheet when it opens (#16576)", () => {
  const p = resultsPage(8);
  const beat = (top, height) => {
    const host = p.dom.document.createElement("div"), by = p.dom.document.createElement("div");
    by.getBoundingClientRect = () => ({ top, height, bottom: top + height });
    host.appendChild(by); p.dom.body.appendChild(host);
    return { host, by };
  };
  const cool = beat(55, 63), parc = beat(240, 140), podium = beat(104, 190);
  p.C.stage(cool.host, cool.by);
  p.say("Norris wins.");
  const el = p.dom.document.querySelector("#res-caption");
  assert.ok(el, "the line is drawn");
  assert.equal(p.ld.hidden, true, "not on the hidden loading card");
  assert.deepEqual([el.parentNode === cool.host, el.hidden, el.style.top, el.style.bottom], [true, false, "126px", "auto"], "under a top SKIP (touch)");
  cool.host.hidden = true;
  p.C.stage(parc.host, parc.by);
  assert.deepEqual([el.parentNode === parc.host, el.hidden, el.style.top, el.style.bottom], [true, false, "", "161px"], "the line that is up moves, above a bottom block");
  parc.host.hidden = true;
  p.C.stage(podium.host, podium.by);
  assert.deepEqual([el.parentNode === podium.host, el.hidden, el.style.bottom], [true, false, "297px"]);
  podium.by.getBoundingClientRect = () => ({ top: 91, height: 191, bottom: 282 });
  p.dom.dispatch(podium.host, { type: "animationend" });
  assert.deepEqual([el.style.top, el.style.bottom], ["", "310px"], "a card centred in the upper half still has CONTINUE under it: above, never below");
  podium.host.hidden = true; p.results.hidden = false;
  p.C.stage(p.results);
  assert.deepEqual([el.parentNode === p.results, el.hidden, el.style.top, el.style.bottom], [true, false, "", ""], "and continues on the sheet");
  assert.equal(el.querySelector(".cap-text").textContent, "Norris wins.");
  p.say("You finished third.");
  assert.equal(p.dom.document.querySelectorAll(".cap-strip").length, 1, "one strip throughout");
  p.C.stage(null);
  assert.equal(el.hidden, true, "a ceremony reset takes the line down");
  p.C.stage(cool.host, cool.by);
  assert.equal(el.hidden, true, "a beat with no line up shows none");
});
