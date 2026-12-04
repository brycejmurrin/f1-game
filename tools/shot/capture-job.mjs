// @doc Bound a single MCP screenshot job and publish its verified PNG evidence.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, stat } from "node:fs/promises";
import { relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { killTreeAndWait, processTree } from "../lib/process-tree.mjs";

const argv = process.argv.slice(2);
exitIfHelp(argv, "Usage: node tools/shot/capture-job.mjs <timeout-seconds> <track> <fraction> <view> <out.png> [shot flags]");
const [budget, track, frac, view, out, ...args] = argv;
const seconds = Number(budget);
if (!Number.isInteger(seconds) || seconds < 30 || seconds > 600 || !out) {
  throw new Error("capture-job requires a 30–600 second budget and an output path");
}

const shot = fileURLToPath(new URL("./shot.mjs", import.meta.url));
const child = spawn(process.execPath, [shot, track, frac, view, out, ...args], {
  detached: true, stdio: ["ignore", "inherit", "pipe"], env: { ...process.env, APEX_CAPTURE_PHASES: "1" },
});
let phase = "launch", failurePhase, cleanup;
const feedback = createInterface({ input: child.stderr, crlfDelay: Infinity });
feedback.on("line", (line) => {
  const marker = /^\[capture-(phase|failure)\] ([a-z-]+)$/.exec(line);
  if (marker && !cleanup) {
    const [, kind, name] = marker;
    if (kind === "phase") phase = name;
    else failurePhase ??= name;
  }
  console.error(line);
});
const timer = setTimeout(() => {
  cleanup = killTreeAndWait(processTree(child.pid));
}, seconds * 1000);

try {
  const [exit, signal] = await once(child, "close");
  // The browser deadline cannot target this PID after the child has exited,
  // including while Sharp validates the PNG and generates the preview.
  clearTimeout(timer);
  if (cleanup) {
    const { survivors } = await cleanup;
    console.log(JSON.stringify({ ok: false, error: "capture_timeout", timeoutS: seconds,
      phase: failurePhase ?? phase,
      cleanupComplete: survivors.length === 0, remainingProcesses: survivors.length }));
    process.exitCode = 124;
  } else if (exit !== 0) {
    console.log(JSON.stringify({ ok: false, error: "capture_failed", phase: failurePhase ?? phase, childExit: exit, signal }));
    process.exitCode = 1;
  } else {
    await verifyOutput();
  }
} finally {
  clearTimeout(timer);
  feedback.close();
}

async function verifyOutput() {
  try {
    const manifest = JSON.parse(await readFile(`${out}.capture.json`, "utf8"));
    const { default: sharp } = await import("sharp");
    const image = sharp(out, { failOn: "warning" });
    const { format, width, height } = await image.metadata();
    await image.raw().toBuffer();
    if (format !== "png" || width !== manifest.viewport.width || height !== manifest.viewport.height ||
        !manifest.renderer.positive || !manifest.pixels.meaningful) throw new Error("capture evidence did not verify");
    if ((await stat(out)).size > 512 * 1024) {
      await image.resize({ width: 640, withoutEnlargement: true }).jpeg({ quality: 75 }).toFile(`${out}.preview.jpg`);
    }
    console.log(JSON.stringify({ ok: true, artifact: relative(process.cwd(), out),
      width, height, backend: manifest.renderer.actual, gpu: manifest.browser.actual.renderer,
      camera: manifest.frame.camera.mode, track, fraction: Number(frac), renderScale: manifest.state.render.scale,
      ...(manifest.frame.clear ? { clearance: manifest.frame.clear } : {}) }));
  } catch (error) {
    console.error("capture output verification failed:", error.message);
    console.log(JSON.stringify({ ok: false, error: "capture_output_invalid", phase: "verify-output" }));
    process.exitCode = 1;
  }
}
