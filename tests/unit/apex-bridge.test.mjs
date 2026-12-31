/* ApexBridge (js/agent/apex-bridge.js): the phone bridge over one GitHub issue answers only the repo OWNER's apex-cmd
   comments made after its own hello, only from its command and __apex allowlists (no eval, saves, career or net), and
   never sends without the device token. VM with a fake fetch; no network. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";

const SRC = fs.readFileSync(new URL("../../js/agent/apex-bridge.js", import.meta.url), "utf8");
const BRIDGE_LINK_SRC = fs.readFileSync(new URL("../../js/agent/bridge-link.js", import.meta.url), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));
const HELLO_AT = "2026-10-30T20:00:00Z";

// A fake api.github.com issue thread: GET lists `thread`, POST appends a comment and echoes it.
function fakeGitHub(thread = []) {
  const calls = [];
  let etag = 0;
  const fetch = async (url, opts) => {
    calls.push({ url, opts });
    const json = (status, body, headers = {}) => ({
      status, ok: status < 300, json: async () => body, headers: { get: (k) => headers[k.toLowerCase()] || null },
    });
    if (opts.headers.Authorization !== "Bearer tok") return json(401, {});
    if (opts.method === "POST") {
      const c = { id: 1000 + thread.length, created_at: thread.length ? "2026-10-30T20:00:09Z" : HELLO_AT,
        author_association: "OWNER", body: JSON.parse(opts.body).body };
      thread.push(c);
      etag++;
      return json(201, c);
    }
    if (opts.headers["If-None-Match"] === "e" + etag) return json(304, null);
    return json(200, thread.slice(), { etag: "e" + etag });
  };
  return { fetch, calls, thread, bump: () => etag++ };
}

function load({ search = "?apex=1&bridge=42", tok = "", apex = {}, gh = fakeGitHub(), extra = {}, store = new Map() } = {}) {
  if (tok) store.set("apex26.bridgeToken", tok);
  const ctx = vm.createContext({
    window: { __apex: apex, devicePixelRatio: 3, innerWidth: 844, innerHeight: 390 },
    location: { search, href: "https://brycejmurrin.github.io/f1-game/" + search, reload() {} },
    navigator: { userAgent: "test", gpu: {} },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    performance: { now: () => 0 },
    // A test that passes the real setTimeout gets its handles (objects) cleared, so a command ceiling never pins the
    // process (#11369); the fake timers' numeric ids are ignored as before.
    setTimeout: () => 0, clearTimeout: (id) => { if (id && typeof id === "object") clearTimeout(id); },
    fetch: gh.fetch,
    Log: { info() {} },
    Object, Array, JSON, Math, Number, String, Set, Promise, Error, Date, encodeURIComponent,
    ...extra,
  });
  loadDom(ctx);
  ensureM4(ctx);
  vm.runInContext(BRIDGE_LINK_SRC, ctx, { filename: absSrc("js/agent/bridge-link.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/agent/apex-bridge.js") });
  return { api: vm.runInContext("ApexBridge", ctx), gh, store, ctx };
}
const flush = () => new Promise((r) => setImmediate(r));
const cmd = (id, obj, extra = {}) => ({
  id, created_at: "2026-10-30T20:00:05Z", author_association: "OWNER", body: "go\n```apex-cmd\n" + JSON.stringify(obj) + "\n```", ...extra,
});

test("needs ?bridge=<issue> and a device token before touching the network", async () => {
  assert.equal(load({ search: "?apex=1" }).api.boot(), false);
  const noTok = load();
  await flush();
  assert.equal(noTok.gh.calls.length, 0);
  assert.equal(noTok.api.active(), false);
  assert.equal(noTok.api.issueOf("?bridge=7&apex=1"), 7);
  assert.equal(noTok.api.issueOf("?bridge=x"), 0);
});

test("with a token it posts one hello carrying the device facts", async () => {
  const b = load({ tok: "tok" });
  await flush();
  assert.equal(b.api.active(), true);
  const hello = b.gh.thread[0];
  assert.equal(hello.body.split("\n")[0], "```apex-result");
  const body = JSON.parse(hello.body.replace(/```apex-result\n|\n```/g, ""));
  assert.equal(body.hello, true);
  assert.equal(body.facts.gpu, true);
  assert.equal(b.gh.calls[0].url, "https://api.github.com/repos/brycejmurrin/f1-game/issues/42/comments");
});

test("pickCommands: owner only, after the cutoff, not seen, fenced JSON", () => {
  const { api } = load({ search: "" });
  const seen = new Set([3]);
  const picked = api.pickCommands([
    cmd(1, { cmd: "ping" }),
    cmd(2, { cmd: "ping" }, { author_association: "NONE" }),
    cmd(3, { cmd: "ping" }),
    cmd(4, { cmd: "ping" }, { created_at: "2026-10-30T19:59:59Z" }),
    { id: 5, created_at: "2026-10-30T20:00:06Z", author_association: "OWNER", body: "```apex-result\n{}\n```" },
    { id: 6, created_at: "2026-10-30T20:00:07Z", author_association: "OWNER", body: "```apex-cmd\n{not json\n```" },
  ], HELLO_AT, seen);
  assert.deepEqual(plain(picked.map((p) => p.id)), [1, 6]);
  assert.equal(picked[1].msg.cmd, null);
});

test("a poll runs the owner's command once and answers with its comment id", async () => {
  const gh = fakeGitHub();
  const b = load({ tok: "tok", gh, apex: { perf: (o) => ({ fps: 60, o }) } });
  await flush();
  gh.thread.push(cmd(77, { cmd: "call", args: { method: "perf", args: [1] } }));
  gh.thread.push(cmd(78, { cmd: "call", args: { method: "perf" } }, { author_association: "CONTRIBUTOR" }));
  gh.bump();
  assert.equal(await b.api.pollOnce(), 1);
  await b.api.drain();
  const reply = JSON.parse(gh.thread.at(-1).body.replace(/```apex-result\n|\n```/g, ""));
  assert.equal(reply.re, 77);
  assert.equal(reply.ok, true);
  assert.deepEqual(reply.value, { fps: 60, o: 1 });
  // Unchanged thread: the conditional request comes back 304 and nothing reruns.
  assert.equal(await b.api.pollOnce(), 0);
  const last = gh.calls.at(-1);
  assert.ok(last.opts.headers["If-None-Match"]);
  assert.equal(new URL(last.url).searchParams.get("since"), "2026-10-30T20:00:05Z", "the window moved up to the newest comment read");
  assert.equal(await b.api.pollOnce(), 0, "the boundary command comes back (since is inclusive) and is not rerun");
  assert.equal(gh.thread.filter((c) => c.body.includes('"re":77')).length, 1, "answered exactly once");
});

// A thread like GitHub's: oldest first, `since` (inclusive, on updated_at) and per_page honoured.
function pagedGitHub() {
  const thread = [];
  const calls = [];
  let n = 0;
  const at = (s) => new Date(Date.parse(HELLO_AT) + s * 1000).toISOString().replace(".000Z", "Z");
  const fetch = async (url, opts) => {
    calls.push({ url, opts });
    const json = (status, body) => ({ status, ok: status < 300, json: async () => body, headers: { get: () => null } });
    if (opts.method === "POST") {
      const c = { id: 5000 + thread.length, created_at: at(n), updated_at: at(n++), author_association: "OWNER", body: JSON.parse(opts.body).body };
      thread.push(c);
      return json(201, c);
    }
    const q = new URL(url).searchParams;
    const since = q.get("since");
    return json(200, thread.filter((c) => c.updated_at >= since).slice(0, +q.get("per_page")));
  };
  const add = (c) => { const t = at(n++); thread.push({ created_at: t, updated_at: t, author_association: "OWNER", ...c }); };
  return { fetch, calls, thread, add };
}

test("a command past the first page of 100 is served, and the poll window moves past what it read", async () => {
  const gh = pagedGitHub();
  const b = load({ tok: "tok", gh, apex: {} });
  await flush();
  for (let i = 0; i < 120; i++) gh.add({ id: 100 + i, body: "chatter " + i, author_association: "NONE" });
  gh.add({ id: 999, body: "```apex-cmd\n" + JSON.stringify({ cmd: "ping" }) + "\n```" });
  let served = 0;
  for (let i = 0; i < 4 && !served; i++) served += await b.api.pollOnce();
  assert.equal(served, 1, "the command on page 2 was never served");
  assert.equal(gh.thread.filter((c) => c.body.includes('"re":999')).length, 1);
  const polls = gh.calls.filter((c) => (!c.opts.method || c.opts.method === "GET") && /\/comments\?/.test(c.url));   // not the lease's issue read
  const sinces = polls.map((c) => new URL(c.url).searchParams.get("since"));
  assert.equal(sinces[0], HELLO_AT);
  assert.ok(sinces[1] > HELLO_AT, `the second poll reads past the hello (${sinces[1]})`);
  const before = gh.calls.length;
  await b.api.pollOnce();
  const lastPage = gh.calls.at(-1);
  assert.equal(gh.calls.length, before + 1, "a quiet poll posts nothing");
  assert.ok(new URL(lastPage.url).searchParams.get("since") > sinces[1]);
});

test("#11749 D3: run.seen stays bounded as the window advances, and an edited old command never reruns", async () => {
  const gh = pagedGitHub();
  const b = load({ tok: "tok", gh, apex: {} });
  await flush();
  const ping = () => "```apex-cmd\n" + JSON.stringify({ cmd: "ping" }) + "\n```";
  const sizes = [];
  for (let i = 0; i < 30; i++) {
    gh.add({ id: 700 + i, body: ping() });
    assert.equal(await b.api.pollOnce(), 1, "command " + i + " served");
    await b.api.drain();
    sizes.push(b.api.seen());
  }
  assert.ok(Math.max(...sizes) <= 2, `seen bounded, not one id per command (${sizes.join(",")})`);
  const answered = () => gh.thread.filter((c) => c.body.includes('"re":700')).length;
  assert.equal(answered(), 1);
  // The first command, long pruned, comes back edited: updated_at jumps into the window; it must not run again.
  const old = gh.thread.find((c) => c.id === 700);
  old.updated_at = "2999-01-01T00:00:00Z";
  assert.equal(await b.api.pollOnce(), 0, "an edited command from before the window is skipped");
  await b.api.drain();
  assert.equal(answered(), 1, "answered exactly once");
  b.api.stop();
});

test("driver lease: under a live lease only the named driver's `by` runs; others get not-driver; no or lapsed lease is open (#7921 m4)", async () => {
  const gh = fakeGitHub();
  const body = "Bridge for iPhone.\ndriver: cloud:cse_A\nlease-until: 2999-01-01T00:00:00Z\n";
  const fetch0 = gh.fetch;
  let issueStatus = 500, author = "OWNER";
  gh.fetch = async (url, opts) => (/\/issues\/42$/.test(url) && opts.method === "GET"
    ? { status: issueStatus, ok: issueStatus === 200, json: async () => ({ body, author_association: author }), headers: { get: () => null } } : fetch0(url, opts));
  const b = load({ tok: "tok", gh, apex: { perf: () => ({ fps: 60 }) } });
  await flush();
  const replies = () => gh.thread.filter((c) => c.body.startsWith("```apex-result")).map((c) => JSON.parse(c.body.replace(/```apex-result\n|\n```/g, "")));
  gh.thread.push(cmd(201, { cmd: "ping", by: "cloud:cse_A" }), cmd(202, { cmd: "ping", by: "cursor:bc-9" }), cmd(203, { cmd: "ping" }));
  gh.bump();
  // The first lease read fails: nothing runs and nothing is refused; the same commands come back on the next poll.
  assert.equal(await b.api.pollOnce(), 0);
  await b.api.drain();
  assert.equal(replies().filter((x) => x.re).length, 0, "no command ran or was refused without a lease read");
  issueStatus = 200;
  assert.equal(await b.api.pollOnce(), 3);
  await b.api.drain();
  const r = Object.fromEntries(replies().filter((x) => x.re).map((x) => [x.re, x]));
  assert.equal(r[201].ok, true, "the named driver runs");
  for (const id of [202, 203]) {
    assert.equal(r[id].error, "not-driver", id + " is refused");
    assert.equal(r[id].driver, "cloud:cse_A");
    assert.equal(r[id].until, "2999-01-01T00:00:00.000Z");
  }
  const { leaseOf, notDriver } = b.api;
  assert.equal(leaseOf("no lease here"), null);
  assert.equal(leaseOf("Format:\n```\ndriver: <host>:<id>\nlease-until: <ISO>\n```\ndriver: cloud:real\n").driver, "cloud:real", "a fenced example is not the lease");
  assert.equal(leaseOf("```\ndriver: cloud:x\n```\n"), null);
  assert.equal(leaseOf("driver: cloud:x\n").until, Infinity, "a driver with no readable lease-until holds (fail closed)");
  assert.equal(leaseOf("driver: cloud:x\nlease-until: soon").until, Infinity);
  assert.equal(leaseOf("  driver: cloud:x"), null, "the line must start the row");
  const past = leaseOf("driver: cloud:x\nlease-until: 2020-01-01T00:00:00Z");
  assert.equal(notDriver(past, { cmd: "ping" }, Date.now()), null, "a lapsed lease leaves the link open");
  assert.equal(notDriver(null, { cmd: "ping" }, Date.now()), null, "no driver line: every OWNER command, as before");
  assert.equal(notDriver(leaseOf("driver: cloud:x"), { cmd: "ping", by: "cloud:x" }, Date.now()), null);
  assert.equal(notDriver(leaseOf("driver: cloud:x"), { cmd: "ping", by: "cloud:y" }, Date.now()).until, null);
  // Only an OWNER-authored issue's body is a lease.
  const gh2 = fakeGitHub(), f2 = gh2.fetch;
  gh2.fetch = async (url, opts) => (/\/issues\/42$/.test(url) && opts.method === "GET"
    ? { status: 200, ok: true, json: async () => ({ body, author_association: "NONE" }), headers: { get: () => null } } : f2(url, opts));
  const b2 = load({ tok: "tok", gh: gh2, apex: {} });
  await flush();
  gh2.thread.push(cmd(301, { cmd: "ping", by: "cursor:bc-9" }));
  gh2.bump();
  assert.equal(await b2.api.pollOnce(), 1);
  await b2.api.drain();
  assert.equal(JSON.parse(gh2.thread.at(-1).body.replace(/```apex-result\n|\n```/g, "")).ok, true, "a non-OWNER issue names no driver");
});

test("a token GitHub rejects never links, and is forgotten so the box asks again", async () => {
  const b = load({ tok: "bad" });
  await flush();
  assert.equal(b.api.active(), false);
  assert.equal(b.gh.thread.length, 0);
  assert.equal(b.store.has("apex26.bridgeToken"), false);
});

test("a def()'d read-only hook is callable and needsTrack answers no_track", async () => {
  // js/agent/apex-play.js with test-only fixtures; a def hook runs as an ACTION (CALL_READ pins names to source).
  const play = vm.createContext({ Object });
  vm.runInContext(fs.readFileSync(new URL("../../js/agent/apex-play.js", import.meta.url), "utf8") + "\n;globalThis.ApexPlay = ApexPlay;", play, { filename: absSrc("js/agent/apex-play.js") });
  play.ApexPlay.def("playFixture", { readOnly: true, doc: "fixture", args: "{x}", fn: (G, o) => ({ ok: true, x: o && o.x }) });
  play.ApexPlay.def("playFixtureTrack", { needsTrack: true, doc: "fixture", args: "()", fn: () => ({ ok: true }) });
  const G = { track: null };
  const apex = Object.assign({}, play.ApexPlay.hooks(G));
  const { api } = load({ search: "", apex });
  const r = await api.handle({ cmd: "call", args: { method: "playFixture", args: [{ x: 7 }] } });
  assert.equal(r.ok, true);
  assert.equal(JSON.stringify(r.value), JSON.stringify({ ok: true, x: 7 }));
  const n = await api.handle({ cmd: "call", args: { method: "playFixtureTrack" } });
  assert.equal(JSON.stringify(n.value), JSON.stringify({ ok: false, error: "no_track" }));
  G.track = {};
  const y = await api.handle({ cmd: "call", args: { method: "playFixtureTrack" } });
  assert.equal(y.value.ok, true);
});

test("saves, career and net hooks are not callable", async () => {
  const hit = [];
  const apex = {};
  for (const m of ["save", "settingsFile", "persistState", "careerReset", "lobbyHost", "netHostStart", "garageFile", "eval"])
    apex[m] = () => hit.push(m);
  const { api } = load({ search: "", apex });
  for (const m of Object.keys(apex)) {
    const r = await api.handle({ cmd: "call", args: { method: m } });
    assert.equal(r.ok, false, m);
    assert.equal(r.error, "method not allowed: " + m);
  }
  assert.deepEqual(hit, []);
  for (const m of ["careerMoney", "careerSlotDelete", "lobbyHost", "netStop", "save", "persistState", "settingsFile", "garageFile", "garageParts", "loadCarModel", "constructor", "__proto__", "hasOwnProperty", "Eval"])
    assert.equal(api.callAllowed(m), false, m);
  for (const m of ["info", "rollout", "pit", "tt", "weather", "garageTeam", "hud", "uiScale"]) assert.equal(api.callAllowed(m), true, m);
});

test("unknown commands and inherited keys are refused", async () => {
  const { api } = load({ search: "" });
  for (const c of ["eval", "constructor", "__proto__", "toString"]) assert.equal((await api.handle({ cmd: c })).ok, false, c);
});

test("oversized results are truncated under GitHub's comment limit", async () => {
  const { api } = load({ search: "", apex: { logs: () => "x".repeat(300000) } });
  const r = await api.handle({ cmd: "call", args: { method: "logs" } });
  assert.equal(r.ok, true);
  assert.equal(r.value, null);
  assert.ok(r.truncated > 65536);
  assert.equal(r.head.length, 2000);
});

// A BenchRun stand-in: the real pathPrefs mapping, run() refusing a second start.
function fakeBench(plan = null) {
  const runs = [];
  return {
    runs, KEY: "apex26.benchRun", TESTS: [{ id: "quick", label: "QUICK PATHS", legs: [{}, {}] }],
    pathPrefs: (path, base) => (path ? { backend: "three", threePath: path === "webgl2" ? "1" : "0" } : base),
    run: (id) => { if (plan) return false; runs.push(id); return true; },
    stop: () => !!plan,
  };
}

test("path pins the BENCHMARK three.js path and reloads; AUTO clears the pin", async () => {
  const reloads = [];
  const b = load({ search: "", extra: { BenchRun: fakeBench(), setTimeout: (fn, ms) => { if (ms !== b.api.CMD_MS) reloads.push(fn); return 0; } } });   // not the command ceiling (#11369)
  const r = await b.api.handle({ cmd: "path", args: { to: "webgl2" } });
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.value.pinned), { backend: "three", threePath: "1" });
  assert.equal(r.value.reloading, true);
  assert.equal(b.store.get("apex26.gfxBackend"), "three");
  assert.equal(b.store.get("apex26.tlxForceGL"), "1");
  assert.equal(reloads.length, 1);
  await b.api.handle({ cmd: "path", args: { to: "auto", reload: false } });
  assert.equal(b.store.has("apex26.tlxForceGL"), false);
  assert.equal(reloads.length, 1);
  const st = await b.api.handle({ cmd: "path" });
  assert.equal(st.value.backend, "three");
  assert.equal(st.value.threePath, null);
  assert.equal((await b.api.handle({ cmd: "path", args: { to: "vulkan" } })).error, "path.to must be one of webgpu, webgl2, auto");
});

// #11737 S3: with no link (_run null) the reload still fires, with no TypeError in the timer.
test("path with no link fires the reload hook with no unhandled rejection (#11737 S3)", async () => {
  const timers = [], reloaded = [], rejections = [];
  const onRej = (e) => rejections.push(e);
  process.on("unhandledRejection", onRej);
  try {
    const b = load({ search: "", extra: { BenchRun: fakeBench(), location: { search: "", href: "https://x/", reload: () => reloaded.push(1) },
      setTimeout: (fn, ms) => { if (ms !== b.api.CMD_MS) timers.push(fn); return 0; } } });
    const r = await b.api.handle({ cmd: "path", args: { to: "webgl2" } });
    assert.equal(r.ok, true, r.error);
    assert.equal(timers.length, 1);
    await timers[0]();
    await new Promise((res) => setImmediate(res));
    assert.equal(reloaded.length, 1, "location.reload ran");
    assert.deepEqual(rejections, []);
  } finally { process.off("unhandledRejection", onRej); }
});

// #5555 finding 5: LAZY_PERF lands at idle, so a command sent right after a reload used to answer
// "BenchRun unavailable". The perf commands ask the game's LazyBundles instance for the rig first.
test("#5555: bench, a path pin, gpuTest and recorder wait for the lazy perf rig instead of throwing", async () => {
  let asks = 0;
  const b = load({ search: "", extra: { LazyBundles: { create() {}, live: () => ({ ensurePerfRig }) } } });
  async function ensurePerfRig() {
    asks++;
    b.ctx.BenchRun = fakeBench();
    b.ctx.GpuTestRun = { status: () => "idle" };
    b.ctx.PhoneRecorder = { isOn: () => false };
    return true;
  }
  assert.deepEqual((await b.api.handle({ cmd: "bench", args: { op: "start", test: "quick" } })).value, { started: "quick" });
  assert.equal(asks, 1);
  assert.equal((await b.api.handle({ cmd: "gpuTest", args: { op: "status" } })).value, "idle");
  assert.equal((await b.api.handle({ cmd: "recorder", args: { op: "isOn" } })).value, false);
  assert.equal((await b.api.handle({ cmd: "path", args: { to: "webgl2", reload: false } })).ok, true);
  assert.equal(asks, 4, "each perf command asks; the instance memoises");
  await b.api.handle({ cmd: "ping" });
  assert.equal(asks, 4, "a non-perf command never pulls the rig");

  // The rig could not load: the command still answers what is missing, and a rejecting loader is not a crash.
  const dead = load({ search: "", extra: { LazyBundles: { create() {}, live: () => ({ ensurePerfRig: async () => { throw new Error("offline"); } }) } } });
  assert.equal((await dead.api.handle({ cmd: "bench", args: { op: "tests" } })).error, "BenchRun unavailable");
  // No instance yet (a harness, or before game.js made it): unchanged.
  assert.equal((await load({ search: "" }).api.handle({ cmd: "bench", args: { op: "tests" } })).error, "BenchRun unavailable");
});

test("bench starts a known BenchRun test and reads its plan back", async () => {
  const bench = fakeBench();
  const b = load({ search: "", extra: { BenchRun: bench, BenchSummary: { legLabel: (l) => l.label } } });
  assert.deepEqual((await b.api.handle({ cmd: "bench", args: { op: "start", test: "quick" } })).value, { started: "quick" });
  assert.deepEqual(bench.runs, ["quick"]);
  assert.equal((await b.api.handle({ cmd: "bench", args: { op: "start", test: "nope" } })).error, "unknown bench test: nope");
  b.store.set("apex26.benchRun", JSON.stringify({ test: "quick", state: "complete", i: 2, summary: { fps: 58 },
    legs: [{ label: "Lap WEBGPU", state: "done" }, { label: "Lap WEBGL2", state: "failed", reason: "x" }] }));
  const st = await b.api.handle({ cmd: "bench", args: { op: "status" } });
  assert.deepEqual(plain(st.value.legs[1]), { label: "Lap WEBGL2", state: "failed", reason: "x" });
  assert.deepEqual(plain((await b.api.handle({ cmd: "bench", args: { op: "result" } })).value.summary), { fps: 58 });
  assert.equal((await b.api.handle({ cmd: "bench", args: { op: "leg", i: 1 } })).value.reason, "x");
  assert.equal((await b.api.handle({ cmd: "bench", args: { op: "eval" } })).ok, false);
});

test("snap downscales the canvas and steps JPEG quality down under the reply cap", async () => {
  const drawn = [];
  const canvas = (id, w, h) => ({ id, width: w, height: h, hidden: false });
  const doc = {
    getElementById: (id) => (id === "game" ? canvas("game", 2532, 1170) : null),
    createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ drawImage: (src, x, y, w, h) => drawn.push([src.id, w, h]) }),
      // 0.6 → 90k chars, 0.5 → 75k, 0.4 → 60k, 0.3 → 45k: the first that fits is 0.3.
      toDataURL: (type, q) => "data:" + type + ";base64," + "A".repeat(Math.round(q * 150000)),
    }),
  };
  const b = load({ search: "", extra: { document: doc, requestAnimationFrame: (fn) => fn(0) } });
  const r = await b.api.handle({ cmd: "snap", args: { w: 320 } });
  assert.equal(r.ok, true);
  assert.deepEqual(plain(drawn), [["game", 320, 148]]);
  assert.equal(r.value.q, 0.3);
  assert.equal(r.value.from, "game");
  assert.equal(r.value.chars, r.value.jpeg.length);
  const none = load({ search: "", extra: { document: { getElementById: () => null }, requestAnimationFrame: (fn) => fn(0) } });
  assert.equal((await none.api.handle({ cmd: "snap" })).error, "no rendered canvas");
});

test("display reads the CSS→device pixel ledger: zoom chain, viewport, canvas backing, build and SW caches", async () => {
  // html > body > #hud (zoom 1.5) > #hud-time (font 14px). #game is a sibling of #hud with a 3× backing.
  const node = (id, tag, parent, o = {}) => ({ id, tagName: tag, nodeType: 1, parentElement: parent, hidden: false,
    getAttribute: (k) => (o.attrs || {})[k] || null, getBoundingClientRect: () => ({ width: o.w || 0, height: o.h || 0 }), ...o });
  const html = node("", "HTML", null, { clientWidth: 852, clientHeight: 393 });
  const body = node("", "BODY", html);
  const hud = node("hud", "DIV", body, { clientWidth: 852, clientHeight: 393 });
  const time = node("hud-time", "SPAN", hud, { w: 40, h: 14 });
  const game = node("game", "CANVAS", body, { clientWidth: 852, clientHeight: 393, width: 1917, height: 884, w: 852, h: 393, attrs: { "data-engine": "three" } });
  const byId = { hud, "hud-time": time, game };
  const styles = new Map([[html, { zoom: "1", transform: "none", vars: { "--ui-scale": "1.5", "--vwz": "8.52px" } }],
    [body, { zoom: "1", transform: "none" }], [hud, { zoom: "1.5", transform: "none", fontSize: "16px" }],
    [time, { zoom: "1", transform: "none", fontSize: "14px" }], [game, { zoom: "1", transform: "none" }]]);
  const doc = { documentElement: html, getElementById: (id) => byId[id] || null,
    querySelector: (q) => (/apex-sha/.test(q) ? { content: "abc123" } : /apex-build/.test(q) ? { content: "25547" } : null) };
  const b = load({ search: "", apex: { renderScale: () => ({ scale: 0.75, tier: 2 }) }, extra: {
    document: doc,
    getComputedStyle: (e) => { const s = styles.get(e) || {}; return { ...s, getPropertyValue: (n) => (s.vars || {})[n] || "" }; },
    matchMedia: (q) => ({ matches: q === "(display-mode: standalone)" }),
    visualViewport: { scale: 1, width: 852, height: 393, offsetLeft: 0, offsetTop: 0 },
    screen: { width: 852, height: 393 },
    caches: { keys: async () => ["apex26-voice", "apex26-25547", "other"] },
  } });
  const r = await b.api.handle({ cmd: "display" });
  assert.equal(r.ok, true);
  const v = r.value;
  assert.equal(v.dpr, 3);
  assert.deepEqual(plain(v.client), [852, 393]);
  assert.deepEqual(plain(v.visualViewport), { scale: 1, w: 852, h: 393, x: 0, y: 0 });
  assert.deepEqual(plain(v.standalone), { nav: false, mq: true, fullscreen: false });
  assert.equal(v.vars.root["--ui-scale"], "1.5");
  assert.equal(v.vars.root["--hud-scale"], null);
  assert.deepEqual(plain(v.game.buffer), [1917, 884]);
  assert.equal(v.game.engine, "three");
  assert.equal(v.game.chain.zoomProduct, 1);
  assert.equal(v.hud.chain.zoomProduct, 1.5);
  assert.deepEqual(plain(v.hud.chain.steps), [{ el: "#hud", zoom: 1.5 }]);
  assert.equal(v.hud.time.fontSize, "14px");
  assert.equal(v.hud.time.chain.zoomProduct, 1.5);
  assert.equal(v.renderScale.scale, 0.75);
  assert.deepEqual(plain(v.build), { sha: "abc123", build: "25547", swCaches: ["apex26-voice", "apex26-25547"], sw: null });
  // No DOM at all (a VM, a very early call): every field degrades to null instead of throwing.
  const bare = await load({ search: "" }).api.handle({ cmd: "display" });
  assert.equal(bare.ok, true);
  assert.equal(bare.value.game, null);
  assert.equal(bare.value.hud, null);
});

test("batch runs steps in order, stops at the first failure, and keeps reload last", async () => {
  const calls = [];
  const apex = { race: (t) => calls.push("race " + t), go: () => calls.push("go") };
  const { api } = load({ search: "", apex });
  const r = await api.handle({ cmd: "batch", args: { steps: [
    { cmd: "call", args: { method: "race", args: ["monza"] } }, { cmd: "call", args: { method: "go" } }, { cmd: "ping" }] } });
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.value.map((s) => [s.cmd, s.ok])), [["call", true], ["call", true], ["ping", true]]);
  assert.deepEqual(calls, ["race monza", "go"]);
  const bad = await api.handle({ cmd: "batch", args: { steps: [{ cmd: "call", args: { method: "save" } }, { cmd: "ping" }] } });
  assert.deepEqual(plain(bad.value.map((s) => s.ok)), [false]);
  const early = await api.handle({ cmd: "batch", args: { steps: [{ cmd: "reload" }, { cmd: "ping" }] } });
  assert.equal(early.value[0].error, "reload must be the last step");
  const nest = await api.handle({ cmd: "batch", args: { steps: [{ cmd: "batch", args: { steps: [] } }] } });
  assert.equal(nest.value[0].error, "batch cannot nest");
  // #6581 (Bryce's D5 on #6582): 25 steps fit one comment (a nav → drive → tap → snap recipe with its waits); 26 do not.
  assert.equal(api.BATCH_MAX, 25);
  assert.equal((await api.handle({ cmd: "batch", args: { steps: new Array(25).fill({ cmd: "ping" }) } })).value.length, 25);
  assert.equal((await api.handle({ cmd: "batch", args: { steps: new Array(26).fill({ cmd: "ping" }) } })).ok, false);
});

test("tokenShape describes a pasted token without revealing it", () => {
  const { api } = load({ search: "" });
  assert.equal(api.tokenShape("github_pat_" + "a".repeat(82)), "93 chars, github_pat_ prefix, 0 odd chars");
  assert.equal(api.tokenShape("ghp_abc"), "7 chars, ghp_ prefix, 0 odd chars");
  assert.equal(api.tokenShape("github_pat_ab​c"), "15 chars, github_pat_ prefix, 1 odd char (U+200B)");
  assert.equal(api.tokenShape(""), "0 chars, unknown prefix, 0 odd chars");
});

test("a failing reply post does not skip the queued commands behind it (HUNT-2026-11-02)", async () => {
  const gh = pagedGitHub();
  const real = gh.fetch;
  let failNext = false;
  gh.fetch = async (url, opts) => {
    if (opts.method === "POST" && failNext) { failNext = false; return { status: 500, ok: false, json: async () => ({}), headers: { get: () => null } }; }
    return real(url, opts);
  };
  const ran = [];
  const b = load({ tok: "tok", gh, apex: { perf: (o) => { ran.push(o); return o; } } });
  await flush();
  for (const o of [1, 2, 3]) gh.add({ id: 200 + o, body: "```apex-cmd\n" + JSON.stringify({ cmd: "call", args: { method: "perf", args: [o] } }) + "\n```" });
  failNext = true;
  await b.api.pollOnce();
  await b.api.drain();
  for (let i = 0; i < 3; i++) { await b.api.pollOnce(); await b.api.drain(); }
  assert.deepEqual([...new Set(ran)].sort(), [1, 2, 3], "commands 2 and 3 still ran after command 1's reply failed");
  assert.deepEqual(ran, [1, 2, 3], "each ran once");
  for (const o of [1, 2, 3]) assert.equal(gh.thread.filter((c) => c.body.includes('"re":' + (200 + o) + ",")).length, 1, "the failed reply was posted again, once");
});

test("geom reads the device's own geometry: insets, viewport units, the zoom self-test, and wish vs painted scale", async () => {
  // A WebKit-like engine with STANDARDIZED zoom: a 100 px box at zoom 2 reports a 200 px rect, and vw / env() lengths
  // inside it are multiplied by the zoom. Viewport 852x393, insets 59/0/59/21, HUD SIZE 1.5525 capped to 0.99.
  const W = 852, H = 393, INS = { l: 59, t: 0, r: 59, b: 21 };
  const mk = () => { const n = { style: { cssText: "" }, children: [], offsetWidth: 100, currentCSSZoom: 2, appendChild(c) { c.parent = n; n.children.push(c); }, remove() { n.removed = true; },
    getBoundingClientRect() {
      const c = n.style.cssText, m = /height:100(vh|svh|dvh|lvh)/.exec(c), w = /width:100(vw|svw)/.exec(c);
      if (n.parent && n.parent.style) {
        const paddingOutsideWidth = c.includes("box-sizing:content-box") ? INS.l : 0; // tokens.css defaults to border-box
        return { width: 2 * (W / 10 + paddingOutsideWidth), height: 2 };
      }
      if (m) return { left: 0, top: 0, width: 1, height: m[1] === "lvh" ? 430 : H, right: 1, bottom: H };
      if (w) return { left: 0, top: 0, width: W, height: 1, right: W, bottom: 1 };
      if (/zoom:2/.test(c)) return { left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100 };
      if (/env\(safe-area-inset-left/.test(c)) return { left: INS.l, top: INS.t, right: W - INS.r, bottom: H - INS.b, width: W - INS.l - INS.r, height: H - INS.t - INS.b };
      return { left: 0, top: 0, right: W, bottom: H, width: W, height: H };
    } }; return n; };
  const nodes = [];
  const vars = { "--ui-scale": "1.09", "--hud-scale": "1.5525", "--hud-btn-scale": "2.45", "--hud-z-top": "0.99", "--hud-z-dock": "1.186", "--hud-z-dock-l": "1.942", "--sal": "59px" };
  const html = { clientWidth: W, clientHeight: H, dataset: { textSize: "large" } };
  const body = { appendChild: (n) => { n.parent = null; nodes.push(n); }, getAttribute: (k) => ({ "data-density": "compact", "data-shape": "wide" })[k] || null, classList: { contains: () => false } };
  const b = load({ search: "", extra: {
    document: { documentElement: html, body, createElement: () => mk(), getElementById: () => null, querySelector: () => null },
    getComputedStyle: (e) => (e === html ? { getPropertyValue: (n) => vars[n] || "" } : { paddingLeft: INS.l + "px", getPropertyValue: () => "" }),
    matchMedia: (q) => ({ matches: q === "(pointer: coarse)" || q === "(max-height: 400px)" }),
    visualViewport: { scale: 1, width: W, height: H, offsetLeft: 0, offsetTop: 0 },
    screen: { width: 393, height: 852, availWidth: 393, availHeight: 852, orientation: { type: "landscape-primary", angle: 90 } },
  } });
  const r = await b.api.handle({ cmd: "geom" });
  assert.equal(r.ok, true);
  const v = r.value;
  assert.deepEqual(plain(v.client), [W, H]);
  assert.deepEqual(plain(v.insets), { left: 59, top: 0, right: 59, bottom: 21, fixedBox: [W, H] });
  assert.equal(v.units.svh, 393);
  assert.equal(v.units.lvh, 430, "a large viewport taller than the small one is reported, not folded into vh");
  assert.equal(v.units.vw, W);
  assert.deepEqual(plain(v.zoom), { currentCSSZoom: 2, rectOf100At2: 200, offsetOf100At2: 100, vwInZoom2: 2, envInZoom2: 2 });
  assert.equal(v.media["(max-height: 400px)"], true);
  assert.equal(v.media["(min-width: 900px)"], false);
  assert.deepEqual(plain(v.tiers), { density: "compact", shape: "wide", desktop: false, html: { textSize: "large" } });
  assert.equal(v.wish.hud, "1.5525");
  assert.equal(v.paint.hudTop, "0.99", "the cap the HUD paints at is reported beside the slider's wish");
  assert.equal(v.paint.dockLeft, "1.942");
  assert.equal(v.paint.kb, null);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].removed, true, "the probe node never stays in the page");
  // No DOM: the viewport numbers still answer and the probes are null.
  const bare = await load({ search: "" }).api.handle({ cmd: "geom" });
  assert.equal(bare.ok, true);
  assert.equal(bare.value.insets, null);
  assert.equal(bare.value.zoom, null);
  assert.equal(v.fill.gameBottom, null, "no #game: the fill read is null, never a guess");
});

test("geom.fill (#8113): a portrait iOS 26 Home Screen app reports the strip between #game and the screen bottom", async () => {
  // The WebKit 301108 shape: screen 393x852, layout viewport short by the top inset (59), #game painted to 793.
  const game = { getBoundingClientRect: () => ({ left: 0, top: 0, right: 393, bottom: 793, width: 393, height: 793 }) };
  const html = { clientWidth: 393, clientHeight: 793, dataset: {} };
  const body = { appendChild: () => {}, getAttribute: () => null, classList: { contains: () => false } };
  const vars = { "--vp-fill-h": "min(100lvh, calc(100% + env(safe-area-inset-top, 0px)))" };
  const b = load({ search: "", extra: {
    window: { __apex: {}, devicePixelRatio: 3, innerWidth: 393, innerHeight: 793 },
    document: { documentElement: html, body, createElement: () => ({ style: {}, appendChild() {}, remove() {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) }),
      getElementById: (id) => (id === "game" ? game : null), querySelector: () => null,
      querySelectorAll: () => [{ id: "select", getBoundingClientRect: () => ({ bottom: 793 }) }, { id: "pausemenu", getBoundingClientRect: () => ({ bottom: 852 }) }] },
    getComputedStyle: () => ({ paddingLeft: "0px", getPropertyValue: (n) => vars[n] || "" }),
    matchMedia: (q) => ({ matches: q === "(orientation: portrait)" || q === "(display-mode: standalone)" }),
    screen: { width: 393, height: 852, availWidth: 393, availHeight: 852 },
  } });
  const r = await b.api.handle({ cmd: "geom" });
  assert.equal(r.ok, true);
  const f = r.value.fill;
  assert.equal(f.screenH, 852);
  assert.equal(f.gameBottom, 793);
  assert.equal(f.gap, 59, "the strip is the top inset: the bug the standalone --vp-fill-h cures");
  assert.equal(f.shellId, "pausemenu", "the last open shell in DOM order (the topmost), not the first");
  assert.equal(f.shellBottom, 852);
  assert.equal(f.fillH, vars["--vp-fill-h"], "the token the fixed layers resolve, as the page computes it");
});

test("geom.fill (#8149): the title screen and the rotate blocker are reported as shells", async () => {
  const rect = (bottom) => ({ getBoundingClientRect: () => ({ bottom }) });
  const mk = ({ overlayHidden, rotateDisplay, screens = [] }) => load({ search: "", extra: {
    window: { __apex: {}, devicePixelRatio: 3, innerWidth: 852, innerHeight: 393 },
    document: { documentElement: { clientWidth: 852, clientHeight: 393, dataset: {} }, body: { appendChild: () => {}, getAttribute: () => null, classList: { contains: () => false } },
      createElement: () => ({ style: {}, appendChild() {}, remove() {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) }),
      getElementById: (id) => ({ game: rect(393), overlay: { id: "overlay", hidden: overlayHidden, ...rect(393) }, "rotate-device": { id: "rotate-device", ...rect(393) } })[id] || null,
      querySelector: () => null, querySelectorAll: () => screens },
    getComputedStyle: (e) => ({ paddingLeft: "0px", display: e && e.id === "rotate-device" ? rotateDisplay : "block", getPropertyValue: () => "" }),
    matchMedia: () => ({ matches: false }),
    screen: { width: 852, height: 393, availWidth: 852, availHeight: 393 },
  } });
  const fill = async (o) => (await mk(o).api.handle({ cmd: "geom" })).value.fill;
  const title = await fill({ overlayHidden: false, rotateDisplay: "none" });
  assert.equal(title.title, true);
  assert.equal(title.rotate, false);
  assert.equal(title.shellId, "overlay", "the title is the shell when no .screen is open");
  assert.equal(title.shellBottom, 393);
  const rot = await fill({ overlayHidden: true, rotateDisplay: "flex", screens: [{ id: "select", ...rect(393) }] });
  assert.equal(rot.rotate, true);
  assert.equal(rot.shellId, "rotate-device", "the blocker sits above every screen");
  const none = await fill({ overlayHidden: true, rotateDisplay: "none" });
  assert.equal(none.shellId, null);
  assert.equal(none.title, false);
});

// UI NAVIGATION (#6383): a mini DOM that plays the TIME TRIAL route the way the game's own handlers do. Every screen
// change happens inside an onclick, so a nav that arrives proves the bridge pressed the real controls.
function menuDom({ state = "menu", dailyLocked = false, quali = false, gated = false } = {}) {
  const els = new Map();
  const log = [];
  const fired = [];
  const game = { state, door: { built: null, dark: null, readyFor: null, want: { tod: "default", weather: "dry" }, driveOut: false } };
  const el = (id, { parent = null, hidden = false, tag = "BUTTON" } = {}) => {
    const n = { id, tagName: tag, nodeType: 1, hidden, disabled: false, parentElement: parent, children: [], dataset: {}, attrs: {}, onclick: null, listeners: {},
      getAttribute: (k) => n.attrs[k] ?? null, setAttribute: (k, v) => { n.attrs[k] = String(v); },
      addEventListener(t, fn) { (n.listeners[t] ||= []).push(fn); },
      dispatchEvent: (e) => {
        log.push(id + ":" + e.type);
        fired.push({ id, type: e.type, detail: e.detail, bubbles: !!e.bubbles, cancelable: !!e.cancelable });
        for (const fn of n.listeners[e.type] || []) fn(e);
        if (e.type === "click" && n.onclick) n.onclick(e);
        return true;
      },
      click: () => { log.push(id + ":click"); if (n.onclick) n.onclick({ type: "click", detail: 0 }); } };
    if (parent) parent.children.push(n);
    if (id) els.set(id, n);
    return n;
  };
  const DOORS = { "mb-season": "select", "mb-learn": "learn", "mb-data": "datahub", "mb-watch": "datahub", "mb-photo": "photo-studio",
    "mb-help": "howtoplay", "mb-garage": "carsetup", "mb-settings": "pmsettings" };
  const show = (id) => { for (const s of ["overlay", "select", "race-settings", "carsetup", "season-setup", ...new Set(Object.values(DOORS))]) els.get(s).hidden = s !== id; };
  const overlay = el("overlay", { tag: "DIV" });
  for (const id of ["mb-tt", "mb-race", "mb-daily", "mb-career", "mb-vs", ...Object.keys(DOORS)]) el(id, { parent: overlay });
  for (const sc of new Set([...Object.values(DOORS), "season-setup"])) if (sc !== "carsetup" && sc !== "select") el(sc, { tag: "DIALOG", hidden: true });
  const pm = els.get("pmsettings"), panels = [];
  for (const [door, panel, parent] of [["pm-open-display", "pm-panel-display"], ["pm-open-controls", "pm-panel-controls"], ["pm-audio", "audioset"], ["pm-advanced", "advanced", "pm-panel-controls"]]) {
    const host = parent ? els.get(parent) : pm, d = el(door, { parent: host }), p = el(panel, { parent: pm, tag: "DIV", hidden: true });
    panels.push(p);
    d.onclick = () => setTimeout(() => { for (const q of panels) q.hidden = q !== p && !(parent && q.id === parent); }, 20);
  }
  const select = el("select", { tag: "DIV", hidden: true });
  const strip = el("sel-tracks", { parent: select, tag: "DIV" });
  ["spa", "monza"].forEach((t, i) => {
    const r = el(null, { parent: strip });
    r.dataset.trackIdx = String(i);
    r.onclick = () => { for (const c of strip.children) c.setAttribute("aria-pressed", c === r ? "true" : "false"); game.door.readyFor = { trackId: t, tod: game.door.want.tod, weather: game.door.want.weather }; };
  });
  for (const id of ["sel-go", "sel-car", "sel-back", "sel-customise"]) el(id, { parent: select });
  els.get("sel-customise").onclick = () => setTimeout(() => { els.get("season-setup").hidden = false; }, 20);   // over #select, which stays up
  const rs = el("race-settings", { tag: "DIALOG", hidden: true });
  const row = (name, values, key) => {
    const sel = el("rs-" + name + "-sel", { parent: rs, tag: "SELECT" });
    sel.options = values.map((value) => ({ value }));
    sel.value = values[0];
    sel.disabled = dailyLocked;
    const next = el("rs-" + name + "-next", { parent: rs });
    next.onclick = () => { sel.value = values[(values.indexOf(sel.value) + 1) % values.length]; game.door.want[key] = sel.value; if (game.door.readyFor) game.door.readyFor[key] = sel.value; };   // scheduleFlybyTrack re-preps
    el("rs-" + name + "-prev", { parent: rs });
  };
  row("weather", ["dry", "wet", "rain", "storm", "overcast", "fog"], "weather");
  row("time", ["default", "dawn", "day", "dusk", "night"], "tod");
  const go = el("rs-go", { parent: rs });
  el("rs-cancel", { parent: rs });
  const cs = el("carsetup", { tag: "DIV", hidden: true });
  const done = el("cs-done", { parent: cs });
  for (const [door, sc] of Object.entries(DOORS)) els.get(door).onclick = () => setTimeout(() => show(sc), 30);
  els.get("mb-tt").onclick = () => setTimeout(() => show("select"), 30);   // the title's View Transition lands later
  els.get("mb-race").onclick = els.get("mb-tt").onclick;   // RACE opens the same circuit picker
  els.get("mb-daily").onclick = () => { strip.children[1].onclick(); show("select"); };
  els.get("sel-go").onclick = () => show("race-settings");
  els.get("sel-car").onclick = () => show("carsetup");
  done.onclick = () => show("race-settings");
  // RACE!: the garage drive-out plays while the state is still "menu", then the countdown.
  const toGrid = () => {
    setTimeout(() => { game.door.driveOut = true; game.door.built = game.door.readyFor.trackId; }, 50);
    setTimeout(() => { game.door.driveOut = false; game.state = "count"; }, 1500);
  };
  // Qualifying on: the sheet opens first with DRIVE MY LAP / SIMULATE; SIMULATE (q-done) swaps them for TO THE GRID.
  const qs = el("quali", { tag: "DIALOG", hidden: true });
  el("q-drive", { parent: qs });
  const qSim = el("q-sim", { parent: qs }), qGo = el("q-go", { parent: qs, hidden: true });
  qSim.onclick = () => setTimeout(() => { qSim.hidden = true; qGo.hidden = false; qGo.disabled = gated; }, 20);   // a friend's gate holds GRID
  qGo.onclick = () => { qs.hidden = true; toGrid(); };
  go.onclick = () => {
    rs.hidden = true;
    if (quali) setTimeout(() => { qs.hidden = false; }, 30); else toGrid();
  };
  const document = { getElementById: (id) => els.get(id) || null };
  // QualiNet.sheet (js/race/quali-net.js), the #quali owner's API the bridge presses through (dom-ownership).
  const qualiSheet = (op) => {
    if (op === "sim" && qGo.hidden) qSim.click(); else if (op === "go" && !qGo.disabled) qGo.click();
    return { open: !qs.hidden, done: !qGo.hidden, go: !qGo.disabled };
  };
  const apex = { info: () => ({ state: game.state }), menuPrep: () => ({ door: plain(game.door) }), qualiSheet };
  const extra = { document, setTimeout, Date, Tracks: { LIST: [{ id: "spa" }, { id: "monza" }] },
    Event: class { constructor(type) { this.type = type; } },
    MouseEvent: class { constructor(type, init = {}) { this.type = type; this.bubbles = !!init.bubbles; this.cancelable = !!init.cancelable; this.detail = init.detail == null ? 0 : init.detail; } } };
  return { els, log, fired, game, apex, extra };
}

test("tap: any visible control outside the denied areas, with the real pointer + click sequence", async () => {
  const dom = menuDom();
  const b = load({ search: "", apex: dom.apex, extra: dom.extra });
  let activations = 0, detail0 = 0;
  const btn = dom.els.get("mb-tt");
  const orig = btn.onclick;
  btn.onclick = (e) => { activations++; orig(e); };
  btn.addEventListener("click", (e) => { if (e.detail === 0) detail0++; });
  const refused = {
    "mb-career": "mb-career is refused: inside #mb-career (saves, career, net or the link)",
    "mb-vs": "mb-vs is refused: inside #mb-vs (saves, career, net or the link)",
    "sel-tracks": "sel-tracks is not a control",
    "#mb-tt": "id must be an element id (letters, digits, - and _)",
    "rs-go, mb-career": "id must be an element id (letters, digits, - and _)",
    "nowhere-at-all": "#nowhere-at-all not in the page",
  };
  for (const [id, error] of Object.entries(refused)) {
    const r = await b.api.handle({ cmd: "tap", args: { id } });
    assert.equal(r.ok, false, id);
    assert.equal(r.error, error, id);
  }
  assert.equal((await b.api.handle({ cmd: "tap", args: {} })).error, "name the control: id, tile, text or data");
  for (const tile of ["../x", "monza']", "nowhere"]) assert.equal((await b.api.handle({ cmd: "tap", args: { tile } })).ok, false, tile);
  assert.equal(dom.log.length, 0, "a refused tap touches nothing");
  // A hidden control is refused, not clicked.
  assert.equal((await b.api.handle({ cmd: "tap", args: { id: "sel-go" } })).error, "sel-go is not visible (screen title)");
  const r = await b.api.handle({ cmd: "tap", args: { id: "mb-tt", until: "select", ms: 2000 } });
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.value), { tapped: "mb-tt", screen: "select", state: "menu", ok: true });
  assert.deepEqual(dom.log, ["mb-tt:pointerdown", "mb-tt:pointerup", "mb-tt:click"]);
  assert.equal(activations, 1, "one activation per tap");
  assert.equal(detail0, 0, "the click after pointerdown is not wireTap's detail-0 branch");
  assert.deepEqual(dom.fired.filter((e) => e.id === "mb-tt" && e.type === "click"), [
    { id: "mb-tt", type: "click", detail: 1, bubbles: true, cancelable: true },
  ]);
  assert.equal((await b.api.handle({ cmd: "tap", args: { id: "sel-go", until: "nowhere" } })).ok, false, "until names a screen");
  assert.deepEqual(plain((await b.api.handle({ cmd: "screen" })).value), { screen: "select", state: "menu" });
});

test("nav tt/setup: title → TIME TRIAL → tile → SESSION SETUP → weather/time chevrons → RACE!, a screen per step", async () => {
  const dom = menuDom();
  const b = load({ search: "", apex: dom.apex, extra: dom.extra });
  const r = await b.api.handle({ cmd: "nav", args: { flow: "tt", track: "monza", weather: "rain", tod: "night", entry: "setup" } });
  assert.equal(r.ok, true, r.error);
  const v = r.value;
  assert.equal(v.ok, true, JSON.stringify(v.steps));
  assert.deepEqual(plain(v.steps.map((s) => [s.step, s.screen, s.ok])), [
    ["mb-tt", "select", true], ["tile:monza", "select", true], ["sel-go", "setup", true],
    ["weather", "setup", true], ["time", "setup", true], ["rs-go", "drive-out", true],
  ]);
  assert.equal(v.steps[3].value, "rain");
  assert.equal(v.state, "menu", "RACE! answers once the drive-out is up, not after it");
  assert.ok(v.steps[5].ms < 1000);
  assert.deepEqual(plain(v.door), { built: "monza", dark: null, readyFor: { trackId: "monza", tod: "night", weather: "rain" }, want: { tod: "night", weather: "rain" }, driveOut: true });
  assert.equal(dom.log.filter((l) => l === "rs-weather-next:click").length, 2, "dry → wet → rain by the chevron, as a thumb would");
  assert.ok(JSON.stringify(r).length < 60000);
});

test("nav garage entry goes through YOUR CAR and the garage's DONE; daily pins its own world", async () => {
  const g = menuDom();
  const bg = load({ search: "", apex: g.apex, extra: g.extra });
  const rg = await bg.api.handle({ cmd: "nav", args: { track: "spa", entry: "garage", go: false } });
  assert.deepEqual(plain(rg.value.steps.map((s) => s.step + "@" + s.screen)), ["mb-tt@select", "tile:spa@select", "sel-car@garage", "cs-done@setup"]);
  assert.equal(rg.value.screen, "setup", "go:false stops on SESSION SETUP");
  const d = menuDom({ dailyLocked: true });
  const bd = load({ search: "", apex: d.apex, extra: d.extra });
  assert.equal((await bd.api.handle({ cmd: "nav", args: { entry: "daily", weather: "rain" } })).error, "daily pins its own circuit, weather and hour (flow tt, no track/weather/tod)");
  const rd = await bd.api.handle({ cmd: "nav", args: { entry: "daily" } });
  assert.deepEqual(plain(rd.value.steps.map((s) => s.step)), ["mb-daily", "sel-go", "rs-go"]);
  assert.equal(rd.value.door.built, "monza");
});

test("nav race with qualifying on: RACE → the quali sheet → SIMULATE → TO THE GRID; quali:\"stop\" stays on the sheet", async () => {
  const dom = menuDom({ quali: true });
  const b = load({ search: "", apex: dom.apex, extra: dom.extra });
  const r = await b.api.handle({ cmd: "nav", args: { flow: "race", track: "spa" } });
  assert.equal(r.value.ok, true, JSON.stringify(r.value.steps));
  assert.deepEqual(plain(r.value.steps.map((x) => x.step + "@" + x.screen)),
    ["mb-race@select", "tile:spa@select", "sel-go@setup", "rs-go@quali", "quali:sim@quali", "quali:go@drive-out"]);
  assert.equal(r.value.door.built, "spa");
  const stay = menuDom({ quali: true });
  const bs = load({ search: "", apex: stay.apex, extra: stay.extra });
  const rs = await bs.api.handle({ cmd: "nav", args: { flow: "race", track: "monza", quali: "stop" } });
  assert.equal(rs.value.ok, true);
  assert.equal(rs.value.screen, "quali");
  assert.deepEqual(plain(rs.value.steps.map((x) => x.step)), ["mb-race", "tile:monza", "sel-go", "rs-go"]);
  assert.equal(stay.log.filter((l) => l.startsWith("q-")).length, 0, "stop presses nothing on the sheet");
  assert.equal((await bs.api.handle({ cmd: "nav", args: { flow: "race", track: "spa", quali: "drive" } })).error, "nav.quali must be sim or stop");
  // A friend race's gate holds TO THE GRID after SIMULATE: quali:go fails at once with why, never pressed.
  const held = menuDom({ quali: true, gated: true });
  const bh = load({ search: "", apex: held.apex, extra: held.extra });
  const rh = await bh.api.handle({ cmd: "nav", args: { flow: "race", track: "spa" } });
  assert.equal(rh.value.ok, false);
  assert.deepEqual(plain(rh.value.steps.map((x) => x.step + ":" + x.ok)), ["mb-race:true", "tile:spa:true", "sel-go:true", "rs-go:true", "quali:sim:true", "quali:go:false"]);
  assert.equal(rh.value.steps.at(-1).error, "TO THE GRID is gated (a rival's lap)");
  assert.equal(held.log.filter((l) => l.startsWith("q-go")).length, 0, "a gated GRID is never pressed");
});

test("nav {to}: a title door per mode waits for its screen; settings tabs open their panel; bad routes refused (#7921 m3)", async () => {
  const want = { season: "season", learn: "learn", data: "datahub", watch: "datahub", studio: "studio", help: "help", garage: "garage", settings: "settings" };
  for (const [to, screen] of Object.entries(want)) {
    const dom = menuDom();
    const b = load({ search: "", apex: dom.apex, extra: dom.extra });
    const r = await b.api.handle({ cmd: "nav", args: { to } });
    assert.equal(r.ok, true, to + ": " + JSON.stringify(r));
    assert.equal(r.value.ok, true, to);
    assert.equal(r.value.screen, screen, to);
    assert.equal(r.value.to, to);
    assert.equal("flow" in r.value, false, "a route reply names no flow");
    if (to === "season") assert.deepEqual(plain(r.value.steps.map((x) => x.step + ">" + x.screen)), ["mb-season>select", "sel-customise>season"], "SEASON SETUP opens over its picker");
  }
  for (const [tab, panel] of [["display", "pm-panel-display"], ["audio", "audioset"], ["advanced", "advanced"]]) {
    const dom = menuDom();
    const b = load({ search: "", apex: dom.apex, extra: dom.extra });
    const r = await b.api.handle({ cmd: "nav", args: { to: "settings", tab } });
    assert.equal(r.value.ok, true, tab + ": " + JSON.stringify(r.value.steps));
    assert.equal(dom.els.get(panel).hidden, false, tab);
    assert.equal(r.value.tab, tab);
  }
  const dom = menuDom();
  const b = load({ search: "", apex: dom.apex, extra: dom.extra });
  for (const args of [{ to: "career" }, { to: "settings", tab: "files" }, { to: "season", tab: "display" }, { to: "season", track: "spa" }, { to: "data", flow: "race" }])
    assert.equal((await b.api.handle({ cmd: "nav", args })).ok, false, JSON.stringify(args));
  assert.equal(dom.log.length, 0, "a refused route presses nothing");
});

test("nav refuses a bad route up front and reports where a route stopped", async () => {
  const dom = menuDom();
  const b = load({ search: "", apex: dom.apex, extra: dom.extra });
  assert.equal((await b.api.handle({ cmd: "nav", args: { track: "monza", entry: "lobby" } })).error, "nav.entry must be setup, garage or daily");
  assert.equal((await b.api.handle({ cmd: "nav", args: { track: "monza", flow: "career" } })).error, "nav.flow must be tt or race");
  assert.equal((await b.api.handle({ cmd: "nav", args: {} })).error, "nav.track is required");
  const bad = await b.api.handle({ cmd: "nav", args: { track: "monza", weather: "snow" } });
  assert.equal(bad.value.ok, false);
  assert.deepEqual(plain(bad.value.steps.at(-1)), { step: "weather", ok: false, screen: "setup", error: "weather must be one of dry, wet, rain, storm, overcast, fog" });
  // Not on the title any more: nav refuses rather than guessing a route from mid-menu.
  assert.equal((await b.api.handle({ cmd: "nav", args: { track: "monza" } })).error, "nav starts on the title screen (now setup)");
  // In a batch, a nav that did not arrive stops the steps after it.
  const dom2 = menuDom({ dailyLocked: true });
  const b2 = load({ search: "", apex: dom2.apex, extra: dom2.extra });
  const out = await b2.api.handle({ cmd: "batch", args: { steps: [{ cmd: "nav", args: { track: "monza", tod: "night" } }, { cmd: "ping" }] } });
  assert.equal(out.value.length, 1);
  assert.equal(out.value[0].value.steps.at(-1).error, "time is locked on this session");
});

test("every TAP_DENY area names a real id in the shell or the game, so a renamed area cannot open silently", () => {
  const { api } = load({ search: "" });
  const html = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const made = { "cr-career": "js/ui/settings-export-body.js", "pm-files": "js/ui/settings-export-body.js", "pm-settings-file": "js/ui/settings-export-body.js",
    "pm-other-save-files": "js/ui/settings-export-body.js", "pm-share-code": "js/ui/settings-export-body.js", "pm-restore": "js/ui/settings-export-body.js",
    "cs-garage-file": "js/ui/settings-export-body.js", "cs-garage-reset": "js/ui/settings-export-body.js", "ct-import": "js/camera/tuner-panel.js",
    "bridge-link": "js/agent/bridge-link.js", "apex-bridge": "js/agent/apex-bridge.js" };
  for (const p of api.TAP_DENY) {
    const live = ids.has(p) || [...ids].some((id) => id.startsWith(p + "-"));
    if (made[p]) assert.ok(fs.readFileSync(new URL("../../" + made[p], import.meta.url), "utf8").includes('"' + p), p + " is made by " + made[p]);
    else assert.equal(live, true, p + " (or " + p + "-…) is in index.html");
  }
  // …and the scan the other way: no pairing, net, career or save id in the shell sits outside a denied area.
  const covered = (id) => api.TAP_DENY.some((p) => id === p || id.startsWith(p + "-"));
  const risky = [...ids].filter((id) => /phonepad|steerphone|^vsfriend|^vs-|career|^save-|saves|-files\b|lobby/.test(id));
  assert.ok(risky.length > 20, "the scan finds the areas (" + risky.length + ")");
  assert.deepEqual(risky.filter((id) => !covered(id)), [], "every pairing / net / career / save id is denied");
  // Every control the old allow-list named stays pressable (ld-skip: RACE!'s SKIP TO RACE, js/ui/loading-screen.js).
  for (const id of ["mb-tt", "mb-race", "sel-go", "rs-go", "cs-done", "cs-arrival-skip", "ld-skip", "pausebtn", "pm-resume", "pm-quit", "hud-end-session", "res-menu"])
    assert.equal(api.TAP_DENY.some((p) => id === p || id.startsWith(p + "-")), false, id + " is not in a denied area");
});

// THE WIDE SURFACE (Bryce 2026-11-25, "Broad allow-list"): find by label text or data attribute, set a control or a
// settings key, send a key, scroll. A small DOM with querySelectorAll; every press is logged.
function wideDom() {
  const log = [];
  const all = [];
  const node = (tag, props = {}, parent = null) => {
    const n = { tagName: tag, nodeType: 1, hidden: false, disabled: false, parentElement: parent, children: [], dataset: {}, attrs: {}, textContent: "",
      scrollTop: 0, scrollHeight: 900, clientHeight: 300, value: "", checked: false, type: "", options: [], onclick: null,
      getAttribute: (k) => n.attrs[k] ?? null, setAttribute: (k, v) => { n.attrs[k] = String(v); },
      dispatchEvent: (e) => {
        log.push((n.id || tag) + ":" + e.type + (e.key ? "=" + e.key : ""));
        if (e.type === "click" && n.onclick) n.onclick(e);
        return true;
      },
      click: () => { log.push((n.id || tag) + ":click"); if (n.onclick) n.onclick(); },
      scrollIntoView: () => log.push((n.id || tag) + ":into"), ...props };
    if (parent) parent.children.push(n);
    all.push(n);
    return n;
  };
  const body = node("BODY", { id: "" });
  const pm = node("DIV", { id: "pausemenu" }, body);
  const audio = node("BUTTON", { id: "pm-audio", textContent: " MUSIC & SOUND…  Music, radio " }, pm);
  const files = node("BUTTON", { id: "pm-open-files", textContent: "SAVES & DATA…" }, pm);
  node("BUTTON", { id: "pm-a", textContent: "RESET" }, pm);
  node("BUTTON", { id: "pm-b", textContent: "RESET" }, pm);
  const tab = node("DIV", { id: "pm-tab-hud", textContent: "HUD" }, pm); tab.attrs.role = "tab"; tab.attrs["data-tab"] = "hud";
  const row = node("DIV", { id: "pm-units" }, pm);
  const sel = node("SELECT", { id: "pm-units-sel", value: "kph", options: [{ value: "kph" }, { value: "mph" }] }, row);
  const next = node("BUTTON", { id: "pm-units-next" }, row); next.attrs["data-step"] = "1";
  next.onclick = () => { sel.value = sel.value === "kph" ? "mph" : "kph"; };
  const box = node("INPUT", { id: "pm-mirror", type: "checkbox" }, pm);
  box.onclick = () => { box.checked = !box.checked; };
  const range = node("INPUT", { id: "pm-fov", type: "range", value: "60" }, pm);
  const career = node("DIV", { id: "career" }, body);
  node("BUTTON", { id: "cr-x", textContent: "MUSIC & SOUND" }, career);   // same label, inside a denied area
  const document = { body, activeElement: audio, scrollingElement: body,
    getElementById: (id) => all.find((n) => n.id === id) || null,
    querySelectorAll: () => all.filter((n) => n.tagName !== "BODY" && n.tagName !== "DIV" || n.attrs.role) };
  pm.querySelectorAll = () => document.querySelectorAll().filter((n) => { for (let e = n; e; e = e.parentElement) if (e === pm) return true; return false; });
  const store = new Map();
  const GameStore = { store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => { if (v === undefined) store.delete(k); else store.set(k, v); return true; },
    raw: (k) => (store.has(k) ? store.get(k) : null), rawSet: (k, v) => { store.set(k, v); return true; }, rawDel: (k) => { store.delete(k); return true; } } };
  const SettingsExport = { SPEC: [{ k: "radioChat", lane: "json", def: "normal", oneOf: ["off", "key", "normal", "chatty"] },
    { k: "volMusic", lane: "json", def: 0.7 }, { k: "buildWorker", lane: "raw", def: "1", oneOf: ["0", "1"] }, { k: "voiceTune", lane: "json", def: {} },
    { k: "steerSchema", lane: "json", def: 1, info: true }, { k: "metrics", lane: "raw", def: null, noImport: true },
    { k: "sndTune", lane: "json", def: () => ({}) }, { k: "freeNull", lane: "json", def: null },
    { k: "helmetShake", lane: "raw", def: "100", normalize: (v) => (/^\d+$/.test(String(v)) && +v <= 150 ? String(v) : undefined) }] };
  class Event { constructor(type, o = {}) { this.type = type; Object.assign(this, o); } }
  class MouseEvent { constructor(type, init = {}) { this.type = type; this.bubbles = !!init.bubbles; this.cancelable = !!init.cancelable; this.detail = init.detail == null ? 0 : init.detail; } }
  return { log, files, sel, box, range, store, extra: { document, setTimeout, Date, Event, MouseEvent, GameStore, SettingsExport } };
}

test("wide tap: by visible label or data attribute; a denied area or an ambiguous label is refused with its reason", async () => {
  const w = wideDom();
  const b = load({ search: "", extra: w.extra });
  const r = await b.api.handle({ cmd: "tap", args: { text: "music & sound" } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value.tapped, "pm-audio", "the label prefix finds the one visible control outside #career");
  assert.equal((await b.api.handle({ cmd: "tap", args: { data: { tab: "hud" } } })).value.tapped, "pm-tab-hud");
  assert.equal((await b.api.handle({ cmd: "tap", args: { text: "RESET" } })).error, "2 controls match text:RESET (pm-a, pm-b): add nth or within");
  assert.equal((await b.api.handle({ cmd: "tap", args: { text: "RESET", nth: 1 } })).value.tapped, "pm-b");
  assert.equal((await b.api.handle({ cmd: "tap", args: { text: "RESET", nth: "x" } })).error, "nth must be a whole number from 0");
  assert.equal((await b.api.handle({ cmd: "tap", args: { text: "saves & data" } })).error, "no visible control matches text:SAVES & DATA", "a door into a denied area is not even found");
  assert.equal((await b.api.handle({ cmd: "tap", args: { id: "pm-open-files" } })).ok, false);
  assert.equal((await b.api.handle({ cmd: "tap", args: { data: { "bad name": "x" } } })).ok, false);
  assert.equal(w.log.filter((l) => l.startsWith("pm-open-files") || l.startsWith("cr-x")).length, 0, "nothing denied was pressed");
});

test("set: a control through its own UI path, or a SETTINGS FILE key through the store; tables and unknown keys refused", async () => {
  const w = wideDom();
  const b = load({ search: "", extra: w.extra });
  const s1 = await b.api.handle({ cmd: "set", args: { id: "pm-units-sel", value: "mph" } });
  assert.equal(s1.value.value, "mph");
  assert.ok(w.log.includes("pm-units-next:click"), "a SettingRow is stepped by its own chevron");
  assert.equal((await b.api.handle({ cmd: "set", args: { id: "pm-units-sel", value: "furlongs" } })).error, "pm-units-sel must be one of kph, mph");
  assert.equal((await b.api.handle({ cmd: "set", args: { id: "pm-mirror", value: true } })).value.value, true);
  assert.equal((await b.api.handle({ cmd: "set", args: { id: "pm-fov", value: 72 } })).value.value, 72);
  assert.ok(w.log.includes("pm-fov:input") && w.log.includes("pm-fov:change"), "a range fires input then change");
  assert.equal((await b.api.handle({ cmd: "set", args: { id: "pm-audio", value: 1 } })).ok, false, "a button is not settable");
  const k = await b.api.handle({ cmd: "set", args: { key: "radioChat", value: "chatty" } });
  assert.deepEqual(plain(k.value), { key: "radioChat", was: null, now: "chatty", reload: true });
  assert.equal((await b.api.handle({ cmd: "set", args: { key: "buildWorker", value: "0" } })).value.now, "0");
  assert.equal(w.store.get("apex26.buildWorker"), "0", "a raw-lane key is written as the settings file writes it");
  assert.equal((await b.api.handle({ cmd: "set", args: { key: "helmetShake", value: "120" } })).value.now, "120", "normalize first, as the import does");
  for (const [key, value] of [["radioChat", "loud"], ["volMusic", "high"], ["voiceTune", {}], ["voiceTune", "x"], ["sndTune", 3], ["freeNull", "on"],
    ["steerSchema", 1], ["metrics", "on"], ["helmetShake", "999"], ["careerSlot", 1], ["bridgeToken", "x"], ["nope", 1]])
    assert.equal((await b.api.handle({ cmd: "set", args: { key, value } })).ok, false, key + " = " + JSON.stringify(value));
  assert.equal(w.store.has("steerSchema") || w.store.has("apex26.metrics") || w.store.has("voiceTune"), false, "nothing refused was written");
  assert.equal((await b.api.handle({ cmd: "set", args: { key: "radioChat" } })).error, "set needs a value");
});

// #11737 S1: the deny matcher works by camelCase word, so it hits only token/save/net/account-style rows of the real SPEC.
test("set: SET_KEY_DENY hits no real SPEC preference; speedVignette, lookCareer and cockpitTurnChaseLead are settable (#11737 S1)", async () => {
  const specSrc = fs.readFileSync(new URL("../../js/ui/settings-export.js", import.meta.url), "utf8");
  const keys = [...specSrc.matchAll(/\{ k: "([A-Za-z0-9_]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length > 200, "read the SPEC keys (" + keys.length + ")");
  const { api } = load({ search: "" });
  const hit = keys.filter((k) => api.SET_KEY_DENY.test(k));
  assert.deepEqual(hit, [], "the SPEC is a preference allowlist: no row is denied");
  for (const k of ["bridgeToken", "careerSlot", "saveSlots", "netRelay", "lobbyCode", "turnServer", "spotifyClient", "accountId", "career",
    "BRIDGE_TOKEN", "TURN_URL", "CAREER", "apex26.career", "apex26.careerProgress", "apex26.turnUrl", "my_career", "autosave", "savedGames",
    "network", "netcode", "bridgetoken", "iceTURNHost"])
    assert.equal(api.SET_KEY_DENY.test(k), true, k);
  for (const k of ["speedVignette", "camTuneTrack", "lookCareer", "cockpitTurnChaseLead", "returnToMenu", "internalScale"])
    assert.equal(api.SET_KEY_DENY.test(k), false, k);
  const w = wideDom();
  w.extra.SettingsExport.SPEC.push({ k: "speedVignette", lane: "json", def: false }, { k: "lookCareer", lane: "json", def: null, oneOf: [null] },
    { k: "cockpitTurnChaseLead", lane: "raw", def: "0.4" });
  const b = load({ search: "", extra: w.extra });
  const r = await b.api.handle({ cmd: "set", args: { key: "speedVignette", value: true } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value.now, true);
  assert.equal((await b.api.handle({ cmd: "set", args: { key: "cockpitTurnChaseLead", value: "0.6" } })).value.now, "0.6");
  const rd = await b.api.handle({ cmd: "settings", args: { op: "read" } });
  for (const k of ["speedVignette", "lookCareer", "cockpitTurnChaseLead"]) assert.ok(k in rd.value.settings, k + " is read");
});

// #11737 S2: a press that leaves a checkbox or radio short of `want` is an error, never value:true.
test("set: a checked radio set to false answers ok:false, stuck at true (#11737 S2)", async () => {
  const w = wideDom();
  w.box.type = "radio"; w.box.checked = true; w.box.onclick = () => { w.box.checked = true; };
  const b = load({ search: "", extra: w.extra });
  const r = await b.api.handle({ cmd: "set", args: { id: "pm-mirror", value: false } });
  assert.equal(r.ok, false);
  assert.equal(r.error, "pm-mirror stuck at true");
});

test("dom: the screen's visible ids / controls with boxes and labels; denied areas counted, never described (#7921 m5)", async () => {
  const w = wideDom();
  const pm = w.extra.document.getElementById("pausemenu");
  let y = 0;
  const box = (n) => { const r = { left: 10, top: (y += 20), width: 100, height: 18 }; n.getBoundingClientRect = () => r; for (const c of n.children) box(c); };
  box(w.extra.document.body);
  // A control wrapping a denied child: its label must not carry that child's text.
  const wrap = w.extra.document.getElementById("pm-units");
  const btn = { tagName: "BUTTON", nodeType: 1, hidden: false, parentElement: pm, id: "pm-wrap", textContent: "OPEN token-form SECRET", attrs: {}, dataset: {},
    getAttribute: (k) => btn.attrs[k] ?? null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }) };
  btn.children = [{ tagName: "SPAN", nodeType: 1, hidden: false, parentElement: btn, id: "pm-open-files-x", children: [], attrs: {}, getAttribute: () => null }];
  pm.children.push(btn);
  const b = load({ search: "", extra: w.extra });
  const d = await b.api.handle({ cmd: "dom" });
  const wrapped = d.value.nodes.find((n) => n.id === "pm-wrap");
  assert.equal(wrapped.text, undefined, "no label over a denied child");
  assert.equal(JSON.stringify(d.value).indexOf("SECRET"), -1);
  assert.equal(wrap.id, "pm-units");
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.equal(d.value.screen, "pause");
  assert.equal(d.value.root, "pausemenu");
  const ids = d.value.nodes.map((n) => n.id);
  assert.ok(ids.includes("pm-audio") && ids.includes("pm-units-sel") && ids.includes("pm-fov"), ids.join());
  assert.equal(ids.includes("pm-open-files"), false, "a denied control is not described");
  assert.equal(ids.includes("cr-x"), false, "outside the screen's root");
  assert.equal(d.value.refused, 2, "pm-open-files and the wrapped denied span");
  const audio = d.value.nodes.find((n) => n.id === "pm-audio");
  assert.deepEqual(plain(audio), { tag: "button", x: 10, y: audio.y, w: 100, h: 18, id: "pm-audio", control: true, text: "MUSIC & SOUND… Music, radio" });
  assert.equal(d.value.nodes.find((n) => n.id === "pm-tab-hud").role, "tab");
  w.extra.document.getElementById("pm-fov").hidden = true;
  assert.equal((await b.api.handle({ cmd: "dom" })).value.nodes.some((n) => n.id === "pm-fov"), false, "hidden is skipped");
  assert.equal((await b.api.handle({ cmd: "dom", args: { id: "pm-units" } })).value.count, 2, "under one element");
  assert.equal((await b.api.handle({ cmd: "dom", args: { id: "cr-x" } })).ok, false, "a denied root is refused");
  assert.equal((await b.api.handle({ cmd: "dom", args: { screen: "results" } })).ok, false, "a screen that is not up");
  assert.equal((await b.api.handle({ cmd: "dom", args: { screen: "nope" } })).ok, false);
  assert.equal(b.api.isRead({ cmd: "dom" }), true);
  assert.equal(pm.hidden, false);
});

test("settings: read / diff the SPEC rows minus the deny list; snapshot and restore in page memory only (#7921 m2)", async () => {
  const w = wideDom();
  w.extra.SettingsExport.SPEC.push({ k: "careerSlot", lane: "json", def: 0 }, { k: "bridgeToken", lane: "raw", def: null });
  const b = load({ search: "", extra: w.extra });
  const S = (args) => b.api.handle({ cmd: "settings", args });
  const r0 = await S({});
  assert.equal(r0.ok, true);
  assert.equal(r0.value.changed, 0);
  assert.equal(r0.value.settings.radioChat.value, "normal", "an unset key reads as its default");
  assert.equal("careerSlot" in r0.value.settings || "bridgeToken" in r0.value.settings, false, "the set deny list holds for reads");
  assert.equal(r0.value.settings.sndTune.value, null, "a computed default is unknown on the bridge");
  assert.equal((await S({ op: "snapshot" })).value.keys, 7, "info and noImport rows are never snapshot");
  const sizeBefore = w.store.size;
  await b.api.handle({ cmd: "set", args: { key: "radioChat", value: "chatty" } });
  await b.api.handle({ cmd: "set", args: { key: "buildWorker", value: "0" } });
  const d = await S({ op: "diff" });
  assert.deepEqual(plain(d.value.settings), { radioChat: { value: "chatty", def: "normal" }, buildWorker: { value: "0", def: "1" } });
  assert.equal(d.value.changed, 2);
  assert.deepEqual(plain((await S({ op: "diff", keys: ["radioChat", "nope"] })).value), { op: "diff", rows: 1, changed: 1,
    settings: { radioChat: { value: "chatty", def: "normal" } }, snapshotAt: d.value.snapshotAt, unknown: ["nope"] });
  const rs = await S({ op: "restore" });
  assert.deepEqual(plain(rs.value.restored).sort(), ["buildWorker", "radioChat"]);
  assert.equal(rs.value.reload, true);
  assert.equal(w.store.size, sizeBefore, "restore puts back unset keys as unset");
  assert.equal((await S({ op: "diff" })).value.changed, 0);
  assert.equal((await S({ op: "restore" })).value.restored.length, 0, "nothing moved: nothing written");
  // The real store answers a SettingsDefaults key's shipped default from get() / raw(): a snapshot must still record
  // "unset", or a restore would write the default to disk (#8418 review F1).
  const shippedDefaults = new Map([["radioChat", "normal"], ["buildWorker", "1"]]);
  const w2 = wideDom(), st = w2.store, G2 = w2.extra.GameStore.store;
  const real = { get: (k, d) => (st.has(k) ? st.get(k) : shippedDefaults.has(k) ? shippedDefaults.get(k) : d), getStored: (k) => st.get(k),
    set: G2.set, raw: (k, o) => (st.has(k) ? st.get(k) : o && o.storedOnly ? null : shippedDefaults.get(k.replace("apex26.", "")) ?? null), rawSet: G2.rawSet, rawDel: G2.rawDel };
  const b2 = load({ search: "", store: st, extra: Object.assign({}, w2.extra, { GameStore: { store: real }, SettingsDefaults: { has: (k) => shippedDefaults.has(k), get: (k) => shippedDefaults.get(k) } }) });
  const S2 = (args) => b2.api.handle({ cmd: "settings", args });
  assert.equal((await S2({})).value.changed, 0, "a shipped default is not CHANGED");
  await S2({ op: "snapshot" });
  await b2.api.handle({ cmd: "set", args: { key: "radioChat", value: "chatty" } });
  await b2.api.handle({ cmd: "set", args: { key: "buildWorker", value: "0" } });
  assert.equal(st.size, 2);
  await S2({ op: "restore" });
  assert.equal(st.size, 0, "both keys unset again, never written as their default");
  assert.equal((await S({ op: "wipe" })).ok, false);
  assert.equal((await S({ keys: "radioChat" })).ok, false);
  const fresh = load({ search: "", extra: w.extra });
  assert.equal((await fresh.api.handle({ cmd: "settings", args: { op: "restore" } })).error, 'no snapshot on this page: send settings {op:"snapshot"} first');
  assert.equal(b.api.isRead({ cmd: "settings", args: { op: "diff" } }), true);
  assert.equal(b.api.isRead({ cmd: "settings", args: { op: "restore" } }), false);
  assert.equal(b.api.isRead({ cmd: "settings", args: { op: "snapshot" } }), false, "snapshot is an ACTION: never beside a restore");
  assert.deepEqual(plain((await S({})).value.settings.voiceTune.value), { table: 2 }, "a whole-SPEC read lists a table by size");
});

// #11743 B1: a computed default with a `oneOf` (gfxSsao) is a single value, typed by its `oneOf`, never a "table".
test("set: gfxSsao (computed default + oneOf) takes \"0\" and refuses a value outside oneOf (#11743 B1)", async () => {
  const w = wideDom();
  w.extra.SettingsExport.SPEC.push({ k: "gfxSsao", lane: "raw", def: () => "1", oneOf: ["0", "1"] });
  const b = load({ search: "", extra: w.extra });
  const r = await b.api.handle({ cmd: "set", args: { key: "gfxSsao", value: "0" } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value.now, "0");
  assert.equal(w.store.get("apex26.gfxSsao"), "0");
  for (const value of ["2", 0, true, "off"]) {
    const x = await b.api.handle({ cmd: "set", args: { key: "gfxSsao", value } });
    assert.equal(x.ok, false, JSON.stringify(value));
    assert.equal(x.error, "gfxSsao must be one of 0, 1");
  }
  assert.equal(w.store.get("apex26.gfxSsao"), "0", "nothing refused was written");
  assert.equal((await b.api.handle({ cmd: "set", args: { key: "sndTune", value: "x" } })).error, "sndTune is a table: set it on its own screen",
    "a computed default with no oneOf is still a table");
});

// A stub of js/core/store.js's raw lane: a refused raw write lives on in `_rawOverrides`, and raw(k, {storedOnly})
// answers it without the shipped default; JSON reads hand out the cached object itself (store.js getStored).
function overrideStore(shippedDefaults) {
  const disk = new Map(), overrides = new Map(), cache = new Map();
  let failWrites = false;
  const localStorage = { getItem: (k) => disk.get(k) ?? null,
    setItem: (k, v) => { if (failWrites) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; } disk.set(k, String(v)); },
    removeItem: (k) => disk.delete(k) };
  const def = (k, o) => (o && o.storedOnly ? null : shippedDefaults.get(k.replace("apex26.", "")) ?? null);
  const store = {
    get: (k, d) => (cache.has(k) ? cache.get(k) : d), getStored: (k) => cache.get(k),
    set: (k, v) => { if (v === undefined) cache.delete(k); else cache.set(k, v); return true; },
    raw: (k, o) => (overrides.has(k) ? (overrides.get(k) ?? def(k, o)) : (disk.has(k) ? disk.get(k) : def(k, o))),
    rawSet: (k, v) => { try { localStorage.setItem(k, v); overrides.delete(k); return true; } catch (_) { overrides.set(k, String(v)); return false; } },
    rawDel: (k) => { disk.delete(k); overrides.delete(k); return true; } };
  return { disk, cache, store, localStorage, fail: (on) => { failWrites = on; } };
}

test("settings: a refused raw write of a shipped key reads back through the store's override (#11743 B2)", async () => {
  const shippedDefaults = new Map([["buildWorker", "1"]]);
  const o = overrideStore(shippedDefaults), w = wideDom();
  o.disk.set("apex26.buildWorker", "1");
  const b = load({ search: "", extra: Object.assign({}, w.extra, { GameStore: { store: o.store }, localStorage: o.localStorage,
    SettingsDefaults: { has: (k) => shippedDefaults.has(k), get: (k) => shippedDefaults.get(k) } }) });
  const S = (args) => b.api.handle({ cmd: "settings", args });
  await S({ op: "snapshot", keys: ["buildWorker"] });
  o.fail(true);
  assert.equal(o.store.rawSet("apex26.buildWorker", "0"), false, "the disk refused the write");
  assert.equal(o.disk.get("apex26.buildWorker"), "1", "the disk still holds the old value");
  const rd = await S({ keys: ["buildWorker"] });
  assert.equal(rd.value.settings.buildWorker.value, "0", "settings reports the value the game now runs on");
  assert.equal(rd.value.settings.buildWorker.changed, true);
  assert.deepEqual(plain((await S({ op: "diff" })).value.settings), { buildWorker: { value: "0", def: "1" } });
  o.fail(false);
  const rs = await S({ op: "restore", keys: ["buildWorker"] });
  assert.deepEqual(plain(rs.value.restored), ["buildWorker"], "restore sees the move the override made");
  assert.equal(o.store.raw("apex26.buildWorker"), "1");
});

test("settings: a snapshot holds a copy, so an in-place edit of the cached object is still restored (#11743 B3)", async () => {
  const o = overrideStore(new Map()), w = wideDom();
  o.cache.set("voiceTune", { pitch: 1 });
  const b = load({ search: "", extra: Object.assign({}, w.extra, { GameStore: { store: o.store }, localStorage: o.localStorage }) });
  const S = (args) => b.api.handle({ cmd: "settings", args });
  await S({ op: "snapshot", keys: ["voiceTune"] });
  o.cache.get("voiceTune").pitch = 2;   // a caller edits what getStored() handed out
  const rs = await S({ op: "restore", keys: ["voiceTune"] });
  assert.deepEqual(plain(rs.value.restored), ["voiceTune"]);
  assert.deepEqual(plain(o.cache.get("voiceTune")), { pitch: 1 }, "the snapshotted value is written back");
  o.cache.get("voiceTune").pitch = 3;   // the restored object is the store's now: the snapshot must not move with it
  assert.deepEqual(plain((await S({ op: "restore", keys: ["voiceTune"] })).value.restored), ["voiceTune"]);
  assert.deepEqual(plain(o.cache.get("voiceTune")), { pitch: 1 });
});

test("key goes to the focused element (allow-listed keys only); scroll moves the page or a visible element", async () => {
  const w = wideDom();
  const b = load({ search: "", extra: w.extra });
  const k = await b.api.handle({ cmd: "key", args: { key: "Escape" } });
  assert.equal(k.value.to, "pm-audio");
  assert.ok(w.log.includes("pm-audio:keydown=Escape") && w.log.includes("pm-audio:keyup=Escape"));
  assert.equal((await b.api.handle({ cmd: "key", args: { key: "Space", id: "pm-mirror" } })).value.to, "pm-mirror");
  assert.equal((await b.api.handle({ cmd: "key", args: { key: "F12" } })).ok, false);
  assert.equal((await b.api.handle({ cmd: "key", args: { key: "Enter", id: "pm-open-files" } })).ok, false, "no key into a denied area");
  w.extra.document.activeElement = w.extra.document.body;   // #career is on screen and nothing has the focus
  assert.equal((await b.api.handle({ cmd: "key", args: { key: "Enter" } })).error, "key refused: #career is on screen and nothing in it has the focus");
  assert.equal((await b.api.handle({ cmd: "scroll", args: { by: 120 } })).value.top, 120);
  assert.equal((await b.api.handle({ cmd: "scroll", args: { id: "pausemenu", to: "bottom" } })).value.top, 900);
  assert.equal((await b.api.handle({ cmd: "scroll", args: { id: "career", by: 10 } })).ok, false);
  await b.api.handle({ cmd: "scroll", args: { id: "pm-fov", into: true } });
  assert.ok(w.log.includes("pm-fov:into"));
  assert.equal((await b.api.handle({ cmd: "scroll", args: {} })).ok, false);
});

// DRIVING (#6397): `drive` hands the car to SoakRun's driver (JSON in, no policy function); this pins the command's
// argument contract, its goal verdict and the release paths. The driver itself: soak-run.test.mjs, drive-to-box-vm.
function fakeDriver(result = { reason: "box", inBox: true, policy: "box", ms: 900, laps: 0, steps: [{ phase: "lane" }] }) {
  const calls = [];
  let active = false;
  const S = {
    driving: () => active,
    drive(o) { calls.push(["drive", o]); active = true; return Promise.resolve(result).then((r) => { active = false; return r; }); },
    driveStop(why) { calls.push(["stop", why]); const was = active; active = false; return was ? { reason: why } : null; },
    driveStatus: () => ({ active, last: { reason: "box" } }),
  };
  const hud = { id: "hud-end-session", nodeType: 1, hidden: false, parentElement: null };
  const extra = { SoakRun: S, setTimeout, Date, document: { getElementById: (id) => (id === "hud-end-session" ? hud : null) } };
  return { S, calls, extra };
}

test("drive: JSON only — to:box drives into the box and reports the pit actions; bad shapes are refused up front", async () => {
  const d = fakeDriver();
  const b = load({ search: "", apex: { info: () => ({ state: "race" }) }, extra: d.extra });
  assert.ok(b.api.CMDS.drive, "drive is a bridge command");
  const r = await b.api.handle({ cmd: "drive", args: { to: "box" } });
  assert.equal(r.ok, true);
  assert.equal(r.value.ok, true, "the goal was met");
  assert.equal(r.value.inBox, true);
  assert.equal(r.value.state, "race");
  assert.deepEqual(plain(r.value.pitActions), ["hud-end-session"], "END TIME TRIAL is on screen for the next tap");
  assert.deepEqual(plain(d.calls[0]), ["drive", { to: "box", ms: 240000 }]);
  for (const args of [{}, { to: "pit" }, { to: "box", laps: 1 }, { laps: 0 }, { laps: 9 }, { laps: 1.5 }, { seconds: 0 }, { seconds: 9999 }, { policy: "x => x" }]) {
    const bad = await b.api.handle({ cmd: "drive", args });
    assert.equal(bad.ok, false, JSON.stringify(args));
  }
  const grid = await b.api.handle({ cmd: "drive", args: { to: "grid" } });
  assert.equal(grid.ok, false, "to:grid is refused with its reason");
  assert.equal(d.calls.length, 1, "a refused drive never reaches the driver");
});

test("drive: a missed goal reads ok:false so a batch stops before its tap; wait:false answers at once; stop releases", async () => {
  const d = fakeDriver({ reason: "timeout", inBox: false, policy: "box", steps: [] });
  const b = load({ search: "", apex: { info: () => ({ state: "race" }) }, extra: d.extra });
  const steps = [{ cmd: "drive", args: { to: "box" } }, { cmd: "tap", args: { id: "hud-end-session" } }];
  const out = (await b.api.handle({ cmd: "batch", args: { steps } })).value;
  assert.equal(out.length, 1, "the tap never ran");
  assert.equal(out[0].value.ok, false);
  const w = await b.api.handle({ cmd: "drive", args: { laps: 1, wait: false } });
  assert.equal(w.value.started, true);
  assert.deepEqual(plain(d.calls[1]), ["drive", { laps: 1, ms: 240000 }]);
  const s = await b.api.handle({ cmd: "drive", args: { stop: true } });
  assert.equal(s.ok, true);
  assert.equal(d.calls[2][0], "stop");
  assert.equal((await b.api.handle({ cmd: "drive", args: { status: true } })).value.active, false);
});

// #6417: the first snap after an idle gap read solid black. A canvas without preserveDrawingBuffer holds a frame only
// in the task that presented it; this fake clears it in the NEXT task, as the compositor does, so only a read made
// in present()'s own continuation sees the picture.
function presentingCanvas() {
  const st = { buffer: "black", reads: [], waits: [] };
  const waiters = [];
  const GLX = {
    softPresent: () => false,
    awaitSoftPresent(ms, mode) { st.waits.push([ms, mode]); return new Promise((res) => waiters.push(res)); },
  };
  const present = () => {
    st.buffer = "frame";
    for (const w of waiters.splice(0)) w("frame");
    setTimeout(() => { st.buffer = "black"; }, 0);   // composited: the drawing buffer is gone
  };
  const doc = {
    getElementById: (id) => (id === "game" ? { id: "game", width: 1600, height: 900, hidden: false } : null),
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => st.reads.push(st.buffer) }),
      toDataURL: () => "data:image/jpeg;base64,AAAA" }),
  };
  return { st, GLX, present, doc };
}

test("snap waits for the renderer's next present and reads it in that task, not a rAF later (#6417)", async () => {
  const f = presentingCanvas();
  const b = load({ search: "", extra: { document: f.doc, GLX: f.GLX, setTimeout, requestAnimationFrame: () => { throw new Error("no rAF read"); } } });
  const p = b.api.handle({ cmd: "snap", args: { w: 320 } });
  await flush();
  assert.deepEqual(plain(f.st.waits), [[1500, "frame"]], "a headed canvas waits for a frame from inside present()");
  assert.deepEqual(f.st.reads, [], "nothing is read before the game draws");
  setTimeout(f.present, 5);
  const r = await p;
  assert.equal(r.ok, true);
  assert.deepEqual(f.st.reads, ["frame"], "read while the presented frame is still in the buffer");
  assert.equal(r.value.fresh, "frame");
  // Nothing presents (paused): the read still answers, and says it is stale.
  const g = presentingCanvas();
  g.GLX.awaitSoftPresent = () => Promise.resolve("stale");
  const s = await load({ search: "", extra: { document: g.doc, GLX: g.GLX } }).api.handle({ cmd: "snap" });
  assert.equal(s.value.fresh, "stale");
});

test("#6581 tap waitMs: waits for a control to appear and be enabled, then taps; refusals never wait", async () => {
  const dom = menuDom();
  const b = load({ search: "", apex: dom.apex, extra: dom.extra });
  // TIME TRIAL opens SELECT 30 ms after its click: a tap on SELECT's GO in the same batch used to miss it.
  const out = (await b.api.handle({ cmd: "batch", args: { steps: [{ cmd: "tap", args: { id: "mb-tt" } }, { cmd: "tap", args: { id: "sel-go", waitMs: 2000 } }] } })).value;
  assert.deepEqual(plain(out.map((s) => [s.cmd, s.ok, s.value && s.value.tapped])), [["tap", true, "mb-tt"], ["tap", true, "sel-go"]]);
  assert.ok(out[1].value.waited >= 0 && out[1].value.waited < 2000, "it answered once the button was up");
  assert.ok(dom.log.includes("sel-go:click"));
  // Disabled, then enabled: pressed only once enabled.
  dom.els.get("rs-cancel").disabled = true;
  setTimeout(() => { dom.els.get("rs-cancel").disabled = false; }, 150);
  const en = await b.api.handle({ cmd: "tap", args: { id: "rs-cancel", waitMs: 2000 } });
  assert.equal(en.ok, true);
  assert.ok(en.value.waited >= 100, "waited for the enable");
  // Never appears: the miss names the wait. Capped at 30 s whatever is asked.
  const miss = await b.api.handle({ cmd: "tap", args: { id: "nowhere-at-all", waitMs: 300 } });
  assert.equal(miss.error, "#nowhere-at-all not in the page after 300 ms");
  // A denied area, a bad id or an ambiguous label fails at once: no wait cures it.
  const t0 = Date.now();
  assert.equal((await b.api.handle({ cmd: "tap", args: { id: "mb-career", waitMs: 5000 } })).error, "mb-career is refused: inside #mb-career (saves, career, net or the link)");
  assert.equal((await b.api.handle({ cmd: "tap", args: { id: "#x", waitMs: 5000 } })).ok, false);
  assert.ok(Date.now() - t0 < 1000, "refusals answer without waiting");
});

// A thread that also takes comment edits (PATCH /issues/comments/<id>), as the status post uses.
function editingGitHub() {
  const thread = [];
  const calls = [];
  const fetch = async (url, opts) => {
    calls.push({ url, method: opts.method, keepalive: opts.keepalive });
    const json = (status, body) => ({ status, ok: status < 300, json: async () => body, headers: { get: () => null } });
    const m = /\/issues\/comments\/(\d+)$/.exec(url);
    if (opts.method === "PATCH") {
      const c = m && thread.find((x) => x.id === Number(m[1]));
      if (!c) return json(404, { message: "Not Found" });
      c.body = JSON.parse(opts.body).body;
      return json(200, c);
    }
    if (opts.method === "POST") {
      const c = { id: 9000 + calls.length, created_at: HELLO_AT, author_association: "OWNER", body: JSON.parse(opts.body).body,
        issue_url: url.replace(/\/comments$/, "") };
      thread.push(c);
      return json(201, c);
    }
    if (m) { const c = thread.find((x) => x.id === Number(m[1])); return c ? json(200, c) : json(404, { message: "Not Found" }); }
    return json(200, thread.slice());
  };
  return { fetch, calls, thread };
}
const statusOf = (c) => JSON.parse(c.body.replace(/```apex-status\n|\n```/g, ""));

test("#6581 status: one apex-status comment, edited in place across reloads, never a new one per tick", async () => {
  const gh = editingGitHub(), store = new Map();
  const b = load({ tok: "tok", gh, store, apex: { info: () => ({ state: "menu" }) } });
  await flush();
  const id = await b.api.status();
  const statuses = () => gh.thread.filter((c) => c.body.startsWith("```apex-status"));
  assert.equal(statuses().length, 1);
  assert.equal(store.get("apex26.bridgeStatus"), "42:" + id, "the id is kept on the device, with its issue");
  const s1 = statusOf(statuses()[0]);
  assert.equal(s1.status, true);
  assert.equal(s1.linked, true);
  assert.equal(s1.state, "menu");
  assert.equal(s1.hello, HELLO_AT);
  for (const k of ["at", "sha", "screen", "visible", "driving", "served", "last"]) assert.ok(k in s1, k);
  // A command served since: the next tick edits the same comment and names it.
  gh.thread.push(cmd(77, { cmd: "ping" }));
  await b.api.pollOnce();
  assert.equal(await b.api.status(), id);
  assert.equal(statuses().length, 1, "edited, not posted again");
  assert.deepEqual(plain(statusOf(statuses()[0]).last), { id: 77, cmd: "ping", busy: false });
  assert.equal(gh.calls.at(-1).method, "PATCH");
  assert.match(gh.calls.at(-1).url, new RegExp("/repos/brycejmurrin/f1-game/issues/comments/" + id + "$"));
  // A reload (a fresh page, same device storage) edits the same comment.
  b.api.stop("reload");
  await flush();
  assert.equal(statusOf(statuses()[0]).linked, false, "the link's end is the last edit");
  assert.equal(statusOf(statuses()[0]).ended, "reload");
  const b2 = load({ tok: "tok", gh, store });
  await flush();
  assert.equal(await b2.api.status(), id);
  assert.equal(statuses().length, 1);
  // Someone deleted it: a 404 edit posts a fresh one and keeps its id.
  gh.thread.splice(gh.thread.indexOf(statuses()[0]), 1);
  const id2 = await b2.api.status();
  assert.notEqual(id2, id);
  assert.equal(statuses().length, 1);
  assert.equal(store.get("apex26.bridgeStatus"), "42:" + id2);
  // Another issue's id is never edited: a link on a new issue posts its own.
  store.set("apex26.bridgeStatus", "7:" + id2);
  const b3 = load({ tok: "tok", gh, store, search: "?apex=1&bridge=43" });
  await flush();
  assert.notEqual(await b3.api.status(), id2);
});

test("#6581 status is not a command: an apex-status comment is never picked up", () => {
  const { api } = load({ search: "" });
  const c = { id: 1, created_at: "2026-10-30T20:00:05Z", author_association: "OWNER", body: '```apex-status\n{"cmd":"reload"}\n```' };
  assert.deepEqual(plain(api.pickCommands([c], HELLO_AT, new Set())), []);
});

// A driver whose drive ends only when told to, the way a real touch, pause or stop ends SoakRun's.
function heldDriver() {
  const ends = [];
  let active = false;
  const S = {
    driving: () => active,
    drive() { active = true; return new Promise((res) => ends.push((reason) => { active = false; res({ reason, inBox: false, steps: [] }); })); },
    driveStop(why) { const e = ends.at(-1); if (e) e(why); return { reason: why }; },
    driveStatus: () => ({ active }),
  };
  const body = { kids: [], appendChild(n) { this.kids.push(n); n.remove = () => { this.kids = this.kids.filter((k) => k !== n); }; } };
  const document = { body, getElementById: () => null,
    createElement: (tag) => ({ tag, style: {}, attrs: {}, kids: [], on: {}, setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(n) { this.kids.push(n); }, addEventListener(t, f) { this.on[t] = f; } }) };
  return { S, ends, body, extra: { SoakRun: S, setTimeout, Date, document } };
}

test("#6581 drive shows a CLAUDE DRIVING banner while it holds the car, gone on any end", async () => {
  const d = heldDriver();
  const b = load({ search: "", apex: { info: () => ({ state: "race" }) }, extra: d.extra });
  const banner = () => d.body.kids.find((k) => k.id === "apex-bridge-driving");
  assert.equal(banner(), undefined);
  assert.equal((await b.api.handle({ cmd: "drive", args: { laps: 1, wait: false } })).ok, true);
  assert.match(banner().textContent, /^CLAUDE DRIVING/);
  assert.equal(banner().style.cssText.includes("pointer-events:none"), true, "a touch still reaches the game and ends the drive");
  assert.equal(banner().attrs.role, "status");
  assert.ok(/^apex-bridge(-|$)/.test(banner().id), "inside the TAP_DENY link area");
  d.ends[0]("touch");
  await flush();
  assert.equal(banner(), undefined, "a real touch hands the car back and the banner goes");
  // A drive replaced by a newer one: the first one's end leaves the newer drive's banner up.
  await b.api.handle({ cmd: "drive", args: { laps: 1, wait: false } });
  await b.api.handle({ cmd: "drive", args: { seconds: 30, wait: false } });
  d.ends[1]("replaced");
  await flush();
  assert.ok(banner(), "the newer drive still owns it");
  await b.api.handle({ cmd: "drive", args: { stop: true } });
  await flush();
  assert.equal(banner(), undefined, "stop removes it");
  assert.equal(d.body.kids.length, 0);
});

test("#6581 when: waits for a screen, state or visibility; ok:false stops the batch; one condition only", async () => {
  const dom = menuDom();
  const b = load({ search: "", apex: dom.apex, extra: dom.extra });
  const out = (await b.api.handle({ cmd: "batch", args: { steps: [{ cmd: "tap", args: { id: "mb-tt" } }, { cmd: "when", args: { screen: "select", ms: 2000 } }, { cmd: "screen" }] } })).value;
  assert.deepEqual(plain(out.map((s) => [s.cmd, s.ok, s.value.ok ?? null])), [["tap", true, true], ["when", true, true], ["screen", true, null]]);
  assert.equal(out[1].value.screen, "select");
  const miss = (await b.api.handle({ cmd: "batch", args: { steps: [{ cmd: "when", args: { state: "race", ms: 200 } }, { cmd: "ping" }] } })).value;
  assert.equal(miss.length, 1, "a when that never came true stops the batch");
  assert.equal(miss[0].value.ok, false);
  assert.equal(miss[0].value.state, "menu");
  for (const args of [{}, { screen: "select", state: "menu" }, { screen: "nowhere" }, { visible: 3 }, { visible: "../x" }]) {
    assert.equal((await b.api.handle({ cmd: "when", args })).ok, false, JSON.stringify(args));
  }
  assert.equal((await b.api.handle({ cmd: "when", args: { visible: true, ms: 0 } })).value.ok, true);
});

test("#6581 status cadence (Bryce's D4): first edit 5 s after hello, 15 s while a command runs, 60 s idle, never postponed", async () => {
  const timers = [];
  let now = 1_000_000;
  const clock = { now: () => now };
  const FakeDate = class extends Date { static now() { return clock.now(); } };
  const gh = editingGitHub();
  const b = load({ tok: "tok", gh, extra: { Date: FakeDate, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } } });
  await flush();
  const statusTimers = () => timers.filter((t) => [5000, 15000, 60000].includes(t.ms)).map((t) => t.ms);
  assert.deepEqual(statusTimers(), [5000]);
  assert.equal(b.api.statusDue(), now + 5000);
  // A command starts at +1 s: the 5 s edit is sooner than 15 s, so it stands.
  now += 1000;
  gh.thread.push(cmd(77, { cmd: "ping" }));
  await b.api.pollOnce();
  assert.equal(b.api.statusDue(), 1_000_000 + 5000, "a command never postpones a due edit");
  // The 5 s edit fires while idle: the next one is 60 s out.
  now += 4000;
  await timers.find((t) => t.ms === 5000).fn();
  assert.deepEqual(statusTimers(), [5000, 60000]);
  assert.equal(statusOf(gh.thread.find((c) => c.body.startsWith("```apex-status"))).last.id, 77);
  // A command arriving pulls the next edit in to 15 s.
  now += 2000;
  gh.thread.push(cmd(78, { cmd: "ping" }));
  await b.api.pollOnce();
  assert.equal(b.api.statusDue(), now + 15000);
});

test("#6581 handsOff drive: passed to the driver, and the banner carries a big STOP that ends the drive", async () => {
  const d = heldDriver();
  const calls = [];
  const drive0 = d.S.drive;
  d.S.drive = (o) => { calls.push(o); return drive0(o); };
  const b = load({ search: "", apex: { info: () => ({ state: "race" }) }, extra: d.extra });
  assert.equal((await b.api.handle({ cmd: "drive", args: { laps: 1, handsOff: "yes" } })).ok, false, "handsOff takes a boolean");
  await b.api.handle({ cmd: "drive", args: { laps: 1, wait: false, handsOff: true } });
  assert.equal(calls[0].handsOff, true);
  const banner = d.body.kids.find((k) => k.id === "apex-bridge-driving");
  assert.equal(banner.textContent, "CLAUDE DRIVING · HANDS OFF ");
  const stop = banner.kids.find((k) => k.id === "apex-bridge-driving-stop");
  assert.equal(stop.textContent, "STOP");
  const css = Object.fromEntries(stop.style.cssText.split(";").filter(Boolean).map((d) => d.split(":")));
  assert.equal(css["pointer-events"], "auto", "the one place a touch is taken");
  assert.equal(css["min-height"], "56px", "big enough to hit without looking");
  stop.on.click();
  await flush();
  assert.equal(d.body.kids.length, 0, "STOP ended the drive and the banner went with it");
  // The default drive keeps today's behaviour: no handsOff, no STOP.
  await b.api.handle({ cmd: "drive", args: { laps: 1, wait: false } });
  assert.equal(calls[1].handsOff, undefined);
  assert.equal(d.body.kids[0].kids.length, 0);
});

// A mini page for `rects` / `overlaps`: fixed boxes, one hidden, one inside a denied area.
function rectDom() {
  const box = (id, x, y, w, h, extra = {}) => ({ id, nodeType: 1, hidden: false, parentElement: null,
    getBoundingClientRect: () => ({ left: x, top: y, width: w, height: h }), ...extra });
  const els = {
    "hud-speed": box("hud-speed", 600, 300, 120, 60),
    "steer-right": box("steer-right", 700, 280, 140, 100),
    "hud-pos": box("hud-pos", 10, 10, 80, 30),
    "hud-gone": box("hud-gone", 0, 0, 50, 50, { hidden: true }),
    "mb-career": box("mb-career", 0, 0, 100, 40),
  };
  const document = { getElementById: (id) => els[id] || null };
  return { document, getComputedStyle: () => ({ fontSize: "14px", display: "block", visibility: "visible" }) };
}

test("#6581 rects + overlaps: device boxes for listed ids only; denied, missing and hidden ids say so", async () => {
  const b = load({ search: "", extra: rectDom() });
  const r = await b.api.handle({ cmd: "rects", args: { ids: ["hud-speed", "hud-gone", "nowhere", "mb-career"] } });
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.value.rects), [
    { id: "hud-speed", x: 600, y: 300, w: 120, h: 60, visible: true, fontSize: "14px" },
    { id: "hud-gone", x: 0, y: 0, w: 50, h: 50, visible: false, fontSize: "14px" },
    { id: "nowhere", missing: true },
    { id: "mb-career", refused: true },
  ]);
  assert.deepEqual(plain(r.value.viewport), [844, 390]);
  const o = await b.api.handle({ cmd: "overlaps", args: { ids: ["hud-speed", "steer-right", "hud-pos", "hud-gone"] } });
  assert.deepEqual(plain(o.value.overlaps), [{ a: "hud-speed", b: "steer-right", x: 700, y: 300, w: 20, h: 60, area: 1200 }], "#6518: SPEED under STEER RIGHT");
  assert.deepEqual(plain(o.value.skipped), ["hud-gone"]);
  for (const args of [{}, { ids: [] }, { ids: new Array(41).fill("hud-pos") }, { ids: ["#hud-pos"] }, { ids: ["div > span"] }, { ids: [7] }]) {
    assert.equal((await b.api.handle({ cmd: "rects", args })).ok, false, JSON.stringify(args));
  }
});

test("#6581 wake lock: held once linked, asked again when visible, released at the link's end; reported in facts and status", async () => {
  const locks = [];
  const wakeLock = { request: async (kind) => { const l = { kind, released: false, release: async () => { l.released = true; } }; locks.push(l); return l; } };
  const listeners = {};
  const document = { hidden: false, addEventListener: (t, f) => { listeners[t] = f; }, removeEventListener: (t) => { delete listeners[t]; },
    getElementById: () => null, querySelector: () => null };
  const gh = editingGitHub();
  const b = load({ tok: "tok", gh, extra: { document, navigator: { userAgent: "test", gpu: {}, wakeLock } } });
  await flush(); await flush();
  assert.equal(locks.length, 1);
  assert.equal(locks[0].kind, "screen");
  assert.deepEqual(plain(b.api.facts().wakeLock), { supported: true, held: true, refused: null });
  await b.api.status();
  assert.equal(statusOf(gh.thread.find((c) => c.body.startsWith("```apex-status"))).wake, true);
  // iOS drops it while hidden; back to visible asks again.
  locks[0].released = true;
  document.hidden = false;
  listeners.visibilitychange();
  await flush();
  assert.equal(locks.length, 2);
  b.api.stop("done");
  assert.equal(locks[1].released, true, "released when the link ends");
  // No Wake Lock API: nothing is asked, and facts say so.
  const plainPage = load({ search: "" });
  assert.deepEqual(plain(plainPage.api.facts().wakeLock), { supported: false, held: false, refused: null });
});

// CONCURRENCY + PLANS (#6582): READs answer beside one FIFO ACTION; plans are named data run through handle().
const replies = (gh) => gh.thread.filter((c) => c.body.startsWith("```apex-result")).map((c) => JSON.parse(c.body.replace(/```apex-result\n|\n```/g, ""))).filter((r) => r.re);

test("#6582 a READ and drive {stop} answer while a drive runs; ACTIONs never overlap and reload waits its turn", async () => {
  const d = heldDriver();
  const gh = fakeGitHub();
  const calls = [];
  const apex = { info: () => ({ state: "race" }), perf: () => ({ fps: 60 }), go: () => { calls.push("go"); return "race"; } };
  const b = load({ tok: "tok", gh, apex, extra: { ...d.extra, setTimeout: () => 0, document: { getElementById: () => null } } });
  await flush();
  gh.thread.push(cmd(1, { cmd: "drive", args: { laps: 1 } }), cmd(2, { cmd: "call", args: { method: "go" } }), cmd(3, { cmd: "reload" }),
    cmd(4, { cmd: "call", args: { method: "perf" } }), cmd(5, { cmd: "drive", args: { status: true } }));
  gh.bump();
  assert.equal(await b.api.pollOnce(), 5, "the poll returns once all five are dispatched, not when the drive ends");
  for (let i = 0; i < 5; i++) await flush();
  assert.deepEqual(plain(replies(gh).map((r) => r.re).sort()), [4, 5], "the READs answered; the drive still runs");
  assert.equal(replies(gh).find((r) => r.re === 5).ok, true);
  assert.deepEqual(calls, [], "the second ACTION waits for the first");
  gh.thread.push(cmd(6, { cmd: "drive", args: { stop: true } }));
  gh.bump();
  await b.api.pollOnce();
  await b.api.drain();
  assert.deepEqual(plain(replies(gh).map((r) => r.re)), [4, 5, 6, 1, 2, 3], "stop served during the drive; then go, then reload, in order");
  assert.equal(replies(gh).find((r) => r.re === 1).value.reason, "bridge");
  assert.deepEqual(calls, ["go"]);
});

test("#6582 the READ class: listed commands, drive stop/status, and only allow-set calls with read-only args", () => {
  const { api } = load({ search: "" });
  const R = (cmd, args) => api.isRead({ cmd, args });
  for (const c of ["ping", "facts", "display", "geom", "frames", "screen", "snap"]) assert.equal(R(c), true, c);
  for (const c of ["tap", "nav", "set", "key", "scroll", "drive", "reload", "path", "bench", "gpuTest", "recorder", "batch", "wait", "when", "plan", "nope"]) assert.equal(R(c, {}), false, c);
  assert.equal(R("ledger", {}), true); assert.equal(R("ledger", { on: true }), false); assert.equal(R("ledger", { reset: true }), false);
  assert.equal(R("drive", { stop: true }), true);
  assert.equal(R("drive", { status: true }), true);
  assert.equal(R("call", { method: "perf" }), true);
  assert.equal(R("call", { method: "perf", args: [{ reset: true }] }), false, "perf with an arg resets spans");
  assert.equal(R("call", { method: "diag" }), false, "diag downloads by default");
  assert.equal(R("call", { method: "diag", args: [{ download: false }] }), true);
  assert.equal(R("call", { method: "renderScale", args: [0.5] }), false);
  assert.equal(R("call", { method: "frametimeBench", args: ["reset"] }), false);
  assert.equal(R("call", { method: "race" }), false);
  assert.equal(R("call", { method: "constructor" }), false);
  // Every allow-set name is a real __apex method, so a rename cannot leave a stale READ.
  const src = ["apex.js", "apex-lobby.js", "apex-cam.js"].map((f) => fs.readFileSync(new URL("../../js/agent/" + f, import.meta.url), "utf8")).join("\n");
  for (const m of Object.keys(api.CALL_READ)) assert.match(src, new RegExp("^\\s*" + m + "(\\s*:|\\()", "m"), m);
});

test("#6582 plans: data steps of CMDS only, under the caps; unknown names and bad args refused", () => {
  const { api } = load({ search: "" });
  assert.deepEqual(Object.keys(api.PLANS).sort(), ["hudAudit", "lightsOutSample", "raceSample", "soakRestarts", "steadySample", "ttEndGarage"]);
  for (const name of Object.keys(api.PLANS)) {
    const [, steps] = api.planSteps(name, {});
    assert.ok(steps.length >= 1 && steps.length <= api.PLAN_STEPS_MAX, name);
    for (const s of steps) {
      assert.ok(Object.prototype.hasOwnProperty.call(api.CMDS, s.cmd), name + ": " + s.cmd);
      assert.ok(!["plan", "batch", "reload", "path", "bench"].includes(s.cmd), name + " ends the page or nests: " + s.cmd);
      if (s.cmd === "call") assert.ok(api.callAllowed(s.args.method), s.args.method);
    }
  }
  const tt = plain(api.planSteps("ttEndGarage", {})[1]);
  assert.deepEqual(tt.map((s) => s.cmd), ["nav", "drive", "when", "tap", "tap", "when", "tap", "screen", "snap"]);
  assert.deepEqual(tt.slice(3, 5).map((s) => s.args.id), ["hud-end-session", "hud-end-session"], "END SESSION asks first (#16039)");
  assert.deepEqual(plain(api.planSteps("raceSample", { track: "spa", seconds: 5 })[0]), { track: "spa", seconds: 5 });
  const soak = api.planSteps("soakRestarts", { track: "spa", cycles: 5 });
  assert.deepEqual(plain(soak[0]), { track: "spa", cycles: 5 });
  assert.equal(soak[1].length, 35);
  assert.equal(soak[1].filter((s) => s.cmd === "call" && s.args.method === "race").length, 5);
  const cycle = soak[1].slice(0, 7);
  assert.deepEqual(plain(cycle.map((s) => (s.cmd === "call" ? s.args.method : s.cmd))), ["race", "when", "go", "wait", "perf", "tlxMem", "texCensus"]);
  for (const s of cycle) if (s.cmd === "call") assert.ok(api.callAllowed(s.args.method), s.args.method);
  assert.deepEqual(plain(api.planSteps("soakRestarts", {})[0]), { track: "monza", cycles: 3 });
  assert.throws(() => api.planSteps("soakRestarts", { cycles: 6 }), /1-5/);
  assert.throws(() => api.planSteps("soakRestarts", { cycles: 0 }), /1-5/);
  assert.throws(() => api.planSteps("eval", {}), /unknown plan: eval/);
  assert.throws(() => api.planSteps("constructor", {}), /unknown plan/);
  assert.throws(() => api.planSteps("raceSample", { track: "../x" }), /track id/);
  assert.throws(() => api.planSteps("raceSample", { seconds: 999 }), /1-60/);
  assert.throws(() => api.planSteps("hudAudit", { steps: [] }), /takes no args/);
});

test("#15640 lightsOutSample and steadySample start on the lights and read the governor at both ends", async () => {
  const names = (steps) => plain(steps.map((s) => (s.cmd === "call" ? s.args.method : s.cmd)));
  const { api } = load({ search: "" });
  const [la, lights] = api.planSteps("lightsOutSample", {}), [sa, steady] = api.planSteps("steadySample", {});
  assert.deepEqual(names(lights), ["display", "race", "when", "when", "gov", "frames", "gov"], "no go: the lights run");
  assert.deepEqual(names(steady), ["display", "race", "when", "when", "wait", "gov", "frames", "gov"]);
  assert.deepEqual([la.seconds, sa.seconds], [10, 60]);
  for (const s of [lights, steady]) assert.equal(s[3].args.state, "race", "green comes from the game, not the plan");
  assert.ok(steady[4].args.ms >= 10000, "10 s after green");
  assert.equal(api.isRead({ cmd: "gov" }), true);

  for (const name of ["lightsOutSample", "steadySample"]) {
    let t = 0, reads = 0, moves = 0, queue = 9, went = 0;
    const apex = { info: () => ({ state: reads++ > 6 ? "race" : "count" }), race: () => ({ ok: true }), go: () => { went++; },
      renderScale: (o) => (o && o.lite ? { scale: 1 - moves / 10, tier: 0 } : null) };
    const b = load({ search: "", apex, extra: { clearTimeout, setTimeout: (fn, ms) => setTimeout(fn, ms >= 60000 ? ms : 1),
      requestAnimationFrame: (cb) => setImmediate(() => { moves = 2; queue = 0; cb((t += 500)); }),
      PerfGov: { scaleMoves: () => moves }, CarDraw: { instance: () => ({ deferredCarWarm: () => queue }) } } });
    const r = await b.api.handle({ cmd: "plan", args: { name, args: { seconds: 1 } } });
    assert.equal(r.value.ok, true, JSON.stringify(r.value.steps));
    assert.equal(went, 0);
    assert.deepEqual(plain(r.value.steps.filter((s) => s.cmd === "gov").map((s) => s.value)), [
      { state: "race", scale: 1, scaleMoves: 0, tier: 0, warmQueue: 9 }, { state: "race", scale: 0.8, scaleMoves: 2, tier: 0, warmQueue: 0 }], name);
  }
});

test("#6582 plan: stops at its first failing step and reports it; an unknown plan is refused", async () => {
  const dom = menuDom();
  const b = load({ search: "", apex: dom.apex, extra: { ...dom.extra, clearTimeout } });
  assert.equal((await b.api.handle({ cmd: "plan", args: { name: "nope" } })).ok, false);
  const r = await b.api.handle({ cmd: "plan", args: { name: "ttEndGarage" } });
  assert.equal(r.ok, true);
  assert.equal(r.value.ok, false);
  assert.equal(r.value.failed, 1, "nav arrived; the drive had no driver");
  assert.deepEqual(plain(r.value.steps.map((s) => [s.cmd, s.ok])), [["nav", true], ["drive", false]], "nothing after the failure ran");
  assert.equal(r.value.steps[1].error, "SoakRun.drive unavailable");
});

test("#6582 plan: runs to the end; a long value is cut so the summary fits", async () => {
  let t = 0;
  const big = "x".repeat(59000);
  const apex = { info: () => ({ state: "race" }), race: () => ({ ok: true }), go: () => "race", perf: () => big };
  const b = load({ search: "", apex, extra: { setTimeout, clearTimeout, requestAnimationFrame: (cb) => setImmediate(() => cb((t += 500))) } });
  const r = await b.api.handle({ cmd: "plan", args: { name: "raceSample", args: { seconds: 1 } } });
  assert.equal(r.ok, true);
  assert.equal(r.value.ok, true, JSON.stringify(r.value.steps.map((s) => s.error || s.cmd)));
  assert.equal(r.value.steps.length, 8);
  const last = r.value.steps[7];
  assert.equal(last.cut > 59000, true, "the big value was cut to a head");
  assert.ok(JSON.stringify(r).length < 60000);
});

test("#6582 when visible:<id> waits for an element; a timeout answers ok:false cleanly", async () => {
  const dom = menuDom();
  const b = load({ search: "", apex: dom.apex, extra: dom.extra });
  const miss = await b.api.handle({ cmd: "when", args: { visible: "sel-go", ms: 150 } });
  assert.equal(miss.ok, true);
  assert.equal(miss.value.ok, false);
  assert.equal(miss.value.visible, false);
  assert.ok(miss.value.waited >= 100);
  setTimeout(() => { dom.els.get("overlay").hidden = true; dom.els.get("select").hidden = false; }, 50);
  const hit = await b.api.handle({ cmd: "when", args: { visible: "sel-go", ms: 2000 } });
  assert.equal(hit.value.ok, true);
  assert.equal(hit.value.id, "sel-go");
});

test("#6581 review: the link's end always lands — queued behind an in-flight edit, and in the first seconds to the stored id", async () => {
  const gh = editingGitHub(), store = new Map();
  let hold = null;
  const fetch = async (url, opts) => {
    if (opts.method === "PATCH" && hold === "arm") await new Promise((res) => { hold = res; });
    return gh.fetch(url, opts);
  };
  const b = load({ tok: "tok", gh: { fetch }, store });
  await flush();
  const id = await b.api.status();
  hold = "arm";
  const inFlight = b.api.status();   // a tick's edit, held at the network
  await flush();
  b.api.stop("ended on the phone");   // the link ends while it is in flight
  hold();
  await inFlight;
  await flush(); await flush();
  const last = statusOf(gh.thread.find((c) => c.id === id));
  assert.equal(last.linked, false, "the queued final edit ran after the in-flight one");
  assert.equal(last.ended, "ended on the phone");
  assert.equal(gh.calls.at(-1).keepalive, true, "the final edit survives a reload");
  // A reload in the first 5 s (no tick yet on this page): the end still edits the comment stored on the device.
  const b2 = load({ tok: "tok", gh: { fetch }, store });
  await flush();
  b2.api.stop("reload");
  await flush(); await flush();
  assert.equal(statusOf(gh.thread.find((c) => c.id === id)).ended, "reload");
  assert.equal(gh.thread.filter((c) => c.body.startsWith("```apex-status")).length, 1);
});

test("#6581 review: a rate-limited status edit (403 / 429) slows the cadence instead of hammering at 15 s", async () => {
  const timers = [];
  const gh = editingGitHub();
  const fetch = async (url, opts) => (opts.method === "POST" && JSON.parse(opts.body).body.startsWith("```apex-status")
    ? { status: 429, ok: false, json: async () => ({}), headers: { get: () => null } } : gh.fetch(url, opts));
  const b = load({ tok: "tok", gh: { fetch }, extra: { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } } });
  await flush();
  const last = () => timers.filter((t) => t.ms !== b.api.REQ_MS && t.ms !== b.api.CMD_MS).at(-1);   // not a request's or a command's own ceiling (#7491, #11369)
  await timers.find((t) => t.ms === 5000).fn();
  assert.equal(last().ms, 300000, "the next edit waits 5 min");
  gh.thread.push(cmd(80, { cmd: "ping" }));
  await b.api.pollOnce();
  assert.equal(last().ms, 300000, "a command does not pull a rate-limited edit back to 15 s");
});

test("#6581 review: tap waitMs is capped at 30 s; a link end mid-drive removes the banner", async () => {
  const dom = menuDom();
  const b = load({ search: "", apex: dom.apex, extra: dom.extra });
  assert.equal((await b.api.handle({ cmd: "tap", args: { id: "nowhere-at-all", waitMs: 1 } })).error, "#nowhere-at-all not in the page after 1 ms");
  // A clock that jumps 10 s per read: an asked-for 1e9 ms gives up at the 30 s cap, not never.
  let t = 0;
  const Jumpy = class extends Date { static now() { return (t += 10000); } };
  const capped = load({ search: "", apex: dom.apex, extra: { ...dom.extra, Date: Jumpy } });
  assert.equal((await capped.api.handle({ cmd: "tap", args: { id: "nowhere-at-all", waitMs: 1e9 } })).error, "#nowhere-at-all not in the page after 30000 ms");
  // The link ends while Claude drives: SoakRun lets go and the banner goes.
  const d = heldDriver();
  const gh = editingGitHub();
  const linked = load({ tok: "tok", gh, apex: { info: () => ({ state: "race" }) }, extra: d.extra });
  await flush();
  await linked.api.handle({ cmd: "drive", args: { laps: 1, wait: false } });
  assert.ok(d.body.kids.some((k) => k.id === "apex-bridge-driving"));
  linked.api.stop("ended on the phone");
  await flush();
  assert.equal(d.body.kids.some((k) => k.id === "apex-bridge-driving"), false);
});

test("#6636: ending the link stops a running batch — no later step runs, above all no later drive", async () => {
  const d = heldDriver();
  const drives = [];
  const drive0 = d.S.drive;
  d.S.drive = (o) => { drives.push(o); return drive0(o); };
  const b = load({ tok: "tok", gh: editingGitHub(), apex: { info: () => ({ state: "race" }) }, extra: d.extra });
  await flush();
  const p = b.api.handle({ cmd: "batch", args: { steps: [{ cmd: "wait", args: { ms: 150 } }, { cmd: "drive", args: { laps: 1, wait: false } }, { cmd: "ping" }] } });
  b.api.stop("ended on the phone");   // TAP TO END while the first step waits
  const r = await p;
  assert.deepEqual(plain(r.value.map((s) => [s.cmd, s.ok])), [["wait", true], ["drive", false]]);
  assert.equal(r.value[1].error, "the link ended");
  assert.equal(drives.length, 0, "the car is never taken after the link ended");
});

test("security review: a stored status id is edited only once it reads back as this issue's apex-status comment", async () => {
  const gh = editingGitHub(), store = new Map();
  gh.thread.push({ id: 555, created_at: HELLO_AT, author_association: "OWNER", body: "decision: A", issue_url: "https://api.github.com/repos/brycejmurrin/f1-game/issues/42" });
  store.set("apex26.bridgeStatus", "42:555");
  const b = load({ tok: "tok", gh, store });
  await flush();
  const id = await b.api.status();
  assert.notEqual(id, 555);
  assert.equal(gh.thread.find((c) => c.id === 555).body, "decision: A", "Bryce's comment is never overwritten");
  assert.equal(store.get("apex26.bridgeStatus"), "42:" + id);
  // A rejected token ends the link without a final edit that could only fail.
  const before = gh.calls.length;
  b.api.stop("token rejected");
  await flush();
  assert.equal(gh.calls.length, before);
});

test("security review: visibility edits honour a rate limit and a 5 s floor", async () => {
  let now = 1_000_000;
  const FakeDate = class extends Date { static now() { return now; } };
  const listeners = {};
  const document = { hidden: false, addEventListener: (t, f) => { listeners[t] = f; }, removeEventListener() {}, getElementById: () => null, querySelector: () => null };
  const gh = editingGitHub();
  const b = load({ tok: "tok", gh, extra: { Date: FakeDate, document } });
  await flush();
  await b.api.status();
  const patches = () => gh.calls.filter((c) => c.method === "PATCH" || (c.method === "POST" && c.url.endsWith("/comments"))).length;
  const n0 = patches();
  now += 1000; document.hidden = true; listeners.visibilitychange(); await flush();
  assert.equal(patches(), n0, "under 5 s since the last edit: no edit");
  now += 5000; listeners.visibilitychange(); await flush(); await flush();
  assert.equal(patches(), n0 + 1);
  assert.equal(gh.calls.at(-1).keepalive, true, "a hidden page's edit carries keepalive");
});

test("security review: wake lock asks once while a request is pending, and an older sentinel is released", async () => {
  let resolveReq = null;
  const reqs = [];
  const wakeLock = { request: () => { reqs.push(1); return new Promise((res) => { resolveReq = res; }); } };
  const listeners = {};
  const document = { hidden: false, addEventListener: (t, f) => { listeners[t] = f; }, removeEventListener() {}, getElementById: () => null, querySelector: () => null };
  const b = load({ tok: "tok", gh: editingGitHub(), extra: { document, navigator: { userAgent: "test", gpu: {}, wakeLock } } });
  await flush();
  listeners.visibilitychange();   // a flip while the first request is pending
  assert.equal(reqs.length, 1);
  const l = { released: false, release: async () => { l.released = true; } };
  resolveReq(l);
  await flush();
  b.api.stop("done");
  assert.equal(l.released, true, "nothing is left holding the screen awake");
});

test("security review: a hands-off drive needs its STOP on screen and is capped at 300 s; rects never says whether a denied id exists", async () => {
  const d = heldDriver();
  const drives = [];
  const drive0 = d.S.drive;
  d.S.drive = (o) => { drives.push(o); return drive0(o); };
  const noBody = { ...d.extra, document: { getElementById: () => null } };
  const b = load({ search: "", apex: { info: () => ({ state: "race" }) }, extra: noBody });
  assert.equal((await b.api.handle({ cmd: "drive", args: { laps: 1, handsOff: true } })).error, "drive.handsOff needs the STOP banner on screen (no page body)");
  assert.equal(drives.length, 0, "the car is never taken without a STOP");
  const ok = load({ search: "", apex: { info: () => ({ state: "race" }) }, extra: d.extra });
  assert.equal((await ok.api.handle({ cmd: "drive", args: { seconds: 400, handsOff: true } })).ok, false, "over 300 s refused");
  await ok.api.handle({ cmd: "drive", args: { laps: 1, wait: false, handsOff: true } });
  assert.equal(drives[0].ms, 240000);
  await ok.api.handle({ cmd: "drive", args: { stop: true } });
  const r = await load({ search: "", extra: rectDom() }).api.handle({ cmd: "rects", args: { ids: ["mb-career", "career-not-in-page"] } });
  assert.deepEqual(plain(r.value.rects), [{ id: "mb-career", refused: true }, { id: "career-not-in-page", refused: true }]);
});

test("#6582 a running plan stops when the link ends: no step after stop(), so it never acts beside the next run", async () => {
  let release;
  const calls = [];
  const apex = { info: () => ({ state: "menu" }), race: () => { calls.push("race"); return new Promise((res) => { release = res; }); },
    go: () => { calls.push("go"); return "race"; } };
  const b = load({ tok: "tok", apex, extra: { setTimeout, clearTimeout } });
  await flush();
  assert.equal(b.api.active(), true);
  const p = b.api.handle({ cmd: "plan", args: { name: "raceSample", args: { seconds: 1 } } });
  for (let i = 0; i < 5 && !release; i++) await flush();
  assert.equal(typeof release, "function", "the plan reached its race step");
  b.api.stop("badge tap");
  release({ ok: true });
  const r = await p;
  assert.equal(r.value.ok, false);
  assert.equal(r.value.failed, 3);
  assert.equal(r.value.steps[3].error, "link ended");
  assert.deepEqual(calls, ["race"], "go never ran after the link ended");
});

test("#6582 outbox: a failed reply is retried one per poll, at most OUTBOX_TRIES times; 403/429 backs off 60 s; the outbox is capped", async () => {
  const gh = fakeGitHub();
  let limited = false;
  const posts = [];
  const fetch = async (url, opts) => {
    if (limited && opts.method === "POST") { posts.push(JSON.parse(opts.body).body); return { status: 429, ok: false, json: async () => ({ message: "secondary rate limit" }), headers: { get: () => null } }; }
    return gh.fetch(url, opts);
  };
  const b = load({ tok: "tok", gh: { ...gh, fetch }, extra: { setTimeout: () => 0 } });
  await flush();
  limited = true;
  gh.thread.push(cmd(1, { cmd: "ping" }));
  gh.bump();
  const t0 = Date.now();
  await b.api.pollOnce();
  await b.api.drain();
  assert.equal(posts.length, 1);
  assert.equal(b.api.outbox(), 1);
  assert.ok(b.api.backoff() >= t0 + 60000, "a 429 holds the poll a minute");
  const reads = () => gh.calls.filter((c) => c.opts.method !== "POST").length;
  const r0 = reads();
  assert.equal(await b.api.pollOnce(), -1, "a failed retry holds this poll");
  assert.equal(reads(), r0, "no read of the thread under the hold");
  await b.api.pollOnce();
  assert.equal(posts.length, b.api.OUTBOX_TRIES, "posted OUTBOX_TRIES times in all");
  assert.equal(b.api.outbox(), 0, "then dropped");
  await b.api.pollOnce();
  assert.equal(posts.length, b.api.OUTBOX_TRIES, "never again");
  // A burst of failures: the outbox keeps the newest OUTBOX_MAX, and a poll replays only one of them.
  for (let i = 0; i < b.api.OUTBOX_MAX + 3; i++) gh.thread.push(cmd(10 + i, { cmd: "ping" }));
  gh.bump();
  await b.api.pollOnce();
  await b.api.drain();
  assert.equal(b.api.outbox(), b.api.OUTBOX_MAX);
  const before = posts.length;
  await b.api.pollOnce();
  assert.equal(posts.length - before, 1, "one retry per poll");
});

// POLLING (#6582 AP-b): 1 s while busy and BUSY_TAIL_MS after a reply, 4 s idle; rate-limit back-off mirrors
// the agent-side watcher's nextDelay (#6641). Clock and fetch are stubbed; no network.
const res = (status, headers = {}) => ({ status, headers: { get: (k) => (k in headers ? String(headers[k]) : null) } });

test("#6582 AP-b pollDelay: base cadence, rate-limit headers, retry-after, 5xx and network back-off", () => {
  const { api } = load({ search: "" });
  const now = 1_700_000_000_000;
  const d = (r, baseMs = 1000, errors = 0) => plain(api.pollDelay(r, { baseMs, now, errors }));
  assert.deepEqual(d(res(200)), { ms: 1000, why: null });
  assert.deepEqual(d(res(304, { "x-ratelimit-remaining": 4000 }), 4000), { ms: 4000, why: null });
  assert.equal(d(res(200, { "x-ratelimit-remaining": api.RATE_LOW - 1 })).ms, 4000, "under RATE_LOW: 4× slower");
  const reset = now / 1000 + 120;   // two minutes out
  assert.equal(d(res(200, { "x-ratelimit-remaining": 3, "x-ratelimit-reset": reset })).ms, 121000, "under RATE_FLOOR: the reset (+1 s)");
  assert.equal(d(res(429, { "retry-after": 30 })).ms, 30000, "retry-after wins");
  assert.equal(d(res(403, { "x-ratelimit-remaining": 0, "x-ratelimit-reset": reset })).ms, 121000, "403 with none left: the reset");
  assert.equal(d(res(403)).ms, 60000, "a bare 403: a minute");
  assert.equal(d(res(429, { "retry-after": 99999 })).ms, api.RATE_MAX_WAIT_MS, "capped");
  assert.equal(d(res(502), 1000, 1).ms, 2000);
  assert.equal(d(res(502), 1000, 9).ms, 16000, "doubling caps at 2^4");
  assert.equal(d(null, 4000, 5).ms, 60000, "network error: capped at 60 s");
  assert.equal(d(null, 1000, 2).why, "network error x2");
});

test("#6582 AP-b schedule: fast after the hello and while a command runs, idle after BUSY_TAIL_MS, slow on a 429", async () => {
  let now = 2_000_000;
  const FakeDate = class extends Date { static now() { return now; } };
  const timers = [];
  const gh = fakeGitHub();
  let limit = null;
  const fetch = async (url, opts) => (limit && opts.method !== "POST" ? limit : gh.fetch(url, opts));
  const b = load({ tok: "tok", gh: { ...gh, fetch }, extra: { Date: FakeDate, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } } });
  await flush();
  const pollTimer = () => timers.filter((t) => [b.api.POLL_MS, b.api.POLL_BUSY_MS].includes(t.ms) || t.ms > 60000 || t.ms === 30000).at(-1);
  const firstPoll = timers.filter((t) => t.ms !== b.api.REQ_MS)[0];   // not the hello's own request ceiling (#7491)
  assert.equal(firstPoll.ms, b.api.POLL_BUSY_MS, "the first poll after the hello is fast");
  // Idle past the tail: 4 s.
  now += b.api.BUSY_TAIL_MS + 1;
  assert.deepEqual(plain(b.api.pollPlan()), { ms: b.api.POLL_MS, busy: false, why: null });
  // A command arrives and is answered: fast again for the tail.
  gh.thread.push(cmd(90, { cmd: "ping" }));
  gh.bump();
  await b.api.pollOnce();
  await b.api.drain();
  assert.deepEqual(plain(b.api.pollPlan()), { ms: b.api.POLL_BUSY_MS, busy: true, why: null });
  now += b.api.BUSY_TAIL_MS - 1;
  assert.equal(b.api.pollPlan().ms, b.api.POLL_BUSY_MS, "still inside the tail");
  now += 2;
  assert.equal(b.api.pollPlan().ms, b.api.POLL_MS, "the tail is over");
  // A 429 with retry-after on the read: the chain waits for it, whatever the cadence.
  limit = { status: 429, ok: false, json: async () => ({}), headers: { get: (k) => (k === "retry-after" ? "30" : null) } };
  await firstPoll.fn();
  assert.equal(pollTimer().ms, 30000, "the next poll waits retry-after");
  assert.equal(b.api.pollPlan().why, "rate limited (429)");
  limit = null;
  await pollTimer().fn();
  assert.equal(b.api.pollPlan().ms, b.api.POLL_MS, "a good read clears the back-off");
  // A read that throws after a 200 (a bad JSON page) holds POLL_MS * 3, never a 2 s loop.
  limit = { status: 200, ok: true, json: async () => { throw new Error("bad json"); }, headers: { get: () => null } };
  await pollTimer().fn();
  assert.deepEqual(plain(b.api.pollPlan()), { ms: b.api.POLL_MS * 3, busy: false, why: "backoff" });
  // A 404 (issue gone) holds BACKOFF_MS, not the 1 s busy cadence.
  now += b.api.POLL_MS * 3;
  limit = { status: 404, ok: false, json: async () => ({}), headers: { get: () => null } };
  await b.api.pollOnce();
  assert.equal(b.api.pollPlan().why, "backoff");
  assert.equal(b.api.pollPlan().ms, 60000);
});

test("#6636: a nav or a waiting tap in flight stops pressing once the link that issued it ends", async () => {
  const dom = menuDom();
  const b = load({ tok: "tok", gh: editingGitHub(), apex: dom.apex, extra: dom.extra });
  await flush();
  const p = b.api.handle({ cmd: "nav", args: { flow: "tt", track: "monza" } });
  b.api.stop("ended on the phone");   // TAP TO END after TIME TRIAL was pressed, while nav waits for SELECT
  const r = await p;
  assert.equal(r.value.ok, false);
  assert.deepEqual(plain(r.value.steps.map((s) => [s.step, s.ok, s.error || null])), [["mb-tt", true, null], ["tile:monza", false, "the link ended"]]);
  assert.deepEqual(dom.log.filter((l) => ["sel-go", "rs-go"].includes(l.split(":")[0])), [], "no later control is pressed");

  const dom2 = menuDom();
  const b2 = load({ tok: "tok", gh: editingGitHub(), apex: dom2.apex, extra: dom2.extra });
  await flush();
  dom2.els.get("mb-race").disabled = true;
  setTimeout(() => { dom2.els.get("mb-race").disabled = false; }, 150);
  const t = b2.api.handle({ cmd: "tap", args: { id: "mb-race", waitMs: 2000 } });
  b2.api.stop("ended on the phone");
  const tr = await t;
  assert.equal(tr.error, "the link ended: tap refused");
  await new Promise((res) => setTimeout(res, 250));
  assert.equal(dom2.log.filter((l) => l === "mb-race:click").length, 0, "the control enabled after the link ended is never pressed");

  // A tap with no link (the dev page) is never refused for it.
  const dom3 = menuDom();
  const b3 = load({ search: "", apex: dom3.apex, extra: dom3.extra });
  assert.equal((await b3.api.handle({ cmd: "tap", args: { id: "mb-race" } })).ok, true);
});

test("#6637: call finishRace is refused while a DRIVER CAREER round is live (or the flow cannot be read)", async () => {
  const hit = [];
  let flow = "career";
  const apex = { info: () => { if (flow === "throw") throw new Error("no G"); return { state: "race", flow }; }, finishRace: () => { hit.push(flow); return { state: "results" }; } };
  const { api } = load({ search: "", apex });
  for (const f of ["career", "throw", undefined]) {
    flow = f;
    const r = await api.handle({ cmd: "call", args: { method: "finishRace" } });
    assert.equal(r.ok, false, String(f));
    assert.equal(r.error, "finishRace refused: it would score a DRIVER CAREER round");
  }
  assert.deepEqual(hit, [], "a career round is never scored through the bridge");
  for (const f of ["gp", "season"]) {
    flow = f;
    const r = await api.handle({ cmd: "call", args: { method: "finishRace" } });
    assert.equal(r.ok, true, f + ": " + r.error);
  }
  assert.deepEqual(hit, ["gp", "season"]);
});

test("#6941 ledger verb: reads PerfSpans phases; on/reset change the recorder", async () => {
  const calls = [];
  let on = false;
  const PerfSpans = {
    phases: ["frame", "update"],
    on: (v) => { on = !!v; calls.push("on:" + on); return on; },
    reset: () => { calls.push("reset"); },
    report: () => ({ on, ring: 512, spans: { update: { n: 3, p50: 1, p95: 2, p99: 3, max: 4 } } }),
  };
  const { api } = load({ search: "", extra: { PerfSpans } });
  const r = await api.handle({ cmd: "ledger", args: {} });
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(r.value)), { on: false, ring: 512, phases: ["frame", "update"], spans: { update: { n: 3, p50: 1, p95: 2, p99: 3, max: 4 } } });
  const r2 = await api.handle({ cmd: "ledger", args: { on: true, reset: true } });
  assert.equal(r2.value.on, true);
  assert.deepEqual(calls, ["reset", "on:true"]);
});

// #7491 — a fake clock for the page's setTimeout and Date.now: the bridge's timers fire only when a test advances it.
function fakeClock() {
  let now = Date.parse("2026-10-30T20:00:00Z"), seq = 0;
  const timers = new Map();
  const D = class extends Date {};
  D.now = () => now;
  const clock = {
    Date: D,
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + Math.max(0, Number(ms) || 0) }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        let id = null;
        for (const [k, t] of timers) if (t.at <= end && (id == null || t.at < timers.get(id).at)) id = k;
        if (id == null) break;
        const t = timers.get(id);
        timers.delete(id);
        now = t.at;
        t.fn();
        for (let i = 0; i < 5; i++) await flush();
      }
      now = end;
      for (let i = 0; i < 5; i++) await flush();
    },
  };
  return clock;
}
const hang = () => new Promise(() => {});

test("#7491: a reply POST that never settles times out at 20 s, so the next ACTION is served", async () => {
  const clock = fakeClock(), real = fakeGitHub();
  let posts = 0;
  const gh = { ...real, fetch: (url, opts) => (opts.method === "POST" && ++posts === 2 ? hang() : real.fetch(url, opts)) };
  real.thread.push(cmd(1, { cmd: "call", args: { method: "poke" } }), cmd(2, { cmd: "call", args: { method: "poke" } }));
  const b = load({ tok: "tok", gh, apex: { poke: () => "poked" }, extra: { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, Date: clock.Date } });
  await flush();
  // the fake stamps a hello posted into a non-empty thread 20:00:09: date both commands after it
  real.thread.forEach((c) => { if (c.id === 1 || c.id === 2) c.created_at = "2026-10-30T20:00:10Z"; });
  await clock.advance(1500);   // first poll: both dispatched; #1's reply hangs, #2 waits behind it
  assert.deepEqual(replies(real).map((r) => r.re), []);
  await clock.advance(19000);
  assert.deepEqual(replies(real).map((r) => r.re), [], "still inside the 20 s ceiling");
  await clock.advance(1500);
  assert.deepEqual(replies(real).map((r) => r.re), [2], "#1's reply aborted, run.acting cleared, #2 answered");
  assert.equal(b.api.outbox(), 1, "the timed-out reply waits in the outbox");
  b.api.stop();
});

test("#7491: a poll that never settles times out and the poll chain re-arms", async () => {
  const clock = fakeClock(), real = fakeGitHub();
  let gets = 0;   // poll reads only (the status edit is its own request)
  const gh = { ...real, fetch: (url, opts) => (opts.method !== "POST" && /comments\?per_page/.test(url) && ++gets === 1 ? hang() : real.fetch(url, opts)) };
  const b = load({ tok: "tok", gh, extra: { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, Date: clock.Date } });
  await flush();
  await clock.advance(1500);
  assert.equal(gets, 1, "the first poll is in flight (hung)");
  await clock.advance(25000);
  assert.equal(b.api.active(), true);
  await clock.advance(60000);
  assert.ok(gets >= 2, "polling resumed after the timeout: " + gets + " GETs");
  b.api.stop();
});

test("#7491: stop + start during a hung hello: the old hello cannot take over the new run", async () => {
  const clock = fakeClock(), real = fakeGitHub();
  let posts = 0, oldHello = null;
  const gh = { ...real, fetch: (url, opts) => {
    if (opts.method === "POST" && ++posts === 1) return new Promise((res) => { oldHello = res; });
    return real.fetch(url, opts);
  } };
  const b = load({ tok: "tok", gh, extra: { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, Date: clock.Date } });
  await flush();
  b.api.stop("test");
  assert.equal(await b.api.start(42, "tok"), true);   // the second hello lands at HELLO_AT (the fake's first comment)
  const json = (body) => ({ status: 201, ok: true, json: async () => body, headers: { get: () => null } });
  oldHello(json({ id: 1, created_at: "2026-10-30T19:00:00Z", author_association: "OWNER", body: "" }));
  for (let i = 0; i < 5; i++) await flush();
  const getsAt = () => real.calls.filter((c) => c.opts.method !== "POST" && /\/comments\?/.test(c.url)).map((c) => decodeURIComponent(c.url.split("since=")[1]));
  await clock.advance(1000);   // one busy-cadence interval
  assert.deepEqual(getsAt(), [HELLO_AT], "exactly one poll chain, on the new run's cutoff");
  await clock.advance(1000);
  assert.equal(getsAt().length, 2);
  b.api.stop();
});

test("#7491: a batch reply over the cap keeps every step's ok (fitSteps), not {value:null}", async () => {
  const big = "x".repeat(40000);
  const { api } = load({ search: "", apex: { big: () => big } });
  const r = await api.handle({ cmd: "batch", args: { steps: [{ cmd: "call", args: { method: "big" } }, { cmd: "call", args: { method: "big" } }] } });
  assert.equal(r.ok, true);
  assert.ok(Array.isArray(r.value), "a non-null array");
  assert.deepEqual(r.value.map((s) => s.ok), [true, true]);
  assert.ok(JSON.stringify(r.value).length <= 58000);
});

// #13022 m3: fitSteps keeps the total by delta instead of re-stringifying the reply per cut; the cuts are unchanged.
test("#13022: fitSteps trims an over-budget batch exactly as the whole-reply re-stringify loop did", async () => {
  const sizes = [30000, 9000, 28000, 100, 26000];
  const vals = sizes.map((n, i) => (i === 1 ? { rows: Array.from({ length: n / 10 }, (_, k) => k) } : String.fromCharCode(97 + i).repeat(n)));
  const apex = Object.fromEntries(vals.map((v, i) => ["m" + i, () => v]));
  const { api } = load({ search: "", apex });
  const r = await api.handle({ cmd: "batch", args: { steps: vals.map((_, i) => ({ cmd: "call", args: { method: "m" + i } })) } });
  const got = JSON.parse(JSON.stringify(r.value));
  assert.ok(got.some((s) => s.cut), "the batch was not over budget");
  // Rebuild the untrimmed reply, then run the old loop on it as the reference.
  const full = got.map((s, i) => { const o = { ...s, value: JSON.parse(JSON.stringify(vals[i])) }; delete o.cut; delete o.head; return o; });
  const size = (v) => (v === undefined ? 0 : JSON.stringify(v).length);
  const ref = full.slice();
  while (JSON.stringify(ref).length > 58000) {
    let big = -1, n = 0;
    ref.forEach((s, i) => { const k = size(s.value); if (k > n) { n = k; big = i; } });
    if (big < 0) break;
    const s = ref[big];
    ref[big] = Object.assign({}, s, { value: undefined, cut: n, head: JSON.stringify(s.value).slice(0, 200) });
  }
  assert.deepEqual(got, JSON.parse(JSON.stringify(ref)));
  assert.deepEqual(got.map((s) => s.cut || 0), [30000, 0, 28000, 0, 0].map((n) => (n ? n + 2 : 0)));
});

const GPU_SRC = fs.readFileSync(new URL("../../js/agent/apex-gpu-capture.js", import.meta.url), "utf8");
// #7490 row 4 — hello facts must not leak query/hash beyond apex+bridge.
test("#7490 row 4: facts href is origin, path and apex/bridge params only", async () => {
  const href = "https://brycejmurrin.github.io/f1-game/play?apex=1&bridge=42&code=secret#vs=invite";
  const b = load({
    tok: "tok",
    search: "?apex=1&bridge=42&code=secret",
    extra: { location: { search: "?apex=1&bridge=42&code=secret", href, reload() {} } },
  });
  await flush();
  const body = JSON.parse(b.gh.thread[0].body.replace(/```apex-result\n|\n```/g, ""));
  assert.equal(body.facts.href, "https://brycejmurrin.github.io/f1-game/play?apex=1&bridge=42");
});

// #7490 row 5 — reload must not run until the command reply POST finishes (injected slow fetch).
test("#7490 row 5: reload waits for the in-flight reply before location.reload", async () => {
  let releasePost;
  const reloads = [];
  const real = fakeGitHub();
  const posts = [];
  const fetch = async (url, opts) => {
    if (opts.method === "POST" && JSON.parse(opts.body).body.includes('"re":')) {
      posts.push(1);
      await new Promise((res) => { releasePost = res; });
      return real.fetch(url, opts);
    }
    return real.fetch(url, opts);
  };
  const clock = fakeClock();
  const b = load({
    tok: "tok",
    gh: { ...real, fetch },
    extra: {
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      Date: clock.Date,
      location: { search: "?apex=1&bridge=42", href: "https://brycejmurrin.github.io/f1-game/?apex=1&bridge=42", reload: () => reloads.push(1) },
    },
  });
  await flush();
  real.thread.push(cmd(90, { cmd: "reload" }));
  real.bump();
  await clock.advance(1500);
  await b.api.pollOnce();
  assert.equal(posts.length, 1, "reply POST is in flight");
  await clock.advance(600);
  assert.equal(reloads.length, 0, "reload must not beat the reply");
  releasePost();
  await flush();
  await clock.advance(600);
  assert.equal(reloads.length, 1, "reload runs after the reply lands");
  b.api.stop();
});

// #7490 row 6 — dropped replies surface in statusOf for the agent.
test("#7490 row 6: statusOf reports how many replies were dropped after retries", async () => {
  const gh = fakeGitHub();
  let limited = true;
  const fetch = async (url, opts) => {
    if (limited && opts.method === "POST" && JSON.parse(opts.body).body.includes('"re":'))
      return { status: 403, ok: false, json: async () => ({}), headers: { get: () => null } };
    return gh.fetch(url, opts);
  };
  const b = load({ tok: "tok", gh: { ...gh, fetch }, extra: { setTimeout: () => 0 } });
  await flush();
  gh.thread.push(cmd(1, { cmd: "ping" }));
  gh.bump();
  await b.api.pollOnce();
  await b.api.drain();
  for (let i = 0; i < b.api.OUTBOX_TRIES; i++) await b.api.pollOnce();
  await b.api.status();
  const statusBody = gh.thread.find((c) => c.body.startsWith("```apex-status"));
  assert.equal(statusOf(statusBody).dropped, 1, "one reply dropped after OUTBOX_TRIES");
});

// #7490 row 7 — frames settles when the page is hidden (rAF stalls).
test("#7490 row 7: frames times out on a hidden page", async () => {
  let rafCb = null;
  const document = { hidden: true, addEventListener() {}, removeEventListener() {} };
  const clock = fakeClock();
  const b = load({
    search: "",
    extra: {
      document,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      Date: clock.Date,
      requestAnimationFrame: (fn) => { rafCb = fn; return 1; },
      cancelAnimationFrame() {},
      performance: { now: () => clock.Date.now(), getEntriesByType: () => [] },
    },
  });
  const p = b.api.handle({ cmd: "frames", args: { seconds: 1 } });
  await clock.advance(3500);
  const r = await p;
  assert.equal(r.ok, true);
  assert.deepEqual(plain({ timedOut: r.value.timedOut, hidden: r.value.hidden }), { timedOut: true, hidden: true });
});

// #7490 row 8 — hidden page suspends poll (no 4 s wake loop) and status edits.
test("#7490 row 8: pollPlan backs off while the page is hidden", async () => {
  const document = {
    hidden: true,
    addEventListener() {},
    removeEventListener() {},
    getElementById: () => null,
    querySelector: () => null,
    body: { appendChild() {} },
    createElement: () => ({ style: {}, addEventListener() {}, appendChild() {} }),
  };
  const b = load({ tok: "tok", gh: editingGitHub(), extra: { document } });
  await flush();
  assert.deepEqual(plain(b.api.pollPlan()), { ms: b.api.HIDDEN_POLL_MS, busy: false, why: "hidden" });
});

test("#7490 row 8: a hidden idle status tick does not PATCH", async () => {
  let now = 1_000_000;
  const FakeDate = class extends Date { static now() { return now; } };
  const timers = [];
  const document = {
    hidden: true,
    addEventListener() {},
    removeEventListener() {},
    getElementById: () => null,
    querySelector: () => null,
    body: { appendChild() {} },
    createElement: () => ({ style: {}, addEventListener() {}, appendChild() {} }),
  };
  const gh = editingGitHub();
  const b = load({
    tok: "tok",
    gh,
    extra: {
      Date: FakeDate,
      document,
      setTimeout: (fn, ms) => { const id = timers.length + 1; timers.push({ fn, ms, id }); return id; },
      clearTimeout() {},
    },
  });
  await flush();
  const patches = () => gh.calls.filter((c) => c.method === "PATCH").length;
  const n0 = patches();
  now += 65000;
  const idle = timers.find((t) => t.ms >= 60000);
  assert.ok(idle, "status timer armed");
  await idle.fn();
  await flush();
  assert.equal(patches(), n0);
});

test("#7490 row 9a: a failed gpuCapture enable leaves no stored mode", async () => {
  const store = new Map();
  const ctx = vm.createContext({
    window: {},
    location: { search: "", href: "https://example.test/", reload() {} },
    document: {
      head: { appendChild(el) { queueMicrotask(() => el.onerror && el.onerror()); } },
      documentElement: {},
      createElement: () => ({ async: true, dataset: {}, onerror: null, onload: null, remove() {} }),
      querySelector: () => null,
    },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    Log: { info() {} }, setTimeout, clearTimeout, Promise, Error, Object, Array, JSON, queueMicrotask,
  });
  loadDom(ctx);
  vm.runInContext(GPU_SRC, ctx, { filename: absSrc("js/agent/apex-gpu-capture.js") });
  const cap = vm.runInContext("ApexGpuCapture", ctx);
  await assert.rejects(() => cap.enable("spector"), /failed to load/);
  assert.equal(store.has("apex26.gpuCapture"), false);
});

test("#7490 row 9b: a second captureOnce supersedes the first without an 8 s stall", async () => {
  const store = new Map();
  let capHandler = null;
  const spector = {
    onCapture: { add: (fn) => { capHandler = fn; }, remove() {} },
    onError: { remove() {} },
    captureCanvas() {},
  };
  function Spector() { this.onCapture = spector.onCapture; this.onError = spector.onError; this.captureCanvas = spector.captureCanvas; }
  const ctx = vm.createContext({
    window: { SPECTOR: { Spector } },
    location: { search: "", href: "https://example.test/", reload() {} },
    document: {
      getElementById: () => ({ id: "game", width: 1, height: 1 }),
      head: { appendChild(el) { queueMicrotask(() => el.onload && el.onload()); } },
      documentElement: {},
      createElement: () => ({
        async: true, dataset: {}, onerror: null, onload: null, remove() {}, set src(_) {},
        addEventListener(t, fn) { if (t === "load") this.onload = fn; if (t === "error") this.onerror = fn; },
      }),
      querySelector: () => null,
    },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    Log: { info() {} }, setTimeout, clearTimeout, Promise, Error, Object, Array, JSON, queueMicrotask,
  });
  loadDom(ctx);
  vm.runInContext(GPU_SRC, ctx, { filename: absSrc("js/agent/apex-gpu-capture.js") });
  const cap = vm.runInContext("ApexGpuCapture", ctx);
  await cap.enable("spector");
  const p1 = cap.api("capture");
  const p2 = cap.api("capture");
  const r1 = await p1;
  assert.equal(r1.reason, "superseded");
  capHandler({ commands: [{ name: "clear" }], canvas: { width: 1, height: 1, id: "game" } });
  const r2 = await p2;
  assert.equal(r2.ok, true);
});

test("#7491: gpuCapture turned on over the link ends with the link; one stored before the link stays", async () => {
  for (const before of [null, "webgl-lint"]) {
    const store = new Map(before ? [["apex26.gpuCapture", before]] : []);
    store.set("apex26.bridgeToken", "tok");
    const apex = {};
    const failDoc = {
      head: { appendChild(el) { if (el.onerror) el.onerror(new Event("error")); } },
      documentElement: {},
      createElement: (tag) => (tag === "button"
        ? { id: "", type: "", style: {}, textContent: "", disabled: false, addEventListener() {} }
        : { async: true, dataset: {}, onerror: null, onload: null, remove() {} }),
      querySelector: () => null,
      getElementById: () => null,
      body: { appendChild() {} },
    };
    const ctx = vm.createContext({
      window: { __apex: apex, devicePixelRatio: 3, innerWidth: 844, innerHeight: 390 },
      location: { search: "?apex=1&bridge=42", href: "https://brycejmurrin.github.io/f1-game/?apex=1&bridge=42", reload() {} },
      navigator: { userAgent: "test", gpu: {} },
      document: failDoc,
      localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
      performance: { now: () => 0 }, setTimeout: () => 0, clearTimeout() {}, fetch: fakeGitHub().fetch, Log: { info() {} },
      Object, Array, JSON, Math, Number, String, Set, Promise, Error, Date, encodeURIComponent, queueMicrotask,
    });
    loadDom(ctx);
    vm.runInContext(GPU_SRC, ctx, { filename: absSrc("js/agent/apex-gpu-capture.js") });
    apex.gpuCapture = vm.runInContext("ApexGpuCapture.api", ctx);
    ensureM4(ctx);
    vm.runInContext(BRIDGE_LINK_SRC, ctx, { filename: absSrc("js/agent/bridge-link.js") });
    vm.runInContext(SRC, ctx, { filename: absSrc("js/agent/apex-bridge.js") });
    const api = vm.runInContext("ApexBridge", ctx);
    await flush();
    assert.equal(api.active(), true);
    const cap = await api.handle({ cmd: "call", args: { method: "gpuCapture", args: [true] } });
    assert.equal(cap.ok, false, "a failed script load does not enable capture");
    assert.equal(store.has("apex26.gpuCapture"), !!before, "storage only reflects a mode that was on before the link");
    api.stop("test");
    if (before) assert.equal(store.get("apex26.gpuCapture"), "webgl-lint", "a capture on before the link is the player's: left alone");
    else assert.equal(store.has("apex26.gpuCapture"), false, "the link's capture is off and its stored mode cleared");
  }
});

// #10623 rows 10, 11 — ApexGpuCapture: disable() during an in-flight capture, and "findings" on a non-webgl2 api.
function loadCapture({ api = null, timers } = {}) {
  const created = [];
  const scripts = [];
  const gameCanvas = { id: "game", width: 4, height: 2, getContext() { throw new Error("live context read"); } };
  const sb = {
    location: { search: "" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    Log: { info() {} },
    document: {
      getElementById: (id) => (id === "game" ? gameCanvas : null),
      querySelector: () => null,
      createElement: (tag) => {
        created.push(tag);
        return { tag, dataset: {}, addEventListener() {}, remove() {},
          getContext() { return { getExtension: () => null }; } };
      },
      head: { appendChild(s) { scripts.push(s); } },
    },
    addEventListener() {}, removeEventListener() {},
    setTimeout: timers ? timers.setTimeout : setTimeout,
    clearTimeout: timers ? timers.clearTimeout : clearTimeout,
  };
  if (api) sb.GLX = { backendState: () => ({ api }) };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(GPU_SRC + "\nthis.C = ApexGpuCapture;", sb, { filename: absSrc("js/agent/apex-gpu-capture.js") });
  return { C: sb.C, sb, created, scripts };
}

function fakeTimers() {
  let next = 1;
  const live = new Map();
  return {
    setTimeout(fn, ms) { const id = next++; live.set(id, { fn, ms }); return id; },
    clearTimeout(id) { live.delete(id); },
    advance() { const due = [...live.values()]; live.clear(); for (const t of due) t.fn(); },
    get pending() { return live.size; },
  };
}

function stubSpector() {
  const listeners = { cap: new Set(), err: new Set() };
  return {
    listeners,
    onCapture: { add: (f) => listeners.cap.add(f), remove: (f) => listeners.cap.delete(f) },
    onError: { add: (f) => listeners.err.add(f), remove: (f) => listeners.err.delete(f) },
    captureCanvas() { /* never answers on its own */ },
    spyCanvases() {},
  };
}

