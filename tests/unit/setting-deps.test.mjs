/* setting-deps.test.mjs — SettingDeps (js/ui/setting-deps.js), the one
 * dependency map that greys a setting another setting makes inert. Walks EVERY
 * rule: builds its targets in the shape index.html gives them, turns each
 * parent OFF, and asserts every dependent control is disabled with a reason
 * its aria-describedby reads; turns the parents back ON and asserts the
 * control is live again with its value kept. Also pins that each id exists in
 * the shell, and that an owner's own disable is never undone.
 * Run: node --test tests/unit/setting-deps.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const SRC = read("js/ui/setting-deps.js").replace(/^const SettingDeps\b/m, "var SettingDeps");
const SHELL = read("index.html");

// The parent a rule reads, as data: { id, want, off } — the values that make it live and inert.
const parentsOf = (rule) => (rule.parent && !rule.values && !rule.except
  ? [].concat(rule.parent).map((id) => ({ id, want: "on", off: "off" }))
  : [parentOf(rule)].filter(Boolean));
const parentOf = (rule) => {
  if (!rule.parent) return null;
  if (rule.values) return { id: rule.parent, want: rule.values[0], off: "__not-" + rule.values[0] };
  if (rule.except) return { id: rule.parent, want: "__not-" + rule.except[0], off: rule.except[0] };
  return { id: rule.parent, want: "on", off: "off" };
};
// A when() rule reads module state; each one names how the test turns it off and on.
const WHEN = {
  "steer-tilt-desktop": (h, on) => { h.mode.touch = on; },
  "steer-tilt": (h, on) => setParent(h, { id: "pm-steer", want: "tilt", off: "buttons" }, on),
  "steer-touch-desktop": (h, on) => { h.mode.touch = on; },
  "steer-touch": (h, on) => setParent(h, { id: "pm-steer", want: "touch", off: "buttons" }, on),
  "steer-touch-speed-desktop": (h, on) => { h.mode.touch = on; },
  "steer-touch-speed": (h, on) => setParent(h, { id: "pm-steer", want: "touch", off: "buttons" }, on),
  "steer-pad": (h, on) => { h.mode.pad = on; },
  "steer-pad-curve": (h, on) => { h.mode.pad = on; },
  "throttle-touch": (h, on) => setParent(h, { id: "pm-steer", want: "buttons", off: "touch" }, on),
  "touch-pedals": (h, on) => { h.mode.touch = on; },
  "line-off": (h, on) => { h.mode.line = on ? "full" : "off"; },
  "intro-motion": (h, on) => { h.mode.motion = on ? "on" : "reduce"; },
  "touch-dock": (h, on) => { h.mode.touch = on; },
  "panel-contrast": (h, on) => { h.d.documentElement.setAttribute("data-ui-contrast", on ? "normal" : "high"); },
  "turnchase-cam": (h, on) => { h.mode.cam = on ? "cockpit" : "chase"; },
  "cam-comfort": (h, on) => { h.mode.comfort = !on; },
  "comfort-switch": (h, on) => { h.mode.choice = on ? "auto" : "off"; },
  "pad-pedal-deadzone": (h, on) => { h.ctx.Input.physicalPadAvailable = () => on; },
};

function boot(extra = {}) {
  const dom = makeDom({ readyState: "complete" });
  const d = dom.document;
  d.getElementById = (id) => d.querySelector("#" + id);
  const el = (tag, id, parent = dom.body) => { const n = dom.makeElement(tag, id); parent.appendChild(n); return n; };
  const mode = { line: "full", motion: "on", touch: true, pad: false, phoneTilt: false, cam: "cockpit", scene: "photo", comfort: false, choice: "auto" };
  const ctx = vm.createContext({
    document: d, setTimeout, Log: { info() {}, warn() {} },
    DrivingLine: { mode: () => mode.line }, TitleFx: { mode: () => mode.motion, choice: () => mode.choice }, CamComfort: { active: () => mode.comfort },
    Input: { touchDrivingControls: () => mode.touch, physicalPadAvailable: () => mode.pad, phoneTiltAvailable: () => mode.phoneTilt },
    GameStore: { store: { get: (k, fallback) => (k === "homeScene" ? mode.scene : k === "camMode" ? 0 : fallback) } },
    CamModes: { CAM_MODES: [{ id: "cockpit" }], fromSaved: value => value },
    ...extra,
  });
  // turnchase-cam OFF flips the mode id at the stored camMode index.
  Object.defineProperty(ctx.CamModes.CAM_MODES[0], "id", { get: () => mode.cam, enumerable: true });
  vm.runInContext(SRC, ctx);
  return { dom, d, el, ctx, mode, Deps: ctx.SettingDeps };
}

// A target in the shape the shell gives it: a SettingRow, a labelled range, a
// toggle button, or a <details> section holding controls.
function shellShape(id) {
  const tag = (SHELL.match(new RegExp(`<(\\w+)[^>]*\\bid="${id}"`)) || [])[1];
  const row = new RegExp(`id="${id}"[^>]*class="set-row`).test(SHELL);
  return row ? "row" : tag;
}

function buildTarget(h, id) {
  const shape = shellShape(id);
  if (shape === "row") {
    const row = h.el("div", id); row.classList.add("set-row");
    const lab = h.el("span", id + "-label", row); lab.classList.add("tune-label"); lab.textContent = "LABEL";
    const wrap = h.el("div", null, row);
    const sel = h.el("select", id + "-sel", wrap); sel.value = "kept";
    return [sel];
  }
  if (shape === "input") {
    const lab = h.el("label"); lab.classList.add("tune-row");
    const name = h.el("span", null, lab); name.classList.add("tune-label");
    const input = h.el("input", id, lab); input.type = "range"; input.value = "7";
    return [input];
  }
  if (shape === "details") {
    const det = h.el("details", id);
    h.el("summary", null, det);
    const a = h.el("input", id + "-a", det); a.value = "3";
    const b = h.el("button", id + "-b", det);
    return [a, b];
  }
  if (!shape) { // runtime-built: a labelled range (sliders) or a checkbox row
    const lab = h.el("label"); lab.classList.add("tune-row");
    const name = h.el("span", null, lab); name.classList.add("tune-label");
    const input = h.el("input", id, lab); input.value = "4";
    return [input];
  }
  const btn = h.el(shape, id); return [btn];
}

function setParent(h, p, on) {
  let el = h.d.getElementById(p.id) || null;
  if (p.id.startsWith("as-l-")) {
    if (!el) el = h.el("button", p.id);
    el.setAttribute("aria-pressed", on ? "true" : "false");
    return;
  }
  let sel = h.d.getElementById(p.id + "-sel");
  if (!sel) { const row = h.el("div", p.id); row.classList.add("set-row"); sel = h.el("select", p.id + "-sel", row); }
  // OFF = a value no rule accepts; ON = the value(s) the rule asks for.
  sel.value = on ? p.want : p.off;
}

test("every rule target and parent id exists in the shell", () => {
  const h = boot();
  for (const rule of h.Deps.RULES) {
    for (const id of rule.runtime ? [] : rule.ids) assert.match(SHELL, new RegExp(`id="${id}"`), `${rule.key}: target #${id} missing from index.html`);
    const ps = parentsOf(rule);
    for (const p of ps) if (!/^pm-(metrics|xr-mode)$/.test(p.id)) assert.match(SHELL, new RegExp(`id="${p.id}"`), `${rule.key}: parent #${p.id} missing`);
    if (!ps.length) assert.equal(typeof WHEN[rule.key], "function", `${rule.key}: a when() rule needs a WHEN entry in this test`);
    assert.ok(rule.reason && rule.reason.length <= 28, `${rule.key}: reason must fit a one-line label (≤ 28 chars)`);
  }
});

test("each parent OFF greys every dependent with a described reason; ON restores it", () => {
  for (const rule of boot().Deps.RULES) {
    const h = boot();
    const live = rule.ids.flatMap((id) => buildTarget(h, id));
    const before = live.map((c) => c.value);
    const parents = parentsOf(rule);
    for (const p of parents) setParent(h, p, false);
    if (WHEN[rule.key]) WHEN[rule.key](h, false);
    h.Deps.refresh();
    for (const c of live) {
      assert.equal(c.disabled, true, `${rule.key}: #${c.id} not disabled with its parent off`);
      assert.equal(c.getAttribute("aria-disabled"), "true", `${rule.key}: #${c.id} aria-disabled`);
      const ids = (c.getAttribute("aria-describedby") || "").split(" ");
      const reason = ids.map((x) => h.d.getElementById(x)).find((r) => r && r.textContent === rule.reason);
      assert.ok(reason, `${rule.key}: #${c.id} has no aria-describedby reason "${rule.reason}"`);
      assert.equal(reason.hidden, false, `${rule.key}: reason hidden`);
    }
    for (const p of parents) setParent(h, p, true);
    if (WHEN[rule.key]) WHEN[rule.key](h, true);
    h.Deps.refresh();
    live.forEach((c, i) => {
      assert.equal(c.disabled, false, `${rule.key}: #${c.id} still disabled with its parent on`);
      assert.equal(c.getAttribute("aria-disabled"), null);
      assert.equal(c.value, before[i], `${rule.key}: #${c.id} lost its value`);
      assert.ok(!(c.getAttribute("aria-describedby") || "").includes("-dep"), `${rule.key}: stale reason reference`);
    });
  }
});

test("runtime pedal sliders refresh with the physical gamepad connection", () => {
  let present = false;
  const handlers = new Map(), refreshes = [];
  const h = boot({
    window: { addEventListener: (type, fn) => handlers.set(type, fn) },
    Input: { padPresent: () => present },
    setTimeout: fn => refreshes.push(fn),
  });
  const [gas] = buildTarget(h, "pm-padgasdz"), [brake] = buildTarget(h, "pm-padbrakedz");
  h.Deps.refresh();
  assert.deepEqual([gas.disabled, brake.disabled], [true, true]);
  for (const [event, plugged] of [["gamepadconnected", true], ["gamepaddisconnected", false]]) {
    present = plugged;
    handlers.get(event)();
    refreshes.shift()();
    assert.deepEqual([gas.disabled, brake.disabled], [!plugged, !plugged]);
  }
});

test("an owner's own disable survives a dependency turning back on", () => {
  const h = boot();
  const [sel] = buildTarget(h, "pm-linecolor");
  sel.disabled = true; // the owner locked it for its own reason
  h.mode.line = "off"; h.Deps.refresh();
  h.mode.line = "full"; h.Deps.refresh();
  assert.equal(sel.disabled, true, "SettingDeps re-enabled a control it did not disable");
});

test("a parent missing from the DOM greys nothing (lazy panels)", () => {
  const h = boot();
  const [input] = buildTarget(h, "pm-tiltcurve");
  h.Deps.refresh();
  assert.equal(input.disabled, false);
});

test("two rules on one control: lifting one keeps the other's grey (PANEL OPACITY: HUD OFF + HIGH CONTRAST)", () => {
  const h = boot();
  const [input] = buildTarget(h, "pm-panelopacity");
  setParent(h, { id: "pm-hidehud", want: "on", off: "off" }, false);
  h.d.documentElement.setAttribute("data-ui-contrast", "high");
  h.Deps.refresh();
  assert.equal(input.disabled, true);
  setParent(h, { id: "pm-hidehud", want: "on", off: "off" }, true); // HUD back on; contrast still high
  h.Deps.refresh();
  assert.equal(input.disabled, true, "HUD ON re-enabled a control HIGH CONTRAST still overrides");
  const reason = h.d.getElementById(input.getAttribute("aria-describedby"));
  assert.equal(reason && reason.textContent, "Solid under HIGH CONTRAST");
  h.d.documentElement.setAttribute("data-ui-contrast", "normal");
  h.Deps.refresh();
  assert.equal(input.disabled, false);
});

test("a list of parents greys when ANY is off (ENGINE TONE: SOUND row and master button)", () => {
  const h = boot();
  const [a] = buildTarget(h, "as-engine-details");
  setParent(h, { id: "as-sound", want: "on", off: "off" }, true);
  setParent(h, { id: "soundbtn", want: "on", off: "off" }, false);
  h.Deps.refresh();
  assert.equal(a.disabled, true, "master sound off must grey the engine fold");
  setParent(h, { id: "soundbtn", want: "on", off: "off" }, true);
  h.Deps.refresh();
  assert.equal(a.disabled, false);
});

/* EXPLAIN: controls their OWNER greys. SettingDeps never disables these; while
   the owner has one disabled it shows why (or links the owner's status line). */
