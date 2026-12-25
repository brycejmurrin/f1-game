import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { claimMissionOutput, parseOptions, main, inspectionProvenance } from "../../tools/ui/explorer.mjs";
import { MISSIONS, missionBrief, missionReplayOutcome, missionReplayPlan, MODE_TITLES } from "../../tools/ui/explorer/catalog.mjs";
import { validateScenario } from "../../tools/ui/explorer/core.mjs";
import { runSessionWork } from "../../tools/ui/explorer/modes.mjs";
import { matchesOracle, checkFeedback, performAction, installFault, inspectUI, captureSceneDiagnostics } from "../../tools/ui/explorer/browser.mjs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

test("explorer CLI rejects unbounded probes, typo modes and credential URLs before browser acquisition", () => {
  for (const args of [["all", "--max-shots", "26"], ["all", "--max-shots", "NaN"], ["all", "--max-attempts", "0"], ["all", "--frac", "1.1"], ["all", "--out"], ["all", "--modes", "typo"], ["all", "--url", "https://secret:password@example.com/"], ["all", "--unknown"], ["all", "extra"]]) assert.throws(() => parseOptions(args));
  assert.equal(parseOptions(["responsive", "--max-shots=0"]).maxShots, 0);
  assert.throws(() => parseOptions(["all", "--max-shots", "-1"]));
  assert.throws(() => parseOptions(["all", "--frac", "-0.1"]));
  assert.deepEqual(parseOptions(["scene", "--scene-views", "-45"]).sceneViews, [-45]);
  assert.deepEqual(parseOptions(["all"]).modes.sort(), Object.keys(MODE_TITLES).sort());
});

test("shipped missions are validated data with a real goal oracle", () => {
  for (const m of MISSIONS) { const v = validateScenario(m); assert(v.actions.length > 3); assert(v.oracle); }
  const b = missionBrief(MISSIONS[0], "https://preview.example/game/");
  assert(b.task.includes(MISSIONS[0].goal));
  assert(b.task.includes("visible controls only"));
  assert(!b.task.includes("#mb-race"), "blind brief must not leak the scripted solution");
  assert.throws(() => missionBrief(MISSIONS[0], "javascript:alert(1)"));
});

test("named replay selects one canonical mission and has bounded local flags", () => {
  const command = ["replay", "--mission", "settings-persistence"];
  const opts = parseOptions([...command, "--max-shots=2", "--timeout-seconds", "45", "--dry-run"]);
  assert.equal(opts.namedMission.id, "settings-persistence");
  assert.equal(opts.file, null);
  assert.deepEqual(opts.modes, ["missions"]);
  assert.equal(opts.maxShots, 2);
  assert.equal(opts.timeoutSeconds, 45);
  assert.equal(opts.dryRun, true);
  for (const flags of [
    ["replacement.json"], ["--scenario", "replacement.json"], ["--modes", "atlas"], ["--url", "http://127.0.0.1:3456"],
    ["--settings", "prefs.json"], ["--max-shots", "0"], ["--max-shots", "6"], ["--timeout-seconds", "29"],
    ["--timeout-seconds", "181"], ["--timeout-seconds", "31.5"], ["--dry-run=true"],
  ]) assert.throws(() => parseOptions([...command, ...flags]), Error, flags.join(" "));
  assert.throws(() => parseOptions(["replay", "--mission", "unknown"]), /Unknown --mission/);
  assert.throws(() => parseOptions(["replay", "scenario.json", "--dry-run"]), /require replay --mission/);
  const legacy = parseOptions(["replay", "scenario.json", "--max-shots=0", "--url", "http://127.0.0.1:3456"]);
  assert.equal(legacy.file, "scenario.json");
  assert.equal(legacy.namedMission, null);
  assert.equal(legacy.maxShots, 0);
});

test("named replay claims its output once and refuses a used directory before browser work", () => {
  const named = ["replay", "--mission", "first-race"];
  assert.notEqual(parseOptions(named).outDir, parseOptions(named).outDir);
  const out = path.join(mkTmpDir("named-replay-output-"), "plan", "run");
  claimMissionOutput(out);
  const report = path.join(out, "report.json");
  fs.writeFileSync(report, '{"previous":true}');
  assert.throws(() => claimMissionOutput(out), { code: "EEXIST" });
  const result = spawnSync(process.execPath, [absSrc("tools/ui/explorer.mjs"), ...named, "--out", out, "--dry-run"], {
    encoding: "utf8", timeout: 15000, env: { ...cleanEnv(), APEX_SUBAGENT: "1" },
  });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /Named replay output already exists/);
  assert.equal(fs.readFileSync(report, "utf8"), '{"previous":true}');
});

test("the named replay session deadline closes its context and waits for the active work", async () => {
  const events = [];
  const closed = Promise.withResolvers();
  const session = { context: { close: async () => { events.push("closed"); closed.resolve(); } } };
  await assert.rejects(runSessionWork(session, async () => {
    events.push("work started");
    await closed.promise;
    events.push("work settled");
    throw new Error("context closed");
  }, 10), /exceeded .* evidence deadline/);
  assert.deepEqual(events, ["work started", "closed", "work settled"]);
});

test("named replay outcome reports observed goal and action count, or the session failure", () => {
  const plan = missionReplayPlan(MISSIONS[0], "artifacts/missions", { timeoutSeconds: 35 });
  const outcome = (status, records, reason) => missionReplayOutcome(plan, { capabilities: [{ id: "missions", status, records, reason }] });
  const success = outcome("passed", [{ id: "first-race-final", details: { goalReached: true, timings: [{}, {}] } }]);
  assert.deepEqual({ status: success.status, goalReached: success.goalReached, actionsCompleted: success.actionsCompleted, evidence: success.evidence }, {
    status: "passed", goalReached: true, actionsCompleted: 2, evidence: { reportJson: "artifacts/missions/report.json", reportHtml: "artifacts/missions/index.html" },
  });
  const actionError = outcome("failed", [{ id: "first-race-final", details: { goalReached: false, timings: [{}], error: "Goal missing" } }]);
  assert.equal(actionError.goalReached, false);
  assert.equal(actionError.reason, "Goal missing");
  const deadline = outcome("failed", [], "Evidence deadline");
  assert.equal(deadline.goalReached, null);
  assert.equal(deadline.actionsCompleted, null);
  assert.equal(deadline.reason, "Evidence deadline");
});

test("replay uses actionable Playwright controls instead of direct DOM click", async () => {
  const seen = [];
  const session = { page: { locator: (selector) => ({ click: async () => seen.push(selector), fill: async (v) => seen.push(v) }), keyboard: { press: async (k) => seen.push(k) } } };
  await performAction(session, { type: "click", selector: "#menu" });
  await performAction(session, { type: "fill", selector: "#name", value: "livery" });
  await performAction(session, { type: "press", key: "Escape" });
  assert.deepEqual(seen, ["#menu", "livery", "Escape"]);
});

test("minimizer oracle matches the same console finding rather than any error", async () => {
  const session = { logs: { errors: [{ kind: "pageerror", message: "Unrelated problem" }, { kind: "console", message: "Expected marker" }] } };
  assert.equal(await matchesOracle(session, { type: "console", kind: "pageerror", pattern: "Expected marker" }), false);
  assert.equal(await matchesOracle(session, { type: "console", kind: "console", pattern: "Expected marker" }), true);
});

test("feedback requires one target and distinguishes missing from ambiguous without inspecting either", async () => {
  const oracle = { type: "feedback", selector: "#status", text: "Expected message" };
  for (const [count, reason] of [[0, "missing-target"], [2, "ambiguous-target"]]) {
    const session = { page: {
      locator: selector => { assert.equal(selector, oracle.selector); return { count: async () => count }; },
      evaluate: async () => { throw new Error("An absent or ambiguous target cannot be measured"); },
    } };
    assert.deepEqual(await checkFeedback(session, oracle), { matches: false, actual: { count, reason } });
  }
});

test("feedback matches only the explicitly inspected root with complete visible text", async () => {
  const oracle = { type: "feedback", selector: "[role=status]", text: "Expected message" };
  const root = { selector: "#status", isRoot: true, text: "Expected message — retry available", renderedText: "Expected message — retry available", renderedTextTruncated: false,
    visibility: "fully-inside", box: { x: 10, y: 20, width: 200, height: 44 } };
  const child = { ...root, selector: "#status-child", isRoot: false };
  let rows = [child, root];
  const session = { page: {
    locator: selector => { assert.equal(selector, oracle.selector); return { count: async () => 1 }; },
    evaluate: async (fn, args) => { assert.equal(fn, inspectUI); assert.deepEqual(args, { root: oracle.selector }); return { feedback: rows }; },
  } };
  const pass = await checkFeedback(session, oracle);
  assert.equal(pass.matches, true, "a root found by a role selector may have a generated ID selector in its report");
  assert.equal(pass.actual, root, "retain the measured row as evidence");
  for (const patch of [
    { visibility: "hidden" }, { visibility: "partly-inside" }, { visibility: "outside" },
    { visibility: "unmeasured-clip" }, { visibility: undefined },
    { renderedText: "A different message" }, { renderedText: "" }, { renderedText: undefined }, { renderedTextTruncated: true },
  ]) {
    const actual = { ...root, ...patch }; rows = [child, actual];
    const result = await checkFeedback(session, oracle);
    assert.equal(result.matches, false, JSON.stringify(patch));
    assert.equal(result.actual, actual, "a passing child cannot substitute for the failed root");
  }
  for (const absent of [[], [child]]) {
    rows = absent;
    assert.deepEqual(await checkFeedback(session, oracle), {
      matches: false, actual: { count: 1, reason: "not-a-populated-feedback-region" },
    });
  }
});

