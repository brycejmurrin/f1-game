/* save-link-16340.test.mjs — every "save this file to the device" wrapper, on the web and the native route:
 * the link it clicks, how long the file stays alive, what it returns, and that a failed or cancelled native
 * save never opens a link and never reads as saved.
 * Run: node --test tests/unit/save-link-16340.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";

const read = (f) => readFileSync(join(ROOT, f), "utf8");

/** The source of one function: from `head` to the line that closes it at the same indent. */
function slice(file, head) {
  const src = read(file), at = src.indexOf(head);
  assert.ok(at >= 0, file + " still declares " + head);
  const indent = src.slice(src.lastIndexOf("\n", at) + 1, at).match(/^ */)[0];
  const end = src.indexOf("\n" + indent + "}", at);
  return src.slice(at, end) + "\n}";
}
/** That function, live in `ctx`. */
function lift(ctx, file, head) {
  const name = head.match(/function (\w+)/)[1];
  vm.runInContext(slice(file, head) + "\n;globalThis.__fn = " + name + ";", ctx, { filename: absSrc(file) });
  return ctx.__fn;
}
const blob = () => new Blob(["{}"]);
const rejects = { fail: "throws", cancel: "throws" };

// ms: how long the saved file stays readable after the click. ok: the resolved value.
// fail / cancel: "throws" for a rejection, else what the player is told.
const ROWS = [
  { file: "js/race/driving-coach.js", ms: 1000, name: "apex26-driving-trace.json", ok: undefined,
    fail: "TRACE EXPORT FAILED", cancel: "TRACE EXPORT CANCELLED",
    load(ctx) {
      Object.assign(ctx, { traceExporting: false, PhysicsConsts: { REVISION: "t" }, traceRows: () => [], feedback: () => null,
        lapTracker: { report: () => null }, insights: { journal() {}, forecast() {}, summary() {} },
        G: { records: { config: () => ({}) }, cars: [], announce: (m) => ctx.said.push(m) } });
      const run = lift(ctx, this.file, "async function downloadTrace()");
      return () => run();
    } },
  { file: "js/editor/designer.js", ms: 2000, name: "f.json", ok: true, ...rejects,
    load(ctx) { const run = lift(ctx, this.file, "async function saveFile("); return () => run(blob(), "f.json"); } },
  { file: "js/data/tab-utils.js", ms: 4000, name: "f.json", ok: undefined, ...rejects,
    load(ctx) { const run = lift(ctx, this.file, "async function saveBlob("); return () => run(blob(), "f.json"); } },
  { file: "js/career/save-file.js", ms: 10000, name: "f.json", ok: { ok: true, name: "f.json" }, ...rejects,
    load(ctx) { ctx.SAVE_INDENT = 2; const run = lift(ctx, this.file, "async function download("); return () => run({}, "f.json"); } },
  { file: "js/career/career-planning-ui.js", ms: 10000, name: "f.json", ok: undefined, fail: "EXPORT FAILED — f.json was not saved", cancel: undefined,
    load(ctx) { const run = lift(ctx, this.file, "function download("); return () => run("{}", "f.json"); } },
  { file: "js/ui/results-sheet.js", ms: 10000, name: "lap.json", ok: undefined, done: "DOWNLOADED", fail: "DOWNLOAD FAILED", cancel: "CANCELLED",
    load(ctx) {
      const src = read(this.file);
      withI18n(ctx);
      ctx.download = { disabled: false, set textContent(v) { if (v !== "SAVING…") ctx.said.push(v); } };
      Object.assign(ctx, { shareGhost: {}, shareOpts: {}, GhostShare: { fileExport: () => ({ ok: true, text: "{}", name: "lap.json" }) } });
      const code = src.slice(src.indexOf("const tr ="), src.indexOf("const trN =")) + slice(this.file, "download.onclick = async");
      vm.runInContext(code, ctx, { filename: absSrc(this.file) });
      return () => ctx.download.onclick();
    } },
  { file: "js/ui/photo-library.js", ms: 30000, name: "f.json", ok: undefined, ...rejects,
    load(ctx) { const run = lift(ctx, this.file, "async function download("); return () => run(blob(), "f.json"); } },
  { file: "js/share/share-card.js", ms: 30000, name: "f.json", ok: "saved", fail: "throws", cancel: { returns: "cancelled" },
    load(ctx) {
      vm.runInContext(read(this.file), ctx, { filename: absSrc(this.file) });
      const card = vm.runInContext("ShareCard", ctx);
      return () => card.download(blob(), "f.json");
    } },
];

function boot(row, native) {
  const clicks = [], timers = [], revoked = [], said = [], body = new Set();
  const ctx = vm.createContext({ Blob, said, Log: { info() {}, warn() {} },
    URL: { createObjectURL: () => "blob:f", revokeObjectURL: (u) => revoked.push(u) },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    document: {
      body: { appendChild: (a) => (body.add(a), a) },
      createElement: (tag) => {
        if (tag === "div") return { style: {}, setAttribute() {}, remove() {}, set textContent(v) { said.push(v); } };   // reportFailure's message
        assert.equal(tag, "a");
        const a = { click: () => clicks.push({ href: a.href, name: a.download, attached: body.has(a) }), remove: () => body.delete(a) };
        return a;
      },
    } });
  seedNativeDownload(ctx, native && { viable: () => true, saveBlob: native });
  return { save: row.load(ctx), clicks, timers, revoked, said, body };
}
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

for (const row of ROWS) {
  test(`${row.file}: the web route clicks one attached link and keeps the file ${row.ms} ms`, async () => {
    const h = boot(row);
    assert.deepEqual(plain(await h.save()), row.ok);
    assert.deepEqual(h.clicks, [{ href: "blob:f", name: row.name, attached: true }]);
    assert.equal(h.body.size, 0, "the link leaves the page");
    assert.deepEqual(h.timers.map((t) => t.ms), [row.ms]);
    assert.deepEqual(h.revoked, [], "the file is not released at the click");
    h.timers[0].f();
    assert.deepEqual(h.revoked, ["blob:f"]);
    assert.deepEqual(h.said, row.done ? [row.done] : []);
  });

  test(`${row.file}: the native route saves once and opens no link`, async () => {
    const names = [];
    const h = boot(row, async (_blob, name) => { names.push(name); });
    assert.deepEqual(plain(await h.save()), row.ok);
    assert.deepEqual(names, [row.name]);
    assert.deepEqual([h.clicks, h.timers], [[], []]);
    assert.deepEqual(h.said, row.done ? [row.done] : []);
  });

  for (const how of ["fail", "cancel"]) {
    test(`${row.file}: a native ${how} opens no link and never reads as saved`, async () => {
      const err = new Error(how === "cancel" ? "Share canceled" : "disk full"), want = row[how];
      const h = boot(row, async () => { throw err; });
      if (want === "throws") await assert.rejects(async () => h.save(), (e) => e === err);
      else assert.equal(await h.save(), want && want.returns);
      await new Promise(setImmediate);
      assert.deepEqual(h.clicks, []);
      assert.deepEqual(h.said, typeof want === "string" && want !== "throws" ? [want] : []);
    });
  }
}
