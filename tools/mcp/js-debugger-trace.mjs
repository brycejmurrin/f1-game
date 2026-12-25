// @doc Non-pausing debugger tools: logpoints, exception log, listener counts, live-object counts (CDP).
// CDP contracts: Debugger.setBreakpointByUrl/paused, DOMDebugger.getEventListeners, Runtime.queryObjects
// (https://chromedevtools.github.io/devtools-protocol/).
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { saveOutputArtifact } from "../agent/output.mjs";
import { DEBUGGER_RESULT_BYTES } from "./js-debugger-workflow.mjs";

const clip = (s, max = 2000) => String(s ?? "").slice(0, max);
const RING = "__apexDbgLog";
const CLEAR_SNAPSHOT_CHARS = 2 * 1024 * 1024; // Leave room below the CDP message limit.
const CLEAR_STATUS_BYTES = 2048; // Enough for the escaped, clipped CDP diagnostic and flags.

function retainClearSnapshot(body, root, durable) {
  const serialized = JSON.stringify(body);
  const inline = Buffer.byteLength(serialized, "utf8") + CLEAR_STATUS_BYTES <= DEBUGGER_RESULT_BYTES;
  if (inline && !durable) return body;
  let artifact;
  try {
    artifact = saveOutputArtifact(serialized, { root, tool: "debugger-logpoint-clear" });
  } catch (e) {
    throw Error(`Could not retain logpoint snapshot (${clip(e.message, 300)}). No logpoint hits were cleared.`);
  }
  if (inline) return { ...body, artifact };
  const receipt = { cleared: false, truncated: true, artifact, logpointCount: body.logpoints.length,
    note: 'Read the pre-clear snapshot with output_read {artifact: artifact.path, format:"page"}.' };
  const summary = { ...receipt, logpoints: body.logpoints.map(({ items, ...row }) => ({ ...row, items: [], itemsInArtifact: items.length })) };
  return Buffer.byteLength(JSON.stringify(summary), "utf8") + CLEAR_STATUS_BYTES <= DEBUGGER_RESULT_BYTES ? summary : receipt;
}

function retainExceptionLog(body) {
  const serialized = JSON.stringify(body);
  if (Buffer.byteLength(serialized, "utf8") <= DEBUGGER_RESULT_BYTES) return body;
  let artifact;
  try {
    artifact = saveOutputArtifact(serialized, {
      root: fileURLToPath(new URL("../..", import.meta.url)), tool: "debugger-exception-log",
    });
  } catch (e) {
    throw Error(`Could not retain exception log (${clip(e.message, 300)}). Entries are still available. Retry read, clear or stop.`);
  }
  const { entries, ...receipt } = body;
  return { ...receipt, entries: [], entriesInArtifact: entries.length, truncated: true, artifact,
    note: 'Read the saved exceptions with output_read {artifact:artifact.path, format:"collection", pointer:"/entries"}.' };
}

function exceptionMessage(data) {
  const value = data?.description ?? data?.unserializableValue ??
    (data && Object.hasOwn(data, "value") ? String(data.value) : data?.type === "undefined" ? "undefined" : "");
  return clip(String(value).split("\n")[0], 300);
}

// Public logpoint IDs repeat across sessions. The attached target can host several sessions.
export const logpointRingKey = (generation, id) => `${generation}:${id}`;