test("replay feedback assertions preserve measured failure evidence and accept the repaired root", async () => {
  const oracle = { type: "feedback", selector: "#status", text: "Expected message" };
  const actual = { selector: "#status", isRoot: true, text: oracle.text, renderedText: oracle.text, renderedTextTruncated: false,
    visibility: "partly-inside", visibleFraction: 0.4, clippedBy: [{ selector: "#body", axis: "y" }] };
  const session = { page: { locator: () => ({ count: async () => 1 }), evaluate: async () => ({ feedback: [actual] }) } };
  await assert.rejects(() => performAction(session, { type: "assert", oracle }), error => {
    const prefix = "Replay assertion failed: ";
    assert.ok(error.message.startsWith(prefix));
    assert.deepEqual(JSON.parse(error.message.slice(prefix.length)), { expected: oracle, actual });
    return true;
  });
  actual.visibility = "fully-inside"; actual.visibleFraction = 1; actual.clippedBy = [];
  await performAction(session, { type: "assert", oracle });
});

test("existing selector visibility and literal text oracles keep their distinct meanings", async () => {
  const session = { page: { locator: () => ({ isVisible: async () => false, textContent: async () => "Expected message" }) } };
  assert.equal(await matchesOracle(session, { type: "selector", selector: "#status" }), false);
  assert.equal(await matchesOracle(session, { type: "selector", selector: "#status", state: "hidden" }), true);
  assert.equal(await matchesOracle(session, { type: "text", selector: "#status", text: "Expected message" }), true);
});

test("race mission verifies actual track and weather instead of just a visible HUD", async () => {
  const oracle = validateScenario(MISSIONS[0]).oracle;
  assert.equal(oracle.type, "game");
  assert.equal(await matchesOracle({ page: { evaluate: async () => ({ track: "monza", weather: "wet" }) } }, oracle), false);
  assert.equal(await matchesOracle({ page: { evaluate: async () => ({ track: "monaco", weather: "dry" }) } }, oracle), false);
  assert.equal(await matchesOracle({ page: { evaluate: async () => ({ track: "monaco", weather: "wet" }) } }, oracle), true);
});

test("fault profiles leave ordinary scripts alone, intercept assets and restore routing", async () => {
  let handler, restored = false, aborted = false, continued = false;
  const context = { route: async (pattern, fn) => { handler = fn; }, unroute: async (pattern, fn) => { restored = pattern === "**/*" && fn === handler; } };
  const f = await installFault(context, "missing-assets");
  const route = (url) => ({ request: () => ({ url: () => url }), fallback: async () => { continued = true; }, abort: async () => { aborted = true; } });
  await handler(route("http://localhost/js/probe-fixture.js")); assert(continued); assert(!aborted);
  await handler(route("http://localhost/assets/missing.glb")); assert(aborted); assert.equal(f.events.length, 1);
  await f.restore(); assert(restored);
});

test("asset faults compose with earlier fixtures and restore only their own handler", async () => {
  const handlers = [], calls = [];
  const context = {
    route: async (pattern, fn) => { handlers.push(fn); },
    unroute: async (pattern, fn) => { assert.equal(pattern, "**/*"); handlers.splice(handlers.indexOf(fn), 1); }
  };
  const fixture = async () => { calls.push("fixture"); return "fixture"; };
  await context.route("**/*", fixture);
  const request = async url => {
    const chain = handlers.slice().reverse();
    const dispatch = i => i === chain.length ? Promise.resolve("network") : chain[i]({
      request: () => ({ url: () => url }), fallback: () => dispatch(i + 1),
      continue: async () => "network", abort: async () => "aborted"
    });
    return dispatch(0);
  };
  const fault = await installFault(context, "missing-assets");
  assert.equal(await request("https://example.test/api/schedule"), "fixture");
  assert.equal(await request("https://example.test/assets/model.glb"), "aborted");
  await fault.restore();
  assert.deepEqual(handlers, [fixture]);
  assert.equal(await request("https://example.test/assets/model.glb"), "fixture");
  assert.equal(calls.length, 2);
});

test("restoring a slow asset fault drains its pending request through the remaining fixture", async () => {
  let handler, removed = false, fallbackFinished = false;
  const context = {
    route: async (pattern, fn) => { handler = fn; },
    unroute: async (pattern, fn) => { assert.equal(fn, handler); removed = true; }
  };
  const fault = await installFault(context, "slow-assets");
  const request = handler({ request: () => ({ url: () => "https://example.test/assets/model.glb" }),
    fallback: async () => { assert(removed); fallbackFinished = true; return "fixture"; } });
  assert.equal(fault.events.length, 1); assert(!fallbackFinished);
  await fault.restore();
  assert(fallbackFinished); await request;
});

test("DOM screening ignores controls inside closed folds but preserves real offscreen findings", () => {
  const rect = { x: 1100, y: 0, width: 20, height: 20, right: 1120, bottom: 20 };
  const summary = { contains: () => false };
  const fold = { tagName: "DETAILS", open: false, querySelector: () => summary, parentElement: null, getBoundingClientRect: () => ({ x: 0, y: 0, right: 1000, bottom: 800 }) };
  const control = { id: "test-control", tagName: "BUTTON", textContent: "TEST", parentElement: fold, getAttribute: () => null,
    closest: () => null, getBoundingClientRect: () => rect };
  const root = { ...control, id: "overlay", parentElement: null };
  const document = { querySelectorAll: (selector) => selector.includes(".screen") ? [root] : selector.startsWith("button") ? [control] : [],
    documentElement: { scrollWidth: 1000, dataset: {} }, activeElement: null, getElementById: () => null };
  const ctx = vm.createContext({ document, window: {}, innerWidth: 1000, innerHeight: 800, location: { href: "http://localhost/" }, CSS: { escape: (s) => s },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), matchMedia: () => ({ matches: false }) });
  const inspect = () => JSON.parse(JSON.stringify(vm.runInContext(`(${inspectUI.toString()})()`, ctx)));
  assert.deepEqual(inspect().controls, []);
  fold.open = true;
  assert(inspect().issues.some((i) => i.kind === "offscreen" && i.selector === "#test-control"));
  assert(inspect().roots.includes("overlay"));
});

test("scene diagnostics read the presented state and pause before any DOM/ARIA work, including on failure", () => {
  const calls = [];
  const a = { scene: () => { calls.push("scene"); return { visible: true }; }, camState: () => { calls.push("camera"); return {}; }, headless: (on) => calls.push(on ? "pause" : "resume") };
  const ctx = vm.createContext({ window: { __apex: a } });
  vm.runInContext(`(${captureSceneDiagnostics.toString()})()`, ctx);
  assert.deepEqual(calls, ["scene", "camera", "pause"]);
  calls.length = 0; a.scene = () => { throw new Error("diagnostics failed"); };
  assert.throws(() => vm.runInContext(`(${captureSceneDiagnostics.toString()})()`, ctx));
  assert.deepEqual(calls, ["pause"]);
});

test("inspector resolves multi-ID labels, native roles and pressed state", () => {
  const attrs = { "aria-labelledby": "first second", "aria-pressed": "false" };
  const rect = { x: 10, y: 10, width: 150, height: 44, right: 160, bottom: 54 };
  const control = { id: "toggle", tagName: "BUTTON", textContent: "", parentElement: null, type: "button",
    getAttribute: k => attrs[k] ?? null, closest: () => null, getBoundingClientRect: () => rect };
  const document = { querySelectorAll: s => s.startsWith("button") ? [control] : [],
    documentElement: { scrollWidth: 1000, dataset: {} }, activeElement: null,
    getElementById: id => ({ first: { textContent: "Audio\n" }, second: { textContent: " layers" } })[id] };
  const ctx = vm.createContext({ document, window: {}, innerWidth: 1000, innerHeight: 800, location: { href: "http://localhost/" }, CSS: { escape: s => s },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), matchMedia: () => ({ matches: false }) });
  const inspect = () => JSON.parse(JSON.stringify(vm.runInContext(`(${inspectUI.toString()})()`, ctx)));
  assert.equal(inspect().controls[0].name, "Audio layers");
  document.documentElement.dataset = { uiTheme: "light", uiContrast: "high", menuAccent: "blue", hudAccent: "white", textSize: "large", cvd: "deuteranopia", menuHelp: "off", motion: "reduce" };
  assert.deepEqual(inspect().adaptive.preferences, document.documentElement.dataset);
  assert.equal(inspect().controls[0].pressed, "false");
  attrs["aria-pressed"] = "true";
  assert.equal(inspect().controls[0].pressed, "true");
  control.tagName = "INPUT"; control.type = "range"; control.value = "50";
  assert.equal(inspect().controls[0].role, "slider");
});

test("inspector ignores boxless contents ancestors but preserves an outer real clip", () => {
  const rect = { x: 20, y: 20, width: 160, height: 50, right: 180, bottom: 70 };
  const zero = { x: 0, y: 0, width: 0, height: 0, right: 0, bottom: 0 };
  const outer = { id: "outer", tagName: "DIV", parentElement: null, getBoundingClientRect: () => ({ ...rect, right: 100, width: 80 }) };
  const contents = { id: "contents", tagName: "DIV", parentElement: outer, getBoundingClientRect: () => zero };
  const control = { id: "target", tagName: "BUTTON", textContent: "Visible action", parentElement: contents,
    getAttribute: () => null, closest: () => null, getBoundingClientRect: () => rect };
  const document = { querySelectorAll: s => s.startsWith("button") ? [control] : [], elementFromPoint: () => control,
    documentElement: { scrollWidth: 1000, dataset: {} }, activeElement: null };
  let outerClips = false;
  const ctx = vm.createContext({ document, window: {}, innerWidth: 1000, innerHeight: 800, location: { href: "http://localhost/" }, CSS: { escape: s => s },
    getComputedStyle: e => ({ display: e === contents ? "contents" : "block", visibility: "visible", opacity: "1",
      overflowX: e === contents || e === outer && outerClips ? "hidden" : "visible", overflowY: "visible" }), matchMedia: () => ({ matches: false }) });
  const inspect = () => JSON.parse(JSON.stringify(vm.runInContext(`(${inspectUI.toString()})()`, ctx)));
  assert.deepEqual(inspect().controls[0].reachability.clippedBy, []);
  assert.equal(inspect().controls[0].reachability.hit, "hits");
  outerClips = true;
  assert.deepEqual(inspect().controls[0].reachability.clippedBy, [{ selector: "#outer", axis: "x" }]);
});

