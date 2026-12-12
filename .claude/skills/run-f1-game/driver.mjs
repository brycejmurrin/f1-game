#!/usr/bin/env node
// @doc run-f1-game REPL driver: headless Chromium on the local server; stdin commands click/key/ss/eval the live game.
// @skill run-f1-game
//
// Drive the REAL game page (not a test) from a shell. Reads one command per line
// from stdin, so a heredoc is a script and tmux send-keys is a live session:
//
//   node .claude/skills/run-f1-game/driver.mjs <<'EOF'
//   launch three
//   ss title
//   race monza
//   key ArrowUp 4000
//   ss driving
//   quit
//   EOF
//
// Needs `node tools/serve.mjs` on :3456 (or APEX_URL). Screenshots land in
// artifacts/run-f1-game/ (gitignored). Every command prints one `> ok …` or
// `> ERR …` line so a caller can grep for the outcome.
import { createInterface } from "node:readline";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launchChromium, shutdown } from "../../../tools/lib/harness.mjs";
import { chromiumArgsForBackend } from "../../../tools/shot/probe-page.mjs";

const ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const OUT = resolve(ROOT, "artifacts/run-f1-game");
const BASE = (process.env.APEX_URL || "http://127.0.0.1:3456").replace(/\/$/, "");
mkdirSync(OUT, { recursive: true });

let browser = null, page = null;
const consoleErrors = [];

const HELP = `commands (one per line):
  launch [three|webgl2|webgpu] [WxH|phone]  boot the game (default three = shipped TLX, forced to WebGL2; 1280x720)
  goto [path]               reload / navigate (default /), waits for __apex
  screens                   visible .screen ids and their buttons (what you can click)
  click <selector>          Playwright selector: #mb-race, text=RACE, button:has-text("GO")
  select <selector> [val]   set a <select> by value or label; no value lists the options
  key <Key> [holdMs]        press (or hold) a key: ArrowUp 3000, Escape, Space
  keys <ms> <K1+K2...>      hold several keys together: keys 2500 ArrowUp+ArrowLeft
  drive <secs> [steer] [brake]  sim N seconds at full throttle (steer -1..1; 'brake' = brake instead) via __apex.setInput+step
  race <track> [tod] [wx]   jump straight into a race via __apex.race (monza, monaco, spa ...; dawn|day|dusk|night; dry|wet|rain|fog)
  info                      __apex.info() (state, track, lap, speed ...)
  eval <js>                 evaluate an expression in the page, print JSON
  wait <ms>                 sleep
  ss [name]                 screenshot -> artifacts/run-f1-game/<name>.png
  errors                    console errors / pageerrors seen so far
  quit                      close the browser and exit`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => process.stdout.write(s + "\n");
const json = (v) => JSON.stringify(v, null, 0)?.slice(0, 4000);

function viewportOf(arg) {
  if (!arg) return { width: 1280, height: 720 };
  if (arg === "phone") return { width: 852, height: 393 }; // iPhone 15 landscape, the owner's phone
  const m = /^(\d+)x(\d+)$/.exec(arg);
  if (!m) throw new Error(`bad viewport ${arg} (WxH or phone)`);
  return { width: +m[1], height: +m[2] };
}

async function waitApex(timeout = 90000) {
  await page.waitForFunction(() => window.__apex && window.__apex.race && window.__apex.info, null, { polling: 250, timeout });
}

async function launch(backend = "three", vp) {
  if (browser) throw new Error("already launched (quit first)");
  browser = await launchChromium({ args: chromiumArgsForBackend(backend) });
  const ctx = await browser.newContext({ viewport: viewportOf(vp), deviceScaleFactor: 1 });
  page = await ctx.newPage();
  await page.addInitScript((be) => {
    try {
      localStorage.setItem("apex26.gfxBackend", be);
      // TLX's WebGPU path on SwiftShader is not what ships to most players and is slow; pin its WebGL2 backend.
      if (be === "three") localStorage.setItem("apex26.tlxForceGL", "1");
      if (be === "webgpu") localStorage.setItem("apex26.gfxWgxAllowSoftware", "1");
    } catch (_) {}
  }, backend);
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300)); });
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + String(e && e.message).slice(0, 300)));
  const t0 = Date.now();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await waitApex();
  return `booted ${backend} in ${((Date.now() - t0) / 1000).toFixed(1)}s`;
}

const need = () => { if (!page) throw new Error("not launched (run: launch)"); };

