// @doc Run a bounded mixed capture set as one Apex browser job with per-cell evidence.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync,
  renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { assertContainedPath, assertOutputDir } from "../lib/output-paths.mjs";
import { killTreeAndWait, processTree } from "../lib/process-tree.mjs";
import { CAPTURE_SET_VIEWPORT, captureSetReportPath, planCaptureSet } from "../mcp/capture-set-plan.mjs";
import { invoked, pixelEvidence } from "./capture-contract.mjs";

const ENTRY = fileURLToPath(import.meta.url);
const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const VIEWPORT_NAME = "capture-1280x720";
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const REPORT_NAME = "capture-set.json";

export function captureCellCommand(cell, dir, plan, root) {
  const node = (file, ...args) => [process.execPath, join(root, file), ...args];
  if (cell.surface === "menu") return [process.execPath, ENTRY, "--menu-cell", cell.screen, dir];
  if (cell.surface === "garage") {
    return node("tools/shot/garage-angles.mjs",
      `--team=${cell.team}`, `--cam=${cell.frame}`, "--preset=none", "--out=" + dir,
      "--backend=" + plan.backend, "--viewport=1280x720", "--dpr=1", "--crop=none",
      "--sheet=0", "--label=0", "--json", "--capture-evidence");
  }
  return node("tools/shot/shot.mjs", cell.track, String(cell.fraction), "park", join(dir, "shot.png"),
    "--backend", plan.backend, "--gpu", plan.gpu, "--width", "1280", "--height", "720", "--dpr", "1",
    "--scope", "page", "--tod", "day", "--hud", "--race-camera", cell.raceCamera, "--visor", cell.visor);
}

async function captureMenuCell(screenId, dir) {
  const { getScreen, runMenuGallery } = await import("../ui/menu-capture.mjs");
  if (!["title", "settings"].includes(screenId)) throw new Error("Unknown capture-set menu.");
  const menu = await runMenuGallery({
    screens: [getScreen(screenId)], viewports: [[VIEWPORT_NAME, { viewport: CAPTURE_SET_VIEWPORT, deviceScaleFactor: 1 }]],
    jobs: 1, force: true, requireReady: true, outDir: dir,
  });
  if (!menu.ok) {
    throw new Error(menu.rows[0]?.skipped ?? "Menu capture did not finish.");
  }
}

function readSidecar(dir, name) {
  return JSON.parse(readFileSync(join(dir, name), "utf8"));
}

function imagePath(dir, file) {
  if (typeof file !== "string" || !file.endsWith(".png")) throw new Error("Capture supplied no PNG path.");
  return assertContainedPath(realpathSync(dir), realpathSync(isAbsolute(file) ? file : resolve(dir, file)), "cell image");
}

function readCapturePng(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size <= 0 || info.size > MAX_IMAGE_BYTES) {
      throw new Error("Capture PNG must be a regular file within the 6 MiB evidence limit.");
    }
    const data = Buffer.allocUnsafe(info.size + 1);
    if (readSync(fd, data, 0, data.length, 0) !== info.size) throw new Error("Capture PNG changed during verification.");
    return data.subarray(0, info.size);
  } finally { closeSync(fd); }
}

