// The four shared menu doors take root and first click from one table, and the
// shorter catalogs are named subsets of that table. Behaviour, not a source pin.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { CliArgError } from "../../tools/lib/cli-args.mjs";
import { assertRepoOutput } from "../../tools/lib/output-paths.mjs";
import { CSS_PLAY_DOOR_IDS, FLOW_DOOR_SPEC, MENU_DOORS, menuDoor } from "../../tools/ui/menu-readiness.mjs";
import { clickCareerOffersGo, prepareCareerOffers, SCREENS as auditScreens } from "../../tools/ui/menu-screens.mjs";
import { SCREENS as flowScreens, parseOptions as parseFlows, loadDeferral as flowsDefer } from "../../tools/ui/flows/core.mjs";
import { SCREENS as cssScreens, resolveOut } from "../../tools/ui/css-play.mjs";
import { parseOptions as parseExplorer, loadDeferral as explorerDefer } from "../../tools/ui/explorer.mjs";

const SHARED = ["select", "settings", "career", "datahub"];
const OUT_MSG = "Inside the repository, --out must be under artifacts/ or scratch/";

async function firstClick(screen) {
  const clicks = [];
  const stop = new Error("stop-after-first-click");
  const page = {
    click: async (sel) => { clicks.push(sel); },
    waitForSelector: async () => { throw stop; },
    waitForTimeout: async () => { throw stop; },
    waitForFunction: async () => { throw stop; },
    evaluate: async () => { throw stop; },
  };
  try { await screen.open(page); }
  catch (err) { if (err !== stop) throw err; }
  return clicks[0];
}

test("select, settings, career and datahub share root and first click from one table", async () => {
  assert.equal(new Set(MENU_DOORS.map((d) => d.id)).size, MENU_DOORS.length);
  for (const id of SHARED) {
    const door = menuDoor(id);
    assert.equal(MENU_DOORS.filter((d) => d.id === id).length, 1);
    const audit = auditScreens.find((s) => s.id === id);
    const flow = flowScreens.find((s) => s.name === id);
    assert.equal(audit.root, door.root);
    assert.equal(await firstClick(audit), door.firstClick);
    assert.equal(flow.root, door.root);
    assert.equal(flow.open[0], door.firstClick);
    assert.equal(cssScreens[id].root, door.root);
    assert.equal(cssScreens[id].clicks[0], door.firstClick);
  }
});

test("css-play and flows catalogs are named subsets of the door table", () => {
  for (const id of CSS_PLAY_DOOR_IDS) assert.equal(MENU_DOORS.some((d) => d.id === id), true, id);
  for (const spec of FLOW_DOOR_SPEC) assert.equal(MENU_DOORS.some((d) => d.id === spec.id), true, spec.name);
  assert.deepEqual(Object.keys(cssScreens), [...CSS_PLAY_DOOR_IDS]);
  assert.deepEqual(flowScreens.map((s) => s.name), FLOW_DOOR_SPEC.map((s) => s.name));
  assert.equal(CSS_PLAY_DOOR_IDS.length < auditScreens.length, true);
  assert.equal(flowScreens.length < auditScreens.length, true);
  const appearance = flowScreens.find((s) => s.name === "settings-appearance");
  const settings = menuDoor("settings");
  assert.equal(appearance.root, settings.root);
  assert.deepEqual(appearance.open, [settings.firstClick, "#pm-open-appearance"]);
  const help = flowScreens.find((s) => s.name === "help");
  assert.equal(help.root, menuDoor("howtoplay").root);
  assert.deepEqual(help.open, [menuDoor("howtoplay").firstClick]);
});

test("explorer and flows share one loadDeferral", () => {
  assert.equal(explorerDefer, flowsDefer);
  assert.equal(explorerDefer(2.9), null);
  assert.equal(flowsDefer(3).exitCode, 75);
});

function withWindow(window, fn) {
  const prev = globalThis.window;
  globalThis.window = window;
  try { return fn(); }
  finally { if (prev === undefined) delete globalThis.window; else globalThis.window = prev; }
}

