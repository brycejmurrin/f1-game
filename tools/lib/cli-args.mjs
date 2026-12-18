// @doc Shared CLI flag reader: both `--name=v` and `--name v`, and an unknown flag is an ERROR not a shrug.
//
// WHY THIS EXISTS. Four garage/car tools each hand-rolled a `flag()` and they
// did not agree, so the same spelling meant different things per tool.
// Measured 2026-09-09:
//
//   spine-station    --team=redbull -> redbull     --team redbull -> MCLAREN
//   flank-occlusion  --team=redbull -> redbull     --team redbull -> MCLAREN
//   garage-angles    both forms work
//   garage-frame     both forms work
//
// The space form was silently dropped by the two OFFLINE MEASUREMENT tools —
// the ones whose whole output is numbers you then act on. They printed a full
// table of McLaren placements under a heading the caller believed was Red Bull,
// and nothing anywhere said otherwise. spine-station's own header even
// cross-references garage-angles in the space form, so the docs taught the
// spelling that broke it.
//
// A measurement tool that measures the wrong thing quietly is worse than one
// that crashes, so this rejects what it does not recognise rather than falling
// back to a default. That also catches the typo case (`--tema=redbull`), which
// every hand-rolled version answered with the default team and a straight face.
const VALUE = /^--[a-z0-9][a-z0-9-]*=/i;

/** A flag mistake is the CALLER's typo, not a crash in the tool — print the
 *  one line that says what to type and exit 1, never a node stack trace. */
export class CliArgError extends Error {}
export function runCli(main) {
  return main().catch((e) => {
    console.error(e instanceof CliArgError ? e.message : e);
    process.exit(1);
  });
}

/** Top-level form: a tool that parses at MODULE scope has no main() for
 *  runCli to wrap, and a CliArgError there escapes as an unhandled rejection
 *  with a stack trace. Use this when the parse is not inside main(). */
export function parseFlags(argv, known) {
  try {
    return makeFlags(argv, known);
  } catch (e) {
    if (!(e instanceof CliArgError)) throw e;
    console.error(e.message);
    process.exit(1);
  }
}

/** STRICT ENTRY for a CLI the rulebook names (audit3 T7/T8, audit4 cli-help).
 *  `--help`/`-h` prints `usage` and exits 0; an unknown `--flag` prints the
 *  near-miss line plus the usage on stderr and exits 2 (a usage error, the
 *  POSIX/sysexits convention, distinct from a tool's own exit 1 = red).
 *  Call it FIRST, before any fetch, spawn or file write: a typo'd
 *  `deploy.mjs --gate-onyl` used to run the full deploy. Any `known` flag the
 *  usage text never mentions is appended as a `flags:` line, so `--help` can
 *  never omit a parsed flag again (test-bg's `--timeout`, deploy's `--train`).
 *  `exit` is injectable for tests. Returns the makeFlags reader. */
export function strictFlags(argv, known, usage, { exit = (c) => process.exit(c) } = {}) {
  const all = [...new Set([...known, "--help"])];
  const text = String(usage).replace(/\s+$/, "");
  const missing = all.filter((k) => k !== "--help" && !new RegExp(`${k}(?![a-z0-9-])`).test(text));
  const full = missing.length ? `${text}\n  flags: ${missing.join(" ")}` : text;
  if (argv.includes("--help") || argv.includes("-h")) { console.log(full); exit(0); return null; }
  try { return makeFlags(argv, all); }
  catch (e) {
    if (!(e instanceof CliArgError)) throw e;
    console.error(`${e.message}\n\n${full}`);
    exit(2);
    return null;
  }
}

/** LEGACY presets for makeFlags: the tools/check instruments' hand-rolled
 *  space-form `flag(name, dflt)`, moved here as written (#9578). Names go in
 *  bare (`flag("track")`), `--x=1` is NOT read, unknown flags pass (`known`
 *  null), and each copy decided differently whether the next token is a value;
 *  `takes` keeps that per kind. tests/unit/check-argv-table.test.mjs pins the
 *  table. Unifying them onto the strict reader is a behaviour change. */
