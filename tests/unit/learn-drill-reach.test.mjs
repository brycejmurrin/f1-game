/* learn-drill-reach.test.mjs — every registered LEARN drill is reachable from its lesson page (#6559).
 * Six drills shipped registered with no button on their lesson (grip, lines, wake, charge, rain, torque; telemetry
 * too), so nothing could launch them. This pins both halves of the path, with the ids read from the registry:
 * 1. Source: the drill's lesson is in the LEARN curriculum, and its page posts {type:"apex-learn-scenario", id}
 *    (LearnAppearance.drill(id, …) in learn/appearance.js, or the literal postMessage).
 * 2. Runtime, in the game VM: open LEARN, open that lesson, deliver the lab's scenario message from the lesson frame,
 *    and the REAL handler (js/ui/learn-door.js → G.drills().launch) starts that drill's race.
 * 3. The time-trial drills on a phone: FlyingStart's countdown frame inside race entry must not arm the TT rolling
 *    start ahead of drill.begin() (game.js flyingStartDeps, #7479 option A); the VM pumps that one frame by hand.
 *
 * Run: node --test tests/unit/learn-drill-reach.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { join } from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));

// #11224 H3: the labs hand-rolled the launcher and skipped r.display; one source now, LearnAppearance.drill.
test("learn/ posts apex-learn-scenario from one source, learn/appearance.js", () => {
  const files = readdirSync(join(ROOT, "learn"), { recursive: true }).filter((f) => /\.(js|html)$/.test(f));
  const posters = files.filter((f) => /postMessage\(\s*\{\s*type:\s*["']apex-learn-scenario["']/.test(read("learn/" + f)));
  assert.deepEqual(posters, ["appearance.js"]);
  const listeners = files.filter((f) => /["']apex-learn-result["']/.test(read("learn/" + f)));
  assert.deepEqual(listeners, ["appearance.js"], "and only it reads apex-learn-result");
});

/** Boot learn/appearance.js + a migrated lab in the game's LEARN frame; return the posts and a result poster. */
function bootLab(lab, globals = {}) {
  const dom = makeDom();
  const listeners = [], posts = [], parent = { postMessage: (data, origin) => posts.push([data, origin]) };
  const window = { frameElement: { id: "learn-lab" }, parent, location: { origin: "https://apex.test" },
    addEventListener: (type, fn) => { if (type === "message") listeners.push(fn); } };
  const ctx = vm.createContext({ document: dom.document, window, ...globals });
  for (const p of ["learn/appearance.js", "learn/" + lab + "/lab.js"]) {
    vm.runInContext(read(p) + (p.endsWith("appearance.js") ? "\nglobalThis.LearnAppearance = LearnAppearance;" : ""), ctx, { filename: join(ROOT, p) });
  }
  const send = (id, result) => listeners.forEach((fn) => fn({ origin: window.location.origin, source: parent, data: { type: "apex-learn-result", id, result } }));
  return { dom, posts, send };
}

test("a migrated lab's drill launches through LearnAppearance.drill and prints r.display", () => {
  const { dom, posts, send } = bootLab("deployment", { LearnSandbox: { cursor: () => "", mount() {} } });
  const launch = dom.byId("launch-taper-drill");
  assert.equal(launch.textContent, "Try it in the car: Taper Hunt");
  launch.click();
  assert.deepEqual(plain(posts), [[{ type: "apex-learn-scenario", id: "taper" }, "https://apex.test"]]);
  const result = dom.byId("taper-drill-result");
  assert.equal(result.hidden, true);
  send("taper", { medal: "gold", value: 20, best: 25, unit: "km/h", verdict: "Clean." });
  assert.equal(result.textContent, "Your last drill: GOLD · BOOST bought 20.0 km/h (best 25.0 km/h). Clean.");
  send("taper", { medal: null, value: 20, best: 25, unit: "km/h", display: { unit: "mph", k: 1 / 1.609344 }, verdict: "" });
  assert.equal(result.textContent, "Your last drill: No medal · BOOST bought 12.4 mph (best 15.5 mph). ");
  assert.equal(result.hidden, false);
  send("harvest", { medal: "gold", value: 1, unit: "%" });
  assert.equal(result.textContent, "Your last drill: No medal · BOOST bought 12.4 mph (best 15.5 mph). ",
    "another drill's result is not this one's");
});