async function enableSpector(env) {
  const spec = stubSpector();
  env.sb.SPECTOR = { Spector: function () { return spec; } };
  const p = env.C.enable("spector");
  env.scripts[0].onload();
  await p;
  return spec;
}

test("#10623: disable() finishes an in-flight capture; neither the timer nor a late onCapture repopulates lastSummary", async () => {
  const timers = fakeTimers();
  const env = loadCapture({ timers });
  const spec = await enableSpector(env);
  const pending = env.C.api("capture");
  const listeners = [...spec.listeners.cap];
  const armed = timers.pending;
  env.C.disable();
  const result = await pending;
  const cleared = timers.pending;
  timers.advance();
  for (const f of listeners) f({ commands: [{ name: "drawArrays" }] });
  assert.deepEqual(
    { ok: result.ok, reason: result.reason, armed, cleared, lastSummary: env.C.status().lastSummary, listening: spec.listeners.cap.size },
    { ok: false, reason: "disabled", armed: 1, cleared: 0, lastSummary: null, listening: 0 });
});

test("#10623: findings reads the live #game helper on webgl2 only; any other api makes no throwaway canvas", () => {
  const seen = [null, "webgpu", "webgl2"].map((api) => {
    const env = loadCapture({ api });
    env.sb.document.getElementById = () => ({
      getContext: (k) => (k === "webgl2" ? {
        getExtension: (n) => (n === "GMAN_debug_helper" ? { getAndResetRedundantCallInfo: () => ({ uniform1f: 3 }) } : null),
      } : null),
    });
    const r = env.C.api("findings");
    return { api, ok: r.ok, redundant: r.redundant && { ...r.redundant }, created: env.created.length };
  });
  assert.deepEqual(seen, [
    { api: null, ok: true, redundant: null, created: 0 },
    { api: "webgpu", ok: true, redundant: null, created: 0 },
    { api: "webgl2", ok: true, redundant: { uniform1f: 3 }, created: 0 },
  ]);
});

