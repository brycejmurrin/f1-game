#!/usr/bin/env node
// @doc Does this machine have a real GPU? Launches full Chromium per flag set and reports the adapter (`census_only` in CI).
/* gpu-census.mjs — ask a machine ONE question: is there a real GPU behind
 * navigator.gpu here, or is it a software adapter?
 *
 * Why this exists. Every rendering verdict this project can reach in its own
 * container is a SOFTWARE verdict: `vulkaninfo --summary` reports a single
 * PHYSICAL_DEVICE_TYPE_CPU (llvmpipe) and there is no /dev/dri at all, so no
 * Chrome flag, Xvfb run or MCP can produce hardware. That is survivable for
 * validation (llvmpipe is conformant, so Dawn rejects the same things it would
 * reject on a player's machine) and useless for anything that only shows up on
 * real silicon. Before spending a session making the probe portable, find out
 * whether any reachable runner HAS a GPU — GitHub's Linux, macOS-arm64 and
 * Windows images all claim different things, and the published answers
 * contradict each other.
 *
 * It reports, per flag set: the adapter's vendor/architecture/device/
 * description, whether that string looks like a known software rasteriser,
 * the WebGL2 unmasked renderer (a second opinion that needs no WebGPU), and
 * the adapter limits that give hardware away (maxBufferSize etc. are tiny on
 * some software stacks). NOTHING here touches the game — it is a machine
 * census, so it stays valid no matter what the renderer does next.
 *
 * Run: node tools/gfx/gpu-census.mjs [--json out.json]
 * CI:  .github/workflows/gpu-census.yml (workflow_dispatch, one job per image)
 */
import { chromium } from "playwright";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileSync, mkdirSync } from "node:fs";
import { fullChromiumPath, launchBrowser } from "../lib/chromium-path.mjs";

const DIAG_STAGE_RECEIPT_SCHEMA = 1;

class GpuCensusStageReceipt {
  constructor({ arm, outPath, chromium, adapter = null, extra = {} }) {
    this.arm = arm;
    this.outPath = outPath;
    this.chromium = chromium;
    this.adapter = adapter;
    this.extra = extra;
    this.stages = [];
    this.lastCompletedStage = null;
    this.exitStatus = null;
    this.startedAt = new Date().toISOString();
    this.finishedAt = null;
    mkdirSync(path.dirname(outPath), { recursive: true });
    this.flush();
  }
  setAdapter(adapter) {
    this.adapter = adapter;
    this.flush();
  }
  complete(stage, detail = {}) {
    this.stages.push({ stage, at: new Date().toISOString(), ok: true, ...detail });
    this.lastCompletedStage = stage;
    return this.flush();
  }
  recordFailure(stage, error, detail = {}) {
    this.stages.push({
      stage, at: new Date().toISOString(), ok: false,
      error: String(error?.message || error).slice(0, 500), ...detail,
    });
    return this.flush();
  }
  finish(exitStatus) {
    this.exitStatus = exitStatus;
    this.finishedAt = new Date().toISOString();
    return this.flush();
  }
  snapshot() {
    return {
      schemaVersion: DIAG_STAGE_RECEIPT_SCHEMA,
      arm: this.arm,
      chromium: this.chromium,
      adapter: this.adapter,
      lastCompletedStage: this.lastCompletedStage,
      exitStatus: this.exitStatus,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      stages: this.stages,
      ...this.extra,
    };
  }
  flush() {
    writeFileSync(this.outPath, JSON.stringify(this.snapshot(), null, 2) + "\n");
    return this.snapshot();
  }
}

// This container pins Chromium to a build number the installed playwright
// package no longer asks for, so channel:"chromium" resolves to a path that
// does not exist. Prefer the pinned binary when it is there (AGENTS.md
// §Pre-installed browser), and let CI runners take the channel.
const PINNED = fullChromiumPath();   // tools/lib/chromium-path.mjs: APEX_CHROMIUM, then the installed full Chromium

// --help answers before any browser launches.
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`gpu-census — is there a real GPU behind navigator.gpu on this machine?

  node tools/gfx/gpu-census.mjs [--json out.json]

  Launches full Chromium once per flag set (${["stock", "unsafe", "vulkan", "noBlocklist"].join(", ")}) and
  reports the adapter identity, a software-rasteriser verdict per set, and
  anyHardware (true / false / null = nothing launched, exit 1).
  The game itself is measured by tools/gfx/gpu-game-check.mjs (CI: gpu-census.yml).`);
  process.exit(0);
}