// Page-side ring: the breakpoint condition pushes the value and returns false, so the
// page never pauses. Condition source runs in the paused-frame scope, so locals resolve.
// The user expression is evaluated FIRST, in an arrow (keeps `this`/`arguments`), and every
// helper name is __apexDbg-prefixed: a `var G` here once shadowed the game's own `G` façade,
// so `G.state` recorded "undefined".
export function logpointCondition(ringKey, expression, maxHits, maxChars) {
  const key = JSON.stringify(ringKey);
  return `(()=>{var __apexDbgV,__apexDbgS;try{__apexDbgV=(${expression}\n);__apexDbgS=typeof __apexDbgV==="number"?(isFinite(__apexDbgV)?__apexDbgV:String(__apexDbgV)):typeof __apexDbgV==="string"?__apexDbgV:(typeof __apexDbgV==="object"&&__apexDbgV!==null?JSON.stringify(__apexDbgV):String(__apexDbgV));`
    + `if(typeof __apexDbgS==="string"&&__apexDbgS.length>${maxChars})__apexDbgS=__apexDbgS.slice(0,${maxChars});}catch(__apexDbgE){__apexDbgS="!err: "+String(__apexDbgE&&__apexDbgE.message||__apexDbgE).slice(0,${maxChars})}`
    + `try{var __apexDbgG=globalThis,__apexDbgR=__apexDbgG.${RING}||(Object.defineProperty(__apexDbgG,"${RING}",{value:{},configurable:true}),__apexDbgG.${RING}),`
    + `__apexDbgL=__apexDbgR[${key}]||(__apexDbgR[${key}]={n:0,items:[]});`
    + `__apexDbgL.n++;if(__apexDbgL.items.length>=${maxHits})__apexDbgL.items.shift();__apexDbgL.items.push({i:__apexDbgL.n,t:Math.round(performance.now()),v:__apexDbgS});}catch(__apexDbgE){}return false})()`;
}

