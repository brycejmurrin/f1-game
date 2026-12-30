#!/usr/bin/env node
// hud-mock.mjs — the race HUD on BLACK, every widget populated with mock
// content, a labelled box per element, ~1 s a shot. For SEEING the layout fast.
// @doc Race-HUD layout shots on black: mocked widgets, labelled boxes, overlaps in red; portrait race boots with portraitOk.
// @skill survey-ui-matrix
//
//   node tools/shot/hud-mock.mjs                                   # his iPhone 15 landscape (bryce-852x393): shipped + all-on x the main cameras
//   node tools/shot/hud-mock.mjs --devices phone-landscape-844x390,phone-se-667x375 --cams cockpit,chase
//   node tools/shot/hud-mock.mjs --hud-scale 70,100,200 --btn-scale 100,300
//   node tools/shot/hud-mock.mjs --matrix scratch/my-cells.json   # hud-survey's cell schema (normalizeCell)
//   node tools/shot/hud-mock.mjs --no-boxes --out artifacts/hud-mock/x
//
// Flags: --devices a,b (tools/lib/hud-survey-matrix.mjs DEVICES)  --cams a,b
//   --hud-scale / --ui-scale / --btn-scale a,b (percent)  --sets shipped,all-on (which opt-ins are on)
//   --preset clean|big|corners|… (MOVE & SIZE)  --matrix <file.json>  --no-boxes  --no-mock
//   --format png|jpeg (jpeg: ~5x smaller, faster)  --no-cache (re-shoot every cell; default reuses cells whose cell + js/css/index.html are unchanged)
//   --out artifacts/hud-mock/<stamp>  --gl swiftshader|llvmpipe (default $APEX_GL or llvmpipe)
//   --track monza  --frac 0.18  --list (cells, no browser)  --json (summary as the last stdout block)  --help
//   --probe <js expression> (evaluated in the page per cell after the fit; its JSON goes in report.json)
//   --css <file> (a stylesheet painted over each cell AFTER its fit — a prototype repaints, it does not steer the
//   fit; removed before the next cell. Wrap rules in @layer if the game's own layered !important must lose)
//
// WHY IT IS FAST. hud-survey.mjs paints a software 3D frame per cell; this tool
// paints none after boot. It builds ONE race per pointer type and boot store
// (touch / desktop, plus the store hud-survey's bootStore writes). portraitOk
// is read once at eval (js/game.js), and a later page.setViewportSize does not
// re-read it, so a portrait RACE phone (the key "1", the rotate card lifted)
// does not share a page with a gate cell or a landscape cell. Sets
// __apex.headless(true), hides the 3D canvases (black background), and HOLDS
// the game's requestAnimationFrame loop so the HUD tick cannot re-hide the
// mocked widgets. Every cell after that is DOM only: a viewport change is
// page.setViewportSize on the same page (fitHud keys on innerWidth x
// innerHeight), the knobs are hud-survey's applyCell, the fit runs through
// __apex.jump's forced refresh, and the capture composites DOM.
//
// WHAT IS MOCKED (and therefore approximate):
//  - the radio card, the track-limits chip and the caution flag get their widest
//    text after the last refresh (as hud-survey's transient pass), then
//    GameHud.invalidateFit re-places the card around them;
//  - DAMAGE and the track-limits strikes are real state (__apex.damage / __apex.strikes,
//    display-only), so the fit places those pieces itself;
//  - the MIRROR frame: render() is off, so its frame is shown by the pass's own
//    rule (ON, or AUTO on an onboard camera, as on a phone with a GPU), not by a
//    rendered frame; the side-of-tower placement (hud-mirror-side) is not run;
//  - nothing 3D: occlusion of the car / horizon needs hud-survey's shots.
// Overlaps use the same rules as hud-survey / hud-layout.spec (hud-geometry.mjs).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchChromium, shutdown, sleep, startStaticServer } from "../lib/harness.mjs";
import { resolveUIProfile } from "../lib/ui-device-profile.mjs";
import { CliArgError, makeFlags, runCli } from "../lib/cli-args.mjs";
import { probeHudElements, analyzeOverlap, analyzeClearance, overlapArea, CLEARANCE_GAP_PX } from "../lib/hud-geometry.mjs";
import { DEVICES, HUD_TARGETS, normalizeCell, cellId } from "../lib/hud-survey-matrix.mjs";
import { holdLoopInit, drawBoxes, captureShot, contactSheet, inputsHash, cellCache } from "../lib/ui-mock-core.mjs";
import { installProbeInit } from "./probe-page.mjs";
import { applyCell, bootStore, chromiumArgs } from "./hud-survey.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const KNOWN = ["--devices", "--cams", "--hud-scale", "--ui-scale", "--btn-scale", "--sets", "--preset", "--matrix", "--no-boxes",
  "--no-mock", "--format", "--cache", "--no-cache", "--out", "--gl", "--track", "--frac", "--list", "--json", "--css", "--probe", "--help"];
