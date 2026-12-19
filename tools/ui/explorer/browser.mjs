// @doc UI explorer browser adapter: real actions, bounded DOM evidence, fault injection and Chromium traces.
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { validateFocusOracle } from "./core.mjs";
import { installProbeInit, gotoGame, mutateCaptureScene, awaitCaptureReady, screenshotPresentedCanvas } from "../../shot/probe-page.mjs";
import { pixelEvidence } from "../../shot/capture-contract.mjs";
import { resolveUIProfile, measureUIProfile } from "../../lib/ui-device-profile.mjs";

export { inspectUI } from "./inspector.mjs";
import { inspectUI } from "./inspector.mjs";

export function observeErrors(page) {
  const errors = [], requests = [];
  const append = (a, x) => { if (a.length < 250) a.push({ at: Date.now(), ...x }); };
  page.on("pageerror", (e) => append(errors, { kind: "pageerror", message: e.message }));
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) append(errors, { kind: "console", level: m.type(), message: m.text() }); });
  page.on("requestfailed", (r) => append(requests, { url: r.url(), error: r.failure()?.errorText }));
  return { errors, requests };
}

// One import per settings export per process (#13768). The first session boots, applies the export and boots
// again. Every later session seeds that session's post-import localStorage before any page script, boots once,
// and carries the first import's report. Keyed by the export object: explore() hands every session the same one.
const settingsBaselines = new WeakMap();
const SEEDED = "__explorer-settings-seeded";

/** In page. Whole localStorage as entries: the state the original second boot started from. */
export function readLocalStorage() {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); out[k] = localStorage.getItem(k); }
  return out;
}

/** In page, as an init script. Seeds once per tab: a reload (settings-persistence) keeps what the player changed. */
export function seedSettingsInPage({ entries, mark }) {
  try {
    if (sessionStorage.getItem(mark)) return;
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
    sessionStorage.setItem(mark, "1");
  } catch (_) { /* storage refused: the page boots on shipped defaults */ }
}

/** Each scenario gets a fresh context. Replays never inherit a prior candidate's storage. */
export async function openSession(browser, url, { touch = false, background = false, timeout = 90000, repro = null, backend = "three", viewport = null, device = null, deviceScaleFactor = null, settings = null } = {}) {
  const { contextOptions, profile } = resolveUIProfile({ touch, viewport: viewport || (touch || device ? null : { width: 1280, height: 800 }), device, deviceScaleFactor });
  const context = await browser.newContext({ ...contextOptions, serviceWorkers: "block" });
  let bootTimer;
  const bootDeadline = new Promise((_, reject) => { bootTimer = setTimeout(() => { void context.close(); reject(new Error("UI boot exceeded its evidence deadline")); }, timeout + 1000); });
  try { return await Promise.race([bootDeadline, (async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const logs = observeErrors(page);
    // Native motion preferences; no forced menu route, dismissed prompt or seeded player save.
    await installProbeInit(page, { backend, motion: true });
    if (repro) await page.addInitScript((b) => {
      if (b.teamIdx != null) localStorage.setItem("apex26.team", String(b.teamIdx));
      if (b.halo != null) localStorage.setItem("apex26.cockpitHalo", b.halo ? "1" : "0");
    }, repro);
    const baseline = settings ? settingsBaselines.get(settings) : null;
    if (baseline) await page.addInitScript(seedSettingsInPage, { entries: baseline.storage, mark: SEEDED });
    await gotoGame(page, url, timeout);
    const help = await page.evaluate(() => window.__apex.agentHelp());
    let settingsImport = baseline ? baseline.report : null;
    if (settings && !baseline) {
      settingsImport = await page.evaluate(data => SettingsExport.applySettings(data, {}), settings);
      if (!settingsImport.ok || settingsImport.failed || settingsImport.skipped) throw new Error(`Settings baseline import incomplete: ${JSON.stringify(settingsImport)}`);
      const storage = await page.evaluate(readLocalStorage);
      await gotoGame(page, url, timeout);
      settingsBaselines.set(settings, { report: settingsImport, storage });
    }
    if (!background) await page.evaluate(() => window.__apex.headless(true));
    await page.locator("#mb-race").waitFor({ state: "visible", timeout });
    return { page, context, logs, help, background, backend, profile, settingsImport,
      engine: browser.browserType().name(), environment: await page.evaluate(measureUIProfile) };
  })()]); } catch (e) { await context.close(); throw e; }
  finally { clearTimeout(bootTimer); }
}

