/* PhotoStudio.text and PhotoStudio.shareCancelled (#7923 m21).
 * The capture body keeps no local copy: both are read from the stub at call time.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import vm from "node:vm";
import { ROOT, read } from "../helpers/root.mjs";

const stubPath = "js/ui/photo-studio.js";
const bodyPath = "js/ui/photo-studio-ui.js";
const asVar = (rel) => read(rel).replace(/^const (PhotoStudio|PhotoStudioBody)\b/m, "var $1");

function loadStub(extra = {}) {
  const ctx = vm.createContext({ ...extra });
  vm.runInContext(asVar(stubPath), ctx, { filename: path.join(ROOT, stubPath) });
  return ctx;
}

// null, control characters, over 80, a custom max; NativeDownload absent / isCancelled true / false.
const TABLE = [
  { label: "text null", run: (ps) => ps.text(null), want: "" },
  { label: "text control characters", run: (ps) => ps.text("a\nb\x00c\x7f"), want: "a b c" },
  { label: "text over 80", run: (ps) => ps.text("z".repeat(81)), want: "z".repeat(80) },
  { label: "text custom max", run: (ps) => ps.text("hello world", 5), want: "hello" },
  { label: "shareCancelled NativeDownload absent", want: false },
  { label: "shareCancelled isCancelled true", native: (e, err) => e === err, want: true },
  { label: "shareCancelled isCancelled false", native: () => false, want: false },
];

test("table: PhotoStudio.text and PhotoStudio.shareCancelled", () => {
  const err = new Error("sheet");
  for (const row of TABLE) {
    const extra = row.native ? { NativeDownload: { isCancelled: (e) => row.native(e, err) } } : {};
    const ps = loadStub(extra).PhotoStudio;
    const got = row.run ? row.run(ps) : ps.shareCancelled(err);
    assert.equal(got, row.want, row.label);
  }
});

test("photo-studio-ui.js declares neither text nor shareCancelled", () => {
  const src = read(bodyPath);
  const declares = (name) => new RegExp(String.raw`(?:const|let|var|function)\s+${name}\b|(?:const|let|var)\s*\{[^}]*\b${name}\b`).test(src);
  assert.equal(declares("text"), false, nameOf(src, "text"));
  assert.equal(declares("shareCancelled"), false, nameOf(src, "shareCancelled"));
});

function nameOf(src, name) {
  const line = src.split("\n").find((l) => new RegExp(String.raw`\b${name}\b`).test(l) && /(?:const|let|var|function)\s/.test(l));
  return line ? line.trim() : name;
}

test("PhotoStudioBody evaluates before PhotoStudio exists and reads shareCancelled at call time", () => {
  const ctx = vm.createContext({});
  assert.doesNotThrow(() => vm.runInContext(asVar(bodyPath), ctx, { filename: path.join(ROOT, bodyPath) }));
  vm.runInContext(asVar(stubPath), ctx, { filename: path.join(ROOT, stubPath) });
  const err = new Error("sheet");
  assert.equal(ctx.PhotoStudioBody.shareCancelled(err), false);
  ctx.NativeDownload = { isCancelled: (e) => e === err };
  assert.equal(ctx.PhotoStudioBody.shareCancelled(err), true);
  assert.equal(ctx.PhotoStudio.shareCancelled(err), true);
});
