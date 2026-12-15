#!/usr/bin/env node
// run-f1-game driver — a line-oriented REPL that boots the game in headless Chromium and drives it like a player.
// @doc Player-path REPL (open / press / race / sim / drive / finish / settle / bridge / run / ss) over headless Chromium on Bryce's phone profile; shots → scratch/run-f1-game/.
// @skill run-f1-game
//
//   node .claude/skills/run-f1-game/driver.mjs <<'EOF'
//   open
//   run menu-race
//   drive lap
//   EOF
//
// One command per line on stdin; blank lines and `#` comments are skipped. Each command prints one line that starts
// `ok` or `ERR` (or one JSON object with --json); the first ERR stops a piped script (exit 1) unless --keep-going.
// Flags, commands and exit codes: `--help` (driver-lib.mjs HELP, the one copy). The browser goes through the shared
// launcher (tools/lib/harness.mjs launchChromium: owned process, signal-safe teardown) and holds
// scratch/apex-browser.lock while it runs, so the apex_* / DevTools browser tools see it (AGENTS.md rule 5).
import { createInterface } from "node:readline";
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { viewportShot } from "./driver-shot.mjs";
import { HELP, parseFlags, pickControl, expandRecipe, RECIPE_NAME } from "./driver-lib.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const RECIPES = resolve(dirname(fileURLToPath(import.meta.url)), "recipes");
const LOCK = join(ROOT, "scratch", "apex-browser.lock");

let opts;
try { opts = parseFlags(process.argv.slice(2)); }
catch (e) { console.log("ERR " + e.message); process.exit(2); }
if (opts.help) { console.log(HELP); process.exit(0); }
if (process.env.APEX_SUBAGENT) { console.log("ERR a subagent never starts a browser (AGENTS.md rule 10)"); process.exit(2); }

// Heavy imports after the cheap exits, so --help and the refusals never load Playwright or the MCP helpers.
const { chromiumArgsForBackend, installProbeInit, gotoGame } = await import("../../../tools/shot/probe-page.mjs");
const { launchChromium, shutdown, startStaticServer } = await import("../../../tools/lib/harness.mjs");
const { openBrycePhone } = await import("../../../tools/lib/bryce-phone.mjs");
const { browserOccupant } = await import("../../../tools/mcp/debug-chrome.mjs");
const { liveSpecRun } = await import("../../../tools/ci/test-bg.mjs");
const { writeLock, lockPayload } = await import("../../../tools/mcp/job-admission.mjs");
const { default: sharp } = await import("sharp");

const outDir = resolve(ROOT, opts.out);
mkdirSync(outDir, { recursive: true });
// A desktop window at DPR 2 is a 2880x1800 capture: SwiftShader timed screenshots out at 30 s.
const dpr = opts.dpr ?? (opts.desktop ? 1 : 2);

let browser = null, page = null, server = null, lockHeld = false, logSince = 0;
const consoleErrors = [];

