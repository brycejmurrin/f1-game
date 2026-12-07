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
import { captureBrowserLeaseFromEnv, jobCleanupProcesses, processBirth, readJobCancellation,
  recordCaptureSetBrowserCleanup, snapshotJobProcessTree } from "../mcp/job-admission.mjs";
import { CAPTURE_SET_BACKEND, CAPTURE_SET_GPU, CAPTURE_SET_SEED, CAPTURE_SET_VIEWPORT, captureSetRecipe,
  captureSetReportPath, groupCaptureSetCells, planCaptureSet, validCaptureSetSeed } from "../mcp/capture-set-plan.mjs";
import { invoked, pixelEvidence } from "./capture-contract.mjs";

const ENTRY = fileURLToPath(import.meta.url);
const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const VIEWPORT_NAME = "capture-1280x720";
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const REPORT_NAME = "capture-set.json";
const HARNESS = new URL("../lib/harness.mjs", import.meta.url).href;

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
    "--scope", "page", "--tod", "day", "--seed", String(plan.seed), "--hud", "--race-camera", cell.raceCamera, "--visor", cell.visor);
}

async function captureMenuCell(screenId, dir) {
  const { getScreen, runMenuGallery } = await import("../ui/menu-capture.mjs");
  if (!["title", "settings"].includes(screenId)) throw new Error("Unknown capture-set menu.");
  const menu = await runMenuGallery({
    screens: [getScreen(screenId)], viewports: [[VIEWPORT_NAME, {
      viewport: CAPTURE_SET_VIEWPORT, deviceScaleFactor: 1, reducedMotion: "reduce",
    }]],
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
    if (!validCaptureSetSeed(state?.seed) || state.seed !== plan.seed) throw new Error("Race simulation seed did not verify.");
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
      gpu, seed: state.seed, raceCamera: frame.camera.mode, visor: actual.setting, visorPortDisplayed: actual.portDisplayed,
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

function cellProcessEnvironment(proof) {
  const { APEX_CAPTURE_LEASE_FILE: _file, APEX_CAPTURE_LEASE_ID: _id, APEX_CAPTURE_LEASE_TOKEN: _token,
    APEX_CAPTURE_SET_CELL_PROOF: _proof, ...env } = process.env;
  return proof ? { ...env, APEX_CAPTURE_SET_CELL_PROOF: proof } : env;
}

async function runCellProcess(argv, dir, root, timeoutMs, { signal, managed } = {}) {
  const log = openSync(join(dir, "capture.log"), "wx");
  let child;
  try {
    child = spawn(argv[0], [...(managed ? ["--import", HARNESS] : []), ...argv.slice(1)], {
      cwd: root, stdio: ["ignore", log, log, ...(managed ? ["ipc"] : [])],
      env: cellProcessEnvironment(managed && "cold"),
    });
  } finally { closeSync(log); }
  const birth = managed ? processBirth(child.pid) : null;
  let cleanup, timer, stop, verified = false;
  if (managed) child.on("message", (message) => { if (message?.captureSetCleanupVerified === true) verified = true; });
  const closed = once(child, "close");
  const interrupted = new Promise((done, reject) => {
    stop = () => {
      if (cleanup) return;
      cleanup = managed ? stopWarmTree(snapshotJobProcessTree(child.pid, birth))
        : killTreeAndWait(processTree(child.pid)).then(({ survivors }) => survivors.length === 0);
      cleanup.then(() => done([null, null]), reject);
    };
    timer = setTimeout(stop, timeoutMs);
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
  });
  try {
    const [exit, exitSignal] = await Promise.race([closed, interrupted]);
    if (cleanup) {
      const cleanupComplete = await cleanup && (!managed || verified);
      if (!cleanupComplete) {
        child.channel?.unref();
        child.unref();
      }
      return { error: signal?.aborted ? "cell_cancelled" : "cell_timeout", cleanupComplete };
    }
    const proof = managed ? { cleanupComplete: verified && exitSignal === null } : {};
    if (exit !== 0) return { error: "cell_process_failed", exit, signal: exitSignal, ...proof };
    return proof;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

function beforeDeadline(work, timeoutMs, signal) {
  let timer, interrupt;
  const deadline = new Promise((done) => {
    interrupt = () => done(null);
    timer = setTimeout(interrupt, timeoutMs);
    signal?.addEventListener("abort", interrupt, { once: true });
    if (signal?.aborted) interrupt();
  });
  return Promise.race([work, deadline]).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", interrupt);
  });
}

// The same durable browser job owns this worker and its Chromium descendants.
// One request at a time lets the parent enforce the current cell's budget.
function openWarmProcess(root, logPath, seed, cell, cellDir, plan, { managed } = {}) {
  const args = cell.surface === "garage"
    ? [...captureCellCommand(cell, cellDir, plan, root).slice(1), "--serve-capture-cells"]
    : [ENTRY, "--serve-cells", String(seed)];
  const log = openSync(logPath, "wx");
  let child;
  try {
    child = spawn(process.execPath, args, {
      cwd: root, stdio: ["ignore", log, log, "ipc"], env: cellProcessEnvironment(managed && "warm"),
    });
  } finally { closeSync(log); }
  return superviseWarmProcess(child, { managed });
}

async function stopWarmTree(snapshot) {
  if (!snapshot) return false;
  const { owned } = jobCleanupProcesses(snapshot);
  if (owned.length > 0) await killTreeAndWait(owned);
  const { owned: remaining, unknown } = jobCleanupProcesses(snapshot);
  return remaining.length === 0 && unknown.length === 0;
}

export function superviseWarmProcess(child, { managed = false } = {}) {
  const birth = processBirth(child.pid);
  const exited = once(child, "close").then(([exit, signal]) => ({ exit, signal }),
    (error) => ({ message: error.message }));
  let closing;
  function close(force = false) {
    if (closing) return closing;
    closing = (async () => {
      const before = snapshotJobProcessTree(child.pid, birth);
      if (!force) {
        let acknowledged = false;
        const onMessage = (reply) => {
          if (reply?.closed === true && (!managed || reply.captureSetCleanupVerified === true)) acknowledged = true;
        };
        child.on("message", onMessage);
        let result;
        try {
          if (child.connected) child.send({ close: true }, () => {});
          result = await beforeDeadline(exited, managed ? 7000 : 5000);
        } finally { child.off("message", onMessage); }
        if (result) {
          // An exit by itself cannot prove that a detached Chromium exited.
          const clean = result.exit === 0 && result.signal === null && acknowledged;
          const cleared = before ? await stopWarmTree(before) : clean;
          return clean && cleared;
        }
      }
      // Capture any descendants created while a graceful shutdown was pending.
      const current = force ? before : snapshotJobProcessTree(child.pid, birth);
      const cleared = await stopWarmTree(current ?? before);
      if (!cleared) {
        child.channel?.unref();
        child.unref();
      }
      return !managed && current !== null && cleared;
    })();
    return closing;
  }
  async function capture(cell, dir, timeoutMs, signal) {
    let onMessage;
    const response = new Promise((done) => {
      onMessage = (reply) => { if (reply?.id === cell.id) done(reply.status); };
      child.on("message", onMessage);
      if (!child.connected) return done({ error: "cell_worker_exited" });
      child.send({ cell, dir }, (err) => {
        if (err) done({ error: "cell_worker_exited", message: err.message });
      });
    });
    try {
      const result = await beforeDeadline(Promise.race([
        response, exited.then((status) => ({ error: "cell_worker_exited", ...status })),
      ]), timeoutMs, signal);
      if (result) return result;
      const cancelled = signal?.aborted;
      return { error: cancelled ? "cell_cancelled" : "cell_timeout", cleanupComplete: await close(!cancelled && !managed) };
    } finally { child.off("message", onMessage); }
  }
  return { capture, close };
}

async function openWarmMenu() {
  const { bootPage, captureOpenScreen, getScreen, resetToTitle, writeMenuCapture } = await import("../ui/menu-capture.mjs");
  const { launchChromium, shutdown, startStaticServer } = await import("../lib/harness.mjs");
  const srv = await startStaticServer(ROOT);
  try {
    const browser = await launchChromium({ args: ["--use-angle=swiftshader", "--hide-scrollbars"] });
    const context = await browser.newContext({
      viewport: CAPTURE_SET_VIEWPORT, deviceScaleFactor: 1, colorScheme: "dark", serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await bootPage(page, srv.url);
    return { close: shutdown, async capture(cell, dir) {
      const screen = getScreen(cell.screen);
      await resetToTitle(page, srv.url, true);
      await captureOpenScreen(page, screen, { requireReady: true });
      const written = await writeMenuCapture(page, screen, dir, VIEWPORT_NAME);
      const rows = [{ screen: screen.id, viewport: VIEWPORT_NAME, shot: written.relShot, dom: written.relDom }];
      writeFileSync(join(dir, "manifest.json"), JSON.stringify({ cells: rows }, null, 2) + "\n");
    } };
  } catch (error) {
    await shutdown();
    throw error;
  }
}

export async function openWarmRace(cell, dir, seed, openSession) {
  const open = openSession ?? (await import("./shot.mjs")).openShotSession;
  const { parseShotArgv } = await import("./shot-jobs.mjs");
  const settings = { backend: CAPTURE_SET_BACKEND, gpu: CAPTURE_SET_GPU, seed };
  const parse = (c, out) => parseShotArgv(
    captureCellCommand(c, out, settings, ROOT).slice(2), ROOT,
  );
  const session = await open(parse(cell, dir));
  return { close: session.close, capture: (c, out) => session.capture(parse(c, out).jobs[0]) };
}

export async function serveCaptureWorker(openSession, validate = (_, dir) => assertOutputDir(dir, ROOT)) {
  if (!process.send) throw new Error("Capture-set warm workers require a parent IPC channel.");
  const managed = process.env.APEX_CAPTURE_SET_CELL_PROOF === "warm";
  let opening, active;
  let closing = false;
  await new Promise((done, fail) => {
    async function close() {
      if (closing) return;
      closing = true;
      process.off("message", onMessage);
      try {
        if (managed) await active;
        const session = await opening?.catch(() => null);
        await session?.close();
        if (process.connected) {
          const proof = managed
            ? { captureSetCleanupVerified: await (await import("../lib/harness.mjs")).captureSetBrowserCleanupVerified() } : {};
          await new Promise((sent, reject) => {
            process.send({ closed: true, ...proof }, (error) => error ? reject(error) : sent());
          });
        }
        done();
      } catch (error) { fail(error); }
      finally {
        if (process.connected) process.disconnect();
      }
    }
    async function capture(request) {
      const { cell, dir } = request;
      let status = {};
      try {
        const out = validate(cell, dir);
        console.error(`[capture-set] ${cell.id}`);
        opening ??= Promise.resolve(openSession(cell, out));
        const session = await opening;
        await session.capture(cell, out);
      } catch (error) {
        status = { error: "cell_process_failed", message: String(error.message ?? error).split("\n")[0].slice(0, 250) };
      }
      if (process.connected) process.send({ id: cell.id, status }, () => {});
    }
    function onMessage(request) {
      if (request.close) return close();
      active = capture(request);
    }
    process.on("message", onMessage);
    process.once("disconnect", close);
  });
}

const cellFailure = (code, error) => ({
  error: code, message: String(error.message ?? error).split("\n")[0].slice(0, 250),
});

export async function runCaptureSet(root, id, plan, {
  runCell = runCellProcess, openWarm = runCell === runCellProcess ? openWarmProcess : null,
  verify = verifyCellEvidence, now = () => performance.now(), signal, managed = false,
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
  const receipt = { version: 1, out, report, recipe: captureSetRecipe(plan) };
  const deadline = now() + plan.timeoutS * 1000;
  let cleanupComplete = true;
  publish({ ...receipt, state: "running", plan, cells });
  for (const group of groupCaptureSetCells(cells)) {
    let warm, warmLog;
    const shared = openWarm && group.length > 1;
    const garageGroup = group[0].surface === "garage";
    let useColdGarage = false;
    try {
      for (const cell of group) {
        const cellStart = now();
        const remaining = Math.floor(deadline - cellStart);
        if (!cleanupComplete || signal?.aborted || remaining < 1) {
          Object.assign(cell, { status: "skipped", error: !cleanupComplete ? "cleanup_incomplete" :
            signal?.aborted ? "cell_cancelled" : "set_timeout" });
          publish({ ...receipt, state: "running", plan, cells });
          continue;
        }
        const cellDir = join(dir, cell.id);
        mkdirSync(cellDir);
        const timeout = Math.min(remaining, cell.timeoutS * 1000);
        const cellDeadline = cellStart + timeout;
        const coldLog = relative(root, join(cellDir, "capture.log"));
        const runCold = (budget) => runCell(captureCellCommand(cell, cellDir, plan, root), cellDir, root, budget, { signal, managed });
        let log = coldLog;
        cell.status = "capturing";
        publish({ ...receipt, state: "running", plan, cells });
        try {
          let status;
          if (shared && !useColdGarage) {
            if (!warm) {
              warmLog = join(cellDir, garageGroup ? "warm-capture.log" : "capture.log");
              warm = openWarm(root, warmLog, plan.seed, cell, cellDir, plan, { managed });
            }
            log = relative(root, warmLog);
            status = await warm.capture(cell, cellDir, timeout, signal).catch((error) => cellFailure("cell_worker_exited", error));
            if (garageGroup && !status.error) {
              try { cell.evidence = await verify(root, cellDir, cell, plan); }
              catch (error) { status = cellFailure("cell_evidence_unverified", error); }
            }
            if (status.error) {
              const closed = await warm.close().catch(() => false);
              cleanupComplete &&= closed && status.cleanupComplete !== false;
              warm = null;
              if (garageGroup) {
                useColdGarage = true;
                const remainingCell = Math.floor(cellDeadline - now());
                if (cleanupComplete && !signal?.aborted && remainingCell > 0) {
                  log = coldLog;
                  status = await runCold(remainingCell);
                }
              }
            }
          } else {
            status = await runCold(timeout);
          }
          cleanupComplete &&= status.cleanupComplete !== false;
          if (status.error) {
            Object.assign(cell, status, { status: "failed", log });
          } else {
            cell.evidence ??= await verify(root, cellDir, cell, plan);
            cell.status = "verified";
          }
        } catch (error) {
          Object.assign(cell, cellFailure("cell_evidence_unverified", error), { status: "failed", log });
        }
        publish({ ...receipt, state: "running", plan, cells });
      }
    } finally {
      if (warm && !(await warm.close().catch(() => false))) cleanupComplete = false;
    }
  }
  const verified = cells.filter((cell) => cell.status === "verified").length;
  const ok = verified === cells.length && cleanupComplete;
  const state = ok ? "verified" : verified > 0 ? "partial" : "failed";
  const result = { ...receipt, ok, state, cleanupComplete, verified, requested: cells.length, cells };
  publish({ ...result, plan });
  return result;
}

async function main(argv) {
  const [first, second, third, ...extra] = argv;
  if (first === "--help" || first === "-h") {
    console.log("Usage: node tools/shot/capture-set.mjs <UUID> <typed capture-set JSON>");
    return;
  }
  if (first === "--serve-cells" && third === undefined) {
    const seed = Number(second ?? CAPTURE_SET_SEED);
    if (!validCaptureSetSeed(seed)) throw new Error("Capture-set worker needs a valid simulation seed.");
    return serveCaptureWorker((cell, dir) =>
      cell.surface === "menu" ? openWarmMenu() : openWarmRace(cell, dir, seed));
  }
  if (first === "--menu-cell" && second && third && extra.length === 0) {
    const dir = assertOutputDir(third, ROOT);
    return captureMenuCell(second, dir);
  }
  const lease = captureBrowserLeaseFromEnv(process.env, "capture_set");
  if (process.env.APEX_CAPTURE_LEASE_FILE && !lease) throw new Error("The managed capture set has no matching browser lease.");
  if (first === "--gate-aborted" && second === undefined) {
    if (!lease || !recordCaptureSetBrowserCleanup(lease, "aborted")) throw new Error("Could not confirm the aborted capture-set gate.");
    return;
  }
  if (!first || !second || third !== undefined) throw new Error("Capture set needs a UUID and typed JSON.");
  if (lease && !recordCaptureSetBrowserCleanup(lease, "started")) throw new Error("Could not record the capture-set coordinator.");
  const cancellation = new AbortController();
  let watch, running = false, result;
  try {
    const plan = planCaptureSet(JSON.parse(second));
    if (lease) {
      const cancelFile = process.env.APEX_JOB_CANCEL_FILE;
      const observeCancel = () => { if (cancelFile && readJobCancellation(cancelFile) !== null) cancellation.abort(); };
      observeCancel();
      watch = setInterval(observeCancel, 100);
      watch.unref();
    }
    running = true;
    result = await runCaptureSet(ROOT, first, plan, { signal: cancellation.signal, managed: Boolean(lease) });
  } finally {
    clearInterval(watch);
    if (lease) {
      try {
        if (!recordCaptureSetBrowserCleanup(lease, !running || result?.cleanupComplete === true ? "complete" : "unknown")) {
          console.error("Could not publish the capture-set cleanup receipt.");
        }
      } catch (error) { console.error("Could not publish the capture-set cleanup receipt:", error.message); }
    }
  }
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}

if (invoked(import.meta.url)) main(process.argv.slice(2)).catch((error) => {
  console.error(error.message ?? error);
  process.exitCode = 1;
});
