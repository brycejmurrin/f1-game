// #7722: per-frame allocation memos — fitHome, departure timeline, retro telemetry digits.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";
import vm from "node:vm";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");

test("two identical fitHome calls: the second reads 0 hull elements", () => {
  const c = vm.createContext({ Parts: {}, window: {} });
  vm.runInContext(read("js/garage/experience.js") + ";globalThis.E=GarageExperience", c, { filename: absSrc("js/garage/experience.js") });
  let reads = 0;
  const raw = [-2, 0.45, -1, 2, 0.45, 1, 0, 0.8, 0];
  const hull = new Proxy(raw, { get(t, k) { if (typeof k === "string" && /^\d+$/.test(k)) reads++; return t[k]; } });
  const rig = { az: 0.6, el: 0.2, fov: 36, aspect: 1.6, center: [0, 0.45, 0], minDist: 4.6, maxDist: 11 };
  const pane = { left: 0, right: 0.6, top: 0, bottom: 1 };
  const a = c.E.fitHome(hull, rig, pane);
  assert.ok(reads > 0 && a);
  reads = 0;
  const b = c.E.fitHome(hull, { ...rig, center: [0, 0.45, 0] }, { ...pane });
  assert.equal(reads, 0);
  assert.deepEqual(b, a);
  c.E.fitHome(hull, { ...rig, az: 0.7 }, pane);
  assert.ok(reads > 0, "a changed input recomputes");
});

test("60 samplePose frames on one cfg build the timeline once", () => {
  let calls = 0;
  const c = vm.createContext({
    GarageArrival: { timeline() { calls++; return { door: 1, hold: 1, base: 5, settle: 4 }; }, duration: () => 6 },
    GarageDepartureMotion: { sample: (u, side, out) => ({ x: 0, z: 0, yaw: 0, distance: 0, eye: out.eye, aim: out.aim, fov: 50 }) },
    CarWheels: {},
  });
  vm.runInContext(read("js/garage/departure-wheels.js") + ";globalThis.W=GarageDepartureWheels", c, { filename: absSrc("js/garage/departure-wheels.js") });
  const cfg = { angle: "cut" };
  for (let i = 0; i < 60; i++) c.W.samplePose({ side: 1 }, i / 10, cfg);
  assert.equal(calls, 1);
  cfg.door = 2; c.W.samplePose({ side: 1 }, 0, cfg);
  assert.equal(calls, 2, "an in-place tuner edit recomputes");
});

test("drawRetroTelemetry builds no strings", () => {
  const src = read("js/car/cockpit-rig.js");
  const a = src.indexOf("function drawRetroTelemetry"), body = src.slice(a, src.indexOf("\n}\n", a));
  assert.ok(a > 0);
  assert.doesNotMatch(body, /String\(/);
});
