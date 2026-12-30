// apex-extras.mjs — the session, job and UI handlers behind apex-tools-mcp.mjs.
// @doc Handlers for apex_track (track session), apex_job_* (background CLIs), apex_profile and apex_ui_fit / apex_ui_shot.
// @skill check-changes
//
// The catalog entries stay in apex-tools-mcp.mjs (agent-surface.test.mjs reads
// each name + description there); this module gets the server's helpers in
// `ctx` and returns one handler per tool. Why each exists (2026-10-03):
//   apex_track  — a 45-shot survey through apex_shot booted Chromium 45 times
//                 (~35 min); one session boots once and shoots in ~10–25 s.
//   apex_job_*  — survey-track --oblique, layout-audit matrices, parts-sweep
//                 (102 s), livery-contrast (95 s a team) outlive any client's
//                 tool timeout; a job returns an id at once and runs on.
//   apex_ui_*   — one menu screen × viewport: geometry numbers or PNG + DOM, ~15 s.
//   (apex_car_audit / apex_track_audit left on 2026-11-03: their CLIs print JSON already.)
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { profileOptionProblem } from "../perf/lib.mjs";
import { captureIdentity, sourceIdentity, surveyGlEnvironment } from "../lib/survey-scenarios.mjs";
import { loadSurveyDesigns } from "../lib/custom-survey-locations.mjs";
import { scaleTag } from "../ui/ui-scale-axis.mjs";
import { findingKinds } from "../ui/audit-summary.mjs";
import {
  SURVEY_PRESET_KEYS,
  estimateSurveyPlansMs,
  pngBytesProblem,
  surveyTerminalState,
  normalizeSurveyTracks,
  shouldSurveyAsync,
  writeSurveyGalleryFromReports,
  writeSurveyProgress,
} from "../lib/track-shot-survey.mjs";
import { prepareSurveyPlans, runSurvey, surveyBackend } from "../shot/lib/survey-runner.mjs";

const TRACK_TOOL = "tools/shot/track-session.mjs";
const ID_RE = /^[a-z0-9_]{2,40}$/;
const LIST_RE = /^[a-z0-9*_,.-]{1,200}$/i;
const REF_RE = /^[A-Za-z0-9._\/~^@{}-]{1,200}$/;
const CAPTURE_SET_JOB = Symbol("capture-set-job");

import { processTree, killTreeAndWait, alive } from "../lib/process-tree.mjs";
export { processTree, killTreeAndWait } from "../lib/process-tree.mjs";
import { DIAGNOSTIC_JOB_KINDS, diagnosticsJobSpec } from "./diagnostics-tools.mjs";
import { carFilterArgv } from "./catalog-discovery.mjs";
import { captureSetRecipe, captureSetReportPath, planCaptureSet } from "./capture-set-plan.mjs";
import { planCaptureSetRetry } from "./capture-set-retry.mjs";
import { CAPTURE_CELL_ID_SCHEMA, captureSetCellPath, captureSetCellProvenance, captureSetCheckpointCells, captureSetEvidenceCells,
  validCaptureCellId } from "./capture-set-evidence.mjs";
import { HUD_MOCK_CELL_ID, validHudMockCellId } from "./hud-resource-evidence.mjs";
import { createEvidencePack, evidenceVersion, pinnedEvidenceUri } from "./apex-evidence-pack.mjs";
import { describeJobDiagnosis } from "./apex-job-diagnosis.mjs";
import { completedGraphParity } from "./graph-parity-receipt.mjs";
import { completedFastVerification } from "./fast-verification-receipt.mjs";
import { apexJobNeedsCleanupDetail, apexJobUsesBrowser } from "./apex-job-browser-policy.mjs";
import { jobOwnerGone, publishJobFileOnce, publishJobManifest, takeJobAdmission, processBirth, compareJobBirth,
  readJobExitReceipt, readJobCancellation, jobCleanupProcesses, jobCleanupStatus, prepareCaptureBrowserLease,
  bindCaptureBrowserLease, captureBrowserLeaseStatus, forgetCaptureBrowserCleanup, reapCaptureBrowserLease, recordCaptureBrowserCleanup,
  captureRequestFiles, captureRequestRevision, readCaptureRequestOutcome, readCaptureRequestReservation,
  validCaptureRequestId, JOB_ID_RE, bindDurableBrowserJobLock, readLock, reapStaleLock } from "./job-admission.mjs";

/** An MCP image block for a PNG: a 640-px JPEG thumbnail, so an agent sees the
 *  frame in the result instead of spending a Read on it. */