const TREE = (() => {
  const out = [read("index.html")];
  const walk = (d) => {
    for (const e of fs.readdirSync(new URL("../../" + d, import.meta.url), { withFileTypes: true })) {
      if (e.isDirectory()) walk(d + "/" + e.name); else if (e.name.endsWith(".js")) out.push(read(d + "/" + e.name));
    }
  };
  walk("js");
  return out.join("\n");
})();

test("every EXPLAIN id is a real control id somewhere in the shell or js/", () => {
  for (const rule of boot().Deps.EXPLAIN) {
    for (const id of rule.ids || []) {
      assert.ok(TREE.includes(`"${id}"`) || TREE.includes(`id="${id}"`) || TREE.includes(`'${id}'`),
        `${rule.key}: #${id} appears nowhere in index.html or js/`);
    }
    if (typeof rule.why === "string") assert.ok(rule.why.length <= 28, `${rule.key}: reason too long for one line`);
  }
});

test("#15662: locked settings explain the current event", () => {
  const h = boot(), title = h.el("h2", "dlg-racesettings");
  const [control] = buildTarget(h, "rs-laps");
  control.disabled = true;
  for (const label of ["EVENING RUN", "WEEKLY CUP", ""]) {
    title.dataset.eventName = label;
    h.Deps.refresh();
    assert.equal(h.d.getElementById(control.getAttribute("aria-describedby")).textContent, "Set by " + (label || "DAILY CHALLENGE"));
  }
});

