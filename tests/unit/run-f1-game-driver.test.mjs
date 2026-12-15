/* run-f1-game-driver.test.mjs — the run-f1-game skill's REPL driver without a browser: flag parsing, press
 * matching, recipe expansion, the help text against the commands the driver handles, and the refusals that must
 * fire before Playwright loads (bad flag, subagent, --help).
 *
 * Run: node --test tests/unit/run-f1-game-driver.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { parseFlags, matchLabel, pickControl, expandRecipe, COMMANDS, HELP, RECIPE_NAME } from "../../.claude/skills/run-f1-game/driver-lib.mjs";

const SKILL = path.join(ROOT, ".claude/skills/run-f1-game");
const DRIVER = path.join(SKILL, "driver.mjs");
const run = (args, env = {}) => nodeRun(DRIVER, args, { APEX_SUBAGENT: "", ...env }, { input: "", timeout: 20000 });

test("defaults: Bryce's phone window, his profile, TLX forced to GL", () => {
  const o = parseFlags([]);
  assert.equal(o.phone, true);
  assert.equal(o.window, "standalone");
  assert.equal(o.fresh, false);
  assert.equal(o.backend, "three");
  assert.equal(o.dpr, null);
});

test("--desktop and --viewport leave the phone recipe", () => {
  assert.equal(parseFlags(["--desktop"]).phone, false);
  const o = parseFlags(["--viewport", "1280x720"]);
  assert.equal(o.phone, false);
  assert.deepEqual(o.viewport, { width: 1280, height: 720 });
});

test("bad flags throw instead of running the wrong device", () => {
  assert.throws(() => parseFlags(["--viewport", "big"]), /WxH/);
  assert.throws(() => parseFlags(["--window", "ipad"]), /--window is one of/);
  assert.throws(() => parseFlags(["--backend", "vulkan"]), /--backend is one of/);
  assert.throws(() => parseFlags(["--dpr", "9"]), /--dpr/);
  assert.throws(() => parseFlags(["--dpr"]), /needs a value/);
  assert.throws(() => parseFlags(["--headed"]), /unknown flag/);
});

test("matchLabel: exact beats prefix, case-insensitive, -1 on a miss or blank", () => {
  const labels = ["Race — One Grand Prix", "RACE SETUP", "Race"];
  assert.equal(matchLabel(labels, "race"), 2);
  assert.equal(matchLabel(labels, "race setup"), 1);
  assert.equal(matchLabel(labels, "Race —"), 0);
  assert.equal(matchLabel(labels, "nope"), -1);
  assert.equal(matchLabel(labels, "  "), -1);
});

test("pickControl: exact beats prefix, on-screen beats a tile scrolled off the strip, -1 on a miss", () => {
  // The circuit picker's shape: aria-label tiles in a horizontal strip, most of them scrolled out of view.
  const strip = [{ label: "Race — One Grand Prix", inView: true }, { label: "SPAIN", inView: true },
    { label: "MONZA", inView: true }, { label: "SPA", inView: false }, { label: "SUZUKA", inView: false }];
  assert.equal(pickControl(strip, "spa"), 3);
  assert.equal(pickControl(strip, "suz"), 4);
  assert.equal(pickControl(strip, "sp"), 1);
  assert.equal(pickControl(strip, "monza"), 2);
  assert.equal(pickControl([{ label: "MONZA", inView: false }, { label: "MONZA", inView: true }], "monza"), 1);
  assert.equal(pickControl(strip, "yas"), -1);
  assert.equal(pickControl(strip, ""), -1);
});

test("expandRecipe: args, defaults, comments; a missing arg is an error, not a literal $1", () => {
  const text = "# comment\n\npress ${1:-MONZA}\nrace $2 day\n";
  assert.deepEqual(expandRecipe(text, ["SPA", "spa"]), ["press SPA", "race spa day"]);
  assert.throws(() => expandRecipe(text, []), /needs argument \$2/);
  assert.deepEqual(expandRecipe("press ${1:-MONZA}", []), ["press MONZA"]);
});

test("expandRecipe: the highest $N a recipe uses takes the rest of the line (multi-word tile labels)", () => {
  assert.deepEqual(expandRecipe("press ${1:-MONZA}\n", ["ABU", "DHABI"]), ["press ABU DHABI"]);
  assert.deepEqual(expandRecipe("race $1 $2\n", ["spa", "day", "dry"]), ["race spa day dry"]);
  assert.deepEqual(expandRecipe("press LAPS\n", ["extra"]), ["press LAPS"]);
});

test("every command the driver handles is in the help, and the reverse", () => {
  const src = fs.readFileSync(DRIVER, "utf8");
  const handled = [...src.matchAll(/^\s*case "([a-z]+)":/gm)].map((m) => m[1]).sort();
  assert.deepEqual(handled, [...COMMANDS].sort(), "driver.mjs switch cases vs driver-lib COMMANDS");
  const listed = HELP.split("\n").filter((l) => /^  [a-z]/.test(l)).map((l) => l.trim().split(/\s+/)[0]).sort();
  assert.deepEqual(listed, [...COMMANDS].sort(), "HELP command lines vs COMMANDS");
});

test("every recipe parses, is named like RECIPE_NAME, and only uses known commands", () => {
  const dir = path.join(SKILL, "recipes");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".txt"));
  assert.ok(files.length >= 3, "the recipes folder ships its recipes");
  assert.deepEqual(files.filter((f) => !RECIPE_NAME.test(f.slice(0, -4))), [], "recipe file names `run` accepts");
  for (const f of files) {
    // Fill every $n so a required argument does not throw here.
    const lines = expandRecipe(fs.readFileSync(path.join(dir, f), "utf8"), ["a", "b", "c", "d"]);
    assert.deepEqual(lines.filter((l) => !COMMANDS.includes(l.split(/\s+/)[0])), [], `${f}: unknown commands`);
  }
});

test("--help, a bad flag and a subagent all answer before any browser loads", () => {
  const help = run(["--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.equal(help.stdout.trim(), HELP.trim());
  const bad = run(["--nope"]);
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout.trim(), "ERR unknown flag --nope (try --help)");
  const sub = run([], { APEX_SUBAGENT: "1" });
  assert.equal(sub.status, 2);
  assert.equal(sub.stdout.trim(), "ERR a subagent never starts a browser (AGENTS.md rule 10)");
});

import { runInNewContext } from "node:vm";
import { viewportShot } from "../../.claude/skills/run-f1-game/driver-shot.mjs";

test("viewport readback restores render mode after success or timeout and keeps device pixels for files", async () => {
  for (const initial of [false, true, null]) {
    let mode = initial;
    const window = initial === null ? {} : { __apex: { headless(value = mode) { mode = value; return mode; } } };
    const page = {
      evaluate: (fn, value) => runInNewContext(`(${fn})(value)`, { window, value }),
      screenshot: async ({ scale, path, timeout }) => {
        assert.equal(mode, initial === null ? null : true);
        assert.equal(timeout, 60000);
        if (path) {
          assert.equal(scale, "device");
          throw new Error("capture timeout");
        }
        return scale;
      },
    };
    assert.equal(await viewportShot(page), "css");
    assert.equal(mode, initial);
    await assert.rejects(viewportShot(page, "grid.png"), /capture timeout/);
    assert.equal(mode, initial);
  }
});
