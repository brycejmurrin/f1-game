// @doc Batched debugger workflows: break-and-inspect, logpoint collect, and the scope-locals reader they share.
// One call replaces the set-breakpoint → run → state → properties → resume round trips
// (CDP: Debugger.setBreakpointByUrl, Debugger.paused, Runtime.getProperties).
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { saveOutputArtifact } from "../agent/output.mjs";

const clip = (s, max = 2000) => String(s ?? "").slice(0, max);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const DEBUGGER_RESULT_BYTES = 128000;
const MAX_COLLECTIONS = 8;
const MAX_COLLECTION_WAITERS = 16;

function retainCollection(body, probes, keep, reserve = 0) {
  const serialized = JSON.stringify(body);
  // Cleanup replies include each breakpoint ID and may add a 200-character error.
  // A JSON-escaped code unit can take up to six bytes.
  const cleanupBytes = keep ? 0 : probes.reduce((bytes, { breakpointId }) =>
    bytes + Buffer.byteLength(JSON.stringify(breakpointId ?? null), "utf8") + 1210, 64);
  if (Buffer.byteLength(serialized, "utf8") + cleanupBytes + reserve <= DEBUGGER_RESULT_BYTES) return body;
  let artifact;
  try {
    artifact = saveOutputArtifact(serialized, {
      root: fileURLToPath(new URL("../..", import.meta.url)), tool: "debugger-collect",
    });
  } catch (e) {
    throw Error(`Could not retain collection output (${clip(e.message, 300)}). Logpoints are still armed. Read them individually with debugger_logpoint_read before removing them.`);
  }
  return { ...body, logpoints: body.logpoints.map(({ values, ...row }) => ({ ...row, values: [], valuesInArtifact: values.length })),
    truncated: true, artifact, note: 'Read the saved JSON with output_read {artifact: artifact.path, format:"page"}.' };
}