// True when exception-log mode recorded the event and should attempt to resume it.
export function recordException(session, event) {
  const log = session.exceptionLog;
  if (!log || log.stopped || !["exception", "promiseRejection"].includes(event.reason)) return false;
  const top = (event.callFrames || []).slice(0, 5).map(f => `${f.functionName || "(anon)"} ${f.url || session.scripts.get(f.location.scriptId)?.url || f.location.scriptId}:${f.location.lineNumber + 1}:${f.location.columnNumber + 1}`);
  const message = exceptionMessage(event.data);
  const f0 = event.callFrames?.[0];
  const source = f0 && (f0.url || session.scripts.get(f0.location.scriptId)?.url);
  const location = f0 && { url: source ? clip(source.split(/[?#]/, 1)[0], 1000) : null,
    scriptId: clip(f0.location.scriptId, 100), line: f0.location.lineNumber + 1, column: (f0.location.columnNumber ?? 0) + 1 };
  log.total++;
  log.counts[message] = (log.counts[message] || 0) + 1;
  if (Object.keys(log.counts).length > 50) delete log.counts[Object.keys(log.counts)[0]];
  if (log.entries.length >= log.max) log.entries.shift();
  log.entries.push({ n: log.total, reason: event.reason, uncaught: event.data?.uncaught ?? null, message,
    at: f0 ? `${source || f0.location.scriptId}:${f0.location.lineNumber + 1}` : null, stack: top, ...(location && { location }) });
  return true;
}

export function traceMethods() {
  return {
    notPaused() { if (this.pause) throw Error("Page is paused: resume first (this tool evaluates on the running page)"); },
    async setLogpoint({ url, line, column = 1, expression, maxHits = 100, maxChars = 200 }, installing) {
      const cdp = this.connected(), generation = this.attachGeneration;
      this.notPaused();
      const id = `lp${++this.logpointSequence}`;
      const key = logpointRingKey(this.generation, id);
      const bp = await this.setBreakpoint(url, line, column, logpointCondition(key, expression, maxHits, maxChars), { logpoint: id }, installing);
      this.assertAttachment(cdp, generation);
      this.logpoints.set(id, { id, breakpointId: bp.id, url, line, column, expression: clip(expression, 300), maxHits, maxChars });
      return { id, breakpointId: bp.id, locations: bp.locations, ...(bp.warning ? { warning: bp.warning } : {}),
        note: "Never pauses. Read with debugger_logpoint_read; remove with debugger_remove_breakpoint {id:breakpointId}. Ring lives in the page and is lost on reload." };
    },
    async readLogpoints({ id, clear = false, limit = 50, recoveryDigest } = {}) {
      const cdp = this.connected(), generation = this.attachGeneration;
      this.notPaused();
      const ids = id ? [id] : [...this.logpoints.keys()];
      if (id && !this.logpoints.has(id)) throw Error("Unknown logpoint id; set one with debugger_logpoint");
      const ringKeys = ids.map(id => [id, logpointRingKey(this.generation, id)]);
      const token = clear ? randomUUID() : null;
      const expr = `(function(keys,limit,token,budget){var R=globalThis.${RING}||{},o={},size=0;for(var [id,key] of keys){var L=R[key];`
        + `o[id]=L?{hits:L.n,retained:L.items.length,items:L.items.slice(-limit)}:{hits:0,retained:0,items:[]};`
        + `if(token&&(size+=JSON.stringify(o[id]).length+id.length+4)>budget)return null}`
        + `if(token)for(var [id,key] of keys){if(o[id].hits)R[key].clearToken=token}return o})(${JSON.stringify(ringKeys)},${limit},${JSON.stringify(token)},${CLEAR_SNAPSHOT_CHARS})`;
      const r = await cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true, silent: true }, 5000);
      this.assertAttachment(cdp, generation);
      if (r.exceptionDetails) throw Error(`Logpoint read failed: ${clip(r.exceptionDetails.text)}`);
      const snapshot = r.result?.value;
      if (snapshot === null && clear) throw Error("Logpoint snapshot exceeds the transport budget. Limit the read or select a logpoint ID before clearing.");
      if (!snapshot || typeof snapshot !== "object" || ids.some(k => {
        const row = snapshot[k];
        return !Number.isSafeInteger(row?.hits) || row.hits < 0 || !Array.isArray(row.items);
      })) throw Error("CDP did not return a complete logpoint snapshot");
      const body = { logpoints: ids.map(k => ({ ...this.logpoints.get(k), ...snapshot[k] })), cleared: false };
      if (!clear) return body;
      const watermarks = ringKeys.filter(([id]) => snapshot[id].hits).map(([id, key]) => [key, snapshot[id].hits]);
      // A keyed clear that discards hits needs a restart receipt even when the selected items fit inline.
      const retained = retainClearSnapshot(body, this.evidenceRoot, recoveryDigest && watermarks.length > 0);
      const evidence = retained.artifact && this.registerLogpointClearEvidence(cdp, generation, retained.artifact, {
        id, logpointCount: body.logpoints.length, recoveryDigest,
      });
      if (evidence) retained.receiptId = evidence.receiptId;
      if (!watermarks.length) {
        evidence?.finish("cleared");
        return { ...retained, cleared: true };
      }
      // Validate the entire snapshot first. A reload or a competing clear can replace a ring.
      // Discard only captured hits and renumber new ones as if recording continued after clear.
      const trim = `(function(marks,token){var R=globalThis.${RING}||{};for(var [key,n] of marks){var L=R[key];`
        + `if(!L||L.clearToken!==token||L.n<n)return false}for(var [key,n] of marks){var L=R[key];`
        + `L.items=L.items.filter(item=>item.i>n);L.items.forEach(item=>item.i-=n);L.n-=n;delete L.clearToken}`
        + `return true})(${JSON.stringify(watermarks)},${JSON.stringify(token)})`;
      let trimSent = false;
      try {
        this.notPaused();
        trimSent = true;
        const result = await cdp.send("Runtime.evaluate", { expression: trim, returnByValue: true, silent: true }, 5000);
        this.assertAttachment(cdp, generation);
        if (result.exceptionDetails || typeof result.result?.value !== "boolean") throw Error("CDP did not acknowledge logpoint clear");
        if (!result.result.value) {
          evidence?.finish("snapshot-changed");
          return { ...retained, ok: false, clearStatus: "snapshot-changed", error: "Logpoint rings changed before clear. The captured snapshot is available." };
        }
      } catch (e) {
        const status = trimSent ? "unconfirmed" : "not-dispatched";
        evidence?.finish(status);
        const outcome = trimSent ? "could not be confirmed" : "did not run";
        return { ...retained, ok: false, cleared: trimSent ? null : false, clearStatus: status,
          error: `Logpoint clear ${outcome} (${clip(e.message, 300)}). The captured snapshot is available.` };
      }
      evidence?.finish("cleared");
      return { ...retained, cleared: true };
    },
    async exceptionLogControl({ action, state = "all", max = 100 }) {
      const cdp = this.connected(), generation = this.attachGeneration;
      if (action === "start") {
        if (!["all", "uncaught"].includes(state)) throw Error("state must be all (caught+uncaught) or uncaught");
        const previous = this.exceptionLog;
        if (previous?.stopped && previous.entries.length) throw Error("The stopped exception log has retained entries. Retry read, clear or stop before starting a new log.");
        const next = this.exceptionLog = { state, max, total: 0, counts: Object.create(null), entries: [] };
        try {
          await cdp.send("Debugger.setPauseOnExceptions", { state });
          this.assertAttachment(cdp, generation);
        } catch (error) {
          if (this.exceptionLog === next) this.exceptionLog = previous;
          throw error;
        }
        return { started: true, state, max, note: "Exception pauses are recorded and auto-resumed. If resume fails, inspect the pause and token with debugger_state." };
      }
      const log = this.exceptionLog;
      if (!log) { if (action === "stop") return { stopped: true, active: false }; throw Error("Exception log is not running; call with action:start"); }
      if (action === "stop" && !log.stopped) {
        // Exceptions can still arrive while CDP is armed. Keep recording and auto-resuming
        // until the remote mode change is acknowledged, so a failed stop remains retryable.
        await cdp.send("Debugger.setPauseOnExceptions", { state: "none" });
        this.assertAttachment(cdp, generation);
        log.stopped = true;
      }
      const body = retainExceptionLog({ active: !log.stopped, state: log.state, total: log.total, retained: log.entries.length,
        counts: log.counts, entries: log.entries, ...(log.stopped ? { stopped: true } : {}), ...(action === "clear" ? { cleared: true } : {}) });
      if (action === "clear") Object.assign(log, { total: 0, counts: Object.create(null), entries: [] });
      if (action === "stop") this.exceptionLog = null;
      return body;
    },
    async listeners({ target = "window", detail = 0 }) {
      this.connected(); this.notPaused();
      const sel = JSON.stringify(target);
      const expression = target === "window" ? "window" : target === "document" ? "document" : `document.querySelector(${sel})`;
      const group = "apex-dbg-listeners";
      try {
        const o = await this.cdp.send("Runtime.evaluate", { expression, objectGroup: group, silent: true }, 5000);
        if (o.exceptionDetails || !o.result?.objectId) throw Error(`Target ${target} did not resolve to an object`);
        const { listeners } = await this.cdp.send("DOMDebugger.getEventListeners", { objectId: o.result.objectId }, 5000);
        const byType = Object.create(null);
        for (const l of listeners) byType[l.type] = (byType[l.type] || 0) + 1;
        return { target, total: listeners.length, byType: { ...byType },
          ...(detail ? { listeners: listeners.slice(0, detail).map(l => ({ type: l.type, capture: l.useCapture, once: l.once, passive: l.passive,
            url: this.scripts.get(l.scriptId)?.url || null, line: l.lineNumber + 1, column: l.columnNumber + 1 })) } : {}) };
      } finally { this.cdp?.send("Runtime.releaseObjectGroup", { objectGroup: group }).catch(() => {}); }
    },
    async instances({ expression }) {
      this.connected(); this.notPaused();
      const group = "apex-dbg-instances";
      try {
        const proto = await this.cdp.send("Runtime.evaluate", { objectGroup: group, silent: true,
          expression: `(function(){var x=(${expression}\n);return typeof x==="function"?x.prototype:x})()` }, 5000);
        if (proto.exceptionDetails || !proto.result?.objectId) {
          const primitive = proto.result?.type && proto.result.type !== "object" && proto.result.type !== "function";
          const detail = primitive
            ? `got ${proto.result.type}${proto.result.value !== undefined ? ` (${clip(String(proto.result.value), 80)})` : ""}`
            : clip(proto.exceptionDetails?.exception?.description || proto.exceptionDetails?.text, 300);
          throw Error(`Expression did not give a constructor/prototype object${detail ? `: ${detail}` : ""}`);
        }
        const { objects } = await this.cdp.send("Runtime.queryObjects", { prototypeObjectId: proto.result.objectId, objectGroup: group }, 30000);
        const n = await this.cdp.send("Runtime.callFunctionOn", { objectId: objects.objectId, functionDeclaration: "function(){return this.length}", returnByValue: true }, 10000);
        return { expression: clip(expression, 300), count: n.result?.value ?? null,
          note: "Counts objects whose prototype chain includes the prototype (subclasses too); V8 runs a GC first." };
      } finally { this.cdp?.send("Runtime.releaseObjectGroup", { objectGroup: group }).catch(() => {}); }
    },
  };
}

// --- realtime CDP profiling (D·W25a; was js-debugger-profile.mjs; folded to avoid tools/README hold) ---

/** Strip origin so game URLs collapse to repo paths (http://127.0.0.1:3456/js/game.js?v=dev → js/game.js). */
export function shortUrl(url = "") {
  return String(url).replace(/^.*?\/\/[^/]+\//, "").replace(/[?#].*$/, "") || "(native)";
}

function callKey(frame) {
  const name = frame?.functionName || "(anon)";
  const url = shortUrl(frame?.url);
  const line = Number.isInteger(frame?.lineNumber) ? frame.lineNumber + 1 : 0;
  return `${name} ${url}:${line}`;
}

/**
 * Summarise a V8 CPU profile (Profiler.stop). Self = samples on the node; inclusive walks parents once per sample.
 * @param {object} profile CDP Profile
 * @param {{ top?: number }} [opts]
 */
export function summarizeCpuProfile(profile, { top = 20 } = {}) {
  if (!profile?.nodes || !Array.isArray(profile.samples)) {
    throw Error("CPU profile missing nodes/samples");
  }
  const byId = new Map(profile.nodes.map(n => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of (n.children || [])) parent.set(c, n.id);
  const selfUs = new Map();
  const deltas = profile.timeDeltas || [];
  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i], dt = deltas[i] || 0;
    selfUs.set(id, (selfUs.get(id) || 0) + dt);
  }
  const totalUs = [...selfUs.values()].reduce((a, b) => a + b, 0);
  const byFn = new Map(), byFile = new Map(), incl = new Map();
  for (const [id, us] of selfUs) {
    const n = byId.get(id);
    if (!n) continue;
    const k = callKey(n.callFrame);
    byFn.set(k, (byFn.get(k) || 0) + us);
    const f = shortUrl(n.callFrame?.url);
    byFile.set(f, (byFile.get(f) || 0) + us);
    const seen = new Set();
    let cur = id;
    while (cur != null) {
      const node = byId.get(cur);
      if (!node) break;
      const ik = callKey(node.callFrame);
      if (!seen.has(ik)) { seen.add(ik); incl.set(ik, (incl.get(ik) || 0) + us); }
      cur = parent.get(cur);
    }
  }
  const toMs = us => Math.round(us / 1000);
  const sortTop = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n)
    .map(([name, us]) => ({ name, ms: toMs(us), pct: totalUs ? +(100 * us / totalUs).toFixed(1) : 0 }));
  const excludeRoot = ([k]) => !/^\((root|program|idle|garbage collector)\)/.test(k);
  return {
    kind: "cpu",
    samples: profile.samples.length,
    nodes: profile.nodes.length,
    totalMs: toMs(totalUs),
    startTime: profile.startTime,
    endTime: profile.endTime,
    byFile: sortTop(byFile, Math.min(15, top)),
    byFnSelf: sortTop(byFn, top),
    byFnIncl: sortTop(new Map([...incl].filter(excludeRoot)), top),
  };
}

