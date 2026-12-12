#!/usr/bin/env node
// replay-probe-summary — reduce a replay-camera-probe.mjs JSON result to one line per phase.
// @doc Summarise a replay-camera-probe result per phase: boundary eye jump, max/median step, failures; no browser.
// @skill f1-animation-cameras
//
// The probe prints a long JSON (samples[] with frame.camera, renderer, screen, replay status, eyeDeltaMetres). The
// diagnosis (f1-animation-cameras replay-diagnosis.md) only needs the per-phase table: did the seek or follow
// boundary jump (designed: a seek IS a discontinuity), did the camera keep stepping inside a phase (a stale anchor),
// did any frame fail to render. This reads the saved JSON; it never runs the probe (that needs the parent's browser).
//
//   node tools/shot/replay-camera-probe.mjs --frames 12 > artifacts/replay-probe.json     # parent session only
//   node tools/shot/replay-probe-summary.mjs artifacts/replay-probe.json
//   node tools/shot/replay-probe-summary.mjs artifacts/replay-probe.json --json
//   cat artifacts/replay-probe.json | node tools/shot/replay-probe-summary.mjs -

import fs from "node:fs";
import { isMain } from "../lib/is-main.mjs";

const HELP = `replay-probe-summary — per-phase table of a replay-camera-probe JSON result

  node tools/shot/replay-probe-summary.mjs <probe.json|-> [--json]

Owned by f1-animation-cameras.`;

const r3 = (v) => (v == null ? null : +v.toFixed(3));
const median = (a) => { if (!a.length) return null; const q = a.slice().sort((x, y) => x - y); const m = q.length >> 1; return q.length % 2 ? q[m] : (q[m - 1] + q[m]) / 2; };

/** Probe result -> {ok, exitReplayActive, preferencesRestored, phases:[{phase, frames, boundaryJumpM, maxStepM, medianStepM, notRendered, overlays, synthetic}]}. */
export function summarise(result) {
  const samples = Array.isArray(result && result.samples) ? result.samples : [];
  const order = [];
  const by = new Map();
  for (const s of samples) {
    if (!by.has(s.phase)) { by.set(s.phase, []); order.push(s.phase); }
    by.get(s.phase).push(s);
  }
  const phases = order.map((phase) => {
    const list = by.get(phase).slice().sort((a, b) => a.frameIndex - b.frameIndex);
    const inner = list.slice(1).map((s) => s.eyeDeltaMetres).filter((v) => typeof v === "number");
    const cam = (s) => s.frame && s.frame.camera;
    return {
      phase, frames: list.length,
      boundaryJumpM: r3(typeof list[0].eyeDeltaMetres === "number" ? list[0].eyeDeltaMetres : null),
      maxStepM: r3(inner.length ? Math.max(...inner) : null),
      medianStepM: r3(median(inner)),
      notRendered: list.filter((s) => !(s.renderer && s.renderer.positive)).length,
      overlays: list.filter((s) => s.screen && s.screen.errorOverlay != null).length,
      synthetic: list.filter((s) => !cam(s) || cam(s).synthetic === true).length,
    };
  });
  return {
    ok: result ? result.ok === true : false,
    exitReplayActive: result && result.exit && result.exit.replay ? !!result.exit.replay.active : null,
    preferencesRestored: result && result.preferences ? result.preferences.restored === true : null,
    failedPhase: result && result.ok === false && result.phase !== "complete" ? result.phase || null : null,
    phases,
  };
}

function main(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const file = argv.find((a) => !a.startsWith("--"));
  const text = file === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(file, "utf8");
  const sum = summarise(JSON.parse(text.slice(text.indexOf("{"))));
  if (!sum.ok) process.exitCode = 1;
  if (argv.includes("--json")) { console.log(JSON.stringify(sum, null, 2)); return; }
  console.log(`replay probe: ${sum.ok ? "ok" : "NOT ok"}  exit replay.active ${sum.exitReplayActive}  preferences restored ${sum.preferencesRestored}` +
    `${sum.failedPhase ? `  stopped at ${sum.failedPhase}` : ""}`);
  console.log(`  ${"phase".padEnd(8)} ${"frames".padStart(6)} ${"boundary m".padStart(10)} ${"max step".padStart(9)} ${"median".padStart(7)}  failures`);
  for (const p of sum.phases) {
    const bad = [p.notRendered && `${p.notRendered} not rendered`, p.overlays && `${p.overlays} overlay`, p.synthetic && `${p.synthetic} synthetic cam`].filter(Boolean).join(", ") || "-";
    console.log(`  ${p.phase.padEnd(8)} ${String(p.frames).padStart(6)} ${String(p.boundaryJumpM).padStart(10)} ${String(p.maxStepM).padStart(9)} ${String(p.medianStepM).padStart(7)}  ${bad}`);
  }
}

if (isMain(import.meta.url)) { try { main(process.argv.slice(2)); } catch (e) { console.error((e && e.message) || e); process.exitCode = 2; } }
