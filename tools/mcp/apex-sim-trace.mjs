// @doc Record bounded Node VM simulation traces and compare SHA-256-pinned receipts offline.
// @skill agent-view
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { verificationIdentity } from "../ci/verification-receipt.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import { commitTreeId } from "../lib/work-tree-id.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const { CIRCUITS } = createRequire(import.meta.url)("../manifest.cjs");
const TRACE_SCHEMA = 1;
const START = Object.freeze({ fraction: 0.02, speedMps: 55, lateralM: 0 });
const MAX_TICKS = 300;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FIELDS = 30;
const TRACE_DIR = "artifacts/simulation-traces";
const RECEIPT_PATH = /^artifacts\/simulation-traces\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.json$/;
const SHA256 = /^[a-f0-9]{64}$/;
const GIT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
// planSimulationTrace creates properties in the versioned recipe order.
const recipeDigest = (recipe) => `sha256:${hash(JSON.stringify(recipe))}`;
const validText = (value, pattern) => typeof value === "string" && pattern.exec(value)?.[0] === value;
const has = (row, key) => Object.hasOwn(row, key);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const fields = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const exactFields = (value, keys) => fields(value, keys) && keys.every(key => has(value, key));
const integerWithin = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

const REF_SCHEMA = {
  type: "object", additionalProperties: false, required: ["path", "sha256"],
  properties: {
    path: { type: "string", pattern: RECEIPT_PATH.source, maxLength: 80 },
    sha256: { type: "string", pattern: SHA256.source, minLength: 64, maxLength: 64 },
  },
};

export const SIM_TRACE_SCHEMA = {
  type: "object", additionalProperties: false, required: ["op"],
  properties: {
    op: { type: "string", enum: ["record", "compare"] },
    track: { type: "string", enum: [...CIRCUITS], default: "monza" },
    seed: { type: "integer", minimum: 1, maximum: 0xffffffff, default: 42 },
    ticks: { type: "integer", minimum: 1, maximum: MAX_TICKS, default: 60 },
    input: {
      type: "object", additionalProperties: false,
      properties: {
        steer: { type: "number", minimum: -1, maximum: 1, default: 0.05 },
        throttle: { type: "boolean", default: true },
        brake: { type: "boolean", default: false },
      },
    },
    before: REF_SCHEMA,
    after: REF_SCHEMA,
    dryRun: { type: "boolean" },
  },
};

function traceError(code, message) {
  return Object.assign(new Error(message), { traceCode: code });
}

const validRef = (value) => exactFields(value, ["path", "sha256"])
  && validText(value.path, RECEIPT_PATH) && validText(value.sha256, SHA256);

export function planSimulationTrace(args) {
  if (!fields(args, Object.keys(SIM_TRACE_SCHEMA.properties)) || (has(args, "dryRun") && typeof args.dryRun !== "boolean")) {
    throw traceError("bad_args", "Use a record or compare operation from the apex_sim_trace schema.");
  }
  if (args.op === "compare") {
    if (!fields(args, ["op", "before", "after", "dryRun"]) || !validRef(args.before) || !validRef(args.after)) {
      throw traceError("bad_args", "Compare needs before and after simulation-trace paths with their exact SHA-256 digests.");
    }
    return { op: args.op, before: args.before, after: args.after };
  }
  if (args.op !== "record" || !fields(args, ["op", "track", "seed", "ticks", "input", "dryRun"])) {
    throw traceError("bad_args", "Record accepts only track, seed, ticks and fixed driving input.");
  }
  const { track = "monza", seed = 42, ticks = 60, input = {} } = args;
  if (!fields(input, ["steer", "throttle", "brake"])) throw traceError("bad_args", "Input accepts steer, throttle and brake only.");
  const { steer = 0.05, throttle = true, brake = false } = input;
  if (!CIRCUITS.includes(track) || !integerWithin(seed, 1, 0xffffffff) || !integerWithin(ticks, 1, MAX_TICKS)
    || !Number.isFinite(steer) || Math.abs(steer) > 1 || typeof throttle !== "boolean" || typeof brake !== "boolean") {
    throw traceError("bad_args", `Use a canonical track, a nonzero uint32 seed, 1–${MAX_TICKS} ticks and steer from -1 to 1.`);
  }
  const recipe = { track, seed, ticks, tickHz: 60, start: START, input: { steer: steer === 0 ? 0 : steer, throttle, brake } };
  return { op: args.op, recipe, recipeDigest: recipeDigest(recipe) };
}