test("an owner-greyed control shows its reason (or links the owner's status) and drops it when re-enabled", () => {
  for (const rule of boot().Deps.EXPLAIN) {
    for (const id of rule.ids || []) {
      const h = boot();
      if (rule.link) h.el("p", rule.link).textContent = "owner status";
      const [c] = buildTarget(h, id);
      c.disabled = true; // the owner greyed it
      h.Deps.refresh();
      const ids = (c.getAttribute("aria-describedby") || "").split(" ").filter(Boolean);
      const texts = ids.map((x) => h.d.getElementById(x)).filter((r) => r && !r.hidden && r.textContent);
      assert.ok(texts.length, `${rule.key}: #${id} greyed by its owner has no visible described reason`);
      assert.equal(c.disabled, true, `${rule.key}: SettingDeps must not change an owner's disable`);
      c.disabled = false;
      h.Deps.refresh();
      const left = (c.getAttribute("aria-describedby") || "").split(" ").filter(Boolean)
        .map((x) => h.d.getElementById(x)).filter((r) => r && !r.hidden && r.textContent && r.textContent !== "owner status");
      assert.equal(left.length, 0, `${rule.key}: #${id} live again but still described by a reason`);
      assert.ok(!(c.getAttribute("aria-describedby") || "").includes(rule.link || "\u0000"), `${rule.key}: #${id} still linked to the status line`);
    }
  }
});

test("#15651: a race-only control greyed in the menu says how to reach it", () => {
  for (const id of ["pm-hidehud", "pm-lighting", "pm-camtune", "pm-flyby"]) {
    const h = boot(), [b] = buildTarget(h, id);
    b.disabled = true;
    h.Deps.refresh();
    const why = (b.getAttribute("aria-describedby") || "").split(" ").map((x) => h.d.getElementById(x)).filter((r) => r && !r.hidden).map((r) => r.textContent);
    assert.deepEqual(why, ["Start a race first"], id);
  }
});

