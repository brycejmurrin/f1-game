// run-f1-game driver — the pure half: flags, help, label matching (press) and recipe expansion. No browser, no I/O, so
// tests/unit/run-f1-game-driver.test.mjs exercises it directly. driver.mjs owns everything that touches Chromium.
// @doc Pure helpers of the run-f1-game REPL driver (flags, help, press matching, recipe expansion); no browser.
// @skill run-f1-game

export const WINDOWS = ["standalone", "safari", "safari-short", "portrait", "w844"];
export const BACKENDS = ["three", "three-webgpu", "webgl2", "webgpu"];

/** argv → options. Throws on a value it cannot use, so a typo never silently runs the wrong device. */
export function parseFlags(argv) {
  const has = (n) => argv.includes(`--${n}`);
  const val = (n, dflt) => {
    const i = argv.indexOf(`--${n}`);
    if (i < 0) return dflt;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`--${n} needs a value`);
    return v;
  };
  const known = new Set(["help", "desktop", "fresh", "keep-going", "json", "viewport", "window", "dpr", "backend", "url", "out"]);
  for (const a of argv) if (a.startsWith("--") && !known.has(a.slice(2))) throw new Error(`unknown flag ${a} (try --help)`);
  const o = {
    help: has("help"),
    desktop: has("desktop"),
    fresh: has("fresh"),
    keepGoing: has("keep-going"),
    json: has("json"),
    window: val("window", "standalone"),
    backend: val("backend", "three"),
    url: val("url", "http://127.0.0.1:3456/"),
    out: val("out", "scratch/run-f1-game"),
    viewport: null,
    dpr: null,
  };
  const vp = val("viewport", null);
  if (vp !== null) {
    const m = /^(\d+)x(\d+)$/.exec(vp);
    if (!m) throw new Error(`--viewport is WxH, e.g. 852x393 (got ${vp})`);
    o.viewport = { width: +m[1], height: +m[2] };
  }
  const dpr = val("dpr", null);
  if (dpr !== null) {
    o.dpr = Number(dpr);
    if (!(o.dpr > 0 && o.dpr <= 4)) throw new Error(`--dpr is a number in (0, 4] (got ${dpr})`);
  }
  if (!WINDOWS.includes(o.window)) throw new Error(`--window is one of ${WINDOWS.join(" | ")} (got ${o.window})`);
  if (!BACKENDS.includes(o.backend)) throw new Error(`--backend is one of ${BACKENDS.join(" | ")} (got ${o.backend})`);
  // The phone recipe (Bryce's iPhone 15: device, safe-area insets, saved settings) applies unless the caller asked
  // for another device: --desktop or an explicit --viewport.
  o.phone = !o.desktop && !o.viewport;
  return o;
}

/** The visible-control label to press: exact match first, then prefix, case-insensitive. Returns the index or -1. */
export function matchLabel(labels, want) {
  return pickControl(labels.map((label) => ({ label, inView: true })), want);
}

/** `press` over controls `{ label, inView }`: inView false is a control hidden only by a scroll container (a circuit
 *  tile off the picker strip), which `press` scrolls into view. Exact beats prefix, and within each an on-screen
 *  control beats a scrolled-off one, so `press SPA` never takes an on-screen "SPAIN…" over an off-screen "SPA". */
export function pickControl(controls, want) {
  const w = String(want).trim().toLowerCase();
  if (!w) return -1;
  for (const hit of [(l) => l === w, (l) => l.startsWith(w)]) {
    for (const inView of [true, false]) {
      const i = controls.findIndex((c) => !!c.inView === inView && hit(c.label.toLowerCase()));
      if (i >= 0) return i;
    }
  }
  return -1;
}

/** Recipe text → command lines: comments and blanks dropped, $1..$9 replaced by args (a missing one is an error,
 *  so a recipe never presses a literal "$1"). `${1:-MONZA}` gives a default. The highest $N a recipe uses takes the
 *  rest of the line, so a multi-word label needs no quotes (`run menu-race ABU DHABI`). */
export function expandRecipe(text, args = []) {
  const out = [];
  const used = [...String(text).matchAll(/\$\{(\d):-[^}]*\}|\$(\d)/g)].map((m) => Number(m[1] || m[2]));
  const last = used.length ? Math.max(...used) : 0;
  if (last && args.length > last) args = [...args.slice(0, last - 1), args.slice(last - 1).join(" ")];
  for (const raw of String(text).split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    out.push(line.replace(/\$\{(\d):-([^}]*)\}|\$(\d)/g, (_, n1, dflt, n2) => {
      const n = Number(n1 || n2), v = args[n - 1];
      if (v !== undefined) return v;
      if (dflt !== undefined) return dflt;
      throw new Error(`recipe needs argument $${n}: ${line}`);
    }));
  }
  return out;
}

export const RECIPE_NAME = /^[a-z0-9][a-z0-9-]*$/;

export const COMMANDS = ["help", "open", "ss", "buttons", "text", "press", "click", "type", "tap", "key", "hold", "race", "sim",
  "drive", "finish", "settle", "bridge", "eval", "wait", "until", "run", "errors", "quit"];

export const HELP = `run-f1-game driver: one command per line on stdin; each prints ok … or ERR ….
flags: --window standalone|safari|safari-short|portrait|w844 (Bryce's iPhone 15 window; default standalone)
       --fresh (a clean profile instead of his newest settings export)  --dpr N (default 2; 1 with --desktop)
       --desktop (1440x900, mouse)  --viewport WxH (a plain touch window)  --backend three|three-webgpu|webgl2|webgpu
       --url URL (default http://127.0.0.1:3456/; served from this process when nothing answers)
       --out DIR (default scratch/run-f1-game)  --keep-going  --json (one JSON object per command)
commands:
  open [query]        boot the game (e.g. open ?lang=en); waits for __apex and the title buttons
  buttons             labels of every on-screen, enabled button
  press <label>       click the button with that label (exact, else prefix, case-insensitive); a match hidden only
                      by a scroll container (a circuit off the picker strip) is scrolled into view first
  click <sel>         Playwright selector, e.g. #pausebtn
  type <sel> <text>   fill an input and fire its input event, e.g. type #sel-track-search suzuka
  tap <x> <y>         touch tap at CSS px
  key <Key>           keyboard press, e.g. Escape
  hold <Key> <ms>     hold a key for ms of WALL time (headless runs the sim slow: prefer sim/drive)
  race <id> [tod] [wx]  __apex.race straight into a race (e.g. race spa day dry), then settle
  sim <s> [thr] [steer] [brake]  s seconds of SIM time at 60 Hz holding that input (0..1, steer -1..1)
  drive <s|lap> [n]   the autopilot drives: s seconds, or n laps (default 1); prints the rollout digest
  finish [ceremony]   end the race and show results (ceremony: the podium sequence first)
  settle              wait for a real frame; report state, mean canvas brightness and new warn/error logs
  bridge <cmd> [json] one phone-bridge command (nav, tap, batch, …) so the step replays on Bryce's phone
  run <recipe> [args] run recipes/<recipe>.txt ($1.. are args); see the recipes folder
  eval <js>           a page expression, JSON out
  until <js>          poll an expression until truthy (180 s cap)
  wait <ms>           sleep (wall time)
  text [sel]          innerText (default body), first 1500 chars
  ss <name>           screenshot → <out>/<name>.png
  errors              page errors + console.error lines so far
  quit                close the browser and exit
  help                this text
exit: 0 when every command printed ok, 1 after any ERR (also with --keep-going), 2 when refused at start.`;