/**
 * Rank individual CPU sample gaps at or above thresholdMs, keeping the earliest exact ties.
 * @param {object} profile
 * @param {{ thresholdMs?: number, maxWindows?: number }} [opts]
 */
export function hitchWindowsFromCpuProfile(profile, { thresholdMs = 50, maxWindows = 10 } = {}) {
  if (!profile?.nodes || !Array.isArray(profile.samples)) return { windows: [], thresholdMs };
  const byId = new Map(profile.nodes.map(n => [n.id, n]));
  const deltas = profile.timeDeltas || [];
  const thresholdUs = thresholdMs * 1000;
  const worst = [];
  let tUs = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    const dt = deltas[i] || 0;
    const startUs = tUs;
    tUs += dt;
    if (dt < thresholdUs) continue;
    // maxWindows is at most 50. Keep raw microseconds and format only the retained frames.
    let pos = worst.length;
    while (pos && worst[pos - 1].dt < dt) pos--;
    if (pos >= maxWindows) continue;
    if (worst.length === maxWindows) worst.pop();
    worst.splice(pos, 0, { startUs, dt, id: profile.samples[i] });
  }
  const windows = worst.map(({ startUs, dt, id }) => {
    const n = byId.get(id);
    return {
      startMs: Math.round(startUs / 1000),
      durationMs: Math.round(dt / 1000),
      top: callKey(n?.callFrame),
      url: shortUrl(n?.callFrame?.url),
      functionName: clip(n?.callFrame?.functionName || "(anon)", 120),
    };
  });
  return { windows, thresholdMs, scannedSamples: profile.samples.length };
}

