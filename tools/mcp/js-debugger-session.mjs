// @doc Agent debugger session: pause generations, breakpoints, scopes and nonblocking execution.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Cdp, CdpRequestNotSent, CdpResponseError, discoverTargets, localUrl, presentTargets } from "./js-debugger-cdp.mjs";
import { runningEndpoint } from "./debug-chrome.mjs";
import { logpointRingKey, recordException, traceMethods, profileMethods } from "./js-debugger-trace.mjs";
import { pathSuffixRegex, SESSION_PAUSED, workflowMethods } from "./js-debugger-workflow.mjs";
import { ARTIFACT_TTL_MS, saveOutputArtifact } from "../agent/output.mjs";
import { DEBUGGER_EVIDENCE_ROOT, RECENT_EVIDENCE_LIMIT, recoverClearReceipts, storeClearReceipt } from "./js-debugger-evidence.mjs";
import { pidAlive } from "../lib/deploy-status.mjs";   // zombie-aware (the #4458 helper)

const clip = (s, max = 2000) => String(s || "").slice(0, max);
const clipWords = (text, max = 80) => {
  const s = String(text || "");
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${space > 32 ? cut.slice(0, space) : cut}…`;
};
function validateBreakpointCondition(condition) {
  if (!condition) return null;
  try { new Function(`return (${condition});`); return null; }
  catch (e) { return `Condition may be invalid: ${clip(e.message, 200)}`; }
}
export function summarizeExceptionDetails(details) {
  if (!details) return undefined;
  const ex = details.exception;
  return {
    text: clip(details.text, 300),
    ...(details.lineNumber !== undefined ? { line: details.lineNumber + 1, column: (details.columnNumber ?? 0) + 1 } : {}),
    description: clip(ex?.description || (typeof ex?.value === "string" ? ex.value : ""), 600),
    exceptionId: details.exceptionId,
  };
}
const LOOPBACK_LEFT =
  "Refusing further commands: the attached page left loopback (local repros only, never the deployed site). Detach, serve the page locally, and attach again.";
const SCRIPT_URL_LIMIT = 2000;
const clippedScriptPath = Symbol("clipped script path");
const sourcePath = url => URL.parse(url)?.pathname ?? url.split(/[?#]/)[0];
const PROPERTY_SNAPSHOT_MAX_ROWS = 512;
const PROPERTY_SNAPSHOT_MAX_BYTES = 64 * 1024;
const PROPERTY_SNAPSHOT_LIMIT = 4;
const ASYNC_STACK_DEPTH = 8;
const ASYNC_STACK_MAX_FRAMES = 32;
const ASYNC_STACK_MAX_BYTES = 12 * 1024;

const boundedRemote = value => value && { ...value, description: clip(value.description, 200), preview: undefined };

function propertyDescriptor(property, present) {
  return { name: clip(property.name), enumerable: property.enumerable, configurable: property.configurable,
    value: present(property.value), get: present(property.get), set: present(property.set) };
}

function asyncPauseStack({ asyncStackTrace, asyncStackTraceId }) {
  if (!asyncStackTrace && !asyncStackTraceId) return undefined;
  const segments = [];
  let externalParent = Boolean(asyncStackTraceId), truncated = false, frameCount = 0, bytes = 64;
  for (let stack = asyncStackTrace; stack; stack = stack.parent) {
    if (segments.length === ASYNC_STACK_DEPTH) { truncated = true; break; }
    const description = clip(stack.description, 100);
    const headerBytes = Buffer.byteLength(JSON.stringify(description)) + 32;
    if (bytes + headerBytes > ASYNC_STACK_MAX_BYTES) { truncated = true; break; }
    bytes += headerBytes;
    externalParent ||= Boolean(stack.parentId);
    const frames = [];
    for (const f of stack.callFrames || []) {
      const row = { functionName: clip(f.functionName, 120), url: clip(f.url, 400), scriptId: clip(f.scriptId, 80),
        line: f.lineNumber + 1, column: f.columnNumber + 1 };
      const rowBytes = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (frameCount === ASYNC_STACK_MAX_FRAMES || bytes + rowBytes > ASYNC_STACK_MAX_BYTES) { truncated = true; break; }
      frames.push(row);
      frameCount++;
      bytes += rowBytes;
    }
    segments.push({ description, frames });
    if (truncated) break;
  }
  return { segments, truncated, externalParent };
}

const REPRO_CAMERA_KNOBS = ["height", "dist", "side", "pitch", "yaw", "fov", "cornerLead", "cornerHang"];
const REPRO_CAR_POSE = ["s", "x", "prog", "speed"];
const reproId = value => typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value);
const buildMarker = value => typeof value === "string" && /^[a-z0-9._: -]{1,128}$/i.test(value) ? value : null;

function incidentRepro(value) {
  // Project only the inputs understood by the game's v1 repro restore.
  if (value?.v !== 1 || !reproId(value.track) || !reproId(value.teamId) || !reproId(value.cam?.mode) ||
      !["default", "dawn", "day", "dusk", "night"].includes(value.tod) || !["dry", "wet", "rain", "overcast", "fog"].includes(value.wx) ||
      (value.teamIdx !== null && (!Number.isInteger(value.teamIdx) || value.teamIdx < 0 || value.teamIdx >= 64)) ||
      (value.halo !== null && typeof value.halo !== "boolean") ||
      !Array.isArray(value.cars) || value.cars.length < 1 || value.cars.length > 64) return null;
  const tune = {};
  for (const key of REPRO_CAMERA_KNOBS) {
    const knob = value.cam.tune?.[key];
    if (!Number.isFinite(knob)) return null;
    tune[key] = knob;
  }
  const cars = [];
  for (const [i, car] of value.cars.entries()) {
    if (car?.i !== i || typeof car.me !== "boolean" || !reproId(car.team) ||
        REPRO_CAR_POSE.some(key => !Number.isFinite(car[key]))) return null;
    cars.push({ i, me: car.me, team: car.team, s: car.s, x: car.x, prog: car.prog, speed: car.speed });
  }
  const player = cars.filter(car => car.me);
  if (player.length !== 1 || player[0].team !== value.teamId) return null;
  const repro = { v: 1, build: buildMarker(value.build), track: value.track, tod: value.tod, wx: value.wx,
    teamIdx: value.teamIdx, teamId: value.teamId, halo: value.halo, cam: { mode: value.cam.mode, tune }, cars };
  return Buffer.byteLength(JSON.stringify(repro)) <= 32 * 1024 ? repro : null;
}

export const DIAG_STAGE_RECEIPT_SCHEMA = 1;

/** Chromium identity blob stored on a stage receipt (callers fill source from resolveChromium). */
export function diagChromiumIdentity(browserVersion = null, { source = "unknown", executable = null } = {}) {
  return { source, executable, version: browserVersion };
}

/** Incremental stage receipt for js-debugger / gfx census arms (#7946 / #8035). */
export class DiagStageReceipt {
  constructor({ arm, outPath, chromium = null, adapter = null, extra = {} }) {
    if (!arm || !outPath) throw new Error("DiagStageReceipt needs arm and outPath");
    this.arm = arm;
    this.outPath = outPath;
    this.chromium = chromium ?? diagChromiumIdentity();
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
  setChromiumVersion(version) {
    this.chromium = { ...this.chromium, version: version ?? null };
    this.flush();
  }
  setAdapter(adapter) {
    this.adapter = adapter;
    this.flush();
  }
  complete(stage, detail = {}) {
    const row = { stage, at: new Date().toISOString(), ok: true, ...detail };
    this.stages.push(row);
    this.lastCompletedStage = stage;
    this.flush();
    return row;
  }
  recordFailure(stage, error, detail = {}) {
    const row = {
      stage,
      at: new Date().toISOString(),
      ok: false,
      error: clip(error?.message || error, 500),
      ...detail,
    };
    this.stages.push(row);
    this.flush();
    return row;
  }
  recordDeadline(stage, label, detail = {}) {
    return this.recordFailure(stage, `presentation wall deadline exceeded: ${label}`, { deadline: true, ...detail });
  }
  finish(exitStatus, { adapter = undefined, error = undefined } = {}) {
    this.exitStatus = exitStatus;
    if (adapter !== undefined) this.adapter = adapter;
    if (error) this.recordFailure(this.lastCompletedStage || "finish", error);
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
/** One-line value of an object result from V8's preview, so an agent need not chain debugger_properties for `{a, b}`. */
function previewSummary(r) {
  const props = r?.preview?.properties;
  if (!props) return undefined;
  const body = props.slice(0, 12).map(p => `${clip(p.name, 40)}: ${clip(p.value, 60)}`).join(", ");
  return clip(`${r.subtype === "array" ? "[" : "{"}${body}${r.preview.overflow || props.length > 12 ? ", …" : ""}${r.subtype === "array" ? "]" : "}"}`, 600);
}
// Which local URLs a target may carry: http loopback pages; a dedicated worker created from a
// blob or data URL lists url "" (bug: it was refused); a Node target is a file:// script (#2957).
export function attachableUrl(target) {
  const url = target.url;
  if (url === "about:blank" || (url === "" && ["worker", "service_worker"].includes(target.type))) return true;
  if (target.type === "node") return /^(?:file:\/\/|node:|$)/.test(url) || url.startsWith("/");
  try { localUrl(url.replace(/^blob:/, "").split(/[?#]/)[0]); return true; } catch { return false; }
}
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A URL without a query matches the script under ANY query: the shell tags scripts ?v=dev but
// deferred backends load ?v=<n>, and the deploy rewrites both, so an exact URL broke on each.
// A bare path (js/agent/apex.js) matches by path suffix; a Node target takes an fs path.
export function breakpointTarget(url, target) {
  if (target?.type === "node" && !/^[a-z]+:/i.test(url)) {
    // A vm-loaded file's url is whatever filename the harness passed (absolute, repo-relative, or a bare name).
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const abs = url.startsWith("/") ? url : path.resolve(root, url);
    return abs.startsWith(root) ? { urlRegex: pathSuffixRegex(path.relative(root, abs)) } : { url: pathToFileURL(abs).href };
  }
  if (/[?#]/.test(url)) return { url };
  if (/^[a-z]+:\/\//i.test(url)) return { urlRegex: `^${escapeRe(url)}(?:[?#].*)?$` };
  return { urlRegex: `(?:^|/)${escapeRe(url.replace(/^\.?\//, ""))}(?:[?#].*)?$` };
}
const sourceLocation = p => ({ scriptId: p.scriptId, line: p.lineNumber + 1, column: (p.columnNumber ?? 0) + 1 });
function exceptionPreview(value) {
  if (!value || typeof value.type !== "string") return undefined;
  const out = { type: value.type, subtype: value.subtype, className: clip(value.className, 100),
    description: clip(value.description, 200), objectId: value.objectId,
    unserializableValue: value.unserializableValue, uncaught: value.uncaught };
  if (Object.hasOwn(value, "value") && (value.value === null || ["string", "number", "boolean"].includes(typeof value.value))) {
    out.value = typeof value.value === "string" ? clip(value.value, 2000) : value.value;
    if (typeof value.value === "string" && value.value.length > 2000) out.truncated = true;
  }
  return out;
}
function operationResult(result, id) {
  const serialized = JSON.stringify(result), size = serialized.length;
  if (size <= 4000) return result;
  const artifact = saveOutputArtifact(serialized, {
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), tool: `debugger-operation-${id}`,
  });
  return { truncated: true, originalCharacters: size, artifact,
    note: 'Read the saved JSON with output_read {artifact: artifact.path, format:"page"}.',
    result: { type: result.result?.type, subtype: result.result?.subtype, description: clip(result.result?.description, 200) },
    hadException: !!result.exceptionDetails };
}
// Two js-debugger sessions on one target share every pause. Each session registers itself in a
// page-global table (its generation + pid); a live pid there that is not ours is another debugger.
// (Chrome's Target.getTargets `attached` cannot tell: debug-chrome's viewport holder is always attached.)
const REGISTRY = "__apexDbgClients";
const registerExpression = (gen, pid) => `(()=>{var M=globalThis.${REGISTRY}||(Object.defineProperty(globalThis,"${REGISTRY}",{value:{},configurable:true}),globalThis.${REGISTRY});var o=Object.entries(M).map(function(e){return {gen:e[0],pid:e[1].pid,since:e[1].since}});M[${JSON.stringify(gen)}]={pid:${pid},since:Date.now()};return o})()`;
const unregisterExpression = gen => `(()=>{var M=globalThis.${REGISTRY};if(M)delete M[${JSON.stringify(gen)}];return true})()`;
const activeOperation = operation => ["pending", "paused", "unknown"].includes(operation.status);
const MAX_OPERATION_WAITERS = 16;
const MAX_RUN_GROUPS = 16;
export class DebugSession {
  constructor({ discover = discoverTargets, open = Cdp.open, sharedEndpoint = runningEndpoint, evidenceRoot = DEBUGGER_EVIDENCE_ROOT } = {}) {
    this.discover = discover; this.open = open; this.sharedEndpoint = sharedEndpoint;
    this.cdp = null; this.pause = null; this.pauseAsyncStack = undefined; this.autoResumePause = null; this.sequence = 0;
    this.scripts = new Map(); this.objects = new Set(); this.breakpoints = new Map();
    this.propertySnapshots = new Map();
    this.operations = new Map(); this.operationSequence = 0; this.connecting = false; this.attachGeneration = 0; this.clientGeneration = 0;
    this.operationWaiters = new Set();
    this.collections = new Map(); this.activeCollection = null;
    this.operationGroups = new Set();
    this.logpoints = new Map(); this.logpointRings = new Set(); this.logpointSequence = 0; this.exceptionLog = null; this.lost = null; this.lastEndpoint = null;
    this.pageLeftLoopback = null;
    this.recentEvidence = [];
    this.evidenceRoot = evidenceRoot;
    this.profiling = null; this.generation = randomUUID();
  }
  resetPause() {
    const token = this.pause?.token;
    this.pause = null; this.pauseAsyncStack = undefined; this.autoResumePause = null; this.objects.clear();
    this.propertySnapshots = new Map();
    if (token && this.cdp && !this.cdp.closed) this.cdp.send("Runtime.releaseObjectGroup", { objectGroup: token }).catch(() => {});
  }
  // T8/T11: a run whose context or target is gone can never finish; say so instead of staying pending.
  abortOperations(reason) {
    for (const o of this.operations.values()) if (activeOperation(o)) Object.assign(o, { status: "aborted", error: reason });
    this.notifyOperationWaiters();
  }
  markOperations(from, to) { for (const o of this.operations.values()) if (o.status === from) o.status = to; }
  notifyOperationWaiters() { for (const notify of this.operationWaiters) notify(); }
  connected() {
    const client = this.cdp;
    if (!client || client.closed) throw Error("Attach a target first");
    if (this.pageLeftLoopback) throw Error(this.pageLeftLoopback);
    this.assertAttachment(client, this.attachGeneration);
    return client;
  }
  notePageUrl(url) {
    if (!this.target || this.target.type !== "page" || !url) return;
    this.target = { ...this.target, url: clip(url, 1000) };
    const probe = { type: "page", url: url.replace(/^blob:/, "").split(/[?#]/)[0] };
    if (attachableUrl(probe)) { this.pageLeftLoopback = null; return; }
    this.pageLeftLoopback = LOOPBACK_LEFT;
    this.abortOperations(LOOPBACK_LEFT);
  }
  assertAttachment(client, generation) {
    if (!this.ownsAttachment(client, generation)) {
      throw Error("Debugger attachment changed during the request. Read debugger_state again.");
    }
  }
  ownsAttachment(client, generation) {
    return !!client && this.cdp === client && !client.closed && this.attachGeneration === generation && this.clientGeneration === generation;
  }
  registerLogpointClearEvidence(client, generation, artifact, { id, logpointCount, recoveryDigest }) {
    this.assertAttachment(client, generation);
    const savedAt = Date.now();
    const receipt = { receiptId: randomUUID(), kind: "logpoint-clear", status: "pending", artifact: { ...artifact },
      savedAt, expiresAt: savedAt + ARTIFACT_TTL_MS, attachmentGeneration: generation,
      target: { id: clip(this.target?.id, 120), type: clip(this.target?.type, 40) }, ...(id ? { logpointId: id } : {}), logpointCount };
    let recordOutcome;
    if (recoveryDigest) {
      try { recordOutcome = storeClearReceipt(this.evidenceRoot, recoveryDigest, receipt); }
      catch (e) { throw Error(`Could not retain restart receipt (${clip(e.message, 300)}). No logpoint hits were cleared.`); }
    }
    this.recentEvidence.push(receipt);
    if (this.recentEvidence.length > RECENT_EVIDENCE_LIMIT) this.recentEvidence.shift();
    return { receiptId: receipt.receiptId, finish: status => {
      if (!this.ownsAttachment(client, generation)) return;
      receipt.status = status;
      try { recordOutcome?.(status); } catch { /* the durable pending receipt still represents an uncertain restart outcome */ }
    } };
  }
  evidenceState(recoveryDigest) {
    if (recoveryDigest) return { scope: "debugger-recovery", evidenceReceipts: recoverClearReceipts(this.evidenceRoot, recoveryDigest) };
    const now = Date.now();
    // The saved evidence outlives attachments. Losing one ends observation of its pending clear.
    const evidenceReceipts = this.recentEvidence.filter(row => row.expiresAt > now).reverse().map(row => ({
      ...row, target: { ...row.target }, artifact: { ...row.artifact },
      status: row.status === "pending" && !this.ownsAttachment(this.cdp, row.attachmentGeneration) ? "unconfirmed" : row.status,
    }));
    return { scope: "debugger-session", evidenceReceipts };
  }
  paused(token) {
    this.connected();
    if (!this.pause || this.pause.token !== token) throw Error("Stale or missing pauseToken; read debugger_state again");
    return this.pause;
  }
  remember(value) {
    if (!value) return value;
    if (value.objectId) this.objects.add(value.objectId);
    return boundedRemote(value);
  }
  clearScripts() {
    this.scripts.clear();
    for (const bp of this.breakpoints.values()) bp.locations = [];
  }
  // Anonymous/eval scripts flood the table; evict those first so a named game.js survives.
  evictable() {
    for (const [id, script] of this.scripts) if (!script.url) return id;
    return this.scripts.keys().next().value;
  }
  forgetScript(id) {
    this.scripts.delete(id);
    for (const bp of this.breakpoints.values()) bp.locations = bp.locations.filter(p => p.scriptId !== id);
  }
  resolveBreakpoint(id, location) {
    const bp = this.breakpoints.get(id);
    if (!bp || !location || !this.scripts.has(location.scriptId)) return;
    const p = sourceLocation(location);
    if (bp.locations.some(q => q.scriptId === p.scriptId && q.line === p.line && q.column === p.column)) return;
    bp.locations.push(p);
    if (bp.locations.length > 5) bp.locations.shift();
  }
  retainedOperation(operationId) {
    const operation = this.operations.get(operationId);
    if (!operation) {
      throw Error(`Operation ${operationId} is not retained. Read debugger_state without operationId for available IDs.`);
    }
    return operation;
  }
  // Only one operation carries its result. Other rows retain status and artifact references.
  presentPause(pause, includeAsyncStack, detail) {
    if (!pause) return pause;
    const stack = detail ? pause.frames : pause.frames.map(f => ({
      index: f.index, functionName: f.functionName, url: f.url, scriptId: f.scriptId, line: f.line, column: f.column,
      callFrameId: f.callFrameId, stack: `${f.functionName || "(anonymous)"} ${clip(f.url, 120)}:${f.line}:${f.column}`,
    }));
  const body = { ...pause, frames: stack };
    if (includeAsyncStack && this.pauseAsyncStack) body.asyncStack = this.pauseAsyncStack;
    return body;
  }
  state(withResults = false, operationId, includeAsyncStack = false, detail = false) {
    if (operationId !== undefined) this.retainedOperation(operationId);
    const ops = [...this.operations.values()];
    const detailedId = withResults ? operationId ?? ops.at(-1)?.id : undefined;
    const pause = this.presentPause(this.pause, includeAsyncStack, detail);
    return { connected: !!this.cdp && !this.cdp.closed, target: this.target || null,
      ...(this.pageLeftLoopback ? { blocked: this.pageLeftLoopback } : {}),
      ...(this.lost && !this.cdp ? { detached: `target gone: ${this.lost}` } : {}),
      paused: !!this.pause, pause,
      runCapacity: { inUse: this.operationGroups.size, limit: MAX_RUN_GROUPS },
      profiling: this.profiling ? { kind: this.profiling.kind, startedAt: this.profiling.startedAt,
        ...(this.profiling.cleanupPending ? { cleanupPending: true } : {}) } : null,
      breakpointCount: this.breakpoints.size, breakpoints: [...this.breakpoints.values()].slice(0, 20).map(b => ({
        ...b, url: clip(b.url, 300),
        ...(b.logpoint && !detail ? { condition: `[logpoint ${b.logpoint}]` } : {}),
      })),
      operations: ops.map(o => o.id === detailedId ? o : { id: o.id, status: o.status,
        ...(o.result?.artifact ? { artifact: o.result.artifact } : {}), ...(o.timedOut ? { timedOut: true } : {}),
        ...(o.cancelRequested ? { cancelRequested: true } : {}) }) };
  }
  async waitForOperation({ operationId, until = "settled", timeoutMs = 5000 }, signal) {
    const client = this.connected(), generation = this.attachGeneration;
    const operation = this.retainedOperation(operationId);
    const observe = expired => {
      // Keep the reply pinned to the original attachment even if another
      // target connects before the owner reads the reply.
      if (!this.ownsAttachment(client, generation)) return { operationId, outcome: "detached" };
      if (this.operations.get(operationId) !== operation) return { operationId, outcome: "operation-evicted" };
      if (signal?.aborted) return { operationId, outcome: "wait-cancelled" };
      if (!activeOperation(operation)) return { operationId, outcome: "settled", operation: { ...operation } };
      if (until === "pause" && operation.status === "paused" && this.pause) {
        const { token, reason, cause } = this.pause;
        return { operationId, outcome: "paused", operation: { ...operation }, pause: { token, reason, cause } };
      }
      if (expired) return { operationId, outcome: "wait-expired", operation: { ...operation } };
    };
    const immediate = observe(timeoutMs === 0);
    if (immediate) return immediate;
    if (!signal && this.operationWaiters.size >= MAX_OPERATION_WAITERS) throw Error("Too many pending debugger_wait calls; retry after a wait ends");
    return new Promise(resolve => {
      const finish = expired => {
        const result = observe(expired);
        if (!result) return;
        clearTimeout(timer);
        this.operationWaiters.delete(notify);
        signal?.removeEventListener("abort", notify);
        resolve(result);
      };
      const notify = () => finish(false);
      const timer = setTimeout(() => finish(true), timeoutMs);
      this.operationWaiters.add(notify);
      signal?.addEventListener("abort", notify, { once: true });
    });
  }
  // T11 + T9/T10: report the loss reason, and probe the page when a run has been pending a while.
  async stateWithHealth(probeMs = 1500, operationId, includeAsyncStack = false, detail = false) {
    const st = this.state(true, operationId, includeAsyncStack, detail), now = Date.now(), client = this.cdp, generation = this.attachGeneration;
    if (!st.connected || st.paused || this.clientGeneration !== generation) return st;
    const pending = [...this.operations.values()].filter(o => o.status === "pending" && now - o.startedAt > 2000);
    if (!pending.length) return st;
    let probeFailed = false;
    try { await client.send("Runtime.evaluate", { expression: "1", silent: true }, probeMs); }
    catch { probeFailed = true; }
    const fresh = this.state(true, operationId, includeAsyncStack, detail);
    if (fresh.connected && !fresh.paused && this.cdp === client && this.attachGeneration === generation &&
        pending.some(o => o.status === "pending")) {
      fresh.pageUnresponsive = probeFailed;
      if (probeFailed) fresh.pageNote = `Page did not answer Runtime.evaluate within ${probeMs} ms: a long loop is running. Wait, or debugger_control {action:"cancel"} (terminateExecution); chunk long loops.`;
    }
    return fresh;
  }
  async incident({ includeRepro = false } = {}) {
    const cdp = this.connected(), generation = this.attachGeneration;
    if (this.pause) throw Error("Resume before capturing an incident; a paused page may not render a screenshot");
    if (this.target?.type !== "page") throw Error("Incident screenshots require an attached page target");
    const currentLocalUrl = async () => {
      const response = await cdp.send("Runtime.evaluate", { expression: "location.href", returnByValue: true, silent: true }, 5000);
      const href = response.result?.value;
      if (response.exceptionDetails || typeof href !== "string") throw Error("Could not verify the current page URL");
      if (href !== "about:blank") localUrl(href.replace(/^blob:/, "").split(/[?#]/)[0]);
      return href.split(/[?#]/)[0];
    };
    const pageUrl = await currentLocalUrl();
    this.assertAttachment(cdp, generation);
    const observedAt = new Date().toISOString();
    const exception = this.exceptionLog?.entries.at(-1) || null;
    const scene = await cdp.send("Runtime.evaluate", { expression:
      "(()=>{const a=globalThis.__apex;if(!a)return {available:false};return {available:true,info:a.info?.(),camera:a.cameraState?.(),renderScale:a.renderScale?.()}})()",
      returnByValue: true, silent: true }, 5000);
    if (scene.exceptionDetails) throw Error(`Apex state capture failed: ${clip(scene.exceptionDetails.text)}`);
    if (JSON.stringify(scene.result?.value ?? {}).length > 32768) throw Error("Apex state capture exceeded 32 KiB");
    this.assertAttachment(cdp, generation);
    let repro = null, replay;
    if (includeRepro) {
      const expression = `(()=>{if(location.href.split(/[?#]/)[0]!==${JSON.stringify(pageUrl)})return null;const a=globalThis.__apex;return {build:document.querySelector('meta[name="apex-build"]')?.content,repro:a?.info?.()?.state==="race"?a.repro?.():null}})()`;
      const observed = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, silent: true }, 5000).catch(() => null);
      this.assertAttachment(cdp, generation);
      const seed = observed?.result?.value;
      const failed = !observed || !!observed.exceptionDetails;
      if (!failed) repro = incidentRepro(seed?.repro);
      replay = { available: !!repro, build: buildMarker(seed?.build) ?? repro?.build ?? null,
        exceptionSource: exception?.location ?? null,
        ...(repro ? { observedAt: new Date().toISOString() }
          : { reason: failed ? "scene-read-failed" : seed?.repro ? "invalid-scene-seed" : "scene-unavailable" }) };
    }
    if (this.pause) throw Error("Resume before capturing an incident; a paused page may not render a screenshot");
    const data = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 75,
      fromSurface: true, captureBeyondViewport: false }, 15000);
    this.assertAttachment(cdp, generation);
    if (await currentLocalUrl() !== pageUrl) throw Error("Page navigated during incident capture; retry on the local page");
    this.assertAttachment(cdp, generation);
    const image = Buffer.from(data.data || "", "base64");
    if (image.length < 4 || image.length > 6 * 1024 * 1024 || image[0] !== 0xff || image[1] !== 0xd8)
      throw Error("Incident screenshot was not a valid bounded JPEG (6 MiB limit)");
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const dir = path.join(root, "scratch", "debug-incidents");
    mkdirSync(dir, { recursive: true });
    const id = randomUUID(), imagePath = `${dir}/${id}.jpg`, reportPath = `${dir}/${id}.json`;
    if (repro) replay.argv = [process.execPath, path.join(root, "tools/ui/explorer.mjs"), "scene",
      "--repro", reportPath, "--scene-views", "original", "--out", path.join(dir, `${id}-replay`)];
    const report = { version: 1, observedAt, target: { ...this.target, url: pageUrl }, exception,
      scene: scene.result?.value ?? { available: false }, screenshot: imagePath,
      ...(replay && { replay }), ...(repro && { repro }) };
    writeFileSync(imagePath, image);
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
    return { ok: true, observedAt, exception, scene: report.scene,
      screenshot: imagePath, report: reportPath, bytes: image.length, ...(replay && { replay }),
      note: "Screenshot and state were collected after the exception; this is not the exact failing frame." };
  }
  // No endpoint: shared debug Chrome when it runs, else the last inspector that answered.
  resolveEndpoint(endpoint) {
    const e = endpoint || this.sharedEndpoint() || this.lastEndpoint;
    if (!e) throw Error("endpoint is required: pass endpoint (e.g. http://127.0.0.1:9222), or start the shared browser (node tools/mcp/debug-chrome.mjs start / apex_debug_chrome) and it is found automatically");
    return e;
  }
  async listTargets(endpoint, kind = "default") {
    endpoint = this.resolveEndpoint(endpoint);
    const rows = presentTargets(await this.discover(endpoint), kind);
    // Remember the endpoint only once it answered: a rejected or unreachable one must not become the default.
    this.lastEndpoint = endpoint;
    return { endpoint, targets: rows.map(({ webSocketDebuggerUrl, ...t }) => t) };
  }
  async attach(endpoint, targetId) {
    endpoint = this.resolveEndpoint(endpoint);
    if (this.connecting || this.cdp) throw Error("Already attached or attaching; detach first");
    const attachGeneration = ++this.attachGeneration;
    const current = () => {
      if (this.attachGeneration !== attachGeneration) throw Error("Attach cancelled by detach");
    };
    this.connecting = true;
    let client;
    try {
      const rows = await this.discover(endpoint);
      current();
      const matches = rows.filter(t => t.id === targetId);
      const [target] = matches;
      if (!target) throw Error("Unknown targetId; list again with debugger_targets (targets change: a service worker stops when idle, a Node process exits)");
      if (matches.length > 1) throw Error("Duplicate targetId in discovery; list again with debugger_targets before attaching");
      // The repository's debugger works on local repros, never the deployed site.
      this.lastAttachType = target.type;
      if (!attachableUrl(target)) throw Error(`Refusing to attach ${clip(target.url, 200)}: the debugger only attaches pages served from 127.0.0.1, localhost or [::1] (local repros only, never the deployed site). Serve the page locally, e.g. node tools/mcp/debug-chrome.mjs start`);

      const ws = localUrl(target.webSocketDebuggerUrl, true), origin = localUrl(endpoint);
      if (ws.host !== origin.host) throw Error("Target WebSocket must use the discovery host and port");
      client = await this.open(ws.href); current(); this.cdp = client; this.clientGeneration = attachGeneration;
      this.lastEndpoint = endpoint;   // stored only after a successful connect
      this.lost = null; this.target = { id: target.id, type: target.type, url: clip(target.url, 1000), title: clip(target.title, 200) };
      this.generation = randomUUID(); this.operations.clear(); this.collections.clear(); this.scripts.clear(); this.logpointRings.clear();
      if (this.activeCollection?.status === "detaching") this.activeCollection = null;
      client.on("Debugger.scriptParsed", s => {
        if (this.cdp !== client) return;
        if (this.scripts.size >= 2000 && !this.scripts.has(s.scriptId)) this.forgetScript(this.evictable());
        const url = String(s.url || "");
        const script = { scriptId: s.scriptId, url: clip(url, SCRIPT_URL_LIMIT), startLine: s.startLine + 1,
          endLine: s.endLine + 1, executionContextId: s.executionContextId };
        // Keep enough of the pathname for a shorthand lookup to detect a clipped build URL.
        if (url.length > SCRIPT_URL_LIMIT) script[clippedScriptPath] = sourcePath(url).slice(-SCRIPT_URL_LIMIT);
        this.scripts.delete(s.scriptId);
        this.scripts.set(s.scriptId, script);
        for (const b of s.resolvedBreakpoints || []) this.resolveBreakpoint(b.breakpointId, b.location);
      });
      client.on("Debugger.breakpointResolved", b => { if (this.cdp === client) this.resolveBreakpoint(b.breakpointId, b.location); });
      const publishPause = (event, autoResumeError) => {
        this.markOperations("pending", "paused");
        const owned = (event.hitBreakpoints || []).some(id => this.breakpoints.has(id));
        // Every client with Debugger enabled sees every pause; say when nothing of ours explains it.
        const cause = owned ? "breakpoint" : ["exception", "promiseRejection"].includes(event.reason) ? "exception"
          : event.reason === "Break on start" ? "start" : event.reason === "step" ? "step"
          : "unowned: a debugger statement, a pause request, or ANOTHER debugger client on this target";
        this.pause = { token: `${this.generation}:${++this.sequence}`, reason: event.reason, cause,
          exception: ["exception", "promiseRejection"].includes(event.reason) ? this.remember(exceptionPreview(event.data)) : undefined,
          ...(autoResumeError ? { autoResumeError } : {}),
          hitBreakpoints: event.hitBreakpoints || [],
          frames: event.callFrames.slice(0, 10).map((f, index) => ({ index, functionName: clip(f.functionName, 200),
            url: clip(f.url || this.scripts.get(f.location.scriptId)?.url, 1000), scriptId: f.location.scriptId,
            line: f.location.lineNumber + 1, column: f.location.columnNumber + 1, callFrameId: f.callFrameId,
            scopes: f.scopeChain.slice(0, 6).map(s => ({ type: s.type, name: clip(s.name, 100), object: this.remember(s.object) })) })) };
        this.pauseAsyncStack = asyncPauseStack(event);
        client.emit(SESSION_PAUSED);
        this.notifyOperationWaiters();
      };
      client.on("Debugger.paused", event => {
        if (this.cdp !== client) return;
        this.resetPause();
        if (!recordException(this, event)) { publishPause(event); return; }
        // Keep ordinary logged exceptions invisible. If resume fails and no
        // newer pause/resume or attachment superseded it, expose real handles.
        this.autoResumePause = event;
        const stillCurrent = () => this.autoResumePause === event && this.cdp === client &&
          !client.closed && this.attachGeneration === attachGeneration;
        client.send("Debugger.resume").then(() => {
          if (stillCurrent()) this.autoResumePause = null;
        }, error => {
          if (!stillCurrent()) return;
          this.autoResumePause = null;
          const detail = clip(error.message, 300);
          if (!/not paused|can only perform operation while paused/i.test(detail)) {
            publishPause(event, detail || "Debugger.resume failed");
          }
        });
      });
      client.on("Debugger.resumed", () => { if (this.cdp !== client) return; this.resetPause(); this.markOperations("paused", "pending"); });
      client.on("Runtime.executionContextsCleared", () => { if (this.cdp !== client) return; this.resetPause(); this.clearScripts(); this.abortOperations("aborted: context destroyed (page reload or navigation)"); });
      client.on("Inspector.detached", e => {
        if (this.cdp !== client) return;
        this.autoResumePause = null;
        this.pauseAsyncStack = undefined;
        this.propertySnapshots = new Map();
        this.lost = e?.reason || "inspector detached";
      });
      client.on("Runtime.executionContextDestroyed", event => {
        if (this.cdp !== client) return;
        const wasPaused = !!this.pause;
        this.resetPause();
        for (const [id, script] of this.scripts) if (script.executionContextId === event.executionContextId) this.forgetScript(id);
        // An iframe can be removed by a paused evaluation while the main
        // context remains stopped. Invalidate handles, but retain a resumable
        // pause instead of falsely reporting that execution is running.
        if (wasPaused) this.pause = { token: `${this.generation}:${++this.sequence}`,
          reason: "executionContextDestroyed", hitBreakpoints: [], frames: [] };
      });
      client.on("Debugger.globalObjectCleared", () => { if (this.cdp !== client) return; this.resetPause(); this.clearScripts(); this.abortOperations("aborted: context destroyed (page reload or navigation)"); });
      client.on("disconnect", () => {
        if (this.cdp !== client) return;
        const task = this.activeCollection;
        if (task && task.status !== "detaching") {
          task.controller.abort(Error("Collection target disconnected"));
          this.finishCollection(task, "detached", { cleanup: { complete: false, reason: "connection-lost" } });
        }
        this.resetPause(); this.scripts.clear(); this.breakpoints.clear(); this.operationGroups.clear(); this.logpoints.clear(); this.logpointRings.clear(); this.exceptionLog = null; this.profiling = null;
        if (!this.deliberate) this.lost = this.lost || "CDP connection closed (Chrome exited, the page closed, or the container resumed)";
        this.cdp = null; this.target = null; this.abortOperations("aborted: target disconnected");
      });
      await client.send("Runtime.enable");
      current();
      await client.send("Debugger.enable");
      current();
      await client.send("Debugger.setAsyncCallStackDepth", { maxDepth: ASYNC_STACK_DEPTH });
      current();
      if (target.type === "page") {
        await client.send("Page.enable", {}, 2000).catch(() => {});
        client.on("Page.frameNavigated", event => {
          if (this.cdp !== client) return;
          const frame = event.frame;
          if (!frame || frame.parentId) return;
          this.notePageUrl(frame.url || "");
        });
      }
      // A Node process started with --inspect-brk waits for this; it then stops at "Break on start",
      // so breakpoints can be set before the first user statement. Harmless when not waiting.
      if (target.type === "node") await client.send("Runtime.runIfWaitingForDebugger", {}, 2000).catch(() => {});
      current();
      this.assertAttachment(client, attachGeneration);
      let others = [];
      try {
        const r = await client.send("Runtime.evaluate", { expression: registerExpression(this.generation, process.pid), returnByValue: true, silent: true }, 2000);
        others = (r.result?.value || []).filter(o => o.gen !== this.generation && Number.isInteger(o.pid) && o.pid !== process.pid && pidAlive(o.pid));
      } catch {}
      current();
      this.assertAttachment(client, attachGeneration);
      const st = this.state();
      if (target.type === "node") st.note = "Node target: started with --inspect-brk it now stops at Break on start (cause start); set breakpoints, then resume. Node waits for this client to detach before it exits.";
      if (others.length) st.warning = `Another js-debugger session (pid ${others.map(o => o.pid).join(", ")}) is attached to this target. Pauses are shared: a pause with cause 'unowned' is theirs, and your resume releases it. Coordinate, or detach one.`;
      return st;
    } catch (e) {
      const attaching = this.attachGeneration === attachGeneration;
      // If a concurrent detach still holds this client, it owns the cleanup and close.
      if (attaching || this.cdp !== client) client?.close();
      if (attaching) { this.cdp = null; this.target = null; }
      // Measured 2026-10-19: a url-less worker that never ran answers no command, direct or via Target.attachToTarget.
      if (/timed out/.test(e.message) && this.lastAttachType && this.lastAttachType !== "page") throw Error(`${e.message}. The ${this.lastAttachType} target accepted the socket but answered nothing: it is not running JavaScript (a worker still loading lists url "", a stopped service worker). List again; wake it from the page first.`);
      throw e;
    }
    finally { if (this.attachGeneration === attachGeneration) this.connecting = false; }
  }
  // T13: detach ALWAYS drops the local session, however the CDP cleanup fares (a wedged page, a
  // timed-out evaluate): cleanup runs under one deadline, failures are reported, the daemon stays attachable.
  detach(deadlineMs = 4000) {
    const client = this.cdp;
    if (client && this.detaching?.client === client) return this.detaching.done;
    const done = this.detachClient(client, deadlineMs);
    if (client) {
      const cleanup = this.detaching = { client, done };
      const clear = () => { if (this.detaching === cleanup) this.detaching = null; };
      done.then(clear, clear);
    }
    return done;
  }
  async detachClient(client, deadlineMs) {
    const detachGeneration = ++this.attachGeneration;
    this.propertySnapshots = new Map();
    this.notifyOperationWaiters();
    this.connecting = false;
    if (!client) { this.resetPause(); this.operations.clear(); return { detached: true, cleanupErrors: [] }; }
    const cleanupErrors = [], cleanupWarnings = [];
    const task = this.activeCollection;
    if (task) {
      task.status = "detaching";
      task.controller.abort(Error("Collection target detached"));
      if (task.installing) cleanupErrors.push(`Logpoint ${task.installing} installation was not acknowledged before detach`);
    }
    let resumedEventObserved = false, timer;
    const observed = () => { resumedEventObserved = true; };
    client.on("Debugger.resumed", observed);
    // Reset exception pauses and owned breakpoints before resuming the program.
    this.exceptionLog = null;
    const commands = [["Debugger.setPauseOnExceptions", { state: "none" }],
      ...[...this.breakpoints.keys()].map(breakpointId => ["Debugger.removeBreakpoint", { breakpointId }]),
      ...[...this.operationGroups].map(objectGroup => ["Runtime.releaseObjectGroup", { objectGroup }]),
      ["Runtime.releaseObjectGroup", { objectGroup: this.generation }]];
    if (this.pause) commands.push(["Runtime.releaseObjectGroup", { objectGroup: this.pause.token }]);
    commands.push(["Runtime.evaluate", { expression: unregisterExpression(this.generation), returnByValue: true, silent: true }]);
    if (this.logpointRings.size) {
      const keys = [...this.logpointRings].map(id => logpointRingKey(this.generation, id));
      commands.push(["Runtime.evaluate", { expression: `(function(keys){var R=globalThis.__apexDbgLog;if(!R)return false;keys.forEach(function(key){delete R[key]});if(!Object.keys(R).length)delete globalThis.__apexDbgLog;return true})(${JSON.stringify(keys)})`, returnByValue: true, silent: true }]);
    }
    const wasPaused = !!(this.pause || this.autoResumePause);
    const cleanup = async () => {
      const profileCleanup = this.stopProfilingQuiet().catch(() => {});
      await Promise.all(commands.map(async ([method, params]) => {
        try {
          const result = await client.send(method, params, 1000);
          if (result?.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "page evaluation failed");
        } catch (e) { cleanupErrors.push(`${method}: ${clip(e.message)}`); }
      }));
      for (const method of [...(wasPaused && !resumedEventObserved ? ["Debugger.resume"] : []), "Debugger.disable"]) {
        try { await client.send(method, {}, 1000); } catch (e) {
          // Closing the CDP session below disables the domain anyway, so a slow
          // Debugger.disable (full software-GL frames) is a warning, not a failed cleanup.
          (method === "Debugger.disable" ? cleanupWarnings : cleanupErrors).push(`${method}: ${clip(e.message)}`);
        }
      }
      await profileCleanup;
    };
    try {
      await Promise.race([cleanup().catch(e => { cleanupErrors.push(clip(e.message)); }),
        new Promise(resolve => { timer = setTimeout(() => { cleanupErrors.push(`cleanup deadline ${deadlineMs} ms exceeded; local session dropped`); resolve(); }, deadlineMs); })]);
    } finally {
      clearTimeout(timer);
      this.deliberate = true;
      try { client.close(); } catch {} finally { this.deliberate = false; }
      try { client.removeListener("Debugger.resumed", observed); } catch {}
      // A target-close event can make a new attach possible while old cleanup is
      // still settling. Never let that old detach erase the replacement session.
      if (this.attachGeneration === detachGeneration) {
        this.cdp = null; this.target = null; this.pageLeftLoopback = null; this.resetPause(); this.exceptionLog = null; this.profiling = null;
        this.breakpoints.clear(); this.logpoints.clear(); this.logpointRings.clear(); this.scripts.clear(); this.operationGroups.clear(); this.operations.clear(); this.connecting = false;
      }
      if (task) this.finishCollection(task, "detached", { cleanup: { complete: cleanupErrors.length === 0,
        ...(cleanupErrors.length ? { errors: [...cleanupErrors] } : {}) } });
    }
    return { detached: true, cleanupErrors: [...cleanupErrors], cleanupWarnings, cleanupAcknowledged: cleanupErrors.length === 0, resumedEventObserved };
  }
  // T1: anonymous/eval scripts (empty URL) used to fill the 200-row cap and hide game.js.
  // Named URLs sort first; `filter` is a substring (or a regex with regex:true).
  async scriptsList(filter = "", { regex = false, includeAnonymous = false, limit = 50 } = {}) {
    this.connected();
    let test = s => s.url.includes(filter);
    if (regex) { const re = new RegExp(filter); test = s => re.test(s.url); }
    const cap = Math.min(200, Math.max(1, Math.floor(+limit) || 50));
    const named = [], anonymous = [];
    let total = 0, anonymousHidden = 0;
    for (const script of this.scripts.values()) {
      if (!test(script)) continue;
      if (!script.url && !includeAnonymous) { anonymousHidden++; continue; }
      total++;
      const rows = script.url ? named : anonymous;
      if (rows.length < cap) rows.push(script);
    }
    const out = { scripts: named.concat(anonymous.slice(0, cap - named.length)), total, truncated: total > cap, anonymousHidden };
    if (out.truncated) out.note = `${total} matches, showing ${cap}: narrow filter (or use regex:true), or raise limit (max 200).`;
    return out;
  }
  // For a shorthand path, multiple versions of the same file are distinct URLs.
  async source(scriptId, startLine, count, { url, endLine } = {}) {
    if (!scriptId && url) {
      const exact = /^(?:[a-z][a-z\d+.-]*:|\/)|[?#]/i.test(url);
      const matches = new Map();
      for (const script of this.scripts.values()) {
        if (!script.url) continue;
        const clippedPath = script[clippedScriptPath];
        if (exact) {
          if (clippedPath === undefined && script.url === url) matches.set(script.url, script);
        } else {
          const pathname = clippedPath ?? sourcePath(script.url);
          if (pathname !== url && !pathname.endsWith(`/${url}`)) continue;
          if (clippedPath !== undefined) throw Error(`Script path ${clip(url, 200)} matches a truncated URL; use scriptId from debugger_scripts`);
          matches.set(script.url, script);
        }
      }
      if (matches.size > 1) throw Error(`Ambiguous script path ${clip(url, 200)}; use an exact URL or scriptId from debugger_scripts`);
      const [pick] = matches.values();
      if (!pick) throw Error(`No parsed script with url ${clip(url, 200)}; list it with debugger_scripts {filter}`);
      scriptId = pick.scriptId;
    }
    if (!scriptId) throw Error("debugger_source needs scriptId, or url (+ startLine/endLine)");
    if (endLine) count = Math.min(200, Math.max(1, endLine - startLine + 1));
    const script = this.scripts.get(scriptId);
    if (!script) throw Error("Unknown/stale scriptId; list scripts again");
    const client = this.connected(), generation = this.attachGeneration;
    const r = await client.send("Debugger.getScriptSource", { scriptId });
    this.assertAttachment(client, generation);
    if (this.scripts.get(scriptId) !== script) throw Error("Script changed during debugger_source; list scripts again");
    const lines = (r.scriptSource || "").split("\n");
    const startIdx = startLine - 1;
    const pastEnd = startIdx >= lines.length;
    const excerpt = pastEnd ? [] : lines.slice(startIdx, startIdx + count);
    return { scriptId, url: script.url, ...(script[clippedScriptPath] !== undefined && { urlTruncated: true }),
      startLine, totalLines: lines.length,
      ...(pastEnd ? { note: `startLine ${startLine} is past the script end (${lines.length} lines); source is empty.` } : {}),
      source: excerpt.map((s, i) => `${startLine + i}: ${clip(s, 1000)}`).join("\n") };
  }
  // Remove the CDP breakpoint behind `bp` by id even when it never resolved (T4): an
  // unresolved URL breakpoint is still armed in Chrome with its old condition.
  async dropBreakpoint(bp) {
    const client = this.connected(), generation = this.attachGeneration;
    await client.send("Debugger.removeBreakpoint", { breakpointId: bp.id });
    this.assertAttachment(client, generation);
    this.breakpoints.delete(bp.id); this.logpoints.delete(bp.logpoint);
    if (bp.logpoint) {
      const key = logpointRingKey(this.generation, bp.logpoint);
      const expression = `(function(key){var R=globalThis.__apexDbgLog;if(!R)return false;delete R[key];if(!Object.keys(R).length)delete globalThis.__apexDbgLog;return true})(${JSON.stringify(key)})`;
      try {
        const result = await client.send("Runtime.evaluate", { expression, returnByValue: true, silent: true }, 5000);
        if (result?.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "page evaluation failed");
        this.assertAttachment(client, generation);
        this.logpointRings.delete(bp.logpoint);
      } catch {}
    }
  }
  breakpointAt(url, line, column = 1) {
    return [...this.breakpoints.values()].find(b => b.url === url && b.line === line && b.column === column);
  }
  async setBreakpoint(url, line, column = 1, condition = "", extra = {}, installing) {
    const client = this.connected(), generation = this.attachGeneration;
    const same = this.breakpointAt(url, line, column);
    if (same) await this.dropBreakpoint(same).catch(e => { throw Error(`Cannot replace breakpoint ${same.id} (old condition may still be armed): ${e.message}`); });
    this.assertAttachment(client, generation);
    if (this.breakpoints.size >= 100) throw Error("Breakpoint limit 100 reached; remove unused breakpoints");
    const spec = breakpointTarget(url, this.target);
    const conditionWarning = validateBreakpointCondition(condition);
    // A background collection can be detached before CDP acknowledges the
    // breakpoint. Keep its ring key available to detach cleanup.
    if (installing) {
      this.logpointRings.add(extra.logpoint);
      installing(extra.logpoint);
    }
    const r = await client.send("Debugger.setBreakpointByUrl", { ...spec, lineNumber: line - 1,
      columnNumber: column - 1, condition });
    this.assertAttachment(client, generation);
    const bp = { id: r.breakpointId, url, ...(spec.urlRegex ? { urlRegex: spec.urlRegex } : spec.url !== url ? { resolvedUrl: spec.url } : {}),
      line, column, condition: clip(condition, 300), locations: [], ...extra };
    this.breakpoints.set(bp.id, bp);
    if (bp.logpoint) this.logpointRings.add(bp.logpoint);
    for (const p of (r.locations || []).slice(0, 5)) this.resolveBreakpoint(bp.id, p);
  const warnings = [];
    if (conditionWarning) warnings.push(conditionWarning);
    if (!bp.locations.length) {
      const base = url.split(/[?#]/)[0].split("/").pop();
      const near = [...this.scripts.values()].filter(s => s.url && base && s.url.split(/[?#]/)[0].endsWith(base)).map(s => s.url);
      const re = spec.urlRegex && new RegExp(spec.urlRegex);
      warnings.push(near.length && !near.some(u => re ? re.test(u) : u === spec.url)
        ? `NO LOCATIONS: no parsed script has this exact URL. Use one of these exact URLs: ${[...new Set(near)].slice(0, 5).join(" | ")}`
        : "NO LOCATIONS: the script is not parsed yet (it resolves on load) or the URL is wrong. Check debugger_scripts {filter} for the exact URL; a line past the script's end also never resolves.");
    }
    if (warnings.length) bp.warning = warnings.join(" ");
    return bp;
  }
  async removeBreakpoint(id) {
    const bp = this.breakpoints.get(id);
    if (!bp) throw Error("Breakpoint is not owned by this session");
    await this.dropBreakpoint(bp);
    return { removed: id };
  }
  async control(action, token, waitMs) {
    const methods = { pause: "Debugger.pause", resume: "Debugger.resume", over: "Debugger.stepOver", into: "Debugger.stepInto", out: "Debugger.stepOut" };
    const client = this.connected(), generation = this.attachGeneration;
    if (action === "cancel") {
      const requested = [...this.operations.values()].filter(activeOperation);
      // Termination can arrive after a script returns or while its promise is idle.
      // An acknowledgement is not the result of any particular evaluation.
      await client.send("Runtime.terminateExecution");
      this.assertAttachment(client, generation);
      for (const operation of requested) {
        operation.cancelRequested = true;
        setTimeout(() => this.forceCancelOperation(operation, client, generation), 5000);
      }
      return { ...this.state(), note: "Termination request acknowledged. Read debugger_state for the evaluation outcome." };
    }
    if (action === "resume") {
      if (!token) {
        if (!this.pause) throw Error("Cannot resume: the target is not paused. Read debugger_state.");
        token = this.pause.token;
      }
      this.paused(token);
    } else if (action !== "pause") this.paused(token);
    else if (this.pause) return this.state();
    const before = this.pause?.token;
    const step = ["over", "into", "out"].includes(action);
    const waitBudget = waitMs === undefined && (step || action === "pause") ? 1500 : waitMs;
    await client.send(methods[action]);
    this.assertAttachment(client, generation);
    // CDP events, not command acknowledgments, prove the new pause. If resumed
    // has not arrived yet, remove the old frame handles before returning.
    if (action !== "pause" && this.pause?.token === before) { this.resetPause(); this.markOperations("paused", "pending"); }
    // Steps, pause requests and an explicit resume waitMs wait for the next pause token.
    const shouldWait = waitBudget > 0 && (step || action === "pause" || (action === "resume" && waitMs !== undefined));
    const waitEnded = shouldWait ? await this.waitForPause(waitBudget) : null;
    this.assertAttachment(client, generation);
    // Some inspectors send "other" for a step. Infer it only from a new
    // pause observed by this acknowledged, waiting control request.
    if (step && waitEnded === "paused" && this.pause?.reason === "other" && !this.pause.hitBreakpoints.length && this.pause.token !== before) this.pause.cause = "step";
    const st = this.state();
    if (step && !st.paused) st.note = waitBudget > 0
      ? `No pause within ${waitBudget} ms of the step: execution ran on (the stepped frame returned to non-JS) or is still running. Read debugger_state.`
      : "Step sent without waiting. Read debugger_state for the next pause.";
    if (action === "resume" && waitMs !== undefined && waitBudget > 0 && !st.paused) {
      st.note = `No pause within ${waitBudget} ms after resume. Read debugger_state.`;
    }
    return st;
  }
  async exceptions(state) { await this.connected().send("Debugger.setPauseOnExceptions", { state }); return { state }; }
  async evaluate(token, frame, expression, allowSideEffects = false, { diagnostic = false } = {}) {
    const pause = this.paused(token), callFrame = pause.frames[frame];
    if (!callFrame) throw Error("Unknown frame index");
    // An evaluation can change state before it throws or times out.
    this.propertySnapshots = new Map();
    const result = await this.connected().send("Debugger.evaluateOnCallFrame", { callFrameId: callFrame.callFrameId,
      expression, silent: true, throwOnSideEffect: !allowSideEffects, returnByValue: false,
      generatePreview: true, objectGroup: token, timeout: 1000 }, 2000);
    this.paused(token);
    const refused = !allowSideEffects && result.exceptionDetails && /side.?effect/i.test(JSON.stringify(result.exceptionDetails));
    const hint = refused
      ? "Refused as a possible side effect (V8 also treats localStorage/sessionStorage and similar reads as side-effecting). If the read is intended, retry with allowSideEffects:true."
      : undefined;
    const compact = {
      result: this.remember(result.result), summary: previewSummary(result.result), ok: !result.exceptionDetails,
      ...(result.exceptionDetails ? { exception: summarizeExceptionDetails(result.exceptionDetails),
        ...(diagnostic ? { exceptionDetails: result.exceptionDetails } : {}) } : {}),
      ...(hint ? { hint } : {}),
    };
    return compact;
  }
  releaseOperationGroup(client, objectGroup) {
    if (!objectGroup || !this.operationGroups.has(objectGroup)) return Promise.resolve();
    return client.send("Runtime.releaseObjectGroup", { objectGroup }, 1000).catch(() => {}).finally(() => {
      this.operationGroups.delete(objectGroup);
    });
  }
  forceCancelOperation(operation, client, generation) {
    if (!this.ownsAttachment(client, generation) || !activeOperation(operation) || !operation.cancelRequested) return;
    if (!operation.objectGroup || !this.operationGroups.has(operation.objectGroup)) return;
    const objectGroup = operation.objectGroup;
    this.releaseOperationGroup(client, objectGroup).then(() => {
      if (this.ownsAttachment(client, generation) && activeOperation(operation)) {
        Object.assign(operation, { status: "cancelled", error: "Execution was terminated" });
        this.notifyOperationWaiters();
      }
    });
  }
  async properties(token, objectId, offset, limit, { snapshot = false, snapshotId } = {}) {
    if (snapshot && snapshotId) throw Error("Pass snapshot:true to create a snapshot or snapshotId to read it");
    this.paused(token);
    if (!this.objects.has(objectId)) throw Error("Object is not owned by the current pause");
    const snapshots = this.propertySnapshots;
    const page = (rows, id) => {
      // An object handle becomes owned only when its descriptor is returned.
      const properties = rows.slice(offset, offset + limit).map(row => propertyDescriptor(row, value => this.remember(value)));
      return { total: rows.length, properties,
        ...(id && { snapshotId: id, nextOffset: offset + properties.length < rows.length ? offset + properties.length : null }) };
    };
    if (snapshotId) {
      const saved = snapshots.get(snapshotId);
      if (!saved || saved.token !== token || saved.objectId !== objectId) {
        throw Error("Unknown or stale property snapshot for this pause and object; read the object again");
      }
      return page(saved.rows, snapshotId);
    }
    const result = await this.connected().send("Runtime.getProperties", { objectId, ownProperties: true, generatePreview: false });
    this.paused(token);
    const rows = result.result || [];
    const live = () => ({ ...page(rows), exceptionDetails: result.exceptionDetails });
    if (!snapshot || result.exceptionDetails) return live();
    if (snapshots !== this.propertySnapshots) throw Error("Property snapshot was invalidated during the read; read the object again");
    const tooLarge = () => ({ ...live(), snapshotUnavailable: "too-large" });
    if (rows.length > PROPERTY_SNAPSHOT_MAX_ROWS) return tooLarge();
    const retained = rows.map(row => propertyDescriptor(row, boundedRemote));
    if (Buffer.byteLength(JSON.stringify(retained)) > PROPERTY_SNAPSHOT_MAX_BYTES) return tooLarge();
    const id = randomUUID();
    if (snapshots.size >= PROPERTY_SNAPSHOT_LIMIT) snapshots.delete(snapshots.keys().next().value);
    snapshots.set(id, { token, objectId, rows: retained });
    return page(retained, id);
  }
  // T14a: a pause whose Debugger.resumed never arrived must not block runs forever. Probe it:
  // a real frame id fails once the page is no longer stopped there; a frameless synthetic pause is
  // probed with resume, which either releases it or reports the thread is already running.
  async verifyPause() {
    const pause = this.pause; if (!pause) return;
    const client = this.connected(), generation = this.attachGeneration;
    const frame = pause.frames[0];
    let pauseEnded = false;
    try {
      if (frame) await client.send("Debugger.evaluateOnCallFrame", { callFrameId: frame.callFrameId, expression: "0", throwOnSideEffect: true, silent: true }, 1500);
      else {
        await client.send("Debugger.resume", {}, 1500);
        pauseEnded = true;
      }
    } catch (e) {
      pauseEnded = /call frame|not paused|while paused|invalid/i.test(e.message);
    }
    this.assertAttachment(client, generation);
    if (pauseEnded && this.pause === pause) {
      this.resetPause();
      this.markOperations("paused", "pending");
    }
  }
  async runTool(expression, awaitPromise, timeoutMs) {
    const client = this.connected(), generation = this.attachGeneration;
    this.requireRunCapacity();
    if (this.pause) await this.verifyPause();
    this.assertAttachment(client, generation);
    return this.run(expression, awaitPromise, timeoutMs);
  }
  requireRunCapacity() {
    if (this.operationGroups.size >= MAX_RUN_GROUPS) {
      throw Error(`Debugger run capacity is full (${MAX_RUN_GROUPS} unsettled executions or cleanup groups). Check debugger_state; wait for replies or detach.`);
    }
  }
  run(expression, awaitPromise = false, timeoutMs = 600000, onComplete) {
    const client = this.connected(), attachGeneration = this.attachGeneration;
    if (this.pause) throw Error("Use debugger_evaluate while paused");
    this.requireRunCapacity();
    // T5: a pending/unknown run no longer blocks. It is marked abandoned (its late result is
    // dropped); the page JS it started is NOT cancelled.
    const abandoned = [];
    for (const o of this.operations.values()) if (["pending", "unknown"].includes(o.status)) { o.status = "abandoned"; abandoned.push(o.id); }
    const id = ++this.operationSequence, generation = this.generation;
    const objectGroup = `${generation}:run:${id}`;
    this.operationGroups.add(objectGroup);
    const operation = { id, status: "pending", startedAt: Date.now(), objectGroup }; this.operations.set(id, operation);
    if (this.operations.size > 10) this.operations.delete(this.operations.keys().next().value);
    if (abandoned.length) this.notifyOperationWaiters();
    // T9: a response past timeoutMs marks the op timedOut/unknown but stays tracked; a late
    // response (the page finished after the deadline) still lands here.
    let completion;
    const canSettle = () => this.ownsAttachment(client, attachGeneration) && activeOperation(operation);
    const settle = (err, r, late = false) => {
      const terminated = err && /^execution (?:was )?terminated\.?$/i.test(err.message);
      const sent = !(err instanceof CdpRequestNotSent);
      if (err && sent && !terminated && !late && !(err instanceof CdpResponseError)) {
        if (canSettle()) Object.assign(operation, { status: "unknown", error: clip(err.message), ...(/timed out/.test(err.message) ? { timedOut: true } : {}) });
        return;
      }
      // Late replies still own remote Error handles, even if their operation
      // was abandoned/cancelled in the meantime. Release each group once.
      if (completion || !this.ownsAttachment(client, attachGeneration)) return completion;
      completion = (async () => {
        let cleanupError;
        const acknowledgeCleanup = error => {
          if (error || !this.ownsAttachment(client, attachGeneration)) return;
          this.operationGroups.delete(objectGroup);
          delete operation.cleanupError;
        };
        try {
          // Keep the late reply tied to this group after the response budget expires.
          if (sent) await client.send("Runtime.releaseObjectGroup", { objectGroup }, 1000, acknowledgeCleanup);
          acknowledgeCleanup();
        } catch (e) { if (this.operationGroups.has(objectGroup)) cleanupError = clip(e.message); }
        // Completed/exception means cleanup settled, so clients never race GC
        // against release. Unknown executions keep ownership until late reply
        // or detach; neither timeout nor abandonment cancels page JavaScript.
        if (canSettle()) {
          try {
            const outcome = err ? { status: terminated ? "cancelled" : "unknown", error: clip(err.message) }
              : { status: r.exceptionDetails ? "exception" : "completed", result: operationResult(r, id) };
            Object.assign(operation, outcome, operation.timedOut ? { late: true } : {}, cleanupError ? { cleanupError } : {});
            if (!err || terminated) onComplete?.();
          } catch (e) {
            Object.assign(operation, { status: "unknown", error: `Could not retain operation result: ${clip(e.message)}`,
              ...(cleanupError ? { cleanupError } : {}) });
          }
          this.notifyOperationWaiters();
        }
      })();
      return completion;
    };
    // Deliberately not awaited: a breakpoint inside the expression must not
    // prevent a later MCP request from inspecting and resuming it.
    client.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true,
      generatePreview: false, objectGroup }, timeoutMs, (err, result) => settle(err, result, true)).then(r => settle(null, r), e => settle(e));
    return { operationId: id, status: "pending", timeoutMs, ...(abandoned.length ? { abandoned } : {}), note: "Inspect debugger_state; a response timeout does not cancel JavaScript execution (timedOut ops still report a late result)." };
  }
}
Object.assign(DebugSession.prototype, traceMethods(), workflowMethods(), profileMethods());