test("Spotify shares one account hint and follows saved state while a client ID is being edited", () => {
  const h = boot(), wrap = h.el("details", "as-sp-wrap"), input = h.el("input", "as-sp-id", wrap);
  const group = h.el("div", "", wrap);
  group.className = "opt-row";
  const connect = h.el("button", "as-sp-connect", group), disconnect = h.el("button", "as-sp-disconnect", group);
  const play = h.el("button", "as-sp-play", wrap);
  play.disabled = true;
  const status = h.el("p", "as-sp-status", wrap);
  status.textContent = "Spotify status";
  const check = (state, typed, canConnect, canDisconnect, hint) => {
    wrap.dataset.spState = state;
    input.value = typed;
    connect.disabled = !canConnect;
    disconnect.disabled = !canDisconnect;
    h.Deps.refresh();
    const lines = [...wrap.querySelectorAll("[data-dep-reason]")].filter(n => !n.hidden);
    assert.deepEqual(lines.map(n => n.textContent), state === "configured" ? [hint, "CONNECT Spotify first"] : [hint], state);
    for (const [button, enabled] of [[connect, canConnect], [disconnect, canDisconnect]]) {
      assert.equal(button.disabled, !enabled);
      assert.equal(button.getAttribute("aria-describedby") || "", enabled ? "" : lines[0].id);
    }
    if (play.disabled) assert.ok(play.getAttribute("aria-describedby").split(" ").includes(status.id));
  };
  check("off", "", false, false, "Save a CLIENT ID first");
  check("off", "typed", false, false, "Save a CLIENT ID first");
  check("configured", "saved", true, false, "Not connected");
  check("connecting", "saved", false, false, "Connecting…");
  play.disabled = false;
  check("connected", "", false, true, "Already connected");
  assert.ok(!play.getAttribute("aria-describedby"));
  h.ctx.Native = { isNative: () => true };
  check("off", "", false, false, "Use the web version");
});

test("an owner-hidden control takes its reason line with it (#15718: TRACK DESIGNER modes)", () => {
  const h = boot();
  const box = h.el("div");
  const row = h.el("div", null, box); row.classList.add("td-row");
  const btns = ["td-spanw-dn", "td-spanw-up"].map((id) => h.el("button", id, row));
  for (const b of btns) b.setAttribute("aria-disabled", "true");
  const shown = () => box.children.filter((n) => n.getAttribute("data-dep-reason") === "line" && !n.hidden).map((n) => n.textContent);
  h.Deps.refresh();
  assert.deepEqual(shown(), ["Select a RANGE of points"], "EDIT with no range");
  for (const mode of ["DRAW", "TEST"]) {
    row.hidden = true;
    h.Deps.refresh();
    assert.deepEqual(shown(), [], mode);
    assert.ok(btns.every((b) => !b.getAttribute("aria-describedby")), mode + ": no stale ARIA link");
    row.hidden = false;
    h.Deps.refresh();
    assert.deepEqual(shown(), ["Select a RANGE of points"], "back to EDIT");
  }
});

test("EXPLAIN never speaks for a control SettingDeps greyed itself", () => {
  const h = boot();
  // pm-smooth: a steer-tilt row (TILT RANGE / pm-tiltdeg left the rule with #2883's jump).
  const [input] = buildTarget(h, "pm-smooth");
  setParent(h, { id: "pm-steer", want: "tilt", off: "buttons" }, false);
  h.Deps.refresh();
  const reasons = (input.getAttribute("aria-describedby") || "").split(" ").filter(Boolean);
  assert.deepEqual(reasons, ["pm-smooth-dep"]);
});

test("a paired phone's tilt enables the game's tilt sliders without changing its local steering mode", () => {
  const h = boot();
  const sliders = ["pm-tiltsimple", "pm-smooth", "pm-tiltcurve"].flatMap(id => buildTarget(h, id));
  WHEN["steer-tilt"](h, false);
  for (const phoneTilt of [false, true, false]) {
    h.mode.phoneTilt = phoneTilt;
    h.Deps.refresh();
    assert.ok(sliders.every(slider => slider.disabled === !phoneTilt && slider.value === "7"));
    assert.equal(h.d.getElementById("pm-steer-sel").value, "buttons");
  }
});

test("stable dependencies and owner explanations make no metadata or reason writes", () => {
  const h = boot();
  const [tilt] = buildTarget(h, "pm-tiltcurve"), [gears] = buildTarget(h, "pm-gears");
  const p = { id: "pm-steer", want: "tilt", off: "buttons" };
  setParent(h, p, false); gears.disabled = true;
  h.Deps.refresh();
  let writes = 0;
  const observe = (el) => {
    const set = el.setAttribute, remove = el.removeAttribute;
    el.setAttribute = (k, v) => { writes++; set(k, v); };
    el.removeAttribute = (k) => { writes++; remove(k); };
    for (const k of ["hidden", "disabled", "textContent"]) {
      let value = el[k];
      Object.defineProperty(el, k, { get: () => value, set: (v) => { writes++; value = v; } });
    }
    el.children.forEach(observe);
  };
  observe(h.dom.body);
  for (let i = 0; i < 5; i++) h.Deps.refresh();
  assert.equal(writes, 0, "unchanged dependency reasons, owner explanations and aria-describedby remain untouched");
  setParent(h, p, true); gears.disabled = false; h.Deps.refresh();
  assert.equal(tilt.disabled, false);
  assert.equal(h.d.getElementById("pm-tiltcurve-dep").hidden, true);
  assert.equal(h.d.getElementById("pm-tiltcurve-dep").textContent, "");
  assert.equal(gears.getAttribute("aria-describedby"), null);
  assert.equal(h.d.getElementById("pm-gears-why").hidden, true);
  assert.ok(writes > 0, "real changes still update controls, reasons and descriptions");
});