/** The LEARN door's briefing card (DrillCard.brief) holds the countdown until START: press it. Always true. */
const startBrief = (g) => (g.ev('typeof DrillCard !== "undefined" && DrillCard.brief.open() && document.getElementById("drill-brief-start").click()'), true);
async function boot() {
  const g = await createGame({ carMeshes: false });
  const ev = (src) => vm.runInContext(src, g.ctx, { filename: "learn-drill-reach:ev" });
  g.ev = ev;   // startBrief presses START through the one evaluator
  return { g, ev };
}

async function openLearn(g, ev) {
  assert.equal(ev("UiLayers.top()?.id"), "overlay", "the title is the top layer");
  ev('document.getElementById("mb-learn").click()');
  const ok = await g.settleAsync(() => ev('typeof LearnDoor !== "undefined" && document.getElementById("learn")?.tagName === "DIALOG"'));
  assert.ok(ok, "LAZY_LEARN loaded and LearnDoor built #learn");
}

/** The registry's drills, {id, lesson}, once LAZY_LEARN has loaded and LearnDoor defined them. */
function drills(ev) {
  return plain(ev("DrillRegistry.ids().map(id => ({ id, lesson: DrillRegistry.get(id).lesson }))"));
}

test("every registered drill's lesson is in the curriculum and its page posts the drill's scenario", async () => {
  const { g, ev } = await boot();
  try {
    await openLearn(g, ev);
    const list = drills(ev), lessons = new Set(plain(ev("LearnDoor.lessonIds()")));
    assert.ok(list.length >= 11, "the registry lists the drills: " + JSON.stringify(list));
    for (const { id, lesson } of list) {
      assert.ok(lessons.has(lesson), `drill ${id}: lesson "${lesson}" is a LEARN door`);
      const src = ["index.html", "lab.js"].map((f) => "learn/" + lesson + "/" + f).filter((p) => existsSync(join(ROOT, p))).map(read).join("\n");
      const q = `["']${id.replace(/[-]/g, "\\-")}["']`;
      const helper = new RegExp(`LearnAppearance\\.drill(?:\\?\\.)?\\(\\s*${q}`).test(src);
      const literal = new RegExp(`type:\\s*["']apex-learn-scenario["'],\\s*id:\\s*${q}`).test(src);
      assert.ok(helper || literal, `drill ${id}: learn/${lesson}/ posts apex-learn-scenario for it (LearnAppearance.drill("${id}", …))`);
    }
  } finally { g.close(); }
});

test("each drill's scenario message, from its own lesson, launches that drill through the real LEARN handler", async () => {
  const { g, ev } = await boot();
  try {
    await openLearn(g, ev);
    const list = drills(ev);
    ev('document.getElementById("learn-close").click()');
    for (const { id, lesson } of list) {
      const ready = await g.settleAsync(() => g.G.state === "menu" && ev('UiLayers.top()?.id') === "overlay");
      assert.ok(ready, `before ${id}: the title is back on top (top=${ev("UiLayers.top()?.id")})`);
      ev('document.getElementById("mb-learn").click()');
      await g.settleAsync(() => ev('document.getElementById("learn").hidden === false'));
      // A drill's end() reopens LEARN on its lesson; from the index or a lesson, BACK leads to the index.
      if (ev('document.getElementById("learn-lab").hidden === false')) ev('document.getElementById("learn-close").click()');
      ev(`document.getElementById("learn-open-${lesson}").click()`);
      assert.equal(ev('document.getElementById("learn-lab").getAttribute("src")'), `learn/${lesson}/index.html`);
      ev(`dispatchEvent({ type: "message", origin: location.origin, source: document.getElementById("learn-lab").contentWindow, data: { type: "apex-learn-scenario", id: ${JSON.stringify(id)} } })`);
      await g.settleAsync(() => g.G.state !== "menu" || g.apex.drillState().active);
      assert.equal(ev('document.getElementById("learn").hidden'), true, `${id}: LEARN closed for the drill`);
      assert.equal(g.apex.drillState().id, id, `${id}: the registry launched it from ${lesson}`);
      const raced = await g.stepUntil(() => startBrief(g) && g.G.state === "race" && g.apex.drillState().staging === false, { maxSteps: 600 });
      assert.ok(raced.ok, `${id}: the drill race started: ` + JSON.stringify(g.apex.drillState()));
      g.G.quitToMenu();
      assert.equal(g.apex.drillState().active, false, `${id}: quitting ended it`);
      // end() reopens the lesson once the title is back: close it so the next drill starts from the index.
      await g.settleAsync(() => ev('document.getElementById("learn").hidden === false'));
      if (ev('document.getElementById("learn").hidden === false')) {
        ev('document.getElementById("learn-close").click()');
        if (ev('document.getElementById("learn").hidden === false')) ev('document.getElementById("learn-close").click()');
      }
    }
    // A message for a drill from another lesson's page is refused (learn-door.js: drill.lesson === the open lesson).
    await g.settleAsync(() => ev('UiLayers.top()?.id') === "overlay");
    ev('document.getElementById("mb-learn").click()');
    await g.settleAsync(() => ev('document.getElementById("learn").hidden === false'));
    if (ev('document.getElementById("learn-lab").hidden === false')) ev('document.getElementById("learn-close").click()');
    ev('document.getElementById("learn-open-chassis").click()');
    ev('dispatchEvent({ type: "message", origin: location.origin, source: document.getElementById("learn-lab").contentWindow, data: { type: "apex-learn-scenario", id: "grip" } })');
    await g.settleAsync(() => false, 50);
    assert.equal(g.apex.drillState().active, false, "grip's message from the Chassis page launched nothing");
    assert.equal(ev('document.getElementById("learn").hidden'), false, "and LEARN stayed open");
  } finally { g.close(); }
});