const dash2 = (n) => !n.startsWith("--");
export const LEGACY_ARGV = Object.freeze({
  dash2: Object.freeze({ prefix: "--", eq: false, takes: (n) => !!n && dash2(n) }),
  any: Object.freeze({ prefix: "--", eq: false, takes: (n) => !!n }),
  definedDash2: Object.freeze({ prefix: "--", eq: false, takes: (n) => n != null && dash2(n) }),
  defined: Object.freeze({ prefix: "--", eq: false, takes: (n) => n != null }),
});

/** `known` is every flag the tool accepts, WITH the leading dashes. Anything
 *  else in argv that looks like a flag throws, naming the near misses.
 *  `known` null skips that check (a LEGACY_ARGV tool only). Options:
 *  `prefix` is prepended to every name, `eq: false` ignores `--x=v`, and
 *  `takes(next)` says whether the token after `--x` is its value. */
export function makeFlags(argv, known, { prefix = "", eq = true, takes = (n) => n !== undefined && !n.startsWith("-") } = {}) {
  const set = new Set(known || []);
  for (const a of known === null ? [] : argv) {
    if (!a.startsWith("--") || a === "--") continue;
    const name = VALUE.test(a) ? a.slice(0, a.indexOf("=")) : a;
    if (set.has(name)) continue;
    throw new CliArgError(unknownFlag(name, known));
  }
  const read = (bare, dflt) => {
    const name = prefix + bare;
    const hit = eq && argv.find((a) => a.startsWith(name + "="));
    if (hit) return hit.slice(name.length + 1) || dflt;
    const i = argv.indexOf(name);
    // `--a --b` must not read "--b" as a's value; by default a bare "-" prefix ends it.
    if (i >= 0 && takes(argv[i + 1])) return argv[i + 1];
    return dflt;
  };
  return {
    flag: read,
    /** Comma list; empty entries drop out so `--x=a,,b` is two. */
    list: (name, dflt) => (read(name, dflt) || "").split(",").map((s) => s.trim()).filter(Boolean),
    has: (bare) => argv.includes(prefix + bare) || (eq && argv.some((a) => a.startsWith(prefix + bare + "="))),
  };
}

/** The one line an unknown flag gets: a typo is nearly always one edit away from a real flag, so say which. */
function unknownFlag(name, known) {
  const near = known.filter((k) => k.startsWith(name.slice(0, 4)) || name.startsWith(k.slice(0, 4)));
  return `unknown flag ${name}${near.length ? ` — did you mean ${near.join(" or ")}?` : ""}\n  accepts: ${known.join(" ")}`;
}

const PR_NUMBER = /^#?(\d{1,7})$/;

/** THE PR-ARGUMENT CONTRACT (#13315, plan #13309 B4) for a tools/ci CLI that takes one PR number.
 *
 *  WHY. On 2026-12-17 `node tools/ci/ready-gate.mjs 13289` read nothing from the bare 13289: its hand-rolled
 *  `opt()` skipped positionals, so it judged the local HEAD and refused, and the caller read that as #13289's
 *  verdict. Seventeen tools/ci CLIs took a PR number in two conventions (`--pr <n>` or a bare `<n>`), so the
 *  commonest spelling worked on some and was silently ignored on others.
 *
 *  The contract: a bare integer positional (`13289` or `#13289`) means `<flag> 13289`; `--k v` and `--k=v` read
 *  alike; anything else is refused, never ignored: an unknown flag (with the near-miss line), a value on a bool
 *  flag, a positional that is not a PR number, two PR numbers, or `<flag>` and the bare number disagreeing.
 *  `values` are the flags that take a value (the PR flag is added), `bools` the ones that do not (`--help`/`-h`
 *  are added). A value flag takes the next token unless it starts with `--`, so `--timeout -5` still reaches the
 *  tool's own range check. Pure: returns `{ pr, argv, error }` and never exits, so a `main(argv)` that returns
 *  its code keeps doing so. `argv` is the normalised list (space form, the bare number moved to `<flag> <n>`,
 *  a leading `#` dropped), so a tool's existing `argv.indexOf(...)` reads keep working unchanged; `pr` is the
 *  number as a string, or null when none was given. */