export async function performAction(session, a) {
  const { page, context } = session;
  const loc = () => a.selector ? page.locator(a.selector) : page.getByRole(a.role, { name: a.name, exact: true });
  switch (a.type) {
    case "click": if (session.profile?.hasTouch) await loc().tap(); else await loc().click(); break;
    case "fill": await loc().fill(a.value); break;
    case "select": await loc().selectOption(a.value); break;
    case "press": await page.keyboard.press(a.key); break;
    case "viewport": await page.setViewportSize({ width: a.width, height: a.height }); break;
    case "textScale":
      // Browser text enlargement only; this is deliberately not the game's UI-size preference.
      await page.evaluate((pct) => {
        let s = document.getElementById("explorer-text-scale");
        if (!s) { s = document.createElement("style"); s.id = "explorer-text-scale"; document.head.appendChild(s); }
        s.textContent = `html{font-size:${pct}% !important}`;
        document.documentElement.dataset.explorerTextScale = String(pct);
      }, a.percent); break;
    case "offline": await context.setOffline(a.value); break;
    case "reload":
      for (const witness of session.focusWitnesses?.values() || []) await witness.dispose();
      session.focusWitnesses?.clear();
      await page.reload({ waitUntil: "domcontentloaded" });
      // The title DOM exists before lazy game boot attaches its click handlers.
      // Use the same readiness boundary as openSession/gotoGame before replay resumes.
      await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 200, timeout: 90000 });
      if (!session.background) await page.evaluate(() => window.__apex.headless(true));
      break;
    case "wait": await page.locator(a.selector).waitFor({ state: a.state || "visible" }); break;
    case "rememberFocus": await rememberFocus(session, a); break;
    case "checkpoint": break;
    case "assert": {
      const check = a.oracle.type === "focus" ? await checkFocus(session, a.oracle) : a.oracle.type === "feedback" ? await checkFeedback(session, a.oracle) : a.oracle.type === "binding" ? await checkBinding(session, a.oracle) : { matches: await matchesOracle(session, a.oracle) };
      if (!check.matches) throw new Error(`Replay assertion failed: ${JSON.stringify({ expected: a.oracle, actual: check.actual ?? null })}`);
      break;
    }
    case "scene": await positionScene(page, a); break;
    default: throw new Error(`Unsupported action ${a.type}`);
  }
}

export async function matchesOracle(session, oracle) {
  if (!oracle) return false;
  const { page, logs } = session;
  if (oracle.type === "focus") return (await checkFocus(session, oracle)).matches;
  if (oracle.type === "feedback") return (await checkFeedback(session, oracle)).matches;
  if (oracle.type === "binding") return (await checkBinding(session, oracle)).matches;
  if (oracle.type === "game") {
    const state = await page.evaluate(() => ({ ...window.__apex.info(), weather: window.__apex.repro().wx }));
    return (!oracle.track || state.track === oracle.track) && (!oracle.weather || state.weather === oracle.weather) && (!oracle.state || state.state === oracle.state);
  }
  if (oracle.type === "console") return logs.errors.some((e) => (!oracle.kind || oracle.kind === e.kind) && e.message.includes(oracle.pattern));
  if (oracle.type === "layout") return (await page.evaluate(inspectUI)).issues.some((e) => (!oracle.kind || e.kind === oracle.kind) && (!oracle.selector || e.selector === oracle.selector));
  const l = page.locator(oracle.selector);
  if (oracle.type === "text") return (await l.textContent() || "").includes(oracle.text);
  const state = oracle.state || "visible";
  if (state === "attached") return await l.count() > 0;
  if (state === "detached") return await l.count() === 0;
  const v = await l.isVisible();
  return state === "visible" ? v : !v;
}

/** Arm before the player trigger. Retain only a node handle; never focus it. */
export async function rememberFocus(session, action) {
  if (!session.focusWitnesses) {
    session.focusWitnesses = new Map();
    // Closing the context releases its browser handles; drop our references too.
    session.context?.once?.("close", () => session.focusWitnesses.clear());
  }
  if (!session.focusWitnesses.has(action.id) && session.focusWitnesses.size >= 16) throw new Error("Focus witness limit is 16 per session");
  const handle = await session.page.evaluateHandle(captureFocusedNode, action.selector);
  const previous = session.focusWitnesses.get(action.id);
  session.focusWitnesses.set(action.id, handle);
  await previous?.dispose();
}