function traceDirectory(root, create = false) {
  let dir = fs.realpathSync(root);
  for (const part of TRACE_DIR.split("/")) {
    dir = path.join(dir, part);
    if (create) {
      try { fs.mkdirSync(dir, { mode: 0o700 }); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
    }
    if (!fs.lstatSync(dir).isDirectory()) throw traceError("trace_path_invalid", "Trace directories must be real directories.");
  }
  return dir;
}

function writeReceipt(root, receipt) {
  const bytes = Buffer.from(JSON.stringify(receipt));
  if (bytes.length > MAX_BYTES) throw traceError("trace_too_large", "The trace exceeded the 2 MiB receipt limit.");
  const dir = traceDirectory(root, true);
  const name = `${randomUUID()}.json`;
  const temp = path.join(dir, `${name}.tmp`);
  try {
    fs.writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, path.join(dir, name));
  } finally { fs.rmSync(temp, { force: true }); }
  return { path: `${TRACE_DIR}/${name}`, sha256: hash(bytes) };
}

function readReceipt(root, ref) {
  const file = path.join(traceDirectory(root), path.basename(ref.path));
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  let bytes;
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw traceError("trace_path_invalid", "Trace receipts must be regular files.");
    if (stat.size > MAX_BYTES) throw traceError("trace_too_large", "The trace exceeded the 2 MiB receipt limit.");
    bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const chunk = fs.readSync(fd, bytes, count, bytes.length - count, count);
      if (!chunk) break;
      count += chunk;
    }
    if (count !== stat.size) throw traceError("trace_changed", "The trace size changed while it was being read.");
    bytes = bytes.subarray(0, count);
  } finally { fs.closeSync(fd); }
  if (hash(bytes) !== ref.sha256) throw traceError("trace_changed", "The trace does not match the supplied SHA-256 digest.");
  let receipt;
  try { receipt = JSON.parse(bytes.toString("utf8")); }
  catch { throw traceError("trace_invalid", "The trace does not contain complete JSON."); }
  if (!object(receipt) || !integerWithin(receipt.schema, 1, 65535)) throw traceError("trace_invalid", "The trace has no receipt schema version.");
  return receipt;
}

const finiteOrNull = (value) => value === null || Number.isFinite(value);
const numericRow = (row, keys) => exactFields(row, keys) && keys.every(key => finiteOrNull(row[key]));
function validStep(row, index) {
  return exactFields(row, ["step", "player", "field", "rng", "timers"]) && row.step === index
    && numericRow(row.player, ["s", "x", "speed", "px", "pz", "head"])
    && Array.isArray(row.field) && row.field.length > 0 && row.field.length <= 64
    && row.field.every((car, id) => exactFields(car, ["id", "code", "s", "x", "speed", "prog"])
      && car.id === id && typeof car.code === "string" && car.code.length <= 40
      && ["s", "x", "speed", "prog"].every(key => finiteOrNull(car[key])))
    && numericRow(row.rng, ["seed", "stream"])
    && exactFields(row.timers, ["pending", "rows"]) && Array.isArray(row.timers.rows)
    && row.timers.rows.length === row.timers.pending && row.timers.rows.length <= 256
    && row.timers.rows.every(timer => exactFields(timer, ["id", "every"])
      && [timer.id, timer.every].every(Number.isFinite));
}

function sourceIdentity(root) {
  const { head, tree } = verificationIdentity(root);
  const committed = head && commitTreeId(head, root);
  return { head, tree, dirty: tree && committed ? tree !== committed : null };
}

function validSourceSnapshot(value) {
  return exactFields(value, ["head", "tree", "dirty"])
    && [value.head, value.tree].every(id => id === null || validText(id, GIT_ID))
    && (value.dirty === null || typeof value.dirty === "boolean");
}