function log(s) { process.stdout.write(s + "\n"); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function releaseLock() {
  if (!lockHeld) return;
  try { if (Number(JSON.parse(readFileSync(LOCK, "utf8")).pid) === process.pid) unlinkSync(LOCK); } catch (_) { /* gone */ }
  lockHeld = false;
}
process.on("exit", releaseLock);   // the harness's signal path ends in process.exit, so this runs there too

// One browser at a time (AGENTS.md rule 5): refuse beside another browser tool, a browser job or a Playwright run,
// then hold the lock the apex_* tools and the MCP browser guard read.
function takeBrowser() {
  const spec = liveSpecRun();
  const why = browserOccupant({ ppid: -1 }) || (spec ? `a Playwright run is live (${spec})` : null);
  if (why) throw new Error(`browser busy: ${why}`);
  mkdirSync(dirname(LOCK), { recursive: true });
  if (writeLock(LOCK, lockPayload("run-f1-game"))) throw new Error("browser busy: scratch/apex-browser.lock was just taken");
  lockHeld = true;
}

async function serverUp() {
  try { const r = await fetch(opts.url, { signal: AbortSignal.timeout(3000) }); return r.ok; } catch (_) { return false; }
}

async function open(query = "") {
  if (browser) throw new Error("already open (quit first)");
  takeBrowser();
  // A failed boot must not keep the lock: a later `open` (interactive, --keep-going) would refuse against our own pid.
  try { return await boot(query); } catch (e) { await closeAll(); throw e; }
}

async function boot(query) {
  let served = "";
  if (!(await serverUp())) {
    const u = new URL(opts.url);
    server = await startStaticServer(ROOT, { port: +u.port || 80, host: u.hostname });
    served = `; served ${server.url} from this process`;
  }
  const tlxWebgpu = opts.backend === "three-webgpu";
  const backend = tlxWebgpu ? "three" : opts.backend;
  browser = await launchChromium({ args: chromiumArgsForBackend(tlxWebgpu ? "webgpu" : backend) });
  let device;
  if (opts.phone) {
    const r = await openBrycePhone(browser, { window: opts.window, dpr, profile: opts.fresh ? false : "live" });
    page = r.page;
    device = `${r.preset.name} ${r.preset.viewport.width}x${r.preset.viewport.height}@${dpr}x insets ${JSON.stringify(r.preset.insets)}`
      + ` profile=${r.preset.profile ? r.preset.profile.file : "fresh"}`;
  } else {
    const vp = opts.viewport || { width: 1440, height: 900 };
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: !opts.desktop, isMobile: false });
    page = await ctx.newPage();
    device = `${opts.desktop ? "desktop" : "viewport"} ${vp.width}x${vp.height}@${dpr}x profile=fresh`;
  }
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + (e.message || e)));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push("console: " + m.text().slice(0, 300)); });
  // After the profile seed, so the backend pin wins over whatever renderer his saved settings name.
  await installProbeInit(page, { backend, tlxWebgpu });
  const t0 = Date.now();
  await gotoGame(page, opts.url + query);
  // Boot sets __apex before the title menu paints; let the title settle.
  await page.waitForFunction(() => document.querySelector("button:not([hidden])"), null, { timeout: 30000, polling: 250 });
  await sleep(1500);
  const boot = await page.evaluate(() => {
    const r = window.__apex.logs();
    let env = null; try { env = window.__apex.diag({ download: false }).env; } catch (_) { /* older build */ }
    return { since: r.length ? r[r.length - 1].id : 0, renderer: env && (env.backend || env.renderer) || "?" };
  });
  logSince = boot.since;
  // `renderer` is what actually booted: a backend that fails falls back to GLX (D-058), and the asked-for name alone hides that.
  return `booted in ${((Date.now() - t0) / 1000).toFixed(1)}s · ${device} · backend=${opts.backend} renderer=${JSON.stringify(boot.renderer)}${served}`;
}

// One definition of "what a player can click" for `buttons` and `press`, evaluated in the page. `inView` false is a
// control drawn but scrolled out of an on-screen scroll container (the circuit picker is a horizontal strip of ~55
// tiles): a player swipes to it, so `press` scrolls it into view. Off-screen for any other reason (a parked panel)
// it is not listed at all.
const CLICKABLES = `(() => {
  const drawn = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05; };
  const onScreen = (r) => r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  const scrolls = (el) => { const s = getComputedStyle(el);
    return (/auto|scroll/.test(s.overflowX) && el.scrollWidth > el.clientWidth)
      || (/auto|scroll/.test(s.overflowY) && el.scrollHeight > el.clientHeight); };
  const reachable = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement)
      if (scrolls(p)) return drawn(p) && onScreen(p.getBoundingClientRect());
    return false; };
  return [...document.querySelectorAll("button, [role=button], a[href]")]
    .filter((el) => drawn(el) && !el.disabled)
    .map((el) => ({ el, inView: onScreen(el.getBoundingClientRect()),
      label: (el.getAttribute("aria-label") || el.innerText || el.id || "").replace(/\\s+/g, " ").trim() }))
    .filter((c) => c.label && (c.inView || reachable(c.el)));
})()`;

async function controls() {
  return page.evaluate((src) => (0, eval)(src).map((c) => ({ label: c.label, inView: c.inView })), CLICKABLES);
}

async function buttons() {
  return (await controls()).filter((c) => c.inView).map((c) => c.label);
}

async function press(label) {
  const list = await controls();
  const i = pickControl(list, label);
  if (i < 0) throw new Error(`press: no visible button labelled "${label}"`);   // the ERR handler lists the buttons
  const handle = (await page.evaluateHandle(([src, n]) => (0, eval)(src)[n].el, [CLICKABLES, i])).asElement();
  if (!list[i].inView) await handle.scrollIntoViewIfNeeded({ timeout: 10000 });
  await handle.click({ timeout: 10000 });
  await sleep(600);
  return list[i].inView ? "" : " (scrolled into view)";
}

