#!/usr/bin/env node
// agent — the agent-facing toolbelt as a CLI. Boots the game headless and calls
// @doc Agent toolbelt CLI — boots headless and calls one agent-view surface (`world`/`track`/`scene`/`rollout`/`help`).
// @skill agent-view
// one of the world-view hooks, printing JSON.
//
//   node tools/shot/agent.mjs help
//   node tools/shot/agent.mjs help physState   # one hook from docs/agent-index.json, no browser
//   node tools/shot/agent.mjs monza world --detail brief
//   node tools/shot/agent.mjs monza world --detail full --at 0.25 --speed 70
//   node tools/shot/agent.mjs monaco track --what corners
//   node tools/shot/agent.mjs monza scene --radius 120 --kinds tree,building --limit 8
//   node tools/shot/agent.mjs spa    visible --limit 6
//   node tools/shot/agent.mjs monza rollout --seconds 6 --steer 0.1 --throttle
//   node tools/shot/agent.mjs monza  frame --cols 72 --rows 20
//   node tools/shot/agent.mjs monza  car --team ferrari --detail parts
//   node tools/shot/agent.mjs vegas  survey
//   node tools/shot/agent.mjs suzuka model --detail sections
//   node tools/shot/agent.mjs vegas  model --detail full --out artifacts/tmp/vegas.json
//   node tools/shot/agent.mjs monaco track --what corners --vm      # Node VM, no Chromium (~4 s)
//
// --vm boots the REAL js/game.js in a Node VM (tools/lib/game-vm.cjs: renderer
// and DOM stubbed) and runs the same command there: every JSON surface that
// needs no pixels (help, world, track, field, atmosphere, objective, describe,
// query, scene, rollout, survey, model, car) answers in seconds instead of after a
// 30-45 s SwiftShader boot. The rasters (render / frame / plan / visible)
// read the last DRAWN frame and are refused with --vm.
//
// WHY a CLI on top of __apex.world() and friends: an agent driving this game
// from a shell otherwise has to hand-roll the same Playwright boot, race/go/jump
// staging and page.evaluate() boilerplate for every question. That boilerplate is
// where the sharp edges live — a stale camera because no frame rendered, an
// obs() that returns null because player.px was never initialised. This does the
// staging correctly once.
//
// Sibling tools: apex-eval.mjs for an arbitrary __apex expression (the escape
// hatch), apex-capture.mjs for screenshots. Prefer this for "what is going on".

import { launchChromium, shutdown, sleep, startStaticServer } from "../lib/harness.mjs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { realpathSync } from "node:fs";

import { chromiumArgsForBackend, installProbeInit, raceTrack, waitForApex } from "./probe-page.mjs";
import { argReader, parseFlags } from "../lib/cli-args.mjs";
import { BRYCE_WINDOWS } from "../lib/bryce-phone.mjs";

export const AGENT_FRAME_COMMANDS = Object.freeze(["render", "frame", "plan", "visible"]);
export const AGENT_WEATHERS = Object.freeze(["dry", "wet", "rain", "overcast", "fog"]);
export const AGENT_TODS = Object.freeze(["dawn", "day", "dusk", "night"]);
// Storm works on the raw CLI. The existing MCP contract exposes only the common weather modes.
const CLI_WEATHERS = [...AGENT_WEATHERS, "storm"];
// The owner's iPhone 15 landscape window (852x393), not the 844x390 iPhone 12-14 cell.
const { width: VW, height: VH } = BRYCE_WINDOWS.standalone;
const OWNER_VIEWPORT = { width: VW, height: VH };
const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");