test("#11031 G454 pollDelay: an HTTP-date or junk Retry-After gives a finite delay at or above the floor", () => {
  const { api } = load({ search: "" });
  const now = Date.parse("2026-12-11T18:00:00Z");
  const d = (r, baseMs = 4000) => plain(api.pollDelay(r, { baseMs, now, errors: 0 }));
  const date = d(res(429, { "retry-after": "Fri, 11 Dec 2026 18:00:45 GMT" }));
  assert.ok(Number.isFinite(date.ms), "an HTTP-date must not become NaN");
  assert.equal(date.ms, 45000, "the HTTP-date's distance from now");
  assert.equal(d(res(429, { "retry-after": "Fri, 11 Dec 2026 17:00:00 GMT" })).ms, 4000, "a past date holds the floor");
  for (const junk of ["soon", "", "NaN"]) {
    const r = d(res(403, { "retry-after": junk }));
    assert.ok(Number.isFinite(r.ms) && r.ms >= 4000, `retry-after ${JSON.stringify(junk)} → ${r.ms}`);
  }
  const badReset = d(res(200, { "x-ratelimit-remaining": 3, "x-ratelimit-reset": "later" }));
  assert.ok(Number.isFinite(badReset.ms) && badReset.ms >= 4000, "a junk reset header cannot reach setTimeout as NaN");
});