const SETS = { "all-on": [], shipped: ["rel", "strat", "inputs"] };

export function planCells(F) {
  const list = (k, d) => F.list(k, d).filter(Boolean);
  const nums = (k) => list(k, "").map((v) => { const n = Number(v); if (!Number.isFinite(n)) throw new CliArgError(`${k}: ${v} is not a number`); return n; });
  const track = F.flag("--track", "monza");
  if (F.has("--matrix")) {
    const spec = JSON.parse(fs.readFileSync(path.resolve(ROOT, F.flag("--matrix", "")), "utf8"));
    return (Array.isArray(spec) ? spec : spec.cells).map((r) => { const c = normalizeCell(r, { track }); return { ...c, id: cellId(c) }; });
  }
  const devices = list("--devices", "bryce-852x393");   // his iPhone 15 window (852x393, insets 59/0/59/20), not the 844 comparison cell
  for (const d of devices) if (!DEVICES[d]) throw new CliArgError(`--devices: unknown ${d} (known: ${Object.keys(DEVICES).join(", ")})`);
  const cams = list("--cams", "cockpit,chase,hood,helmet,tv");
  const sets = list("--sets", "shipped,all-on");
  for (const s of sets) if (!SETS[s]) throw new CliArgError(`--sets: ${s} (shipped | all-on)`);
  const hs = nums("--hud-scale"), us = nums("--ui-scale"), bs = nums("--btn-scale");
  const preset = F.flag("--preset", "shipped");
  const out = [];
  for (const device of devices) for (const cam of cams) for (const set of sets)
    for (const hudScale of hs.length ? hs : [null]) for (const uiScale of us.length ? us : [null]) for (const btnScale of bs.length ? bs : [null]) {
      const raw = { device, cam, off: SETS[set], preset, track,
        ...(hudScale != null ? { hudScale } : {}), ...(uiScale != null ? { uiScale } : {}),
        ...(btnScale != null && DEVICES[device].touch ? { btnScale } : {}) };
      const c = normalizeCell(raw, { track });
      out.push({ ...c, id: [device, cam, set, hudScale && "hud" + hudScale, uiScale && "ui" + uiScale, btnScale && "btn" + btnScale,
        preset !== "shipped" && preset].filter(Boolean).join("-") });
    }
  return out;
}

/** Pages that can share a boot. `bootStore` is hud-survey's (do not re-derive portraitOk).
 *  js/game.js reads apex26.portraitOk once, at eval, and page.setViewportSize does not
 *  re-read it, so a portrait RACE phone (raw portraitOk "1") cannot share a page with a
 *  gate cell — the rotate card must stay — or a landscape cell, whose boot must not write
 *  the key. A gate cell is its own page even when bootStore matches a landscape cell:
 *  the rotate card pauses the race (syncRotateBlocker), and the viewport change onto
 *  landscape then shows #pausemenu. Pointer type is its own split. */