/** Self-contained browser callback; the explicit document also makes its contract testable without source evaluation. */
export function captureFocusedNode(selector, documentRef = document) {
  const nodes = documentRef.querySelectorAll(selector);
  if (nodes.length !== 1) throw new Error(`Focus witness needs one target (matched ${nodes.length})`);
  if (documentRef.activeElement !== nodes[0]) throw new Error("Focus witness target is not currently focused");
  return nodes[0];
}

/** Serializable polling callback: replacement and focused object identity are separate evidence. */
export function sampleFocus({ probe, selector, stableMs }, environment = null) {
  const doc = environment ? environment.document : document;
  const now = environment ? environment.now() : performance.now(), nodes = [...doc.querySelectorAll(selector)], target = nodes.length === 1 ? nodes[0] : null;
  const replaced = probe.previous.isConnected === false, focused = !!target && target !== probe.previous && target === doc.activeElement;
  const reason = !replaced ? "replacement-not-observed" : !nodes.length ? "missing-target" : nodes.length > 1 ? "ambiguous-target" : !focused ? "wrong-focus" : "settling-focus";
  const sampleGapMs = probe.lastAt === null ? 0 : now - probe.lastAt;
  probe.lastAt = now; probe.maxGapMs = Math.max(probe.maxGapMs, sampleGapMs);
  if (sampleGapMs > 100) { probe.since = null; probe.last = null; }
  if (!replaced || !focused) { probe.since = null; probe.last = null; }
  else if (probe.last !== target) { probe.since = now; probe.last = target; }
  const active = doc.activeElement, stableForMs = probe.since === null ? 0 : now - probe.since;
  probe.actual = { reason, replaced, targetCount: nodes.length, focused, stableForMs, elapsedMs: now - probe.started,
    sampleGapMs, maxSampleGapMs: probe.maxGapMs, active: active ? { tag: active.tagName, id: active.id || null, role: active.getAttribute("role") } : null };
  const matches = replaced && focused && stableForMs >= stableMs;
  if (matches) probe.actual.reason = "focus-stable";
  const sample = { ...probe.actual };
  if (probe.samples.length < 64) probe.samples.push(sample); else { probe.samples[63] = sample; probe.omitted++; }
  return matches;
}

/** Read-only assertion after a remembered node is replaced. No action retries or focus repair. */
export async function checkFocus(session, oracle) {
  oracle = validateFocusOracle(oracle);
  const previous = session.focusWitnesses?.get(oracle.afterReplacement);
  if (!previous) return { matches: false, actual: { reason: "missing-witness", witness: oracle.afterReplacement } };
  // One arm belongs to one assertion; an old detached node cannot bless a later update.
  session.focusWitnesses.delete(oracle.afterReplacement);
  let probe, matches = false;
  try {
    probe = await session.page.evaluateHandle(previous => ({ previous, last: null, since: null, started: performance.now(), samples: [], omitted: 0, actual: null, lastAt: null, maxGapMs: 0 }), previous);
    try {
      const ready = await session.page.waitForFunction(sampleFocus, { probe, selector: oracle.selector, stableMs: oracle.stableMs ?? 150 }, { polling: 50, timeout: oracle.timeoutMs ?? 3000 });
      await ready.dispose(); matches = true;
    } catch (e) { if (e.name !== "TimeoutError") throw e; }
    const actual = await probe.evaluate(p => ({ ...(p.actual || { reason: "unmeasured-no-samples" }), samples: p.samples, omitted: p.omitted, truncated: p.omitted > 0,
      limitation: "Sampled focus after DOM replacement; gaps between samples and later updates are unmeasured" }));
    if (!matches && actual.reason === "settling-focus") actual.reason = actual.maxSampleGapMs > 100 ? "unmeasured-sampling-gaps" : "stability-not-observed";
    return { matches, actual };
  } finally { try { await probe?.dispose(); } finally { await previous.dispose(); } }
}

/** Read-only geometric feedback assertion. No scrolling, focus changes or healing. */
export async function checkFeedback({ page }, oracle) {
  const count = await page.locator(oracle.selector).count();
  if (count !== 1) return { matches: false, actual: { count, reason: count ? "ambiguous-target" : "missing-target" } };
  const report = await page.evaluate(inspectUI, { root: oracle.selector });
  const target = report.feedback?.find(f => f.isRoot);
  return { matches: !!target && !target.renderedTextTruncated && typeof target.renderedText === "string" && target.renderedText.includes(oracle.text) && target.visibility === "fully-inside",
    actual: target || { count, reason: "not-a-populated-feedback-region" } };
}