/**
 * Summarise a SamplingHeapProfile (HeapProfiler.stopSampling).
 * Counts protocol samples separately from tree nodes with positive selfSize.
 */
export function summarizeHeapSample(profile, { top = 20 } = {}) {
  const head = profile?.head;
  if (!head) throw Error("Heap sample missing head");
  const rows = [];
  const walk = (node, chain) => {
    const frame = node.callFrame || {};
    const next = [...chain, callKey(frame)];
    const self = node.selfSize || 0;
    if (self > 0) rows.push({ name: next[next.length - 1], bytes: self, stack: next.slice(-4) });
    for (const c of (node.children || [])) walk(c, next);
  };
  walk(head, []);
  rows.sort((a, b) => b.bytes - a.bytes);
  const totalBytes = rows.reduce((a, r) => a + r.bytes, 0);
  return {
    kind: "heap",
    totalBytes,
    totalKb: Math.round(totalBytes / 1024),
    samples: Array.isArray(profile.samples) ? profile.samples.length : null,
    allocationNodes: rows.length,
    top: rows.slice(0, top).map(r => ({
      name: r.name, kb: Math.round(r.bytes / 1024),
      pct: totalBytes ? +(100 * r.bytes / totalBytes).toFixed(1) : 0,
      stack: r.stack,
    })),
  };
}