export function mockBootGroups(cells) {
  const groups = [];
  for (const cell of cells) {
    const touch = DEVICES[cell.device].touch === true;
    const store = bootStore(cell);
    const gate = cell.portrait === "gate";
    const sig = JSON.stringify([touch, store, gate]);
    let g = groups.find((x) => x.sig === sig);
    if (!g) groups.push(g = { sig, touch, store, gate, cells: [] });
    g.cells.push(cell);
  }
  return { groups };
}

/** The cache record for one cell. `boot` is part of the key: inputsHash covers js/css/index.html
 *  only, so a tools/ edit does not drop a stored rotate-card shot on its own. */
export function mockCacheRecord(cell, rest) {
  return { ...rest, boot: bootStore(cell) };
}

// The same init script hud-survey runs for a boot group: json keys are JSON.stringify'd,
// raw keys are written verbatim (js/game.js reads apex26.portraitOk === "1").
export function writeBootStore({ json, raw }) {
  try {
    for (const [k, v] of Object.entries(json)) localStorage.setItem("apex26." + k, JSON.stringify(v));
    for (const [k, v] of Object.entries(raw)) localStorage.setItem("apex26." + k, v);
  } catch { /* storage off */ }
}

// ── in-page (self-contained) ──────────────────────────────────────────────
/** After the cell's last refresh: the widest transient text, the mirror's own show rule, the fit re-placed around them. */
function mockWidgets(opt) {
  const $ = (id) => document.getElementById(id);
  if (opt.mock) {
    const ann = $("announce");
    if (ann) {
      const who = $("announce-who"), text = $("announce-text"), num = $("announce-num");
      if (who) who.textContent = "VERSTAPPEN · RADIO";
      if (text) text.textContent = "Box this lap — CAUTION, cheaper stop, about 23s lost";
      if (num) num.textContent = "33";
      ann.dataset.kind = "box";   // a PIT CALL: the kind that must never be cut short (an info line may clamp)
      ann.hidden = false;
    }
    const lim = $("hud-limits");   // forced only on a tree without __apex.strikes (the real strike shows it otherwise)
    if (lim && !(window.__apex && window.__apex.strikes) && !document.body.matches('[data-hud-hide~="limits"]')) { const s = lim.querySelector("span"); if (s) s.textContent = "●●●○"; lim.hidden = false; }
    const flag = $("hud-flag");
    if (flag) { if (!flag.textContent.trim()) flag.textContent = "YELLOW · SECTOR 2"; flag.hidden = false; }
  }
  const mir = $("hud-mirror");
  const a = window.__apex;
  const m = a && a.mirror ? a.mirror() : null;
  if (mir && m) {
    const onboard = { cockpit: 1, hood: 1, tcam: 1, helmet: 1 }[m.cam];
    const aft = { rear: 1, reverse: 1 }[m.cam];   // never drawn there, in any mode (mirror-pass.js AFT)
    const want = !aft && (m.mode === "on" || (m.mode === "auto" && !!onboard));
    mir.hidden = !want;
    document.body.classList.toggle("hud-mirror-on", want);
  }
  try { GameHud.invalidateFit(); } catch { /* old tree */ }
  try { for (const an of document.getAnimations()) { try { an.finish(); } catch { /* infinite */ } } } catch { /* old engine */ }
}

// ── node ──────────────────────────────────────────────────────────────────
async function bootPage(browser, plan, group) {
  const first = DEVICES[group.cells[0].device];
  // DPR 1 deliberately reduces raster cost for these CSS-geometry mock shots.
  const ctx = await browser.newContext(resolveUIProfile({ touch: group.touch,
    viewport: { width: first.w, height: first.h }, deviceScaleFactor: 1 }).contextOptions);
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e && e.message || e).slice(0, 200)));
  await installProbeInit(page, { backend: "three" });
  await page.addInitScript(holdLoopInit);
  await page.addInitScript(writeBootStore, group.store);
  await page.goto(plan.url, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForFunction(() => window.__apex != null && window.__apex.race, null, { polling: 100, timeout: 180000 });
  await page.evaluate((id) => window.__apex.race(id), plan.track);
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 180000 });
  await sleep(800);
  await page.evaluate(() => { const a = window.__apex; a.go(); a.headless(true); });
  await page.addStyleTag({ content: "#game,#game-soft,canvas#game{visibility:hidden!important}html,body{background:#000!important}" });
  return { ctx, page, errs };
}