/** Exact visible control, current DOM/runtime agreement and optional explicit saved value. */
export async function checkBinding({ page }, oracle) {
  const report = await page.evaluate(inspectUI, { root: oracle.selector });
  const c = report.controls.length === 1 ? report.controls[0] : null;
  const b = c?.binding;
  const equal = (a, expected) => typeof a === 'number' && typeof expected === 'number'
    ? Number.isFinite(a) && Number.isFinite(expected) && Math.abs(a - expected) < 0.000001
    : Object.is(a, expected);
  return { matches: !!b && b.status === "matches" && equal(b.runtime, oracle.runtime) &&
      (!Object.hasOwn(oracle, "saved") || b.saved?.status === "read" && equal(b.saved.value, oracle.saved)),
    actual: c ? { value: c.value, pressed: c.pressed, binding: b } : { controls: report.controls.length } };
}

/** Serializable: collect the just-presented camera, then leave 3D paused for DOM work. */
export function captureSceneDiagnostics() {
  const a = window.__apex;
  try { return { scene: a.scene({ visible: true, limit: 30 }), camera: a.camState() }; }
  finally { a.headless(true); }
}

export async function captureRecord(session, outDir, id, label, budget, extra = {}) {
  const started = performance.now(), { page } = session;
  extra = { ...extra, details: { ...extra.details, device: { requested: session.profile, engine: session.engine,
    settingsBaseline: session.settingsImport ? "imported" : "fresh-shipped", settingsImport: session.settingsImport,
    measured: await page.evaluate(measureUIProfile), rendering: extra.mode === "scene" ? "presented-scene" : session.background ? "live-background" : "UI-only; background paused",
    screenshotScale: extra.mode === "scene" ? "capture-contract" : "css" } } };
  let sceneShot;
  // Present and pause FIRST. DOM/ARIA walks while software 3D keeps rendering
  // starve the browser and turn a two-angle inspection into a timeout.
  if (extra.mode === "scene" && budget.used < budget.max) {
    const presentation = await awaitCaptureReady(page, { timeoutMs: 45000 });
    const screenshot = `evidence/${id}.jpg`;
    const shot = await screenshotPresentedCanvas(page, { path: path.join(outDir, screenshot), skipAwait: true, pauseRender: true,
      forceCdp: true, clip: { x: 0, y: 0, ...page.viewportSize() }, type: "jpeg", quality: 72, timeout: 30000 });
    // Shared screenshot helper restores its temporary pause on return.
    const spatial = await page.evaluate(captureSceneDiagnostics);
    budget.used++; const pixels = await pixelEvidence(shot.buf);
    if (!pixels.meaningful) throw new Error(`Scene pixels are ${pixels.classification}`);
    sceneShot = { screenshot, presentation, pixels, spatial };
  }
  if (extra.mode === "scene" && !sceneShot) await page.evaluate(() => window.__apex.headless(true));
  let readinessError;
  if (!["transitions", "scene"].includes(extra.mode)) try {
    await page.waitForFunction(() => {
      const painted = e => !e.closest('[hidden],[inert]') && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
      const roots = [...document.querySelectorAll('.screen,dialog[open],[role="region"][data-esc-close],#overlay,#hud,#pausemenu,#photo-studio')]
        .filter(e => !e.closest('[hidden],[inert]') && (painted(e) || [...e.querySelectorAll('.sheet,button,input,select')].some(painted)));
      const focused = document.activeElement?.closest('dialog[open],[role="region"][data-esc-close]');
      const active = focused && roots.includes(focused) ? [focused] : roots;
      return active.length > 0 && active.every((e) => {
        return !e.getAnimations({ subtree: true }).some((a) => {
          const t = a.effect?.getComputedTiming();
          return ["running", "pending"].includes(a.playState) && t && t.iterations !== Infinity && t.endTime !== Infinity;
        });
      });
    }, null, { polling: 100, timeout: 15000 });
  } catch (e) { readinessError = e.message; }
  const after = await page.evaluate(inspectUI);
  const record = { id, label, mode: extra.mode, status: "passed", after, errors: [...session.logs.errors], ...extra, details: { backend: session.backend, requests: [...session.logs.requests], ...extra.details } };
  const dir = path.join(outDir, "evidence"); fs.mkdirSync(dir, { recursive: true });
  if (readinessError || (!after.roots.length && !["transitions", "scene"].includes(extra.mode)) || after.errorOverlay.length) {
    record.status = "failed"; record.details.readinessError = readinessError || "No meaningful screen, or runtime error overlay is visible";
  }
  const aria = `evidence/${id}.aria.yml`;
  try { fs.writeFileSync(path.join(outDir, aria), await page.locator("body").ariaSnapshot({ timeout: 10000 })); record.artifacts = { ...record.artifacts, aria }; }
  catch (e) { record.details.ariaError = e.message; if (record.status !== "failed") record.status = "partial"; }
  if (sceneShot) {
    record.screenshot = sceneShot.screenshot; record.details.presentation = sceneShot.presentation; record.details.pixels = sceneShot.pixels;
    record.details.scene = sceneShot.spatial.scene; record.details.camera = sceneShot.spatial.camera;
  } else if (budget.used < budget.max && extra.mode !== "scene") {
    record.screenshot = `evidence/${id}.jpg`;
    await page.screenshot({ path: path.join(outDir, record.screenshot), type: "jpeg", quality: 72, scale: "css" });
    budget.used++;
  } else { if (record.status !== "failed") record.status = "partial"; record.details.captureNotRun = "Screenshot budget exhausted"; }
  fs.writeFileSync(path.join(dir, `${id}.dom.json`), JSON.stringify(after, null, 2));
  record.artifacts = { ...record.artifacts, dom: `evidence/${id}.dom.json` };
  record.durationMs = Math.round(performance.now() - started);
  return record;
}

