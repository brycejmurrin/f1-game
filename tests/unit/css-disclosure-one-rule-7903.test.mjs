/* #7903 m1: one component rule hides the legacy <summary> marker; only three media-gated copies remain elsewhere. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const css = (f) => fs.readFileSync(path.join(ROOT, "css", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const count = (s) => (s.match(/::-webkit-details-marker\s*[,{]/g) || []).length;
const GATED = new Set(["experience.css", "garage-experience.css", "watch-transport.css"]);

test("details-marker rules: one block in dialogs.css, only the gated three elsewhere", () => {
  assert.equal((css("dialogs.css").match(/\{\s*display:\s*none;\s*\}/g) || []).length >= 1, true);
  assert.equal(count(css("dialogs.css")), 3);
  for (const f of fs.readdirSync(path.join(ROOT, "css")).filter((n) => n.endsWith(".css") && n !== "dialogs.css")) {
    const n = count(css(f));
    assert.equal(n, GATED.has(f) ? 1 : 0, `${f}: ${n} ::-webkit-details-marker rule(s)`);
  }
});