function validateReceipt(receipt) {
  const invalid = () => { throw traceError("trace_invalid", "The trace has an invalid or incomplete version 1 receipt."); };
  if (!exactFields(receipt, ["schema", "recipe", "recipeDigest", "source", "trace"])) invalid();
  const { recipe, source, trace } = receipt;
  if (!exactFields(recipe, ["track", "seed", "ticks", "tickHz", "start", "input"]) || recipe.tickHz !== 60
    || !exactFields(recipe.start, Object.keys(START)) || Object.keys(START).some(key => recipe.start[key] !== START[key])
    || !exactFields(recipe.input, ["steer", "throttle", "brake"])) invalid();
  let canonical;
  try { canonical = planSimulationTrace({ op: "record", track: recipe.track, seed: recipe.seed, ticks: recipe.ticks, input: recipe.input }); }
  catch { invalid(); }
  if (receipt.recipeDigest !== canonical.recipeDigest || !Array.isArray(trace) || trace.length !== recipe.ticks || !trace.every(validStep)
    || !exactFields(source, ["before", "after", "state", "node"])
    || !validSourceSnapshot(source.before) || !validSourceSnapshot(source.after)
    || source.state !== sourceState(source.before, source.after) || !validText(source.node, /^v[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$/)) invalid();
}

function sourceState(before, after) {
  if (!before.head || !before.tree || !after.head || !after.tree) return "unknown";
  return before.head === after.head && before.tree === after.tree ? "stable" : "changed";
}

export async function executeSimulationTrace(args, { root = ROOT, run, identify = sourceIdentity } = {}) {
  const plan = planSimulationTrace(args);
  const reply = { ok: true, browser: false, schema: TRACE_SCHEMA, ...plan };
  if (args.dryRun) return { ...reply, dryRun: true };
  if (plan.op === "record") {
    const { track, seed, ticks, tickHz, start, input } = plan.recipe;
    const before = identify(root);
    const runTrace = run ?? (await import("../check/determinism-bisect.mjs")).runStepTrace;
    // The harness schedules timers against host performance.now(). The fixed
    // tick comparison keeps timer identities and periods, omitting wall-clock deadlines.
    const rows = await runTrace({ track, seed, steps: ticks, dt: 1 / tickHz, start, input });
    const trace = rows.map(({ timers, ...row }) => ({ ...row, timers: { pending: timers.pending,
      rows: timers.rows.map(({ id, every }) => ({ id, every })) } }));
    const after = identify(root);
    const source = { before, after, state: sourceState(before, after), node: process.version };
    const receipt = { schema: TRACE_SCHEMA, recipe: plan.recipe, recipeDigest: plan.recipeDigest, source, trace };
    validateReceipt(receipt);
    return { ...reply, source, receipt: writeReceipt(root, receipt) };
  }
  const before = readReceipt(root, plan.before);
  const after = readReceipt(root, plan.after);
  if (before.schema !== TRACE_SCHEMA || after.schema !== TRACE_SCHEMA) {
    return { ...reply, verdict: "incomparable", reason: "trace_schema", versions: { before: before.schema, after: after.schema } };
  }
  validateReceipt(before);
  validateReceipt(after);
  const sources = { before: before.source, after: after.source };
  if (before.recipeDigest !== after.recipeDigest) {
    return { ...reply, verdict: "incomparable", reason: "recipe", recipes: { before: before.recipe, after: after.recipe }, sources };
  }
  const result = { ...reply, recipe: before.recipe, recipeDigest: before.recipeDigest, sources };
  const { findFirstDivergence, flattenState } = await import("../check/determinism-bisect.mjs");
  const first = findFirstDivergence(before.trace, after.trace);
  if (!first) return { ...result, verdict: "equal", comparedTicks: before.trace.length };
  const left = flattenState(first.a), right = flattenState(first.b);
  return { ...result, verdict: "different", firstDifference: { tick: first.step, fieldCount: first.fields.length,
    fields: first.fields.slice(0, MAX_FIELDS).map(field => ({ field, before: left[field] ?? null, after: right[field] ?? null,
      beforePresent: has(left, field), afterPresent: has(right, field) })) } };
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  exitIfHelp(argv, "Usage: node tools/mcp/apex-sim-trace.mjs '<JSON object>'\nUse op=record with optional track, seed, ticks and input, or op=compare with two pinned receipt references.\nSet dryRun in the object to validate the request without recording or reading any receipts.");
  try {
    if (argv.length !== 1) throw traceError("bad_args", "Supply one JSON object. See --help for the two operations.");
    let args;
    try { args = JSON.parse(argv[0]); }
    catch { throw traceError("bad_args", "The simulation trace request must be valid JSON."); }
    console.log(JSON.stringify(await executeSimulationTrace(args)));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: error.traceCode || "trace_unavailable",
      message: error.traceCode ? error.message : "The VM trace or its receipt could not be accessed." }));
    process.exitCode = 1;
  }
}