export async function verifyCellEvidence(root, dir, cell, plan) {
  let file, observed;
  if (cell.surface === "menu") {
    const { cells } = readSidecar(dir, "manifest.json");
    const shot = cells.find((row) => row.screen === cell.screen && row.viewport === VIEWPORT_NAME && !row.skipped);
    file = imagePath(dir, shot?.shot);
    observed = { screen: shot.screen, rendering: "dom", backend: null, gpu: null };
  } else if (cell.surface === "garage") {
    const record = readSidecar(dir, `${cell.team}-angles.json`);
    const shot = record.shots.length === 1 ? record.shots[0] : null;
    if (!shot || shot.team !== cell.team || shot.cam !== cell.frame || !Number.isFinite(shot.spread) || shot.spread <= 8) {
      throw new Error("Garage capture recipe or bay pixels did not verify.");
    }
    const pose = shot.cameraPose;
    if (shot.observedTeam !== cell.team || !pose?.active ||
        ![pose.az, pose.el, pose.effectiveDistance].every(Number.isFinite) || pose.effectiveDistance <= 0) {
      throw new Error("Garage team or live camera pose did not verify.");
    }
    const { renderer } = shot;
    const gpu = record.browserEvidence?.actual?.renderer;
    if (renderer?.backend !== plan.backend || renderer.api !== "webgl2" || renderer.contextLost ||
        renderer.gpuErrors !== 0 || !/swiftshader/i.test(gpu ?? "")) {
      throw new Error("Garage WebGL2 renderer or SwiftShader did not verify.");
    }
    file = imagePath(dir, shot.png);
    observed = { team: shot.observedTeam, requestedFrame: cell.frame, frameIdentityVerified: false, cameraPose: pose,
      rendering: "garage", backend: renderer.backend, gpu, baySpread: shot.spread };
  } else {
    const manifest = readSidecar(dir, "shot.png.capture.json");
    const { renderer, pixels, browser, state, frame, image } = manifest;
    const gpu = browser?.actual?.renderer;
    if (!renderer?.positive || renderer.actual !== plan.backend || renderer.api !== "webgl2" || !pixels?.meaningful || !/swiftshader/i.test(gpu ?? "")) {
      throw new Error("Race WebGL2 renderer or SwiftShader did not verify.");
    }
    const actual = state?.visor;
    const visible = cell.visor !== "off";
    if (frame?.camera?.mode !== cell.raceCamera || !actual?.helmet || actual.setting !== cell.visor ||
        actual.portPresent !== visible || actual.portDisplayed !== visible || image?.scope !== "page") {
      throw new Error("Race helmet camera or compositor visor state did not verify.");
    }
    const delta = Math.abs(state.lapFraction - cell.fraction);
    if (state.info?.track !== cell.track || !Number.isFinite(state.lapFraction) || state.lapFraction < 0 || state.lapFraction > 1 || Math.min(delta, 1 - delta) > 0.001) {
      throw new Error("Race track or lap position did not verify.");
    }
    file = imagePath(dir, "shot.png");
    observed = { track: state.info.track, fraction: state.lapFraction, rendering: "race", backend: renderer.actual,
      gpu, raceCamera: frame.camera.mode, visor: actual.setting, visorPortDisplayed: actual.portDisplayed,
      visorEvidence: "page-compositor-state" };
  }
  const { default: sharp } = await import("sharp");
  const bytes = readCapturePng(file);
  const image = sharp(bytes, { failOn: "warning", limitInputPixels: plan.viewport.width * plan.viewport.height });
  const { format, width, height } = await image.metadata();
  if (format !== "png" || width !== plan.viewport.width || height !== plan.viewport.height) {
    throw new Error(`Expected a ${plan.viewport.width}x${plan.viewport.height} PNG, observed ${format} ${width}x${height}.`);
  }
  await image.raw().toBuffer();
  if (!(await pixelEvidence(bytes)).meaningful) throw new Error("Capture PNG has no meaningful pixels.");
  return { path: relative(root, file), width, height, bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"), observed };
}

async function runCellProcess(argv, dir, root, timeoutMs) {
  const log = openSync(join(dir, "capture.log"), "wx");
  let child;
  try {
    child = spawn(argv[0], argv.slice(1), { cwd: root, stdio: ["ignore", log, log] });
  } finally { closeSync(log); }
  let cleanup, timer;
  const closed = once(child, "close");
  const timedOut = new Promise((done, reject) => {
    timer = setTimeout(() => {
      cleanup = killTreeAndWait(processTree(child.pid));
      cleanup.then(() => done([null, null]), reject);
    }, timeoutMs);
  });
  try {
    const [exit, signal] = await Promise.race([closed, timedOut]);
    if (cleanup) {
      const { survivors } = await cleanup;
      if (survivors.length) child.unref();
      return { error: "cell_timeout", cleanupComplete: survivors.length === 0 };
    }
    if (exit !== 0) return { error: "cell_process_failed", exit, signal };
    return {};
  } finally { clearTimeout(timer); }
}

export async function runCaptureSet(root, id, plan, {
  runCell = runCellProcess, verify = verifyCellEvidence, now = () => performance.now(),
} = {}) {
  const report = captureSetReportPath(id);
  const out = dirname(report);
  const dir = assertOutputDir(resolve(root, out), root);
  mkdirSync(dirname(dir), { recursive: true });
  mkdirSync(dir);
  const publish = (value) => {
    const temporary = join(dir, ".capture-set.json.tmp");
    writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
    renameSync(temporary, join(dir, REPORT_NAME));
  };
  const cells = plan.cells.map((cell) => ({ ...cell, status: "pending" }));
  const deadline = now() + plan.timeoutS * 1000;
  let cleanupComplete = true;
  publish({ version: 1, out, report, state: "running", plan, cells });
  for (const cell of cells) {
    const remaining = Math.floor(deadline - now());
    if (!cleanupComplete || remaining < 1) {
      Object.assign(cell, { status: "skipped", error: cleanupComplete ? "set_timeout" : "cleanup_incomplete" });
      continue;
    }
    const cellDir = join(dir, cell.id);
    mkdirSync(cellDir);
    const argv = captureCellCommand(cell, cellDir, plan, root);
    try {
      const status = await runCell(argv, cellDir, root, Math.min(remaining, cell.timeoutS * 1000));
      if (status.error) {
        Object.assign(cell, status, { status: "failed", log: relative(root, join(cellDir, "capture.log")) });
        cleanupComplete &&= status.cleanupComplete !== false;
      } else {
        cell.evidence = await verify(root, cellDir, cell, plan);
        cell.status = "verified";
      }
    } catch (error) {
      Object.assign(cell, { status: "failed", error: "cell_evidence_unverified",
        message: String(error.message ?? error).split("\n")[0].slice(0, 250),
        log: relative(root, join(cellDir, "capture.log")) });
    }
    publish({ version: 1, out, report, state: "running", plan, cells });
  }
  const verified = cells.filter((cell) => cell.status === "verified").length;
  const ok = verified === cells.length;
  const state = ok ? "verified" : verified > 0 ? "partial" : "failed";
  const result = { version: 1, ok, state, out, report, cleanupComplete, verified, requested: cells.length, cells };
  publish({ ...result, plan });
  return result;
}

async function main(argv) {
  const [first, second, third, ...extra] = argv;
  if (first === "--help" || first === "-h") {
    console.log("Usage: node tools/shot/capture-set.mjs <UUID> <typed capture-set JSON>");
    return;
  }
  if (first === "--menu-cell" && second && third && extra.length === 0) {
    const dir = assertOutputDir(third, ROOT);
    return captureMenuCell(second, dir);
  }
  if (!first || !second || third !== undefined) throw new Error("Capture set needs a UUID and typed JSON.");
  const result = await runCaptureSet(ROOT, first, planCaptureSet(JSON.parse(second)));
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}

if (invoked(import.meta.url)) main(process.argv.slice(2)).catch((error) => {
  console.error(error.message ?? error);
  process.exitCode = 1;
});
