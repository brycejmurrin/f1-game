// #7918 m9: index.html's boot trail keeps the boot stage, the first boot error and the first
// missing eager global in sessionStorage across the scriptRetry reload; UpdateCheck.bootReport
// turns it into the Settings diagnostics line (js/ui/platform-session.js #pm-boot-diag).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";
import { absSrc } from "../helpers/abs-src.mjs";

const html = await readFile(new URL("../../index.html", import.meta.url), "utf8");
const catcher = html.split("<script>").map((c) => c.split("</script>")[0])
  .find((c) => c.includes("ON-SCREEN ERROR CATCHER"));

// One page load against a shared sessionStorage; returns its listeners and window.
function boot(store, { observer = true } = {}) {
  const listeners = {}, docListeners = {};
  let markCb = null;
  // Resource errors do not bubble: only a capture-phase window listener sees a failed <script>.
  const win = { addEventListener: (t, fn, capture) => { (listeners[t] ||= []).push({ fn, capture: capture === true }); } };
  const ctx = vm.createContext({
    window: win,
    document: {
      querySelector: () => ({ content: "7" }),
      getElementById: () => null,
      createElement: () => ({ style: {}, textContent: "", onclick: null }),
      body: { appendChild() {} }, documentElement: { appendChild() {} },
      addEventListener: (t, fn) => { (docListeners[t] ||= []).push(fn); },
    },
    navigator: { onLine: true },
    location: { origin: "https://x.test", reload() {} },
    sessionStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    fetch: () => new Promise(() => {}),
    ...(observer ? { PerformanceObserver: class { constructor(cb) { markCb = cb; } observe() {} } } : {}),
  });
  vm.runInContext(catcher, ctx, { filename: absSrc("index.html") });
  return {
    win,
    fire: (t, ev) => { for (const l of listeners[t] || []) if (!(ev && ev.target) || l.capture) l.fn(ev); },
    dcl: () => { for (const fn of docListeners.DOMContentLoaded || []) fn(); },
    mark: (name) => markCb && markCb({ getEntries: () => [{ name }] }),
  };
}

const uc = await readFile(new URL("../../js/ui/update-check.js", import.meta.url), "utf8");
const UpdateCheck = vm.runInNewContext(uc + "\nUpdateCheck;", {}, { filename: absSrc("js/ui/update-check.js") });

test("a shell tag that fails keeps stage, first error and missing global across the retry reload", () => {
  const store = {};
  const a = boot(store);
  assert.equal(a.win.__apexBoot.stage, "shell");
  a.fire("error", { target: { tagName: "SCRIPT", src: "https://x.test/js/data/season-cal.js?v=1", dataset: {} } });
  a.fire("error", { message: "Uncaught ReferenceError: SeasonCal is not defined", error: new ReferenceError("SeasonCal is not defined") });
  assert.equal(store["apex26.scriptRetry"], "1", "the one-shot retry is armed");
  const first = a.win.__apexBoot.first;
  assert.equal(first.stage, "shell");
  assert.equal(first.kind, "script");
  assert.equal(first.msg, "Module failed to load: https://x.test/js/data/season-cal.js?v=1");
  assert.equal(a.win.__apexBoot.missing, "SeasonCal");
  // The guard reloads; the next boot reads the trail back and clears the key.
  const b = boot(store);
  assert.equal(b.win.__apexBoot.prev.missing, "SeasonCal");
  assert.equal(b.win.__apexBoot.prev.first.kind, "script");
  assert.equal(b.win.__apexBoot.first, null);
  assert.equal(store["apex26.bootTrail"], undefined);
  const line = UpdateCheck.bootReport(b.win.__apexBoot);
  assert.equal(line, "Previous boot (before an automatic retry): stopped at loading scripts, first error (script) "
    + "Module failed to load: https://x.test/js/data/season-cal.js?v=1. Missing global: SeasonCal.");
});

test("Safari's wording names the missing global; stages only advance and close at title", () => {
  const a = boot({});
  a.mark("backend:bound");
  a.dcl();
  assert.equal(a.win.__apexBoot.stage, "backend", "DOMContentLoaded after backend:bound does not step back");
  a.fire("error", { message: "Can't find variable: DriveTune", error: new ReferenceError("Can't find variable: DriveTune") });
  assert.equal(a.win.__apexBoot.missing, "DriveTune");
  assert.equal(a.win.__apexBoot.first.stage, "backend");
  a.fire("load", {});
  a.mark("title:shown");
  assert.equal(a.win.__apexBoot.stage, "title");
  assert.equal(a.win.__apexBoot.done, true);
  a.fire("error", { message: "Later is not defined", error: new ReferenceError("Later is not defined") });
  assert.equal(a.win.__apexBoot.missing, "DriveTune", "an error after the title is not a boot error");
  assert.equal(UpdateCheck.bootReport(a.win.__apexBoot),
    "This boot: stopped at renderer bound, first error (error) Can't find variable: DriveTune. Missing global: DriveTune.");
});

test("a clean boot reports nothing, and no PerformanceObserver still reaches load", () => {
  const store = {};
  const a = boot(store, { observer: false });
  a.dcl(); a.fire("load", {});
  assert.equal(a.win.__apexBoot.stage, "load");
  assert.equal(UpdateCheck.bootReport(a.win.__apexBoot), "");
  assert.equal(UpdateCheck.bootReport(null), "");
  assert.equal(store["apex26.bootTrail"], undefined);
  // A lazy inject failure degrades gracefully and is not a boot error.
  a.fire("error", { target: { tagName: "SCRIPT", src: "https://x.test/js/circuits/monaco.js", dataset: { apexLazy: "1" } } });
  assert.equal(a.win.__apexBoot.first, null);
});

test("a caught pre-title error then a manual reload is a previous boot, not an automatic retry", () => {
  const store = {};
  const a = boot(store);
  a.fire("error", { message: "boom", error: new Error("boom") });
  assert.equal(store["apex26.scriptRetry"], undefined, "no retry was armed");
  const b = boot(store);
  assert.equal(b.win.__apexBoot.prev.retry, false);
  assert.equal(UpdateCheck.bootReport(b.win.__apexBoot), "Previous boot: stopped at loading scripts, first error (error) boom.");
});
