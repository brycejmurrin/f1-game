// @doc Bound a single MCP screenshot job and publish its verified PNG evidence.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { exitIfHelp, makeFlags } from "../lib/cli-args.mjs";
import { alive, killTreeAndWait, processTree } from "../lib/process-tree.mjs";
import { captureBrowserLeaseFromEnv, compareJobBirth, jobCleanupProcesses, processBirth,
  recordCaptureBrowserCleanup } from "../mcp/job-admission.mjs";

const argv = process.argv.slice(2);
exitIfHelp(argv, "Usage: node tools/shot/capture-job.mjs <timeout-seconds> <track> <fraction> <view> <out.png> [shot flags]");
const [budget, track, frac, view, out, ...args] = argv;
const seconds = Number(budget);
if (!Number.isInteger(seconds) || seconds < 30 || seconds > 600 || !out) {
  throw new Error("capture-job requires a 30–600 second budget and an output path");
}

const lease = captureBrowserLeaseFromEnv();
if (process.env.APEX_CAPTURE_LEASE_FILE && !lease) throw new Error("The managed capture has no matching browser lease");
const shot = fileURLToPath(new URL("./shot.mjs", import.meta.url));
const { APEX_CAPTURE_LEASE_FILE: _file, APEX_CAPTURE_LEASE_ID: _id, APEX_CAPTURE_LEASE_TOKEN: _token,
  APEX_CAPTURE_LEASE_CONTROL: _control, ...env } = process.env;
const child = spawn(process.execPath, [shot, track, frac, view, out, ...args], {
  detached: true, stdio: ["ignore", "inherit", "pipe", ...(lease ? ["ipc"] : [])],
  env: { ...env, APEX_CAPTURE_PHASES: "1", ...(lease && { APEX_CAPTURE_LEASE_CONTROL: "1" }) },
});
const birth = lease ? processBirth(child.pid) : null;
let phase = "launch", failurePhase, cleanup, timer, launchGranted = false, cleanupRecordState;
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

function publishCleanup(state, identities) {
  if (!lease || cleanupRecordState) return;
  try {
    if (recordCaptureBrowserCleanup(lease, "worker", { state, ...(identities && { identities }) })) cleanupRecordState = state;
    else if (state !== "unknown") publishCleanup("unknown");
  } catch (error) { console.error("capture browser cleanup receipt failed:", error.message); }
}

function snapshotOwnedTree() {
  const rootMatches = () => alive(child.pid) && compareJobBirth(birth, processBirth(child.pid)) === "same";
  if (!rootMatches()) return null;
  try {
    const deadline = performance.now() + 5000;
    const pids = processTree(child.pid, { strict: true });
    const identities = [];
    for (const pid of pids) {
      if (performance.now() >= deadline) return null;
      identities.push({ pid, birth: processBirth(pid) });
    }
    return rootMatches() ? { pids, identities } : null;
  } catch { return null; }
}

if (lease) {
  child.on("message", (message) => {
    const checkpoint = message?.captureLeaseCheckpoint;
    if (checkpoint !== "launch" && checkpoint !== "shutdown") return;
    if (checkpoint === "launch") {
      if (cleanup || compareJobBirth(birth, processBirth(child.pid)) !== "same") return;
      try {
        if (!recordCaptureBrowserCleanup(lease, "launch", { state: "tracked", identities: [{ pid: child.pid, birth }] })) return;
      } catch (error) {
        console.error("capture browser launch receipt failed:", error.message);
        return;
      }
      launchGranted = true;
    } else if (!launchGranted) publishCleanup("preboot");
    else {
      const snapshot = snapshotOwnedTree();
      if (snapshot) publishCleanup("tracked", snapshot.identities);
      else publishCleanup("unknown");
    }
    if (child.connected) child.send({ captureLeaseAck: checkpoint }, () => {});
  });
}

