// apex_eval {vm:true} is a tree call (#5674): it boots the Node VM, so a live browser beside it must not refuse it,
// while the browser form of the same call still is. Occupancy comes from APEX_MCP_PS only, so this file never touches
// the shared scratch/apex-browser.lock other tests write.
import { test } from "node:test";
import { LOCK } from "../helpers/apex-tools-mcp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const MCP = path.join(ROOT, "tools/mcp/apex-tools-mcp.mjs");
const LIVE_BROWSER = "88 node /opt/cursor/node_modules/@playwright/mcp/cli.js --headless\n"
  + "91 /opt/pw-browsers/chromium --user-data-dir=/tmp/playwright-mcp-abc --headless\n";
const call = (args) => spawnSync(process.execPath, [MCP, "call", "apex_eval", JSON.stringify(args)], {
  encoding: "utf8", cwd: ROOT, timeout: 15000, env: { ...cleanEnv(), APEX_BROWSER_LOCK: LOCK, APEX_MCP_MOCK: "0", APEX_MCP_PS: LIVE_BROWSER },
});

test("apex_eval {vm:true} runs beside a live browser", () => {
  const r = call({ track: "monza", expr: "1", vm: true, dryRun: true });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(JSON.parse(r.stdout).ok, true);
});

test("apex_eval without vm is still refused beside a live browser", () => {
  const r = call({ track: "monza", expr: "1", dryRun: true });
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.equal(JSON.parse(r.stdout).error, "playwright_live");
});

test("apex_eval {vm:false} keeps the browser gate", () => {
  const r = call({ track: "monza", expr: "1", vm: false, dryRun: true });
  assert.equal(JSON.parse(r.stdout).error, "playwright_live");
});

test("apex_status's ready hint names the subagent's no-browser route", async () => {
  const { statusNext } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const ready = statusNext({ held: false }, { busy: false }, [0.1, 0.1, 0.1]);
  assert.equal(ready.tool, "apex_capture");
  assert.equal(ready.subagentTool, "apex_eval {vm:true}");
  assert.equal(statusNext({ held: true, tool: "apex_shot" }, {}, [0]).subagentTool, undefined);
});

test("parallel VM calls share two slots and cancellation keeps JSON-RPC ID types distinct", () => {
  const request = (id, name, args) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  const vm = { track: "bahrain", vm: true, expr: "6 * 7" };
  const input = [
    request(41, "apex_eval", vm),
    request("41", "apex_agent", { track: "bahrain", vm: true, command: "track", what: "corners" }),
    request(42, "apex_eval", vm),
    request(43, "apex_status", {}),
    request(44, "apex_eval", { ...vm, dryRun: true }),
    { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 41 } },
  ].map(message => JSON.stringify(message)).join("\n") + "\n";
  const run = spawnSync(process.execPath, [MCP, "serve"], { input, encoding: "utf8", cwd: ROOT, timeout: 30000,
    env: { ...cleanEnv(), APEX_MCP_MOCK: "0", APEX_MCP_PS: LIVE_BROWSER, APEX_BROWSER_LOCK: LOCK } });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  const replies = new Map(run.stdout.trim().split("\n").map(line => {
    const { id, result } = JSON.parse(line);
    return [id, result.structuredContent];
  }));
  assert.equal(replies.has(41), false);
  assert.equal(replies.get("41").out.corners.length, 13);
  assert.equal(replies.get(42).error, "vm_busy");
  assert.deepEqual(replies.get(43).vmRunners, { active: 2, capacity: 2 });
  assert.equal(replies.get(44).dryRun, true);
});