test("#11031 G455 snapEncode: q is clamped to [0.1, 1], so Infinity and 0.05 terminate", () => {
  const { api } = load({ search: "" });
  const big = "x".repeat(api.SNAP_MAX + 1);
  for (const q of [Infinity, 1e9, 0.05, -1, "x", undefined]) {
    const seen = [];
    assert.throws(() => api.snapEncode((qq) => { seen.push(qq); assert.ok(seen.length < 20, "q loop spun"); return big; }, q), /at q 0\.1/);
    assert.ok(seen.length >= 1 && seen.length <= 10, `q ${q}: ${seen.length} encodes`);
    assert.equal(seen.at(-1), 0.1);
  }
  assert.deepEqual(plain(api.snapEncode(() => "ok", 0.05)), { q: 0.1, url: "ok" }, "q under 0.1 encodes once at 0.1");
  assert.deepEqual(plain(api.snapEncode(() => "ok", Infinity)), { q: 1, url: "ok" });
  assert.deepEqual(plain(api.snapEncode(() => "ok")), { q: 0.6, url: "ok" });
});

// #11369: the poll wakes on return to the foreground, a command that never settles frees the queue, and a stale
// run's 401 leaves a re-link's token alone.
const visDoc = (hidden) => {
  const listeners = {};
  return { listeners, doc: { hidden, addEventListener: (t, f) => { listeners[t] = f; }, removeEventListener() {}, getElementById: () => null,
    querySelector: () => null, body: { appendChild() {} }, createElement: () => ({ style: {}, addEventListener() {}, appendChild() {} }) } };
};