const COMMANDS = {
  help: "the agent surface manifest; `help <hook>` prints one row from docs/agent-index.json and does not boot",
  world: "egocentric snapshot   --detail brief|drive|full  --horizon <s>  --points <n>",
  track: "static track data     --what corners|sectors|profile|all",
  field: "the grid / standings  --detail brief|full",
  atmosphere: "the light as text  (day/night, sun, fog, wet road)",
  objective: "what the GAME is  (win condition, trade-offs, constraints)",
  describe: "ONE thing in full   --id prop:12|corner:T3|car:4|span:2",
  query: "a bounded slice     --kind pine --near <m> --from <m> --to <m> --limit <n>",
  scene: "named scenery nearby  --radius <m>  --kinds a,b  --limit <n>  (--visible = on-screen)",
  render: "the ONE raster aid  --what view|map|circuit|car  --cols <n>  --ss <1-6>  --camera <mode>  (APPROXIMATE)",
  rollout: "drive an interval   --seconds <s>  --steer <-1..1>  --throttle  --brake  --samples <n>",
  car: "the car as JSON      --team <id>  --detail parts",
  visible: "[deprecated] scene --visible",
  frame: "[deprecated] render --what view",
  plan: "[deprecated] render --what map",
  survey: "geometry DEFECTS    --stations <n>  --lats <n>  --reach <m>  --profile",
  model: "the WHOLE circuit    --detail summary|sections|full  --offset <n>  --limit <n>  --out <file>",
};


// Flags that take a following value (the rest of the known list are booleans).
const FLAG_VALUE = new Set(["at", "camera", "cols", "detail", "from", "horizon", "id", "kind", "kinds", "lateral", "lats", "limit", "near", "offset", "out", "points", "radius", "range", "reach", "rows", "samples", "seconds", "seed", "speed", "ss", "stations", "steer", "team", "to", "tod", "weather", "what"]);

/** The hook name in `help <hook>` / `<track> help <hook>`, or null for a full manifest.
 *  Colliding CLI command names (world, track, …) still count as hook queries so
 *  `help world` resolves docs/agent-index.json without booting Chromium (#3327). */
function helpHookName(args) {
  const i = args.indexOf("help");
  if (i < 0) return null;
  for (let j = i + 1; j < args.length; j++) {
    const a = args[j];
    if (a.startsWith("--")) {
      const name = a.split("=")[0].slice(2);
      if (!a.includes("=") && FLAG_VALUE.has(name) && args[j + 1] && !args[j + 1].startsWith("--")) j++;
      continue;
    }
    return a.replace(/\(\)$/, "");
  }
  return null;
}


// THE COMMAND, as one plain function over the agent surface `a`: Playwright
// serialises its source into the page, the VM route calls it directly.
function runCommand(a, o) {
      switch (o.cmd) {
        case "world":
          return a.world({ detail: o.detail, horizonS: o.horizonS, points: o.points });
        case "track":
          return a.trackInfo({ what: o.what });
        case "field":
          return a.field({ detail: o.modelDetail === "full" ? "full" : "brief" });
        case "atmosphere":
          return a.atmosphere();
        case "objective":
          return a.objective();
        case "describe":
          return a.describe(o.id);
        case "query":
          return a.query({ kind: o.kinds ? o.kinds.split(",") : undefined,
                           near: o.nearM != null ? o.nearM : undefined,
                           fromS: o.fromS != null ? o.fromS : undefined,
                           toS: o.toS != null ? o.toS : undefined,
                           limit: o.limit || undefined });
        case "scene":
          if (o.visibleFlag) return a.scene({ visible: true, limit: o.limit || undefined });
          return a.scene({ radius: o.radius, limit: o.limit || undefined,
                           kinds: o.kinds ? o.kinds.split(",") : undefined });
        case "render": {
          const w = (o.what && o.what !== "corners") ? o.what : "view";
          return a.render({
            what: w, cols: o.cols, rows: o.rows, rangeM: o.range,
            camera: o.cam || undefined, edges: o.edges, ss: o.ss || undefined,
            radiusM: o.radius !== 150 ? o.radius : undefined, northUp: o.north,
            detail: o.modelDetail, offset: o.offset, team: o.team || undefined,
            limit: o.limit || undefined });
        }
        case "visible":
          return a.scene({ visible: true, limit: o.limit || undefined });
        case "frame":
          return a.render({ what: "view", cols: o.cols, rows: o.rows, rangeM: o.range,
                           camera: o.cam || undefined, edges: o.edges,
                           limit: o.limit || undefined });
        case "plan":
          return a.render({ what: "map", radiusM: o.radius !== 150 ? o.radius : undefined,
                          cols: o.cols, northUp: o.north });
        case "car":
          return a.carView({ team: o.team || undefined, cols: o.cols || undefined,
                             detail: (o.modelDetail === "parts" || o.modelDetail === "render")
                               ? o.modelDetail : undefined });
        case "survey":
          return a.survey({ at: o.stations || undefined, lats: o.lats || undefined,
                            reachM: o.reach, limit: o.limit || undefined,
                            profile: o.profileFlag });
        case "model":
          return a.render({ what: "circuit", detail: o.modelDetail, offset: o.offset,
                                limit: o.limit || undefined });
        case "rollout":
          return a.rollout({ seconds: o.seconds, samples: o.samples,
                             input: { steer: o.steer, throttle: o.throttle, brake: o.brake } });
        default:
          return { ok: false, error: "UnknownCommand", command: o.cmd };
      }
}