const SOFTWARE_RE =/swiftshader|llvmpipe|lavapipe|softpipe|warp|basic render|gdi generic|software/i;

// navigator.gpu is absent outside a secure context, and about:blank is NOT one
// — http://127.0.0.1 is. A four-line server is cheaper than any fixture.
function serve() {
  return new Promise((resolve) => {
    const s = http.createServer((_, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><meta charset=utf-8><title>gpu census</title><canvas id=c></canvas>");
    });
    s.listen(0, "127.0.0.1", () => resolve({ server: s, port: s.address().port }));
  });
}

// Flag sets worth distinguishing. "stock" is what a player's browser does; the
// rest are the knobs CI guides recommend, and the census exists to find out
// which of them actually change the answer on each image.
const FLAG_SETS = {
  stock: [],
  unsafe: ["--enable-unsafe-webgpu"],
  vulkan: ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=vulkan"],
  noBlocklist: [
    "--enable-unsafe-webgpu",
    "--enable-dawn-features=allow_unsafe_apis,disable_adapter_blocklist",
    "--ignore-gpu-blocklist",
  ],
};

async function census(name, extraArgs) {
  const { server, port } = await serve();
  let browser = null;
  try {
    browser = await launchBrowser(chromium, {
      // channel:"chromium" is FULL Chromium. Playwright's default is the
      // headless shell, which ships without navigator.gpu — census it and every
      // image on earth answers "no-webgpu", which is a fact about the binary,
      // not about the machine.
      ...(PINNED ? { executablePath: PINNED } : { channel: "chromium" }),
      args: [...extraArgs, ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
    const out = await page.evaluate(async () => {
      const res = { hasGpu: !!navigator.gpu, adapter: null, error: null, webgl: null };
      try {
        const c = document.createElement("canvas");
        const gl = c.getContext("webgl2") || c.getContext("webgl");
        if (gl) {
          const ext = gl.getExtension("WEBGL_debug_renderer_info");
          res.webgl = {
            renderer: (ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER),
            vendor: (ext && gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)) || gl.getParameter(gl.VENDOR),
          };
        }
      } catch (e) { res.webgl = { error: String((e && e.message) || e) }; }
      if (!navigator.gpu) return res;
      try {
        const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
        if (!a) { res.error = "requestAdapter returned null"; return res; }
        const i = a.info || {};
        res.adapter = {
          // adapter.info is non-enumerable on some builds, so read the fields by
          // name — JSON.stringify(a.info) comes back "{}" and has already fooled
          // one probe in this repo into calling a software adapter unknown.
          vendor: i.vendor, architecture: i.architecture,
          device: i.device, description: i.description,
          isFallbackAdapter: a.isFallbackAdapter,
          features: [...(a.features || [])].slice(0, 40),
          limits: {
            maxBufferSize: a.limits && a.limits.maxBufferSize,
            maxTextureDimension2D: a.limits && a.limits.maxTextureDimension2D,
            maxComputeWorkgroupStorageSize: a.limits && a.limits.maxComputeWorkgroupStorageSize,
          },
        };
      } catch (e) { res.error = String((e && e.message) || e); }
      return res;
    });
    const blob = [out.adapter && out.adapter.vendor, out.adapter && out.adapter.architecture,
      out.adapter && out.adapter.device, out.adapter && out.adapter.description,
      out.webgl && out.webgl.renderer].filter(Boolean).join(" ");
    return {
      flags: name, args: extraArgs, ...out,
      software: SOFTWARE_RE.test(blob),
      // "hardware" means: an adapter came back AND nothing in any of its
      // identity strings looks like a known rasteriser. Stated as a claim about
      // the STRINGS, because that is all the platform gives us.
      verdict: !out.hasGpu ? "no-webgpu"
        : !out.adapter ? "no-adapter"
          : SOFTWARE_RE.test(blob) ? "software" : "hardware?",
    };
  } catch (e) {
    return { flags: name, args: extraArgs, error: String((e && e.message) || e), verdict: "launch-failed" };
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
}

const jsonAt = (() => {
  const i = process.argv.indexOf("--json");
  return i > -1 ? process.argv[i + 1] : null;
})();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const defaultReceiptPath = jsonAt
  ? path.join(path.dirname(path.resolve(jsonAt)), "stage-receipt.json")
  : path.join(ROOT, "artifacts/logs/gpu-census-stage-receipt.json");
let exitStatus = 0;
const receipt = new GpuCensusStageReceipt({
  arm: "gpu-census",
  outPath: defaultReceiptPath,
  chromium: {
    source: PINNED ? `pinned:${PINNED}` : "channel:chromium",
    executable: PINNED,
    version: null,
  },
});
receipt.complete("bootstrap", { platform: process.platform, arch: process.arch });

const report = {
  platform: process.platform, arch: process.arch,
  node: process.version, runner: process.env.RUNNER_NAME || null,
  image: process.env.ImageOS || null, chromium: PINNED || "channel:chromium", runs: [],
};
for (const [name, args] of Object.entries(FLAG_SETS)) {
  const stage = `census-${name}`;
  const r = await census(name, args);
  report.runs.push(r);
  const adapterSummary = r.adapter ? {
    vendor: r.adapter.vendor,
    architecture: r.adapter.architecture,
    description: r.adapter.description,
    isFallbackAdapter: r.adapter.isFallbackAdapter,
    software: r.software,
    verdict: r.verdict,
  } : { verdict: r.verdict, error: r.error || null };
  if (r.verdict === "launch-failed") receipt.recordFailure(stage, r.error || "launch-failed", { flags: name });
  else receipt.complete(stage, { adapter: adapterSummary });
  console.log(`[census] ${name.padEnd(12)} ${String(r.verdict).padEnd(13)} ` +
    `gpu=${r.hasGpu} adapter=${JSON.stringify(r.adapter && {
      v: r.adapter.vendor, a: r.adapter.architecture, d: r.adapter.description,
    })} webgl=${JSON.stringify(r.webgl && r.webgl.renderer)}${r.error ? ` err=${r.error}` : ""}`);
}
// TRI-STATE, and the third state is the point. `some(...) === false` answered
// two different questions with one word: "every flag set launched and none
// found hardware" and "nothing launched, so I have no idea". Downstream,
// gpu-census.yml turns anyHardware into `hardware`, which gates its three
// strongest clauses (a missing gpuErrors count, softAdapter on hardware) — so a
// census that failed to launch four times silently DOWNGRADED the real-GPU gate
// to a software gate and let it report success. That is the same
// absence-reads-as-normal shape as the vacuous gpuErrors check the gate was
// hardened against in the first place. docs/PERF-FINDINGS.md 2j.
const measured = report.runs.filter((r) => r.verdict !== "launch-failed");
report.anyHardware = measured.length ? measured.some((r) => r.verdict === "hardware?") : null;
report.measuredRuns = measured.length;
report.totalRuns = report.runs.length;
const primary = measured[0]?.adapter;
receipt.setAdapter(primary ? {
  vendor: primary.vendor,
  architecture: primary.architecture,
  description: primary.description,
  anyHardware: report.anyHardware,
  measuredRuns: report.measuredRuns,
} : { anyHardware: report.anyHardware, measuredRuns: report.measuredRuns });
receipt.complete("summarize", { anyHardware: report.anyHardware, measuredRuns: measured.length });
console.log("\n[census] ANY HARDWARE ADAPTER: " + report.anyHardware +
  ` (${measured.length}/${report.runs.length} flag sets actually launched)`);
console.log(JSON.stringify(report, null, 2));
if (jsonAt) {
  mkdirSync(path.dirname(path.resolve(jsonAt)), { recursive: true });
  writeFileSync(jsonAt, JSON.stringify(report, null, 2));
}
report.stageReceiptPath = defaultReceiptPath;
// A census where nothing launched measured NOTHING. Exiting 0 with a report
// full of nulls is how a consumer comes to believe it.
if (!measured.length) {
  console.error("[census] CENSUS MEASURED NOTHING — all " + report.runs.length +
    " flag sets failed to launch; anyHardware is null, not false. " +
    "Do not read this run as a software verdict.");
  exitStatus = 1;
  receipt.recordFailure("summarize", "census measured nothing: every flag set failed to launch");
  receipt.finish(exitStatus);
  process.exit(exitStatus);
}
receipt.finish(exitStatus);
process.exit(exitStatus);