// After a transition (runtime-hunt references/scripted-play.md): a real frame, the screen not black, and the
// warn/error logs since the last read. A black screen while racing is an ERR; on menus it is only reported.
async function settle() {
  const r = await page.evaluate(async (since) => {
    const a = window.__apex;
    try { await a.awaitPresent(4000); } catch (_) { /* a no-op outside headless */ }
    const info = a.info() || {};
    const recs = a.logs({ level: "warn", since });
    const all = a.logs(); const lastId = all.length ? all[all.length - 1].id : since;
    return { state: info.state, track: info.track, lastId,
      logs: recs.slice(-8).map((x) => `${x.level} ${x.ns}: ${String(x.msg ?? x.message ?? x.text ?? "").slice(0, 160)}`) };
  }, logSince);
  logSince = r.lastId;
  // Brightness of what the player sees (canvas + DOM), from a screenshot: TLX composites #game directly and GLX
  // blits to #game-soft only on demand, so no one in-page canvas read is right on every backend.
  // Two reads: the whole screen, and the view ahead (x 30-70 %, y 15-45 %: sky and road in every camera, clear of
  // the HUD). A black 3D scene under a lit HUD read 18 whole-screen and 0 ahead (three-webgpu, 2026-12-14).
  const shot = sharp(await viewportShot(page));
  const { width: W, height: H } = await shot.metadata();
  const meanOf = async (img) => {
    const raw = await img.resize(64, 36, { fit: "fill" }).removeAlpha().raw().toBuffer();
    let sum = 0; for (let i = 0; i < raw.length; i += 3) sum += 0.2126 * raw[i] + 0.7152 * raw[i + 1] + 0.0722 * raw[i + 2];
    return Math.round(sum / (raw.length / 3));
  };
  const screen = await meanOf(shot.clone());
  const ahead = await meanOf(shot.clone().extract({ left: Math.round(W * 0.3), top: Math.round(H * 0.15), width: Math.round(W * 0.4), height: Math.round(H * 0.3) }));
  const out = { state: r.state, track: r.track, screenMean: screen, aheadMean: ahead, logs: r.logs };
  if ((r.state === "race" || r.state === "count") && ahead < 8) {
    throw new Error(`settle: black 3D view while ${r.state} (ahead ${ahead}, screen ${screen}): ${JSON.stringify(out)}`);
  }
  return out;
}

// The autopilot (SoakRun's closed-loop driver, the one the phone bridge's `drive` uses) through __apex.rollout, in
// ≤120 s slices because one rollout call caps there.
async function drive(rest) {
  const laps = rest[0] === "lap" || rest[0] === "laps" ? Math.max(1, Number(rest[1]) || 1) : 0;
  const secs = laps ? 900 : Number(rest[0]);
  if (!laps && !(secs > 0)) throw new Error("drive <seconds> | drive lap [n]");
  return page.evaluate(async ([total, wantLaps]) => {
    const a = window.__apex;
    if (typeof LazyBundles !== "undefined" && LazyBundles.live()) await LazyBundles.live().ensurePerfRig();
    const egoLap = () => { const w = a.world({ detail: "brief" }); return (w && w.ego && w.ego.lap) || 0; };
    // "One lap" is one TIMED lap: on a grid behind the line (Spa) the first crossing only starts lap 1.
    const target = wantLaps ? Math.max(egoLap(), 1) + wantLaps : 0;
    let ran = 0, lastLapS = null, off = 0, walls = 0, stopped = null, kmax = 0;
    const lap0 = egoLap();
    while (ran < total) {
      const slice = Math.min(120, total - ran);
      const d = a.rollout({ policy: "autopilot", seconds: slice, laps: target ? target - egoLap() : undefined, samples: 2 });
      if (!d || d.ok === false) {
        if (ran === 0) throw new Error("rollout: " + JSON.stringify(d).slice(0, 300));
        stopped = (d && (d.error || d.message)) || "rollout refused"; break;
      }
      ran += d.ran.seconds; if (d.lastLapS) lastLapS = d.lastLapS;
      off += d.offTrack.seconds;
      walls += Array.isArray(d.wallContacts) ? d.wallContacts.length : (d.wallContacts || 0);
      kmax = Math.max(kmax, d.speedKph.max || 0);
      if (target && egoLap() >= target) { stopped = null; break; }
      const why = d.ran.stoppedEarly && d.ran.stoppedEarly.reason;
      if (why && why !== "policy:laps") { stopped = why; break; }
      if (d.ran.seconds < slice * 0.5 && !why) break;   // nothing more to drive
    }
    const w = a.world({ detail: "brief" }), e = w && w.ego;
    return { state: a.info().state, ranS: Math.round(ran * 10) / 10, laps: egoLap() - Math.max(lap0, target ? 1 : 0), lastLapS, maxKph: kmax,
      offTrackS: Math.round(off * 10) / 10, wallContacts: walls, stopped,
      kph: e && e.speedKph, lap: e && e.lap, pos: e && e.pos };
  }, [secs, laps]);
}