test("semantic state keys distinguish constant-label toggle changes", async () => {
  const { stateKey } = await import("../../tools/ui/explorer/core.mjs");
  const a = { viewport: { width: 1000, height: 800 }, controls: [{ selector: "#audio", role: "button", name: "Whine", pressed: "false" }] };
  const b = { ...a, controls: [{ ...a.controls[0], pressed: "true" }] };
  assert.notEqual(stateKey(a), stateKey(b));
});

test("inspect CLI validates routes and selector budgets before browser acquisition", () => {
  const opts = parseOptions(["inspect", "--screen", "settings", "--styles", "#pm-uiscale"]);
  assert.equal(opts.command, "inspect"); assert.equal(opts.styles, "#pm-uiscale");
  for (const args of [["inspect", "--screen", "missing"], ["inspect", "--styles", " "] , ["inspect", "--selector", "x".repeat(513)], ["missions", "--styles", "button"]]) assert.throws(() => parseOptions(args));
  assert.deepEqual(parseOptions(["inspect", "--viewports", "390x844,844x390"]).viewports, [{ width: 390, height: 844 }, { width: 844, height: 390 }]);
  for (const size of ["", "390x", "239x844", "390x2161", "Infinityx844", "390.5x844", Array(9).fill("390x844").join(",")]) assert.throws(() => parseOptions(["inspect", "--viewports=" + size]));
  assert.throws(() => parseOptions(["responsive", "--viewports", "390x844"]));
});

test("inspect CLI bounds round-trip and audit inputs before browser acquisition", () => {
  const options = parseOptions(["inspect", "--viewports", "390x844,844x390", "--roundtrip", "--audit", "artifacts/audit.json"]);
  assert.equal(options.roundTrip, true); assert.equal(options.audit, "artifacts/audit.json");
  for (const args of [["inspect", "--roundtrip"], ["inspect", "--viewports", "390x844", "--roundtrip=false"], ["inspect", "--audit="], ["missions", "--audit", "x.json"], ["inspect", "--audit"]]) assert.throws(() => parseOptions(args));
});

test("inspector diffs separate semantic changes from movement and include runtime bindings", async () => {
  const { diffInspections } = await import("../../tools/ui/explorer/inspector.mjs");
  const control = { selector: "#size", value: "100", box: { x: 0 }, binding: { runtime: 100 } };
  const before = { controls: [control], focus: null, issues: [] };
  const after = { ...before, controls: [{ ...control, box: { x: 12 } }] };
  assert.deepEqual(diffInspections(before, after).changed, []);
  assert.deepEqual(diffInspections(before, after).layout, ["#size"]);
  after.controls[0].binding = { runtime: 101 };
  assert.equal(diffInspections(before, after).changed.length, 1);
  const adapted = { ...before, controls: [{ ...control, layout: { "flex-wrap": "wrap" }, layoutAncestors: ["#sheet"] }],
    adaptive: { rootTokens: { "--ui-scale": "1.3" } }, layoutContexts: [{ selector: "#sheet", box: { width: 400 } }] };
  assert.deepEqual(diffInspections(before, adapted).changed, []);
  assert.deepEqual(diffInspections(before, adapted).layout, ["#size"]);
  assert.deepEqual(diffInspections(before, adapted).layoutContexts, ["#sheet"]);
  assert.equal(diffInspections(before, adapted).environmentChanged, true);
});

test("inspector diffs ignore nested object key order and preserve array order", async () => {
  const { diffInspections } = await import("../../tools/ui/explorer/inspector.mjs");
  const control = { selector: "#size", binding: { status: "mapped", options: [100, 150] }, box: { x: 0, y: 8 }, layoutAncestors: ["#sheet", "#menu"] };
  const before = {
    controls: [control], viewport: { width: 844, height: 390 }, adaptive: { scale: 1, safe: { top: 0, left: 8 } },
    feedback: [{ severity: "info", text: "Ready" }, { text: "Next" }],
    layoutContexts: [{ selector: "#sheet", box: { x: 0, width: 400 } }],
    focus: { selector: "#size", role: "slider" }, roots: [{ selector: "#sheet", visible: true }],
    views: [{ name: "settings", active: true }], issues: [],
  };
  const reordered = {
    controls: [{ layoutAncestors: control.layoutAncestors, box: { y: 8, x: 0 }, binding: { options: [100, 150], status: "mapped" }, selector: "#size" }],
    viewport: { height: 390, width: 844 }, adaptive: { safe: { left: 8, top: 0 }, scale: 1 },
    feedback: [{ text: "Ready", severity: "info" }, { text: "Next" }],
    layoutContexts: [{ box: { width: 400, x: 0 }, selector: "#sheet" }],
    focus: { role: "slider", selector: "#size" }, roots: [{ visible: true, selector: "#sheet" }],
    views: [{ active: true, name: "settings" }], issues: [],
  };
  assert.deepEqual(diffInspections(before, reordered), diffInspections(before, before));

  reordered.controls[0].binding.options.reverse();
  reordered.controls[0].layoutAncestors = ["#menu", "#sheet"];
  reordered.feedback.reverse();
  reordered.viewport.width = 800;
  const changed = diffInspections(before, reordered);
  assert.deepEqual(changed.changed.map(row => row.selector), ["#size"]);
  assert.deepEqual(changed.layout, ["#size"]);
  assert.equal(changed.feedbackChanged, true);
  assert.equal(changed.viewportChanged, true);
});

test("responsive inspection validates before mutation and restores viewport even on failure", async () => {
  const { inspectResponsive } = await import("../../tools/ui/explorer/inspector.mjs");
  const changes = [], original = { width: 1280, height: 800 }; let current = original, fail = false;
  const page = { viewportSize: () => current, setViewportSize: async v => { changes.push(v); current = v; },
    evaluate: async (fn, args) => {
      if (!args) return;
      if (fail) throw new Error("Root disappeared during resize");
      return { controls: [], viewport: current, issues: [] };
    }, locator: () => ({ ariaSnapshot: async () => "Settings" }) };
  await assert.rejects(() => inspectResponsive(page, { viewports: [{ width: 200, height: 800 }] }), /viewports/);
  assert.deepEqual(changes, []);
  const viewports = [{ width: 390, height: 844 }, { width: 844, height: 390 }];
  const report = await inspectResponsive(page, { viewports });
  assert.deepEqual(changes, [...viewports, original]);
  assert.equal(report.records[1].diff.viewportChanged, true);
  assert.equal(report.records[0].diff, null);
  const roundTrip = await inspectResponsive(page, { viewports, roundTrip: true });
  assert.deepEqual(roundTrip.records.map(r => r.phase), ["forward", "forward", "reverse"]);
  assert.deepEqual(roundTrip.records.map(r => r.sourceIndex), [0, 1, 0]);
  assert.deepEqual(changes.slice(-4), [...viewports, viewports[0], original]);
  assert.ok(roundTrip.paths);

  fail = true;
  await assert.rejects(() => inspectResponsive(page, { viewports }), /Root disappeared/);
  assert.deepEqual(current, original);
  assert.deepEqual(changes.slice(-2), [viewports[0], original]);
  await assert.rejects(() => inspectResponsive({ viewportSize: () => null }, { viewports }), /restorable/);
});

test("CSS inspection detaches its CDP session when the selector is ambiguous", async () => {
  const { inspectPage } = await import("../../tools/ui/explorer/inspector.mjs");
  let detached = false;
  const cdp = { on() {}, async send(method) { return method === "DOM.getDocument" ? { root: { nodeId: 1 } } : method === "DOM.querySelectorAll" ? { nodeIds: [2, 3] } : {}; }, async detach() { detached = true; } };
  const page = { evaluate: async () => ({}), locator: () => ({ ariaSnapshot: async () => "button" }), context: () => ({ newCDPSession: async () => cdp }) };
  await assert.rejects(() => inspectPage(page, { styles: "button" }), /exactly one/);
  assert.equal(detached, true);
});

test("inspect CLI bounds touch, boot, safe-area and summary flags before browser acquisition", () => {
  const o = parseOptions(["inspect", "--screen", "settings", "--touch", "--boot", "932x430", "--safe", "0,59,21,59", "--summary"]);
  assert.equal(o.touch, true); assert.equal(o.summary, true);
  assert.deepEqual(o.boot, { width: 932, height: 430 });
  assert.deepEqual(o.safe, { top: 0, right: 59, bottom: 21, left: 59 });
  const plain = parseOptions(["inspect"]);
  assert.equal(plain.touch, false); assert.equal(plain.boot, null); assert.equal(plain.safe, null);
  for (const args of [["inspect", "--safe", "1,2,3"], ["inspect", "--safe", "0,59,21,-1"], ["inspect", "--safe", "0,59,21,201"], ["inspect", "--safe", "a,b,c,d"],
    ["inspect", "--boot", "932"], ["inspect", "--boot", "100x100"], ["inspect", "--touch=yes"], ["inspect", "--summary=1"],
    ["missions", "--touch"], ["responsive", "--safe", "0,0,0,0"], ["all", "--boot", "932x430"]]) assert.throws(() => parseOptions(args), String(args));
});