/** Page-side rAF hitch sampler: install, wait, read. Used by debugger_profile action=hitch. */
export function hitchSamplerExpression({ durationMs = 2000, thresholdMs = 50, maxWindows = 20 } = {}) {
  const ms = Math.max(100, Math.min(30000, durationMs | 0));
  const thr = Math.max(8, Math.min(2000, thresholdMs | 0));
  const cap = Math.max(1, Math.min(50, maxWindows | 0));
  return `(()=>new Promise(resolve=>{
    var thr=${thr}, cap=${cap}, end=performance.now()+${ms}, last=performance.now(), wins=[], frames=0, hitches=0;
    function tick(t){
      frames++;
      var dt=t-last; last=t;
      if(dt>=thr){
        hitches++;
        wins.push({t:Math.round(t), durationMs:dt, sinceStartMs:Math.round(t-(end-${ms}))});
        if(wins.length>cap){ wins.sort(function(a,b){return b.durationMs-a.durationMs}); wins.length=cap; }
      }
      if(t<end) requestAnimationFrame(tick);
      else {
        wins.sort(function(a,b){return b.durationMs-a.durationMs});
        wins.forEach(function(w){w.durationMs=+w.durationMs.toFixed(1)});
        resolve({ok:true, durationMs:${ms}, thresholdMs:thr, frames:frames, hitches:hitches, windows:wins});
      }
    }
    requestAnimationFrame(tick);
  }))()`;
}