// The TT drills' failure on a phone (#7479 option A): FlyingStart armed the time-trial rolling start on the first
// countdown frame while startRaceBody still awaited (rigWarm / mirrorPrepare), so drill.begin() then saw "race" and
// refused. The VM pumps no frames there, so this pumps the one FlyingStart frame a phone runs, just before begin().
test("a time-trial drill's countdown frame does not arm FlyingStart, so the drill's begin() succeeds", async () => {
  const { g, ev } = await boot();
  try {
    await openLearn(g, ev);
    ev('document.getElementById("learn-close").click()');
    await g.settleAsync(() => g.G.state === "menu" && ev("UiLayers.top()?.id") === "overlay");
    assert.equal(g.G.drills().launch("taper"), true, "taper launched from the menu");
    const drill = g.G.drills().active(), begin = drill.begin;
    let seen = null;
    drill.begin = function () {
      const st = g.G.state;
      g.G.flyingStart.update(1 / 60);   // the countdown frame a phone runs inside race entry
      seen = { before: st, timeTrial: !!g.G.timeTrial, after: g.G.state, handover: g.G.flyingStart.active() };
      return begin.call(this);
    };
    const raced = await g.stepUntil(() => startBrief(g) && g.G.state === "race" && g.apex.drillState().staging === false, { maxSteps: 600 });
    assert.deepEqual(seen, { before: "count", timeTrial: true, after: "count", handover: false },
      "FlyingStart left the time-trial drill's countdown alone (no goRolling, no hand-over)");
    assert.ok(raced.ok, "the drill race started: " + JSON.stringify(g.apex.drillState()));
    assert.equal(drill.failed, false, "taper's begin() succeeded");
    assert.equal(g.apex.drillState().id, "taper", "and the drill is live");
  } finally { g.close(); }
});

// #9174 (Bryce: "I tap TRY IN THE CAR, the sheet closes and nothing starts"): a launch the registry REFUSES closed the
// sheet and did nothing: no drill, no message, the player on a bare title.
/** Open LEARN on Grip & Braking and post its lab's scenario message, as TRY IN THE CAR does. */
async function tryInTheCar(g, ev, before) {
  await openLearn(g, ev);
  ev('document.getElementById("learn-close").click()');
  await g.settleAsync(() => g.G.state === "menu" && ev("UiLayers.top()?.id") === "overlay");
  ev('document.getElementById("mb-learn").click()');
  await g.settleAsync(() => ev('document.getElementById("learn").hidden === false'));
  if (ev('document.getElementById("learn-lab").hidden === false')) ev('document.getElementById("learn-close").click()');
  ev('document.getElementById("learn-open-braking").click()');
  before();
  ev('dispatchEvent({ type: "message", origin: location.origin, source: document.getElementById("learn-lab").contentWindow, data: { type: "apex-learn-scenario", id: "grip" } })');
}

