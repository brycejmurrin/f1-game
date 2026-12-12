/**
 * gen-lib.mjs — shared writer for the `gen-*.mjs` doc generators.
 * @doc Shared writer for the `gen-*.mjs` generators: `--check` vs write, marker-block replacement.
 * @skill check-changes
 *
 * Every generator is `node tools/gen-<x>.mjs [--check]`: without the flag it
 * writes the target; with it, it exits 1 (and prints the first differing line)
 * when the committed file is not byte-identical to a fresh regeneration. The
 * freshness test in tests/unit/generated-docs.test.mjs runs the `--check` form,
 * so drift between source and generated doc cannot land silently.
 *
 * Generators that own a BLOCK inside a hand-written doc use replaceBlock():
 * the text between `<!-- GENERATED: name -->` and `<!-- /GENERATED -->` is
 * replaced, everything outside it is kept verbatim. The markers must already
 * exist — a generator never guesses where in a hand-written file its table
 * belongs. replaceBlock is the GENERATED-marker wrapper around spliceMarked;
 * gen-shell's replaceMarked is the other wrapper (close-marker tail "at-line").
 *
 * readMarkedEval slices a START/END literal and evaluates it. The garage and
 * settings default readers both call it.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isBuilt } from "../lib/generated-paths.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function readRepo(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

/** First line where two texts differ, for a --check message. */
export function firstDiff(a, b) {
  const la = a.split("\n"), lb = b.split("\n");
  const n = Math.max(la.length, lb.length);
  for (let i = 0; i < n; i++) {
    if (la[i] !== lb[i]) {
      return `line ${i + 1}:\n  committed: ${JSON.stringify(la[i] ?? "<eof>").slice(0, 160)}\n  generated: ${JSON.stringify(lb[i] ?? "<eof>").slice(0, 160)}`;
    }
  }
  return "identical";
}

/** Thrown by readMarkedEval when either marker is absent. Callers map it to their own error text. */
export class MarkedBlockGone extends Error {
  constructor() {
    super("marked block is gone");
    this.name = "MarkedBlockGone";
  }
}

/**
 * Slice `src` between `start` and `end` and evaluate the literal.
 * `returnExpr` is what the block returns (`"DEF"` or `"{ DEF, META }"`).
 * @param {string} src
 * @param {string} start
 * @param {string} end
 * @param {string} returnExpr
 * @returns {{ value: unknown, a: number, b: number }}
 */
export function readMarkedEval(src, start, end, returnExpr) {
  const a = src.indexOf(start);
  const b = src.indexOf(end);
  if (a < 0 || b < 0) throw new MarkedBlockGone();
  const body = src.slice(a + start.length, b);
  const value = new Function(`${body}; return ${returnExpr};`)();
  return { value, a, b };
}

/**
 * The one marker splice. Callers keep their own error text.
 * `tail` is the close-marker policy: `"at-marker"` keeps from the close marker
 * itself (replaceBlock); `"at-line"` keeps from the start of that line
 * (replaceMarked). `searchFrom` is where the close scan starts: `"at-open"`
 * (replaceBlock) or `"after-open"` (replaceMarked). The open marker stays.
 * `body` is inserted as given — replaceBlock trims trailing space before calling.
 * @param {string} text
 * @param {string} open
 * @param {string} close
 * @param {string} body
 * @param {{ tail: "at-marker" | "at-line", searchFrom: "at-open" | "after-open" }} policy
 * @returns {{ text: string } | { missing: "open" | "close" }}
 */
export function spliceMarked(text, open, close, body, { tail, searchFrom }) {
  const a = text.indexOf(open);
  if (a < 0) return { missing: "open" };
  const from = searchFrom === "after-open" ? a + open.length : a;
  const b = text.indexOf(close, from);
  if (b < 0) return { missing: "close" };
  const tailAt = tail === "at-line" ? text.lastIndexOf("\n", b) + 1 : b;
  const head = searchFrom === "after-open" ? text.slice(0, a + open.length) : text.slice(0, a) + open;
  return { text: head + "\n" + body + text.slice(tailAt) };
}

/**
 * Replace the marked block inside `doc`. Throws when the markers are missing
 * or malformed, because writing a table into the wrong place is worse than
 * writing nothing.
 */
export function replaceBlock(doc, name, body) {
  const open = `<!-- GENERATED: ${name} -->`;
  const close = "<!-- /GENERATED -->";
  const spliced = spliceMarked(doc, open, close, body.replace(/\s+$/, "") + "\n", {
    tail: "at-marker",
    searchFrom: "at-open",
  });
  if (spliced.missing === "open") throw new Error(`marker ${open} not found — add it to the doc where the generated block belongs`);
  if (spliced.missing === "close") throw new Error(`closing marker ${close} not found after ${open}`);
  return spliced.text;
}