/** Persist raw profile bytes for output_read and a scratch copy for DevTools reopen. */
function saveProfileArtifact(kind, body, root = fileURLToPath(new URL("../..", import.meta.url))) {
  const serialized = typeof body === "string" ? body : JSON.stringify(body);
  const dir = path.join(root, "scratch", "debug-profiles");
  mkdirSync(dir, { recursive: true });
  const id = randomUUID();
  const ext = kind === "heap" ? "heapprofile" : "cpuprofile";
  const devtoolsFile = path.join(dir, `${id}.${ext}`);
  writeFileSync(devtoolsFile, serialized);
  const stored = saveOutputArtifact(serialized, { root, tool: `js-debugger-profile-${kind}`, kind: "json" });
  return { ...stored, devtoolsFile };
}

const PROFILE_ACTIONS = ["start", "stop", "status", "hitch"];
const PROFILE_KINDS = ["cpu", "heap"];
const PROFILE_COMMANDS = {
  cpu: { enable: "Profiler.enable", stop: "Profiler.stop", disable: "Profiler.disable" },
  heap: { enable: "HeapProfiler.enable", stop: "HeapProfiler.stopSampling", disable: "HeapProfiler.disable" },
};

/**
 * Mixin for DebugSession: realtime CDP Profiler / HeapProfiler / rAF hitch windows.
 * One profile at a time; detach stops an active one. Page must be running (not paused).
 */