test("#11369 A1: becoming visible re-arms the hidden 60 s poll timer at the visible cadence", async () => {
  const timers = [], cleared = [];
  const { listeners, doc } = visDoc(true);
  const b = load({ tok: "tok", gh: editingGitHub(), extra: { document: doc,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: (id) => cleared.push(id) } });
  await flush();
  const hiddenId = timers.findIndex((t) => t.ms === b.api.HIDDEN_POLL_MS) + 1;
  assert.ok(hiddenId > 0, "a hidden page arms the 60 s poll");
  const n = timers.length;
  doc.hidden = false;
  listeners.visibilitychange();
  assert.deepEqual(cleared.filter((id) => id === hiddenId), [hiddenId], "the hidden timer is cleared, once");
  const next = timers.slice(n).filter((t) => t.ms !== b.api.REQ_MS);
  assert.ok(next.length >= 1 && next[0].ms <= b.api.POLL_MS, "the next poll fires within POLL_MS: " + next.map((t) => t.ms));
  // A second flip while the visible timer is armed does not stack a second chain.
  const m = timers.length;
  listeners.visibilitychange();
  assert.equal(timers.slice(m).filter((t) => t.ms <= b.api.POLL_MS).length, 0);
});

test("#11369 A2: an ACTION that never settles answers at CMD_MS and the queued ACTION behind it still runs", async () => {
  const timers = [];
  const gh = fakeGitHub();
  const b = load({ tok: "tok", gh, extra: { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } } });
  await flush();
  const ran = [];
  b.api.CMDS.hang = () => new Promise(() => {});
  b.api.CMDS.next = () => { ran.push("next"); return 1; };
  gh.thread.push(cmd(301, { cmd: "hang" }), cmd(302, { cmd: "next" }));
  gh.bump();
  await b.api.pollOnce();
  await flush();
  assert.deepEqual(ran, [], "the second ACTION waits its turn");
  const t = timers.find((x) => x.ms === b.api.CMD_MS);
  assert.ok(t, "the command carries a CMD_MS ceiling");
  t.fn();
  await b.api.drain();
  assert.deepEqual(ran, ["next"]);
  const rs = replies(gh);
  assert.equal(rs.find((r) => r.re === 301).error, "cmd timeout (" + b.api.CMD_MS + " ms)");
  assert.equal(rs.find((r) => r.re === 302).ok, true, "the queued ACTION gets a reply");
  assert.ok(b.api.CMD_MS > 600000, "over the longest single command (a 600 s drive)");
});