test("disabled observer preserves dynamic owner explanations when disabled remains unchanged", () => {
  const timers = [], observers = [];
  const h = boot({
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    MutationObserver: class { constructor(fn) { this.fn = fn; observers.push(this); } observe() {} },
  });
  const card = h.el("button", "cs-team-card"), observer = observers[0];
  const description = () => (card.getAttribute("aria-describedby") || "").split(" ")
    .map((id) => h.d.getElementById(id)?.textContent || "").join(" ");
  card.setAttribute("disabled", ""); card.disabled = true; card.title = "Fixed by your career";
  h.Deps.refresh();
  assert.equal(description(), "Fixed by your career");
  // The owner changes its reason while remaining disabled. A same-value
  // reflected write is still its invalidation signal, so it must be followed.
  card.title = "Fixed while in a race"; card.disabled = true;
  observer.fn([{ target: card, attributeName: "disabled", oldValue: "" }]);
  assert.equal(timers.length, 1, "an unchanged disabled value still schedules owner explanation refresh");
  timers.shift()();
  assert.equal(description(), "Fixed while in a race");
  card.removeAttribute("disabled"); card.disabled = false;
  observer.fn([{ target: card, attributeName: "disabled", oldValue: "" }]);
  assert.equal(timers.length, 1, "a real owner transition still refreshes");
  timers.shift()();
  assert.equal(card.getAttribute("aria-describedby"), null);
  h.dom.dispatch(card, { type: "input", bubbles: true });
  assert.equal(timers.length, 1, "normal settings interaction keeps its deferred refresh");
});

// A refresh runs after EVERY input event anywhere (capture listener), so a pass
// that changes nothing must write nothing: each redundant write is a DOM
// mutation record that wakes AriaState and ScrollFade (B·H30 G3, a colour-picker
// drag in the garage paid for ~20 reason spans and ~30 describedby rewrites a step).
test("a refresh that changes nothing writes nothing to the DOM", () => {
  for (const rule of boot().Deps.RULES) {
    const h = boot();
    const live = rule.ids.flatMap((id) => buildTarget(h, id));
    for (const p of parentsOf(rule)) setParent(h, p, false);
    if (WHEN[rule.key]) WHEN[rule.key](h, false);
    h.Deps.refresh();
    const writes = [];
    const walk = (n) => {
      if (n.nodeType !== 1) return;
      const set = n.setAttribute, rm = n.removeAttribute;
      n.setAttribute = (k, v) => { writes.push(`${n.id || n.tagName} setAttribute ${k}`); return set(k, v); };
      n.removeAttribute = (k) => { if (n.hasAttribute(k)) writes.push(`${n.id || n.tagName} removeAttribute ${k}`); return rm(k); };
      for (const prop of ["textContent", "hidden", "disabled"]) {
        let v = n[prop];
        Object.defineProperty(n, prop, { configurable: true, enumerable: true, get: () => v, set: (x) => { writes.push(`${n.id || n.tagName} ${prop}=${x}`); v = x; } });
      }
      n.children.forEach(walk);
    };
    walk(h.dom.body);
    h.Deps.refresh();
    assert.deepEqual(writes, [], `${rule.key}: an idempotent refresh wrote ${writes.length} times: ${writes.slice(0, 4).join("; ")}`);
    assert.ok(live.length > 0);
  }
});

test("hardware controls enable stick tuning and manual throttle with a saved touch steering preference", () => {
  const h = boot();
  const [steer] = buildTarget(h, "pm-steer");
  const [drag] = buildTarget(h, "pm-touchrange");
  const [deadzone] = buildTarget(h, "pm-paddz");
  const [throttle] = buildTarget(h, "pm-throttlemode");
  steer.value = "touch";
  h.Deps.refresh();
  assert.deepEqual([steer, drag, deadzone, throttle].map(c => c.disabled), [false, false, true, true]);
  h.mode.touch = false; h.mode.pad = true;
  h.Deps.refresh();
  assert.deepEqual([steer, drag, deadzone, throttle].map(c => c.disabled), [true, true, false, false]);
  h.mode.touch = true; h.mode.pad = false;
  h.Deps.refresh();
  assert.deepEqual([steer, drag, deadzone, throttle].map(c => c.disabled), [false, false, true, true]);
  assert.equal(steer.value, "touch");
});