// #13911 member 2: a warm per-track VM inside one server.
test("warm VM: the second read-only call skips createGame, a mutating expr goes cold and leaks nothing, a tree change re-boots", async () => {
  const fs = await import("node:fs");
  const dir = mkTmpDir("apex-warm-");
  const stamp = path.join(dir, "tree-stamp");
  fs.writeFileSync(stamp, "0");
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [MCP, "serve"], { cwd: ROOT,
    env: { ...cleanEnv(), APEX_MCP_MOCK: "0", APEX_MCP_PS: LIVE_BROWSER, APEX_BROWSER_LOCK: LOCK, APEX_WARM_TREE_EXTRA: stamp } });
  let buf = "";
  const waiters = new Map();
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) >= 0;) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      waiters.get(m.id)?.(m.result.structuredContent);
    }
  });
  let id = 0;
  const call = (expr, extra = {}) => new Promise((resolve) => {
    waiters.set(++id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call",
      params: { name: "apex_eval", arguments: { track: "bahrain", vm: true, ...(expr !== undefined && { expr }), ...extra } } })}\n`);
  });
  try {
    const first = await call("typeof globalThis.__warmLeak");
    assert.equal(first.route, "warm", JSON.stringify(first));
    assert.equal(first.warm.booted, true);
    assert.equal(first.out, "undefined");
    const t0 = Date.now();
    const second = await call("a.corners().length");
    const wall = Date.now() - t0;
    assert.equal(second.route, "warm");
    assert.equal(second.warm.booted, false);
    assert.ok(second.out > 0);
    assert.ok(wall < 300, `second warm call took ${wall} ms`);
    const mutate = await call("(globalThis.__warmLeak = 7)");
    assert.equal(mutate.route, "cold");
    assert.equal(mutate.coldReason, "assignment");
    assert.equal((await call("typeof globalThis.__warmLeak")).out, "undefined");
    const fresh = await call("1 + 1", { fresh: true });
    assert.equal(fresh.route, "cold");
    assert.equal(fresh.coldReason, "fresh:true");
    const many = await call(undefined, { exprs: ["a.corners().length", "nope()", "6 * 7"] });
    assert.equal(many.route, "warm");
    assert.equal(many.ok, false, "one throwing expr reds the call");
    assert.deepEqual(many.out.map((r) => r.ok), [true, false, true]);
    assert.equal(many.out[2].val, 42);
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(stamp, later, later);
    const rebooted = await call("a.corners().length");
    assert.equal(rebooted.route, "warm");
    assert.equal(rebooted.warm.booted, true, "a tree change drops the warm VM");
  } finally {
    child.stdin.end();
    await once(child, "close");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// #15398: the watched list was built once and a missing file stamped Infinity, which equals itself through every later edit.
test("warm VM: the tree stamp follows edits after a delete, added files and renames, and holds when nothing changed", async () => {
  const fs = await import("node:fs");
  const { warmTreeStamp } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const root = mkTmpDir("apex-warm-tree-");
  const at = (f) => path.join(root, f);
  const js = (name) => path.join("js", `${name}.js`);
  let clock = Date.now() / 1000 - 1000;
  const edit = (f) => { fs.writeFileSync(at(f), "0"); clock += 10; fs.utimesSync(at(f), clock, clock); };
  try {
    for (const d of ["js/core", "tools/lib", "tools/shot"]) fs.mkdirSync(at(d), { recursive: true });
    for (const f of [js("a"), js("b"), js("core/c"), "index.html", "tools/lib/game-vm.cjs", "tools/shot/apex-eval.mjs", "tools/manifest.cjs"]) edit(f);
    let last = warmTreeStamp(root);
    const changed = (what) => {
      const now = warmTreeStamp(root);
      assert.notEqual(now, last, what);
      assert.equal(warmTreeStamp(root), now, `${what}: then holds`);
      last = now;
    };
    assert.equal(warmTreeStamp(root), last, "no change");
    fs.rmSync(at(js("core/c")));
    changed("a deleted js file");
    edit(js("a"));
    changed("an edit after the delete");
    edit(js("new"));
    changed("an added js file");
    edit(js("new"));
    changed("an edit to the added file");
    fs.renameSync(at(js("b")), at(js("b2")));
    changed("a rename, which keeps count and mtimes");
    fs.rmSync(at("tools/manifest.cjs"));
    changed("a deleted fixed file");
    edit(js("a"));
    changed("an edit while a fixed file is missing");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("warm VM: eligibility routes every mutation cold, and the serve tag matches apex-eval's", async () => {
  const { warmEvalEligible, WARM_SERVE_TAG } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const { SERVE_TAG } = await import("../../tools/shot/apex-eval.mjs");
  assert.equal(WARM_SERVE_TAG, SERVE_TAG);
  for (const expr of ["a.info()", "a.corners().length", "a.x == 1 && a.y >= 2", "[1,2].map((v) => v * 2)", "'x = 1'.length", "a.wallStats()"]) {
    assert.equal(warmEvalEligible(expr), null, expr);
  }
  for (const [expr, why] of [["x = 1", "assignment"], ["a.n += 1", "assignment"], ["i++", "update operator"], ["delete a.x", "update operator"],
    ["g.step(3)", "the VM handle g"], ["a.go()", "mutator go()"], ["a.jump(0.2, 55)", "mutator jump()"], ["a.setPhysics({})", "mutator setPhysics()"],
    ["a.corners().sort()", "mutator sort()"]]) {
    assert.equal(warmEvalEligible(expr), why, expr);
  }
});