test("a refused drill launch reopens its lesson and says why, instead of a silent bare title", async () => {
  const { g, ev } = await boot();
  const net = g.G.netPlay, active = net.active;
  try {
    await tryInTheCar(g, ev, () => { net.active = () => true; });   // a real refusal: launch() never starts a drill mid-netplay
    // reopen() polls for the title on setTimeout, which the VM fires only by hand.
    const reopenedNow = () => ev('document.getElementById("learn").hidden === false && document.getElementById("learn-lab").getAttribute("src") === "learn/braking/index.html"');
    let reopened = false;
    for (let i = 0; i < 40 && !reopened; i++) {
      await g.settleAsync(() => true);
      g.flushTimers(true);
      await new Promise(r => setTimeout(r, 10));
      reopened = reopenedNow();
    }
    assert.equal(g.apex.drillState().active, false, "the refused drill did not start");
    assert.ok(reopened, "LEARN reopened on the Grip & Braking lesson (top=" + ev("UiLayers.top()?.id") + ")");
    assert.match(String(ev(`document.getElementById("announce-text")?.textContent || ""`)), /COULD NOT START THE DRILL — A MULTIPLAYER SESSION IS OPEN/, "the title said why");
  } finally { net.active = active; g.close(); }
});

test("a Thumb hold left over at the title is cleared, and TRY IN THE CAR starts the drill", async () => {
  const { g, ev } = await boot();
  try {
    // The Thumb drill's hold outlived it (no ThumbDrill live): every registry launch refused until a reload.
    await tryInTheCar(g, ev, () => ev("DrillRegistry.hold(true, () => false)"));   // a hold its host outlived
    const started = await g.settleAsync(() => !!g.G.drills().active());
    assert.ok(started, "the grip drill launched");
    assert.equal(g.G.drills().active().id, "grip");
    assert.equal(ev("DrillRegistry.thumbHostBusy()"), false, "the stale hold was released");
  } finally { g.close(); }
});

test("a drill still marked live at the title (its exit never reached end()) is cleared, and the next drill starts", async () => {
  const { g, ev } = await boot();
  const real = g.G.startRace;
  try {
    await tryInTheCar(g, ev, () => {
      g.G.startRace = () => Promise.resolve(false);   // a race that never came and never quit: current stays set
      assert.equal(g.G.drills().launch("lines"), true);
      g.G.startRace = real;
      assert.equal(g.G.drills().active().id, "lines", "the leftover drill");
    });
    const started = await g.settleAsync(() => g.G.drills().active()?.id === "grip");
    assert.ok(started, "the leftover was ended and the grip drill launched (active=" + g.G.drills().active()?.id + ")");
  } finally { g.G.startRace = real; g.close(); }
});

test("a partial LEARN bundle retries its missing script before exposing the directory", async () => {
  const { g, ev } = await boot();
  try {
    ev(`let gripRequests = 0;
      const append = document.head.appendChild.bind(document.head);
      document.head.appendChild = node => {
        if (/learn-drills\\/grip\\.js/.test(node.src || "") && ++gripRequests === 1) {
          queueMicrotask(() => node.onerror?.(new Error("fixture abort")));
          return node;
        }
        return append(node);
      };
      document.getElementById("mb-learn").click();`);
    assert.ok(await g.settleAsync(() => ev('gripRequests === 1 && !document.getElementById("mb-learn").getAttribute("aria-busy")')));
    assert.equal(ev('typeof LearnDoor'), "object", "the directory script did arrive");
    assert.ok(!(await g.settleAsync(() => ev('document.getElementById("learn")?.hidden === false'), 2)));
    await openLearn(g, ev);
    assert.equal(ev("gripRequests"), 2);
    assert.equal(ev('DrillRegistry.get("grip")?.id'), "grip");
  } finally { g.close(); }
});

// #12914 (Bryce, iPhone): Learn → Aero Lab → "Try it in the car: Aero Drill" did nothing. A refused launch reopened the
// same lesson ~100 ms later and its reason went to the race HUD's #announce, hidden under LEARN at the title, so the
// tap looked dead. These pin: every drill's link posts its scenario; the Aero link races the Monza Aero Drill; every
// failure to start shows on the sheet (#learn-notice); a title ranked above LEARN no longer drops the tap.