// #11305 H3: once Settings has opened, the document listeners hear every tap
// (race HUD, garage). While every screen holding a target is hidden, a tap or
// an owner's disable outside an open screen schedules nothing; a screen
// opening refreshes once.
test("a tap outside every open screen schedules no refresh; opening a screen does", () => {
  const timers = [], observers = [];
  const h = boot({
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    MutationObserver: class { constructor(fn) { this.fn = fn; this.on = []; observers.push(this); } observe(el) { this.on.push(el); } },
  });
  const screen = h.el("dialog", "pmsettings"); screen.classList.add("screen"); screen.hidden = true;
  buildTarget(h, "pm-gears");
  screen.appendChild(h.d.getElementById("pm-gears"));
  h.Deps.refresh();
  const hud = h.el("button", "hud-pause");
  h.dom.dispatch(hud, { type: "click", bubbles: true });
  h.dom.dispatch(hud, { type: "input", bubbles: true });
  observers[0].fn([{ target: hud, attributeName: "disabled" }]);
  assert.equal(timers.length, 0, "a race-HUD tap or disable schedules no refresh while Settings is hidden");
  screen.hidden = false;
  h.dom.dispatch(hud, { type: "click", bubbles: true });
  assert.equal(timers.length, 1, "with a target's screen open every tap refreshes, as before");
  timers.shift()(); screen.hidden = true;
  // The screen observer is wired at init, before this screen existed in the test DOM:
  // its callback alone decides, so feed it the open record.
  const opened = observers[1];
  assert.ok(opened, "a second observer watches each screen's hidden attribute");
  opened.fn([{ target: screen, attributeName: "hidden" }]);
  assert.equal(timers.length, 0, "a screen closing schedules nothing");
  screen.hidden = false;
  opened.fn([{ target: screen, attributeName: "hidden" }]);
  assert.equal(timers.length, 1, "a screen opening refreshes once");
});

test("a control built since the last refresh inside an open screen still refreshes", () => {
  const timers = [];
  const h = boot({ setTimeout: (fn) => { timers.push(fn); return timers.length; } });
  const shut = h.el("dialog", "pausemenu"); shut.classList.add("screen"); shut.hidden = true;
  h.el("button", "pm-restart", shut);
  h.Deps.refresh();
  const open = h.el("div", "photo-studio"); open.classList.add("screen");
  const fresh = h.el("button", "ps-save", open);
  h.dom.dispatch(fresh, { type: "click", bubbles: true });
  assert.equal(timers.length, 1, "a lazy panel's first tap is not gated");
});

test("the [disabled] observer watches host screens, never documentElement, and still refreshes off-#pmsettings rules (#11854 U2)", () => {
  const timers = [], observers = [];
  const h = boot({
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    MutationObserver: class { constructor(fn) { this.fn = fn; this.on = []; observers.push(this); } observe(el, opts) { this.on.push({ el, opts }); } },
  });
  const targets = () => observers.flatMap((o) => o.on.map((x) => x.el));
  assert.ok(observers.length >= 1, "an observer exists");
  for (const el of targets()) assert.notEqual(el, h.d.documentElement, "no observe() on documentElement");
  // A dep rule whose target lives on a screen that is not #pmsettings, mounted after init.
  const rule = h.Deps.RULES.find((r) => r.parent && !r.values && !r.except && !r.when && r.ids.length);
  assert.ok(rule, "a parent-driven rule exists");
  const screen = h.el("div", "pmother"); screen.classList.add("screen");
  for (const id of rule.ids) for (const n of buildTarget(h, id)) screen.appendChild(n.closest?.("label, .set-row, details") || n);
  const parent = [].concat(rule.parent)[0];
  setParent(h, { id: parent, want: "on", off: "off" }, true);
  h.Deps.refresh();
  const disabledObs = observers[0];
  assert.ok(disabledObs.on.some((x) => x.el === screen && x.opts.subtree), "a host screen mounted after init is observed on refresh");
  for (const el of targets()) assert.notEqual(el, h.d.documentElement, "still no documentElement after refresh");
  // The source toggles disabled: the record on the observed screen schedules a refresh.
  const src = h.d.getElementById(parent + "-sel") || h.d.getElementById(parent);
  screen.appendChild(src.closest?.(".set-row") || src);
  src.setAttribute("disabled", "");
  timers.length = 0;
  disabledObs.fn([{ target: src, attributeName: "disabled" }]);
  assert.equal(timers.length, 1, "a disabled toggle on a non-#pmsettings screen refreshes");
});

test("Spotify connecting clears the old disabled reason when Play becomes available", () => {
  const { el, d, Deps } = boot();
  const wrap = el("details", "as-sp-wrap");
  el("input", "as-sp-id", wrap).value = "example";
  const play = el("button", "as-sp-play", wrap);
  wrap.dataset.spState = "configured";
  play.disabled = true;
  Deps.refresh();
  const reason = d.getElementById(play.getAttribute("aria-describedby"));
  assert.equal(reason.textContent, "CONNECT Spotify first");
  wrap.dataset.spState = "connected";
  play.disabled = false;
  Deps.refresh();
  assert.equal(reason.hidden, true);
  assert.equal(play.hasAttribute("aria-describedby"), false);
});