// The real collaborators. main() takes overrides for any of them, so a unit test imports THIS module and
// runs the real entry with stubs (tests/unit/capture-tools-agent.test.mjs) instead of a regex-stripped copy.
export const DEFAULT_DEPS = Object.freeze({
  process, console, createRequire, launchChromium, shutdown, sleep, startStaticServer,
  chromiumArgsForBackend, installProbeInit, parseFlags,
});

/** The CLI. `argv` is process.argv.slice(2); `deps` overrides DEFAULT_DEPS. Resolves when the command is done. */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const { process, console, createRequire, launchChromium, shutdown, sleep, startStaticServer,
    chromiumArgsForBackend, installProbeInit, parseFlags } = { ...DEFAULT_DEPS, ...deps };

  if (!argv.length || argv[0] === "-h" || argv[0] === "--help") {
    console.log("usage: node tools/shot/agent.mjs <track> <command> [options]\n");
    for (const [k, v] of Object.entries(COMMANDS)) console.log(`  ${k.padEnd(9)} ${v}`);
    console.log("\nstaging:  --at <frac 0-1>  --speed <m/s>  --lateral <m>  "
              + `--weather ${CLI_WEATHERS.join("|")}  --tod ${AGENT_TODS.join("|")}  --seed <uint32>  --vm (Node VM, no browser)`);
    process.exit(0);
  }

  parseFlags(argv, ["--at", "--brake", "--camera", "--cols", "--detail", "--edges", "--from", "--horizon", "--id", "--kind", "--kinds", "--lateral", "--lats", "--limit", "--near", "--north", "--offset", "--out", "--points", "--profile", "--radius", "--range", "--reach", "--rows", "--samples", "--seconds", "--seed", "--speed", "--ss", "--stations", "--steer", "--team", "--throttle", "--to", "--tod", "--visible", "--vm", "--weather", "--what"]);

  // `help` is the one command that needs no circuit, so allow it in either slot.
  // When argv[0] is `help` and argv[1] is ALSO a command name (world, track, …),
  // the old swap left cmd=world and booted Chromium for a colliding hook (#3327).
  let track = argv[0], cmd = argv[1] || "world";
  if (argv[0] === "help") {
    cmd = "help";
    track = "monza";
  } else if (COMMANDS[argv[0]] && !COMMANDS[argv[1] || ""]) {
    cmd = argv[0];
    track = "monza";
  }
  if (!COMMANDS[cmd]) {
    console.error(`unknown command "${cmd}" — one of: ${Object.keys(COMMANDS).join(", ")}`);
    process.exit(1);
  }

  /** One index row. Reads the generated index so a single hook does not boot Chromium. */
  function printOneHook(name) {
    const fs = createRequire(ROOT + "/package.json")("node:fs");
    const file = ROOT + "/docs/agent-index.json";
    let idx;
    try { idx = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (e) {
      console.error(`agent: docs/agent-index.json is not readable (${e.message}) — node tools/docs/gen-agent-index.mjs`);
      return 2;
    }
    const hits = (idx.hooks || []).filter((h) => h.name === name);
    if (!hits.length) {
      console.error(`agent: no hook named "${name}" in docs/agent-index.json`);
      return 1;
    }
    console.log(JSON.stringify(hits.length === 1 ? hits[0] : hits, null, 2));
    return 0;
  }

  const hookQuery = cmd === "help" ? helpHookName(argv) : null;
  if (hookQuery) process.exit(printOneHook(hookQuery));

  // Bare names; a "-5" next token IS a value (negative offsets), `--x=` reads "".
  const flag = argReader(argv, { prefix: "--", emptyEq: "empty", stop: "--", blank: false });
  const has = (name) => argv.includes("--" + name);
  const weather = flag("weather", null);
  const tod = flag("tod", null);
  for (const [name, value, allowed] of [["weather", weather, CLI_WEATHERS], ["tod", tod, AGENT_TODS]]) {
    const option = "--" + name;
    const supplied = argv.some((arg) => arg === option || arg.startsWith(option + "="));
    if (supplied && !allowed.includes(value)) {
      console.error(`${option}: expected one of ${allowed.join("|")}, got ${value == null || value === "" ? "no value" : JSON.stringify(value)}`);
      return process.exit(2);
    }
  }
  const num = (name, def) => {
    const v = flag(name, null);
    return v == null ? def : Number(v);
  };

  const opts = {
    cmd,
    seed: num("seed", 1),
    // staging position as a lap fraction. A value >1 is not a fraction — it is a
    // stale `survey --at <count>` invocation, and passing it to jump() would wrap
    // to 0 and stage at the start line while looking deliberate. Fall back to the
    // default instead of silently teleporting somewhere the caller didn't ask for.
    at: num("at", 0.1) > 1 ? 0.1 : num("at", 0.1),
    speed: num("speed", 55),
    lateral: num("lateral", 0),
    weather,
    tod,
    detail: flag("detail", "drive"),
    horizonS: num("horizon", 4),
    points: num("points", 5),
    what: flag("what", "corners"),
    radius: num("radius", 150),
    // accept --kind and --kinds; a silently-unbound filter returned the whole
    // registry and looked like a working query
    kinds: flag("kinds", null) || flag("kind", null),
    limit: num("limit", 0),
    seconds: num("seconds", 5),
    steer: num("steer", 0),
    throttle: has("throttle"),
    brake: has("brake"),
    samples: num("samples", 8),
    modelDetail: flag("detail", "summary"),
    offset: num("offset", 0),
    cols: num("cols", 56),
    rows: num("rows", 16),
    ss: num("ss", 0),   // render({what:"car"}) supersampling override, 1-6 (0 = default)
    range: num("range", 500),
    team: flag("team", null),
    // survey samples N stations across the WHOLE lap — a count, not a position.
    // It used to read --at, which also means the staging frac 0-1, so
    // `survey --at 32` both asked for 32 stations AND fed jump(32) — and 32 % 1
    // is 0, silently staging at the start line. --stations is the flag; --at is
    // still honoured when >1 so old invocations keep working, but it no longer
    // doubles as staging (see the `at` guard below).
    stations: num("stations", 0) || (num("at", 0) > 1 ? num("at", 0) : 0),
    lats: num("lats", 0),
    profileFlag: has("profile"),
    reach: num("reach", 60),        // survey's lateral reach — distinct from frame's --range
    north: has("north"),
    edges: has("edges"),
    visibleFlag: has("visible"),
    cam: flag("camera", null),
    out: flag("out", null),
    id: flag("id", null),                 // describe: prop:12 | corner:T3 | car:4
    nearM: flag("near", null) != null ? num("near", 150) : null,   // query: radius around the car
    fromS: flag("from", null) != null ? num("from", 0) : null,     // query: arc window start (m)
    toS: flag("to", null) != null ? num("to", 0) : null,           // query: arc window end (m)
  };

  if (!Number.isInteger(opts.seed) || opts.seed < 0 || opts.seed > 0xffffffff) { console.error("seed must be a uint32"); process.exit(2); }

  // `car` is carView() JSON (measured geometry, no frame), so it runs in the VM too.
  // main() returns runVm()'s promise or the browser route's, so a caller can await the whole command.
  async function runVm() {
    if (AGENT_FRAME_COMMANDS.includes(cmd) || (cmd === "scene" && opts.visibleFlag)) {
      console.error(`agent: "${cmd}${cmd === "scene" ? " --visible" : ""}" reads the last drawn frame — there is none in the Node VM; drop --vm for it`);
      process.exit(2);
    }
    const { createGame } = createRequire(ROOT + "/package.json")("./tools/lib/game-vm.cjs");
    console.error(`agent: vm route track=${track} cmd=${cmd}`);
    let g = null;
    try {
      g = await createGame(cmd === "help" ? { search: "?seed=" + opts.seed } : { track, tod: opts.tod || undefined, wx: opts.weather || undefined, search: "?seed=" + opts.seed });
      if (cmd === "help") { console.log(JSON.stringify(g.apex.agentHelp(), null, 2)); }
      else {
        g.apex.go();
        g.apex.jump(opts.at, opts.speed, opts.lateral);
        await printResult(runCommand(g.apex, opts));
      }
    } catch (e) {
      console.error("agent failed:", e.message);
      process.exitCode = 1;
    } finally { if (g) g.close(); }
    // Pipe writes can still be pending after console.log returns. Flush before
    // exiting so a large JSON result reaches the MCP caller in full.
    const streams = [process.stdout, process.stderr].filter(Boolean);
    await Promise.all(streams.map(stream => new Promise(resolve => stream.write("", resolve))));
    process.exit(process.exitCode || 0);
  }


  async function printResult(result) {
      if ((opts.cmd === "frame" || opts.cmd === "plan" || opts.cmd === "render")
          && result && result.grid && result.grid.lines && !opts.out) {
        // Printing the raster inside a JSON string array defeats the purpose —
        // the grid is meant to be looked at.
        console.log(result.grid.lines.join("\n"));
        console.log(JSON.stringify({ legend: result.legend, coveragePct: result.coveragePct,
                                     horizonRow: result.grid.horizonRow,
                                     camera: result.camera, lighting: result.lighting,
                                     objects: result.objects }, null, 2));
        return;
      }
      const json = JSON.stringify(result, null, 2);
      if (opts.out) {
        // A full world dump is megabytes on a street circuit — writing it beats
        // paging it through a terminal, and the caller can then read what it needs.
        const { writeFileSync, mkdirSync } = await import("node:fs");
        const { dirname } = await import("node:path");
        const bytes = Buffer.from(json, "utf8");
        mkdirSync(dirname(opts.out), { recursive: true });
        writeFileSync(opts.out, bytes);
        console.log(JSON.stringify({ wrote: opts.out, bytes: bytes.length,
                                     detail: opts.modelDetail }, null, 2));
      } else {
        console.log(json);
      }
      if (result && result.ok === false) process.exitCode = 2;
  }

  if (has("vm")) return runVm();
return (async () => {
    const srv = await startStaticServer(ROOT);
    try {
      const browser = await launchChromium({
        args: chromiumArgsForBackend("three"),
      });
      const page = await browser.newPage({ viewport: OWNER_VIEWPORT });
      await installProbeInit(page, { backend: "three" });
      await page.goto(srv.url + "?seed=" + opts.seed);
      await waitForApex(page);   // budget and timer polling: probe-page.mjs APEX_BOOT_MS


      if (opts.cmd === "help") {
        console.log(JSON.stringify(await page.evaluate(() => window.__apex.agentHelp()), null, 2));
        return;
      }

      await raceTrack(page, track, { weather: opts.weather, tod: opts.tod, sleep });   // + the 1.6 s mesh-build settle

      // Stage the car, then let frames actually draw. visible() reads the LAST
      // RENDERED frame, so skipping this reports a camera still at its pre-jump
      // position — plausible-looking and wrong.
      await page.evaluate(([at, speed, lateral]) => {
        window.__apex.go();
        window.__apex.jump(at, speed, lateral);
      }, [opts.at, opts.speed, opts.lateral]);
      await page.evaluate(() => new Promise((res) => {
        let i = 0;
        const tick = () => (++i > 10 ? res(0) : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }));

      const result = await page.evaluate(([src, o]) => (new Function("return " + src)())(window.__apex, o), [runCommand.toString(), opts]);
      await printResult(result);
    } catch (e) {
      console.error("agent failed:", e.message);
      process.exitCode = 1;
    } finally {
      await shutdown();
    }
  })();
}

// Run only as the entry point: importing this module (a unit test) runs nothing.
const isEntry = (() => {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
})();
if (isEntry) main();