export async function thumbBlock(png, width = 640) {
  // Lazy: a static import kills the server at boot while SessionStart's npm install is still writing node_modules.
  const { default: sharp } = await import("sharp");
  const buf = await sharp(png).resize({ width, withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
  return { type: "image", data: buf.toString("base64"), mimeType: "image/jpeg" };
}

const EVIDENCE_TYPES = {
  capture: { ext: ".png", mimeType: "image/png", limit: 6 * 1024 * 1024, description: "Full-resolution capture" },
  shot: { ext: ".png", mimeType: "image/png", limit: 1536 * 1024, description: "HUD screenshot" },
  report: { ext: ".json", mimeType: "application/json", limit: 512 * 1024, description: "Job report" },
  findings: { ext: ".md", mimeType: "text/markdown", limit: 512 * 1024, description: "HUD findings" },
  index: { ext: ".md", mimeType: "text/markdown", limit: 512 * 1024, description: "HUD layout index" },
};
const EVIDENCE_PAGE_DEFAULT = 4096;
const EVIDENCE_PAGE_MAX = 16384;
const STDOUT_EVIDENCE_LIMIT = 512 * 1024;
const STDOUT_EVIDENCE_TOO_LARGE = Symbol("stdout evidence too large");
const EVIDENCE_VERSION = /^sha256:[0-9a-f]{64}$/;
/** Longest `apex_job_status` wait a host was measured to return (#10806: 45 s ok, 120 s MCP -32001). Schema maximum matches this clamp. */
export const JOB_STATUS_WAIT_MAX = 45;
const JOB_STATUS_POLL_MS = 1000;
const JOB_STATUS_MAX_WAITERS_PER_JOB = 16;
const JOB_STATUS_MAX_WAITERS = 64;
export const JOB_EVIDENCE_INPUT_SCHEMA = {
  type: "object", additionalProperties: false, required: ["role"],
  description: "With jobId: read a verified evidence file as an exact base64 byte page. Incompatible with wait and list options.",
  properties: {
    role: { type: "string", enum: [...Object.keys(EVIDENCE_TYPES), "stdout"], description: "Evidence role from a terminal resource link, evidence index or capture checkpoint. Use stdout to page a terminal job's recorded producer output up to 512 KiB." },
    cellId: { ...CAPTURE_CELL_ID_SCHEMA, maxLength: 120, pattern: HUD_MOCK_CELL_ID.source,
      description: "Capture-set cell id when role is capture (lowercase, hyphen, at most 32 characters), or the hud_mock cell id when role is shot." },
    offset: { type: "integer", minimum: 0, maximum: EVIDENCE_TYPES.capture.limit, description: "Byte offset, default 0. Pass nextOffset and version from the previous page." },
    limit: { type: "integer", minimum: 1, maximum: EVIDENCE_PAGE_MAX, description: "Maximum raw bytes, default 4096. Use outputLevel full with the output gateway for larger unabridged pages." },
    version: { type: "string", minLength: 71, maxLength: 71, pattern: EVIDENCE_VERSION.source, description: "SHA-256 version from the evidence index, capture checkpoint or a prior page, required whenever offset is positive." },
    checkpoint: { type: "boolean", description: "Read from the capture progress receipt. Requires role capture, a cellId and the exact version from that receipt, even at offset zero." },
  },
};

export function createExtras(ctx) {
  const { ROOT, toolResult, refuse, acquireLock, releaseLock, occupancyRefuse, assertSafeOut,
    knownCircuits, runSpawn, log, mockMode, captureLockPath, spawnJob = spawn } = ctx;
  const killJobTree = ctx.killJobTree || killTreeAndWait;
  const spawnChild = ctx.spawnChild || spawn;   // tests inject a fake track-session child
  const bindCaptureLease = ctx.bindCaptureLease || bindCaptureBrowserLease;   // tests inject a failed lease transfer
  const logLine = log;   // jobStart's local `log` is the job's log PATH; logging from there goes through this
  const isGraphParityRun = (job) => job.kind === "graph_parity_all" && job.argv?.includes("--json");
  const isFastVerification = (job) => job.kind === "verify_change_fast";
  const jobExitOk = (job, code) => {
    if (isGraphParityRun(job)) return completedGraphParity(readJobEvidenceOutput(job), code);
    if (isFastVerification(job)) return (code === 0 || code === 2)
      && completedFastVerification(readJobEvidenceOutput(job), code);
    return code === 0;
  };
  const recordJobVerdict = (job, code) => {
    job.state = jobExitOk(job, code) ? "done" : "failed";
    if (isFastVerification(job) && job.state === "done") job.fastVerificationValidated = true;
  };
  const nodeArgv = (rel, ...a) => [process.execPath, path.join(ROOT, "tools", rel), ...a];
  const bodyOf = (r) => JSON.parse(r.content[0].text);
  const rewrap = (r, patch) => { const b = { ...bodyOf(r), ...patch }; r.content[0].text = JSON.stringify(b); r.isError = b.ok === false ? true : undefined; if (!r.isError) delete r.isError; return r; };
  const withImage = async (result, png, want) => {
    if (want === false || !png || !fs.existsSync(png)) return result;
    try { result.content.push(await thumbBlock(png)); } catch (e) { log(`thumb failed: ${e.message}`); }
    return result;
  };
  const needTrack = (id) => {
    if (!ID_RE.test(String(id || "")) || !knownCircuits().includes(String(id))) {
      throw Object.assign(new Error("bad track"), { refuse: refuse("bad_args", `unknown track ${id}`, `Tracks.LIST ids: ${knownCircuits().join(", ")}.`) });
    }
    return String(id);
  };

  // ── apex_track: one persistent track-session.mjs child ───────────────────
  let sess = null;
  /** apex_status: the open track session, if any (it holds the browser lock until op:close). */
  const sessionInfo = () => (sess ? { track: sess.track, uptimeS: Math.round((Date.now() - sess.started) / 1000), shots: sess.shots } : null);
  /** Close the session; the returned promise settles once its whole process
   *  tree is gone and the lock is free, so a status right after close is true. */
  function sessClose(reason) {
    if (!sess) return null;
    const s = sess; sess = null;
    for (const p of s.pending.values()) { clearTimeout(p.timer); p.reject(new Error(`session closed: ${reason}`)); }
    const tree = processTree(s.child.pid);
    try { s.child.stdin.end(); } catch { /* gone */ }
    const summary = { closed: true, reason, uptimeMs: Date.now() - s.started, shots: s.shots };
    s.closing = (async () => {
      // A clean EOF shutdown first (track-session closes its browser), then the tree.
      const t0 = Date.now();
      while (!s.exited && Date.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 150));
      const left = await killTreeAndWait(tree);
      releaseLock();
      return { ...summary, survivors: left.survivors.length };
    })();
    return summary;
  }
  function sessSend(cmd, timeoutMs = 240000, signal = null) {
    return new Promise((resolve, reject) => {
      const s = sess;
      if (!s) return reject(new Error("session closed"));
      const id = ++s.seq;
      let done = false;
      const settle = (fn, value) => {
        if (done) return;
        done = true; clearTimeout(timer); signal?.removeEventListener("abort", onAbort); s.pending.delete(id); fn(value);
      };
      const timer = setTimeout(() => settle(reject, new Error(`no reply within ${timeoutMs} ms`)), timeoutMs);
      const onAbort = () => {
        settle(reject, Object.assign(new Error("request cancelled; track session closed"), { code: "cancelled" }));
        sessClose("cancelled request");
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });
      s.pending.set(id, { resolve: (v) => settle(resolve, v), reject: (e) => settle(reject, e), timer });
      s.child.stdin.write(JSON.stringify({ id, ...cmd }) + "\n");
    });
  }
  function surveyGlEnv(args = {}) { return surveyGlEnvironment(process.env, args.gl); }
  async function trackOpen(args, signal = null) {
    const track = needTrack(args.track || "monza");
    const out = assertSafeOut(args.out || `artifacts/track-session/${track}`);
    const backend = surveyBackend(args.backend);
    const argv = nodeArgv("shot/track-session.mjs", "--serve", "--track", track, "--out", out, "--backend", backend);
    if (sess && args.backend && sess.backend !== backend) {
      return refuse("track_backend_mismatch", `The open track session uses ${sess.backend}.`, "Close it before opening a session with a different renderer.");
    }
    if (sess) return toolResult({ ok: true, op: "open", alreadyOpen: true, track: sess.track, hint: 'op "track" switches circuits; "close" ends the session.' });
    if (args.dryRun) return toolResult({ ok: true, dryRun: true, op: "open", argv });
    if (mockMode()) return toolResult({ ok: true, mock: true, op: "open", argv });
    if (signal?.aborted) return refuse("cancelled", "the client cancelled the track open", "Retry when ready.");
    const took = acquireLock("apex_track");
    if (took) return took;
    const env = surveyGlEnv(args);
    const child = spawnChild(argv[0], argv.slice(1), { cwd: ROOT, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
    const s = sess = { child, track, backend, gpu: env.APEX_GPU, pending: new Map(), seq: 0, buf: "", started: Date.now(), shots: 0, exited: false, out };
    const onAbort = () => { if (sess === s) sessClose("cancelled open"); };
    signal?.addEventListener("abort", onAbort, { once: true });
    const ready = new Promise((resolve) => {
      s.onReady = resolve;
      setTimeout(() => resolve(null), 180000).unref();
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      s.buf += d;
      let i;
      while ((i = s.buf.indexOf("\n")) >= 0) {
        const line = s.buf.slice(0, i); s.buf = s.buf.slice(i + 1);
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if ("ready" in msg) { s.onReady(msg); continue; }
        const p = s.pending.get(msg.id);
        if (p) { s.pending.delete(msg.id); clearTimeout(p.timer); p.resolve(msg); }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d) => log(`[track] ${String(d).trim().slice(0, 300)}`));
    // EPIPE from a dying child is an 'error' event: unhandled, it took the whole server down.
    child.stdin.on("error", (e) => log(`[track] stdin: ${e.message}`));
    child.on("exit", (code, sig) => {
      s.exited = true;
      s.onReady(null);
      if (sess === s) sessClose(`exit ${code ?? sig}`);   // releases once the tree is gone
    });
    const r = await ready;
    signal?.removeEventListener("abort", onAbort);
    if (signal?.aborted) {
      if (sess === s) sessClose("cancelled open");
      if (s.closing) await s.closing;
      return refuse("cancelled", "the client cancelled the track open; the session was closed", "Retry when ready.");
    }
    if (r && r.ready) s.boot = r;
    if (!r || !r.ready) {
      const why = sess === s ? sessClose("not ready") : null;
      if (s.closing) await s.closing;
      if (r?.code === "game_document_lost") return refuse(r.code, r.error, "Start a new track session.");
      return refuse("track_boot_failed", `track session never became ready${r && r.error ? `: ${r.error}` : ""}`, "Check apex_status (load, orphan Chromium) and retry.", why);
    }
    return toolResult({ ok: true, op: "open", ...r, hint: "Now op shot / eval / track / sheet / diff; op close when done (the browser lock is held until then)." });
  }
  /** One boot, N shots, optional contact panel + index.html (apex_shot_survey / apex_track op survey).
   *  Multi-track / long estimates default to apex_job_start kind shot_survey (async jobId). */
  /** The plan options shot-survey.mjs has no flag for; the async job carries them as --plan-json. */
  const pickPlanArgs = (a) => {
    const o = {};
    for (const k of ["cam", "cams", "az", "el", "dist", "h", "side", "hud", "shots", "cols", "sheetName", "weather", "location", "locations", "angles", "weathers", "camera"]) if (a[k] != null) o[k] = a[k];
    return o;
  };
  async function handleShotSurvey(args = {}, { signal = null } = {}) {
    if (signal?.aborted) return refuse("cancelled", "the client cancelled the survey", "Retry when ready.");
    if (args.reports != null) {
      if (!Array.isArray(args.reports) || !args.reports.length || args.reports.length > 12)
        return refuse("bad_args", "reports needs 1–12 findings.json paths", "Pass reports[] and an output directory; no browser is started.");
      const reports = args.reports.map((file) => assertSafeOut(file));
      const out = assertSafeOut(args.out || "artifacts/track-survey/gallery");
      if (args.dryRun) return toolResult({ ok: true, dryRun: true, reports, out, browser: false });
      try { return toolResult({ ok: true, browser: false, out, indexHtml: writeSurveyGalleryFromReports(out, reports, { validateAssetPath: assertSafeOut }) }); }
      catch (e) { if (e.refuse) return e.refuse; return refuse("gallery_failed", String(e.message || e), "Check report paths and their captured image files."); }
    }
    let tracks, customDesigns;
    try {
      customDesigns = args.designs ? loadDesigns(args.designs).designs : null;
      tracks = normalizeSurveyTracks(args).map((id) => customDesigns?.locations.has(id) ? id : needTrack(id));
    } catch (e) {
      if (e.refuse) return e.refuse;
      return refuse("bad_args", String(e.message || e), "Pass track or tracks[] with Tracks.LIST ids.");
    }
    let plan, plans;
    try { plans = prepareSurveyPlans({ ...args, customDesigns }, tracks); plan = plans.get(tracks[0]); }
    catch (e) { return refuse("bad_args", String(e.message || e), "See apex_shot_survey inputSchema."); }
    const label = plan.label;
    const outRoot = assertSafeOut(args.out || (tracks.length === 1
      ? `artifacts/track-survey/${tracks[0]}-${label}`
      : `artifacts/track-survey/${tracks.join("-")}-${label}`));
    const wantPanel = args.panel !== false;
    const wantIndex = args.index !== false;
    const resume = !!args.resume;
    const estimateMs = estimateSurveyPlansMs(plans);
    const profile = args.profile || (args.location || args.locations ? 'preview' : 'comparison');
    const backend = surveyBackend(args.backend);
    const asJob = !!(args.location || args.locations || args.designs || args.profile || args.seed != null || args.resume) || shouldSurveyAsync(args, plan, tracks.length);
    const closeSession = asJob || (args.closeSession !== false && !args.keepSession);

    if (args.dryRun) {
      return toolResult({
        ok: true, dryRun: true, track: tracks[0], tracks, out: outRoot, ...plan,
        // The job runner always closes its own browser session.
        ...(args.locations && tracks.length > 1 ? { plans: Object.fromEntries(plans) } : {}),
        options: { profile, backend, seed: args.seed ?? 2391, panel: wantPanel, index: wantIndex, resume, gl: args.gl ?? null, async: args.async ?? null, closeSession, keepSession: !closeSession },
        estimateMs, asyncDefault: asJob, resume,
        hint: asJob
          ? "This plan runs as a background job; watch apex_job_status."
          : "Sync path: one track-session boot, then each shot (~10–25 s), sheet + index + findings.json.",
      });
    }
    if (mockMode()) {
      return toolResult({
        ok: true, mock: true, track: tracks[0], tracks, out: outRoot, ...plan, estimateMs, asyncDefault: asJob,
        argv: nodeArgv("shot/shot-survey.mjs", "--tracks", tracks.join(","), "--preset", plan.preset, "--label", label, "--out", outRoot, "--backend", backend),
      });
    }

    // Long surveys / multi-track: return a jobId immediately (survives MCP client timeouts).
    if (asJob) {
      return jobStart({
        kind: "shot_survey",
        tracks: tracks.join(","),
        preset: plan.preset,
        label,
        out: outRoot,
        resume,
        panel: wantPanel,
        index: wantIndex,
        gl: args.gl,
        backend,
        tod: args.tod,
        count: args.count,
        fracs: args.fracs,
        planArgs: pickPlanArgs(args),
        profile, seed: args.seed, designs: args.designs, select: args.select,
      });
    }

    const gpu = surveyGlEnv(args).APEX_GPU;
    const host = {
      log(line) { log(String(line).trim()); },
      onShot() { if (sess) sess.shots++; },
      async sessionFor(track, outDir) {
        if (!sess || sess.track !== track || sess.out !== outDir || sess.backend !== backend || sess.gpu !== gpu) {
          if (sess) await handleTrack({ op: "close" });
          if (sess?.closing) await sess.closing;
          const opened = await trackOpen({ track, out: outDir, gl: args.gl, backend }, signal);
          const body = bodyOf(opened);
          if (body.ok === false) throw Object.assign(new Error(body.message || body.error || "track session not ready"), { code: body.error });
          if (sess) sess.boot = body;
        }
        return { send: (cmd, timeoutMs) => sessSend(cmd, timeoutMs, signal), boot: sess && sess.boot, record: sess && sess.boot };
      },
      async close({ documentLost } = {}) {
        if (!documentLost && !closeSession) return;
        if (sess) await handleTrack({ op: "close" });
        if (sess?.closing) await sess.closing;
      },
    };
    let run;
    try {
      run = await runSurvey({
        tracks, plans, outRoot, resume, wantPanel, wantIndex, profile, backend,
        seed: args.seed == null ? 2391 : Number(args.seed),
        source: sourceIdentity(ROOT), gpu, estimateMs,
      }, ctx.surveyHost ? ctx.surveyHost({ outRoot, args }) : host);  // ctx.surveyHost: test seam, replaces the track-session host
      const trackResults = run.trackResults;
      const compareIndex = run.compareIndex;
      writeSurveyProgress(outRoot, {
        state: surveyTerminalState(trackResults, run.hardFail), tracks, estimateMs, compareIndex,
        ...(run.cleanupError && { cleanupError: run.cleanupError }),
        trackResults: trackResults.map((t) => ({ track: t.track, captured: t.captured, failed: t.failed, unattempted: t.unattempted?.length, error: t.error })),
      });

      const captured = trackResults.reduce((n, t) => n + (t.captured || 0), 0);
      const failed = trackResults.reduce((n, t) => n + (t.failed || 0) + (t.error ? 1 : 0), 0);
      const ok = !run.hardFail && captured > 0 && failed === 0;
      const panelPng = trackResults[0]?.panel || null;
      const result = toolResult({
        ok,
        track: tracks[0],
        tracks,
        out: outRoot,
        preset: plan.preset,
        label: plan.label,
        estimateMs,
        captured,
        failed,
        unattempted: trackResults.reduce((n, t) => n + (t.unattempted?.length || 0), 0),
        ...(run.cleanupError && { cleanupError: run.cleanupError }),
        trackResults,
        compareIndex,
        panel: panelPng,
        indexHtml: compareIndex || trackResults[0]?.indexHtml,
        hint: run.cleanupError ? "Check browser teardown with apex_status before retrying."
          : failed
          ? "Retry with resume:true to skip finished cells, or apex_job_start {kind:\"shot_survey\"}."
          : "Gallery: open index.html; findings.json flags low_spread/near_blank cells.",
      }, { isError: captured === 0 || Boolean(run.cleanupError) });
      return withImage(result, panelPng, args.image !== false);
    } finally {
      if (sess && closeSession) {
        await handleTrack({ op: "close" });
      }
    }
  }

  async function handleTrack(args = {}, { signal = null } = {}) {
    const op = String(args.op || "status");
    if (op === "status" && !sess && !args.dryRun) {
      return toolResult({ ok: true, op: "status", open: false, running: false });
    }
    try {
      if (op === "open") return await trackOpen(args, signal);
      if (op === "survey") return handleShotSurvey(args, { signal });
    } catch (e) { if (e.refuse) return e.refuse; return refuse("bad_args", String(e.message || e), "See the apex_track inputSchema."); }
    if (op === "close") {
      const s = sess;
      if (args.dryRun) return toolResult({ ok: true, dryRun: true, op, ...(s ? { wouldClose: sessionInfo() } : { wouldClose: null, reason: "not open" }) });
      if (!sessClose("close")) return toolResult({ ok: true, op, closed: false, reason: "not open" });
      return toolResult({ ok: true, op, ...(await s.closing), lockFree: true });
    }
    const cmd = {};
    if (op === "shot") {
      Object.assign(cmd, { shot: args.name || true, frac: args.frac, cam: args.cam, az: args.az, el: args.el, dist: args.dist, h: args.h, fov: args.fov, lat: args.lat, lookFrac: args.lookFrac, target: args.lookTarget, side: args.side, tod: args.tod, hud: args.hud });
    } else if (op === "eval") {
      if (typeof args.expr !== "string" || !args.expr) return refuse("bad_args", "eval needs expr", 'Pass {"op":"eval","expr":"a.corners()"}.');
      cmd.eval = args.expr;
    } else if (op === "track") {
      try { cmd.track = needTrack(args.track); } catch (e) { return e.refuse; }
    } else if (op === "sheet") {
      cmd.sheet = args.name || args.sheetName || "sheet";
      if (args.cols != null) cmd.cols = Number(args.cols);
    } else if (op === "diff") {
      if (!Array.isArray(args.diff) || args.diff.length !== 2) return refuse("bad_args", "diff needs two shot names", 'Pass {"op":"diff","diff":["a","b"]}.');
      cmd.diff = args.diff.map(String);
    } else if (op === "status") cmd.status = true;
    else return refuse("bad_args", `unknown op ${op}`, "open | shot | eval | track | sheet | diff | status | close");
    // dryRun previews the JSON line without a session; a real op needs one.
    if (args.dryRun) return toolResult({ ok: true, dryRun: true, op, command: cmd });
    if (!sess) {
      if (op === "status") return toolResult({ ok: true, op: "status", open: false, running: false });
      return refuse("track_not_open", "no track session", 'Call apex_track {"op":"open","track":"spa"} first.');
    }
    try {
      const reply = await sessSend(cmd, 240000, signal);
      delete reply.id;
      if (op === "shot" && reply.ok) sess.shots++;
      if (op === "track" && reply.ok) sess.track = reply.track;
      const result = toolResult({ op, ...reply }, { isError: reply.ok === false });
      return (op === "shot" || op === "sheet" || op === "diff") && reply.ok ? withImage(result, reply.png, args.image) : result;
    } catch (e) {
      return refuse(e.code === "cancelled" ? "cancelled" : "track_failed", String(e.message || e), "Retry; if the session died, op open again.");
    }
  }

  // ── apex_job_*: long CLIs in the background ───────────────────────────────
  const JOB_DIR = path.join(ROOT, "artifacts", "logs", "apex-jobs");
  const STATUS_NEEDS_DETAIL = Symbol("apex.job-status-needs-detail");
  const jobs = new Map();
  const cancellations = new Map();
  let failedAdmissionRelease = null;
  /** The exact id shape jobStart mints: <kind>-<base36 ms>-<pid>-<12 hex>. Anything else names no job. */
  const validJobId = (id) => {
    const m = JOB_ID_RE.exec(String(id ?? ""));
    return Boolean(m && JOB_KINDS.includes(m[1]));
  };
  const badJobId = (id) => refuse("bad_args", `jobId ${JSON.stringify(String(id ?? "").slice(0, 80))} is not a job id`,
    "Pass a jobId exactly as apex_job_start returned it; apex_job_status {} lists them.");
  /** A file under artifacts/ or scratch/ (realpath, so a symlink cannot leave the tree), else null. It must exist,
   *  unless mayBeMissing: then its directory must (an .exit file not written yet). */
  const confined = (p, { mayBeMissing = false } = {}) => {
    if (typeof p !== "string" || !p) return null;
    let real;
    const abs = path.resolve(ROOT, p);
    try { real = fs.realpathSync(abs); }
    catch (e) {
      if (!mayBeMissing || e.code !== "ENOENT") return null;
      try { real = path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs)); } catch { return null; }
    }
    const within = (base) => {
      let b; try { b = fs.realpathSync(path.join(ROOT, base)); } catch { return false; }
      const rel = path.relative(b, real);
      return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
    };
    return within("artifacts") || within("scratch") ? real : null;
  };
  /** designs: a collection under artifacts/ or scratch/; a parse failure says so without quoting the file. */
  const loadDesigns = (p) => {
    const abs = confined(String(p));
    if (!abs) throw Object.assign(new Error("designs"), { refuse: refuse("path_escaped", "designs must be an existing file under artifacts/ or scratch/", "Copy the collection under scratch/ and pass that repo-relative path.") });
    try { return { abs, designs: loadSurveyDesigns(abs) }; }
    catch (e) {
      if (e instanceof SyntaxError) throw Object.assign(new Error("designs"), { refuse: refuse("bad_args", "designs file is not valid JSON", "Export the collection from the track designer again.") });
      throw e;
    }
  };
  const list = (v, what) => {
    if (v == null || v === "") return null;
    const s = Array.isArray(v) ? v.join(",") : String(v);
    if (!LIST_RE.test(s) || s.startsWith("-")) throw Object.assign(new Error(what), { refuse: refuse("bad_args", `${what} must be ids, commas and * only`, "e.g. settings,garage") });
    return s;
  };
  /** kind → argv and environment. `browser: false` must match TREE_JOB_KINDS; the hook reads that export. */
  function jobPlan(kind, a) {
    const plan = jobPlanBody(kind, a);
    const tree = TREE_JOB_KINDS.includes(kind);
    if ((plan.browser === false) !== tree) {
      throw Object.assign(new Error("kind"), { refuse: refuse("job_browser_policy_mismatch", `TREE_JOB_KINDS and the plan disagree for ${kind}.`, "Update TREE_JOB_KINDS and the plan's browser flag together.") });
    }
    return { ...plan, browser: !tree };
  }
  function jobPlanBody(kind, a) {
    if (DIAGNOSTIC_JOB_KINDS.includes(kind)) return diagnosticsJobSpec(kind, a, { ROOT, knownCircuits });
    switch (kind) {
      case "survey_track": return { argv: nodeArgv("track/survey-track.mjs", needTrack(a.track), ...(a.oblique ? ["--oblique"] : [])) };
      case "capture_set": {
        const config = a[CAPTURE_SET_JOB];
        if (!config) throw Object.assign(new Error("capture set recipe"), {
          refuse: refuse("bad_args", "Capture sets need a validated recipe.", 'Use apex_capture {mode:"capture_set"} with typed cells.'),
        });
        return { argv: nodeArgv("shot/capture-set.mjs", config.id, JSON.stringify(config.args)), requestInputs: config.args,
          report: captureSetReportPath(config.id) };
      }
      case "capture_shot": {
        const track = needTrack(a.track);
        const view = a.view ?? "park";
        if (a.raceCamera !== undefined && (view !== "park" || a.raceCamera !== "helmet")) {
          throw Object.assign(new Error("raceCamera"), {
            refuse: refuse("bad_args", "raceCamera requires helmet with park placement.", "Use view park or omit raceCamera."),
          });
        }
        const clearance = ["orbit", "cinematic", "trackside"].includes(view) ? ["--clear"] : [];
        const out = assertSafeOut(`artifacts/shot-jobs/${track}-${randomUUID()}.png`);
        const placement = [String(a.timeoutS ?? 360), track, String(a.frac ?? 0.2), view];
        const settings = ["--backend", a.backend ?? "webgl2", "--gpu", a.gpu ?? "swiftshader",
          "--width", String(a.width ?? 1280), "--height", String(a.height ?? 720),
          "--dpr", "1", "--tod", a.tod ?? "day", ...clearance, ...(a.raceCamera ? ["--race-camera", a.raceCamera] : [])];
        return { argv: nodeArgv("shot/capture-job.mjs", ...placement, out, ...settings), requestInputs: [...placement, ...settings] };
      }
      case "shot_survey": {
        const preset = String(a.preset || "scenery");
        const label = String(a.label || "survey");
        const planArgs = { ...pickPlanArgs(a), ...a.planArgs };
        const fracs = a.fracs?.length ? a.fracs : undefined;
        let tracks, designsAbs;
        try {
          surveyBackend(a.backend);
          if ((a.track != null) === (a.tracks != null)) throw new Error("pass exactly one of track or tracks");
          if (preset !== "custom" && !SURVEY_PRESET_KEYS.includes(preset)) {
            throw new Error(`preset must be custom or one of ${SURVEY_PRESET_KEYS.join(", ")}`);
          }
          if (a.count != null && (!Number.isInteger(a.count) || a.count < 1)) throw new Error("count must be a positive integer");
          const loaded = a.designs ? loadDesigns(a.designs) : null;
          const customDesigns = loaded?.designs;
          designsAbs = loaded?.abs;
          tracks = normalizeSurveyTracks({
            track: a.track,
            tracks: typeof a.tracks === "string" ? a.tracks.split(",").map((id) => id.trim()).filter(Boolean) : a.tracks,
          }).map((id) => customDesigns?.locations.has(id) ? id : needTrack(id));
          prepareSurveyPlans({ ...planArgs, preset, label, tod: a.tod, count: a.count, fracs, select: a.select, customDesigns }, tracks);
        } catch (e) {
          if (e.refuse) throw e;
          throw Object.assign(new Error("shot_survey plan"), { refuse: refuse("bad_args", String(e.message || e), "Check the track selector and shot survey settings.") });
        }
        const out = assertSafeOut(a.out || (tracks.length === 1
          ? `artifacts/track-survey/${tracks[0]}-${label}`
          : `artifacts/track-survey/${tracks.join("-")}-${label}`));
        const argv = nodeArgv(
          "shot/shot-survey.mjs",
          "--tracks", tracks.join(","),
          "--preset", preset,
          "--label", label,
          "--out", out,
          ...(a.profile ? ["--profile", String(a.profile)] : []),
          ...(designsAbs ? ['--designs', designsAbs] : []),
          ...(a.select ? ['--select', a.select.join(',')] : []),
          ...(a.seed != null ? ["--seed", String(a.seed)] : []),
          ...(a.resume ? ["--resume"] : []),
          ...(a.panel === false ? ["--no-panel"] : []),
          ...(a.index === false ? ["--no-index"] : []),
          ...(a.gl ? ["--gl", String(a.gl)] : []),
          ...(a.backend ? ["--backend", a.backend] : []),
          ...(a.tod ? ["--tod", String(a.tod)] : []),
          ...(a.count != null ? ["--count", String(a.count)] : []),
          ...(fracs ? ["--fracs", fracs.join(",")] : []),
          ...(Object.keys(planArgs).length ? ["--plan-json", JSON.stringify(planArgs)] : []),
        );
        return { argv };
      }
      // apex_hud_shot / apex_hud_survey route here by default (host MCP calls
      // die at ~60-120 s; a cell is ~2 min). The server builds and pins the
      // argv (buildArgv + pinOk) and hands it over under a Symbol key, which no
      // JSON caller can set, so apex_job_start never runs a caller-chosen argv.
      case "hud_shot":
      case "hud_survey":
      case "hud_mock": {
        const argv = a[HUD_JOB_ARGV];
        if (!Array.isArray(argv) || !argv.length) {
          throw Object.assign(new Error(kind), {
            refuse: refuse("bad_args", `${kind} jobs start from apex_${kind} (its default route)`, `Call apex_${kind}; it returns a jobId unless async:false.`),
          });
        }
        return { argv };
      }
      // Profiler (tools/perf/profile.mjs): a browser job, started by apex_job_start or the direct apex_profile tool (both
      // guarded as browser tools). The argv is built from typed fields.
      case "profile": {
        const mode = String(a.mode || "spans");
        if (!["spans", "cpu", "hitch", "trace"].includes(mode)) throw Object.assign(new Error("mode"), { refuse: refuse("bad_args", "mode must be spans|cpu|hitch|trace", 'e.g. {"kind":"profile","mode":"spans"}.') });
        const problem = profileOptionProblem(mode, ["frames", "repeat", "base"].filter(name => Object.hasOwn(a, name)));
        if (problem) throw Object.assign(new Error("profile options"), { refuse: refuse("bad_args", problem, "Omit controls unsupported by the selected profile mode.") });
        const argv = nodeArgv("perf/profile.mjs", needTrack(a.track || "vegas"), "--mode", mode);
        if (a.frames != null) argv.push("--frames", String(Math.max(10, Math.min(600, Math.trunc(Number(a.frames)) || 40))));
        if (a.repeat != null) argv.push("--repeat", String(Math.max(1, Math.min(7, Math.trunc(Number(a.repeat)) || 1))));
        if (a.base) {
          const base = String(a.base);
          if (!REF_RE.test(base) || base.startsWith("-")) throw Object.assign(new Error("base"), { refuse: refuse("bad_args", "base must be a git ref, not a flag", 'e.g. {"kind":"profile","base":"origin/main"}.') });
          argv.push("--base", base);
        }
        return { argv };
      }
      case "ui_gallery": {
        const s = list(a.screens, "screens"), v = list(a.viewports, "viewports");
        return { argv: nodeArgv("ui/layout-audit.mjs", "--gallery", "--jobs=1", ...(s ? [`--screens=${s}`] : []), ...(v ? [`--viewports=${v}`] : [])) };
      }
      case "ui_matrix": {
        const s = list(a.screens, "screens"), v = list(a.viewports, "viewports"), sc = list(a.scale, "scale");
        return { argv: nodeArgv("ui/layout-audit.mjs", "--jobs=1", ...(s ? [`--screens=${s}`] : []), ...(v ? [`--viewports=${v}`] : []), ...(sc ? [`--scale=${sc}`] : [])) };
      }
      case "flicker_gate": {
        const site = list(a.site, "site");
        return { argv: nodeArgv("shot/flicker-gate.mjs", "--out", path.join(ROOT, "artifacts", "flicker-gate"), ...(site ? site.split(",").flatMap((x) => ["--site", x]) : [])) };
      }
      case "frame_fleet": return { browser: false, argv: nodeArgv("shot/frame-report.mjs", "--fleet") };
      case "parts_sweep": {
        try { return { browser: false, argv: nodeArgv("car/parts-sweep.mjs", "--json", ...carFilterArgv(a)) }; }
        catch (e) { throw Object.assign(e, { refuse: refuse("bad_args", e.message, "Use canonical category and team ids from apex_catalog.") }); }
      }
      case "livery_contrast": {
        const t = list(a.team, "team");
        return { browser: false, argv: nodeArgv("car/livery-contrast.mjs", "--json", ...(t ? [`--team=${t}`] : [])) };
      }
      // The sync apex_verify_change_fast outran both the host's ~180 s cap and its own 600 s (a two-commit diff, 2026-10-10).
      // Pinned exactly like the sync tool: --fast --json, never --wait.
      case "verify_change_fast": {
        if (a.since != null && (typeof a.since !== "string" || a.since.startsWith("-"))) {
          throw Object.assign(new Error("since"), { refuse: refuse("bad_args", "since must be a git ref, not a flag", 'e.g. {"since":"HEAD~2"}.') });
        }
        return { browser: false, argv: nodeArgv("ci/verify-change.mjs", "--fast", "--json", ...(a.since ? ["--since", String(a.since)] : []), ...(a.staged ? ["--staged"] : [])) };
      }
      case "verify_all": return { browser: false, argv: nodeArgv("track/verify-track.cjs", "--all", "--quiet") };
      case "float_all": return { browser: false, argv: nodeArgv("track/float-audit.cjs", "--all") };
      // Every circuit built twice (~4 s each): 52 outran apex_graph_parity's
      // 180 s cap at ~46 (2026-10-05). BASE goes by env, never argv.
      case "graph_parity_all": {
        const base = String(a.base || "");
        if (!REF_RE.test(base) || base.startsWith("-")) throw Object.assign(new Error("base"), { refuse: refuse("bad_args", "graph_parity_all needs base: a git ref", 'e.g. {"kind":"graph_parity_all","base":"HEAD~1"} — never omit it (a clean tree passes vacuously).') });
        return { browser: false, argv: nodeArgv("track/graph-parity.cjs", "--json", "--all"), env: { BASE: base } };
      }
      default: throw Object.assign(new Error("kind"), { refuse: refuse("bad_args", `unknown job kind ${kind}`, `One of: ${JOB_KINDS.join(", ")}.`) });
    }
  }
  const JOB_TAIL_BYTES = 16 * 1024;
  const JOB_TAIL_CHARS = 4000;
  const tail = (file, n) => {
    try {
      const fd = fs.openSync(file, "r");
      try {
        const { size } = fs.fstatSync(fd);
        const offset = Math.max(0, size - JOB_TAIL_BYTES);
        const buffer = Buffer.allocUnsafe(size - offset);
        const count = fs.readSync(fd, buffer, 0, buffer.length, offset);
        let start = 0;
        // A positioned read can begin in the middle of a UTF-8 character.
        if (offset) while (start < count && (buffer[start] & 0xc0) === 0x80) start++;
        const lines = buffer.toString("utf8", start, count).split("\n");
        const text = lines.slice(-n - 1).join("\n").trim();
        return text.length > JOB_TAIL_CHARS ? `…${text.slice(-JOB_TAIL_CHARS)}` : text;
      } finally { fs.closeSync(fd); }
    } catch { return ""; }
  };
  /** One-shot `call` must not SIGKILL durable jobs on exit — they outlive the CLI. */
  const callCli = process.argv[2] === "call";
  const jobManifestPath = (id) => path.join(JOB_DIR, `${id}.json`);
  const jobCancelPath = (id) => path.join(JOB_DIR, `${id}.cancelled`);
  const jobExitPath = (id) => path.join(JOB_DIR, `${id}.exit`);
  const jobRetirementPath = (id) => path.join(JOB_DIR, `${id}.retired`);
  const JOB_TTL_MS = 7 * 86400000;
  const terminalJob = (job) => ["done", "failed", "cancelled"].includes(job.state);
  const expiredJob = (job) => terminalJob(job) && Number.isFinite(job.ended) && Date.now() - job.ended > JOB_TTL_MS;
  // Missing manifests and cancellation markers alone cannot prove a peer
  // retired a job. Keep only a small receipt, with no TTL because an owner
  // can remain idle without ever seeing the original cleanup evidence.
  const hasJobRetirement = (id) => {
    try {
      const file = jobRetirementPath(id);
      if (!fs.lstatSync(file).isFile() || confined(file) !== path.resolve(fs.realpathSync(ROOT), path.relative(ROOT, file))) return false;
      const receipt = JSON.parse(readEvidenceBytes(file, 256));
      return receipt?.id === id && terminalJob(receipt) && Number.isFinite(receipt.ended);
    } catch { return false; }
  };
  const finishJobRetirement = (id) => {
    if (!hasJobRetirement(id)) return false;
    try {
      // Keep the job discoverable until every required unlink succeeds.
      fs.rmSync(jobCancelPath(id), { force: true });
      fs.rmSync(jobManifestPath(id), { force: true });
    } catch { return false; }
    const local = jobs.get(id);
    if (local?.cleanupWatcher) clearInterval(local.cleanupWatcher);
    jobs.delete(id);
    return true;
  };
  const publishManifest = (id, meta) => {
    if (hasJobRetirement(id)) return false;
    publishJobManifest(jobManifestPath(id), meta);
    // A peer can commit retirement between our check and the manifest rename.
    if (hasJobRetirement(id)) {
      finishJobRetirement(id);
      return false;
    }
    return true;
  };
  const writeJobManifest = (j) => {
    reconcileCancellation(j);
    try {
      return publishManifest(j.id, {
        id: j.id, kind: j.kind, state: j.state, exit: j.exit, pid: j.child?.pid || j.pid || null,
        birth: j.birth || null, exitReceipt: j.exitReceipt, browser: j.browser, started: j.started, ended: j.ended, argv: j.argv,
        ...(j.fastVerificationValidated && { fastVerificationValidated: true }),
        ...(j.captureLeaseToken && { captureLeaseToken: j.captureLeaseToken }),
        ...(j.durableBrowserLock && { durableBrowserLock: true }),
        log: path.relative(ROOT, j.log), stderr: path.relative(ROOT, j.err),
      });
    } catch (e) { log(`job manifest write failed: ${e.message}`); return false; }
  };
  const readJobManifest = (id) => {
    const file = jobManifestPath(id);
    let fd;
    try {
      const root = fs.realpathSync(ROOT);
      if (confined(file) !== path.resolve(root, path.relative(ROOT, file))) return null;
      fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      if (!fs.fstatSync(fd).isFile()) return null;
      const manifest = JSON.parse(fs.readFileSync(fd, "utf8"));
      return manifest?.id === id && manifest.kind === JOB_ID_RE.exec(id)?.[1] ? manifest : null;
    } catch { return null; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  };
  const readCancellation = (id) => readJobCancellation(jobCancelPath(id));
  // A marker is authoritative across one-shot and persistent owners. Terminal
  // cancellation does not mean its descendants have finished shutting down.
  const managedCaptureCleanup = (j) => j.captureLeaseToken && captureLockPath
    ? captureBrowserLeaseStatus(captureLockPath(), j.id, j.captureLeaseToken) : null;
  const managedCaptureSet = (j) => j.kind === "capture_set" && Boolean(j.captureLeaseToken && captureLockPath);
  const cleanupPending = (j, capture = managedCaptureCleanup(j)) => {
    const cleanup = jobCleanupStatus(jobCancelPath(j.id));
    return cleanup === "pending" || (cleanup === null && j.state === "cancelled") ||
      capture === "pending" || capture === "unverified" ||
      (managedCaptureSet(j) && capture === null && ["done", "failed", "cancelled"].includes(j.state));
  };
  const ownerGone = (owner) => jobOwnerGone(owner, processBirth);
  const takeAdmission = () => {
    if (failedAdmissionRelease) { failedAdmissionRelease(); failedAdmissionRelease = null; }
    return takeJobAdmission(path.join(JOB_DIR, ".admission"), { pid: process.pid, birth: processBirth(process.pid) }, processBirth);
  };
  const jobActive = (j) => j.state === "starting" || j.state === "running" || cleanupPending(j);
  const releaseJobLock = (j) => {
    if (!j.browser || j.lockReleased || finishJobRetirement(j.id)) return;
    if (j.durableBrowserLock && captureLockPath) {
      try { reapStaleLock(captureLockPath(), { jobId: j.id }); }
      catch (error) { log(`durable browser lock reconciliation failed: ${error.message}`); }
      return;
    }
    if (j.captureLeaseToken && captureLockPath && (managedCaptureSet(j) || jobs.get(j.id) === j)) {
      // The gated supervisor owns this lease. The common reaper keeps it
      // visible to other providers until the recorded identities clear.
      try { reapCaptureBrowserLease(captureLockPath(), j.id, j.captureLeaseToken); }
      catch (error) { log(`capture lease reconciliation failed: ${error.message}`); }
      return;
    }
    if (jobs.get(j.id) !== j) return;
    if (!cleanupPending(j)) {
      if (j.cleanupWatcher) { clearInterval(j.cleanupWatcher); j.cleanupWatcher = null; }
      j.lockReleased = true; releaseLock(); return;
    }
    // The cancelling process cannot unlink another live owner's lock. The
    // original owner observes durable completion even after its root exited.
    if (!j.cleanupWatcher) {
      j.cleanupWatcher = setInterval(() => {
        if (finishJobRetirement(j.id) || cleanupPending(j)) return;
        releaseJobLock(j);
      }, 150);
      j.cleanupWatcher.unref();
    }
  };
  const reconcileCancellation = (j) => {
    if (!j) return j;
    const cancelled = readCancellation(j.id);
    if (cancelled) Object.assign(j, { state: "cancelled", exit: cancelled.exit ?? j.exit, ended: cancelled.ended ?? j.ended });
    return j;
  };
  const diskExitReceipt = (meta) => {
    const file = jobExitPath(meta.id);
    return confined(file, { mayBeMissing: true }) ? readJobExitReceipt(file) : null;
  };
  const refreshDiskJob = (meta, summary) => {
    reconcileCancellation(meta);
    if (meta?.state === "starting") {
      if (!ownerGone(meta.owner)) return meta;
      Object.assign(meta, { state: "failed", exit: "job owner exited before launch", ended: Date.now() });
      publishManifest(meta.id, meta);
    }
    // Older fast-verification manifests treated exit 2 alone as completion.
    if (meta?.state === "done" && isFastVerification(meta) && !meta.fastVerificationValidated) {
      if (summary) return { ...meta, [STATUS_NEEDS_DETAIL]: true };
      recordJobVerdict(meta, meta.exit);
      try { publishManifest(meta.id, meta); } catch { /* evidence is still usable for this read */ }
    }
    if (!meta || meta.state !== "running") return meta;
    // The one-shot caller may die before its exit handler runs. The wrapper's
    // .exit is authoritative even when its orphaned shell remains a zombie:
    // kill(pid, 0) reports that zombie as alive and otherwise pins two slots.
    const receipt = diskExitReceipt(meta);
    let exit = receipt ?? meta.exit;
    // A live PID whose start differs from the launch record is a reused PID: the job is gone.
    if (receipt == null && alive(meta.pid) && compareJobBirth(meta.birth, processBirth(meta.pid)) !== "different") return meta;
    // These jobs need their structured verdict in addition to the exit code.
    if (summary && (isGraphParityRun(meta) || isFastVerification(meta))) return { ...meta, [STATUS_NEEDS_DETAIL]: true };
    // Only pre-receipt manifests can fall back to the log; a modern wrapper can
    // die after its child printed a success line but before the child's verdict exists.
    if (exit == null && !meta.exitReceipt && receipt === undefined) {
      // Only the full status may read a legacy log and publish an inferred verdict.
      if (summary) return { ...meta, [STATUS_NEEDS_DETAIL]: true };
      try {
        const text = fs.readFileSync(confined(meta.log), "utf8");
        const last = text.trim().split("\n").filter(Boolean).pop() || "";
        if (/"ok"\s*:\s*true/.test(last)) exit = 0;
        else if (/"ok"\s*:\s*false/.test(last) || last) exit = exit ?? 1;
      } catch { /* empty log */ }
    }
    recordJobVerdict(meta, exit);
    meta.exit = exit ?? 1;
    meta.ended = meta.ended || Date.now();
    try { publishManifest(meta.id, meta); } catch { /* */ }
    return meta;
  };
  // listDiskJobs runs on every occupancy check: parse each manifest once per (ino, size, mtime) and hand out a
  // copy (refreshDiskJob mutates it). A manifest rewrite changes mtime, so the next read parses again (#11517 m5).
  const manifestCache = new Map();
  let manifestParses = 0;
  const cachedManifest = (id, file) => {
    const st = fs.statSync(file);
    const key = `${st.ino}:${st.size}:${st.mtimeMs}`;
    const hit = manifestCache.get(id);
    if (hit && hit.key === key) return structuredClone(hit.raw);
    manifestParses++;
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    manifestCache.set(id, { key, raw });
    return structuredClone(raw);
  };
  /** `retire`: only the status path (history, or a single job lookup) deletes an expired job's files. */
  const loadDiskJob = (id, summary = false, history = false, { cached = false, retire = true } = {}) => {
    if (!validJobId(id) || finishJobRetirement(id)) return null;
    try {
      const file = jobManifestPath(id);
      const raw = cached ? cachedManifest(id, file)
        : JSON.parse(summary ? readEvidenceBytes(file, JOB_SUMMARY_MANIFEST_BYTES) : fs.readFileSync(file, "utf8"));
      if (!raw || raw.id !== id) return null;
      const job = refreshDiskJob(raw, summary);
      // Without `retire` an expired job is still returned: one whose cleanup is pending still occupies a slot.
      if (retire && expiredJob(job) && retireExpiredJob(readJobManifest(id), { reapExpiredLock: history })) return null;
      // Preserve history's repair of failures saved before exit receipts.
      if (history && job.state === "failed" && !job.exitReceipt && !cleanupPending(job) && diskExitReceipt(job) === undefined) {
        const logAbs = confined(job.log);
        if (logAbs) {
          try {
            const result = ctx.splitOut(fs.readFileSync(logAbs, "utf8")).out;
            if (result?.ok === true) {
              job.state = "done"; job.exit = 0; publishManifest(id, job);
            }
          } catch { /* unread log: keep its recorded state */ }
        }
      }
      return job;
    } catch { return null; }
  };
  const retireExpiredJob = (job, { reapExpiredLock = false } = {}) => {
    if (!job || !expiredJob(job)) return false;
    if (finishJobRetirement(job.id)) return true;
    if (cleanupPending(job)) return false;
    try {
      if ((job.browser || job.durableBrowserLock) && captureLockPath) {
        const lockPath = captureLockPath();
        const lock = readLock(lockPath);
        if (lock.jobId === job.id) {
          // Only history's existing cleanup may reap this lock. Other reads
          // leave the lock and its teardown evidence for its existing owner.
          if (!reapExpiredLock) return false;
          const { info, reaped } = reapStaleLock(lockPath, { jobId: job.id });
          if (info.jobId === job.id && !reaped) return false;
        } else if (lock.held && (lock.error || lock.captureId === job.id || lock.tool === `apex_job:${job.kind}`)) {
          // Older job locks cannot identify the job, so match the tool.
          return false;
        }
      }
      // Preserve cleanup evidence if an artifact removal fails. Publish the
      // receipt before unlinking the manifest or cancellation marker.
      for (const name of [job.log, job.stderr, jobExitPath(job.id)]) {
        if (!name) continue;
        const file = confined(name, { mayBeMissing: true });
        if (!file) return false;
        fs.rmSync(file, { force: true });
      }
      publishJobFileOnce(jobRetirementPath(job.id), { id: job.id, state: job.state, ended: job.ended });
      if (!finishJobRetirement(job.id)) return false;
    } catch { return false; }
    if (job.captureLeaseToken && captureLockPath) {
      try { forgetCaptureBrowserCleanup(captureLockPath(), job.id, job.captureLeaseToken); }
      catch (error) { log(`retired capture cleanup bookkeeping: ${error.message}`); }
    }
    return true;
  };
  const findMemoryJob = (id) => {
    const local = jobs.get(id);
    if (!local || finishJobRetirement(id)) return null;
    const job = reconcileCancellation(local);
    // Only a durable terminal row can authorize retirement.
    if (expiredJob(job) && retireExpiredJob(readJobManifest(id))) return null;
    return job;
  };
  const listMemoryJobs = () => [...jobs.keys()].map(findMemoryJob).filter(Boolean);
  /** history = the apex_job_status list (parses fresh, retires expired jobs); otherwise an occupancy read: cached
   *  parses, and an expired job is never retired here, so a busy-check costs no unlink and no re-parse. */
  const listDiskJobs = (history = false) => {
    try {
      const ids = fs.readdirSync(JOB_DIR).filter((f) => f.endsWith(".json") && validJobId(f.slice(0, -5))).map((f) => f.slice(0, -5));
      if (history) return ids.map((id) => loadDiskJob(id, false, true)).filter(Boolean);
      const present = new Set(ids);
      for (const id of manifestCache.keys()) if (!present.has(id)) manifestCache.delete(id);
      return ids.map((id) => loadDiskJob(id, false, false, { cached: true, retire: false })).filter(Boolean);
    } catch { return []; }
  };
  /** A finished survey's parsed result can run past 100 KB (hud_survey: every cell); a client then drops the whole reply.
   *  Over the cap, keep the headline keys and point at the log, which still holds all of it. */
  const JOB_OUT_CAP = 20000;
  const JOB_SUMMARY_MANIFEST_BYTES = 64 * 1024;
  const CAPTURE_CHECKPOINT_BYTES = 64 * 1024;
  const JOB_REPORT_CAP = 5 * 1024 * 1024;
  const JOB_RESULT_WINDOW = 64 * 1024;
  const JOB_RESULT_CAP = 5 * 1024 * 1024;
  const JOB_EVIDENCE = {
    capture_set: { report: out => /^artifacts\/capture-sets\/[0-9a-f-]{36}\/capture-set\.json$/.test(out.report ?? "") ? out.report : null },
    capture_shot: { capture: out => typeof out.artifact === "string" &&
      /^artifacts\/shot-jobs\/[a-z0-9_-]+\.png$/.test(out.artifact) ? out.artifact : null },
    hud_shot: { shot: (out) => out.cells?.[0]?.shot, report: (out) => out.report },
    hud_survey: { findings: (out) => out.findingsMd, report: (out) => out.report },
    hud_mock: {
      index: (out) => out.index,
      report: (out) => out.report,
      // One cell's shot, addressed by cellId. No cellId selects nothing, so the index and report roles stay as they were.
      shot: (out, cellId) => {
        if (!validHudMockCellId(cellId) || !Array.isArray(out.cells)) return null;
        const shots = out.cells.filter((cell) => cell?.id === cellId && typeof cell.shot === "string");
        return shots.length === 1 ? shots[0].shot : null;
      },
    },
  };
  const evidencePath = (p) => {
    const file = confined(p);
    if (!file) return null;
    const base = path.relative(fs.realpathSync(ROOT), file).split(path.sep)[0];
    return base === "artifacts" || base === "scratch" ? file : null;
  };
  const readRegularEvidenceFile = (file, read) => {
    if (!file) return null;
    let fd;
    try {
      fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const stat = fs.fstatSync(fd);
      return stat.isFile() && Number.isSafeInteger(stat.size) && stat.size > 0 ? read(fd, stat.size) : null;
    } catch { return null; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  };
  const readEvidenceBytes = (file, limit, tooLarge = null) => readRegularEvidenceFile(file, (fd, size) => {
    if (size > limit) return tooLarge;
    const bytes = Buffer.allocUnsafe(size + 1);
    const n = fs.readSync(fd, bytes);
    return n === size ? bytes.subarray(0, n) : null;
  });
  const jobEvidenceUri = (id, role, cellId) => `apex://job-evidence/${id}/${role}${cellId === undefined ? "" : "/" + cellId}`;
  const evidenceLogPath = (j) => {
    const expected = path.join(JOB_DIR, `${j.id}.log`);
    if (typeof j.log !== "string" || path.resolve(ROOT, j.log) !== expected) return null;
    const log = evidencePath(expected);
    // Reject aliases to another job's file, even within the evidence directory.
    return log === path.join(fs.realpathSync(ROOT), path.relative(ROOT, expected)) ? log : null;
  };
  function readStdoutEvidence(job) {
    if (!["done", "failed", "cancelled"].includes(job.state)) return null;
    const bytes = readEvidenceBytes(evidenceLogPath(job), STDOUT_EVIDENCE_LIMIT, STDOUT_EVIDENCE_TOO_LARGE);
    if (!Buffer.isBuffer(bytes)) return bytes;
    return { bytes, name: `${job.id}.log`, uri: jobEvidenceUri(job.id, "stdout"), mimeType: "application/octet-stream" };
  }
  function readResultWindow(fd, size, limit) {
    const start = Math.max(0, size - limit);
    // Include the preceding byte so a result starting exactly at the window boundary survives.
    const position = Math.max(0, start - 1);
    const bytes = Buffer.allocUnsafe(size - position + 1);
    const n = fs.readSync(fd, bytes, 0, bytes.length, position);
    if (n !== size - position) return null;
    const window = bytes.subarray(0, n);
    const newline = start > 0 ? window.indexOf(0x0a) : -1;
    if (start > 0 && newline < 0) return null;
    const { out } = ctx.splitOut(window.toString("utf8", newline + 1));
    return out !== null && typeof out === "object" ? out : null;
  }
  // Durable capture and HUD jobs print their final JSON after progress text. Bound the result window.
  const readJobEvidenceOutput = (j) => readRegularEvidenceFile(evidenceLogPath(j), (fd, size) => {
    const out = readResultWindow(fd, size, JOB_RESULT_WINDOW);
    return out ?? (size > JOB_RESULT_WINDOW ? readResultWindow(fd, size, JOB_RESULT_CAP) : null);
  });
  function jobEvidence(kind, out, role, cellId) {
    if (!out || typeof out !== "object") return null;
    const select = JOB_EVIDENCE[kind]?.[role];
    const type = EVIDENCE_TYPES[role];
    if (!select || !type) return null;
    const dir = evidencePath(out.out);
    const file = evidencePath(select(out, cellId));
    if (!dir || !file || path.extname(file).toLowerCase() !== type.ext) return null;
    const rel = path.relative(dir, file);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    const bytes = readEvidenceBytes(file, type.limit);
    if (!bytes) return null;
    try {
      const meta = { name: path.basename(file), mimeType: type.mimeType, description: type.description, size: bytes.length };
      if (type.mimeType === "image/png") return pngBytesProblem(bytes) ? null : { ...meta, bytes, file };
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      if (role === "report") {
        const body = JSON.parse(text);
        if (!body || typeof body !== "object") return null;
      } else if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return null;
      return { ...meta, bytes, text };
    } catch { return null; }
  }
  const matchesCaptureFingerprint = (bytes, receipt) => bytes.length === receipt?.bytes &&
    createHash("sha256").update(bytes).digest("hex") === receipt.sha256;
  function singleFrameEvidence(job, out) {
    if (out?.ok !== true) return null;
    const pinned = Object.hasOwn(out, "evidence");
    const artifact = JOB_EVIDENCE.capture_shot.capture(out);
    const registered = job.argv?.[6];
    if (!artifact || typeof registered !== "string" || path.resolve(ROOT, registered) !== path.resolve(ROOT, artifact)) return null;
    const file = evidencePath(artifact);
    if (!file || file !== path.resolve(fs.realpathSync(ROOT), artifact)) return null;
    const type = EVIDENCE_TYPES.capture;
    const bytes = readEvidenceBytes(file, type.limit);
    if (!bytes) return null;
    if (pngBytesProblem(bytes)) return pinned ? { changed: true } : null;
    if (pinned && (!matchesCaptureFingerprint(bytes, out.evidence) ||
        bytes.readUInt32BE(16) !== out.width || bytes.readUInt32BE(20) !== out.height)) return { changed: true };
    return {
      name: path.basename(file), mimeType: type.mimeType, description: type.description, size: bytes.length, bytes, file,
      ...(pinned ? { sha256: out.evidence.sha256, provenance: "producer-verified" } : { provenance: "legacy-unpinned" }),
    };
  }
  const hasJobEvidence = (job) => Object.hasOwn(JOB_EVIDENCE, job.kind) &&
    (job.state === "done" || (job.kind === "capture_set" && ["failed", "cancelled"].includes(job.state)));
  function captureSetTerminalEvidence(job, out) {
    if (job.kind !== "capture_set" || !hasJobEvidence(job)) return null;
    out ??= readJobEvidenceOutput(job);
    if (!out) return null;
    const verified = out.ok === true && out.state === "verified";
    const partialOrFailed = out.ok === false && ["partial", "failed"].includes(out.state);
    if (!(verified && job.state !== "failed" || partialOrFailed && job.state !== "done")) return null;
    try {
      const reportPath = captureSetReportPath(job.argv?.[2]);
      if (out.report !== reportPath || out.out !== path.dirname(reportPath) ||
          evidencePath(reportPath) !== path.resolve(fs.realpathSync(ROOT), reportPath)) return null;
      const evidence = jobEvidence(job.kind, out, "report");
      if (!evidence) return null;
      const report = JSON.parse(evidence.text);
      const cells = captureSetEvidenceCells(out, report, { includeUnverified: true });
      if (!cells.length) return null;
      // Browser cleanup and retry authority are verified independently.
      if (job.state === "cancelled") {
        const plan = planCaptureSet(JSON.parse(job.argv[3]));
        if (!captureSetCheckpointCells(report, reportPath, plan, EVIDENCE_TYPES.capture.limit).length) return null;
      }
      return { out, report: evidence, cells };
    } catch { return null; }
  }
  function captureSetEvidenceIndex(job) {
    if (job.kind !== "capture_set") {
      return refuse("bad_args", "The evidence index requires a capture-set job.", 'Pass the jobId from apex_capture {mode:"capture_set"} or a capture_set background job.');
    }
    const terminal = captureSetTerminalEvidence(job);
    if (!terminal) {
      return refuse("job_evidence_unavailable", "No consistent terminal capture-set receipt.",
        "Check the job status or wait for the capture set to finish.");
    }
    const entries = terminal.cells.map((cell) => {
      const { id: cellId, status } = cell;
      const row = { cellId, status };
      if (status !== "verified" || !captureSetCellPath(terminal.out.out, cell, EVIDENCE_TYPES.capture.limit)) return row;
      const { width, height, bytes, sha256 } = cell.evidence;
      const version = `sha256:${sha256}`;
      const uri = jobEvidenceUri(job.id, "capture", cellId);
      return { ...row, uri, pinnedUri: pinnedEvidenceUri(uri, version), width, height, bytes, ...captureSetCellProvenance(cell),
        read: { jobId: job.id, evidence: { role: "capture", cellId, version } } };
    });
    return toolResult({ ...jobSummary(job), ok: true, evidenceIndex: { receiptOnly: true, cells: entries } });
  }
  function captureSetCheckpoint(job) {
    try {
      const reportPath = captureSetReportPath(job.argv?.[2]);
      const reportFile = evidencePath(reportPath);
      if (reportFile !== path.resolve(fs.realpathSync(ROOT), reportPath)) return null;
      const bytes = readEvidenceBytes(reportFile, CAPTURE_CHECKPOINT_BYTES);
      if (!bytes || typeof job.argv[3] !== "string" || job.argv[3].length > CAPTURE_CHECKPOINT_BYTES) return null;
      const report = JSON.parse(bytes);
      const plan = planCaptureSet(JSON.parse(job.argv[3]));
      const cells = captureSetCheckpointCells(report, reportPath, plan, EVIDENCE_TYPES.capture.limit);
      return cells.length ? { recipeDigest: report.recipe.digest, cells, out: report.out } : null;
    } catch { return null; }
  }
  function captureSetProgress(job) {
    if (job.kind !== "capture_set") {
      return refuse("bad_args", "Capture progress requires a capture-set job.", 'Pass the jobId from apex_capture {mode:"capture_set"} or a capture_set background job.');
    }
    const checkpoint = captureSetCheckpoint(job);
    if (!checkpoint) return refuse("job_evidence_unavailable", "No consistent capture-set checkpoint.",
      "Check the job status or wait for the runner to publish its next checkpoint.");
    const cells = checkpoint.cells.map((cell) => {
      const { id: cellId, status } = cell;
      if (status !== "verified") return { cellId, status };
      const { width, height, bytes, sha256 } = cell.evidence;
      return { cellId, status, width, height, bytes, ...captureSetCellProvenance(cell),
        read: { jobId: job.id, evidence: { role: "capture", cellId, version: `sha256:${sha256}`, checkpoint: true } } };
    });
    return toolResult({ ...jobSummary(job), ok: true, captureProgress: {
      source: "checkpoint", recipeDigest: checkpoint.recipeDigest, cells,
    } });
  }
  function readCheckpointCapture(job, cellId) {
    const checkpoint = captureSetCheckpoint(job);
    const cell = checkpoint?.cells.find((row) => row.id === cellId && row.status === "verified");
    return cell ? captureSetPng(job, checkpoint, cell) : null;
  }
  function captureSetPng(job, out, cell) {
    const type = EVIDENCE_TYPES.capture;
    const selected = captureSetCellPath(out.out, cell, type.limit);
    if (!selected) return null;
    const file = evidencePath(selected);
    if (!file || file !== path.resolve(fs.realpathSync(ROOT), selected)) return null;
    const bytes = readEvidenceBytes(file, type.limit);
    if (!bytes) return null;
    const { width, height, sha256 } = cell.evidence;
    if (bytes.length !== cell.evidence.bytes || createHash("sha256").update(bytes).digest("hex") !== sha256) {
      return { changed: true };
    }
    if (pngBytesProblem(bytes) || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height) return null;
    const { id: cellId } = cell;
    return { uri: jobEvidenceUri(job.id, "capture", cellId), cellId, name: `${cellId}.png`,
      mimeType: type.mimeType, description: type.description, size: bytes.length, bytes, width, height, sha256,
      ...captureSetCellProvenance(cell) };
  }
  const SEV = { high: 0, medium: 1, low: 2, info: 3 };
  const topFindings = (reportPath, n = 10) => {
    const report = confined(reportPath);
    if (!report) return null;
    try {
      const stat = fs.statSync(report);
      if (!stat.isFile() || stat.size > JOB_REPORT_CAP) return null;
      const f = JSON.parse(fs.readFileSync(report, "utf8")).findings;
      if (!Array.isArray(f) || !f.length) return null;
      const rows = [...f].sort((a, b) => (SEV[a.severity] ?? 9) - (SEV[b.severity] ?? 9)).slice(0, n)
        .map((x) => ({ severity: x.severity, kind: x.kind, cell: x.cell, detail: String(x.detail || "").slice(0, 200) }));
      return { rows, total: f.length };
    } catch { return null; }
  };
  const JOB_OUT_MCP_CAP = 4096;
  const capJobOut = (out, logRel, byteCap = JOB_OUT_CAP) => {
    let bytes = 0;
    try { bytes = JSON.stringify(out).length; } catch { return out; }
    if (bytes <= byteCap) return out;
    const o = typeof out === "object" && out ? out : {};
    const small = {};
    for (const [k, val] of Object.entries(o)) {
      let n = 0; try { n = JSON.stringify(val).length; } catch { /* */ }
      if (n <= 2000) small[k] = val;
    }
    // A survey names its report.json; its findings are what the caller wants first. Surface the worst few so nobody has to jq the log.
    const top = topFindings(o.report);
    return { truncated: true, bytes, keys: Object.keys(o), ...small, ...(top ? { topFindings: top.rows, findingsTotal: top.total } : {}),
      hint: `full result: ${logRel}; use stdoutRead if present to retrieve versioned producer bytes` };
  };
  const jobMetadata = (j) => ({ jobId: j.id, kind: j.kind, state: j.state, exit: j.exit,
    elapsedMs: (j.ended || Date.now()) - j.started, durable: true });
  function jobCleanupView(job) {
    const capture = managedCaptureCleanup(job);
    const terminal = ["done", "failed", "cancelled"].includes(job.state);
    const lock = terminal && job.durableBrowserLock && captureLockPath ? readLock(captureLockPath()) : null;
    const pending = cleanupPending(job, capture) || (lock?.jobId === job.id && lock.held);
    return { pending, verified: !pending && capture === "clear" && terminal };
  }
  const jobView = (j) => {
    j = reconcileCancellation(j);
    // log is the CLI's stdout, with stderr beside it.
    const logRel = j.log.startsWith(ROOT) ? path.relative(ROOT, j.log) : j.log;
    const errRel = j.err ? (j.err.startsWith(ROOT) ? path.relative(ROOT, j.err) : j.err) : (j.stderr || "");
    const cleanup = jobCleanupView(j);
    return { ...jobMetadata(j), log: logRel, stderr: errRel, argv: j.argv, ...(cleanup.pending && { cleanupPending: true }),
      ...(cleanup.verified && { cleanupVerified: true }) };
  };
  const findJob = (id, summary = false) => findMemoryJob(id) || loadDiskJob(id, summary);
  const jobSummary = (job) => {
    const cleanup = jobCleanupView(job);
    return {
      ok: job.state !== "failed",
      ...jobMetadata(job),
      cleanupPending: cleanup.pending,
      ...(cleanup.verified && { cleanupVerified: true }),
      ...(job[STATUS_NEEDS_DETAIL] ? { state: "unknown", recordedState: job.state, statusNeedsDetail: true } : {}),
      // Legacy captures report cleanup inside the terminal result.
      ...(apexJobNeedsCleanupDetail(job) && !cleanup.verified ? { cleanupNeedsDetail: true } : {}),
    };
  };
  function jobDetail(j, image, detail) {
    const v = jobView(j);
    const logAbs = confined(v.log);
    const links = [];
    let capture;
    if (v.state !== "running" && logAbs) {
      try {
        const evidenceOut = hasJobEvidence(j) ? readJobEvidenceOutput(j) : null;
        const out = evidenceOut ?? (detail === "diagnosis" || isGraphParityRun(j)
          ? readJobEvidenceOutput(j) : ctx.splitOut(fs.readFileSync(logAbs, "utf8")).out);
        if (out != null) {
          const logRel = v.log;
          v.out = capJobOut(out, logRel, detail === "diagnosis" ? JOB_OUT_CAP : JOB_OUT_MCP_CAP);
          if (v.out !== out && ["done", "failed", "cancelled"].includes(v.state) && evidenceLogPath(j)) {
            v.stdoutRead = { jobId: j.id, evidence: { role: "stdout" } };
          }
        }
        if (evidenceOut) {
          const terminal = j.kind === "capture_set" ? captureSetTerminalEvidence(j, evidenceOut) : null;
          for (const role of Object.keys(JOB_EVIDENCE[j.kind])) {
            if (j.kind === "hud_mock" && role === "shot") {
              const cells = Array.isArray(evidenceOut.cells) ? evidenceOut.cells : [];
              for (const cell of cells) {
                const evidence = jobEvidence(j.kind, evidenceOut, role, cell?.id);
                if (!evidence) continue;
                const { name, mimeType, description, size } = evidence;
                links.push({ type: "resource_link", uri: jobEvidenceUri(j.id, role, cell.id), name, mimeType, description, size });
              }
              continue;
            }
            const evidence = j.kind === "capture_set" ? terminal?.report : role === "capture"
              ? singleFrameEvidence(j, evidenceOut) : jobEvidence(j.kind, evidenceOut, role);
            if (!evidence) continue;
            if (role === "capture") v.captureEvidence = evidence.changed ? "changed" : evidence.provenance;
            if (evidence.changed) continue;
            const { name, mimeType, description, size } = evidence;
            links.push({ type: "resource_link", uri: jobEvidenceUri(j.id, role), name, mimeType, description, size });
            if (role === "capture") capture = evidence;
            if (terminal) {
              for (const cell of terminal.cells) {
                if (cell.status !== "verified") continue;
                const image = captureSetPng(j, evidenceOut, cell);
                if (!image || image.changed) continue;
                const { uri, name, mimeType, description, size } = image;
                links.push({ type: "resource_link", uri, name, mimeType, description, size });
              }
            }
          }
        }
      } catch { /* no log or evidence */ }
    }
    if (detail === "diagnosis" || v.state !== "done" || v.out == null) {
      const errAbs = confined(v.stderr);
      const stderr = errAbs ? tail(errAbs, 20) : "";
      const logLines = detail === "diagnosis" ? 30 : 12;
      v.tail = [logAbs ? tail(logAbs, logLines) : "", stderr].filter(Boolean).join("\n--- stderr ---\n");
      if (detail === "diagnosis") v.diagnosis = describeJobDiagnosis(v, stderr);
    } else {
      delete v.tail;
    }
    const result = toolResult({ ok: v.state !== "failed", ...v }, { isError: v.state === "failed" });
    result.content.push(...links);
    if (capture && image !== false) {
      const previewLimit = 512 * 1024;
      if (image === true || capture.size <= previewLimit) {
        result.content.push({ type: "image", data: capture.bytes.toString("base64"), mimeType: "image/png" });
      } else {
        const expected = `${capture.file}.preview.jpg`;
        const preview = evidencePath(expected);
        const bytes = preview === expected ? readEvidenceBytes(preview, previewLimit) : null;
        if (bytes?.[0] === 0xff && bytes?.[1] === 0xd8 &&
            (!capture.sha256 || matchesCaptureFingerprint(bytes, v.out.evidence?.preview))) {
          result.content.push({ type: "image", data: bytes.toString("base64"), mimeType: "image/jpeg" });
        }
      }
    }
    return result;
  }
  function lookupJobEvidence(j, role, cellId) {
    if (!j || !hasJobEvidence(j)) return null;
    if (j.kind === "capture_set") {
      if (cellId === undefined ? role !== "report" : role !== "capture" || !validCaptureCellId(cellId)) return null;
      const terminal = captureSetTerminalEvidence(j);
      if (!terminal) return null;
      if (role === "report") return { ...terminal.report, uri: jobEvidenceUri(j.id, role) };
      const cell = terminal.cells.find((candidate) => candidate.id === cellId && candidate.status === "verified");
      return cell ? captureSetPng(j, terminal.out, cell) : null;
    }
    if (j.kind === "hud_mock" && role === "shot") {
      if (!validHudMockCellId(cellId)) return null;
      const out = readJobEvidenceOutput(j);
      const evidence = jobEvidence(j.kind, out, role, cellId);
      return evidence ? { ...evidence, uri: jobEvidenceUri(j.id, role, cellId) } : null;
    }
    if (cellId !== undefined || !Object.hasOwn(JOB_EVIDENCE[j.kind], role)) return null;
    const out = readJobEvidenceOutput(j);
    const evidence = role === "capture" ? singleFrameEvidence(j, out) : jobEvidence(j.kind, out, role);
    return evidence ? { ...evidence, uri: jobEvidenceUri(j.id, role) } : null;
  }
  function resolveJobEvidence(jobId, role, cellId) {
    if (typeof jobId !== "string" || !validJobId(jobId) || !Object.hasOwn(EVIDENCE_TYPES, role)) return null;
    const found = lookupJobEvidence(findJob(jobId), role, cellId);
    if (!found || found.changed) return null;
    const { file: _file, ...evidence } = found;
    return evidence;
  }
  function captureSetRetry(job) {
    if (job.kind !== "capture_set") return refuse("bad_args", "Retry plans require a capture-set job.", 'Pass the jobId from apex_capture {mode:"capture_set"} or a capture_set background job.');
    const { state, cleanupPending: pending = false, cleanupVerified } = jobView(job);
    const cancelled = state === "cancelled" && !pending && !managedCaptureSet(job) ? readCancellation(job.id)?.cleanup : null;
    const candidates = jobCleanupProcesses(cancelled);
    const recordedRoot = candidates && cancelled.identities?.find(({ pid }) => pid === (job.child?.pid || job.pid));
    const cleanupComplete = cleanupVerified || (cancelled?.complete === true && candidates?.owned.length === 0 &&
      candidates.unknown.length === 0 && compareJobBirth(recordedRoot?.birth, job.birth) === "same");
    let out, originalArgs;
    if (state !== "running" && state !== "starting") {
      try {
        const report = captureSetReportPath(job.argv?.[2]);
        const result = readJobEvidenceOutput(job);
        if (result?.report === report && result.out === path.dirname(report)) {
          out = result;
          originalArgs = JSON.parse(job.argv[3]);
        }
      } catch { /* An older or incomplete job may have no usable recipe. */ }
    }
    const terminal = out ? captureSetTerminalEvidence(job, out) : null;
    // Modern receipts must agree with the canonical file before a retry uses
    // their failed or preserved cells. Older stdout-only jobs use legacy checks.
    const retryPlan = out?.version === 1 && !pending && !terminal
      ? { retry: null, preserved: [], reason: "report-inconsistent" }
      : planCaptureSetRetry(out, { jobState: state, cleanupPending: pending, cleanupComplete: cleanupComplete || undefined, originalArgs });
    if (retryPlan.preserved.length) {
      retryPlan.preserved = retryPlan.preserved.map(({ id }) => {
        const cell = terminal?.cells.find(candidate => candidate.id === id && candidate.status === "verified");
        const image = cell && captureSetPng(job, terminal.out, cell);
        if (!image || image.changed) return { id, evidenceUnavailable: true };
        const version = `sha256:${image.sha256}`;
        return { id, evidence: { jobId: job.id, role: "capture", cellId: id, uri: image.uri,
          pinnedUri: pinnedEvidenceUri(image.uri, version), version } };
      });
    }
    return toolResult({ ok: true, jobId: job.id, kind: job.kind, state, ...(pending && { cleanupPending: true }), retryPlan });
  }
  function readJobEvidence(uri) {
    if (typeof uri !== "string") return null;
    const cellPattern = HUD_MOCK_CELL_ID.source.slice(1, -1);
    const match = new RegExp(`^apex://job-evidence/([a-z0-9_-]{1,80})/([a-z]{1,10})(?:/(${cellPattern}))?(?:\\?version=(sha256:[0-9a-f]{64}))?$`).exec(uri);
    if (!match || match[0] !== uri) return null;
    const [, id, role, cellId, version] = match;
    const evidence = resolveJobEvidence(id, role, cellId);
    if (!evidence) return null;
    if (version !== undefined && version !== (evidence.sha256 ? `sha256:${evidence.sha256}` : evidenceVersion(evidence.bytes))) return null;
    return evidence.text === undefined ? { uri, mimeType: evidence.mimeType, blob: evidence.bytes.toString("base64") }
      : { uri, mimeType: evidence.mimeType, text: evidence.text };
  }
  const cellIdSelects = (job, role, cellId) => (job.kind === "capture_set" && role === "capture" && validCaptureCellId(cellId))
    || (job.kind === "hud_mock" && role === "shot" && validHudMockCellId(cellId));
  function jobEvidencePage(j, { role, cellId, offset = 0, limit = EVIDENCE_PAGE_DEFAULT, version, checkpoint = false }) {
    if (cellId !== undefined && !cellIdSelects(j, role, cellId) ||
        cellId === undefined && role === "capture" && j.kind === "capture_set") {
      return refuse("bad_args", "Cell ids select a capture-set PNG or a hud_mock shot.",
        "Pass role capture with a capture-set cellId, or role shot with a hud_mock cellId.");
    }
    if (version !== undefined && !EVIDENCE_VERSION.test(version)) {
      return refuse("bad_args", "Invalid evidence version.", "Pass the version from a prior page unchanged.");
    }
    if (checkpoint && (role !== "capture" || cellId === undefined || version === undefined)) {
      return refuse("bad_args", "Checkpoint evidence requires a capture cell and its exact version.",
        "Pass the read arguments from the capture progress receipt.");
    }
    if (offset > 0 && version === undefined) {
      return refuse("bad_args", "Evidence offsets above zero need a version.", "Start at offset 0, then pass nextOffset and version.");
    }
    const evidence = checkpoint ? readCheckpointCapture(j, cellId)
      : role === "stdout" ? readStdoutEvidence(j) : lookupJobEvidence(j, role, cellId);
    if (evidence === STDOUT_EVIDENCE_TOO_LARGE) return refuse("job_evidence_too_large", "Job stdout exceeds the 512 KiB evidence limit.",
      "Use the existing local job log to read larger producer output.");
    if (!evidence) return refuse("job_evidence_unavailable", "No verified evidence for this job and role.",
      "Check apex_job_status with just the jobId for completed evidence links.");
    if (evidence.changed) return refuse("job_evidence_changed", "Capture PNG no longer matches its verified receipt.",
      cellId === undefined ? "Capture another frame to obtain new verified evidence." : "Re-capture the cell to obtain new verified evidence.");
    const currentVersion = evidence.sha256 ? `sha256:${evidence.sha256}` : evidenceVersion(evidence.bytes);
    if (version !== undefined && version !== currentVersion) {
      return refuse("job_evidence_changed", "Job evidence changed since the previous page.", "Restart at offset 0 without the previous version.");
    }
    const totalBytes = evidence.bytes.length;
    if (offset > totalBytes) return refuse("bad_args", "Evidence offset exceeds the file size.", "Pass nextOffset from a prior page or an offset within totalBytes.");
    const page = evidence.bytes.subarray(offset, offset + limit);
    const end = offset + page.length;
    return toolResult({ ok: true, jobId: j.id, evidence: { role, ...(checkpoint ? { checkpoint } : { uri: evidence.uri }), name: evidence.name,
      ...(cellId === undefined ? {} : { cellId, ...(Number.isInteger(evidence.width) ? { width: evidence.width, height: evidence.height } : {}) }),
      ...(j.kind === "capture_shot" && { provenance: evidence.provenance }),
      mimeType: evidence.mimeType, encoding: "base64", version: currentVersion, offset, bytes: page.length, totalBytes,
      nextOffset: end < totalBytes ? end : null, data: page.toString("base64") } });
  }
  /** Measured ~4.3 s/cell on SwiftShader for layout-audit geometry (ui_matrix 2026-10-10). */
  const UI_MATRIX_MS_PER_CELL = 4300;
  const UI_GALLERY_MS_PER_CELL = 1500;
  /** Sync estimate from the planned argv (wildcards use catalog-shaped sizes). */
  function estimateLayoutJobMs(kind, argv) {
    if (kind !== "ui_matrix" && kind !== "ui_gallery") return undefined;
    const get = (p) => { const hit = (argv || []).find((a) => typeof a === "string" && a.startsWith(p)); return hit ? hit.slice(p.length) : null; };
    const expand = (pat, fallback) => {
      if (!pat) return fallback;
      return Math.max(1, pat.split(",").filter(Boolean).reduce((n, p) => {
        if (!p.includes("*")) return n + 1;
        if (p.startsWith("ios-")) return n + 6;
        if (p.startsWith("desktop-")) return n + 6;
        return n + 4;
      }, 0));
    };
    const screens = expand(get("--screens="), kind === "ui_gallery" ? 2 : 12);
    const viewports = expand(get("--viewports="), kind === "ui_gallery" ? 2 : 12);
    const scale = get("--scale=");
    const scales = scale ? Math.max(1, scale.split(",").filter(Boolean).length) : 1;
    const cells = screens * viewports * scales;
    const per = kind === "ui_gallery" ? UI_GALLERY_MS_PER_CELL : UI_MATRIX_MS_PER_CELL;
    return { estimateMs: cells * per, cells, screens, viewports, scales };
  }
  function captureSet(args) {
    if (args.requestId !== undefined && !validCaptureRequestId(args.requestId)) return invalidRequestId();
    let plan;
    try { plan = planCaptureSet(args); }
    catch (error) {
      return refuse("bad_args", error.message, "Use unique cell ids, canonical capture inputs, and the fixed 1280x720 profile.");
    }
    const recipe = captureSetRecipe(plan);
    if (args.dryRun) return toolResult({ ok: true, dryRun: true, kind: "capture_set", browser: false, plan, recipe });
    const id = randomUUID();
    const report = captureSetReportPath(id);
    assertSafeOut(report);
    const result = jobStart({ kind: "capture_set", requestId: args.requestId, [CAPTURE_SET_JOB]: { id, args: recipe.args } });
    const body = result.structuredContent ?? bodyOf(result);
    if (body.ok === false || body.mock || body.reused) return result;
    return toolResult({ ...body, report, recipe, requested: plan.cells.length,
      routed: "apex_job_start capture_set", hint: `Poll apex_job_status {jobId, wait:${JOB_STATUS_WAIT_MAX}} for per-cell evidence.` });
  }
  const invalidRequestId = () => refuse("bad_args", "requestId must be 16–96 letters, digits, underscores or hyphens.",
    "Use a random opaque capture request ID.");
  const unavailableRequestReceipt = () => refuse("job_request_receipt_unavailable", "The capture request receipt could not be verified.",
    "Check the durable receipt before submitting another capture.");
  // Old wrappers have no gate receipt. Only a successful exit and evidence from
  // the exact reserved producer can recover their launch.
  function verifiedCaptureRequestLaunch(saved) {
    try {
      const job = JSON.parse(readEvidenceBytes(jobManifestPath(saved.jobId), JOB_SUMMARY_MANIFEST_BYTES));
      if (job?.id !== saved.jobId || job.kind !== saved.kind || job.exitReceipt !== true ||
          !Array.isArray(job.argv) || !job.argv.every(arg => typeof arg === "string")) return false;
      const exit = diskExitReceipt(job);
      if (exit !== 0) return false;
      if (job.kind === "capture_set") {
        const [, script, runId, recipe] = job.argv;
        if (job.argv.length !== 4 || script !== nodeArgv("shot/capture-set.mjs")[1] ||
            saved.report !== captureSetReportPath(runId) ||
            saved.inputDigest !== captureIdentity({ kind: job.kind, inputs: JSON.parse(recipe) })) return false;
        // The sender can disappear before promoting the manifest out of "running".
        // Classify this bounded copy with the real exit receipt before checking evidence.
        recordJobVerdict(job, exit);
        return Boolean(captureSetTerminalEvidence(job));
      }
      const [, script, ...args] = job.argv;
      const [timeout, track, fraction, view, artifact, ...settings] = args;
      if (!artifact || script !== nodeArgv("shot/capture-job.mjs")[1] ||
          saved.inputDigest !== captureIdentity({ kind: job.kind, inputs: [timeout, track, fraction, view, ...settings] })) return false;
      const evidence = singleFrameEvidence(job, readJobEvidenceOutput(job));
      return Boolean(evidence && !evidence.changed);
    } catch { return false; }
  }
  function recoverCaptureRequest(files, expected) {
    try { assertSafeOut(files.dir); } catch { return unavailableRequestReceipt(); }
    const saved = readCaptureRequestReservation(files.reservation);
    if (saved === undefined) return null;
    if (!saved || !validJobId(saved.jobId) || !["capture_set", "capture_shot"].includes(saved.kind) ||
        !saved.jobId.startsWith(`${saved.kind}-`) ||
        (saved.kind === "capture_set" && (typeof saved.report !== "string" ||
          !/^artifacts\/capture-sets\/[a-f0-9-]{36}\/capture-set\.json$/.test(saved.report)))) return unavailableRequestReceipt();
    if (expected && (saved.revision !== expected.revision || saved.inputDigest !== expected.inputDigest)) {
      return refuse("job_request_conflict", "This request ID belongs to a different capture plan or checkout.",
        "Recover the original job with apex_job_status {requestId}, or choose a new ID for a different capture.");
    }
    // An observed gate decision is stronger than the sender's acknowledgement.
    let requestState = readCaptureRequestOutcome(files.gate, saved.jobId);
    if (requestState === "pending") requestState = readCaptureRequestOutcome(files.outcome, saved.jobId);
    if (requestState === "pending" && verifiedCaptureRequestLaunch(saved)) {
      requestState = "launch_committed";
      try { publishJobFileOnce(files.outcome, { jobId: saved.jobId, state: requestState }); }
      catch { /* Proof remains available from the producer even if publication fails. */ }
    }
    const receipt = { jobId: saved.jobId, kind: saved.kind, requestState,
      ...(saved.kind === "capture_set" && { report: saved.report }) };
    if (expected && requestState === "not_started") {
      return toolResult({ ok: false, error: "job_request_not_started", ...receipt,
        message: "The reserved capture did not start. Use a fresh request ID to submit it again." });
    }
    return toolResult({ ok: true, ...receipt, ...(expected && { reused: true }) });
  }
  function captureRequestStatus(args) {
    if (!validCaptureRequestId(args.requestId)) return invalidRequestId();
    if (["jobId", "jobIds", "state", "kind", "offset", "cursor", "limit", "evidence", "detail", "image", "wait", "dryRun"]
      .some((key) => args[key] !== undefined)) {
      return refuse("bad_args", "Request ID lookup is a standalone capture receipt read.",
        "Pass requestId alone, then use the returned jobId for progress or evidence.");
    }
    return recoverCaptureRequest(captureRequestFiles(JOB_DIR, args.requestId)) ??
      toolResult({ ok: true, requestState: "not_found" });
  }
  function jobStart(args) {
    const kind = String(args.kind || "");
    if (args.requestId !== undefined) {
      if (!validCaptureRequestId(args.requestId)) return invalidRequestId();
      if (kind !== "capture_shot" && kind !== "capture_set") {
        return refuse("bad_args", "requestId is only supported for capture starts.", 'Use requestId with apex_capture {mode:"capture_set"|"capture_shot"} or matching background jobs.');
      }
    }
    let plan;
    try { plan = jobPlan(kind, args); } catch (e) { if (e.refuse) return e.refuse; throw e; }
    const browser = apexJobUsesBrowser(kind);
    const durableBrowserLock = kind === "shot_survey" && Boolean(captureLockPath);
    if (browser !== (plan.browser !== false)) {
      return refuse("job_browser_policy_mismatch", `Job plan and gateway admission disagree for ${kind}.`, "Check the Apex job browser policy before retrying.");
    }
    const est = estimateLayoutJobMs(kind, plan.argv);
    if (args.dryRun) {
      return toolResult({ ok: true, dryRun: true, kind, argv: plan.argv, env: plan.env, browser, ...(est || {}) });
    }
    if (mockMode()) return toolResult({ ok: true, mock: true, kind, argv: plan.argv, env: plan.env, ...(est || {}) });
    let requestFiles, requestPlan;
    if (args.requestId !== undefined) {
      const revision = (ctx.captureRequestRevision ?? captureRequestRevision)(ROOT);
      if (!revision) return refuse("job_request_revision_unavailable", "The capture checkout revision could not be read.",
        "Retry in a Git checkout with a valid HEAD.");
      requestFiles = captureRequestFiles(JOB_DIR, args.requestId);
      requestPlan = { revision, inputDigest: captureIdentity({ kind, inputs: plan.requestInputs }) };
      const recovered = recoverCaptureRequest(requestFiles, requestPlan);
      if (recovered) return recovered;
    }
    let admission;
    try { admission = takeAdmission(); }
    catch (e) { return refuse("job_spawn_failed", String(e.message || e), "Check the job artifact directory, then retry."); }
    if (!admission) return (requestFiles && recoverCaptureRequest(requestFiles, requestPlan)) ??
      refuse("jobs_busy", "another owner is admitting a job", "Retry after that short admission finishes.");
    let browserLocked = false;
    let id, log, err, manifestFd, logFd, errFd, child, started, captureLease;
    let requestReserved = false;
    const ownedFiles = [];
    const cleanupPrelaunch = () => {
      for (const fd of [manifestFd, logFd, errFd]) if (fd != null) try { fs.closeSync(fd); } catch { /* */ }
      manifestFd = logFd = errFd = undefined;
      for (const file of ownedFiles) try { fs.rmSync(file, { force: true }); } catch { /* retry before releasing failed admission */ }
      if (browserLocked) { browserLocked = false; releaseLock(); }
    };
    const requestOutcome = (state) => {
      if (!requestReserved) return undefined;
      try { publishJobFileOnce(requestFiles.outcome, { jobId: id, state }); }
      catch { /* The immutable reservation remains usable even when outcome publication is uncertain. */ }
      return readCaptureRequestOutcome(requestFiles.outcome, id);
    };
    const startFailed = (message, fix) => {
      if (!requestReserved) return refuse("job_spawn_failed", message, fix);
      const requestState = requestOutcome("not_started");
      return toolResult({ ok: false, error: "job_spawn_failed", jobId: id, kind, requestState,
        message: "The launch gate was not sent.",
        fix: requestState === "not_started" ? "Use a fresh request ID to submit again." : "Check apex_job_status {requestId} for the durable receipt." });
    };
    const spawnFailed = (e) => {
      cleanupPrelaunch();
      return startFailed(requestFiles ? "The capture launch gate was not sent." : String(e.message || e),
        "Check the job executable and artifact directory, then retry.");
    };
    try {
      if (requestFiles) {
        const recovered = recoverCaptureRequest(requestFiles, requestPlan);
        if (recovered) return recovered;
      }
      const diskRunning = listDiskJobs().filter((j) => jobActive(j) && !jobs.has(j.id));
      const memRunning = listMemoryJobs().filter(jobActive);
      if (memRunning.length + diskRunning.length >= 2) {
        // Name them: "2 jobs already running" sent the caller to a second tool call just to learn which, and for how long.
        const who = [...memRunning, ...diskRunning].map((j) => `${j.id} (${j.kind}, ${Math.round((Date.now() - (j.started || Date.now())) / 1000)}s)`).join(", ");
        return refuse("jobs_busy", `${memRunning.length + diskRunning.length} jobs already running: ${who}`, "At most 2 run at once. apex_job_status {jobId} to watch one; apex_job_cancel {jobId} to free a slot.");
      }
      if (browser) { const took = acquireLock(`apex_job:${kind}`); if (took) return took; browserLocked = true; }
      fs.mkdirSync(JOB_DIR, { recursive: true });
      for (let attempt = 0; attempt < 8; attempt++) {
        id = `${kind}-${Date.now().toString(36)}-${process.pid}-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
        log = path.join(JOB_DIR, `${id}.log`); err = path.join(JOB_DIR, `${id}.err`);
        const created = [];
        try {
          manifestFd = fs.openSync(jobManifestPath(id), "wx"); created.push(jobManifestPath(id));
          logFd = fs.openSync(log, "wx"); created.push(log);
          errFd = fs.openSync(err, "wx"); created.push(err);
          ownedFiles.push(...created);
          break;
        } catch (e) {
          for (const fd of [manifestFd, logFd, errFd]) if (fd != null) try { fs.closeSync(fd); } catch { /* */ }
          for (const file of created) try { fs.rmSync(file); } catch { /* */ }
          manifestFd = logFd = errFd = undefined;
          if (e.code !== "EEXIST" || attempt === 7) throw e;
        }
      }
      started = Date.now();
      fs.writeFileSync(manifestFd, JSON.stringify({ id, kind, state: "starting", exit: null, pid: null,
        owner: { pid: process.pid, birth: processBirth(process.pid) }, exitReceipt: true, browser, started, ended: null,
        argv: plan.argv, log: path.relative(ROOT, log), stderr: path.relative(ROOT, err) }));
      fs.closeSync(manifestFd); manifestFd = undefined;
      if (requestFiles) {
        fs.mkdirSync(requestFiles.dir, { recursive: true, mode: 0o700 });
        const receipt = { version: 1, jobId: id, kind, ...requestPlan, ...(plan.report && { report: plan.report }) };
        if (!publishJobFileOnce(requestFiles.reservation, receipt)) {
          cleanupPrelaunch();
          return recoverCaptureRequest(requestFiles, requestPlan) ?? unavailableRequestReceipt();
        }
        requestReserved = true;
      }
    } catch (e) { return spawnFailed(e); }
    finally {
      try { admission(); }
      catch (e) { failedAdmissionRelease = () => { cleanupPrelaunch(); admission(); }; return spawnFailed(e); }
    }
    try {
      const env = { ...process.env, ...plan.env };
      if ((kind === "capture_shot" || kind === "capture_set") && captureLockPath) {
        captureLease = prepareCaptureBrowserLease(captureLockPath(), id);
        if (!captureLease) throw new Error("could not prepare the owned capture browser lease");
        env.APEX_CAPTURE_LEASE_FILE = captureLease.file;
        env.APEX_CAPTURE_LEASE_ID = captureLease.id;
        env.APEX_CAPTURE_LEASE_TOKEN = captureLease.token;
      }
      const exitFile = jobExitPath(id);
      const script = [
        'record_gate() { if [ -n "$APEX_JOB_REQUEST_GATE" ]; then (' +
          'receipt=$(mktemp "$APEX_JOB_REQUEST_GATE.tmp.XXXXXXXX") || exit; ' +
          `printf '{"jobId":"%s","state":"%s"}\\n' "$APEX_JOB_REQUEST_GATE_ID" "$1" > "$receipt" && ln "$receipt" "$APEX_JOB_REQUEST_GATE"; ` +
          'rm -f "$receipt"); fi; }',
        'if read -r gate && [ "$gate" = go ] && [ ! -e "$APEX_JOB_CANCEL_FILE" ]; then record_gate launch_committed; "$@"; c=$?',
        'else record_gate not_started; if [ -n "$APEX_JOB_GATE_MANIFEST" ] && [ -f "$APEX_JOB_GATE_MANIFEST" ]; then ' +
          'if [ -n "$APEX_CAPTURE_SET_GATE_REPORT" ]; then "$1" "$2" --gate-aborted; fi; c=125; else exit 125; fi; fi',
        'receipt=$(mktemp "$APEX_JOB_EXIT_FILE.tmp.XXXXXXXX") && { printf %s "$c" > "$receipt" && mv -f "$receipt" "$APEX_JOB_EXIT_FILE" || rm -f "$receipt"; }',
        'exit "$c"',
      ].join("; ");
      child = spawnJob("/bin/sh", ["-c", script, "sh", ...plan.argv],
        { cwd: ROOT, detached: true, env: { ...env, APEX_JOB_EXIT_FILE: exitFile, APEX_JOB_CANCEL_FILE: jobCancelPath(id),
          APEX_JOB_REQUEST_GATE: requestReserved ? requestFiles.gate : "", APEX_JOB_REQUEST_GATE_ID: id,
          APEX_JOB_GATE_MANIFEST: durableBrowserLock || (kind === "capture_set" && captureLease) ? jobManifestPath(id) : "",
          APEX_CAPTURE_SET_GATE_REPORT: kind === "capture_set" && captureLease ? "1" : "" },
          stdio: ["pipe", logFd, errFd] });
    } catch (e) { return spawnFailed(e); }
    // sh records the child's real exit code beside the log: a one-shot `call` parent dies before the exit handler below
    // runs, and refreshDiskJob would otherwise have to guess the verdict from the log's last line.
    fs.closeSync(logFd); fs.closeSync(errFd); logFd = errFd = undefined;
    try { child.unref(); } catch { /* */ }
    // The launch identity: cancel signals this PID only while its start time still matches.
    const birth = processBirth(child.pid);
    const j = { id, kind, argv: plan.argv, browser, child, pid: child.pid, birth, exitReceipt: true, state: "running", exit: null, started, ended: null, log, err,
      durableBrowserLock, ...(captureLease && { captureLeaseToken: captureLease.token }) };
    jobs.set(id, j);
    // The wrapper waits on stdin until running publication succeeds. If the
    // owner dies in the spawn/publication window, EOF prevents any workload.
    let published = writeJobManifest(j);
    if (published && captureLease) {
      try { published = bindCaptureLease(captureLease, j.pid, birth); }
      catch (error) { logLine(`capture lease publication failed: ${error.message}`); published = false; }
    }
    if (published && durableBrowserLock) {
      try {
        published = bindDurableBrowserJobLock(captureLockPath(), { id, kind, pid: j.pid, birth,
          exitFile: jobExitPath(id), cancelFile: jobCancelPath(id) });
      } catch (error) { logLine(`durable browser lock publication failed: ${error.message}`); published = false; }
    }
    if (!published) {
      jobs.delete(id);
      cleanupPrelaunch(); // the manifest, .log and .err this start created, then the browser lock (#8563 row 3)
      child.stdin?.on("error", () => {}); child.stdin?.end();
      child.on("error", () => {});
      return startFailed("could not publish running job", "Check the job artifact directory, then retry.");
    }
    child.on("exit", (code, sig) => {
      if (finishJobRetirement(id)) return;
      j.ended = Date.now();
      j.exit = code ?? sig;
      reconcileCancellation(j);
      if (j.state === "running") recordJobVerdict(j, code);
      writeJobManifest(j);
      // Cross-owner cancellation releases only after durable cleanup completes.
      releaseJobLock(j);
      pollJobStatusWaits(id);
    });
    child.on("error", (e) => {
      if (finishJobRetirement(id)) return;
      j.state = "failed"; j.exit = String(e.message); j.ended = Date.now();
      reconcileCancellation(j);
      writeJobManifest(j);
      releaseJobLock(j);
      pollJobStatusWaits(id);
    });
    child.stdin?.on("error", () => {});
    const launch = j.state === "running" && Boolean(child.stdin);
    child.stdin?.end(launch ? "go\n" : undefined);
    if (requestReserved && !launch) return startFailed();
    const requestState = requestOutcome("launch_committed");
    return toolResult({
      ok: true, ...jobView(j),
      ...(requestState && { requestState }),
      hint: "apex_job_status {jobId} for progress (works across call processes via disk manifest); result in out when done.",
    });
  }
  const jobStartTime = (j) => Number.isSafeInteger(j.started) && j.started > 0 ? j.started : 0;
  const compareJobHistory = (a, b) => jobStartTime(b) - jobStartTime(a) || a.id.localeCompare(b.id, "en");
  const cursorFilters = (args) => [args.state ?? null, args.kind ?? null];
  const encodeJobCursor = (job, args) => Buffer.from(JSON.stringify([jobStartTime(job), job.id, ...cursorFilters(args)])).toString("base64url");
  const decodeJobCursor = (encoded, args) => {
    try {
      const bytes = Buffer.from(encoded, "base64url");
      if (bytes.toString("base64url") !== encoded) return null;
      const tuple = JSON.parse(bytes.toString("utf8"));
      if (!Array.isArray(tuple) || tuple.length !== 4) return null;
      const [started, id, state, kind] = tuple;
      const [needState, needKind] = cursorFilters(args);
      if (!Number.isSafeInteger(started) || started < 0 || typeof id !== "string" || !validJobId(id) || state !== needState || kind !== needKind) return null;
      return { started, id };
    } catch { return null; }
  };
  function jobStatusBatch(args) {
    const ids = args.jobIds;
    if (args.detail !== "summary" || !Array.isArray(ids) || ids.length < 1 || ids.length > JOB_STATUS_BATCH_MAX ||
        new Set(ids).size !== ids.length || ["jobId", "state", "kind", "offset", "cursor", "limit", "image", "evidence", "wait"]
          .some((key) => args[key] !== undefined)) {
      return refuse("bad_args", "Batch status requires distinct jobIds and detail: summary.",
        "Pass only jobIds and detail: summary for batch status.");
    }
    return toolResult({ ok: true, jobs: Array.from(ids, (id) => {
      if (typeof id !== "string" || id.length > 80 || !validJobId(id)) {
        return { jobId: typeof id === "string" ? id.slice(0, 80) : null, ok: false, error: "bad_args" };
      }
      const job = findJob(id, true);
      return job ? jobSummary(job) : { jobId: id, ok: false, error: "unknown_job" };
    }) });
  }
  function jobStatus(args) {
    if (!args.jobId) {
      const cursor = args.cursor === undefined ? undefined : decodeJobCursor(args.cursor, args);
      if (cursor === null) return refuse("bad_args", "Invalid job history cursor or filters.", "Pass nextCursor from the previous page with the same state and kind.");
      if (cursor && args.offset !== undefined) return refuse("bad_args", "Choose cursor or offset for job history.", "Pass cursor to continue a page or offset to jump to a position.");
      const merged = new Map(listDiskJobs(true).map((j) => [j.id, j]));
      for (const j of listMemoryJobs()) merged.set(j.id, j);
      const all = [...merged.values()]
        .filter((j) => (!args.state || j.state === args.state) && (!args.kind || j.kind === args.kind))
        .sort(compareJobHistory);
      const limit = args.limit ?? 20;
      let offset = args.offset ?? 0;
      if (cursor) {
        const firstAfter = all.findIndex((j) => compareJobHistory(j, cursor) > 0);
        offset = firstAfter < 0 ? all.length : firstAfter;
      }
      const page = all.slice(offset, offset + limit);
      const end = offset + page.length;
      const hasMore = end < all.length;
      return toolResult({ ok: true, jobs: page.map((j) => jobView(j)), total: all.length, offset, limit, count: page.length,
        nextOffset: hasMore ? end : null, nextCursor: hasMore ? encodeJobCursor(page.at(-1), args) : null,
        ...(hasMore ? { hint: `${all.length - end} older job(s) not shown; pass nextCursor as cursor with the same filters, or use nextOffset.` } : {}) });
    }
    const id = String(args.jobId);
    if (!validJobId(id)) return badJobId(id);
    const summary = args.detail === "summary";
    const j = findJob(id, summary || args.detail === "evidence_index" || args.detail === "capture_progress" || args.evidence?.checkpoint === true);
    if (!j) return refuse("unknown_job", `no job ${id}`, "apex_job_status {} lists in-memory and disk manifests under artifacts/logs/apex-jobs/.");
    if (summary) return toolResult(jobSummary(j), { isError: j.state === "failed" });
    if (args.detail === "retry") return captureSetRetry(j);
    if (args.detail === "evidence_index") return captureSetEvidenceIndex(j);
    if (args.detail === "capture_progress") return captureSetProgress(j);
    const image = args.image ?? (args.detail === "diagnosis" ? false : undefined);
    return args.evidence === undefined ? jobDetail(j, image, args.detail) : jobEvidencePage(j, args.evidence);
  }
  /** `wait` (seconds, 1 through JOB_STATUS_WAIT_MAX): hold the call until the job and its cleanup settle or the cap expires.
   *  A longer ask is clamped to that cap and returns with waitedS / stillRunning instead of blocking until the host times out.
   *  The published schema maximum is the same cap. */
  function jobStatusWait(args, signal) {
    if (args.requestId !== undefined) return captureRequestStatus(args);
    if (args.jobIds !== undefined) return jobStatusBatch(args);
    if (args.evidence !== undefined && (!args.jobId || ["wait", "state", "kind", "offset", "cursor", "limit", "detail"].some((key) => args[key] !== undefined))) {
      return refuse("bad_args", "Evidence requires jobId and its own paging options.", "Pass jobId and evidence only, with offset and limit inside evidence.");
    }
    if (args.detail !== undefined && !args.jobId) return refuse("bad_args", "Job detail requires jobId.", "Pass the job ID and the requested detail.");
    if (["summary", "evidence_index", "capture_progress"].includes(args.detail) &&
        ["state", "kind", "offset", "cursor", "limit", "image"].some((key) => args[key] !== undefined)) {
      const name = { summary: "Job summary", evidence_index: "The evidence index", capture_progress: "Capture progress" }[args.detail];
      return refuse("bad_args", `${name} has no history or image options.`, `Pass a job ID, detail: ${args.detail}, and optionally wait.`);
    }
    if (args.jobId && (args.kind !== undefined || args.offset !== undefined || args.cursor !== undefined)) {
      return refuse("bad_args", "kind, offset and cursor apply only to job lists.", "Omit jobId for history or omit the list options to check one job.");
    }
    const wait = Math.min(Math.max(Number(args.wait) || 0, 0), JOB_STATUS_WAIT_MAX);
    if (!wait || !args.jobId || !validJobId(args.jobId)) return jobStatus(args);   // synchronous, as before: only a wait returns a promise
    return waitForJob(args, wait, signal);
  }
  const jobStatusWatchers = new Map();
  let jobStatusWaiterCount = 0;
  const jobWaitPending = (state, hasPendingCleanup) => state === "starting" || state === "running" || hasPendingCleanup();
  function pollJobStatusWaits(id) {
    const watcher = jobStatusWatchers.get(id);
    if (!watcher) return;
    try {
      let job = findJob(id, true);
      if (!job) {
        // A large legacy manifest may only work in full status. Its summary
        // callers still get the same immediate response as a summary read.
        for (const waiter of watcher.waiters) if (waiter.summary) waiter.finish();
        if (!watcher.waiters.size) return;
        job = findJob(id);
      }
      // Advisory summary states already mean an owner is gone. Full callers
      // recover the old verdict when formatting their final status reply.
      if (!job || job[STATUS_NEEDS_DETAIL] ||
          !jobWaitPending(job.state, () => jobCleanupView(job).pending)) {
        for (const waiter of watcher.waiters) waiter.finish();
      }
    } catch (error) {
      for (const waiter of watcher.waiters) waiter.finish(error);
    }
  }
  const waitCancelled = () => refuse("cancelled", "Stopped waiting for the job.",
    "Call apex_job_status with the same jobId to check its progress.");
  async function waitForJob(args, wait, signal) {
    const t0 = performance.now();
    if (signal?.aborted) return waitCancelled();
    const id = String(args.jobId);
    const existing = jobStatusWatchers.get(id);
    if (jobStatusWaiterCount >= JOB_STATUS_MAX_WAITERS || existing?.waiters.size >= JOB_STATUS_MAX_WAITERS_PER_JOB) {
      return refuse("job_status_wait_busy", "Too many active job status waits.",
        "Call apex_job_status without wait for an immediate snapshot.");
    }
    const watcher = existing ?? { waiters: new Set() };
    if (!existing) jobStatusWatchers.set(id, watcher);
    await new Promise((resolve, reject) => {
      const waiter = { summary: ["summary", "evidence_index", "capture_progress"].includes(args.detail), finish };
      const stop = () => finish();
      const timeout = setTimeout(stop, wait * 1000);
      function finish(error) {
        if (!watcher.waiters.delete(waiter)) return;
        jobStatusWaiterCount--;
        clearTimeout(timeout);
        signal?.removeEventListener("abort", stop);
        if (!watcher.waiters.size) {
          clearInterval(watcher.poll);
          jobStatusWatchers.delete(id);
        }
        if (error) reject(error);
        else resolve();
      }
      watcher.waiters.add(waiter);
      jobStatusWaiterCount++;
      signal?.addEventListener("abort", stop, { once: true });
      if (!existing) {
        pollJobStatusWaits(id);
        if (watcher.waiters.size) watcher.poll = setInterval(() => pollJobStatusWaits(id), JOB_STATUS_POLL_MS);
      }
    });
    if (signal?.aborted) return waitCancelled();
    const { wait: _w, ...rest } = args;
    const r = jobStatus(rest);
    try {
      const b = { ...(r.structuredContent ?? bodyOf(r)) };
      b.waitedS = Math.round((performance.now() - t0) / 1000);
      if (jobWaitPending(b.state, () => b.cleanupPending)) b.stillRunning = true;
      r.content[0].text = JSON.stringify(b);
      if (r.structuredContent) r.structuredContent = b;
    } catch { /* leave the reply as it is */ }
    return r;
  }
  function jobCancel(args, signal) {
    signal?.throwIfAborted();
    const id = String(args.jobId || "");
    if (!validJobId(id)) return badJobId(id);
    let j = findMemoryJob(id);
    if (!j) {
      const disk = finishJobRetirement(id) ? null : refreshDiskJob(readJobManifest(id));
      if (!disk || retireExpiredJob(disk)) return refuse("unknown_job", `no job ${id}`, "apex_job_status {} lists them.");
      j = { ...disk, child: { pid: disk.pid }, log: path.join(ROOT, String(disk.log)),
        err: path.join(ROOT, String(disk.stderr || String(disk.log).replace(/\.log$/, ".err"))) };
    }
    reconcileCancellation(j);
    if (args.dryRun || mockMode()) {
      const root = j.child?.pid || j.pid;
      const canCancel = j.state === "cancelled" || (j.state === "running" &&
        alive(root) && compareJobBirth(j.birth, processBirth(root)) === "same");
      return toolResult({ ok: true, dryRun: !!args.dryRun, mock: mockMode() || undefined, jobId: j.id,
        state: jobView(j).state, wouldCancel: canCancel && jobActive(j) });
    }
    // A starting reservation belongs to its publisher. It has no launched
    // PID yet, so an empty cancellation snapshot could release it falsely.
    if (j.state === "starting") {
      return refuse("job_starting", `job ${id} has not published its launch identity`, "Retry once apex_job_status reports a running job.");
    }
    const active = cancellations.get(id);
    if (active) return active;
    // Once requested, durable cleanup outlives cancellation of this RPC.
    const pending = Promise.resolve().then(() => cancelJob(j)).finally(() => cancellations.delete(id));
    cancellations.set(id, pending);
    return pending;
  }
  async function cancelJob(j) {
    let survivors;
    if (finishJobRetirement(j.id)) return refuse("unknown_job", `no job ${j.id}`, "The job has expired.");
    reconcileCancellation(j);
    if (jobActive(j)) {
      // Snapshot before signalling: descendants can be reparented as soon as
      // the root exits. Keep the snapshot durable if this canceller dies.
      // Signal the root's tree only while the root is provably the process jobStart launched (birth recorded
      // at launch). An unproven root with no earlier cleanup record is refused; a reused PID is never signalled.
      const prior = readCancellation(j.id);
      const unknownCleanup = () => refuse("job_cleanup_unknown", `job ${j.id} has no readable cleanup snapshot; nothing was signalled`,
        "Inspect the durable cancellation marker and its process identities before retrying.");
      if (prior === undefined || (prior === null && j.state === "cancelled")) return unknownCleanup();
      if (prior === null) {
        const rootPid = j.child?.pid || j.pid;
        const identityUnknown = () => refuse("job_identity_unknown",
          `job ${j.id} has no launch identity matching pid ${rootPid}; nothing was signalled`,
          "Check the process by hand (ps) before stopping it; jobs started by this server record their identity.");
        if (!alive(rootPid) || compareJobBirth(j.birth, processBirth(rootPid)) !== "same") return identityUnknown();
        let tree;
        try { tree = processTree(rootPid, { strict: true }); }
        catch {
          return refuse("job_cleanup_unverified", `could not read the owned process tree for ${j.id}`,
            "Retry once the process table is available.");
        }
        const identities = tree.map((pid) => ({ pid, birth: processBirth(pid) }));
        if (identities[0]?.pid !== rootPid || compareJobBirth(j.birth, identities[0]?.birth) !== "same") return identityUnknown();
        const marker = { state: "cancelled", ended: Date.now(), exit: j.exit ?? null, cleanup: { pids: tree, identities, complete: false } };
        // First canceller wins; a peer canceller reads the complete marker or none (#5695).
        publishJobFileOnce(jobCancelPath(j.id), marker);
      }
      reconcileCancellation(j);
      const cancellation = readCancellation(j.id);
      const cleanup = cancellation?.cleanup;
      if (managedCaptureSet(j)) {
        // Let the coordinator stop its current cell and confirm teardown. An
        // outer snapshot can miss children that fork or detach during it.
        const deadline = performance.now() + 20000;
        while (performance.now() < deadline) {
          const proof = managedCaptureCleanup(j);
          if (proof === "clear" || (proof === "unverified" && !alive(j.pid))) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      const candidates = jobCleanupProcesses(cleanup);
      if (!candidates) return unknownCleanup();
      const { owned, unknown } = candidates;
      if (j.kind === "capture_shot" && j.captureLeaseToken && captureLockPath && cleanup.identities?.length && unknown.length === 0) {
        const lease = { id: j.id, token: j.captureLeaseToken, file: path.resolve(captureLockPath()) };
        // A concurrent worker receipt remains independent. Never certify
        // unknown identities or reparented children using an empty snapshot.
        try { recordCaptureBrowserCleanup(lease, "cancel", { state: "tracked", identities: cleanup.identities }); }
        catch (error) { log(`capture cancellation receipt failed: ${error.message}`); }
      }
      if (cleanup.complete === true) survivors = 0;
      else {
        const left = owned.length ? await killJobTree(owned) : { survivors: [] };
        if (finishJobRetirement(j.id)) return refuse("unknown_job", `no job ${j.id}`, "The job has expired.");
        survivors = new Set([...left.survivors, ...unknown]).size;
        // Incomplete attempts leave the original snapshot intact. In particular,
        // a delayed canceller cannot undo another owner's durable completion.
        if (survivors === 0) publishJobManifest(jobCancelPath(j.id), { ...cancellation, cleanup: { ...cleanup, complete: true, survivors: [] } });
      }
      j.ended = Date.now();
      writeJobManifest(j);
      if (survivors === 0) releaseJobLock(j);
    } else if (j.state === "cancelled") survivors = 0;
    const view = jobView(j);
    // Zero tracked survivors does not verify a managed browser lease.
    const cleanupUnverified = apexJobUsesBrowser(j.kind) && view.cleanupPending;
    return toolResult({ ok: !cleanupUnverified && (survivors == null || survivors === 0), ...view, survivors,
      ...(cleanupUnverified && { error: "job_cleanup_unverified" }) });
  }
  process.on("exit", () => {
    // Durable jobs outlive one-shot `call`; only the long-lived serve process reaps them.
    if (!callCli) {
      for (const j of jobs.values()) {
        if (hasJobRetirement(j.id) || !jobActive(reconcileCancellation(j))) continue;
        const cancelled = readCancellation(j.id);
        if (cancelled !== null || j.state === "cancelled") {
          for (const pid of jobCleanupProcesses(cancelled?.cleanup)?.owned || []) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
        } else if (!managedCaptureSet(j) || (alive(j.pid) && compareJobBirth(j.birth, processBirth(j.pid)) === "same")) {
          try { process.kill(-j.child.pid, "SIGKILL"); } catch { /* gone */ }
        }
      }
    }
    if (sess) { try { process.kill(-sess.child.pid, "SIGKILL"); } catch { /* gone */ } }
  });

  // ── apex_ui_fit / apex_ui_shot: one screen × viewport ─────────────────────
  // The real catalogs (tools/ui/menu-screens.mjs): an id the audit does not know used to come back ok:true with out:null.
  let uiCatalogP = null;
  const uiCatalog = () => (uiCatalogP ||= import("../ui/menu-screens.mjs")
    .then((m) => ({ screens: m.listScreenIds(), viewports: m.VIEWPORTS.map((v) => v[0]) }))
    .catch(() => null));   // a catalog that will not load must not block the tool: fall back to the shape check alone
  const unknownId = (kind, id, ids) => {
    const dist = (a, b) => {   // Levenshtein, small strings
      const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
      for (let j = 1; j <= b.length; j++) d[0][j] = j;
      for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      return d[a.length][b.length];
    };
    const best = ids.map((x) => [x, dist(id, x)]).sort((p, q) => p[1] - q[1])[0];
    const near = ids.find((x) => x.startsWith(id)) || (best && best[1] <= 2 ? best[0] : null);
    return refuse("bad_args", `unknown ${kind} ${id}`, `${near ? `Did you mean ${near}? ` : ""}Valid ${kind}s: ${ids.join(", ")}.`);
  };
  const uiArgs = async (a) => {
    const screen = String(a.screen || "");
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(screen)) throw Object.assign(new Error("screen"), { refuse: refuse("bad_args", "screen must be a layout-audit screen id", "`node tools/ui/layout-audit.mjs --list` prints them (title, select, garage, settings, …).") });
    const viewport = String(a.viewport || "ios-iphone-landscape");
    if (!/^[a-z0-9-]{3,60}$/.test(viewport)) throw Object.assign(new Error("viewport"), { refuse: refuse("bad_args", "viewport must be a layout-audit viewport id", "e.g. ios-iphone-landscape, desktop-1440x900.") });
    const cat = await uiCatalog();
    if (cat && !cat.screens.includes(screen)) throw Object.assign(new Error("screen"), { refuse: unknownId("screen", screen, cat.screens) });
    if (cat && !cat.viewports.includes(viewport)) throw Object.assign(new Error("viewport"), { refuse: unknownId("viewport", viewport, cat.viewports) });
    return { screen, viewport };
  };
  async function uiFit(args, { signal }) {
    let u; try { u = await uiArgs(args); } catch (e) { return e.refuse; }
    const scale = args.scale == null ? null : Number(args.scale);
    if (scale != null && !(scale >= 40 && scale <= 200)) return refuse("bad_args", "scale must be 40..200 (%)", "Interface size, e.g. 100 or 130.");
    // --json prints THIS run's rows on stdout (splitOut); audit.json is merged history and
    // may keep a stale cell when --scale= retags the viewport (ios-iphone-landscape@130).
    const argv = nodeArgv("ui/layout-audit.mjs", `--screens=${u.screen}`, `--viewports=${u.viewport}`, "--jobs=1", "--json",
      ...(scale != null ? [`--scale=${scale}`] : []));
    if (args.dryRun) return toolResult({ ok: true, dryRun: true, argv });
    if (mockMode()) return toolResult({ ok: true, mock: true, argv });
    if (signal?.aborted) return refuse("cancelled", "UI fit was cancelled before launch.", "Retry with a new request when ready.");
    const took = acquireLock("apex_ui_fit"); if (took) return took;
    try {
      const r = await runSpawn(argv, { timeoutMs: 180000, signal });
      const b = bodyOf(r);
      if (b.error || b.ok === false) return r;
      const vpKey = u.viewport + scaleTag(scale);
      const rows = Array.isArray(b.out?.rows) ? b.out.rows : [];
      // The tag records the request. The slider readback snaps to quarter points
      // and the HUD floors at 70% (js/ui/scale.js).
      const snapped = Math.round(scale * 4) / 4;
      const scaleMatches = (x) => scale == null
        || (x.scaleApplied?.ui === snapped && x.scaleApplied?.hud === Math.max(70, snapped));
      const row = rows.find((x) => x?.screen === u.screen && x.viewport === vpKey)
        // Device defaults are not always 100%. An untagged 100% alias must
        // positively identify the applied scales in this run's measurement.
        ?? (scale === 100 ? rows.find((x) => x?.screen === u.screen && x.viewport === u.viewport
          && scaleMatches(x)) : undefined);
      if (row?.skipped) return rewrap(r, { ok: false, error: "measurement_skipped",
        message: `layout-audit skipped ${u.screen} x ${vpKey}: ${row.skipped}`, out: { ...row, clean: false } });
      if (!row || b.out.ok !== true || !scaleMatches(row)
        || typeof row.rootPresent !== "boolean" || typeof row.docOverflowX !== "boolean") {
        return rewrap(r, { ok: false, error: "no_result", message: `layout-audit produced no measured row for ${u.screen} x ${vpKey}`,
          fix: "Inspect the audit diagnostics or use apex_ui_shot for a raw capture.", out: null });
      }
      const problems = findingKinds(row);
      const { uiFitDprFromRow } = await import("../ui/layout-audit.mjs");
      const dpr = uiFitDprFromRow(row);
      return rewrap(r, { stdout: '', out: { ...row, problems, clean: problems.length === 0, ...(dpr ? { dpr } : {}) } });
    } finally { releaseLock(); }
  }
  async function uiShot(args, { signal }) {
    let u; try { u = await uiArgs(args); } catch (e) { return e.refuse; }
    const outDir = path.join(ROOT, "artifacts", "ui-shots");
    const argv = nodeArgv("ui/layout-audit.mjs", `--screen=${u.screen}`, `--viewport=${u.viewport}`, `--out=${outDir}`, "--force");
    if (args.dryRun) return toolResult({ ok: true, dryRun: true, argv });
    if (mockMode()) return toolResult({ ok: true, mock: true, argv });
    if (signal?.aborted) return refuse("cancelled", "UI shot was cancelled before launch.", "Retry with a new request when ready.");
    const took = acquireLock("apex_ui_shot"); if (took) return took;
    try {
      const r = await runSpawn(argv, { timeoutMs: 180000, signal });
      const b = bodyOf(r);
      const png = b.out && b.out.shot ? path.join(outDir, b.out.shot) : null;
      let dom = null;
      try { if (b.out && b.out.dom) dom = JSON.parse(fs.readFileSync(path.join(outDir, b.out.dom), "utf8")); } catch { /* png only */ }
      return withImage(rewrap(r, { out: b.out && { ...b.out, png, dom } }), png, args.image);
    } finally { releaseLock(); }
  }

  return {
    thumbBlock,
    readJobEvidence,
    resolveJobEvidence,
    sessionInfo,
    /** Server shutdown: close the track session (it holds the browser lock); resolves once its tree is gone. */
    closeAll(reason) {
      const s = sess;
      return sessClose(reason) ? s.closing : Promise.resolve(null);
    },
    /** The running browser job, in memory or on disk. A one-shot `call` records its own short-lived pid as the lock
     *  owner, so the lock reads stale while the job's browser runs; occupancyRefuse asks this too. */
    /** Test seam (#11517 m5): manifest parses on the occupancy path since this server started. */
    diskJobStats: () => ({ manifestParses, cached: manifestCache.size }),
    runningBrowserJob() {
      for (const j of listMemoryJobs()) if (j.browser && jobActive(j)) return { id: j.id, kind: j.kind, pid: j.pid };
      const d = listDiskJobs().find((j) => j.browser && jobActive(j) && !jobs.has(j.id));
      return d ? { id: d.id, kind: d.kind, pid: d.pid } : null;
    },
    handlers: {
      apex_shot_survey: (a, o) => handleShotSurvey(a, o),
      apex_track: (a, o) => handleTrack(a, o),
      apex_job_start: (a) => jobStart(a),
      apex_capture_set: (a) => captureSet(a),
      apex_evidence_pack: createEvidencePack({ root: ROOT, toolResult, refuse, resolveEvidence: resolveJobEvidence }),
      // The profiler's direct door: a browser-kind tool (guard lists name it) whose run is the profile job, so the lock is
      // taken for the job's life and apex_job_status watches it.
      apex_profile: (a) => {
        const r = jobStart({ ...a, kind: "profile" });
        let b; try { b = JSON.parse(r.content[0].text); } catch { return r; }
        if (b.ok === false || b.dryRun || b.mock) return r;
        return toolResult({ ...b, routed: "apex_job_start profile", hint: `Runs in the background: apex_job_status {jobId, wait:${JOB_STATUS_WAIT_MAX}} until state is done; then \`node tools/perf/query.mjs\` on the artifact named in the log.` });
      },
      apex_job_status: (a, { signal } = {}) => jobStatusWait(a, signal),
      apex_job_cancel: (a, { signal } = {}) => jobCancel(a, signal),
      apex_ui_fit: (a, o) => uiFit(a, o),
      apex_ui_shot: (a, o) => uiShot(a, o),
    },
  };
}

/** jobStart's id: kind, Date.now() base36, owner pid, 12 hex of a UUID. */
/** Node-only apex_job_start kinds. The browser hook reads this literal; jobPlan stamps `browser` from it. */
export const TREE_JOB_KINDS = ["vm_lifecycle", "frame_fleet", "parts_sweep", "livery_contrast", "verify_change_fast", "verify_all", "float_all", "graph_parity_all"];
export const JOB_KINDS = [...DIAGNOSTIC_JOB_KINDS, "survey_track", "shot_survey", "capture_shot", "capture_set", "hud_shot", "hud_survey", "hud_mock", "profile", "ui_gallery", "ui_matrix", "flicker_gate", "frame_fleet", "parts_sweep", "livery_contrast", "verify_all", "float_all", "graph_parity_all", "verify_change_fast"];
export const JOB_STATUS_BATCH_MAX = 16;
/** Key apex-tools-mcp uses to hand apex_job_start a pinned HUD argv; unreachable from JSON. */
export const HUD_JOB_ARGV = Symbol("apex.hudJobArgv");