test("#11369 A3: a stale run's hello 401 after a re-link leaves the new token stored and asks nothing", async () => {
  const gh = fakeGitHub();
  let release = null;
  const fetch = (url, opts) => (opts.method === "POST" && opts.headers.Authorization === "Bearer old"
    ? new Promise((r) => { release = () => r({ status: 401, ok: false, json: async () => ({ message: "Bad credentials" }), headers: { get: () => null } }); })
    : gh.fetch(url, opts));
  const asks = [];
  const { doc } = visDoc(false);
  doc.getElementById = (id) => { if (id === "apex-bridge-token") { asks.push(id); return {}; } return null; };   // askToken's first check
  const b = load({ tok: "old", gh: { fetch }, extra: { document: doc } });
  await flush();
  assert.ok(release, "the first hello is in flight");
  b.api.stop("re-link");
  b.store.set("apex26.bridgeToken", "tok");
  assert.equal(await b.api.start(42, "tok"), true);
  release();
  await flush(); await flush();
  assert.equal(b.store.get("apex26.bridgeToken"), "tok", "the new link's token survives");
  assert.equal(b.api.active(), true, "the new link stays up");
  assert.deepEqual(asks, [], "no token dialog");
});

test("#12597: a stale run's poll 401 after a re-link leaves the new run live and its token stored", async () => {
  const gh = fakeGitHub();
  let hold = false, release = null;
  const fetch = (url, opts) => {
    const old = opts.headers.Authorization === "Bearer old";
    if (old && hold && opts.method !== "POST" && /\/comments\?/.test(url)) {
      return new Promise((r) => { release = () => r({ status: 401, ok: false, json: async () => ({ message: "Bad credentials" }), headers: { get: () => null } }); });
    }
    return gh.fetch(url, old ? { ...opts, headers: { ...opts.headers, Authorization: "Bearer tok" } } : opts);
  };
  const b = load({ tok: "old", gh: { fetch } });
  await flush();
  assert.equal(b.api.active(), true, "the old link is up");
  hold = true;
  const stale = b.api.pollOnce();
  await flush();
  assert.ok(release, "the old run's poll is in flight");
  b.api.stop("re-link");
  b.store.set("apex26.bridgeToken", "tok");
  assert.equal(await b.api.start(42, "tok"), true);
  release();
  assert.equal(await stale, -1, "the stale poll bows out");
  await flush();
  assert.equal(b.store.get("apex26.bridgeToken"), "tok", "the new link's token survives");
  assert.equal(b.api.active(), true, "the new link stays up");
});