async function main() {
  const F = makeFlags(process.argv.slice(2), KNOWN);
  if (F.has("--help") || process.argv.includes("-h")) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 21).map((l) => l.replace(/^\/\/ ?/, "")).join("\n")); return; }
  const cells = planCells(F);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const out = path.resolve(ROOT, F.flag("--out", path.join("artifacts", "hud-mock", stamp)));
  if (!["artifacts", "scratch"].some((d) => !path.relative(path.join(ROOT, d), out).startsWith(".."))) throw new CliArgError("--out must stay under artifacts/ or scratch/");
  if (F.has("--list")) { for (const c of cells) console.log(c.id); console.log(`[hud-mock] ${cells.length} cells`); return; }
  const plan = { cells, track: F.flag("--track", "monza"), frac: Number(F.flag("--frac", "0.18")), boxes: !F.has("--no-boxes"), mock: !F.has("--no-mock"),
    probe: F.flag("--probe", ""),
    css: F.has("--css") ? fs.readFileSync(path.resolve(ROOT, F.flag("--css", "")), "utf8") : "",
    gl: F.flag("--gl", process.env.APEX_GL === "swiftshader" ? "swiftshader" : "llvmpipe") };
  fs.mkdirSync(out, { recursive: true });
  const log = (m) => (F.has("--json") ? console.error : console.log)("[hud-mock] " + m);
  const targets = HUD_TARGETS.map((t) => ({ ...t }));
  const srv = await startStaticServer(ROOT);
  plan.url = srv.url;
  const rows = [];
  const t0 = Date.now();
  const fmt = F.flag("--format", "png");
  if (fmt !== "png" && fmt !== "jpeg") throw new CliArgError("--format: png | jpeg");
  const ext = fmt === "jpeg" ? ".jpg" : ".png";
  // A cell is reused only when its definition AND the tree inputs (index.html, css/, js/) are unchanged.
  const cache = cellCache(path.join(ROOT, "artifacts", "ui-mock-cache"), "hud-mock", inputsHash(ROOT), { enabled: !F.has("--no-cache") });
  let cachedN = 0;
  const { groups } = mockBootGroups(cells);
  const groupOf = new Map();
  for (const g of groups) for (const c of g.cells) groupOf.set(c, g);
  try {
    const browser = await launchChromium({ args: chromiumArgs({ backend: "three", gl: plan.gl }) });
    for (const touch of [true, false]) {
      const mine = cells.filter((c) => DEVICES[c.device].touch === touch);
      if (!mine.length) continue;
      const booted = new Map();   // lazy: a boot group whose cells all hit the cache never boots
      const getBoot = async (group) => {
        const ready = booted.get(group.sig);
        if (ready) return ready;
        const tb = Date.now();
        const page = await bootPage(browser, plan, group);
        const label = `${touch ? "touch" : "desktop"}${group.store.raw.portraitOk ? " portrait-ok" : ""}${group.gate ? " gate" : ""}`;
        log(`boot ${label} in ${((Date.now() - tb) / 1000).toFixed(0)} s`);
        booted.set(group.sig, page);
        return page;
      };
      for (const cell of mine) {
        const t1 = Date.now();
        const key = cache.key({ ...mockCacheRecord(cell, { cell, frac: plan.frac, boxes: plan.boxes, mock: plan.mock, fmt, css: plan.css, probe: plan.probe, clearanceGap: CLEARANCE_GAP_PX }) });   // --css / --probe / the clearance threshold / the boot store are inputs: editing any must miss
        const hit = cache.get(key);
        if (hit) {
          const file = path.join(out, cell.id + ext);
          fs.copyFileSync(hit.file, file);
          const { _img, ...row } = hit.row;
          rows.push({ ...row, shot: path.relative(ROOT, file), cached: true, ms: Date.now() - t1 });
          cachedN++;
          log(`${cell.id}: cached`);
          continue;
        }
        const { page, errs } = await getBoot(groupOf.get(cell));
        const dev = DEVICES[cell.device];
        await page.evaluate(() => { window.__uiMock.release(); const st = document.getElementById("hm-css"); if (st) st.remove(); });
        await page.setViewportSize({ width: dev.w, height: dev.h });
        await page.evaluate((i) => {
          let st = document.getElementById("hm-ins");
          if (!st) { st = document.createElement("style"); st.id = "hm-ins"; document.head.appendChild(st); }
          st.textContent = `:root{--sal:${i.sal}px;--sar:${i.sar}px;--sat:${i.sat}px;--sab:${i.sab}px}`;
        }, dev.ins);
        // Real state where a hook exists, so the fit (and any column allocator) places the piece itself.
        if (plan.mock) await page.evaluate(() => {
          const a = window.__apex;
          try { a.damage(null, { long: 1, lat: 0.6, sev: 0.9 }); } catch { /* old tree */ }
          try { if (a.strikes) a.strikes(2); } catch { /* old tree */ }
        });
        const applied = await page.evaluate(applyCell, { ...cell, frac: plan.frac });
        await page.evaluate(async (frac) => {
          const a = window.__apex;
          a.headless(true);
          window.__uiMock.hold = true;
          for (let pass = 0; pass < 3; pass++) {
            try { GameHud.invalidateFit(); } catch { /* old tree */ }
            a.freeze(false); a.jump(frac, 60, 0); a.freeze(true);
            await new Promise((r) => setTimeout(r, 30));
          }
        }, plan.frac);
        await page.evaluate(mockWidgets, { mock: plan.mock });
        // A prototype places the radio card itself, so the lane's own collapse (a layered !important
        // width 0 the sheet cannot outrank) is lifted for the shot.
        if (plan.css) await page.evaluate((css) => {
          const st = document.createElement("style"); st.id = "hm-css"; st.textContent = css; document.head.appendChild(st);
          const ann = document.getElementById("announce"); if (ann) ann.removeAttribute("data-lane-collapsed");
        }, plan.css);
        await sleep(60);
        const recs = (await page.evaluate(probeHudElements, { targets, fonts: true })).filter((r) => r.visible);
        const ov = analyzeOverlap(recs, dev.w, dev.h, dev.ins);
        const pairs = [...ov.overlaps, ...ov.hudClash].map((p) => {
          const [a, b] = p.split("+");
          const ra = recs.find((r) => r.key === a), rb = recs.find((r) => r.key === b);
          return { pair: p, px2: ra && rb ? Math.round(overlapArea(ra, rb)) : null };
        });
        // A gutter inside CLEARANCE_GAP_PX is not an overlap (rectHit's 0.5px
        // slack already rejected it). Name it so a touching-looking pair is
        // not reported as "0 overlaps" with nothing else said.
        const clearance = analyzeClearance(recs);
        const bad = [...new Set(pairs.flatMap((p) => p.pair.split("+")))];
        if (plan.boxes) await page.evaluate(drawBoxes, { recs: recs.map((r) => ({ key: r.key, role: r.role, x: r.x, y: r.y, r: r.r, b: r.b })), bad });
        const file = path.join(out, cell.id + ext);
        await captureShot(page, file, { format: fmt });
        const minFont = recs.filter((r) => r.minFontPx != null).sort((x, y) => x.minFontPx - y.minFontPx).slice(0, 3).map((r) => [r.key, r.minFontPx]);
        const smallTaps = recs.filter((r) => r.role === "ctrl" && Math.min(r.r - r.x, r.b - r.y) < 44).map((r) => [r.key, Math.round(r.r - r.x), Math.round(r.b - r.y)]);
        const slots = await page.evaluate(() => {
          const ann = document.getElementById("announce");
          const cs = ann ? getComputedStyle(ann) : null, ar = ann ? ann.getBoundingClientRect() : null;
          return { radioSlot: document.body.dataset.radioSlot || null, announce: ann ? (ann.hidden ? "hidden" : ann.hasAttribute("data-lane-collapsed") ? "collapsed" : "shown") : null,
            announceBox: ann ? { display: cs.display, visibility: cs.visibility, opacity: cs.opacity, x: Math.round(ar.x), y: Math.round(ar.y), w: Math.round(ar.width), h: Math.round(ar.height) } : null,
            dropped: [...document.querySelectorAll("[data-col-drop]")].map((e) => e.id) };
        });
        const probe = plan.probe ? await page.evaluate((src) => { try { return JSON.parse(JSON.stringify((0, eval)(src))); } catch (e) { return "probe error: " + e.message; } }, plan.probe) : undefined;
        const row = { id: cell.id, cell, shot: path.relative(ROOT, file), overlaps: pairs, clearance, unsafe: ov.unsafe, minFont, smallTaps, probe,
          visible: recs.map((r) => r.key), ...slots,
          applyErrors: applied.errors, pageErrors: errs.splice(0), ms: Date.now() - t1 };
        rows.push(row);
        cache.put(key, row, file);
        const clearTxt = clearance.length ? `; clearance ${clearance.map((p) => `${p.pair} ${p.gapPx}px`).join(", ")}` : "";
        log(`${cell.id}: ${pairs.length} overlaps${pairs.length ? " (" + pairs.map((p) => p.pair).join(", ") + ")" : ""}${clearTxt}, ${row.ms} ms`);
      }
      for (const b of booted.values()) await b.ctx.close().catch(() => {});
    }
  } finally {
    await shutdown();
    await srv.close?.();
  }
  fs.writeFileSync(path.join(out, "report.json"), JSON.stringify({ when: new Date().toISOString(), cells: rows }, null, 1));
  const md = ["| cell | overlaps | clearance | unsafe | smallest text | taps < 44 px |", "|---|---|---|---|---|---|",
    ...rows.map((r) => `| [${r.id}](${path.basename(r.shot)}) | ${r.overlaps.map((p) => `${p.pair} ${p.px2}px²`).join("<br>") || "—"} | ${(r.clearance || []).map((p) => `${p.pair} ${p.gapPx}px`).join("<br>") || "—"} | ${r.unsafe.join(", ") || "—"} | ${r.minFont.map(([k, v]) => `${k} ${v}`).join(", ")} | ${r.smallTaps.map(([k, w, h]) => `${k} ${w}×${h}`).join(", ") || "—"} |`)];
  fs.writeFileSync(path.join(out, "index.md"), md.join("\n") + "\n");
  const sheet = contactSheet(rows.map((r) => ({ id: r.id, file: path.join(ROOT, r.shot) })), path.join(out, "sheet.jpg"));
  log(`= hud-mock done: ${rows.length} shots (${cachedN} cached) in ${((Date.now() - t0) / 1000).toFixed(0)} s → ${path.relative(ROOT, out)}${sheet ? " (sheet.jpg)" : ""}`);
  if (F.has("--json")) {
    const rel = (f) => path.relative(ROOT, path.join(out, f));
    console.log(JSON.stringify({ ok: rows.length === cells.length, out: path.relative(ROOT, out), report: rel("report.json"), index: rel("index.md"),
      sheet: sheet ? rel("sheet.jpg") : null, durationMs: Date.now() - t0,
      cells: rows.map((r) => ({ id: r.id, shot: r.shot, overlaps: r.overlaps, clearance: r.clearance || [], unsafe: r.unsafe, minFont: r.minFont, smallTaps: r.smallTaps,
        errors: [...r.applyErrors, ...r.pageErrors] })) }));
  }
}

let isEntry = false;
try { isEntry = fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { /* imported */ }
if (isEntry) runCli(main);