async function bridge(rest, arg) {
  const cmd = rest[0];
  const json = arg.slice(cmd.length).trim();
  let args = {};
  if (json) { try { args = JSON.parse(json); } catch (e) { throw new Error(`bridge: args must be JSON (${e.message})`); } }
  const r = await page.evaluate(async ([c, a]) => {
    if (typeof ApexBridge === "undefined" || !ApexBridge.handle) return { ok: false, error: "ApexBridge is not loaded on this page" };
    const r = await ApexBridge.handle({ cmd: c, args: a });
    // An unknown name answers with the bridge's own command list, so the next try is not a guess.
    return r && r.ok === false && /^unknown cmd/.test(r.error || "") ? { ...r, cmds: Object.keys(ApexBridge.CMDS || {}) } : r;
  }, [cmd, args]);
  // A step plan (nav, batch, plan) answers ok:true for the call and carries its own verdict in value.ok.
  if (!r || r.ok === false || (r.value && r.value.ok === false)) throw new Error(`bridge ${cmd}: ${JSON.stringify(r).slice(0, 600)}`);
  await sleep(400);
  return r;
}

function listRecipes() {
  try { return readdirSync(RECIPES).filter((f) => f.endsWith(".txt")).map((f) => f.slice(0, -4)).join(", "); }
  catch (_) { return "none"; }
}

async function runRecipe(rest, depth) {
  const name = rest[0];
  if (!name || !RECIPE_NAME.test(name)) throw new Error(`run <recipe> [args…] (recipes: ${listRecipes()})`);
  const file = join(RECIPES, `${name}.txt`);
  if (!existsSync(file)) throw new Error(`run: no recipe ${name} (recipes: ${listRecipes()})`);
  if (depth >= 2) throw new Error("run: recipes nest at most 2 deep");
  const lines = expandRecipe(readFileSync(file, "utf8"), rest.slice(1));
  for (const line of lines) {
    if (!opts.json) log(`${"  ".repeat(depth + 1)}> ${line}`);
    emit(line, true, await exec(line, depth + 1), depth + 1);
  }
  return `recipe ${name}: ${lines.length} commands`;
}

