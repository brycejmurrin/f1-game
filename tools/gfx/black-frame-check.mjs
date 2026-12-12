#!/usr/bin/env node
// @doc Black-frame check: prints the #game-soft luma + glCaps.lost page expression; judges its saved reply.
// @skill runtime-hunt
//
// runtime-hunt references/scripted-play.md §After every transition 1-3 was re-typed every Mode B pass. This tool
// never opens a browser: paste the expression into the session's own browser (js-debugger `debugger_evaluate` /
// chrome-devtools `evaluate_script`, awaitPromise), save the reply, and judge it:
//
//   node tools/gfx/black-frame-check.mjs --expr [--grid 16]          # the expression to evaluate in the page
//   node tools/gfx/black-frame-check.mjs --verdict reply.json [--floor 8] [--json]
//   --verdict reads the JSON the expression returned (an MCP envelope with `result`/`value` is unwrapped).
// Exit 1 = a finding (black frame with the context NOT lost, or no readable frame); 0 = a lit frame, or a lost
// context (a different finding: report it as context loss, not a black render). This is a hunt read-out, never a
// test gate: a brightness floor as a CI assertion goes flaky (tools/gfx/census-verdict.mjs).
import fs from "node:fs";
import { strictFlags } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

/** Runs IN THE PAGE. Waits for a real frame, samples a grid of #game-soft pixels, reads the context state. */
export async function sampleFrame(grid = 16) {
  const out = { at: Date.now(), state: null, backend: null, lost: null, soft: null, error: null };
  try {
    const a = window.__apex;
    if (a && a.awaitPresent) await a.awaitPresent();
    const info = a && a.info ? a.info() : null;
    out.state = info ? info.state : null;
    const d = a && a.diag ? a.diag({ download: false }) : null;
    out.backend = d && d.env ? d.env.backend : null;
    out.lost = d && d.glCaps ? !!d.glCaps.lost : null;
    const c = document.getElementById("game-soft");
    const ctx = c && c.getContext ? c.getContext("2d") : null;
    if (ctx && c.width && c.height) {
      const lum = [];
      for (let gy = 0; gy < grid; gy++) {
        for (let gx = 0; gx < grid; gx++) {
          const x = Math.min(c.width - 1, Math.floor(((gx + 0.5) / grid) * c.width));
          const y = Math.min(c.height - 1, Math.floor(((gy + 0.5) / grid) * c.height));
          const p = ctx.getImageData(x, y, 1, 1).data;
          lum.push(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]);
        }
      }
      out.soft = { w: c.width, h: c.height, n: lum.length, luma: lum.map((v) => Math.round(v)) };
    }
  } catch (e) {
    out.error = String((e && e.message) || e).slice(0, 300);
  }
  return out;
}

/** The expression string to evaluate (an async IIFE built from sampleFrame's own source). */
export function pageExpression(grid = 16) {
  if (!Number.isInteger(grid) || grid < 2 || grid > 64) throw new Error("--grid: an integer 2..64");
  return `(${sampleFrame.toString()})(${grid})`;
}

export function lumaStats(luma) {
  if (!Array.isArray(luma) || !luma.length) return null;
  const sorted = [...luma].sort((a, b) => a - b);
  const mean = luma.reduce((s, v) => s + v, 0) / luma.length;
  return { mean: Math.round(mean * 10) / 10, max: sorted[sorted.length - 1], p90: sorted[Math.floor(0.9 * (sorted.length - 1))] };
}

/** Unwrap an MCP / CDP reply down to the object sampleFrame returned. */
export function unwrap(reply) {
  let r = reply;
  for (let i = 0; i < 4 && r && typeof r === "object" && !("soft" in r); i++) r = r.structuredContent ?? r.result ?? r.value ?? null;
  return r && typeof r === "object" && "soft" in r ? r : null;
}

/** { finding, kind, line }: kind = lit | black | context-lost | unreadable. */
export function blackVerdict(sample, { floor = 8 } = {}) {
  if (!sample) return { finding: true, kind: "unreadable", line: "no sampleFrame result in the reply" };
  const where = `state=${sample.state ?? "?"} backend=${sample.backend ?? "?"}`;
  if (sample.lost === true) return { finding: false, kind: "context-lost", line: `context LOST (${where}): report as context loss, not a black render` };
  const s = sample.soft && lumaStats(sample.soft.luma);
  if (!s) return { finding: true, kind: "unreadable", line: `no #game-soft pixels (${where}${sample.error ? `; ${sample.error}` : ""}); read render({what:"view"}) instead` };
  if (s.max <= floor) return { finding: true, kind: "black", line: `BLACK frame: mean ${s.mean} max ${s.max} <= ${floor}, context not lost (${where})`, stats: s };
  return { finding: false, kind: "lit", line: `lit: mean ${s.mean} p90 ${s.p90} max ${s.max} (${where})`, stats: s };
}

const USAGE = `usage: node tools/gfx/black-frame-check.mjs --expr [--grid 16]
       node tools/gfx/black-frame-check.mjs --verdict <reply.json> [--floor 8] [--json]
  --expr prints the page expression (evaluate it awaiting the promise); --verdict judges the saved reply.
  Exit 1 = finding (black with the context not lost, or unreadable).`;

if (isMain(import.meta.url)) {
  const f = strictFlags(process.argv.slice(2), ["--expr", "--grid", "--verdict", "--floor", "--json"], USAGE);
  try {
    if (f.has("--expr")) {
      console.log(pageExpression(Number(f.flag("--grid", "16"))));
    } else if (f.flag("--verdict")) {
      const v = blackVerdict(unwrap(JSON.parse(fs.readFileSync(f.flag("--verdict"), "utf8"))), { floor: Number(f.flag("--floor", "8")) });
      console.log(f.has("--json") ? JSON.stringify(v, null, 2) : v.line);
      process.exitCode = v.finding ? 1 : 0;
    } else {
      console.error(USAGE);
      process.exitCode = 2;
    }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