export async function startPerformanceTrace(page) {
  const cdp = await page.context().newCDPSession(page);
  try { await cdp.send("Tracing.start", { categories: "devtools.timeline,blink.user_timing", transferMode: "ReturnAsStream" }); }
  catch (e) { await cdp.detach().catch(() => {}); throw e; }
  return async (file) => {
    let timer;
    const done = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Chromium trace completion timed out")), 15000);
      cdp.once("Tracing.tracingComplete", resolve);
    });
    done.catch(() => {}); // cleanup may fail before Tracing.end; retain the real failure.
    let handle, fd;
    try {
      await cdp.send("Tracing.end"); const result = await done; handle = result.stream;
      fd = fs.openSync(file, "w"); let bytes = 0;
      for (;;) { const r = await cdp.send("IO.read", { handle, size: 65536 });
        const b = Buffer.from(r.data, r.base64Encoded ? "base64" : "utf8"); bytes += b.length;
        if (bytes > 64 * 1024 * 1024) throw new Error("Trace exceeds 64 MiB evidence cap");
        fs.writeSync(fd, b); if (r.eof) break;
      }
    } finally { clearTimeout(timer); if (fd != null) fs.closeSync(fd); if (handle) await cdp.send("IO.close", { handle }).catch(() => {}); await cdp.detach(); }
  };
}

export async function installFault(context, profile) {
  if (!["offline", "missing-assets", "slow-assets"].includes(profile)) throw new Error(`Unknown fault profile ${profile}`);
  const events = [];
  if (profile === "offline") { await context.setOffline(true); return { events, restore: () => context.setOffline(false) }; }
  const pending = new Set(), delays = new Set();
  const handle = async (route) => {
    const url = new URL(route.request().url());
    if (!/\/(assets|models|textures)\//.test(url.pathname) && !/\.(png|jpg|webp|wasm|bin|glb|ogg|mp3|woff2)$/.test(url.pathname)) return route.fallback();
    if (events.length < 100) events.push({ url: url.href, profile });
    if (profile === "missing-assets") return route.abort("failed");
    await new Promise((resolve) => {
      const release = () => { clearTimeout(timer); delays.delete(release); resolve(); };
      const timer = setTimeout(release, 700); delays.add(release);
    });
    await route.fallback();
  };
  const handler = async (route) => {
    const work = handle(route); pending.add(work);
    try { return await work; } finally { pending.delete(work); }
  };
  await context.route("**/*", handler);
  return { events, restore: async () => {
    await context.unroute("**/*", handler);
    for (const release of [...delays]) release();
    await Promise.allSettled([...pending]);
  } };
}

export async function positionScene(page, a) {
  await mutateCaptureScene(page, async ({ track, frac }) => {
    const api = window.__apex;
    const started = await api.race(track, "day", "dry");
    if (started === false) throw new Error("Scene race could not start");
    api.go(); api.jump(frac, 0); api.freeze(true); api.headless(false);
    api.camera("chase"); api.snapCam();
  }, a);
  if (a.cameras?.length) await page.evaluate(async ({ cameras, frac }) => {
    const api = window.__apex, camera = cameras[0];
    if (camera === "orbit") api.orbit(frac, 45, 18, 45);
    else { if (api.camera(camera) === false) throw new Error(`Unknown camera ${camera}`); api.snapCam(); }
    await api.awaitPresent(15000);
  }, a);
}