test("#11369 A2 review: a perf rig that never lands times out on its own ceiling, and a timed-out drive gives the car back", async () => {
  const timers = [], stops = [];
  let driving = true;
  const b = load({ search: "", extra: {
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    LazyBundles: { create() {}, live: () => ({ ensurePerfRig: () => new Promise(() => {}) }) },
    SoakRun: { driving: () => driving, driveStop: (why) => { stops.push(why); driving = false; } },
  } });
  const p = b.api.handle({ cmd: "bench", args: { op: "tests" } });
  await flush();
  timers.find((t) => t.ms === b.api.CMD_MS).fn();
  const r = await p;
  assert.equal(r.ok, false);
  assert.equal(r.error, "cmd timeout (" + b.api.CMD_MS + " ms)");
  assert.deepEqual(stops, ["cmd timeout"], "a drive still running at the ceiling is stopped before the next ACTION");
});

// #11372: no duplicate status or result comments, and a lease that will not read backs off and answers.
const resultsOf = (thread) => thread.filter((c) => c.body.startsWith("```apex-result")).map((c) => JSON.parse(c.body.replace(/```apex-result\n|\n```/g, "")));

test("#11372 B1: a 5xx / 429 status readback keeps the stored id and posts no second apex-status comment", async () => {
  const gh = editingGitHub(), store = new Map();
  const b = load({ tok: "tok", gh, store });
  await flush();
  const id = await b.api.status();
  b.api.stop("reload");
  await flush();
  for (const code of [500, 429]) {
    const g2 = { ...gh, fetch: async (url, opts) => (opts.method === "GET" && /\/issues\/comments\/\d+$/.test(url)
      ? { status: code, ok: false, json: async () => ({ message: "boom" }), headers: { get: () => null } } : gh.fetch(url, opts)) };
    const b2 = load({ tok: "tok", gh: g2, store });
    await flush();
    const posts = () => gh.calls.filter((c) => c.method === "POST" && /\/issues\/42\/comments$/.test(c.url)).length;
    const before = gh.thread.filter((c) => c.body.startsWith("```apex-status")).length;
    const n0 = posts();
    assert.equal(await b2.api.status(), null, code + ": the edit is skipped this tick");
    assert.equal(posts(), n0, code + ": no POST to /comments");
    assert.equal(gh.thread.filter((c) => c.body.startsWith("```apex-status")).length, before);
    assert.equal(store.get("apex26.bridgeStatus"), "42:" + id, code + ": the stored id is kept");
    b2.api.stop("token rejected");
    await flush();
  }
});