const CMDS = {
  help: async () => HELP,
  launch: async ([be, vp]) => launch(be || "three", vp),
  goto: async ([p]) => { need(); await page.goto(BASE + (p || "/"), { waitUntil: "domcontentloaded" }); await waitApex(); return "loaded"; },
  screens: async () => {
    need();
    // The title menu is NOT a .screen (it is #menu's own block), so list visible buttons page-wide
    // and the open .screen ids separately.
    return json(await page.evaluate(() => {
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
      return {
        screens: [...document.querySelectorAll(".screen")].filter((e) => !e.hidden && vis(e)).map((e) => e.id),
        buttons: [...document.querySelectorAll("button")].filter(vis).slice(-40)
          .map((b) => (b.id ? "#" + b.id + " " : "") + (b.textContent || b.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 28)),
      };
    }));
  },
  click: async (a) => { need(); const sel = a.join(" "); await page.locator(sel).first().click({ timeout: 10000 }); return "clicked " + sel; },
  // Race-settings rows are <select>s; their ‹ › arrows go aria-hidden/unstable, so set the select itself.
  select: async ([sel, ...v]) => {
    need(); const want = v.join(" ");
    if (!want) return json(await page.$$eval(sel + " option", (os) => os.map((o) => o.value + "=" + o.textContent.trim())));
    const got = await page.selectOption(sel, [{ value: want }, { label: want }].find(() => true), { timeout: 10000 })
      .catch(() => page.selectOption(sel, { label: want }, { timeout: 10000 }));
    return `${sel} = ${got}`;
  },
  key: async ([k, ms]) => {
    need();
    if (ms) { await page.keyboard.down(k); await sleep(+ms); await page.keyboard.up(k); return `held ${k} ${ms}ms`; }
    await page.keyboard.press(k); return "pressed " + k;
  },
  keys: async ([ms, combo]) => {
    need(); const ks = String(combo || "").split("+").filter(Boolean);
    for (const k of ks) await page.keyboard.down(k);
    await sleep(+ms || 1000);
    for (const k of ks.reverse()) await page.keyboard.up(k);
    return `held ${combo} ${ms}ms`;
  },
  race: async ([track, tod, wx]) => {
    need(); const t0 = Date.now();
    await page.evaluate(([t, d, w]) => window.__apex.race(t, d || undefined, w || undefined), [track || "monza", tod || null, wx || null]);
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 250, timeout: 90000 });
    return `race ${track || "monza"} built in ${((Date.now() - t0) / 1000).toFixed(1)}s: ` + json(await page.evaluate(() => window.__apex.info()));
  },
  // Real-time keys barely move the car under SwiftShader (~2 sim ticks per wall second), so this
  // drives through the test-input override and steps the fixed-dt sim directly, then lets one frame draw.
  drive: async ([secs, steer, brake]) => {
    need();
    const r = await page.evaluate(([s, st, br]) => {
      const A = window.__apex;
      const state = A.info().state;
      if (state !== "race" && state !== "count") throw new Error(`no race running (state ${state}); start one first`);
      // Throttle during the start lights is a +5 s FALSE START: hold still through the countdown first.
      let held = 0;
      A.setInput({ steer: 0, throttle: false, throttleLevel: 0, brake: false });
      while (A.info().state === "count" && held < 60 * 20) { A.step(1 / 60, 30); held += 30; }
      A.setInput({ steer: +st || 0, throttle: br !== "brake", throttleLevel: br === "brake" ? 0 : 1, brake: br === "brake" });
      const before = A.world({ detail: "brief" }).ego;
      A.step(1 / 60, Math.round((+s || 2) * 60));
      A.clearInput();
      const w = A.world({ detail: "brief" });
      return { waitedLightsS: held / 60, from: { s: before.s, kph: before.speedKph }, to: { s: w.ego.s, kph: w.ego.speedKph, lap: w.ego.lap, pos: w.ego.pos, onTrack: w.ego.onTrack }, brief: w.brief };
    }, [secs, steer, brake]);
    await sleep(500); // one rendered frame so `ss` shows the new position
    return json(r);
  },
  info: async () => { need(); return json(await page.evaluate(() => window.__apex.info())); },
  eval: async (a) => { need(); const src = a.join(" "); return json(await page.evaluate((s) => { const v = (0, eval)(s); return v instanceof Promise ? v : v; }, src)); },
  wait: async ([ms]) => { await sleep(+ms || 1000); return "waited " + (ms || 1000); },
  ss: async ([name]) => {
    need(); const f = resolve(OUT, (name || "shot-" + Date.now()) + ".png");
    await page.screenshot({ path: f, timeout: 30000 }); return f;
  },
  errors: async () => json(consoleErrors),
};

async function quit() {
  try { await shutdown(); } catch (_) {}
  say("> ok bye");
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, terminal: false });
let chain = Promise.resolve();
say("> ready (type help)");
rl.on("line", (line) => {
  chain = chain.then(async () => {
    const [cmd, ...args] = line.trim().split(/\s+/);
    if (!cmd || cmd.startsWith("#")) return;
    if (cmd === "quit" || cmd === "exit") return quit();
    const fn = CMDS[cmd];
    if (!fn) { say(`> ERR unknown command ${cmd} (help)`); return; }
    try { say(`> ok ${cmd}: ${await fn(args)}`); }
    catch (e) { say(`> ERR ${cmd}: ${String(e && e.message || e).replace(/\s+/g, " ").slice(0, 400)}`); }
  });
});
rl.on("close", () => { chain = chain.then(quit); });