export function profileMethods() {
  return {
    async profileControl({
      action, kind = "cpu", intervalUs = 1000, durationMs = 2000,
      top = 20, thresholdMs = 50, maxWindows = 10, save = true,
    } = {}) {
      if (!PROFILE_ACTIONS.includes(action)) {
        throw Error(`Invalid action; use ${PROFILE_ACTIONS.join("|")}`);
      }
      if (!PROFILE_KINDS.includes(kind)) {
        throw Error(`Invalid kind; use ${PROFILE_KINDS.join("|")}`);
      }
      const cdp = this.connected(), generation = this.attachGeneration;
      if (this.pause && action !== "status") {
        throw Error("Resume before profiling; Profiler/HeapProfiler need a running page (debugger_control {action:\"resume\"})");
      }
      if (action === "status") {
        return {
          ok: true,
          profiling: this.profiling
            ? { kind: this.profiling.kind, startedAt: this.profiling.startedAt, intervalUs: this.profiling.intervalUs,
              ...(this.profiling.cleanupPending ? { cleanupPending: true } : {}) }
            : null,
        };
      }
      if (action === "hitch") {
        const expression = hitchSamplerExpression({ durationMs, thresholdMs, maxWindows });
        const wait = Math.max(100, Math.min(30000, durationMs | 0)) + 5000;
        const r = await cdp.send("Runtime.evaluate", {
          expression, awaitPromise: true, returnByValue: true, silent: true,
        }, wait);
        this.assertAttachment(cdp, generation);
        if (r.exceptionDetails) {
          throw Error(`Hitch sampler failed: ${clip(r.exceptionDetails.text || r.exceptionDetails.exception?.description, 300)}`);
        }
        const body = r.result?.value;
        if (!body?.ok) throw Error("Hitch sampler returned no result (page may lack rAF)");
        return {
          ok: true, kind: "hitch", ...body,
          note: "rAF gaps on the attached page; software GL stalls are not player-GPU conclusions.",
        };
      }
      if (action === "start") {
        if (this.profiling) {
          throw Error(`Already profiling (${this.profiling.kind}); stop it first`);
        }
        const interval = Math.max(100, Math.min(100000, intervalUs | 0));
        const commands = PROFILE_COMMANDS[kind];
        try {
          await cdp.send(commands.enable, {}, 5000);
          this.assertAttachment(cdp, generation);
          if (kind === "cpu") {
            await cdp.send("Profiler.setSamplingInterval", { interval }, 5000);
            this.assertAttachment(cdp, generation);
            await cdp.send("Profiler.start", {}, 5000);
          } else {
            // Include collected objects so short-lived allocations are visible in the sample.
            await cdp.send("HeapProfiler.startSampling", { samplingInterval: Math.max(1000, interval * 32),
              includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }, 5000);
          }
          this.assertAttachment(cdp, generation);
        } catch (error) {
          this.assertAttachment(cdp, generation);
          const cleanupError = await cdp.send(commands.disable, {}, 2000).then(() => null, e => e);
          this.assertAttachment(cdp, generation);
          if (cleanupError) {
            this.profiling = { kind, startedAt: Date.now(), intervalUs: interval, cleanupPending: true };
            throw Error(`${clip(error.message, 500)}. Profiler cleanup unconfirmed (${clip(cleanupError.message, 300)}). Retry debugger_profile stop or detach.`);
          }
          throw error;
        }
        this.profiling = { kind, startedAt: Date.now(), intervalUs: interval };
        return {
          ok: true, started: true, kind, intervalUs: interval,
          note: "Call debugger_profile {action:\"stop\"} after the reproduction; when save is true the stop reply's artifact.path retains the raw profile for output_read (devtoolsFile is for Chrome DevTools).",
        };
      }
      // stop
      const active = this.profiling;
      if (!active) throw Error("No active profile; start one first");
      if (active.stopping) throw Error("Profile stop is already in progress");
      // Allow stop without matching kind: use the active kind.
      kind = active.kind;
      const commands = PROFILE_COMMANDS[kind];
      let raw, stopError, cleanupError;
      active.stopping = true;
      try {
        raw = (await cdp.send(commands.stop, {}, 60000))?.profile;
      } catch (e) { stopError = e; }
      // During detach, attachment cleanup owns the profiler. Otherwise disable
      // before parsing or saving so malformed data cannot prevent CDP cleanup.
      this.assertAttachment(cdp, generation);
      try { await cdp.send(commands.disable, {}, 2000); } catch (e) { cleanupError = e; }
      this.assertAttachment(cdp, generation);
      if (this.profiling === active) {
        active.stopping = false;
        if (stopError && cleanupError) active.cleanupPending = true;
        else this.profiling = null;
      }
      if (stopError) {
        if (!cleanupError) throw stopError;
        throw Error(`${clip(stopError.message, 500)}. Profiler cleanup unconfirmed (${clip(cleanupError.message, 300)}). Retry debugger_profile stop or detach.`);
      }
      const summary = kind === "cpu" ? summarizeCpuProfile(raw, { top }) : summarizeHeapSample(raw, { top });
      if (kind === "cpu") summary.hitches = hitchWindowsFromCpuProfile(raw, { thresholdMs, maxWindows });
      const artifact = save && raw ? saveProfileArtifact(kind, raw) : null;
      return {
        ok: true, stopped: true, kind,
        elapsedMs: Date.now() - active.startedAt,
        summary,
        ...(cleanupError ? { cleanupWarning: `${commands.disable}: ${clip(cleanupError.message, 300)}` } : {}),
        ...(artifact ? { artifact } : {}),
        note: artifact
          ? "Read the raw profile with output_read {artifact: artifact.path}; open artifact.devtoolsFile in Chrome DevTools → Performance/Memory. Reply carries the bounded summary only."
          : "Bounded summary only (save:false).",
      };
    },

    /** Best-effort stop used by detach so a wedged profile cannot block the next attach. */
    async stopProfilingQuiet() {
      const cdp = this.cdp, active = this.profiling;
      this.profiling = null;
      if (!active || !cdp || cdp.closed) return;
      const commands = PROFILE_COMMANDS[active.kind];
      if (!active.stopping) await cdp.send(commands.stop, {}, 2000).catch(() => {});
      await cdp.send(commands.disable, {}, 1000).catch(() => {});
    },
  };
}