/** One-line value for a Runtime.RemoteObject: primitives by value, objects by V8 preview or description. */
function valueSummary(v) {
  if (!v) return undefined;
  if (Object.hasOwn(v, "value") && (v.value === null || typeof v.value !== "object")) return typeof v.value === "string" ? clip(v.value, 200) : v.value;
  if (v.unserializableValue) return v.unserializableValue;
  if (v.type === "undefined") return "undefined";
  if (v.type === "function") return clip(String(v.description || "function").split("\n")[0], 100);
  const props = v.preview?.properties;
  if (props) {
    const arr = v.subtype === "array";
    const shown = p => p.type === "function" ? "ƒ" : clip(p.value, 40);
    const body = props.slice(0, 8).map(p => arr ? shown(p) : `${clip(p.name, 30)}: ${shown(p)}`).join(", ");
    return clip(`${arr ? `${clip(v.description, 30)} [` : "{"}${body}${v.preview.overflow || props.length > 8 ? ", …" : ""}${arr ? "]" : "}"}`, 300);
  }
  return clip(v.description || v.type, 200);
}

// Scope types worth printing: the global/script scopes are the whole window/module table.
const LOCAL_SCOPES = new Set(["local", "block", "closure", "catch", "module", "with"]);
/** Read up to `max` variables from the frame's local-ish scopes; inner scopes win on name clashes. */
export async function frameLocals(cdp, scopeChain, { max = 40, objectGroup, closures = 1, timeout = 3000, checkPause } = {}) {
  const out = {};
  let n = 0, closureSeen = 0, truncated = false;
  for (const scope of scopeChain || []) {
    if (!LOCAL_SCOPES.has(scope.type) || !scope.object?.objectId) continue;
    if (scope.type === "closure" && ++closureSeen > closures) continue;
    checkPause?.();
    const r = await cdp.send("Runtime.getProperties", { objectId: scope.object.objectId, ownProperties: true,
      generatePreview: true, ...(objectGroup ? { objectGroup } : {}) }, timeout);
    for (const p of r.result || []) {
      if (Object.hasOwn(out, p.name)) continue;
      if (n >= max) { truncated = true; break; }
      out[p.name] = p.value ? valueSummary(p.value) : p.get ? "(getter)" : undefined; n++;
    }
  }
  return truncated ? { ...out, "…": `more than ${max} variables` } : out;
}
// R4 (debugger-B, measured): a vm script's scriptParsed url is whatever filename the harness gave
// it: file:///abs/js/physics/brake-cue.js, js/physics/brake-cue.js, or a bare brake-cue.js. Match any trailing sub-path of the repo
// path, with or without file://, so one probe hits every named form.
export function pathSuffixRegex(rel) {
  const parts = rel.replace(/^\.?\//, "").split("/").map(p => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const tails = parts.map((_, i) => parts.slice(i).join("/"));
  // The full repo path may sit under any root (file:///abs/…); a shorter tail only as the WHOLE
  // url, so a same-named file in another directory never matches.
  return tails.length > 1 ? `(?:^|/)${tails[0]}$|^(?:${tails.slice(1).join("|")})$` : `(?:^|/)${tails[0]}$`;
}
export const frameLine = (f, url) => `${f.functionName || "(anonymous)"} ${url || f.url || f.location.scriptId}:${f.location.lineNumber + 1}:${f.location.columnNumber + 1}`;
export const SESSION_PAUSED = Symbol("debugger session paused");

function validateTemporaryPositions(session, points, label, kind) {
  const requested = new Set();
  for (const { url, line, column = 1 } of points) {
    const position = JSON.stringify([url, line, column]);
    const location = `${clip(url, 300)}:${line}:${column}`;
    if (requested.has(position)) throw Error(`${label} needs distinct ${kind} positions. Repeated position ${location}.`);
    if (session.breakpointAt(url, line, column)) throw Error(`${label} would replace an existing breakpoint at ${location}. Choose a different position.`);
    requested.add(position);
  }
}

function collectionView({ collectionId, status, startedAt, endedAt, result, error, cleanup }) {
  return { collectionId, status, startedAt, ...(endedAt === undefined ? {} : { endedAt }),
    ...(result ? { result } : {}), ...(error ? { error } : {}), ...(cleanup ? { cleanup } : {}) };
}

export function workflowMethods() {
  return {
    // Wait for an inspectable pause, including one surfaced after automatic resume fails.
    waitForPause(ms, triggerCompletion, signal) {
      if (signal?.aborted) return Promise.resolve("cancelled");
      if (this.pause) return Promise.resolve("paused");
      const client = this.cdp, generation = this.attachGeneration;
      return new Promise(resolve => {
        const isPaused = () => this.cdp === client && this.attachGeneration === generation && !!this.pause;
        const done = reason => {
          clearTimeout(timer); client.removeListener(SESSION_PAUSED, hit); client.removeListener("disconnect", lost);
          triggerCompletion?.removeEventListener("settled", settled);
          signal?.removeEventListener("abort", cancelled);
          resolve(reason);
        };
        const hit = () => queueMicrotask(() => { if (isPaused()) done("paused"); });
        const lost = () => done("disconnected");
        const cancelled = () => done("cancelled");
        const settled = () => done(isPaused() ? "paused" : "triggerCompleted");
        const timer = setTimeout(() => done(isPaused() ? "paused" : "timeout"), ms);
        client.on(SESSION_PAUSED, hit); client.once("disconnect", lost);
        triggerCompletion?.addEventListener("settled", settled);
        signal?.addEventListener("abort", cancelled, { once: true });
      });
    },
    async pauseDigest(frames = 1, maxLocals = 40) {
      const pause = this.pause, cdp = this.connected();
      const checkPause = () => this.paused(pause.token);
      const raw = pause.frames.map(f => ({ scopeChain: f.scopes }));
      const out = { paused: true, token: pause.token, reason: pause.reason, cause: pause.cause,
        ...(pause.exception ? { exception: pause.exception } : {}),
        ...(pause.autoResumeError ? { autoResumeError: pause.autoResumeError } : {}), hitBreakpoints: pause.hitBreakpoints,
        stack: pause.frames.map(f => `${f.functionName || "(anonymous)"} ${f.url || f.scriptId}:${f.line}:${f.column}`), locals: [] };
      for (let i = 0; i < Math.min(frames, raw.length); i++) {
        try { out.locals.push({ frame: i, vars: await frameLocals(cdp, raw[i].scopeChain, { max: maxLocals, objectGroup: pause.token, checkPause }) }); }
        catch (e) { out.locals.push({ frame: i, error: clip(e.message, 300) }); }
        checkPause();
      }
      return out;
    },
    // debugger_break: set breakpoints, optionally run a trigger, wait for the first pause and return
    // stack + locals in one response. Leaves the page paused (token in the reply) unless resume:true.
    async breakAndInspect({ breakpoints = [], trigger, awaitPromise = false, stopOnTriggerComplete = false, timeoutMs = 10000,
      executionTimeoutMs = 600000, frames = 1, maxLocals = 40, resume = false, keep = !resume }) {
      const client = this.connected(), generation = this.attachGeneration;
      const current = () => this.assertAttachment(client, generation);
      if (trigger) this.requireRunCapacity();
      if (!keep) validateTemporaryPositions(this, breakpoints, "Temporary break workflow", "breakpoint");
      if (this.pause && trigger) await this.verifyPause();
      current();
      if (this.pause && trigger) throw Error("Already paused: inspect the current pause or resume first (debugger_control resume)");
      const placed = [];
      const dropPlaced = () => this.dropAll(placed, current);
      try {
        for (const b of breakpoints) {
          placed.push(await this.setBreakpoint(b.url, b.line, b.column ?? 1, b.condition ?? ""));
          current();
        }
        // Already paused (Node's Break on start, a previous hit) and no trigger: run to the next pause.
        if (this.pause && !trigger) {
          const at = this.pause.token;
          await client.send("Debugger.resume");
          current();
          if (this.pause?.token === at) { this.resetPause(); this.markOperations("paused", "pending"); }
        }
        // Inspection can outlast the pause-wait deadline. Keep the trigger's response budget independent.
        const completion = trigger && stopOnTriggerComplete ? new EventTarget() : null;
        const onComplete = completion ? () => completion.dispatchEvent(new Event("settled")) : undefined;
        const operation = trigger ? this.run(trigger, awaitPromise, executionTimeoutMs, onComplete) : null;
        const started = Date.now();
        const waitEnded = await this.waitForPause(timeoutMs, completion);
        current();
        const op = operation && this.operations.get(operation.operationId);
        const set = placed.map(b => ({ id: b.id, url: b.url ?? b.urlRegex, line: b.line, locations: b.locations, ...(b.warning ? { warning: b.warning } : {}) }));
        const body = { breakpoints: set, waitedMs: Date.now() - started };
        if (op) body.operation = { id: op.id, status: op.status, ...(op.result ? { result: op.result } : {}), ...(op.error ? { error: op.error } : {}) };
        if (this.pause) {
          let digest = await this.pauseDigest(Math.min(3, frames), maxLocals);
          current();
          if (resume) {
            const at = digest.token;
            try { await client.send("Debugger.resume"); }
            catch (e) { body.resumeError = clip(e.message, 300); }
            current();
            if (!body.resumeError) {
              if (this.pause?.token === at) { this.resetPause(); this.markOperations("paused", "pending"); }
              body.resumed = true;
            }
            if (this.pause?.token !== at) {
              digest = this.pause ? await this.pauseDigest(Math.min(3, frames), maxLocals) : { ...digest, paused: false, token: undefined };
              current();
            }
          }
          Object.assign(body, digest);
        } else {
          const note = waitEnded === "triggerCompleted" ? "The trigger settled before any pause; stopped waiting (stopOnTriggerComplete:true)."
            : `No pause within ${timeoutMs} ms.${op?.status === "completed" ? " The trigger completed (check the condition and line)." : ""}`;
          const warning = set.some(b => !b.locations.length) ? " Some breakpoints have no locations (see warning)." : "";
          Object.assign(body, { paused: false, note: note + warning });
        }
        if (!keep) Object.assign(body, await dropPlaced());
        current();
        return body;
      } catch (error) {
        if (keep || !placed.length) throw error;
        current();
        const cleanup = await dropPlaced();
        current();
        if (cleanup.removeErrors?.length) {
          throw Error(`${clip(error.message, 500)}. Temporary breakpoints still armed. Use debugger_remove_breakpoint or debugger_detach. ${cleanup.removeErrors.join("; ")}`);
        }
        throw error;
      }
    },
    async dropAll(set, checkAttachment) {
      const removed = [], removeErrors = [];
      for (const b of set) {
        try {
          checkAttachment?.();
          const bp = this.breakpoints.get(b.id);
          if (!bp || (b.logpoint ? bp.logpoint !== b.logpoint : bp !== b)) continue;
          await this.dropBreakpoint(bp); removed.push(b.id);
        } catch (e) { removeErrors.push(`${b.id}: ${clip(e.message, 200)}`); }
      }
      return { removed, ...(removeErrors.length ? { removeErrors } : {}) };
    },
    startCollection(args) {
      const client = this.connected(), generation = this.attachGeneration;
      this.notPaused();
      if (this.activeCollection) throw Error("A collection is already running; use debugger_collect_status or debugger_collect_cancel");
      validateTemporaryPositions(this, args.logpoints, "Collection", "logpoint");
      const task = { collectionId: randomUUID(), status: "running", startedAt: Date.now(),
        controller: new AbortController(), waiters: new Set(), probes: [], ringIds: new Set() };
      this.activeCollection = task;
      this.collections.set(task.collectionId, task);
      if (this.collections.size > MAX_COLLECTIONS) this.collections.delete(this.collections.keys().next().value);
      const finish = (result, error) => {
        if (!this.ownsAttachment(client, generation)) return; // Detach or connection loss owns the final receipt.
        const remainingLogpoints = task.probes.filter(p => this.breakpoints.get(p.breakpointId)?.logpoint === p.id);
        const remainingRings = [...task.ringIds].filter(id => this.logpointRings.has(id));
        const cleanup = { complete: !remainingLogpoints.length && !remainingRings.length && !task.installing,
          remainingLogpoints, remainingRings, ...(task.installing ? { unconfirmedInstall: task.installing } : {}) };
        if (task.removeErrors?.length) cleanup.errors = task.removeErrors;
        const cancelled = task.controller.signal.aborted;
        const status = cancelled ? "cancelled" : error ? "failed" : result.paused ? "paused" : "done";
        this.finishCollection(task, status, { result, cleanup, ...(!cancelled && error ? { error: clip(error.message, 1000) } : {}) });
      };
      void this.collect(args, task).then(result => finish(result), error => finish(undefined, error));
      return collectionView(task);
    },
    finishCollection(task, status, details) {
      Object.assign(task, { status, endedAt: Date.now(), ...details });
      if (this.activeCollection === task) this.activeCollection = null;
      for (const notify of task.waiters) notify();
    },
    collectionTask(collectionId) {
      const task = this.collections.get(collectionId);
      if (!task) throw Error("Unknown or expired collectionId; start with debugger_collect {async:true}");
      return task;
    },
    async collectionStatus({ collectionId, waitMs = 0 }) {
      const task = this.collectionTask(collectionId);
      if (!waitMs || task.endedAt !== undefined) return collectionView(task);
      if (task.waiters.size >= MAX_COLLECTION_WAITERS) throw Error("Too many pending collection status waits; retry after a wait ends");
      return new Promise(resolve => {
        const done = () => {
          clearTimeout(timer); task.waiters.delete(done);
          resolve({ ...collectionView(task), ...(task.endedAt === undefined ? { waitExpired: true } : {}) });
        };
        const timer = setTimeout(done, waitMs);
        task.waiters.add(done);
      });
    },
    cancelCollection(collectionId) {
      const task = this.collectionTask(collectionId);
      if (task === this.activeCollection && task.status === "running") {
        task.status = "cancelling";
        task.controller.abort(Error("Collection cancelled"));
      }
      return collectionView(task);
    },
    // debugger_collect: logpoints + trigger + wait + read + remove in one call (page must run).
    async collect({ logpoints = [], trigger, awaitPromise = true, waitMs = 2000, limit = 20, keep = false }, task) {
      const client = this.connected(), generation = this.attachGeneration;
      this.notPaused();
      if (trigger) this.requireRunCapacity();
      validateTemporaryPositions(this, logpoints, "Collection", "logpoint");
      const set = [];
      const current = () => this.assertAttachment(client, generation);
      const signal = task?.controller.signal;
      const ready = () => { current(); signal?.throwIfAborted(); };
      const dropMine = () => this.dropAll(set.map(s => ({ id: s.breakpointId, logpoint: s.id })), current);
      const installing = task && (id => { task.installing = id; task.ringIds.add(id); });
      let body;
      try {
        for (const lp of logpoints) {
          ready();
          const point = await this.setLogpoint({ url: lp.url, line: lp.line, column: lp.column, expression: lp.expression,
            maxHits: Math.max(limit, 1), maxChars: 200 }, installing);
          set.push(point);
          if (task) {
            task.installing = undefined;
            task.probes.push({ id: point.id, breakpointId: point.breakpointId });
          }
        }
        ready();
        let op = null;
        const started = Date.now();
        if (trigger) {
          const { operationId } = this.run(trigger, awaitPromise, Math.max(waitMs, 1000));
          op = this.operations.get(operationId);
          if (task) await this.waitForOperation({ operationId, timeoutMs: waitMs, until: "pause" }, signal);
          else while (Date.now() - started < waitMs && ["pending", "unknown"].includes(op.status) && !this.pause) {
            await sleep(25);
            current();
          }
        } else if (task) await this.waitForPause(waitMs, undefined, signal);
        else await sleep(waitMs);
        ready();
        if (this.pause) {
          return { paused: true, note: "A breakpoint or exception paused the page during collection; logpoints left in place. Inspect debugger_state, resume, then debugger_logpoint_read.",
            logpoints: set.map(s => ({ id: s.id, breakpointId: s.breakpointId })) };
        }
        const read = await this.readLogpoints({ limit });
        ready();
        const mine = new Map(set.map(s => [s.id, s]));
        body = { waitedMs: Date.now() - started,
          ...(op ? { operation: { id: op.id, status: op.status, ...(op.result ? { result: op.result } : {}), ...(op.error ? { error: op.error } : {}) } } : {}),
          logpoints: read.logpoints.filter(l => mine.has(l.id)).map(l => ({ id: l.id, url: l.url, line: l.line, expression: l.expression,
            resolved: mine.get(l.id).locations?.map(p => p.line) ?? [], hits: l.hits, values: l.items.map(x => x.v),
            ...(mine.get(l.id).warning ? { warning: mine.get(l.id).warning } : {}) })) };
      } catch (e) {
        current();
        if (signal?.aborted) {
          // Scoped cancellation removes acknowledged probes even with keep:true.
          // While paused, CDP may defer ring deletion. Leave those rings owned for detach.
          const cleanup = await Promise.all(set.map(p => this.dropAll([{ id: p.breakpointId, logpoint: p.id }], current)));
          task.removeErrors = cleanup.flatMap(outcome => outcome.removeErrors ?? []);
        } else if (!keep && !this.pause) await dropMine();
        current();
        const remaining = set.filter(s => this.breakpoints.get(s.breakpointId)?.logpoint === s.id);
        if (remaining.length) {
          const ids = remaining.map(s => `${s.id} (${s.breakpointId})`).join(", ");
          throw Error(`${clip(e.message, 500)}. Logpoints still armed. Remove them with debugger_remove_breakpoint or debugger_detach. ${ids}`);
        }
        throw e;
      }
      // Persist a large snapshot before removing the logpoints and their page-side rings.
      body = retainCollection(body, set, keep, task ? 20000 : 0);
      if (!keep) Object.assign(body, await dropMine());
      return body;
    },
  };
}
