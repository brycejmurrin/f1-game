/* Save-recovery download buttons: native path first, blob URL kept alive 10 s (iOS Safari share sheet).
 * Run: node --test tests/unit/career-planning-ui-download.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";

const SRC = "js/career/career-planning-ui.js";

function run(native) {
  const timers = [], revoked = [], saved = [], clicks = [];
  const planning = { protection: () => ({ missing: [] }), comparison: () => ({ rawLocal: "{}", rawStored: "{}", localSummary: null, storedSummary: null }) };
  const ctx = vm.createContext({ Blob, console, Career: { planning: () => planning, conflicted: () => false },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL: (u) => revoked.push(u) },
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    document: { createElement: () => ({ click: () => clicks.push(1), remove() {} }), body: { appendChild() {} } } });
  if (native) ctx.NativeDownload = { viable: () => true, saveBlob: (b, n) => { saved.push(n); return Promise.resolve(); } };
  seedNativeDownload(ctx);
  vm.runInContext(readFileSync(join(ROOT, SRC), "utf8") + "\n;globalThis.__UI = CareerPlanningUI;", ctx, { filename: absSrc(SRC) });
  const buttons = [];
  const el = (t, c, text) => { const n = { text, children: [], appendChild(x) { this.children.push(x); return x; } }; if (t === "button") buttons.push(n); return n; };
  ctx.__UI.append({ left: el("div"), el, row: () => {}, rebuild() {} });
  return { buttons, timers, revoked, saved, clicks };
}

test("web path revokes the blob URL no earlier than 10 s", () => {
  const r = run(false);
  r.buttons[0].onclick();
  assert.equal(r.clicks.length, 1);
  assert.deepEqual(r.timers.map((t) => t.ms), [10000]);
  assert.equal(r.revoked.length, 0);
  r.timers[0].fn();
  assert.equal(r.revoked.length, 1);
});

test("native path is used when viable", () => {
  const r = run(true);
  r.buttons[0].onclick();
  assert.deepEqual(r.saved, ["apex26-career-local.json"]);
  assert.equal(r.clicks.length, 0);
});

// #11282 H1: Reload / Adopt swap the save, which can move the round. The hub must re-enter through
// onReload (career-ui passes G.openCareer, which re-runs selectCareer), never a bare rebuild.
function conflictRun({ protection = false, adopt = () => true, onReload = true } = {}) {
  const log = [];
  let data = { round: 3 };
  const planning = { protection: () => (protection ? { missing: ["x"] } : null), adopt,
    comparison: () => ({ rawLocal: "{}", rawStored: null, localSummary: null, storedSummary: null }) };
  const Career = { planning: () => planning, conflicted: () => true, data: () => data,
    load(...args) { log.push(["load", args.length]); data = { round: 7 }; } };
  const ctx = vm.createContext({ Blob, console, Career });
  vm.runInContext(readFileSync(join(ROOT, SRC), "utf8") + "\n;globalThis.__UI = CareerPlanningUI;", ctx, { filename: absSrc(SRC) });
  const buttons = [];
  const el = (t, c, text) => { const n = { text, textContent: text, children: [], appendChild(x) { this.children.push(x); return x; } }; if (t === "button") buttons.push(n); return n; };
  const deps = { left: el("div"), el, row: () => {}, rebuild: () => log.push(["rebuild"]) };
  if (onReload) deps.onReload = () => log.push(["onReload", Career.data().round]);
  ctx.__UI.append(deps);
  const find = (label) => buttons.find((b) => String(b.text).startsWith(label));
  return { log, find };
}

test("Reload stored save re-enters the career on the swapped save, not a bare rebuild", () => {
  const r = conflictRun();
  r.find("Reload stored save").onclick();
  assert.deepEqual(r.log, [["load", 0], ["onReload", 7]]);
});

test("Adopt available calendar re-enters the career after a confirmed adoption", () => {
  const r = conflictRun({ protection: true });
  const b = r.find("Adopt available calendar");
  b.onclick();               // arms
  assert.deepEqual(r.log, []);
  b.onclick();               // confirms
  assert.deepEqual(r.log, [["onReload", 3]]);
});

test("without onReload the hub still repaints (older callers)", () => {
  const r = conflictRun({ onReload: false });
  r.find("Reload stored save").onclick();
  assert.deepEqual(r.log, [["load", 0], ["rebuild"]]);
});

// #16309: a failed native backup must say so; a cancelled share sheet must not. Real native-download.js, fake plugins.
async function nativeFail(err) {
  const alerts = [], warns = [];
  const planning = { protection: () => ({ missing: [] }), comparison: () => ({ rawLocal: "{}", rawStored: "{}", localSummary: null, storedSummary: null }) };
  const node = () => ({ style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, remove() {} });
  const plugins = { Filesystem: { writeFile: async () => ({ uri: "file:///x" }) }, Share: { share: async () => { throw err; } } };
  const ctx = vm.createContext({ Blob, console, btoa, setTimeout: () => 0,
    Log: { info() {}, warn: (_c, m) => warns.push(m) },
    Native: { isNative: true, platform: () => "ios", plugins: () => plugins },
    Career: { planning: () => planning, conflicted: () => false },
    document: { addEventListener() {}, createElement: node, body: { appendChild: (n) => alerts.push(n) } } });
  for (const f of ["js/core/native-download.js", SRC]) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const buttons = [];
  const el = (t, c, text) => { const n = { text, appendChild(x) { return x; } }; if (t === "button") buttons.push(n); return n; };
  vm.runInContext("CareerPlanningUI", ctx).append({ left: el("div"), el, row: () => {}, rebuild() {} });
  const out = [];
  for (const b of buttons.slice(0, 2)) { b.onclick(); for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); out.push(alerts.splice(0).map((n) => [n.attrs.role, n.textContent])); }
  return { out, warns };
}

test("#16309: a failed native backup shows EXPORT FAILED", async () => {
  const r = await nativeFail(new Error("disk full"));
  assert.deepEqual(r.out, [[["alert", "EXPORT FAILED — apex26-career-local.json was not saved"]], [["alert", "EXPORT FAILED — apex26-career-stored.json was not saved"]]]);
  assert.equal(r.warns[0], "native download failed: disk full");
});

test("#16309: a cancelled share sheet stays quiet", async () => {
  assert.deepEqual((await nativeFail(new Error("Share canceled"))).out, [[], []]);
});

test("#16317: the save-conflict card separates thousands", () => {
  const sum = (money) => ({ year: 2026, team: "haas", round: 1, money, rep: 1, results: 1 });
  const planning = { protection: () => null, comparison: () => ({ rawLocal: "{}", rawStored: null, localSummary: sum(12345), storedSummary: null }) };
  const ctx = vm.createContext({ I18n: i18nStub(), Career: { planning: () => planning, conflicted: () => true } }), said = [];
  vm.runInContext(readFileSync(join(ROOT, SRC), "utf8"), ctx, { filename: absSrc(SRC) });
  const el = (t, c, text) => { said.push(text); return { appendChild() {} }; };
  vm.runInContext("CareerPlanningUI", ctx).append({ left: el("div"), el, row: () => {}, rebuild() {} });
  assert.ok(said.some((t) => /^This tab: .* 12,345 cr /.test(t)), said.join("|"));
});
