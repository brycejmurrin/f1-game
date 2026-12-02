// #7927 row 23 — TrackBuildClient.enabled / cold, and the prefs bag that holds them.
// Run: node --test tests/unit/build-client-prefs.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const src = readFileSync(new URL("../../js/track/build-client.js", import.meta.url), "utf8");

function boot({ storage, worker = true, cores = 4, search = "", getItemThrow = false, coresThrow = false } = {}) {
  const store = new Map();
  if (storage != null) store.set("apex26.buildWorker", storage);
  const sandbox = {
    console, URL, URLSearchParams, Promise,
    localStorage: {
      getItem: (k) => {
        if (getItemThrow) throw new Error("denied");
        return store.has(k) ? store.get(k) : null;
      },
      setItem: (k, v) => store.set(k, v),
    },
    location: { href: "https://example.test/index.html", search },
    document: {
      readyState: "complete", getElementById: () => null, querySelectorAll: () => [],
      addEventListener() {},
    },
    navigator: coresThrow
      ? { get hardwareConcurrency() { throw new Error("cores"); } }
      : { hardwareConcurrency: cores },
    Log: { warn() {}, info() {} },
    setTimeout: () => 1, clearTimeout() {}, requestIdleCallback: () => 1,
    ApexRoster: { TRACK_VM: ["fixture.js"], TRACK_WORKER_EXTRA: [] },
  };
  if (worker) sandbox.Worker = class { postMessage() {} terminate() {} };
  const ctx = vm.createContext(sandbox);
  ctx.window = ctx;
  vm.runInContext(src, ctx, { filename: absSrc("js/track/build-client.js") });
  return ctx.TrackBuildClient;
}

const ENABLED = [
  { storage: "1", worker: true, cores: 1, on: true, why: "stored on beats a single core" },
  { storage: "1", worker: false, cores: 1, on: true, why: "stored on beats a missing Worker" },
  { storage: "0", worker: true, cores: 8, on: false, why: "stored off beats spare cores" },
  { storage: "0", worker: false, cores: 8, on: false, why: "stored off with no Worker" },
  { worker: false, cores: 8, on: false, why: "unset and no Worker stays off" },
  { worker: true, cores: 1, on: false, why: "unset on one core stays off" },
  { worker: true, cores: 2, on: true, why: "unset with a spare core is on" },
  { worker: true, cores: 4, on: true, why: "unset with several cores is on" },
  { worker: true, cores: undefined, on: true, why: "a missing core count counts as two" },
  { worker: true, cores: 4, getItemThrow: true, on: true, why: "storage throw falls through to the core default" },
  { worker: true, coresThrow: true, on: true, why: "a core-count throw still defaults on" },
  { worker: false, coresThrow: true, on: false, why: "no Worker stays off even if cores throw" },
];

test("enabled() table: storage × Worker × cores", () => {
  for (const row of ENABLED) assert.equal(boot(row).enabled(), row.on, row.why);
});

test("cold() and use() follow the lab flag and enabled()", () => {
  const off = boot({ storage: "1" });
  assert.equal(off.cold(), false, "no lab: cold is off");
  assert.equal(off.use(false), false, "menu prep stays paced");
  assert.equal(off.use(true), true, "an in-session switch still posts");
  assert.equal(off.cold(true), true);
  assert.equal(off.use(false), true, "cold(true) posts the first build too");
  assert.equal(off.cold(false), false);
  assert.equal(off.use(false), false);

  const lab = boot({ storage: "1", search: "?lab=postSubmit,coldBuild" });
  assert.equal(lab.cold(), true, "?lab=coldBuild turns it on beside other labs");

  const blocked = boot({ storage: "0", search: "?lab=coldBuild" });
  assert.equal(blocked.cold(), false, "stored off wins over the lab");
  assert.equal(blocked.cold(true), false, "cold(true) cannot outvote stored off");
  assert.equal(blocked.use(true), true, "an in-session switch still asks, and build() checks enabled");
  assert.equal(blocked.use(false), false);
});

test("set() writes the key enabled() reads, and prefs is that same API", () => {
  const c = boot({ cores: 4 });
  assert.equal(c.enabled(), true, "unset multi-core default");
  c.set(false);
  assert.equal(c.enabled(), false);
  c.set(true);
  assert.equal(c.enabled(), true);
  assert.equal(c.prefs.enabled, c.enabled);
  assert.equal(c.prefs.set, c.set);
  assert.equal(c.prefs.cold, c.cold);
  assert.equal(c.prefs.use, c.use);
});
