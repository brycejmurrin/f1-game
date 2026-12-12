#!/usr/bin/env node
// run-f1-game driver — a line-oriented REPL that boots the game in headless Chromium and drives it like a player.
// @doc Player-path REPL (open / buttons / press / sim / race / until / ss / eval / errors) over headless Chromium; shots → scratch/run-f1-game/.
// @skill run-f1-game
//
//   node .claude/skills/run-f1-game/driver.mjs <<'EOF'
//   open
//   ss title
//   buttons
//   press Race — One Grand Prix
//   EOF
//
// One command per line on stdin; blank lines and `#` comments are skipped. Each command prints one line that
// starts `ok` or `ERR`; the first ERR stops a piped script (exit 1) unless --keep-going. Under tmux, type commands
// one at a time — same grammar. Flags: --viewport WxH (default 852x393, Bryce's iPhone 15 landscape, touch on),
// --desktop (1440x900, mouse), --backend webgl2|three|webgpu (default three = the shipped TLX path forced to GL),
// --url (default http://127.0.0.1:3456/; `open` serves the tree there itself when nothing answers), --out DIR (default scratch/run-f1-game), --keep-going.
import { createInterface } from "node:readline";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromiumArgsForBackend, installProbeInit, gotoGame } from "../../../tools/shot/probe-page.mjs";
import { startStaticServer } from "../../../tools/lib/harness.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const require = createRequire(import.meta.url);

const argv = process.argv.slice(2);
const flag = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };
const desktop = argv.includes("--desktop");
const keepGoing = argv.includes("--keep-going");
const [vw, vh] = String(flag("viewport", desktop ? "1440x900" : "852x393")).split("x").map(Number);
const backend = flag("backend", "three");
const baseUrl = flag("url", "http://127.0.0.1:3456/");
const outDir = resolve(ROOT, flag("out", "scratch/run-f1-game"));
mkdirSync(outDir, { recursive: true });

if (process.env.APEX_SUBAGENT) { console.log("ERR a subagent never starts a browser (AGENTS.md rule 10)"); process.exit(2); }

let browser, page, server;
const consoleErrors = [];

const HELP = `commands:
  open [query]        boot the game (e.g. open ?lang=en); waits for __apex
  ss <name>           screenshot → <out>/<name>.png (the soft canvas + DOM)
  buttons             list visible, enabled buttons/[role=button] labels (what you can click)
  text [sel]          innerText of sel (default body), first 1500 chars
  press <label>       click the visible button whose label (as buttons prints it) is <label>, else starts with it
  click <sel>         Playwright selector, e.g. #pausebtn, button:has-text("MONZA")
  tap <x> <y>         touch tap at CSS px (phone viewport has touch)
  key <Key>           keyboard press, e.g. Escape, Enter, ArrowUp
  hold <Key> <ms>     hold a key down for ms of WALL time (ArrowUp = throttle; the sim runs ~0.4x real time headless)
  sim <s> [thr] [steer] [brake]  advance s seconds of SIM time at 60 Hz with that input held (0..1, steer -1..1),
                      via __apex.setInput + step: deterministic, ~25x faster than real time; prints state/speed
  race <id> [tod] [wx] __apex.race(id, tod, wx) — straight into a race, skips menus
  eval <js>           evaluate an expression in the page; prints JSON
  wait <ms>           sleep (wall time; the sim keeps running)
  until <js>          poll a page expression until truthy (180 s cap), e.g. until __apex.info().state==="race"
  errors              page errors + console.error lines seen so far
  quit                close the browser and exit`;

function log(s) { process.stdout.write(s + "\n"); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function serverUp() {
  try { const r = await fetch(baseUrl, { signal: AbortSignal.timeout(3000) }); return r.ok; } catch (_) { return false; }
}

async function open(query = "") {
  let served = "";
  if (!(await serverUp())) {
    const u = new URL(baseUrl);
    server = await startStaticServer(ROOT, { port: +u.port || 80, host: u.hostname });
    served = ` (served ${server.url} from this process)`;
  }
  const { chromium } = require("playwright");
  browser = await chromium.launch({ args: chromiumArgsForBackend(backend === "three" ? "three" : backend) });
  const ctx = await browser.newContext({
    viewport: { width: vw, height: vh },
    deviceScaleFactor: 1,
    hasTouch: !desktop,
    isMobile: false,
  });
  page = await ctx.newPage();
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + (e.message || e)));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push("console: " + m.text().slice(0, 300)); });
  await installProbeInit(page, { backend });
  const t0 = Date.now();
  await gotoGame(page, baseUrl + query);
  // Boot sets __apex before the title menu paints; let the title settle.
  await page.waitForFunction(() => document.querySelector("button:not([hidden])"), null, { timeout: 30000, polling: 250 });
  await sleep(1500);
  return `booted in ${((Date.now() - t0) / 1000).toFixed(1)}s at ${vw}x${vh} backend=${backend}${served}`;
}

