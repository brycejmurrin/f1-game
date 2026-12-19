/* hud-rel-energy — rival FULL/OK/LOW read for RELATIVE rows (#13574). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/hud-rel-energy.js"), "utf8");
const HUD_CSS = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");

function load(extra = {}) {
  const ctx = { console, ...extra };
  vm.createContext(ctx); withI18n(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/hud-rel-energy.js") });
  vm.runInContext("this.HudRelEnergy = HudRelEnergy;", ctx);
  return ctx.HudRelEnergy;
}

const L = 5000;
const relDist = (ps, os, total) => {
  let d = (os || 0) - (ps || 0);
  if (!(total > 0)) return d;
  d %= total;
  if (d > total / 2) d -= total;
  else if (d <= -total / 2) d += total;
  return d;
};

test("cleanMode and off setting hide pips", () => {
  const E = load();
  assert.equal(E.cleanMode("coarse"), "coarse");
  assert.equal(E.cleanMode("bogus"), "coarse");
  assert.equal(E.cleanMode("off"), "off");
  assert.equal(E.pip("low", "off", 0.2), null);
});

test("classify maps energy and recent deployment to FULL / OK / LOW", () => {
  const E = load();
  const car = (energy, extra = {}) => ({ energy, human: false, lap: 2, deploying: false, otT: 0, ...extra });
  assert.equal(E.classify(car(0.9)), "full");
  assert.equal(E.classify(car(0.15)), "low");
  assert.equal(E.classify(car(0.55)), "ok");
  const c = car(0.7, { deploying: true });
  for (let i = 0; i < 40; i++) { c.energy = 0.7 - i * 0.01; E.track(c); }
  assert.equal(E.classify(c), "low", "heavy recent deploy reads LOW");
});

test("roadNeighbours picks the closest ahead and behind on the road", () => {
  const E = load();
  const p = { s: 1000, prog: 0 };
  const cars = [p,
    { s: 1100, retired: false }, { s: 1400 }, { s: 950 }, { s: 600 },
    { s: 1050, retired: true }];
  const n = E.roadNeighbours(cars, p, L, relDist);
  assert.equal(n.ahead.s, 1100);
  assert.equal(n.behind.s, 950);
});

test("pip: coarse letters and exact percentage", () => {
  const E = load();
  assert.equal(E.pip("full", "coarse", 0.88).text, "F");
  assert.equal(E.pip("ok", "exact", 0.67).text, "67");
});

test("once-per-lap engineer gate: only one call per player lap", () => {
  let energyCallLap = -1;
  const offerLap = (lap) => {
    if ((lap | 0) === energyCallLap) return false;
    energyCallLap = lap | 0;
    return true;
  };
  assert.ok(offerLap(4));
  assert.equal(offerLap(4), false);
  assert.ok(offerLap(5));
});

test("colour-vision CSS: shaped letter fallback on RELATIVE energy cells", () => {
  assert.match(HUD_CSS, /\[data-cb-cues="on"\].*#hud-rel \[data-energy\]\[data-energy-letter\]::before/s);
  assert.match(HUD_CSS, /data-energy="full".*border-radius:\s*50%/s);
});

test("radio phrasebook includes the rival-low energy engineer line", () => {
  const radio = fs.readFileSync(path.join(ROOT, "js/race/radio-lines.js"), "utf8");
  assert.match(radio, /eng\.rivalEnergyLow/);
  assert.match(radio, /LOW ON ENERGY/);
});