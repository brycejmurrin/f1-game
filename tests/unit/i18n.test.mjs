/* i18n.test.mjs — lookup chain, placeholders, plurals, detection, pseudo-locale. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import * as espree from "espree";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { each } from "../../tools/check/vm-filename-lint.mjs";
import { guardSource } from "../../tools/check/i18n-lint.mjs";


function loadI18n(extra = {}) {
  const ctx = {
    URLSearchParams,
    console,
    localStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); },
      removeItem(k) { this._m.delete(k); },
      clear() { this._m.clear(); },
    },
    location: { search: "", href: "http://localhost/" },
    navigator: { languages: ["en-US"], language: "en-US" },
    document: {
      documentElement: { lang: "en", dir: "ltr", setAttribute() {} },
      addEventListener() {},
      querySelectorAll() { return []; },
    },
    fetch: async () => ({ ok: false, status: 404 }),
    ...extra,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  seedSaveMigrate(ctx);
  for (const f of [
    "js/data/settings-defaults.js",
    "js/core/store.js",
    "js/core/i18n-pseudo.js",
    "js/core/i18n.js",
    "js/core/dom-apply.js",
  ]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  vm.runInContext("globalThis.GameStore = GameStore;", ctx);
  return ctx;
}

beforeEach(() => {
  // each test gets a fresh load via loadI18n
});

test("lookup chain: catalogue, then English default, then key", () => {
  const { I18n } = loadI18n();
  I18n._resetForTest();
  I18n._installCatalog("de", { "probe.key": "Katalog" });
  assert.equal(I18n.t("probe.key", null, "Fallback"), "Katalog");
  I18n._installCatalog("de", {});
  assert.equal(I18n.t("probe.key", null, "Fallback"), "Fallback");
  assert.equal(I18n.t("missing.only", null, null), "missing.only");
});

test("placeholders fill {name} holes", () => {
  const { I18n } = loadI18n();
  I18n._resetForTest();
  assert.equal(
    I18n.t("greet", { name: "Apex" }, "Hello, {name}!"),
    "Hello, Apex!",
  );
});

test("English plural one/other", () => {
  const { I18n } = loadI18n();
  I18n._resetForTest();
  const msg = "{n, plural, one {# lap} other {# laps}}";
  assert.equal(I18n.t("laps", { n: 1 }, msg), "1 lap");
  assert.equal(I18n.t("laps", { n: 3 }, msg), "3 laps");
});

test("a plural message builds Intl.PluralRules once per language, not once per call (perf hunt 6)", () => {
  let built = 0;
  class CountingRules extends Intl.PluralRules { constructor(...a) { super(...a); built++; } }
  const CountingIntl = new Proxy(Intl, { get: (t, k) => (k === "PluralRules" ? CountingRules : t[k]) });
  const { I18n } = loadI18n({ Intl: CountingIntl });
  I18n._resetForTest();
  const msg = "{n, plural, one {# lap left} other {# laps left}}";
  const before = built;
  for (let i = 0; i < 100; i++) I18n.t("hud.tyre.lapsLeft", { n: i % 4 }, msg);   // the 10 Hz HUD tyre label, 10 s
  assert.equal(I18n.t("hud.tyre.lapsLeft", { n: 1 }, msg), "1 lap left", "the cached rules still pick one/other");
  assert.ok(built - before <= 1, `PluralRules constructions for 101 plural labels: ${built - before}`);
});

test("Russian plural categories resolve", () => {
  const { I18n } = loadI18n();
  I18n._resetForTest();
  I18n._installCatalog("ru", {});
  const msg = "{n, plural, one {# круг} few {# круга} many {# кругов} other {# кругов}}";
  assert.equal(I18n.t("laps", { n: 1 }, msg), "1 круг");
  assert.equal(I18n.t("laps", { n: 2 }, msg), "2 круга");
  assert.equal(I18n.t("laps", { n: 5 }, msg), "5 кругов");
  assert.deepEqual(new Set(I18n.pluralCategories("ru")), new Set(["one", "few", "many", "other"]));
});

test("Arabic plural categories resolve", () => {
  const { I18n } = loadI18n();
  I18n._resetForTest();
  I18n._installCatalog("ar", {});
  const msg = "{n, plural, zero {لا} one {واحد} two {اثنان} few {قليل} many {كثير} other {أخرى}}";
  assert.equal(I18n.t("n", { n: 0 }, msg), "لا");
  assert.equal(I18n.t("n", { n: 1 }, msg), "واحد");
  assert.ok(I18n.pluralCategories("ar").includes("few"));
});

test("detection order: query beats saved beats navigator", () => {
  const ctx = loadI18n({
    navigator: { languages: ["de-DE"], language: "de" },
  });
  const { I18n, GameStore } = ctx;
  I18n._resetForTest();
  vm.runInContext('globalThis.location = { search: "?lang=en-XA", href: "http://localhost/?lang=en-XA" };', ctx);
  GameStore.store.set("lang", "fr");
  assert.equal(vm.runInContext("I18n._detect()", ctx), "en-XA");
  vm.runInContext("I18n._resetForTest()", ctx);
  vm.runInContext('globalThis.location = { search: "", href: "http://localhost/" };', ctx);
  GameStore.store.set("lang", "fr");
  assert.equal(vm.runInContext("I18n._detect()", ctx), "fr");
});

test("en-XA pseudo expands the resolved string", () => {
  const { I18n } = loadI18n();
  I18n._resetForTest();
  I18n._installCatalog("en-XA", {});
  const out = I18n.t("settings.title", null, "SETTINGS");
  assert.notEqual(out, "SETTINGS");
  assert.ok(out.includes("["), "pseudo wraps in brackets");
  assert.ok(out.length > "SETTINGS".length);
});

test("en-XA pseudo keeps {holes} intact and leaks no NUL (#7513)", () => {
  const ctx = loadI18n();
  const P = vm.runInContext("I18nPseudo", ctx);
  for (const src of ["X{n} laps", "a{x}bcd", "{a}{b} and {c}"]) {
    const out = P.expand(src);
    assert.ok(!out.includes("\u0000"), `no NUL in ${JSON.stringify(out)}`);
    for (const hole of src.match(/\{[^}]+\}/g)) assert.ok(out.includes(hole), `${hole} survives in ${out}`);
  }
  assert.equal(P.expand("X{n} laps"), "[X{n} l~áps~]");
  // No-hole strings: byte-identical to the pre-fix output.
  assert.equal(P.expand("SETTINGS"), "[SÉT~TÍN~GS]");
  assert.equal(P.expand("Race start in progress"), "[Rác~é s~tár~t í~n p~róg~rés~s]");
  // A stray NUL in source text does not hang or vanish.
  assert.equal(P.expand("x\u0000y"), "[x\u0000y~]");
});

test("plain English does not fetch a locale file", async () => {
  let fetches = 0;
  const { I18n } = loadI18n({
    fetch: async (url) => {
      fetches += 1;
      if (String(url).includes("manifest.json")) {
        return { ok: true, status: 200, json: async () => ({ en: { name: "English", dir: "ltr", status: "reviewed", hash: "x", keys: 1 } }) };
      }
      throw new Error("unexpected " + url);
    },
  });
  I18n._resetForTest();
  fetches = 0;   // the load-time detect boot reads the manifest (#10716 C2); an explicit "en" boot fetches nothing
  await I18n.boot("en");
  assert.equal(fetches, 0, "English inline defaults — no locale fetch");
});

test("a superseded boot() does not mark the catalogue ready while the newer load is pending (#9461)", async () => {
  const release = {};
  const gates = { fr: new Promise((r) => { release.fr = r; }), de: new Promise((r) => { release.de = r; }) };
  const meta = { name: "L", dir: "ltr", status: "reviewed", hash: "", keys: 1 };
  const { I18n } = loadI18n({
    fetch: async (url) => {
      const u = String(url);
      if (u.includes("manifest")) return { ok: true, status: 200, json: async () => ({ fr: meta, de: meta, en: { ...meta, keys: 0 } }) };
      const lang = u.includes("/fr.json") ? "fr" : "de";
      await gates[lang];
      return { ok: true, status: 200, json: async () => ({ "probe.key": lang }) };
    },
  });
  I18n._resetForTest();
  let notified = 0;
  I18n.onChange(() => { notified += 1; });
  I18n.boot("fr");
  await new Promise((r) => setTimeout(r, 0));
  I18n.boot("de");
  let resolved = false;
  const ready = I18n.ready().then(() => { resolved = true; });
  release.fr();   // the superseded fr load finishes first; its boot() now follows the de load
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(resolved, false, "ready() must wait for the newer load, not the superseded one");
  assert.equal(notified, 0, "a superseded boot must not notify listeners");
  release.de();
  await ready;
  assert.deepEqual([resolved, notified, I18n.lang(), I18n.t("probe.key", null, "Default")], [true, 1, "de", "de"]);
});

test("I18nDom restores English defaults when set back to en (review F1)", () => {
  const attrs = new Map();
  const el = {
    textContent: "SETTINGS",
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    setAttribute(name, value) { attrs.set(name, String(value)); },
  };
  attrs.set("data-i18n", "settings.title");
  attrs.set("data-i18n-attr", "aria-label:settings.title");
  el.setAttribute("aria-label", "SETTINGS");
  const nodes = [el];
  const ctx = loadI18n({
    document: {
      documentElement: { lang: "en", dir: "ltr", setAttribute() {} },
      addEventListener() {},
      querySelectorAll(sel) {
        if (String(sel).includes("data-i18n")) return nodes;
        return [];
      },
    },
  });
  const { I18n, I18nDom } = ctx;
  I18n._resetForTest();
  I18n._installCatalog("de", { "settings.title": "EINSTELLUNGEN" });
  I18nDom.apply();
  assert.equal(el.textContent, "EINSTELLUNGEN");
  assert.equal(el.getAttribute("aria-label"), "EINSTELLUNGEN");
  assert.equal(el.getAttribute("data-i18n-default"), "SETTINGS");
  assert.equal(el.getAttribute("data-i18n-default-aria-label"), "SETTINGS");
  I18n._installCatalog("en", {});
  I18nDom.apply();
  assert.equal(el.textContent, "SETTINGS", "text restores from data-i18n-default");
  assert.equal(el.getAttribute("aria-label"), "SETTINGS", "attr restores from data-i18n-default-<attr>");
});

test("a superseded locale fetch cannot install its catalogue over a newer boot (hunt 2026-11-02)", async () => {
  let releaseFr;
  const gate = new Promise((r) => { releaseFr = r; });
  const { I18n } = loadI18n({
    fetch: async (url) => {
      if (String(url).includes("manifest")) return { ok: true, status: 200, json: async () => ({ fr: { name: "F", dir: "ltr", status: "reviewed", hash: "", keys: 1 }, en: { name: "E", dir: "ltr", status: "reviewed", hash: "", keys: 0 } }) };
      await gate;
      return { ok: true, status: 200, json: async () => ({ "probe.key": "Bonjour" }) };
    },
  });
  I18n._resetForTest();
  const fr = I18n.set("fr", { persist: false });
  await new Promise((r) => setTimeout(r, 0));
  await I18n.set("en", { persist: false });
  releaseFr();
  await fr;
  assert.deepEqual([I18n.lang(), I18n.t("probe.key", null, "Default")], ["en", "Default"]);
});

test("first visit: navigator detection waits for the manifest and picks a shipped locale (#10716 C2)", async () => {
  const meta = { name: "L", dir: "ltr", status: "reviewed", hash: "", keys: 1 };
  const { I18n } = loadI18n({
    navigator: { languages: ["de-DE"], language: "de-DE" },
    fetch: async (url) => {
      if (String(url).includes("manifest")) return { ok: true, status: 200, json: async () => ({ en: { ...meta, keys: 0 }, de: meta }) };
      return { ok: true, status: 200, json: async () => ({ "probe.key": "Hallo" }) };
    },
  });
  I18n._resetForTest();
  await I18n.ready();
  assert.deepEqual([I18n.lang(), I18n.t("probe.key", null, "Hello")], ["de", "Hallo"]);
});

test("an empty English default survives repeated non-en applies (#10716 C3)", () => {
  const attrs = new Map([["data-i18n", "probe.empty"]]);
  const el = {
    textContent: "",
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    setAttribute(name, value) { attrs.set(name, String(value)); },
  };
  const ctx = loadI18n({
    document: {
      documentElement: { lang: "en", dir: "ltr", setAttribute() {} },
      addEventListener() {},
      querySelectorAll(sel) { return String(sel).includes("data-i18n") ? [el] : []; },
    },
  });
  const { I18n, I18nDom } = ctx;
  I18n._resetForTest();
  I18n._installCatalog("de", { "probe.empty": "LEER" });
  I18nDom.apply();
  I18nDom.apply();
  assert.equal(el.getAttribute("data-i18n-default"), "", "the empty default is stored, not the translation");
  I18n._installCatalog("en", {});
  I18nDom.apply();
  assert.equal(el.textContent, "", "back to en renders the empty English default");
});

test("I18n.set does not persist a well-formed language the build does not ship", async () => {
  const ctx = loadI18n();
  const { I18n, GameStore } = ctx;
  I18n._resetForTest();
  GameStore.store.set("lang", "en");
  await I18n.set("xx-YY");
  assert.equal(GameStore.store.get("lang", null), "en");
  assert.equal(I18n.lang(), "en");
});

test("I18n.set runs I18nDom.apply exactly once (#10716 C6)", async () => {
  let passes = 0;   // each I18nDom.apply() is one full-document querySelectorAll
  const ctx = loadI18n({
    document: {
      documentElement: { lang: "en", dir: "ltr", setAttribute() {} },
      addEventListener() {},
      querySelectorAll(sel) { if (String(sel).includes("data-i18n")) passes += 1; return []; },
    },
  });
  const { I18n } = ctx;
  I18n._resetForTest();
  vm.runInContext("I18n.onChange(() => I18nDom.apply());", ctx);   // the listener dom-apply.js wires at load
  passes = 0;
  assert.equal(await I18n.set("en-XA", { persist: false }), "en-XA");
  assert.equal(passes, 1);
});

test("a var value that reads like a placeholder is not filled twice (#11548 X3-10)", () => {
  const { I18n } = loadI18n();
  I18n._resetForTest();
  assert.equal(I18n.t("k", { name: "{x}", x: "BAD" }, "Hi {name}"), "Hi {x}");
  const msg = "{name}: {n, plural, one {# lap by {name}} other {# laps by {name}}}";
  assert.equal(I18n.t("k", { n: 2, name: "{x}", x: "BAD" }, msg), "{x}: 2 laps by {x}");
  assert.equal(I18n.t("k", { n: 1, name: "#", x: "BAD" }, msg), "#: 1 lap by #");
});

test("a non-numeric plural anchor never renders NaN (#11548 X3-10)", () => {
  const { I18n } = loadI18n();
  I18n._resetForTest();
  const msg = "{n, plural, one {# lap} other {# laps}}";
  const out = I18n.t("laps", { n: "many" }, msg);
  assert.equal(out, "many laps", "the raw anchor stands in for #, not NaN");
});

test("a locale body of JSON null leaves t() on the English default (#11548 X3-4)", async () => {
  for (const body of [null, ["x"], "str"]) {
    const { I18n } = loadI18n({
      fetch: async (url) => {
        if (String(url).includes("manifest")) return { ok: true, status: 200, json: async () => ({ en: { name: "E", dir: "ltr", status: "reviewed", hash: "", keys: 0 }, fr: { name: "F", dir: "ltr", status: "reviewed", hash: "", keys: 1 } }) };
        return { ok: true, status: 200, json: async () => body };
      },
    });
    I18n._resetForTest();
    await I18n.set("fr", { persist: false });
    assert.equal(I18n.t("probe.key", null, "Hello"), "Hello", JSON.stringify(body));
    assert.equal(I18n.raw("probe.key"), null);
  }
});

test("single-pass fill keeps literal # outside plurals, {#} in a form, and null vars (#11548 review)", () => {
  const { I18n } = loadI18n();
  I18n._resetForTest();
  assert.equal(I18n.t("k", { a: 1 }, "# {a}"), "# 1");
  assert.equal(I18n.t("k", { n: 2 }, "{n, plural, other {{#} x}}"), "{2} x");
  assert.equal(I18n.t("k", null, "Hi {x} #"), "Hi {x} #");
});

test("a failed locale fetch reverts <html> to lang=en, never English under rtl (#11948 D2)", async () => {
  const ctx = loadI18n({
    fetch: async (url) => {
      if (String(url).includes("manifest")) return { ok: true, status: 200, json: async () => ({ ar: { name: "A", dir: "rtl", status: "reviewed", hash: "", keys: 1 }, en: { name: "E", dir: "ltr", status: "reviewed", hash: "", keys: 0 } }) };
      throw new Error("offline");
    },
  });
  const { I18n } = ctx;
  I18n._resetForTest();
  await I18n.set("ar", { persist: false });
  assert.equal(ctx.document.documentElement.lang, "en");
  assert.notEqual(ctx.document.documentElement.dir, "rtl");
  assert.equal(I18n.lang(), "en");
});

test("an empty translation pool falls back without losing other menu labels", async () => {
  const menu = { "title.career": [], "settings.title": "EINSTELLUNGEN", "radio.eng.attack": ["ANGRIFF"] };
  const { I18n } = loadI18n({
    fetch: async (url) => ({
      ok: true, json: async () => url === "locales/manifest.json" ? { en: {}, de: {} } : menu,
    }),
  });
  await I18n.ready();
  await I18n.set("de", { persist: false });
  assert.equal(I18n.t("title.career", null, "CAREER MODES"), "CAREER MODES");
  assert.equal(I18n.t("title.career"), "title.career");
  assert.equal(I18n.t("settings.title", null, "SETTINGS"), "EINSTELLUNGEN");
  assert.equal(I18n.t("radio.eng.attack"), "ANGRIFF");
  assert.deepEqual(I18n.raw("title.career"), []);
});

// #16222 row 9: three UI files wrote English straight to the screen. guardSource sees the DOM sinks; the words these files
// hand to their own small builders (button(), say(), G.announce()) reach the screen too, so those arguments count as well.
const UI_BUILDERS = new Set(["action", "button", "node", "say", "announce", "reopen"]);
for (const rel of ["js/ui/learn-door.js", "js/ui/platform-session.js", "js/ui/screen-arranger.js"]) {
  test(`${rel} sends its words through I18n.t (#16222)`, () => {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.deepEqual(guardSource(text, rel).sites.map((s) => `${s.line}: ${s.snippet}`), []);
    const words = (n) => !n ? [] : n.type === "Literal" ? (/^[A-Z][A-Za-z]{2,}|[A-Za-z]{2,} [A-Za-z]/.test(String(n.value)) ? [n.value] : [])
      : n.type === "TemplateLiteral" ? n.quasis.map((q) => q.value.cooked).filter((q) => /[A-Za-z]{3,}/.test(q))
      : n.type === "BinaryExpression" || n.type === "LogicalExpression" ? [...words(n.left), ...words(n.right)]
      : n.type === "ConditionalExpression" ? [...words(n.consequent), ...words(n.alternate)] : [];   // an I18n.t call stops here
    const bare = [];
    each(espree.parse(text, { ecmaVersion: 2022, loc: true, range: true }), (n) => {
      if (n.type !== "CallExpression") return;
      const name = n.callee.type === "Identifier" ? n.callee.name : n.callee.property?.name;
      if (UI_BUILDERS.has(name)) for (const a of n.arguments) bare.push(...words(a).map((w) => `${n.loc.start.line}: ${name}(${w})`));
    });
    assert.deepEqual(bare, []);
  });
}

test("LEARN's lessons are worded in the language that is active when the door opens (#16222)", () => {
  const ctx = loadI18n();
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/dom.js"), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/dom.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/learn-door.js"), "utf8") + ";globalThis.LearnDoor = LearnDoor;", ctx, { filename: absSrc("js/ui/learn-door.js") });
  ctx.I18n._resetForTest();
  ctx.I18n._installCatalog("de", { "learn.lesson.aero.title": "Aero-Labor", "learn.title": "LERNEN" });
  const dom = makeDom();
  Object.assign(ctx, { document: dom.document, TopModal: { wire() {} }, addEventListener() {} });
  ctx.LearnDoor.open({ dataset: {} });
  assert.equal(dom.byId("learn-title").textContent, "LERNEN");
  assert.match(dom.byId("learn-open-aero").textContent, /^AERO-LABOR…/);
  assert.match(dom.byId("learn-open-chassis").textContent, /^CHASSIS X-RAY…/, "a missing key keeps its English");
});