test("busy box and held lock defer with exit 75, distinct from a failed probe", async () => {
  const { loadDeferral, deferral } = await import("../../tools/ui/explorer.mjs");
  assert.equal(loadDeferral(2.9), null);
  assert.equal(loadDeferral(3).exitCode, 75);
  assert.match(loadDeferral(4.2).message, /deferred/);
  assert.equal(deferral("Browser occupied").exitCode, 75);
});

test("inspect summary prints one line per issue and marks provisional records", async () => {
  const { summarizeInspection } = await import("../../tools/ui/explorer.mjs");
  const report = { records: [
    { requestedViewport: { width: 932, height: 430 }, inspection: { issues: [{ kind: "blocked", selector: "#a", message: "A covered", provisional: true }] } },
    { requestedViewport: { width: 844, height: 390 }, inspection: { issues: [] } }] };
  const summary = summarizeInspection(report, "select");
  assert(summary.includes("select\t932x430\tblocked (provisional)\t#a\tA covered"));
  assert(summary.includes("select\t844x390\tno-findings\tcoverage"));
  assert(summary.includes("bindings=unknown"));
  const single = summarizeInspection({ viewport: { width: 1280, height: 800 }, issues: [], settlement: { stable: true, truncated: true } }, "settings");
  assert(single.includes("settlement=stable; truncated=settlement"));
  assert(single.includes("behavior=not-tested; persistence=not-tested"));
  assert(!single.includes("clean"));
});

test("binding assertions require live agreement and the exact saved value, never an unmapped pass", async () => {
  const { checkBinding } = await import("../../tools/ui/explorer/browser.mjs");
  let binding = { status: "matches", runtime: "light", saved: { status: "read", value: "light" } };
  const session = { page: { evaluate: async () => ({ controls: [{ binding }] }) } };
  const oracle = { type: "binding", selector: "#theme", runtime: "light", saved: "light" };
  assert.equal((await checkBinding(session, oracle)).matches, true);
  for (const change of [{ status: "unmapped" }, { status: "unavailable" }, { status: "mismatch" },
    { saved: { status: "unavailable", value: "light" } }, { saved: { status: "read", value: null } }, { runtime: "dark" }]) {
    binding = { status: "matches", runtime: "light", saved: { status: "read", value: "light" }, ...change };
    assert.equal((await checkBinding(session, oracle)).matches, false);
    await assert.rejects(() => performAction(session, { type: "assert", oracle }), /Replay assertion failed:.*actual/);
  }
});

test("inspector scopes include the control itself, reject ambiguity and expose bounded coverage", () => {
  const rect = { x: 5, y: 5, width: 120, height: 44, right: 125, bottom: 49 };
  let runtime = "dark", ambiguous = false;
  const group = { id: "as-uiTheme", tagName: "DIV", parentElement: null, getBoundingClientRect: () => rect, children: [] };
  const buttons = ["Dark", "Light", "System"].map((textContent, index) => ({ id: `theme-${index}`, tagName: "BUTTON", type: "button", textContent,
    parentElement: group, getAttribute: k => k === "aria-pressed" ? String(index === 0) : null,
    closest: () => null, contains: () => false, matches: s => s !== ":disabled", querySelectorAll: () => [], getBoundingClientRect: () => rect }));
  group.children = buttons;
  const document = { querySelectorAll: s => s === "#scope" ? ambiguous ? [group, group] : [group] : s === "#theme-0" ? [buttons[0]] : [],
    elementFromPoint: () => buttons[0], documentElement: { scrollWidth: 1000, dataset: {} }, activeElement: null };
  group.querySelectorAll = () => buttons;
  const context = vm.createContext({ document, window: {}, AppearanceOpts: { theme: () => runtime }, GameStore: { store: { get: () => "dark" } },
    innerWidth: 1000, innerHeight: 800, location: { href: "http://localhost/" }, CSS: { escape: s => s },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), matchMedia: () => ({ matches: false }) });
  const inspect = options => JSON.parse(JSON.stringify(vm.runInContext(`(${inspectUI.toString()})(${JSON.stringify(options)})`, context)));
  const single = inspect({ root: "#theme-0" });
  assert.equal(single.controls.length, 1);
  assert.equal(single.controls[0].binding.status, "matches");
  assert.equal(single.coverage.bindings.matches, 1);
  runtime = "light";
  assert.equal(inspect({ root: "#theme-0" }).controls[0].binding.status, "mismatch");
  const limited = inspect({ root: "#scope", limit: 1 });
  assert.deepEqual(limited.coverage.controls, { total: 3, inspected: 1, omitted: 2 });
  assert.equal(limited.truncated, true);
  assert.equal(limited.coverage.persistence, "not-tested");
  ambiguous = true;
  assert.throws(() => inspect({ root: "#scope" }), /exactly one.*matched 2/);
  assert.throws(() => inspect({ root: "#missing" }), /exactly one.*matched 0/);
});

