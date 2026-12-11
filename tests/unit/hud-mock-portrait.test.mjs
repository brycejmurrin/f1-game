// hud-mock portrait boot: a portrait-blocked phone with portrait "race" writes
// apex26.portraitOk "1" through hud-survey's bootStore, so the rotate card is
// lifted. A gate cell and a landscape cell do not get that key. No browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeFlags } from "../../tools/lib/cli-args.mjs";
import { DEVICES, normalizeCell, portraitBlocked } from "../../tools/lib/hud-survey-matrix.mjs";
import { bootStore } from "../../tools/shot/hud-survey.mjs";
import { mockBootGroups, planCells, writeBootStore } from "../../tools/shot/hud-mock.mjs";

const KNOWN = ["--devices", "--cams", "--hud-scale", "--ui-scale", "--btn-scale", "--sets", "--preset", "--matrix", "--track"];

function withStorage(run) {
  const bag = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = { setItem: (k, v) => bag.set(k, v) };
  try { run(); } finally {
    if (prev === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prev;
  }
  return bag;
}

test("a portrait-blocked race boot writes portraitOk \"1\" through bootStore; a gate cell and a landscape cell do not", () => {
  const race = normalizeCell({ device: "bryce-393x852", cam: "chase" });
  const other = normalizeCell({ device: "phone-portrait-390x844", cam: "chase" });
  const gate = normalizeCell({ device: "bryce-393x852", cam: "chase", portrait: "gate" });
  const land = normalizeCell({ device: "phone-landscape-844x390", cam: "chase" });
  const desk = normalizeCell({ device: "desktop-1280", cam: "chase" });
  assert.equal(portraitBlocked(DEVICES[race.device]), true);
  assert.equal(portraitBlocked(DEVICES[other.device]), true);
  assert.equal(portraitBlocked(DEVICES[land.device]), false);
  assert.equal(normalizeCell({ device: "tablet-portrait-820x1180", portrait: "gate" }).portrait, "race", "a wide tablet is not portrait-blocked");
  const { groups } = mockBootGroups([race, gate, land, other, desk]);
  const of = (cell) => groups.find((g) => g.cells.includes(cell));
  const raceG = of(race);
  const gateG = of(gate);
  const landG = of(land);
  assert.equal(raceG, of(other), "portrait-blocked race phones share one portraitOk boot");
  assert.notEqual(raceG, gateG, "a gate cell keeps the rotate card: its page does not write portraitOk");
  assert.notEqual(raceG, landG, "a landscape cell does not ride the portraitOk boot");
  assert.equal(gateG, landG, "gate and landscape share the boot whose raw store is empty");
  assert.notEqual(landG, of(desk), "pointer type is still its own boot: desktop does not share the touch page");
  assert.equal(raceG.touch, true);
  assert.equal(of(desk).touch, false);
  assert.deepEqual(raceG.store, bootStore(race));
  assert.deepEqual(raceG.store, bootStore(other));
  assert.equal(raceG.store.raw.portraitOk, "1");
  assert.deepEqual(gateG.store, bootStore(gate));
  assert.deepEqual(landG.store, bootStore(land));
  assert.deepEqual(gateG.store.raw, {});
  assert.deepEqual(landG.store.raw, {});
  assert.equal(gateG.store.raw.portraitOk, undefined);
  assert.equal(landG.store.raw.portraitOk, undefined);
  assert.deepEqual(of(desk).store.raw, {});
  assert.ok(raceG.cells.every((c) => c.portrait === "race" && portraitBlocked(DEVICES[c.device])));
  assert.ok(!gateG.cells.some((c) => bootStore(c).raw.portraitOk));
});

test("planCells sends a portrait phone to the portraitOk boot and a landscape phone to the other", () => {
  const cells = planCells(makeFlags(["--devices", "bryce-393x852,phone-landscape-844x390", "--cams", "chase", "--sets", "shipped"], KNOWN));
  const portrait = cells.filter((c) => c.device === "bryce-393x852");
  const landscape = cells.filter((c) => c.device === "phone-landscape-844x390");
  assert.equal(portrait.length, 1);
  assert.equal(landscape.length, 1);
  assert.equal(portrait[0].portrait, "race");
  const { groups } = mockBootGroups(cells);
  const p = groups.find((g) => g.cells.includes(portrait[0]));
  const l = groups.find((g) => g.cells.includes(landscape[0]));
  assert.notEqual(p, l);
  assert.equal(p.touch, true);
  assert.equal(l.touch, true);
  assert.deepEqual(p.store, bootStore(portrait[0]));
  assert.deepEqual(l.store, bootStore(landscape[0]));
  assert.equal(p.store.raw.portraitOk, "1");
  assert.equal(l.store.raw.portraitOk, undefined);
});

test("writeBootStore persists portraitOk verbatim and leaves a gate or landscape boot without it", () => {
  const race = withStorage(() => writeBootStore(bootStore(normalizeCell({ device: "bryce-393x852" }))));
  assert.equal(race.get("apex26.portraitOk"), "1");
  assert.equal(race.get("apex26.hudProfile"), JSON.stringify("standard"));
  const gate = withStorage(() => writeBootStore(bootStore(normalizeCell({ device: "bryce-393x852", portrait: "gate" }))));
  assert.equal(gate.has("apex26.portraitOk"), false);
  const land = withStorage(() => writeBootStore(bootStore(normalizeCell({ device: "phone-landscape-844x390" }))));
  assert.equal(land.has("apex26.portraitOk"), false);
  assert.equal(land.get("apex26.hudMetricsLayout"), JSON.stringify("full"));
});
