// Load the real-race trio in order: the script builder, the cache, then the tab.
// trace-store.js first: the cache takes its IndexedDB connection from DataTraceStore.
// Load script and fetch before the tab; the tab destructures them at eval time.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "./abs-src.mjs";
import { ROOT } from "./root.mjs";

export const REAL_RACE_FILES = [
  "js/data/trace-store.js",
  "js/data/tab-utils.js",
  "js/data/real-race-script.js",
  "js/data/real-race-fetch.js",
  "js/data/real-race-tab.js",
];

export function evalRealRace(ctx, extra = "") {
  for (const f of REAL_RACE_FILES) {
    const code = fs.readFileSync(path.join(ROOT, f), "utf8") + (f.endsWith("real-race-tab.js") ? extra : "");
    vm.runInContext(code, ctx, { filename: absSrc(f) });
  }
}