test("inspector counts a native label as the tap target and the bare root as not hit-testable", () => {
  const rect = (x, y, w, h) => ({ x, y, width: w, height: h, right: x + w, bottom: y + h });
  const row = { tagName: "LABEL", parentElement: null, textContent: "BRAKING CUES", getBoundingClientRect: () => rect(0, 0, 400, 56), contains: () => false };
  const box = { id: "cues", tagName: "INPUT", type: "checkbox", checked: false, textContent: "", parentElement: row, labels: [row],
    getAttribute: () => null, closest: () => null, contains: () => false, getBoundingClientRect: () => rect(4, 21, 14, 14) };
  const html = { tagName: "HTML" };
  let hit = row;
  const document = { querySelectorAll: s => s.startsWith("button") ? [box] : [], elementFromPoint: () => hit,
    documentElement: html, body: { tagName: "BODY" }, activeElement: null, getElementById: () => null };
  html.scrollWidth = 1000; html.dataset = {};
  const ctx = vm.createContext({ document, window: {}, innerWidth: 1000, innerHeight: 800, location: { href: "http://localhost/" }, CSS: { escape: s => s },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", overflowX: "visible", overflowY: "visible" }), matchMedia: () => ({ matches: true }) });
  const inspect = () => JSON.parse(JSON.stringify(vm.runInContext(`(${inspectUI.toString()})()`, ctx)));
  const labelled = inspect();
  assert.equal(labelled.controls[0].reachability.hit, "hits");
  assert.equal(labelled.issues.some(i => i.kind === "tiny-target"), false, "the 400x56 label row is the target, not the 14px box");
  box.labels = [];
  assert.match(inspect().issues.find(i => i.kind === "tiny-target").message, /14\.0 × 14\.0/);
  hit = html;
  const bare = inspect();
  assert.equal(bare.controls[0].reachability.hit, "not-hit-testable");
  assert.deepEqual(bare.issues.filter(i => i.kind === "blocked"), []);
  assert(bare.issues.some(i => i.kind === "not-hit-testable"));
  hit = { tagName: "DIV", id: "cover", parentElement: null };
  assert(inspect().issues.some(i => i.kind === "blocked" && /#cover/.test(i.message)));
});

test("responsive inspection resamples an unsettled record once, then marks its issues provisional", async () => {
  const { inspectResponsive } = await import("../../tools/ui/explorer/inspector.mjs");
  let settles = 0, settleScript = [false, false, true, true];
  let current = { width: 1280, height: 800 };
  const page = { viewportSize: () => current, setViewportSize: async v => { current = v; },
    evaluate: async (fn, args) => {
      if (fn.name === "settleLayout") return { stable: settleScript[settles++] ?? true, frames: 3 };
      if (fn.name === "captureAuditEnvironment") return {};
      return { controls: [], viewport: current, issues: [{ kind: "blocked", selector: "#x", message: "x" }] };
    }, locator: () => ({ ariaSnapshot: async () => "" }) };
  const report = await inspectResponsive(page, { viewports: [{ width: 932, height: 430 }, { width: 844, height: 390 }] });
  assert.equal(settles, 3, "first record settles twice, second once");
  assert.equal(report.records[0].settlement.retried, true);
  assert.equal(report.records[0].inspection.provisional, true);
  assert.equal(report.records[0].inspection.issues[0].provisional, true);
  assert.equal(report.records[1].inspection.provisional, undefined);
  assert.equal(report.records[1].inspection.issues[0].provisional, undefined);
});

test("single-size inspect settles before reading and keeps the settlement record", async () => {
  const { inspectSettled } = await import("../../tools/ui/explorer/inspector.mjs");
  const calls = [];
  const page = { evaluate: async (fn) => {
      calls.push(fn.name);
      if (fn.name === "settleLayout") return { stable: calls.filter(n => n === "settleLayout").length > 1, frames: 3 };
      if (fn.name === "captureAuditEnvironment") return {};
      return { controls: [], issues: [{ kind: "blocked", selector: "#x", message: "x" }] };
    }, locator: () => ({ ariaSnapshot: async () => "" }) };
  const { settlement, inspection } = await inspectSettled(page, { root: "#pmsettings" });
  assert.equal(calls[0], "settleLayout", "settles before the DOM read");
  assert.equal(settlement.retried, true); assert.equal(settlement.stable, true);
  assert.equal(inspection.provisional, undefined);
  assert.equal(inspection.issues[0].provisional, undefined);
});

test("an unsettled record with no animation frames is not retried (more time cannot help)", async () => {
  const { inspectSettled } = await import("../../tools/ui/explorer/inspector.mjs");
  let settles = 0;
  const page = { evaluate: async (fn) => {
      if (fn.name === "settleLayout") { settles++; return { stable: false, frames: 0 }; }
      if (fn.name === "captureAuditEnvironment") return {};
      return { controls: [], issues: [{ kind: "offscreen", selector: "#x", message: "x" }] };
    }, locator: () => ({ ariaSnapshot: async () => "" }) };
  const { settlement, inspection } = await inspectSettled(page, {});
  assert.equal(settles, 1); assert.equal(settlement.retried, undefined);
  assert.equal(inspection.provisional, true); assert.equal(inspection.issues[0].provisional, true);
});

test("inspector: a control whose centre is under a sibling past a scroller edge reads needs-scroll, not blocked (T11)", () => {
  const rect = (x, y, w, h) => ({ x, y, width: w, height: h, right: x + w, bottom: y + h });
  const scroller = { tagName: "DIV", id: "body", parentElement: null, scrollHeight: 500, clientHeight: 200, getBoundingClientRect: () => rect(0, 0, 400, 200) };
  const input = { id: "name", tagName: "INPUT", type: "text", value: "", textContent: "", parentElement: scroller, labels: [],
    getAttribute: () => null, closest: () => null, contains: () => false, getBoundingClientRect: () => rect(10, 199, 300, 40) };
  const overlay = { tagName: "DIV", id: "footer", parentElement: null };
  const document = { querySelectorAll: s => s.startsWith("button") ? [input] : [], documentElement: { tagName: "HTML", scrollWidth: 400, dataset: {} },
    body: { tagName: "BODY" }, activeElement: null, getElementById: () => null, elementFromPoint: () => overlay };
  const ctx = vm.createContext({ document, window: {}, innerWidth: 400, innerHeight: 200, location: { href: "http://localhost/" }, CSS: { escape: s => s },
    getComputedStyle: p => ({ display: "block", visibility: "visible", opacity: "1", overflowX: "visible", overflowY: p === scroller ? "auto" : "visible" }), matchMedia: () => ({ matches: true }) });
  const inspect = () => JSON.parse(JSON.stringify(vm.runInContext(`(${inspectUI.toString()})()`, ctx)));
  const sliver = inspect();
  assert.equal(sliver.controls[0].reachability.hit, "needs-scroll");
  assert.deepEqual(sliver.issues.filter(i => i.kind === "blocked"), []);
  input.getBoundingClientRect = () => rect(10, 100, 300, 40); // fully inside the scroller: a real overlay stays blocked
  assert.equal(inspect().controls[0].reachability.hit, "blocked");
});


test('binding assertions tolerate finite numeric serialization without coercing other types', async () => {
  const { checkBinding } = await import('../../tools/ui/explorer/browser.mjs');
  let runtime = 109.00000000000001, saved = runtime;
  const session = { page: { evaluate: async () => ({ controls: [{ binding: {
    status: 'matches', runtime, saved: { status: 'read', value: saved },
  } }] }) } };
  const oracle = { type: 'binding', selector: '#scale', runtime: 109, saved: 109 };
  assert.equal((await checkBinding(session, oracle)).matches, true);
  for (const wrong of [109.001, '109', true, NaN, Infinity]) {
    runtime = wrong;
    assert.equal((await checkBinding(session, oracle)).matches, false);
  }
  runtime = 109; saved = '109';
  assert.equal((await checkBinding(session, oracle)).matches, false);
  runtime = 'light'; saved = 'light';
  assert.equal((await checkBinding(session, { ...oracle, runtime: 'light', saved: 'light' })).matches, true);
});

test('inspector includes pointer-only controls, named canvases and bounded select options in boxless regions', () => {
  const rect = { x: 10, y: 10, width: 100, height: 44, right: 110, bottom: 54 };
  const element = (id, tagName, attrs = {}) => ({ id, tagName, parentElement: null, textContent: '', tabIndex: 0,
    getAttribute: k => attrs[k] ?? null, closest: () => null, contains: () => false, matches: () => false,
    querySelectorAll: () => [], getBoundingClientRect: () => rect });
  const pointer = element('next', 'BUTTON', { 'aria-hidden': 'true' });
  pointer.closest = s => s.includes('aria-hidden') ? pointer : null;
  const canvas = element('editor', 'CANVAS', { 'aria-label': 'Track drawing' });
  const decorative = element('decorative', 'CANVAS');
  const select = element('theme', 'SELECT', { 'aria-label': 'Theme' });
  select.value = 'dark';
  select.options = Array.from({ length: 70 }, (_, i) => ({ label: i === 0 ? 'x'.repeat(170) : `Choice ${i}`,
    value: String(i), selected: i === 0, disabled: false, closest: () => i === 1 ? {} : null }));
  const region = element('sheet', 'DIV');
  region.getBoundingClientRect = () => ({ ...rect, width: 0, height: 0 });
  region.querySelectorAll = () => [pointer];
  const unfocusable = element('inactive-canvas', 'CANVAS', { 'aria-label': 'Inactive' }); unfocusable.tabIndex = -1;
  const hidden = element('hidden', 'BUTTON'); hidden.closest = s => s.includes('[hidden]') ? hidden : null;
  let activeView = canvas;
  const controls = [pointer, canvas, decorative, select, unfocusable, hidden];
  const document = { querySelectorAll: s => s.includes('.screen') ? [region] : s.startsWith('button') ? controls : s.startsWith('[role=') ? [activeView] : [],
    documentElement: { scrollWidth: 1000, dataset: {} }, activeElement: null, elementFromPoint: () => pointer };
  const context = vm.createContext({ document, window: {}, innerWidth: 1000, innerHeight: 800,
    location: { href: 'http://localhost/' }, CSS: { escape: s => s }, matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) });
  const report = JSON.parse(JSON.stringify(vm.runInContext(`(${inspectUI.toString()})()`, context)));
  assert.deepEqual(report.roots, ['sheet']);
  assert.deepEqual(report.views, ['#editor']);
  activeView = element('dh-panel', 'DIV', { 'aria-labelledby': 'dh-tab-export' });
  const exportView = JSON.parse(JSON.stringify(vm.runInContext(`(${inspectUI.toString()})()`, context)));
  assert.deepEqual(exportView.views, ['#dh-panel[aria-labelledby=\"dh-tab-export\"]']);
  assert.deepEqual(report.controls.map(c => c.selector), ['#next', '#editor', '#theme']);
  assert.equal(report.controls[0].interactionKind, 'pointer-only');
  assert.equal(report.controls[0].ariaHidden, true);
  assert.equal(report.controls[1].interactionKind, 'custom-surface');
  assert(!report.issues.some(i => i.kind === 'unnamed' && i.selector === '#next'));
  const choices = report.controls[2];
  assert.equal(choices.options.length, 64);
  assert.equal(choices.options[0].name.length, 160);
  assert.equal(choices.options[0].truncated, true);
  assert.equal(choices.options[1].disabled, true);
  assert.deepEqual(choices.optionCoverage, { total: 70, inspected: 64, omitted: 6, truncated: true });
});

test('garage routes stop when deferred content never becomes ready', async () => {
  const { openGarageTab } = await import('../../tools/ui/menu-screens.mjs');
  const clicks = [];
  const page = { click: async s => clicks.push(s), waitForSelector: async s => {
    if (s.includes('aria-busy')) throw new Error('Garage content remained busy');
  } };
  await assert.rejects(() => openGarageTab(page, 'team'), /remained busy/);
  assert.deepEqual(clicks, ['#mb-garage'], 'never silently skip a missing tab or click stale content');
});

test('theme persistence recipe exercises the current native control on both sides of reload', () => {
  const mission = MISSIONS.find(m => m.id === 'settings-persistence');
  const reload = mission.actions.findIndex(a => a.type === 'reload');
  assert(mission.actions.some(a => a.type === 'select' && a.selector === '#pm-uitheme-sel' && a.value === 'light'));
  for (const actions of [mission.actions.slice(0, reload), mission.actions.slice(reload + 1)]) {
    assert(actions.some(a => a.type === 'assert' && a.oracle.selector === '#pm-uitheme-sel' && a.oracle.saved === 'light'));
  }
});

test('reload blocks subsequent replay actions until the game boot boundary', async () => {
  const seen = []; let releaseBoot;
  const page = { reload: async () => seen.push('document'),
    waitForFunction: async () => { seen.push('boot-pending'); await new Promise(resolve => { releaseBoot = resolve; }); },
    evaluate: async () => seen.push('pause-menu-rendering') };
  let finished = false;
  const work = performAction({ page }, { type: 'reload' }).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false, 'DOMContentLoaded alone cannot authorize a replay click');
  assert.deepEqual(seen, ['document', 'boot-pending']);
  releaseBoot(); await work;
  assert.deepEqual(seen, ['document', 'boot-pending', 'pause-menu-rendering']);
});

// Device resolution is independent of CSS layout size; mobile identity must be complete.
test("UI profiles preserve descriptor browser chrome, DPR and touch while labeling custom sizes", async () => {
  const { resolveUIProfile, uiTestOptions } = await import("../../tools/lib/ui-device-profile.mjs");
  const { devices } = await import("playwright");
  const phone = resolveUIProfile({ touch: true });
  assert.equal(phone.profile.device, 'iPhone 15');
  assert.equal(phone.contextOptions.deviceScaleFactor, 3);
  assert.equal(phone.contextOptions.isMobile, true);
  assert.equal(phone.contextOptions.hasTouch, true);
  assert.deepEqual(phone.contextOptions.viewport, { width: 393, height: 852 });
  assert.deepEqual(phone.contextOptions.screen, devices['iPhone 15'].screen);
  assert.deepEqual(resolveUIProfile({ touch: true, viewport: { width: 852, height: 368 } }).contextOptions.screen, { width: 852, height: 393 });
  assert.equal(phone.profile.kind, 'device-emulation');
  const tablet = uiTestOptions({ device: 'iPad Mini' });
  assert.deepEqual(tablet.contextOptions.screen, { width: 768, height: 1024 });
  assert(!Object.hasOwn(tablet, 'screen'), 'screen must use the Playwright Test contextOptions channel');
  assert.equal(tablet.isMobile, true);
  const desktop = uiTestOptions({ device: 'Desktop Chrome' });
  assert.deepEqual(desktop.contextOptions.screen, devices['Desktop Chrome'].screen);
  assert.notDeepEqual(desktop.contextOptions.screen, desktop.viewport, 'desktop monitor and browser window are independent');
  assert(!Object.hasOwn(phone.contextOptions, 'defaultBrowserType'));
  const stress = resolveUIProfile({ touch: true, viewport: { width: 844, height: 390 }, deviceScaleFactor: 1 });
  assert.equal(stress.profile.kind, 'custom-css-viewport');
  assert.equal(stress.profile.raster, 'geometry-override');
  assert.deepEqual(stress.contextOptions.screen, { width: 844, height: 390 });
  assert.equal(stress.contextOptions.isMobile, true);
  assert.equal(resolveUIProfile({ viewport: { width: 390, height: 844 } }).contextOptions.hasTouch, false);
  assert.throws(() => resolveUIProfile({ device: 'made-up phone' }));
  assert.throws(() => resolveUIProfile({ viewport: { width: NaN, height: 390 } }));
  assert.throws(() => resolveUIProfile({ deviceScaleFactor: 0 }));
  const opts = parseOptions(['inspect', '--device', 'iPhone 13', '--settings', 'appearance.json']);
  assert.equal(opts.device, 'iPhone 13'); assert.equal(opts.settingsFile, 'appearance.json');
  assert.throws(() => parseOptions(['inspect', '--device', 'made-up phone']));
});

test("full-screen catalog cells stay full-screen when Playwright's browser-chrome descriptors change", async () => {
  const { VIEWPORTS } = await import('../../tools/ui/menu-screens.mjs');
  for (const [id, width, height] of [['ios-iphone-portrait',393,852],['ios-iphone-landscape',852,393],['ios-iphone-landscape-844',844,390]]) {
    const [, options] = VIEWPORTS.find(([name]) => name === id);
    assert.deepEqual(options.viewport, { width, height });
    assert.deepEqual(options.screen, { width, height });
    assert(options.isMobile && options.hasTouch);
    if (id !== 'ios-iphone-landscape-844') assert.equal(options.deviceScaleFactor, 3);
  }
  for (const [id, viewport, screen] of [
    ['bryce-standalone', [852, 393], [852, 393]],
    ['bryce-portrait', [393, 852], [393, 852]],
    ['bryce-safari', [852, 368], [852, 393]],
    ['ios-iphone-landscape-safari', [852, 368], [852, 393]],
  ]) {
    const [, options] = VIEWPORTS.find(([name]) => name === id);
    assert.deepEqual(options.viewport, { width: viewport[0], height: viewport[1] });
    assert.deepEqual(options.screen, { width: screen[0], height: screen[1] });
    assert.equal(options.deviceScaleFactor, 3);
  }
});

test("16-inch M4 MacBook gallery uses default Retina screen geometry and native-density captures", async () => {
  const { VIEWPORTS } = await import('../../tools/ui/menu-screens.mjs');
  const [, options, , , capture] = VIEWPORTS.find(([name]) => name === 'desktop-macbook-pro-16-m4');
  assert.deepEqual(options.viewport, { width: 1728, height: 1117 });
  assert.deepEqual(options.screen, options.viewport);
  assert.equal(options.deviceScaleFactor, 2);
  assert.equal(capture.nativeDensity, true);
  assert.ok(!options.hasTouch && !options.isMobile);
});

test("replay emits native taps for mobile profiles and clicks for desktop", async () => {
  const calls = [];
  const page = { locator: () => ({ tap: async () => calls.push('tap'), click: async () => calls.push('click') }) };
  await performAction({ page, profile: { hasTouch: true } }, { type: 'click', selector: '#mb-garage' });
  await performAction({ page, profile: { hasTouch: false } }, { type: 'click', selector: '#mb-garage' });
  assert.deepEqual(calls, ['tap', 'click']);
});

test("invalid supplied settings never silently become shipped defaults or acquire a browser", async () => {
  const fs = await import('node:fs');
  fs.mkdirSync('scratch', { recursive: true });
  const dir = fs.mkdtempSync('scratch/invalid-ui-settings-');
  try {
    for (const value of [null, false, 0, [], {}, { format: 'other' }]) {
      const file = dir + '/settings.json'; fs.writeFileSync(file, JSON.stringify(value));
      await assert.rejects(main(['inspect', '--settings', file]), /requires an Apex settings export/);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});


test("MCP UI summary retains bounded console and request evidence without claiming a pass", async () => {
  const { summarizeUIInspection } = await import("../../tools/mcp/ui-tools.mjs");
  const empty = summarizeUIInspection({ controls: [], issues: [] });
  assert.equal(empty.diagnostics.consoleErrors, null, "missing logs remain unknown");
  const errors = Array.from({ length: 12 }, (_, n) => ({ kind: "console", level: n ? "warning" : "error", message: "x".repeat(5000) }));
  errors.push({ kind: "pageerror", message: "failed callback" });
  const result = summarizeUIInspection({ controls: [], issues: [], errors, requests: [{ url: "http://127.0.0.1/missing.glb", error: "net::ERR_FAILED" }] });
  assert.equal(result.diagnostics.pageErrors, 1);
  assert.equal(result.diagnostics.consoleErrors, 1);
  assert.equal(result.diagnostics.consoleWarnings, 11);
  assert.equal(result.diagnostics.failedRequests, 1);
  assert.equal(result.diagnostics.errorSamples.length, 10);
  assert.ok(result.diagnostics.errorSamples[0].message.length < 600);
  assert.equal(result.diagnostics.requestSamples[0].error, "net::ERR_FAILED");
  assert.equal(result.diagnostics.truncated, true);
  assert.match(result.limitation, /not a UI pass/);
  assert.equal(summarizeUIInspection({ controls: [], errors: [], requests: [] }).diagnostics.consoleErrors, 0);
});


test("feedback collector retains hidden text but separates rendered content and conservative clipping", () => {
  const rect = { x: 10, y: 20, width: 200, height: 44, right: 210, bottom: 64 };
  const style = { display: "block", visibility: "visible", opacity: "1", overflowX: "visible", overflowY: "visible", clip: "auto", clipPath: "none", transform: "none", maskImage: "none" };
  const parent = { id: "parent", tagName: "DIV", parentElement: null, getBoundingClientRect: () => rect };
  const feedback = { id: "status", tagName: "DIV", parentElement: parent, textContent: "Hidden error Other", innerText: "Other",
    scrollWidth: 200, clientWidth: 200, scrollHeight: 44, clientHeight: 44,
    matches: q => q.includes('[role="status"]'), querySelectorAll: () => [], closest: () => null,
    getAttribute: k => k === "role" ? "status" : null, getBoundingClientRect: () => rect };
  const document = { querySelectorAll: q => q === "#status" ? [feedback] : [], documentElement: { scrollWidth: 844, dataset: {} }, activeElement: null };
  const parentStyle = { ...style };
  const context = vm.createContext({ document, window: {}, innerWidth: 844, innerHeight: 390,
    location: { href: "http://localhost/" }, CSS: { escape: s => s }, matchMedia: () => ({ matches: false }),
    getComputedStyle: e => e === feedback ? style : e === parent ? parentStyle : style });
  const inspect = () => JSON.parse(JSON.stringify(vm.runInContext(`(${inspectUI.toString()})({root:'#status'})`, context, { filename: absSrc("tools/ui/explorer/browser.mjs") })));
  const first = inspect();
  assert.equal(first.controls.length, 0, "feedback is not a tiny tap target");
  assert.equal(first.feedback[0].text, "Hidden error Other");
  assert.equal(first.feedback[0].renderedText, "Other", "hidden child text cannot satisfy the visible-feedback oracle");
  assert.equal(first.feedback[0].visibility, "fully-inside");
  context.window.visualViewport = { width: 100, height: 800, offsetLeft: 0, offsetTop: 0 };
  assert.equal(inspect().feedback[0].visibility, "partly-inside", "a wider layout viewport must not hide a narrow visual viewport");
  assert.equal(inspect().feedbackViewport.source, "visual-viewport");
  context.window.visualViewport = { width: 844, height: 390, offsetLeft: 0, offsetTop: 80 };
  assert.equal(inspect().feedback[0].visibility, "outside", "visual viewport offsets share layout CSS-pixel coordinates");
  context.window.visualViewport = { width: 0, height: 0, offsetLeft: 0, offsetTop: 0 };
  assert.equal(inspect().feedbackViewport.source, "layout-viewport-fallback");
  assert.equal(inspect().feedback[0].visibility, "fully-inside");
  delete context.window.visualViewport;
  style.display = "none";
  assert.equal(inspect().feedback[0].visibility, "hidden");
  assert.equal(inspect().feedback[0].renderedText, "");
  assert.equal(inspect().feedback[0].reasons[0].kind, "display-none");
  style.display = "block"; feedback.scrollHeight = 45;
  assert.equal(inspect().feedback[0].visibility, "unmeasured-text-overflow", "self-clipped or overflowing text needs line-bound measurements");
  feedback.scrollHeight = 44; parentStyle.maskImage = "linear-gradient(transparent,transparent)";
  assert.equal(inspect().feedback[0].visibility, "unmeasured-clip");
  parentStyle.maskImage = "none"; parentStyle.transform = "matrix(0, 1, -1, 0, 0, 0)";
  assert.equal(inspect().feedback[0].visibility, "unmeasured-transform");
  parentStyle.transform = "none"; parentStyle.overflowY = "hidden";
  parent.getBoundingClientRect = () => ({ ...rect, height: 20, bottom: 40 });
  assert.equal(inspect().feedback[0].visibility, "partly-inside");
  assert.deepEqual(inspect().feedback[0].clippedBy, ["#parent"]);
});


test("MCP feedback summaries distinguish missing coverage and bound advisory samples", async () => {
  const { summarizeUIInspection } = await import("../../tools/mcp/ui-tools.mjs");
  const legacy = summarizeUIInspection({ controls: [] }).records[0].feedback;
  assert.equal(legacy.available, false); assert.equal(legacy.observed, null); assert.equal(legacy.samples, null);
  const feedback = Array.from({ length: 11 }, (_, n) => ({ selector: `#status-${n}`, text: "x".repeat(2048), visibility: "hidden" }));
  const result = summarizeUIInspection({ controls: [], feedback, coverage: { feedback: { total: 12, inspected: 11, omitted: 1 } } });
  const row = result.records[0];
  assert.equal(row.feedback.observed, 11); assert.equal(row.feedback.samples.length, 5);
  const full = summarizeUIInspection({ controls: [], feedback, coverage: { feedback: { total: 12, inspected: 11, omitted: 1 } } }, { compact: false });
  assert.equal(full.records[0].feedback.samples.length, 10);
  assert.equal(row.feedback.samples[0].text.includes("truncated"), true); assert.equal(row.feedback.truncated, true); assert.equal(row.truncated, true);
  assert.equal(row.advisoryTotal, 0, "hidden feedback observations do not become automatic defects");
  assert.throws(() => summarizeUIInspection({ controls: [], feedback: [null] }), /feedback/);
});

test('focus sampling waits for replacement and resets on focus, identity and sampling gaps', async () => {
  const { sampleFocus } = await import('../../tools/ui/explorer/browser.mjs');
  let now = 0;
  const old = { isConnected: true, id: 'old', tagName: 'BUTTON', getAttribute: () => null }, target = { id: 'team', tagName: 'BUTTON', getAttribute: () => null };
  const doc = { activeElement: target, querySelectorAll: () => [target] };
  const environment = { document: doc, now: () => now };
  const fresh = () => ({ previous: old, started: 0, last: null, since: null, lastAt: null, maxGapMs: 0, samples: [], omitted: 0 });
  let probe = fresh();
  const poll = time => { now = time; return sampleFocus({ probe, selector: '#team', stableMs: 150 }, environment); };
  assert.equal(poll(0), false); assert.equal(poll(150), false, 'an already focused target cannot prove the update happened');
  assert.equal(probe.actual.reason, 'replacement-not-observed');
  old.isConnected = false; assert.equal(poll(200), false);
  assert.equal(poll(250), false); assert.equal(poll(300), false); assert.equal(poll(350), true);
  assert.equal(probe.actual.reason, 'focus-stable');
  old.isConnected = true; assert.equal(poll(400), false, 'reinsertion invalidates the replacement boundary');
  old.isConnected = false; probe = fresh(); assert.equal(poll(0), false);
  assert.equal(poll(50), false); doc.activeElement = null; assert.equal(poll(100), false);
  doc.activeElement = target; assert.equal(poll(150), false); assert.equal(poll(200), false); assert.equal(poll(250), false); assert.equal(poll(300), true);
  probe = fresh(); assert.equal(poll(0), false); assert.equal(poll(50), false);
  const replacement = { ...target }; doc.querySelectorAll = () => [replacement]; doc.activeElement = replacement;
  assert.equal(poll(100), false); assert.equal(poll(150), false); assert.equal(poll(200), false); assert.equal(poll(250), true, 'same selector does not retain the prior object dwell');
  probe = fresh(); assert.equal(poll(0), false); assert.equal(poll(200), false, 'a long unsampled gap cannot establish stability');
  assert.equal(probe.actual.maxSampleGapMs, 200);
  assert.equal(poll(250), false); assert.equal(poll(300), false); assert.equal(poll(350), true);
  doc.querySelectorAll = () => []; assert.equal(poll(400), false); assert.equal(probe.actual.reason, 'missing-target');
  doc.querySelectorAll = () => [target, replacement]; assert.equal(poll(450), false); assert.equal(probe.actual.reason, 'ambiguous-target');
  doc.querySelectorAll = () => [old]; doc.activeElement = old; assert.equal(poll(500), false, 'the remembered node itself never qualifies');
  doc.querySelectorAll = () => [replacement]; doc.activeElement = replacement; probe = fresh();
  old.isConnected = true;
  for (let i = 0; i < 100; i++) assert.equal(poll(i * 50), false);
  assert.equal(probe.samples.length, 64); assert.equal(probe.omitted, 36); assert.equal(probe.samples[63].elapsedMs, 4950);
});

test('focus witness capture is atomic, capped, reused and invalidated on reload', async () => {
  const { rememberFocus, captureFocusedNode } = await import('../../tools/ui/explorer/browser.mjs');
  const node = {}, doc = { activeElement: node, querySelectorAll: () => [node] };
  let disposed = 0, close;
  const session = { context: { once: (name, callback) => { assert.equal(name, 'close'); close = callback; } }, page: {
    evaluateHandle: async (fn, selector) => {
      assert.equal(fn, captureFocusedNode);
      const result = fn(selector, doc);
      assert.equal(result, node); return { dispose: async () => { disposed++; } };
    }, reload: async () => {}, waitForFunction: async () => {},
  }, background: true };
  await rememberFocus(session, { id: 'before', selector: '#team' });
  await rememberFocus(session, { id: 'before', selector: '#team' }); assert.equal(disposed, 1);
  doc.activeElement = null; await assert.rejects(() => rememberFocus(session, { id: 'other', selector: '#team' }), /not currently focused/);
  doc.activeElement = node; doc.querySelectorAll = () => [];
  await assert.rejects(() => rememberFocus(session, { id: 'other', selector: '#team' }), /matched 0/);
  doc.querySelectorAll = () => [node];
  for (let i = 0; i < 15; i++) await rememberFocus(session, { id: `other${i}`, selector: '#team' });
  await assert.rejects(() => rememberFocus(session, { id: 'too-many', selector: '#team' }), /limit is 16/);
  await performAction(session, { type: 'reload' }); assert.equal(session.focusWitnesses.size, 0); assert.equal(disposed, 17);
  await rememberFocus(session, { id: 'new', selector: '#team' }); close(); assert.equal(session.focusWitnesses.size, 0);
});

test('focus assertion retains sampled evidence and disposes handles without swallowing evaluation failures', async () => {
  const { checkFocus } = await import('../../tools/ui/explorer/browser.mjs');
  const oracle = { type: 'focus', selector: '#team', afterReplacement: 'before', timeoutMs: 400, stableMs: 150 };
  assert.equal((await checkFocus({}, oracle)).actual.reason, 'missing-witness');
  await assert.rejects(() => checkFocus({}, { ...oracle, timeoutMs: 0 }), TypeError);
  await assert.rejects(() => checkFocus({}, { ...oracle, stableMs: 10001 }), TypeError);
  let disposed = 0, witnessDisposed = 0, timedOut = false, unexpected = false;
  const witness = { dispose: async () => { witnessDisposed++; } };
  const state = { actual: { reason: 'settling-focus', replaced: true, focused: true, stableForMs: 50 }, samples: [{ elapsedMs: 0 }], omitted: 0 };
  const probe = { evaluate: async fn => fn(state), dispose: async () => { disposed++; } };
  const session = { focusWitnesses: new Map([['before', witness]]), page: {
    evaluateHandle: async () => probe,
    waitForFunction: async (fn, args, opts) => {
      assert.equal(args.probe, probe); assert.equal(args.selector, '#team'); assert.deepEqual(opts, { polling: 50, timeout: 400 });
      if (unexpected) throw new Error('Execution context was destroyed');
      if (timedOut) { const error = new Error('budget'); error.name = 'TimeoutError'; throw error; }
      state.actual = { ...state.actual, reason: 'focus-stable', stableForMs: 150 };
      return { dispose: async () => { disposed++; } };
    },
  } };
  assert.equal((await checkFocus(session, oracle)).matches, true); assert.equal(disposed, 2);
  assert.equal(witnessDisposed, 1); assert.equal((await checkFocus(session, oracle)).actual.reason, 'missing-witness', 'a consumed boundary cannot bless another update');
  session.focusWitnesses.set('before', witness); state.actual = { ...state.actual, reason: 'settling-focus', stableForMs: 50 }; timedOut = true; const failure = await checkFocus(session, oracle);
  assert.equal(failure.matches, false); assert.equal(failure.actual.reason, 'stability-not-observed'); assert.equal(failure.actual.samples.length, 1); assert.equal(disposed, 3);
  session.focusWitnesses.set('before', witness); state.actual.maxSampleGapMs = 200;
  assert.equal((await checkFocus(session, oracle)).actual.reason, 'unmeasured-sampling-gaps');
  state.actual.maxSampleGapMs = 50;
  session.focusWitnesses.set('before', witness);
  await assert.rejects(() => performAction(session, { type: 'assert', oracle }), /Replay assertion failed:.*stability-not-observed/);
  session.focusWitnesses.set('before', witness); unexpected = true; await assert.rejects(() => checkFocus(session, oracle), /Execution context was destroyed/); assert.equal(disposed, 6); assert.equal(witnessDisposed, 5);
});

// The help says an invalid invocation exits 2; `brief` without --url threw and exited 1 (#5712).
test("brief without --url or with an unknown mission is an invalid invocation (2)", async () => {
  const err = console.error; console.error = () => {};
  try {
    assert.equal(await main(["brief"]), 2);
    assert.equal(await main(["brief", "--url", "https://preview.example", "--mission", "no-such-mission"]), 2);
  } finally { console.error = err; }
});

test("provenance measured agrees with the record beside it on a portrait-to-landscape round trip", async () => {
  const { inspectResponsive } = await import("../../tools/ui/explorer/inspector.mjs");
  const original = { width: 1280, height: 800 };
  let current = { ...original };
  const page = {
    viewportSize: () => current,
    setViewportSize: async (v) => { current = { width: v.width, height: v.height }; },
    evaluate: async (fn, args) => {
      if (fn.name === "captureAuditEnvironment") return {};
      if (!args) return;
      return { controls: [], viewport: { width: current.width, height: current.height }, issues: [] };
    },
    locator: () => ({ ariaSnapshot: async () => "" }),
  };
  const measure = async () => ({
    viewport: { width: current.width, height: current.height },
    screen: { width: 393, height: 852 },
    deviceScaleFactor: 3,
    userAgent: "Mozilla/5.0 ".repeat(40),
    breakpoints: {
      portrait760: current.height > current.width && current.width <= 760,
      landscape500: current.width > current.height && current.height <= 500,
    },
    appearance: { uiScale: "70" },
  });
  const viewports = [{ width: 393, height: 852 }, { width: 852, height: 393 }];
  const roundTrip = await inspectResponsive(page, { viewports, roundTrip: true, measure });
  assert.deepEqual(current, original, "the sweep restores the session viewport after the records");
  const provenance = inspectionProvenance({
    sha: "abc", screen: "title", requested: null, engine: "chromium", settingsImport: null, safeArea: null, report: roundTrip,
  });
  assert.equal(provenance.emulation.measured.length, roundTrip.records.length);
  for (let i = 0; i < roundTrip.records.length; i++) {
    const rec = roundTrip.records[i];
    const beside = provenance.emulation.measured[i];
    assert.equal(beside.index, i);
    assert.deepEqual(beside.requested, rec.requestedViewport);
    assert.equal(beside.measured.width, rec.requestedViewport.width);
    assert.equal(beside.measured.height, rec.requestedViewport.height);
    assert.equal(beside.measured.width, rec.measured.viewport.width);
    assert.equal(beside.measured.height, rec.measured.viewport.height);
    assert.equal(beside.measured.width, rec.inspection.viewport.width);
    assert.equal(beside.measured.height, rec.inspection.viewport.height);
    assert.equal(beside.measured.portrait760, rec.measured.breakpoints.portrait760);
    assert.equal(JSON.stringify(beside).includes("userAgent"), false);
    assert.equal(JSON.stringify(beside).includes("Mozilla"), false);
  }
  const { summarizeUIInspection } = await import("../../tools/mcp/ui-tools.mjs");
  const summary = summarizeUIInspection({ ...roundTrip, provenance });
  for (let i = 0; i < summary.records.length; i++) {
    const m = summary.provenance.emulation.measured[i].measured;
    assert.equal(m.width, summary.records[i].viewport.width);
    assert.equal(m.height, summary.records[i].viewport.height);
    assert.equal(typeof m.portrait760, "boolean");
    assert.equal(m.width, roundTrip.records[i].requestedViewport.width);
  }
  assert.equal(provenance.emulation.measured[0].checkpoint, "forward:0");
  assert.equal(provenance.emulation.measured[0].measured.portrait760, true);
  assert.deepEqual(
    { width: provenance.emulation.measured[1].measured.width, height: provenance.emulation.measured[1].measured.height },
    { width: 852, height: 393 },
  );
  assert.equal(provenance.emulation.measured[1].measured.portrait760, false);
  assert.equal(provenance.emulation.measured[1].checkpoint, "forward:1");
  assert.equal(provenance.emulation.measured[2].checkpoint, "reverse:0");
  assert.deepEqual(
    { width: provenance.emulation.measured[2].measured.width, height: provenance.emulation.measured[2].measured.height },
    { width: 393, height: 852 },
  );
  assert.notDeepEqual(
    { width: provenance.emulation.measured[1].measured.width, height: provenance.emulation.measured[1].measured.height },
    original,
  );
});

test("a .json out is refused, and ui_diff names a non-JSON file", async () => {
  const { createUITools } = await import("../../tools/mcp/ui-tools.mjs");
  const dir = mkTmpDir("ui-inspect-contract-");
  const result = (body) => ({ content: [{ type: "text", text: JSON.stringify(body) }] });
  const ctx = {
    ROOT: dir, assertSafeOut: (p) => path.resolve(dir, p), mockMode: () => false,
    toolResult: result, refuse: (error, message) => result({ ok: false, error, message }),
    runSpawn: () => { throw new Error("must not spawn"); }, occupancyRefuse: () => null,
  };
  const handlers = createUITools(ctx).handlers;
  const OUT_DIRECTORY = "out is an output directory inside artifacts/ or scratch/, not a .json file.";
  const INSPECTION_JSON = "needs inspection JSON (inspection.json from apex_ui_inspect)";
  try {
    const refused = JSON.parse((await handlers.apex_ui_inspect({ out: "artifacts/inspection.json", dryRun: true })).content[0].text);
    assert.equal(refused.error, "bad_args");
    assert.equal(refused.message, OUT_DIRECTORY);
    const slash = JSON.parse((await handlers.apex_ui_inspect({ out: "artifacts/inspection.JSON/", dryRun: true })).content[0].text);
    assert.equal(slash.message, OUT_DIRECTORY);
    const ok = JSON.parse((await handlers.apex_ui_inspect({ out: "artifacts/ui-inspect", dryRun: true })).content[0].text);
    assert.equal(ok.ok, true);
    assert.equal(ok.dryRun, true);
    fs.writeFileSync(path.join(dir, "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
    fs.writeFileSync(path.join(dir, "notes.txt"), "not json");
    const png = JSON.parse(handlers.apex_ui_diff({ before: "shot.png", after: "shot.png" }).content[0].text);
    assert.equal(png.error, "bad_args");
    assert.equal(png.message, INSPECTION_JSON);
    const text = JSON.parse(handlers.apex_ui_diff({ before: "notes.txt", after: "notes.txt" }).content[0].text);
    assert.equal(text.message, INSPECTION_JSON);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("--settings imports once per run: later sessions seed the post-import storage and boot once (#13768)", async () => {
  const { openSession, seedSettingsInPage } = await import("../../tools/ui/explorer/browser.mjs");
  const report = { ok: true, applied: 3, failed: 0, skipped: 0 };
  const storage = { "apex26.uiScale": "70", "apex26.uiTheme": "dark" };
  const pages = [];
  const browser = {
    browserType: () => ({ name: () => "chromium" }),
    newContext: async () => ({
      close: async () => {},
      newPage: async () => {
        const page = { gotos: 0, inits: [], applies: 0,
          on() {}, setDefaultTimeout() {},
          addInitScript: async (fn, arg) => { page.inits.push({ fn, arg }); },
          goto: async () => { page.gotos++; },
          waitForFunction: async () => true,
          locator: () => ({ waitFor: async () => {} }),
          evaluate: async (fn) => {
            const src = String(fn);
            if (src.includes("applySettings")) { page.applies++; return report; }
            if (src.includes("localStorage.key")) return { ...storage };
            return {};
          } };
        pages.push(page); return page;
      } }),
  };
  const settings = { format: "apex26-settings-v1", settings: {} };
  const sessions = [];
  for (let i = 0; i < 3; i++) sessions.push(await openSession(browser, "http://127.0.0.1:3456/", { settings, timeout: 1000 }));
  assert.deepEqual(pages.map(p => p.gotos), [2, 1, 1], "only the first session boots twice");
  assert.deepEqual(pages.map(p => p.applies), [1, 0, 0], "the export is applied once");
  for (const s of sessions) assert.equal(s.settingsImport, report, "every session carries the first import's report");
  assert.equal(pages[0].inits.some(i => i.fn === seedSettingsInPage), false);
  for (const p of pages.slice(1)) assert.deepEqual(p.inits.find(i => i.fn === seedSettingsInPage)?.arg.entries, storage);
  const fresh = await openSession(browser, "http://127.0.0.1:3456/", { timeout: 1000 });
  assert.equal(pages.at(-1).gotos, 1); assert.equal(fresh.settingsImport, null);
  const other = await openSession(browser, "http://127.0.0.1:3456/", { settings: { ...settings }, timeout: 1000 });
  assert.equal(pages.at(-1).gotos, 2, "a different export object imports again"); assert.equal(other.settingsImport, report);
});

test("the settings seed runs once per tab, so a reload keeps the player's change (#13768)", async () => {
  const { seedSettingsInPage } = await import("../../tools/ui/explorer/browser.mjs");
  const mk = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), m }; };
  const localStorage = mk(), sessionStorage = mk();
  const saved = { localStorage: globalThis.localStorage, sessionStorage: globalThis.sessionStorage };
  Object.assign(globalThis, { localStorage, sessionStorage });
  const run = seedSettingsInPage;
  try {
  run({ entries: { "apex26.uiTheme": "dark" }, mark: "seeded" });
  assert.equal(localStorage.getItem("apex26.uiTheme"), "dark");
  localStorage.setItem("apex26.uiTheme", "light");
  run({ entries: { "apex26.uiTheme": "dark" }, mark: "seeded" });
  assert.equal(localStorage.getItem("apex26.uiTheme"), "light");
  } finally { Object.assign(globalThis, saved); }
});