// One definition of "what a player can click" for `buttons` and `press`, evaluated in the page.
const CLICKABLES = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05
      && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
  return [...document.querySelectorAll("button, [role=button], a[href]")]
    .filter((el) => vis(el) && !el.disabled)
    .map((el) => ({ el, label: (el.getAttribute("aria-label") || el.innerText || el.id || "").replace(/\\s+/g, " ").trim() }))
    .filter((c) => c.label);
})()`;

async function buttons() {
  return page.evaluate((src) => (0, eval)(src).map((c) => c.label), CLICKABLES);
}

async function press(label) {
  const handle = await page.evaluateHandle(([src, want]) => {
    const all = (0, eval)(src), w = want.toLowerCase();
    const hit = all.find((c) => c.label.toLowerCase() === w) || all.find((c) => c.label.toLowerCase().startsWith(w));
    return hit ? hit.el : null;
  }, [CLICKABLES, label]);
  const el = handle.asElement();
  if (!el) throw new Error(`press: no visible button labelled "${label}"`);   // the ERR handler lists the buttons
  await el.click({ timeout: 10000 });
  await sleep(600);
}

async function run(line) {
  const [cmd, ...rest] = line.trim().split(/\s+/);
  const arg = line.trim().slice(cmd.length).trim();
  if (cmd !== "open" && cmd !== "help" && cmd !== "quit" && !page) throw new Error("run `open` first");
  switch (cmd) {
    case "help": return HELP;
    case "open": return open(arg);
    case "ss": {
      const file = resolve(outDir, (rest[0] || `shot-${Date.now()}`) + ".png");
      await page.screenshot({ path: file });
      return file;
    }
    case "buttons": return JSON.stringify(await buttons());
    case "text": return JSON.stringify((await page.innerText(arg || "body")).replace(/\n{2,}/g, "\n").slice(0, 1500));
    case "press": await press(arg); return `pressed ${arg}`;
    case "click": await page.locator(arg).first().click({ timeout: 10000 }); await sleep(600); return `clicked ${arg}`;
    case "tap": await page.touchscreen.tap(+rest[0], +rest[1]); await sleep(600); return `tapped ${rest[0]},${rest[1]}`;
    case "key": await page.keyboard.press(rest[0]); await sleep(400); return `pressed ${rest[0]}`;
    case "hold": await page.keyboard.down(rest[0]); await sleep(+rest[1] || 1000); await page.keyboard.up(rest[0]); return `held ${rest[0]} ${rest[1]}ms`;
    case "race": {
      const [id, tod, wx] = rest;
      await page.evaluate(([i, t, w]) => window.__apex.race(i, t, w), [id, tod, wx]);
      await pollTrue("(() => { const i = __apex.info(); return i && i.track; })()", 60000);
      return JSON.stringify(await page.evaluate(() => window.__apex.info()));
    }
    case "eval": {
      const v = await page.evaluate((src) => Promise.resolve((0, eval)(src)), arg);
      return JSON.stringify(v, null, 0)?.slice(0, 4000) ?? "undefined";
    }
    case "sim": {
      const [secs, thr = 0, steer = 0, brake = 0] = rest.map(Number);
      if (!(secs > 0)) throw new Error("sim <seconds> [throttle] [steer] [brake]");
      const r = await page.evaluate(([n, input]) => {
        const a = window.__apex;
        a.setInput(input);
        try { a.step(1 / 60, n); } finally { a.clearInput(); }
        const w = a.world({ detail: "brief" }), e = w && w.ego;
        return { state: a.info().state, t: w && w.t, kph: e && e.speedKph, lap: e && e.lap, pos: e && e.pos, onTrack: e && e.onTrack };
      }, [Math.round(secs * 60), { throttle: thr, steer, brake }]);
      return JSON.stringify(r);
    }
    case "wait": await sleep(+rest[0] || 1000); return `waited ${rest[0]}ms`;
    case "until": return `true after ${await pollTrue(arg, 180000)}s`;
    case "errors": return JSON.stringify(consoleErrors);
    case "quit": if (browser) await browser.close(); browser = page = null; return "bye";
    default: throw new Error(`unknown command ${cmd} (try help)`);
  }
}

// Poll from Node, not page.waitForFunction: on a 3-5 fps SwiftShader page the in-page poll never resolved (180 s
// timeout) while the same expression read true through page.evaluate.
async function pollTrue(src, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await page.evaluate((s) => { try { return !!(0, eval)(s); } catch (_) { return false; } }, src))
      return ((Date.now() - t0) / 1000).toFixed(1);
    await sleep(1000);
  }
  throw new Error(`still false after ${ms / 1000} s: ${src}`);
}

const rl = createInterface({ input: process.stdin, terminal: false });
let failed = false;
for await (const raw of rl) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  log(`> ${line}`);
  try { log("ok " + await run(line)); }
  catch (e) {
    failed = true;
    log("ERR " + String(e && e.message || e).split("\n")[0]);
    if (page) {   // what the screen looked like when it failed — the next move is usually obvious from this
      const file = resolve(outDir, "error.png");
      try { await page.screenshot({ path: file }); log(`   see ${file}; buttons: ${JSON.stringify(await buttons())}`); } catch (_) {}
    }
    if (!keepGoing && !process.stdin.isTTY) break;
  }
  if (line === "quit") break;
}
if (browser) await browser.close();
if (server) await server.close();
writeFileSync(resolve(outDir, "last-errors.json"), JSON.stringify(consoleErrors, null, 2));
process.exit(failed ? 1 : 0);