test("#14957: UPSCALE greys at every RES_MODES entry with render scale 1.0", () => {
  const RES_MODES = [
    { id: "auto" }, { id: "low", v: 0.5 }, { id: "med", v: 0.75 }, { id: "high", v: 1 }, { id: "max", v: 1 },
  ];
  const full = RES_MODES.filter((m) => m.v >= 1).map((m) => m.id);
  const h = boot();
  buildTarget(h, "pm-upscale");
  buildTarget(h, "pm-res");
  for (const m of RES_MODES) {
    setParent(h, { id: "pm-res", want: m.id, off: "__not-" + m.id }, true);
    h.Deps.refresh();
    const sel = h.d.getElementById("pm-upscale-sel");
    assert.equal(sel.disabled, full.includes(m.id), "pm-upscale at res " + m.id);
    if (full.includes(m.id)) assert.equal(h.d.getElementById("pm-upscale-dep").textContent, "Needs RESOLUTION below HIGH");
  }
});

test("#14957: desktop tilt and touch rows say Phone or tablet only", () => {
  const h = boot();
  h.mode.touch = false;
  const rows = ["pm-tiltsimple", "pm-touchrange"].flatMap((id) => buildTarget(h, id));
  h.Deps.refresh();
  for (const input of rows) {
    assert.equal(input.disabled, true);
    const reason = h.d.getElementById(input.id + "-dep");
    assert.equal(reason.textContent, "Phone or tablet only");
  }
});

test("#15421: a paired phone's tilt enables the tilt sliders on a desktop host; phone TOUCH or no phone greys them", () => {
  const h = boot();
  h.mode.touch = false;
  const tilt = ["pm-tiltsimple", "pm-smooth", "pm-tiltcurve"].flatMap((id) => buildTarget(h, id));
  const touch = ["pm-touchrange", "pm-dragsmooth", "pm-touchcurve"].flatMap((id) => buildTarget(h, id));
  WHEN["steer-tilt"](h, false);
  const greyed = (input, off) => {
    const reason = h.d.getElementById(input.id + "-dep");
    assert.equal(input.disabled, off, input.id);
    assert.equal(input.getAttribute("aria-disabled"), off ? "true" : null, input.id);
    assert.equal((input.getAttribute("aria-describedby") || "").includes(input.id + "-dep"), off, input.id);
    assert.equal(off ? reason.textContent : reason.hidden, off ? "Phone or tablet only" : true, input.id);
    assert.equal(input.value, "7", input.id);
  };
  for (const phoneTilt of [false, true, false]) {
    h.mode.phoneTilt = phoneTilt;
    h.Deps.refresh();
    for (const input of tilt) greyed(input, !phoneTilt);
    for (const input of touch) greyed(input, true);
    assert.equal(h.d.getElementById("pm-steer-sel").value, "buttons");
  }
});

// The real js/input/input.js on a desktop host (no touch, a fine pointer).
function bootDesktopInput(opts) {
  const sb = {
    document: { addEventListener() {}, getElementById: () => null, body: { classList: { add() {}, remove() {} } }, hidden: false },
    navigator: {}, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    performance: { now: () => 0 }, Log: { info() {}, warn() {} }, setTimeout: () => 0,
    addEventListener() {}, removeEventListener() {},
    Math, Object, Array, JSON, Map, Set,
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of ["js/core/mat4.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/controller-profiles.js", "js/input/input.js"]) {
    loadJs(ctx, f);
  }
  const Input = vm.runInContext("Input", ctx);
  const canvas = {
    addEventListener() {}, style: {}, classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, getAttribute: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
  };
  Input.init(canvas, opts);
  assert.equal(Input.touchDrivingControls(), false);
  return Input;
}

test("#14957: THROTTLE LATCH maps keyboard gas to TOGGLE holdMode", () => {
  const Input = bootDesktopInput();
  Input.setThrottleLatch(true);
  assert.equal(Input.getHoldMode().throttle, "toggle");
  Input.setThrottleLatch(false);
  assert.equal(Input.getHoldMode().throttle, "hold");
});

test("#15421: real phone samples on a desktop host: a level phone and Pause keep the tilt sliders live; a stick or a disconnect greys them", () => {
  const h = boot();
  const Input = h.ctx.Input = bootDesktopInput({ onPhoneTiltChange: () => h.Deps.refresh() });
  const tilt = ["pm-tiltsimple", "pm-smooth", "pm-tiltcurve"].flatMap((id) => buildTarget(h, id));
  WHEN["steer-tilt"](h, false);
  h.Deps.refresh();
  let seq = 0;
  const send = (s) => Input.remoteSample({ source: "phone", thr: 0, brk: 0, held: 0, seq: ++seq, ...s });
  // No refresh here: each change must reach the rows through onPhoneTiltChange, as on the page.
  const expectLive = (live, step) => {
    for (const input of tilt) {
      assert.equal(input.disabled, !live, `${step}: ${input.id}`);
      assert.equal(input.value, "7", `${step}: ${input.id}`);
    }
    assert.equal(h.d.getElementById("pm-steer-sel").value, "buttons", step);
  };
  expectLive(false, "no phone");
  send({ roll: 0 });
  expectLive(true, "level phone");
  send({ roll: 0, driveFenced: true });
  h.Deps.refresh();   // Pause > Settings opens on fenced samples
  expectLive(true, "level phone under Pause");
  send({ steer: 0.4, driveFenced: true });
  expectLive(false, "phone stick");
  send({ roll: 0 });
  expectLive(true, "tilt again");
  Input.remoteLost();
  expectLive(false, "disconnected");
});