/**
 * Gate a generator's argv (2026-10-10, G1): an unknown flag (`--chek`, `-c`,
 * `--dry`) used to fall through to WRITE mode and rewrite a tracked file, as
 * gen-shell did until 2026-10-05. Returns null to continue, or the exit code
 * (0 for --help, 2 for an unknown argument) after printing why.
 */
export function argGate(argv, { allowed = ["--check"], tool = process.argv[1] ? path.relative(ROOT, process.argv[1]) : "the generator", usage: usageText = "" } = {}) {
  const usage = usageText || `usage: node ${tool} [${allowed.join("] [")}]\n  Regenerates its target from source; --check only reports drift.`;
  if (argv.includes("--help") || argv.includes("-h")) { process.stdout.write(usage + "\n"); return 0; }
  const unknown = argv.filter((a) => !allowed.includes(a));
  if (unknown.length) { process.stderr.write(`${tool}: unknown argument ${unknown.join(" ")}\n${usage}\n`); return 2; }
  return null;
}

/**
 * Write or check `rel`. Returns the process exit code: 0 clean/written, 1 the
 * committed file drifted (check mode only), 2 an unknown argument.
 */
export function emit(rel, content, argv = process.argv.slice(2)) {
  const gated = argGate(argv);
  if (gated !== null) return gated;
  return emitOne(rel, content, { check: argv.includes("--check") });
}

/**
 * `emit` for a generator with several targets (#7935 m4, #7408 row 8): one argv gate, then every
 * [rel, content] pair of `files` (an object or an iterable of pairs) is written or checked with emit's
 * wording. Returns 0, 1 when any target drifted (check mode), or the gate's code. `gate: false` when the
 * caller already gated its argv; `gen` names the generator in the STALE hint (default: argv[1]);
 * `root` is the tree the paths are relative to (tests).
 */
export function emitAll(files, argv = process.argv.slice(2), { gate = true, gen, root = ROOT } = {}) {
  if (gate) {
    const gated = argGate(argv);
    if (gated !== null) return gated;
  }
  const check = argv.includes("--check");
  let code = 0;
  for (const [rel, content] of (Symbol.iterator in Object(files) ? files : Object.entries(files))) {
    code = Math.max(code, emitOne(rel, content, { check, gen, root }));
  }
  return code;
}

function emitOne(rel, content, { check, gen, root = ROOT }) {
  const abs = path.join(root, rel);
  const current = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
  const bytes = Buffer.byteLength(content, "utf8");
  if (check) {
    if (current === content) {
      process.stdout.write(`${rel}: up to date (${bytes} bytes)\n`);
      return 0;
    }
    // A built path (gitignored; built where it is served or read) has no committed
    // copy to drift from: an absent file is not stale (tools/gen/ensure-built.mjs builds it).
    if (current === null && isBuilt(rel)) {
      process.stdout.write(`${rel}: absent (built path, not committed; ensure-built.mjs builds it)\n`);
      return 0;
    }
    // The generator's REAL path, relative to the repo — not `tools/` plus its
    // basename, which every generator has printed since they moved into
    // tools/gen/ and which sends the reader to a path that does not exist.
    gen = gen || (process.argv[1] ? path.relative(ROOT, process.argv[1]) : "the generator");
    process.stdout.write(`${rel}: STALE — regenerate with \`node ${gen}\`\n${firstDiff(current || "", content)}\n`);
    return 1;
  }
  if (current === content) {
    process.stdout.write(`${rel}: unchanged (${bytes} bytes)\n`);
    return 0;
  }
  fs.writeFileSync(abs, content);
  process.stdout.write(`${rel}: written (${bytes} bytes)\n`);
  return 0;
}

export { isMain } from "../lib/is-main.mjs";

/**
 * A generator's main: run `fn` (sync or async) and set process.exitCode to its
 * return value; a throw prints its message and exits 2. One body for the
 * try/catch every generator used to copy.
 * @param {() => number | void | Promise<number | void>} fn
 */
export async function runMain(fn) {
  try {
    const code = await fn();
    if (typeof code === "number") process.exitCode = code;
  } catch (e) {
    process.stderr.write(String(e?.message || e) + "\n");
    process.exitCode = 2;
  }
}

/**
 * Bring a BUILD PRODUCT up to date: a generated file that is gitignored and built
 * where it is served (tools/gen/ensure-built.mjs; docs/notes/DEPLOY-TIME-GEN-2026-10-28.md).
 * Writes only when the bytes differ, through a temp file and a rename, so a test or a
 * static server reading it concurrently sees the old bytes or the new, never half a file.
 * @param {string} abs absolute path
 * @param {string} content
 * @returns {"fresh" | "missing" | "stale"} the state BEFORE the call ("fresh" = nothing written)
 */
export function ensureFile(abs, content) {
  const current = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
  if (current === content) return "fresh";
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content);
  // A failed rename (target is a directory, EXDEV, EPERM) must not leave the tmp beside the target (#11444 G5).
  try { fs.renameSync(tmp, abs); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  return current === null ? "missing" : "stale";
}