async function exec(line, depth = 0) {
  const [cmd, ...rest] = line.trim().split(/\s+/);
  const arg = line.trim().slice(cmd.length).trim();
  if (!["open", "help", "quit", "run"].includes(cmd) && !page) throw new Error("run `open` first");
  switch (cmd) {
    case "help": return HELP;
    case "open": return open(arg);
    case "ss": {
      const file = resolve(outDir, (rest[0] || `shot-${Date.now()}`) + ".png");
      try { await page.evaluate(() => window.__apex.awaitPresent(3000)); } catch (_) { /* best effort */ }
      await viewportShot(page, file);
      return file;
    }
    case "buttons": return await buttons();
    case "text": return (await page.innerText(arg || "body")).replace(/\n{2,}/g, "\n").slice(0, 1500);
    case "press": return `pressed ${arg}${await press(arg)}`;
    case "click": await page.locator(arg).first().click({ timeout: 10000 }); await sleep(600); return `clicked ${arg}`;
    case "type": {
      const [sel] = rest, text = arg.slice(sel ? sel.length : 0).trim();
      if (!sel) throw new Error("type <sel> <text>");
      await page.locator(sel).first().fill(text, { timeout: 10000 }); await sleep(600);
      return `typed ${JSON.stringify(text)} into ${sel}`;
    }
    case "tap": await page.touchscreen.tap(+rest[0], +rest[1]); await sleep(600); return `tapped ${rest[0]},${rest[1]}`;
    case "key": await page.keyboard.press(rest[0]); await sleep(400); return `pressed ${rest[0]}`;
    case "hold": await page.keyboard.down(rest[0]); await sleep(+rest[1] || 1000); await page.keyboard.up(rest[0]); return `held ${rest[0]} ${rest[1]}ms`;
    case "race": {
      const [id, tod, wx] = rest;
      if (!id) throw new Error("race <id> [tod] [weather]");
      const ok = await page.evaluate(([i, t, w]) => window.__apex.race(i, t, w), [id, tod, wx]);
      if (ok === false) throw new Error(`race: __apex.race refused ${id}`);
      await pollTrue("(() => { const i = __apex.info(); return i && i.track; })()", 60000);
      const s = await settle();
      return { ...s, ...(await page.evaluate(() => { const i = window.__apex.info(); return { flow: i.flow, laps: i.lapsTarget, grid: i.raceGrid }; })) };
    }
    case "eval": return await page.evaluate((src) => Promise.resolve((0, eval)(src)), arg);
    case "sim": {
      const [secs, thr = 0, steer = 0, brake = 0] = rest.map(Number);
      if (!(secs > 0)) throw new Error("sim <seconds> [throttle] [steer] [brake]");
      return page.evaluate(([n, input]) => {
        const a = window.__apex;
        a.setInput(input);
        try { a.step(1 / 60, n); } finally { a.clearInput(); }
        const w = a.world({ detail: "brief" }), e = w && w.ego;
        return { state: a.info().state, t: w && w.t, kph: e && e.speedKph, lap: e && e.lap, pos: e && e.pos, onTrack: e && e.onTrack };
      }, [Math.round(secs * 60), { throttle: thr, steer, brake }]);
    }
    case "drive": { const d = await drive(rest); return { ...d, settle: await settle() }; }
    case "finish": {
      const ceremony = rest[0] === "ceremony";
      const r = await page.evaluate((c) => window.__apex.finishRace(c ? { ceremony: true } : undefined), ceremony);
      if (r === false) throw new Error("finish: no race to finish (state is not race/count)");
      await pollTrue("__apex.info().state === 'results' && !!document.querySelector('#results:not([hidden])')", 90000);
      return await settle();
    }
    case "settle": return await settle();
    case "bridge": if (!rest[0]) throw new Error("bridge <cmd> [json args]"); return await bridge(rest, arg);
    case "run": return await runRecipe(rest, depth);
    case "wait": await sleep(+rest[0] || 1000); return `waited ${rest[0]}ms`;
    case "until": return `true after ${await pollTrue(arg, 180000)}s`;
    case "errors": return consoleErrors;
    case "quit": await closeAll(); return "bye";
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

async function closeAll() {
  page = null; browser = null;
  await shutdown();   // the launcher's owned browser + the static server, force-killed if they wedge
  server = null;
  releaseLock();
}

function fmt(v) { return typeof v === "string" ? v : (JSON.stringify(v) ?? "undefined").slice(0, 4000); }
function emit(line, ok, out, depth = 0) {
  if (opts.json) { log(JSON.stringify({ cmd: line, ok, ...(depth ? { depth } : {}), [ok ? "out" : "error"]: out })); return; }
  log(`${"  ".repeat(depth)}${ok ? "ok" : "ERR"} ${fmt(out)}`);
}

const rl = createInterface({ input: process.stdin, terminal: false });
let failed = false;
for await (const raw of rl) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  if (!opts.json) log(`> ${line}`);
  try { emit(line, true, await exec(line)); }
  catch (e) {
    failed = true;
    emit(line, false, String(e && e.message || e).split("\n")[0]);
    if (page) {   // what the screen looked like when it failed — the next move is usually obvious from this
      const file = resolve(outDir, "error.png");
      try { await viewportShot(page, file); log(`   see ${file}; buttons: ${JSON.stringify(await buttons())}`); } catch (_) {}
    }
    if (!opts.keepGoing && !process.stdin.isTTY) break;
  }
  if (line === "quit") break;
}
if (browser || server || lockHeld) await closeAll();
writeFileSync(resolve(outDir, "last-errors.json"), JSON.stringify(consoleErrors, null, 2));
process.exit(failed ? 1 : 0);