test("#16099: STICK CURVE is live while a paired phone steers by TOUCH, and greyed for a tilting phone, a pedals-only phone or none", () => {
  const h = boot();
  const Input = h.ctx.Input = bootDesktopInput({ onPhoneTiltChange: () => h.Deps.refresh() });
  const [curve] = buildTarget(h, "pm-padcurve");
  h.Deps.refresh();
  let seq = 0;
  const send = (s, source = "phone") => Input.remoteSample({ source, thr: 0, brk: 0, held: 0, seq: ++seq, ...s });
  // No refresh here: connect, leave and a mode change must each reach the row by themselves.
  const expectLive = (live, step) => { assert.equal(curve.disabled, !live, step); assert.equal(curve.value, "7", step); };
  expectLive(false, "no phone");
  send({ steer: 0 });
  expectLive(true, "touch phone connects, strip centred");
  send({ steer: 0.4, driveFenced: true });
  h.Deps.refresh();   // Pause > Settings opens on fenced samples
  expectLive(true, "touch phone under Pause");
  send({ roll: 5 });
  expectLive(false, "switched to tilt");
  send({ steer: 0.4 });
  expectLive(true, "back to touch");
  send({ thr: 1 });
  expectLive(false, "pedals only");
  send({ steer: 0.4 });
  Input.remoteLost("phone");
  expectLive(false, "phone left");
  send({ steer: 0.4 }, "xr");
  expectLive(false, "an XR stick is not a phone");
});

test("#14019: a career-locked driver row gets ONE seat reason line, and GEARS names every way to drive MANUAL", () => {
  const h = boot(), wrap = h.el("div", "cs-wrap"), row = h.el("div", "cs-driver", wrap);
  row.className = "chip-row";
  const chips = [0, 1].map(() => { const b = h.el("button", "", row); b.disabled = true; b.title = "Your seat is fixed by your active career contract"; return b; });
  // mini-dom has no descendant combinator: answer the rule's one selector by hand.
  const qsa = h.d.querySelectorAll.bind(h.d);
  h.d.querySelectorAll = (sel) => (sel === "#cs-driver button" ? row.querySelectorAll("button") : qsa(sel));
  h.Deps.refresh();
  const lines = [...wrap.querySelectorAll("[data-dep-reason]")].filter((n) => !n.hidden);
  assert.deepEqual(lines.map((n) => n.textContent), ["Seat fixed by your career"], "one reason line per row, not one per chip");
  for (const b of chips) assert.equal(b.getAttribute("aria-describedby"), lines[0].id);
  const gears = h.Deps.EXPLAIN.find((r) => r.key === "why-gears");
  assert.equal(gears.why, "Needs tilt, keyboard or pad");
});

// Values written out here: the walk above derives ON/OFF from the rule, so a
// swapped values/except would flip the rule and its expectation together.
test("PREDICTIVE CUE and TITLE ART rules grey on the right values", () => {
  for (const [target, parent, live, inert] of [
    ["pm-linebrakecue", "pm-brakecue", ["1"], ["5"]],
    ["pm-condition-cues", "pm-brakecue", ["5"], ["1"]],
    ["pm-tl-art-size", "pm-titleart", ["on", "soft"], ["off"]],
    ["pm-tl-art-x", "pm-titleart", ["on", "soft"], ["off"]],
    ["pm-tl-art-y", "pm-titleart", ["on", "soft"], ["off"]],
  ]) {
    const h = boot();
    const controls = buildTarget(h, target);
    for (const [values, disabled] of [[live, false], [inert, true], [live, false]]) {
      for (const value of values) {
        setParent(h, { id: parent, want: value }, true);
        h.Deps.refresh();
        for (const c of controls) assert.equal(c.disabled, disabled, `#${target} with ${parent}=${value}`);
      }
    }
  }
});

test("a blocked TEST MIX says SOUND is off only when it is", () => {
  for (const [pressed, text] of [["false", "Turn SOUND on"], ["true", "Test already playing"]]) {
    const h = boot();
    h.el("button", "soundbtn").setAttribute("aria-pressed", pressed);
    const [test] = buildTarget(h, "as-mix-test");
    test.disabled = true; // the owner greyed it
    h.Deps.refresh();
    const reasons = (test.getAttribute("aria-describedby") || "").split(" ")
      .map((id) => h.d.getElementById(id)?.textContent);
    assert.deepEqual(reasons, [text], `SOUND aria-pressed=${pressed}`);
  }
});

test("#16081 K2: a locked GRID row names the career's rule in a career, SEASON SETUP in a Season", () => {
  const h = boot(), title = h.el("h2", "dlg-racesettings");
  const [control] = buildTarget(h, "rs-quali");
  const why = () => h.d.getElementById("rs-quali-why");
  control.disabled = true;
  for (const [flow, text] of [["career", "Career races always use qualifying"], ["season", "Set by SEASON SETUP"]]) {
    title.dataset.flow = flow;
    h.Deps.refresh();
    assert.equal(why().textContent, text, flow);
    assert.ok(control.getAttribute("aria-describedby").split(" ").includes(why().id), `${flow}: the reason is read with the control`);
  }
  title.dataset.flow = "gp";
  control.disabled = false;   // a one-off race: race-settings.js leaves the row unlocked
  h.Deps.refresh();
  assert.equal(why().hidden, true);
  assert.equal(control.getAttribute("aria-describedby"), null);
});