/** LEARN open on `lesson`, from the title (a drill's end may have reopened it on another). */
async function openLesson(g, ev, lesson) {
  await g.settleAsync(() => g.G.state === "menu" && ev("UiLayers.top()?.id") === "overlay");
  ev('document.getElementById("mb-learn").click()');
  assert.ok(await g.settleAsync(() => ev('typeof LearnDoor !== "undefined" && document.getElementById("learn")?.hidden === false')), "LEARN opened");
  if (ev('document.getElementById("learn-lab").hidden === false')) ev('document.getElementById("learn-close").click()');
  ev(`document.getElementById("learn-open-${lesson}").click()`);
  assert.equal(ev('document.getElementById("learn-lab").getAttribute("src")'), `learn/${lesson}/index.html`);
}

/** The lab's TRY IT IN THE CAR message, from the lesson frame, as learn/appearance.js posts it. */
const tap = (ev, id) => ev(`dispatchEvent({ type: "message", origin: location.origin, source: document.getElementById("learn-lab").contentWindow, data: { type: "apex-learn-scenario", id: ${JSON.stringify(id)} } })`);

const notice = (ev) => plain(ev('(n => n ? { text: n.textContent, hidden: n.hidden, inLearn: !!n.closest("#learn") } : null)(document.getElementById("learn-notice"))'));

/** Pump the VM until LEARN is back on `lesson` (reopen() polls for the title on setTimeout, which the VM fires by hand). */
async function reopened(g, ev, lesson) {
  const now = () => startBrief(g) && ev(`document.getElementById("learn").hidden === false && document.getElementById("learn-lab").getAttribute("src") === "learn/${lesson}/index.html"`);
  for (let i = 0; i < 40; i++) {
    if (now()) return true;
    await g.settleAsync(() => true);
    g.flushTimers(true);
    await new Promise(r => setTimeout(r, 10));
  }
  return now();
}

test("every registered drill's TRY IT IN THE CAR link posts its own scenario message", async () => {
  const { g, ev } = await boot();
  let ids;
  try {
    ev('document.getElementById("mb-learn").click()');
    assert.ok(await g.settleAsync(() => ev('typeof DrillRegistry !== "undefined" && DrillRegistry.ids().length > 0')));
    ids = plain(ev("DrillRegistry.ids()"));
  } finally { g.close(); }
  assert.equal(ids.indexOf("aero") >= 0 && ids.length >= 11, true, "the registry lists the drills: " + ids);
  for (const id of ids) {
    const dom = makeDom(), posts = [];
    const window = { frameElement: { id: "learn-lab" }, parent: { postMessage: (data, origin) => posts.push([data, origin]) },
      location: { origin: "https://apex.test" }, addEventListener() {} };
    const ctx = vm.createContext({ document: dom.document, window });
    vm.runInContext(read("learn/appearance.js") + "\nglobalThis.LearnAppearance = LearnAppearance;", ctx, { filename: join(ROOT, "learn/appearance.js") });
    const launch = ctx.LearnAppearance.drill(id, "Drill");
    assert.ok(launch, `${id}: the link is built inside the game's LEARN frame`);
    assert.equal(launch.hidden, false, `${id}: the link shows`);
    launch.click();   // a touch tap lands as a click on the button
    assert.deepEqual(plain(posts), [[{ type: "apex-learn-scenario", id }, "https://apex.test"]], `${id}: the tap posts its scenario`);
  }
});

test("Learn → Aero Lab → Try it in the car: Aero Drill races the Monza Aero Drill", async () => {
  const { g, ev } = await boot();
  try {
    await openLesson(g, ev, "aero");
    tap(ev, "aero");
    await g.settleAsync(() => g.G.state !== "menu" || g.apex.drillState().active);
    assert.equal(ev('document.getElementById("learn").hidden'), true, "LEARN closed for the drill");
    assert.equal(g.apex.drillState().id, "aero", "the registry launched the Aero Drill");
    const raced = await g.stepUntil(() => startBrief(g) && g.G.state === "race" && g.apex.drillState().staging === false, { maxSteps: 600 });
    assert.ok(raced.ok, "the drill race started: " + JSON.stringify(g.apex.drillState()));
    assert.equal(ev(`Tracks.LIST[${g.G.trackIdx}].id`), "monza", "at Monza");
    g.G.quitToMenu();
    assert.equal(g.apex.drillState().active, false);
    assert.ok(await reopened(g, ev, "aero"), "BACK TO LESSON reopens the Aero Lab");
    assert.equal(notice(ev).hidden, true, "a drill that ran leaves no failure notice");
  } finally { g.close(); }
});

