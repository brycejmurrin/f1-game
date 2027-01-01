/* hud-elements — per-element HUD visibility store + body[data-hud-hide]. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { stubHudLayout } from "../helpers/hud-layout-stub.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/hud-elements.js"), "utf8");

function load(stored = {}, opts = {}) {
  const written = {};
  const classes = new Set(opts.classes || []);
  const listeners = [];
  const body = {
    dataset: {},
    classList: {
      toggle(c, on) { if (on === false) classes.delete(c); else classes.add(c); },
      contains(c) { return classes.has(c); },
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
    },
  };
  const lifted = new Set(opts.lifted || []);
  const doc = {
    body,
    readyState: "complete",
    getElementById: () => null,
    querySelector: (sel) => lifted.has(sel) ? { hasAttribute: (k) => k === "data-hl-user" || k === "data-hl-bottom", closest: () => null } : null,
    addEventListener() {},
  };
  const ctx = {
    console,
    document: doc,
    window: opts.window,
    GameStore: {
      store: {
        get(k, d) { return k in written ? written[k] : (k in stored ? stored[k] : d); },
        set(k, v) {
          written[k] = v;
          for (let i = 0; i < listeners.length; i++) listeners[i]({ key: k, local: true });
        },
        subscribe(fn) { listeners.push(fn); return () => {}; },
      },
    },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx);
  stubHudLayout(ctx); vm.runInContext(SRC + "; this.HudElements = HudElements;", ctx);
  ctx.__written = written;
  ctx.__body = body;
  ctx.__setProfile = (p) => { ctx.GameStore.store.set("hudProfile", p); };
  return ctx;
}

test("defaults every chrome element on; hide writes data-hud-hide", () => {
  const ctx = load();
  const H = ctx.HudElements;
  assert.equal(H.isOn("speed"), true);
  H.set("speed", false);
  assert.equal(H.isOn("speed"), false);
  assert.match(ctx.__body.dataset.hudHide, /\bspeed\b/);
  assert.equal(ctx.__written.hudElements.speed, "off");
  H.set("speed", true);
  // Only the opt-in readouts (shipped off) are left in the hide list.
  assert.equal(ctx.__body.dataset.hudHide, "rel strat inputs");
});

test("phone visibility applies only on a fresh phone and preserves an empty saved selection", () => {
  const phone = { innerWidth: 852, innerHeight: 393, matchMedia: () => ({ matches: true }) };
  const fresh = load({}, { window: phone });
  assert.deepEqual({ ...fresh.HudElements.defaults() }, {
    speed: "off", gear: "off", energy: "off", ot: "off", aero: "off", rel: "on",
  });
  assert.equal(fresh.HudElements.isOn("speed"), false);
  assert.equal(fresh.HudElements.isOn("rel"), true);
  assert.deepEqual(fresh.__written, {});
  fresh.HudElements.set("rel", false);
  assert.equal(fresh.HudElements.isOn("speed"), false);
  assert.equal(load({ hudElements: fresh.__written.hudElements }, { window: phone }).HudElements.isOn("rel"), false);
  fresh.__setProfile("broadcast");
  assert.equal(fresh.HudElements.isOn("rel"), false);
  assert.equal(load({ hudElements: {} }, { window: phone }).HudElements.isOn("speed"), true);
  assert.equal(load({}, { window: { ...phone, innerHeight: 768 } }).HudElements.isOn("speed"), true);
});

test("stored offs restore on load", () => {
  const ctx = load({ hudElements: { tyre: "off", ot: "off" } });
  const H = ctx.HudElements;
  assert.equal(H.isOn("tyre"), false);
  assert.equal(H.isOn("ot"), false);
  assert.equal(H.isOn("speed"), true);
  assert.match(ctx.__body.dataset.hudHide, /\btyre\b/);
  assert.match(ctx.__body.dataset.hudHide, /\bot\b/);
});

test("opt-in readouts ship OFF, store only an explicit on, and hide via data-hud-hide", () => {
  const ctx = load();
  const H = ctx.HudElements;
  for (const id of ["rel", "strat", "inputs"]) assert.equal(H.isOn(id), false, id);
  assert.match(ctx.__body.dataset.hudHide, /\brel\b.*\bstrat\b.*\binputs\b/);
  H.set("rel", true);
  assert.equal(ctx.__written.hudElements.rel, "on");
  assert.doesNotMatch(ctx.__body.dataset.hudHide, /\brel\b/);
  H.set("rel", false);
  assert.deepEqual({ ...ctx.__written.hudElements }, {}, "back to the shipped default: nothing stored");
  const back = load({ hudElements: { inputs: "on", speed: "off" } }).HudElements;
  assert.equal(back.isOn("inputs"), true);
  assert.equal(back.isOn("speed"), false);
  assert.equal(back.isOn("strat"), false);
});

test("CSS contracts: hide selectors and no new class sprawl for the checklist", () => {
  const css = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");
  assert.match(css, /body\[data-hud-hide~="speed"\] #hud-speed/);
  assert.match(css, /body\[data-hud-hide~="tyre"\] #hud-tyre/);
  assert.match(css, /#pm-hud-elements-list/);
});

test("REL ships ON for the broadcast profile only; STRATEGY and INPUTS stay off", () => {
  const std = load();
  assert.equal(std.HudElements.profileOf(), "standard");
  assert.equal(std.HudElements.state().rel, "off", "STANDARD ships REL off");
  assert.equal(std.HudElements.isOn("rel"), false);
  assert.match(std.__body.dataset.hudHide, /\brel\b/);

  const min = load({ hudProfile: "minimal" });
  assert.equal(min.HudElements.isOn("rel"), false, "MINIMAL keeps REL off");
  assert.equal(min.HudElements.isOn("strat"), false);
  assert.equal(min.HudElements.isOn("inputs"), false);

  const bcast = load({ hudProfile: "broadcast" });
  assert.equal(bcast.HudElements.profileOf(), "broadcast");
  assert.equal(bcast.HudElements.state().rel, "on", "BROADCAST ships REL on");
  assert.equal(bcast.HudElements.isOn("rel"), true, "BROADCAST ships REL on");
  assert.equal(bcast.HudElements.isOn("strat"), false, "STRATEGY stays opt-in");
  assert.equal(bcast.HudElements.isOn("inputs"), false, "INPUTS stays opt-in");
  assert.doesNotMatch(bcast.__body.dataset.hudHide, /\brel\b/);
  assert.match(bcast.__body.dataset.hudHide, /\bstrat\b/);
  assert.match(bcast.__body.dataset.hudHide, /\binputs\b/);

  const viaClass = load({}, { classes: ["hud-prof-broadcast"] });
  assert.equal(viaClass.HudElements.isOn("rel"), true, "live hud-prof-broadcast class is enough");
});

test("broadcast REL default yields to an explicit store override and follows a style switch", () => {
  const keptOff = load({ hudProfile: "broadcast", hudElements: { rel: "off" } });
  assert.equal(keptOff.HudElements.isOn("rel"), false, "stored off wins on broadcast");
  assert.match(keptOff.__body.dataset.hudHide, /\brel\b/);

  const keptOn = load({ hudProfile: "standard", hudElements: { rel: "on" } });
  assert.equal(keptOn.HudElements.isOn("rel"), true, "stored on wins on standard");
  assert.doesNotMatch(keptOn.__body.dataset.hudHide, /\brel\b/);

  const bcast = load({ hudProfile: "broadcast" });
  bcast.HudElements.set("rel", false);
  assert.equal(bcast.__written.hudElements.rel, "off", "turning REL off on broadcast is stored");
  bcast.HudElements.set("rel", true);
  assert.deepEqual({ ...bcast.__written.hudElements }, {}, "back to the broadcast default: nothing stored");

  const sw = load({ hudProfile: "broadcast" });
  sw.HudElements.set("rel", false);
  sw.__setProfile("standard");
  sw.HudElements.set("speed", false);
  sw.__setProfile("broadcast");
  assert.equal(sw.HudElements.isOn("rel"), false, "explicit REL off survives a toggle made under another style");
  assert.equal(sw.__written.hudElements.rel, "off");

  const live = load();
  assert.equal(live.HudElements.isOn("rel"), false);
  live.__setProfile("broadcast");
  assert.equal(live.HudElements.isOn("rel"), true, "switching STYLE to broadcast lights REL");
  assert.doesNotMatch(live.__body.dataset.hudHide, /\brel\b/);
  live.__setProfile("standard");
  assert.equal(live.HudElements.isOn("rel"), false, "switching back to standard hides REL again");
  assert.match(live.__body.dataset.hudHide, /\brel\b/);
});

test("HudLayout eval survives HudElements.apply reading profile() (no TDZ abort)", () => {
  const cam = fs.readFileSync(path.join(ROOT, "js/camera/cam-groups.js"), "utf8");
  const pack = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout-pack.js"), "utf8");
  const layout = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout.js"), "utf8");
  const written = {};
  const classes = new Set(["hud-prof-broadcast"]);
  const ctx = {
    console,
    document: {
      body: {
        dataset: {},
        classList: { contains: (c) => classes.has(c), toggle() {}, add() {}, remove() {} },
        setAttribute() {},
      },
      readyState: "loading",
      getElementById: () => null,
      querySelector: () => null,
      addEventListener() {},
    },
    GameStore: {
      store: {
        get(k, d) { return k === "hudProfile" ? "broadcast" : (k in written ? written[k] : d); },
        set(k, v) { written[k] = v; },
        subscribe() { return () => {}; },
      },
    },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx);
  stubHudLayout(ctx); vm.runInContext(SRC + "; this.HudElements = HudElements;", ctx);
  vm.runInContext(cam + "\n" + pack + "\n" + layout + "; this.HudLayout = HudLayout;", ctx);
  assert.equal(typeof ctx.HudLayout, "object", "hud-layout.js finished; HudLayout is published");
  assert.equal(typeof ctx.HudLayout.profile, "function");
  assert.equal(typeof ctx.HudLayout.apply, "function");
  assert.equal(ctx.HudElements.isOn("rel"), true, "broadcast class + store keep REL on after both evals");
});

test("SPEED hide covers the whole #hud-speed plate (number + unit), not a second chip", () => {
  const shell = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");
  const H = load().HudElements;
  // One container, one unit plate — toggling SPEED cannot leave a stray KM/H.
  assert.match(shell, /id="hud-speed"[^>]*>\s*<span id="hud-speed-n">[\s\S]*?<span class="hud-unit">/);
  assert.equal(H.ELEMENTS.filter((e) => e[0] === "speed").length, 1);
});

test("effective HUD reasons distinguish saved OFF, style/camera suppression and missing session data", () => {
  const ctx = load({ hudElements: { inputs: "on", strat: "on", rel: "on" } }), H = ctx.HudElements;
  assert.equal(H.effective("inputs", { profile: "minimal" }).text, "Hidden by Minimal HUD style");
  assert.equal(H.effective("inputs", { profile: "standard", broadcastCamera: true }).status, "hidden");
  assert.equal(H.effective("strat", { profile: "standard", tyreWear: false }).target, "rs-tyres-sel");
  assert.equal(H.effective("strat", { timeTrial: true, tyreWear: true }).status, "unavailable");
  assert.equal(H.effective("rel", { timeTrial: true }).status, "unavailable");
  assert.equal(H.effective("damage", { damageVisible: false }).status, "waiting");
  assert.equal(H.effective("delta", { deltaReady: false }).text, "Waiting for a reference lap");
  assert.equal(H.effective("speed", { state: "menu" }).status, "waiting");
  assert.equal(H.effective("inputs", { profile: "standard", tyreWear: true }).status, "enabled");
  H.set("inputs", false); assert.equal(H.effective("inputs", { profile: "minimal" }).status, "off", "explicit preference stays authoritative");
  assert.equal(H.isOn("strat"), true, "availability never writes another preference");
});

test("actual HUD checklist refreshes contextual reasons and keeps requirement navigation separate from checkbox", async () => {
  const { makeDom } = await import("../helpers/mini-dom.mjs");
  const dom = makeDom({ readyState: "loading" });
  dom.document.getElementById = (id) => dom.document.querySelector("#" + id);
  const fold = dom.makeElement("details", "pm-hud-details"); dom.body.appendChild(fold);
  const stored = { hudElements: { inputs: "on", strat: "on", rel: "on", speed: "off" } }, writes = [], nav = [];
  let context = { profile: "minimal", tyreWear: true, state: "race" };
  const window = { innerWidth: 852, innerHeight: 393, matchMedia: () => ({ matches: true }) };
  const sandbox = vm.createContext({ document: dom.document, window, GameStore: { store: { get: (k, d) => stored[k] ?? d, set: (k, v) => { writes.push(k); stored[k] = v; }, subscribe() {} } } });
  loadDom(sandbox);
  loadUiShape(sandbox);
  stubHudLayout(sandbox); vm.runInContext(SRC + ";this.H=HudElements;", sandbox); const H = sandbox.H;
  assert.equal(Object.keys(H).includes("initUI"), false);
  assert.equal(typeof H._test.initUI, "function");
  H._test.initUI(); H.configure({ context: () => context, navigate: (page, target) => nav.push([page, target]) });
  const inputRow = fold.querySelector('[data-hud-el-row="inputs"]'), box = inputRow.querySelector("input"), reason = inputRow.querySelector("[data-hud-reason]"), link = inputRow.querySelector("button");
  assert.equal(box.checked, true); assert.equal(box.getAttribute("aria-describedby"), reason.id); assert.match(reason.textContent, /Minimal/);
  assert.equal(link.closest("label"), null, "link activation cannot toggle the checkbox"); link.onclick(); assert.deepEqual(nav, [["display", "pm-hudprofile-sel"]]); assert.deepEqual(writes, []);
  context = { profile: "standard", tyreWear: false, state: "race" }; H.refreshVisibility();
  assert.equal(link.hidden, true); assert.equal(reason.textContent, "Enabled when live data is available");
  const strat = fold.querySelector('[data-hud-el-row="strat"]'); assert.match(strat.querySelector("[data-hud-reason]").textContent, /Requires tyre wear/); strat.querySelector("button").onclick(); assert.deepEqual(nav[1], ["race-settings", "rs-tyres-sel"]);
  context = { profile: "standard", tyreWear: true, state: "race" }; H.refreshVisibility(); assert.equal(strat.querySelector("button").hidden, true); assert.equal(box.checked, true); assert.deepEqual(writes, []);

  const detail = fold.querySelector("[data-hud-rel-full]");
  assert.equal(detail.checked, false);
  assert.equal(detail.disabled, false);
  assert.equal(H.compactRelative(), false, "the phone's non-Helmet cameras keep full detail");
  dom.body.setAttribute("data-helmet-cam", "");
  assert.equal(H.compactRelative(), true);
  detail.checked = true;
  detail.dispatchEvent({ type: "change" });
  assert.equal(H.compactRelative(), false);
  assert.equal(stored.hudElements.relDetail, "full");
  assert.equal(H.isOn("speed"), false, "changing detail preserves visibility overrides");
  const speed = fold.querySelector('[data-hud-el-row="speed"]');
  assert.equal(speed.querySelector("[data-hud-reason]").textContent, "Enable a separate readout if the wheel is hard to read");
  speed.querySelector("input").checked = true;
  speed.querySelector("input").dispatchEvent({ type: "change" });
  assert.equal(H.isOn("speed"), true, "a driver can enable a separate speed readout");
  assert.equal(stored.hudElements.relDetail, "full", "changing visibility preserves detail");
  detail.checked = false;
  detail.dispatchEvent({ type: "change" });
  assert.equal(H.compactRelative(), true);
  assert.equal(stored.hudElements.relDetail, undefined);
});

test("Show in hides a piece outside its sessions without touching its on/off preference", () => {
  const ctx = load();
  const H = ctx.HudElements;
  const hidden = () => (ctx.__body.dataset.hudHide || "").split(" ");
  assert.deepEqual([...H.SHOW_IN.map((m) => m[0])], ["all", "race", "no-tt", "tt"]);
  assert.equal(H.showIn("tower"), "all");
  assert.equal(H.showIn("mirror"), null, "MIRROR owns a render pass: not offered");
  assert.equal(H.showIn("flag"), null, "event-driven pieces are not offered");
  assert.equal(H.setShowIn("tower", "race"), true);
  assert.deepEqual({ ...ctx.__written.hudElements.modes }, { tower: "race" });
  // No session yet (title, menus): nothing is filtered.
  assert.ok(!hidden().includes("pos"));
  H.setSession("tt");
  for (const t of ["pos", "lap", "time", "best", "delta", "lastout"]) assert.ok(hidden().includes(t), t + " hidden in TT");
  assert.equal(H.isOn("pos"), true, "the preference stays ON");
  assert.equal(H.effective("pos").status, "hidden");
  assert.equal(H.effective("pos").text, "Hidden in this session by Show in (RACE ONLY)");
  H.setSession("race");
  assert.ok(!hidden().includes("pos"));
  // Map and gaps report through sessionShows (GameHud's hud-hide-* classes), never a data-hud-hide token.
  H.setShowIn("gaps", "no-tt");
  H.setSession("tt");
  assert.equal(H.sessionShows("gaps"), false);
  assert.ok(!hidden().includes("gaps"));
  assert.equal(H.sessionShows("gaps", "quali"), true);
  // Back to ALL drops the stored entry; an unknown key or piece is refused.
  H.setShowIn("tower", "all"); H.setShowIn("gaps", "all");
  assert.equal(ctx.__written.hudElements.modes, undefined);
  assert.equal(H.setShowIn("tower", "sometimes"), false);
  assert.equal(H.setShowIn("mirror", "race"), false);
});

test("leaving the track (setSession null) shows a RACE ONLY piece again in the menus", () => {
  const ctx = load();
  const H = ctx.HudElements;
  const hidden = () => (ctx.__body.dataset.hudHide || "").split(" ").filter(Boolean);
  H.setShowIn("tower", "race");
  H.setSession("tt");
  assert.equal(hidden().includes("pos"), true, "hidden through the time trial");
  H.setSession(null);   // game.js setState("menu")
  assert.deepEqual(["pos", "lap", "time", "best", "delta", "lastout"].filter((t) => hidden().includes(t)), [], "the tower is not filtered off track");
  assert.equal(H.sessionShows("tower"), true);
  assert.equal(H.effective("pos").text === "Hidden in this session by Show in (RACE ONLY)", false);
});

test("Show in survives an on/off edit and a reload, and ignores junk in the store", () => {
  const ctx = load({ hudElements: { modes: { ot: "no-tt", map: "tt", mirror: "race", tower: "bogus" } } });
  const H = ctx.HudElements;
  assert.equal(H.showIn("ot"), "no-tt");
  assert.equal(H.showIn("map"), "tt");
  assert.equal(H.showIn("tower"), "all");
  H.set("speed", false);
  assert.equal(ctx.__written.hudElements.modes.ot, "no-tt", "persist() carries the modes");
  H.setSession("tt");
  assert.equal(ctx.__body.dataset.hudHide, "speed rel strat inputs ot");
  assert.equal(H.sessionShows("map"), true);
  H.setSession("race");
  assert.equal(H.sessionShows("map"), false);
});

const PIECES = ["pos", "lap", "time", "best", "delta", "lastout", "sectors", "limits", "gear", "speed", "energy", "tyre", "ot", "aero", "bb", "damage", "rel", "strat", "inputs"];

function cssHidden(style, layout, tv, portrait, lifted) {
  const hidden = new Set();
  if (style === "minimal") for (const id of ["best", "energy", "ot", "aero", "bb", "sectors", "damage", "rel", "strat", "inputs"]) hidden.add(id);
  if (style === "broadcast") hidden.add("best");
  if (tv) {
    for (const id of ["gear", "ot", "energy", "limits"]) hidden.add(id);
    if (style !== "broadcast") hidden.add("sectors");
    for (const id of ["aero", "bb", "damage", "rel", "strat", "inputs"]) hidden.add(id);
    if (style === "broadcast" && (portrait || lifted)) { hidden.add("speed"); hidden.add("tyre"); }
  }
  if (layout === "timing" || layout === "compact") for (const id of ["energy", "ot", "aero", "bb", "tyre"]) hidden.add(id);
  if (layout === "driver" || layout === "compact") { hidden.add("sectors"); hidden.add("best"); }
  return hidden;
}

test("every piece a HUD style, LAYOUT or TV camera hides says so in the checklist, before any race has painted a class (#16319)", () => {
  const ALL_ON = { rel: "on", strat: "on", inputs: "on", speed: "on", gear: "on", energy: "on", ot: "on", aero: "on", bb: "on" };
  const DRIVING = { state: "race", tyreWear: true };
  const view = { innerWidth: 1280, innerHeight: 800, matchMedia: (q) => ({ matches: false }) };
  for (const hudProfile of ["standard", "minimal", "broadcast"]) {
    for (const hudMetricsLayout of ["auto", "full", "timing", "driver", "compact"]) {
      for (const tv of [false, true]) {
        const H = load({ hudProfile, hudMetricsLayout, hudElements: ALL_ON }, { window: view }).HudElements;
        const say = (id) => H.effective(id, { ...DRIVING, profile: hudProfile, broadcastCamera: tv });
        const want = cssHidden(hudProfile, hudMetricsLayout === "auto" ? "full" : hudMetricsLayout, tv, false, false);
        const got = PIECES.filter((id) => say(id).status === "hidden");
        assert.deepEqual(got.filter((id) => want.has(id)).sort(), [...want].filter((id) => PIECES.includes(id)).sort(),
          [hudProfile, hudMetricsLayout, tv ? "TV" : "chase"].join(" / ") + " missing hide");
        for (const id of PIECES) {
          if (want.has(id)) assert.equal(say(id).text.startsWith("Hidden by "), true, id + " " + say(id).text);
          else if (say(id).status === "hidden") assert.equal(want.has(id), true, id + " hidden without a CSS hide");
        }
      }
    }
  }
  const text = (stored, id) => load({ ...stored, hudElements: ALL_ON }, { window: view }).HudElements.effective(id, DRIVING).text;
  assert.equal(text({ hudMetricsLayout: "driver" }, "sectors"), "Hidden by Driver HUD layout");
  assert.equal(text({ hudMetricsLayout: "timing" }, "tyre"), "Hidden by Timing HUD layout, except during a pit call");
  assert.equal(text({ hudProfile: "broadcast" }, "best"), "Hidden by Broadcast HUD style");
  assert.equal(load({ hudMetricsLayout: "driver", hudElements: ALL_ON }, { window: view }).HudElements.effective("sectors", DRIVING).page, null);
});

test("BROADCAST on a TV camera hides SPEED and TYRES upright or once placed; the landscape strip keeps them (#16319)", () => {
  const say = (opts, profile = "broadcast") => ["speed", "tyre"].map((id) =>
    load({ hudProfile: profile, hudElements: { speed: "on", tyre: "on" } }, opts).HudElements.effective(id, { state: "race", tyreWear: true, broadcastCamera: true }).status);
  const view = (portrait) => ({ innerWidth: portrait ? 800 : 1280, innerHeight: portrait ? 1280 : 800, matchMedia: (q) => ({ matches: portrait && q === "(orientation: portrait)" }) });
  assert.deepEqual(say({ window: view(false) }), ["enabled", "enabled"]);
  assert.deepEqual(say({ window: view(true) }), ["hidden", "hidden"]);
  assert.deepEqual(say({ window: view(false), lifted: ["#hud-speed"] }), ["hidden", "enabled"]);
  assert.deepEqual(say({ window: view(true) }, "standard"), ["enabled", "enabled"]);
});

test("changing LAYOUT repaints the checklist at once (#16319)", () => {
  const ctx = load();
  let applied = 0;
  ctx.GameHud = { invalidateFit() { applied++; } };
  ctx.GameStore.store.set("hudMetricsLayout", "compact");
  assert.equal(applied, 1);
});