function offersApex({ rounds = 24, started = true, rolledOffers = 1, refuse = false } = {}) {
  const career = started ? { season: { round: 0 }, offers: [] } : null;
  const calls = [];
  const apex = {
    career(opts) {
      calls.push(opts ? ["start", opts.teamId, opts.seat, opts.seed, career && career.season.round] : ["read", career && career.season.round]);
      return career;
    },
    careerState() { return { rounds, round: career ? career.season.round : 0 }; },
    careerRollover() {
      calls.push(["rollover", career && career.season.round]);
      if (!career || refuse || career.season.round < rounds) return null;
      const offers = Array.from({ length: rolledOffers }, (_, i) => ({ i }));
      career.offers = offers;
      return { offers };
    },
  };
  return { calls, apex };
}

test("careeroffers closes the season before rollover and keeps the offers", () => {
  const { calls, apex } = offersApex();
  const out = withWindow({ __apex: apex }, () => prepareCareerOffers());
  assert.deepEqual(out, { ok: true, offers: 1 });
  assert.deepEqual(calls, [
    ["start", "haas", 1, 42, 0],
    ["read", 0],
    ["rollover", 24],
  ]);
});

test("careeroffers names why the sheet cannot open", () => {
  const cases = [
    [{ started: false }, "career did not start"],
    [{ rounds: 0 }, "calendar is empty"],
    [{ refuse: true }, "rollover refused the season"],
    [{ rolledOffers: 0 }, "rollover produced no offers"],
  ];
  for (const [opts, reason] of cases) {
    const { apex } = offersApex(opts);
    const out = withWindow({ __apex: apex }, () => prepareCareerOffers());
    assert.deepEqual(out, { ok: false, reason }, reason);
  }
  assert.deepEqual(withWindow({}, () => prepareCareerOffers()), { ok: false, reason: "__apex career hooks are not available" });
  assert.deepEqual(withWindow({ __apex: { career() { return { season: {} }; }, careerRollover() { return null; }, careerState() { return null; } } }, () => prepareCareerOffers()), { ok: false, reason: "career state is not available" });
});

test("careeroffers clicks the live go button once the season has offers", () => {
  const prev = globalThis.document;
  let clicks = 0;
  globalThis.document = { getElementById(id) { return id === "cr-go" ? { click() { clicks += 1; } } : null; } };
  try {
    assert.equal(clickCareerOffersGo(), true);
    assert.equal(clicks, 1);
    globalThis.document = { getElementById() { return null; } };
    assert.equal(clickCareerOffersGo(), false);
  } finally {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  }
});

test("the careeroffers catalog reports a refused season instead of waiting on the sheet", async () => {
  const screen = auditScreens.find((s) => s.id === "careeroffers");
  const page = {
    evaluate: async (fn) => {
      assert.equal(fn, prepareCareerOffers);
      return { ok: false, reason: "rollover refused the season" };
    },
    waitForSelector: async () => { throw new Error("waited"); },
  };
  await assert.rejects(() => screen.open(page), /careeroffers: rollover refused the season/);
});

test("the careeroffers catalog reveals the sheet only after the season closes", async () => {
  const screen = auditScreens.find((s) => s.id === "careeroffers");
  const seen = [];
  const page = {
    evaluate: async (fn) => {
      seen.push(fn);
      if (fn === prepareCareerOffers) return { ok: true, offers: 2 };
      assert.equal(fn, clickCareerOffersGo);
      return true;
    },
    waitForSelector: async (sel, opts) => {
      seen.push(sel);
      assert.equal(opts.timeout, 15000);
    },
  };
  await screen.open(page);
  assert.deepEqual(seen, [prepareCareerOffers, clickCareerOffersGo, "#career-offers:not([hidden])"]);
});

test("one --out containment check rejects an inside-repo path outside artifacts or scratch", () => {
  assert.throws(() => assertRepoOutput(ROOT, path.resolve(ROOT, "docs")), new Error(OUT_MSG));
  assert.equal(assertRepoOutput(ROOT, path.resolve(ROOT, "scratch/x")), path.resolve(ROOT, "scratch/x"));
  assert.throws(() => parseFlows(["--out=docs"], { root: ROOT }), (err) => err instanceof CliArgError && err.message === OUT_MSG);
  assert.throws(() => parseExplorer(["all", "--out", "docs"]), (err) => err instanceof Error && err.message === OUT_MSG);
  assert.throws(() => resolveOut("docs/x", "settings"), (err) => err.message === OUT_MSG);
  assert.equal(resolveOut("scratch/css-play", "settings"), path.resolve(ROOT, "scratch/css-play"));
});