export function prArg(argv, { values = [], bools = [], flag = "--pr" } = {}) {
  const vals = new Set([flag, ...values]);
  const flags = new Set([...bools, "--help", "-h"]);
  const known = [...vals, ...flags];
  const fail = (error) => ({ pr: null, argv: [...argv], error });
  const out = [], loose = [];
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (!a.startsWith("-") || a === "-") { loose.push(a); continue; }
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const name = eq > 0 ? a.slice(0, eq) : a;
    if (vals.has(name)) {
      out.push(name);
      if (eq > 0) out.push(a.slice(eq + 1));
      else if (argv[i + 1] !== undefined && !String(argv[i + 1]).startsWith("--")) out.push(String(argv[++i]));
    } else if (flags.has(name)) {
      if (eq > 0) return fail(`${name} takes no value (got ${JSON.stringify(a)})`);
      out.push(name);
    } else return fail(unknownFlag(name, known));
  }
  const notPr = loose.find((a) => !PR_NUMBER.test(a));
  if (notPr !== undefined) return fail(`unexpected argument ${JSON.stringify(notPr)}: the only bare argument is a PR number (13289 or #13289)`);
  const given = [];
  for (let i = 0; i < out.length; i++) {
    if (out[i] !== flag) continue;
    const v = out[i + 1];
    if (v === undefined || vals.has(v) || flags.has(v) || !PR_NUMBER.test(v)) return fail(`${flag} needs a PR number${v === undefined || vals.has(v) || flags.has(v) ? "" : `, got ${JSON.stringify(v)}`}`);
    out[i + 1] = v.replace(/^#/, "");
    given.push(out[i + 1]);
  }
  const nums = [...new Set([...given, ...loose.map((a) => a.replace(/^#/, ""))])];
  if (nums.length > 1) return fail(`one PR number only: got ${nums.join(" and ")}`);
  const pr = nums[0] ?? null;
  if (pr !== null && !given.length) out.push(flag, pr);
  return { pr, argv: out, error: null };
}

/** NON-VALIDATING value reader, `(name, dflt) => value`, for a tool whose unknown-flag check lives elsewhere
 *  (parseFlags, its own allowlist) or nowhere. The defaults read exactly like makeFlags' `flag`; each option
 *  names one way a hand-rolled copy drifted, so the move onto this file kept every tool's behaviour and the
 *  drift is now spelled out at the call (#9578; the per-tool table is tests/unit/shot-argv-table.test.mjs).
 *    prefix   prepended to `name` ("--" for a tool that passes bare names)
 *    eq       false: `--name=v` is not read at all
 *    emptyEq  "empty": `--name=` gives "" (default: gives dflt)
 *    stop     a next token starting with this is not a value; "" means any next token is
 *    blank    false: an empty "" next token is not a value
 *    missing  "next": a present flag with no value gives argv[i+1] as is (undefined at the end); default: dflt */
export function argReader(argv, { prefix = "", eq = true, emptyEq = "default", stop = "-", blank = true, missing = "default" } = {}) {
  return (name, dflt) => {
    const n = prefix + name;
    const hit = eq ? argv.find((a) => a.startsWith(n + "=")) : undefined;
    if (hit !== undefined) {
      const v = hit.slice(n.length + 1);
      return v || emptyEq === "empty" ? v : dflt;
    }
    const i = argv.indexOf(n);
    if (i < 0) return dflt;
    const next = argv[i + 1];
    if (next !== undefined && (blank || next !== "") && !(stop && next.startsWith(stop))) return next;
    return missing === "next" ? next : dflt;
  };
}

/** TYRE WEAR for the AI instruments (`ai-pace` / `ai-field` / `ai-line` /
 *  `ai-human`), which parse at module scope and share a hand-rolled `flag()`
 *  each, so this reads argv itself rather than going through makeFlags.
 *
 *  WHY IT EXISTS. tools/lib/game-vm.cjs seeds `tyreWear: "off"` so a physics
 *  trace measures the driving model rather than this month's product default
 *  (see the comment there). The shipped default is `store.get("tyreWear",
 *  "light")`, so everything downstream of wear — AiDrive.stintPlan, pitNow,
 *  compoundFor, degCost and pits.think — is INERT in all four instruments.
 *  Every strategy claim measured with them is therefore a no-wear claim.
 *  `--wear light|real` turns the seam on so it can be measured at all.
 *
 *  DEFAULT STAYS "off" on purpose: the numbers already recorded in
 *  docs/notes/AI-FIELD-RESEARCH.md were taken with wear off, and a flag that
 *  silently moved them would invalidate the record it is meant to extend.
 *  The levels are TyreModel.LEVELS (js/physics/tyre-model.js); an unknown one
 *  is the caller's typo and exits 1 rather than quietly racing on slicks. */
export const WEAR_LEVELS = ["off", "light", "real"];
export function wearArg(argv, dflt = "off") {
  const eq = argv.find((a) => a.startsWith("--wear="));
  let v = dflt;
  if (eq) v = eq.slice("--wear=".length);
  else {
    const i = argv.indexOf("--wear");
    if (i >= 0) v = argv[i + 1] !== undefined && !argv[i + 1].startsWith("-") ? argv[i + 1] : "";
  }
  if (!WEAR_LEVELS.includes(v)) {
    console.error(`--wear: expected one of ${WEAR_LEVELS.join("|")}, got ${JSON.stringify(v)}`);
    process.exit(1);
  }
  return v;
}

/** Resolve a `--only=a,b` style id filter against the ids that exist.
 *  `raw` null (flag absent) means "no filter" and returns null. Otherwise each
 *  token must select at least one id (`match: "substring"` or exact, a trailing
 *  `*` meaning prefix), else throw a CliArgError naming the valid ids.
 *
 *  WHY. `menu-fit --only=title` matched no screen (the id is `menu`), ran zero
 *  cells, printed nothing and exited 0, so a clipped screen looked clean
 *  (#3305). A filter that selects nothing is the caller's typo, never a pass. */
export function pickIds(raw, ids, { flag = "--only", match = "substring" } = {}) {
  if (raw == null) return null;
  const toks = String(raw).split(",").map((s) => s.trim()).filter(Boolean);
  const hit = (tok, id) => (tok.endsWith("*") ? id.startsWith(tok.slice(0, -1))
    : match === "substring" ? id.includes(tok) : id === tok);
  const bad = toks.filter((t) => !ids.some((id) => hit(t, id)));
  if (!toks.length || bad.length) {
    throw new CliArgError(`${flag}: ${toks.length ? `no match for ${bad.map((b) => JSON.stringify(b)).join(", ")}` : "needs at least one id"}`
      + `\n  valid ids: ${ids.join(" ")}`);
  }
  return toks;
}

/** Print usage and exit 0 when argv asks for help. Browser/shot tools that
 *  parse positionals first used to treat `--help` as a track id or ignore it
 *  and launch Chromium (skilltest probe-debug, 2026-10-01). Call this BEFORE
 *  any launch / bind. Returns false when argv is not a help ask. */
export function exitIfHelp(argv, text) {
  if (!argv.includes("--help") && !argv.includes("-h") && argv[0] !== "help") return false;
  console.log(String(text).replace(/\s+$/, ""));
  process.exit(0);
}
