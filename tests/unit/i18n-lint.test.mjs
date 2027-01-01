/* i18n-lint.test.mjs — tools/check/i18n-lint.mjs contribution lint + migrated-file guard.
 *
 * Fixture locales under tests/fixtures/i18n/: valid, missing-key (unknown + absent),
 * bad-placeholder, wrong-plural. The ship tree (locales/) must stay clean, and
 * --guard must pass on every file and #id tests/data/i18n-migrated.json lists.
 *
 * Run: node --test tests/unit/i18n-lint.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import {
  extractPlaceholders,
  extractPluralForms,
  pluralCategoriesFor,
  lintLocalePair,
  lintLocalesDir,
  guardSource,
  guardMigrated,
  run,
  htmlSectionById,
  bareHtmlText,
  MIGRATED,
  ALLOWLIST,
} from "../../tools/check/i18n-lint.mjs";
import {
  extractMessageCalls,
  jsCallSiteDefaults,
  readStringLiteral,
  deadLocaleKeys,
  generate,
  stale,
  write,
  localeRow,
} from "../../tools/gen/gen-locales.mjs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const FIX = path.join(ROOT, "tests/fixtures/i18n");

test("extractPlaceholders sees named holes and plural anchors", () => {
  assert.deepEqual(extractPlaceholders("P{pos}. NICE"), ["pos"]);
  assert.deepEqual(
    extractPlaceholders("{n, plural, one {# lap} other {# laps}}"),
    ["n"],
  );
  // ICU-lite forbids nested select; placeholders beside a plural stay visible.
  assert.deepEqual(
    extractPlaceholders("{driver} — {n, plural, one {# lap} other {# laps}}"),
    ["driver", "n"],
  );
});

test("pluralCategoriesFor matches CLDR via Intl", () => {
  assert.deepEqual(new Set(pluralCategoriesFor("en")), new Set(["one", "other"]));
  assert.deepEqual(new Set(pluralCategoriesFor("ru")), new Set(["one", "few", "many", "other"]));
  assert.ok(pluralCategoriesFor("ar").includes("few"));
});

test("fixture valid: clean", () => {
  const r = lintLocalesDir(path.join(FIX, "valid"), { root: ROOT, allow: { keep: [], identical: [], unknown: [] } });
  assert.deepEqual(r.errors, [], r.errors.map((e) => e.msg).join("; "));
  assert.ok(r.languages.includes("de"));
});

test("fixture missing-key: unknown key fails; absent English key warns", () => {
  const r = lintLocalesDir(path.join(FIX, "missing-key"), { root: ROOT, allow: { keep: [], identical: [], unknown: [] } });
  const unknown = r.errors.filter((e) => e.code === "unknown-key");
  assert.equal(unknown.length, 1, "invented key must fail");
  assert.equal(unknown[0].key, "menu.invented");
  const missing = r.warnings.filter((e) => e.code === "missing-key");
  assert.ok(missing.some((w) => w.key === "menu.play"), "absent en key is a warning");
  assert.ok(r.errors.length >= 1);
});

test("fixture bad-placeholder: placeholder set mismatch fails", () => {
  const r = lintLocalesDir(path.join(FIX, "bad-placeholder"), { root: ROOT, allow: { keep: [], identical: [], unknown: [] } });
  const ph = r.errors.filter((e) => e.code === "placeholders");
  assert.ok(ph.length >= 2, `expected placeholder failures, got ${JSON.stringify(r.errors)}`);
  assert.ok(ph.some((e) => e.key === "radio.overtake"));
  assert.ok(ph.some((e) => e.key === "greet"));
});

test("fixture wrong-plural: Russian without few/many fails", () => {
  const r = lintLocalesDir(path.join(FIX, "wrong-plural"), { root: ROOT, allow: { keep: [], identical: [], unknown: [] } });
  const cats = r.errors.filter((e) => e.code === "plural-category");
  assert.ok(cats.some((e) => e.missing === "few"), JSON.stringify(cats));
  assert.ok(cats.some((e) => e.missing === "many"), JSON.stringify(cats));
});

test("the formerly dynamic hud.rel gap and results.medal keys reach en.json (#12436 M1)", () => {
  const en = JSON.parse(generate(ROOT)["locales/en.json"]);
  const want = {
    "hud.rel.gap.ahead": "{s} seconds ahead", "hud.rel.gap.behind": "{s} seconds behind",
    "hud.rel.over99.ahead": "over 99 seconds ahead", "hud.rel.over99.behind": "over 99 seconds behind",
    "results.medal.platinum": "PLATINUM", "results.medal.gold": "GOLD",
    "results.medal.silver": "SILVER", "results.medal.bronze": "BRONZE",
  };
  for (const [k, v] of Object.entries(want)) assert.equal(en[k], v, k);
});

test("pool-slots compares each variant with en's same-index variant (#12436 M2)", () => {
  // en's own pools mix placeholder sets (radio.eng.attack): a faithful translation must pass.
  const en = { "radio.x": ["{gap} TO {ahead}", "WITHIN A SECOND OF {ahead}", "{ahead} IS {gap} AHEAD"] };
  const mirror = { "radio.x": ["{gap} BIS {ahead}", "UNTER EINER SEKUNDE ZU {ahead}", "{ahead} IST {gap} VORN"] };
  const ok = lintLocalePair(en, mirror, "de");
  assert.deepEqual(ok.errors.filter((e) => e.code === "pool-slots"), []);
  // A variant that drops a placeholder its en variant has still fails, naming the index.
  const dropped = { "radio.x": ["{gap} BIS {ahead}", "UNTER EINER SEKUNDE ZU {ahead}", "{ahead} IST VORN"] };
  const bad = lintLocalePair(en, dropped, "de").errors.filter((e) => e.code === "pool-slots");
  assert.equal(bad.length, 1, JSON.stringify(bad));
  assert.equal(bad[0].msg.split(": ").pop(), "radio.x[2]");
  // A variant past en's length must match one of en's variant sets.
  const extra = { "radio.x": [...mirror["radio.x"], "{ahead} NAH", "{gap} ALLEIN"] };
  const ex = lintLocalePair(en, extra, "de").errors.filter((e) => e.code === "pool-slots");
  assert.equal(ex.length, 1, JSON.stringify(ex));
  assert.equal(ex[0].msg.split(": ").pop(), "radio.x[4]");
  // The shipped en.json mirrored as a locale raises no pool-slots error.
  const enShip = JSON.parse(fs.readFileSync(path.join(ROOT, "locales/en.json"), "utf8"));
  assert.deepEqual(lintLocalePair(enShip, enShip, "de").errors.filter((e) => e.code === "pool-slots"), []);
});

test("lintLocalePair rejects identical-to-English unless keep/allowlisted", () => {
  const en = { "a.b": "Hello" };
  const bad = lintLocalePair(en, { "a.b": "Hello" }, "de");
  assert.ok(bad.errors.some((e) => e.code === "identical"));
  const ok = lintLocalePair(en, { "a.b": "Hello" }, "de", { allow: { keep: ["a.b"] } });
  assert.ok(!ok.errors.some((e) => e.code === "identical"));
});

test("extractPluralForms parses ICU-lite bodies", () => {
  const p = extractPluralForms("{n, plural, one {# lap} other {# laps}}");
  assert.equal(p.anchor, "n");
  assert.equal(p.forms.one, "# lap");
  assert.equal(p.forms.other, "# laps");
});

test("guardSource flags literal textContent / aria / Dom.el, skips I18n.t", () => {
  assert.equal(guardSource(`el.textContent = "Hi";`, "f.js").sites.length, 0, "2 letters under threshold");
  assert.equal(guardSource(`el.textContent = "SETTINGS";`, "f.js").sites.length, 1);
  assert.equal(guardSource(`el.textContent = I18n.t("k", null, "SETTINGS");`, "f.js").sites.length, 0);
  assert.equal(
    guardSource(`el.setAttribute("aria-label", "Close panel");`, "f.js").sites.length,
    1,
  );
  assert.equal(
    guardSource(`el.setAttribute("aria-label", I18n.t("k", null, "Close panel"));`, "f.js").sites.length,
    0,
  );
  assert.equal(guardSource(`Dom.el("span", null, "Hello world");`, "f.js").sites.length, 1);
  assert.equal(guardSource(`Dom.el("span", null, I18n.t("k", null, "Hello"));`, "f.js").sites.length, 0);
  assert.equal(guardSource(`el.textContent = name;`, "f.js").sites.length, 0, "dynamic is not a literal site");
});

test("#12435 M1: guardSource flags textContent set by ??=, ||= and &&=", () => {
  assert.equal(guardSource(`el.textContent ||= "Text";`, "f.js").sites.length, 1);
  assert.equal(guardSource(`el.textContent ??= "SETTINGS"; el.textContent &&= "SETTINGS";`, "f.js").sites.length, 2);
  assert.equal(guardSource(`el.textContent ||= I18n.t("k", null, "Text");`, "f.js").sites.length, 0);
});

test("guardMigrated on the ship tree is clean (every listed file and #id)", () => {
  const a = guardMigrated(ROOT);
  assert.deepEqual(a.unaudited, []);
  assert.deepEqual(a.stale, []);
  assert.deepEqual(a.parseErrors, []);
  assert.ok(Array.isArray(readMigratedFiles()));
  function readMigratedFiles() {
    return JSON.parse(fs.readFileSync(path.join(ROOT, MIGRATED), "utf8")).files;
  }
});

test("ship locales/ pass i18n-lint (English-only baseline)", () => {
  const r = lintLocalesDir("locales", { root: ROOT });
  assert.deepEqual(r.errors, [], r.errors.map((e) => e.msg).join("; "));
});

test("CLI run --dir fixtures and --guard exit codes", () => {
  assert.equal(run(["--dir", "tests/fixtures/i18n/valid"], ROOT).exitCode, 0);
  assert.equal(run(["--dir", "tests/fixtures/i18n/bad-placeholder"], ROOT).exitCode, 1);
  assert.equal(run(["--dir", "tests/fixtures/i18n/wrong-plural"], ROOT).exitCode, 1);
  assert.equal(run(["--dir", "tests/fixtures/i18n/missing-key"], ROOT).exitCode, 1);
  assert.equal(run(["--guard"], ROOT).exitCode, 0);
});

test("allowlist file exists and is reviewed-shape (no silent hide)", () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, ALLOWLIST), "utf8"));
  assert.ok(Array.isArray(doc.keep));
  assert.ok(Array.isArray(doc.identical));
  assert.ok(Array.isArray(doc.unknown));
  assert.equal(typeof doc.sites, "object");
  // Ship tree has no non-en locales yet — lists stay empty on purpose.
  assert.equal(doc.keep.length + doc.identical.length + doc.unknown.length, 0);
});

test("gen-locales write() leaves up-to-date files untouched (#7886 m1: a second gen keeps mtimes)", (t) => {
  if (stale(ROOT).length) return t.skip("locale files are stale in this tree; the --check gate reports that");
  const rels = Object.keys(generate(ROOT));
  const before = rels.map((rel) => fs.statSync(path.join(ROOT, rel)).mtimeMs);
  const states = write(ROOT);
  assert.deepEqual(Object.values(states), rels.map(() => "fresh"));
  assert.deepEqual(rels.map((rel) => fs.statSync(path.join(ROOT, rel)).mtimeMs), before);
});

test("gen-locales extractMessageCalls keeps tr/hT and comma-heavy I18n.t defaults", () => {
  assert.deepEqual(readStringLiteral(`"a\\"b"`, 0), { value: 'a"b', end: 6 });
  const src = `
    I18n.t("hud.damage.label", { parts: out.length ? out.join(", ") : I18n.t("hud.damage.none", null, "none") }, "Car damage: {parts}");
    tr("results.stints.label", { stints: description }, "Tyre stints: {stints}");
    hT("hud.brakeBias", { pct: bb.slice(3) }, "Brake bias {pct} front");
    I18n.t("hud.tyre.lapsLeft", { n }, "about {n, plural, one {# lap} other {# laps}} left");
    I18n.t("hud.inputs." + dirKey, null, dirKey);
  `;
  const got = extractMessageCalls(src);
  assert.equal(got.get("hud.damage.label"), "Car damage: {parts}");
  assert.equal(got.get("hud.damage.none"), "none");
  assert.equal(got.get("results.stints.label"), "Tyre stints: {stints}");
  assert.equal(got.get("hud.brakeBias"), "Brake bias {pct} front");
  assert.equal(got.get("hud.tyre.lapsLeft"), "about {n, plural, one {# lap} other {# laps}} left");
  assert.equal(got.has("hud.inputs."), false, "dynamic key concat is skipped");
});

test("ship locales/en.json has no dead keys and includes remaining hud aria keys", () => {
  assert.deepEqual(deadLocaleKeys(ROOT), [], "hand-edited keys not produced by generate()");
  const want = JSON.parse(generate(ROOT)["locales/en.json"]);
  const have = JSON.parse(fs.readFileSync(path.join(ROOT, "locales/en.json"), "utf8"));
  for (const k of Object.keys(want)) assert.deepEqual(have[k], want[k], k);
  for (const k of [
    "hud.brakeBias",
    "hud.overtake.active",
    "hud.overtake.caution",
    "hud.overtake.lowGrip",
    "hud.overtake.openingLap",
    "hud.overtake.waitingLeader",
    "hud.overtake.unavailable",
    "hud.overtake.ready",
    "hud.overtake.earned",
    "hud.overtake.pending",
    "hud.aero.autoStraight",
    "hud.aero.auto",
    "hud.aero.none",
    "hud.aero.straight",
    // #8334 rows 3, 4, 7, 8: names that were missing or invisible to the catalog.
    "hud.aero.inZone",
    "hud.aero.zoneAhead",
    "hud.aero.corner",
    "hud.overtake.restart",
    "hud.inputs.left",
    "hud.inputs.right",
    "hud.inputs.centre",
    "settings.a11y.title",
    "settings.a11y.motion",
    "settings.a11y.focus",
    "settings.a11y.cbCues",
    "settings.a11y.holdThrottle",
    "settings.a11y.holdLookback",
  ]) {
    assert.equal(typeof have[k], "string", k);
  }
});

// #10917 G205: gen-locales decodes JS escapes, takes the default only from a top-level argument,
// and recomputes a translated locale's manifest hash/keys from its file.
test("gen-locales readStringLiteral decodes JS escapes", () => {
  const lit = (src) => readStringLiteral(src, 0).value;
  assert.equal(lit(String.raw`"a\nb"`), "a\nb");
  assert.equal(lit(String.raw`"x\u2014y"`), "x\u2014y");
  assert.equal(lit(String.raw`"\u{1F3C1} \x41\t'\\"`), "\u{1F3C1} A\t'\\");
  assert.equal(lit(String.raw`'it\'s'`), "it's");
});

test("gen-locales extractMessageCalls never takes a string inside a vars object as the default", () => {
  const got = extractMessageCalls(`
    I18n.t("hud.unitOnly", { unit: "km" });
    I18n.t("hud.withDefault", { unit: "km", list: ["a", "b"] }, "Speed in {unit}");
  `);
  assert.equal(got.has("hud.unitOnly"), false, "no top-level English default, so no en.json entry");
  assert.equal(got.get("hud.withDefault"), "Speed in {unit}");
});

test("gen-locales localeRow recomputes a translated locale's hash and key count", () => {
  const tmp = mkTmpDir("apex-locale-row-");
  try {
    fs.mkdirSync(path.join(tmp, "locales"));
    const text = JSON.stringify({ _meta: "x", "a.b": "Bonjour", "c.d": "Salut" }, null, 2) + "\n";
    fs.writeFileSync(path.join(tmp, "locales", "fr.json"), text);
    const prev = { name: "Français", dir: "ltr", status: "draft", hash: "deadbeef", keys: 1 };
    const row = localeRow(tmp, "fr", prev);
    assert.equal(row.hash, createHash("sha256").update(text).digest("hex").slice(0, 8));
    assert.equal(row.keys, 2, "translation keys, not the _meta row");
    assert.equal(row.name, "Français");
    assert.deepEqual(localeRow(tmp, "de", prev), prev, "a row whose file is absent is kept as-is");
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// #10917 G206: the lint reads plurals with the runtime's own parser, so nested placeholders and a
// category written without a space parse the same in both.
function runtimeI18n() {
  const ctx = vm.createContext({ Intl });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/i18n.js"), "utf8") + ";globalThis.I18n=I18n", ctx,
    { filename: path.join(ROOT, "js/core/i18n.js") });
  return ctx.I18n;
}

test("plural parse: lint and runtime agree on nested {name} and one{…} without a space", () => {
  const I18n = runtimeI18n();
  const nested = "{n, plural, one {# lap for {who}} other {# laps for {who}}}";
  const tight = "{n, plural, one{# lap} other{# laps}}";
  I18n._installCatalog("en", { nested, tight });
  assert.equal(I18n.t("nested", { n: 2, who: "Max" }), "2 laps for Max");
  assert.equal(I18n.t("nested", { n: 1, who: "Max" }), "1 lap for Max");
  assert.equal(I18n.t("tight", { n: 1 }), "1 lap");
  assert.equal(I18n.t("tight", { n: 3 }), "3 laps");
  assert.deepEqual({ ...extractPluralForms(nested).forms }, { one: "# lap for {who}", other: "# laps for {who}" });
  assert.deepEqual(extractPlaceholders(nested), ["n", "who"]);
  assert.deepEqual({ ...extractPluralForms(tight).forms }, { one: "# lap", other: "# laps" });
  assert.equal(extractPluralForms("{n, plural, one {# lap}"), null, "an unterminated plural is not a plural");
});

test("htmlSectionById returns the whole element, past nested closing tags", () => {
  const html = '<div data-id="sec">no</div><div id="sec"><p>Kept</p><div><span>inner</span></div>Bare tail</div><p>after</p>';
  const chunk = htmlSectionById(html, "sec");
  assert.equal(chunk, "<p>Kept</p><div><span>inner</span></div>Bare tail",
    "the whole inner HTML, past the first nested </…>, up to the element's own close");
  assert.equal(htmlSectionById(html, "absent"), null);
});

test("gen-locales: two call sites giving one key different English defaults fail, naming both files (#11446)", () => {
  const tmp = mkTmpDir("apex-locale-conflict-");
  const A = ["js", "ui", "a.js"].join("/"), B = ["js", "ui", "b.js"].join("/");
  fs.mkdirSync(path.join(tmp, "js", "ui"), { recursive: true });
  fs.writeFileSync(path.join(tmp, A), 'I18n.t("menu.go", "GO");\n');
  fs.writeFileSync(path.join(tmp, B), 'I18n.t("menu.go", "START");\n');
  assert.throws(() => jsCallSiteDefaults(tmp), (e) => {
    assert.deepEqual(e.conflicts, [{ key: "menu.go", first: { value: "GO", file: A }, second: { value: "START", file: B } }]);
    assert.ok(e.message.includes(A) && e.message.includes(B), "the error names both files");
    return true;
  });
  // The same default twice is no conflict.
  fs.writeFileSync(path.join(tmp, B), 'I18n.t("menu.go", "GO");\n');
  assert.deepEqual(jsCallSiteDefaults(tmp).get("menu.go"), { value: "GO", file: A });
});

test("gen-locales: the live js/ tree has no conflicting English defaults", () => {
  assert.ok(jsCallSiteDefaults(ROOT).size > 0);
});

test("guardSource flags the four other text properties (#15408 m1)", () => {
  for (const prop of ["title", "ariaLabel", "placeholder", "innerText"]) {
    const [site, ...rest] = guardSource(`el.${prop} = "Close panel";`, "f.js").sites;
    assert.equal(rest.length, 0);
    assert.equal(site.sink, prop);
    assert.equal(site.key, `f.js::${prop}::"Close panel"`);
    assert.equal(guardSource(`el.${prop} = I18n.t("k", null, "Close panel");`, "f.js").sites.length, 0);
  }
  assert.equal(guardSource(`el.title = "Needs " + n + " cr more";`, "f.js").sites.length, 1, "a composed string is a literal too");
  assert.equal(guardSource(`el.title = text;`, "f.js").sites.length, 0);
});

test("bareHtmlText: own label, closed neighbours, ancestors and attribute-only keys (#15408 m1)", () => {
  assert.deepEqual(bareHtmlText('<h2 id="x" data-i18n="k">SETTINGS</h2>', "x"), []);
  assert.deepEqual(bareHtmlText('<h2 id="x">SETTINGS</h2>', "x"), ["SETTINGS"]);
  assert.deepEqual(bareHtmlText('<div id="x"><button data-i18n="k">GO</button><h3>Plain heading</h3></div>', "x"), ["Plain heading"],
    "a translated button that already closed does not excuse the heading after it");
  assert.deepEqual(bareHtmlText('<div id="x"><p data-i18n="k">Kept <b>inner</b> tail</p></div>', "x"), []);
  assert.deepEqual(bareHtmlText('<button id="x" data-i18n-attr="title:k">Plain label</button>', "x"), ["Plain label"]);
  assert.deepEqual(bareHtmlText('<div id="x"><!-- a note --><br><input title="a > b">&nbsp;OK</div>', "x"), [], "comments, void tags, entities");
  assert.equal(bareHtmlText("<p>x</p>", "absent"), null);
});

test("--guard exits 1 for every listed label that loses data-i18n or its id (#15408 m1)", (t) => {
  const tmp = mkTmpDir("apex-i18n-guard-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { html } = JSON.parse(fs.readFileSync(path.join(ROOT, MIGRATED), "utf8"));
  const page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  fs.mkdirSync(path.join(tmp, path.dirname(MIGRATED)), { recursive: true });
  fs.writeFileSync(path.join(tmp, MIGRATED), JSON.stringify({ files: [], html, allow: {} }));
  const exit = (src) => { fs.writeFileSync(path.join(tmp, "index.html"), src); return run(["--guard", "--json"], tmp).exitCode; };
  t.mock.method(console, "log", () => {});
  assert.ok(html.length > 0);
  assert.equal(exit(page), 0);
  for (const sel of html) {
    const tag = new RegExp(`<[^>]*\\sid="${sel.slice(1)}"[^>]*>`).exec(page)[0];
    assert.equal(exit(page.replace(tag, tag.replace(/\sdata-i18n="[^"]*"/, ""))), 1, `${sel} without data-i18n`);
    assert.equal(exit(page.replace(tag, tag.replace(sel.slice(1), "renamed"))), 1, `${sel} renamed away`);
  }
});

test("gen-locales generate(root) reads radio pools from root rather than repo ROOT", (t) => {
  const tmp = mkTmpDir("apex-gen-locales-radio-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const radioDir = path.join(tmp, "js/race");
  fs.mkdirSync(radioDir, { recursive: true });
  fs.writeFileSync(path.join(radioDir, "radio-lines.js"), 'const RadioLines = { POOLS: { testPool: ["Box now"] }, WHY: { testWhy: "Safety car" } };\n');
  const en = JSON.parse(generate(tmp)["locales/en.json"]);
  assert.deepEqual(en["radio.testPool"], ["Box now"]);
  assert.equal(en["radio.why.testWhy"], "Safety car");
  assert.deepEqual(Object.keys(en).filter((k) => k.startsWith("radio.")), ["radio.testPool", "radio.why.testWhy"], "must not leak radio pools from repo ROOT");
});