async function stopAtDeadline() {
  if (!lease) {
    const { survivors } = await killTreeAndWait(processTree(child.pid));
    return { cleanupComplete: survivors.length === 0, remainingProcesses: survivors.length };
  }
  const snapshot = snapshotOwnedTree();
  if (!launchGranted) publishCleanup("preboot");
  else if (snapshot) publishCleanup("tracked", snapshot.identities);
  else publishCleanup("unknown");
  const candidates = jobCleanupProcesses(snapshot);
  if (candidates?.owned.length) await killTreeAndWait(candidates.owned);
  else if (alive(child.pid) && compareJobBirth(birth, processBirth(child.pid)) === "same") child.kill("SIGTERM");
  const remaining = jobCleanupProcesses(snapshot);
  const remainingProcesses = remaining ? remaining.owned.length + remaining.unknown.length : null;
  const cleanupComplete = cleanupRecordState === "preboot" || (cleanupRecordState === "tracked" && remainingProcesses === 0);
  return { cleanupComplete, remainingProcesses };
}

try {
  const closed = once(child, "close").then(([exit, signal]) => ({ exit, signal }));
  const deadline = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      cleanup = stopAtDeadline();
      cleanup.then(() => resolve(null), reject);
    }, seconds * 1000);
  });
  const result = await Promise.race([closed, deadline]);
  clearTimeout(timer);
  if (cleanup) {
    const outcome = await cleanup;
    if (child.connected) child.disconnect();
    child.stderr.destroy();
    child.unref();
    console.log(JSON.stringify({ ok: false, error: "capture_timeout", timeoutS: seconds,
      phase: failurePhase ?? phase, ...outcome }));
    process.exitCode = 124;
  } else {
    if (!launchGranted) publishCleanup("preboot");
    else if (!cleanupRecordState) publishCleanup("unknown");
    const { exit, signal } = result;
    if (exit !== 0) {
      console.log(JSON.stringify({ ok: false, error: "capture_failed", phase: failurePhase ?? phase, childExit: exit, signal }));
      process.exitCode = 1;
    } else await verifyOutput();
  }
} catch (error) {
  if (!launchGranted) publishCleanup("preboot");
  else if (!cleanupRecordState) publishCleanup("unknown");
  throw error;
} finally {
  clearTimeout(timer);
  feedback.close();
}

async function verifyOutput() {
  try {
    const manifest = JSON.parse(await readFile(`${out}.capture.json`, "utf8"));
    const requestedRaceCamera = makeFlags(args, null).flag("--race-camera", null);
    const camera = manifest.frame.camera.mode;
    if (requestedRaceCamera !== null && camera !== requestedRaceCamera) {
      throw new Error(`requested ${requestedRaceCamera}, observed ${camera}`);
    }
    const png = await readFile(out);
    const { default: sharp } = await import("sharp");
    const image = sharp(png, { failOn: "warning" });
    const { format, width, height } = await image.metadata();
    await image.raw().toBuffer();
    if (format !== "png" || width !== manifest.viewport.width || height !== manifest.viewport.height ||
        !manifest.renderer.positive || !manifest.pixels.meaningful) throw new Error("capture evidence did not verify");
    const fingerprint = (bytes) => ({ bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    const evidence = fingerprint(png);
    if (png.length > 512 * 1024) {
      const preview = await image.resize({ width: 640, withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer();
      await writeFile(`${out}.preview.jpg`, preview);
      evidence.preview = fingerprint(preview);
    }
    console.log(JSON.stringify({ ok: true, artifact: relative(process.cwd(), out),
      width, height, evidence, backend: manifest.renderer.actual, gpu: manifest.browser.actual.renderer,
      requestedView: view, requestedRaceCamera, camera, track, fraction: Number(frac), renderScale: manifest.state.render.scale,
      ...(manifest.frame.clear ? { clearance: manifest.frame.clear } : {}) }));
  } catch (error) {
    console.error("capture output verification failed:", error.message);
    console.log(JSON.stringify({ ok: false, error: "capture_output_invalid", phase: "verify-output" }));
    process.exitCode = 1;
  }
}