test("#11372 B2: a reply GitHub accepted but answered too late is retried marked retry:true with its attempt", async () => {
  const real = fakeGitHub();
  let posts = 0;
  const gh = { ...real, fetch: async (url, opts) => {
    const r = await real.fetch(url, opts);
    if (opts.method === "POST" && opts.body.includes('\\"re\\":1') && ++posts === 1) throw new Error("timed out after 20 s");   // accepted, then aborted
    return r;
  } };
  const b = load({ tok: "tok", gh, apex: {} });
  await flush();
  real.thread.push(cmd(1, { cmd: "ping" }));
  real.bump();
  await b.api.pollOnce();
  await b.api.drain();
  assert.equal(b.api.outbox(), 1);
  await b.api.pollOnce();
  const answers = resultsOf(real.thread).filter((x) => x.re === 1);
  assert.equal(answers.length, 2, "the server kept both posts");
  assert.equal(answers[0].retry, undefined, "the first post is unmarked");
  assert.equal(answers[1].retry, true);
  assert.equal(answers[1].attempt, 2);
  b.api.stop();
});

test("#11372 B3: consecutive lease-read failures lengthen the poll hold, then the commands are answered lease-unreadable", async () => {
  const gh = fakeGitHub();
  const fetch0 = gh.fetch;
  gh.fetch = async (url, opts) => (/\/issues\/42$/.test(url) && opts.method === "GET"
    ? { status: 500, ok: false, json: async () => ({}), headers: { get: () => null } } : fetch0(url, opts));
  const b = load({ tok: "tok", gh, apex: {} });
  await flush();
  gh.thread.push(cmd(301, { cmd: "ping" }), cmd(302, { cmd: "ping" }));
  gh.bump();
  const holds = [];
  for (let i = 1; i < b.api.LEASE_TRIES; i++) {
    assert.equal(await b.api.pollOnce(), 0);
    await b.api.drain();
    holds.push(b.api.backoff() - Date.now());
    assert.equal(resultsOf(gh.thread).filter((x) => x.re).length, 0, "try " + i + ": the commands wait unanswered");
  }
  assert.ok(holds[0] > b.api.POLL_MS, `the first hold is longer than the idle poll (${holds[0]})`);
  assert.ok(holds[1] > holds[0] + b.api.POLL_MS, `each hold is longer than the last (${holds})`);
  await b.api.pollOnce();
  await b.api.drain();
  const r = resultsOf(gh.thread).filter((x) => x.re);
  assert.deepEqual(plain(r.map((x) => [x.re, x.ok, x.error, x.tries])), [[301, false, "lease-unreadable", 3], [302, false, "lease-unreadable", 3]]);
  await b.api.pollOnce();
  await b.api.drain();
  assert.equal(resultsOf(gh.thread).filter((x) => x.re).length, 2, "answered once, never run");
  b.api.stop();
});

test("#11372 B3: a link stopped during the lease read answers nothing", async () => {
  const gh = fakeGitHub();
  const fetch0 = gh.fetch;
  let b;
  gh.fetch = async (url, opts) => {
    if (/\/issues\/42$/.test(url) && opts.method === "GET") { b.api.stop("token rejected"); return { status: 500, ok: false, json: async () => ({}), headers: { get: () => null } }; }
    return fetch0(url, opts);
  };
  b = load({ tok: "tok", gh, apex: {} });
  await flush();
  gh.thread.push(cmd(401, { cmd: "ping" }));
  gh.bump();
  assert.equal(await b.api.pollOnce(), -1);
  await flush();
  assert.equal(resultsOf(gh.thread).filter((x) => x.re).length, 0);
});