test("a refused Aero Drill reopens the Aero Lab and says why on the LEARN sheet, not under it", async () => {
  const { g, ev } = await boot();
  try {
    await openLesson(g, ev, "aero");
    ev("DrillRegistry.hold(true, () => true)");   // a live Thumb drill host: launch() refuses
    tap(ev, "aero");
    assert.ok(await reopened(g, ev, "aero"), "the Aero Lab is back");
    assert.equal(g.apex.drillState().active, false, "no drill started");
    const n = notice(ev);
    assert.equal(n.inLearn, true, "the notice is on the LEARN sheet");
    assert.equal(n.hidden, false, "and shows");
    assert.equal(n.text, "COULD NOT START THE DRILL — ANOTHER DRILL IS STILL RUNNING");
    ev("DrillRegistry.hold(false)");
    ev('document.getElementById("learn-close").click()');
    assert.equal(notice(ev).hidden, true, "leaving the lesson clears it");
    ev('document.getElementById("learn-open-aero").click()');
    assert.equal(notice(ev).hidden, true, "and it is not shown again on a later visit");
  } finally { g.close(); }
});

test("a drill whose begin() cannot place the cars reopens its lesson with a notice", async () => {
  const { g, ev } = await boot();
  try {
    await openLesson(g, ev, "aero");
    const reg = g.G.drills(), launch = reg.launch;
    // The descriptor's begin() refusing (its cars could not be placed): what the host's begin() then records.
    reg.launch = (id, v) => {
      const ok = launch(id, v);
      if (ok) reg.active().begin = function () { this.staging = false; this.begun = true; this.failed = true; return false; };
      return ok;
    };
    tap(ev, "aero");
    const quit = await g.stepUntil(() => startBrief(g) && g.G.state === "menu" && !g.apex.drillState().active, { maxSteps: 600 });
    reg.launch = launch;
    assert.ok(quit.ok, "the failed start went back to the title");
    assert.ok(await reopened(g, ev, "aero"), "the Aero Lab is back (it reopened nothing before #12914)");
    assert.equal(notice(ev).text, "COULD NOT START THE DRILL — ITS CARS COULD NOT BE PLACED");
    assert.equal(ev("DrillRegistry.lastFailure()"), "COULD NOT START THE DRILL — ITS CARS COULD NOT BE PLACED");
  } finally { g.close(); }
});

test("a drill that did not load says so and keeps the lesson open", async () => {
  const { g, ev } = await boot();
  try {
    await openLesson(g, ev, "aero");
    tap(ev, "no-such-drill");
    await g.settleAsync(() => false, 5);
    assert.equal(ev('document.getElementById("learn").hidden'), false, "LEARN stayed open");
    assert.equal(notice(ev).text, "COULD NOT START THE DRILL — IT DID NOT LOAD. RELOAD THE GAME AND TRY AGAIN.");
    assert.equal(notice(ev).hidden, false);
  } finally { g.close(); }
});

test("a layer rank that puts the title above LEARN still starts the drill; a layer above the sheet says so", async () => {
  for (const [fake, starts] of [['document.getElementById("overlay")', true], ['({ id: "settings" })', false]]) {
    const { g, ev } = await boot();
    try {
      await openLesson(g, ev, "aero");
      ev(`globalThis.__realTop = UiLayers.top; UiLayers.top = () => ${fake};`);
      tap(ev, "aero");
      ev("UiLayers.top = globalThis.__realTop");
      if (starts) {   // the title beneath LEARN ranked first (a WebKit layer rank): still LEARN's tap
        await g.settleAsync(() => g.apex.drillState().active);
        assert.equal(g.apex.drillState().id, "aero", "the tap launched the drill");
      } else {
        await g.settleAsync(() => false, 5);
        assert.equal(g.apex.drillState().active, false, "nothing started under another screen");
        assert.equal(ev('document.getElementById("learn").hidden'), false, "LEARN stayed open");
        assert.equal(notice(ev).text, "COULD NOT START THE DRILL — ANOTHER SCREEN IS OPEN. TRY AGAIN.");
      }
    } finally { g.close(); }
  }
});
