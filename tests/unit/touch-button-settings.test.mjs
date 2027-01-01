import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { readProfile } from "../../tools/lib/bryce-phone.mjs";

function boot(globals = {}, extra = []) {
  const dom = makeDom(), context = vm.createContext({ document: dom.document, ...globals });
  for (const path of ["js/input/pedal-travel.js", "js/input/controller-profiles.js", "js/input/touch-button-actions.js", "js/ui/touch-button-settings.js", ...extra]) {
    vm.runInContext(fs.readFileSync(absSrc(path), "utf8"), context, { filename: absSrc(path) });
  }
  const host = dom.document.createElement("div"); host.id = "touch-test"; dom.body.appendChild(host);
  return { dom, host, context, actions: vm.runInContext("TouchButtonActions", context), editor: vm.runInContext("TouchButtonSettings", context), model: vm.runInContext("PedalTravel", context) };
}

test("changing, reopening and resetting a touch response edits only the selected button", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const field = key => dom.byId("touch-test-" + key);
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  const slider = [...host.querySelectorAll("input")].find(input => input.dataset.field === "travel");
  const reset = host.querySelector("button");
  const describedBy = el => dom.byId(el.getAttribute("aria-describedby")).textContent;
  assert.equal(describedBy(slider).includes("40–160"), true);
  assert.equal(field("button").value, "left");
  assert.ok(field("slide").parentElement.parentElement.hidden);
  const adaptive = field("adaptive");
  assert.equal(adaptive.parentElement.parentElement.hidden, false);
  assert.equal(adaptive.value, "inherit");
  assert.equal(adaptive.children.length, 11);
  choose("adaptive", "1");
  assert.equal(model.buttonOverrides("left").adaptive, 1);
  choose("button", "right");
  assert.equal(adaptive.value, "inherit");
  choose("adaptive", "10");
  choose("button", "left");
  assert.equal(adaptive.value, "1");
  choose("adaptive", "inherit");
  assert.equal(model.buttonOverrides("left").adaptive, undefined);
  assert.equal(model.buttonOverrides("right").adaptive, 10);
  choose("press", "progressive");
  choose("button", "brake");
  assert.equal(field("press").value, "instant");
  assert.equal(adaptive.parentElement.parentElement.hidden, true);
  assert.equal(field("slide").parentElement.parentElement.hidden, false);
  slider.value = "120"; slider.oninput();
  assert.equal(slider.getAttribute("aria-valuetext"), "120 pixels");
  assert.equal(model.buttonProfile("brake").travel, 90);
  slider.onchange(); choose("slide", "ease"); choose("feedback", "off");
  assert.equal(model.buttonProfile("brake").feedback, false);
  editor.mount(host);
  assert.equal(host.querySelectorAll("input").length, 2);
  assert.equal(slider.value, "120");
  choose("slide", "inherit");
  assert.equal(model.buttonOverrides("brake").slide, undefined);
  reset.onclick();
  assert.equal(slider.value, "90");
  assert.equal(field("feedback").value, "on");
  choose("button", "left");
  assert.equal(field("press").value, "progressive");
  assert.equal(describedBy(field("feedback")).includes("Three rising bars"), true);
  choose("indicator", "percent");
  assert.match(describedBy(field("feedback")), /percentage/);
  assert.doesNotMatch(describedBy(field("feedback")), /Three rising bars/);
  choose("button", "brake"); choose("press", "progressive"); choose("sliderEdge", "bottom");
  assert.doesNotMatch(describedBy(field("feedback")), /Three rising bars/);
  choose("button", "gas");
  choose("press", "progressive");
  assert.equal(describedBy(field("feedback")).includes("Three rising bars"), false);
  assert.equal(describedBy(field("press")).includes("Latch toggles"), true);
});

test("phone and race profiles fork the original button responses and restore independently", () => {
  const storage = new Map([["touchButtonProfiles", { v: 1, buttons: { gas: { start: 35 } } }]]);
  const store = { get: (k, fallback) => storage.has(k) ? storage.get(k) : fallback, getStored: k => storage.get(k), subscribe: () => () => {},
    set(k, v) { if (v === undefined) storage.delete(k); else storage.set(k, v); return true; } };
  const phone = boot({ GameStore: { store } });
  phone.dom.document.documentElement.setAttribute("data-phone-controller", "");
  const race = boot({ GameStore: { store } });
  race.model.setButtonProfile("gas", { start: 50 });
  assert.equal(phone.model.buttonProfile("gas").start, 35);
  phone.editor.mount(phone.host, ["gas", "brake"], { standalone: true });
  const picker = phone.host.querySelector("#pm-button-profiles");
  const name = picker.querySelector("input");
  const action = text => picker.querySelectorAll("button").find(btn => btn.textContent === text);
  name.value = "Gentle start";
  action("Save as new").onclick();
  phone.model.setButtonProfile("gas", { start: 10 });
  action("Apply").onclick();
  assert.equal(phone.model.buttonProfile("gas").start, 35);
  assert.equal(race.model.buttonProfile("gas").start, 50);
  phone.model.resetButtonProfile("gas");
  assert.equal(phone.model.buttonProfile("gas").start, undefined);
  race.model.setButtonProfile("gas", { start: 75 });
  assert.equal(phone.model.buttonProfile("gas").start, undefined, "an explicit phone reset does not fall back to race settings");
  action("Delete").onclick();
  assert.equal(picker.querySelector("select").children.length, 2, "first press asks");
  action("Confirm delete").onclick();
  assert.equal(picker.querySelector("select").children.length, 1);
});

test("profile deletion reviews the saved name after a rejected rename and cancels on selection change", () => {
  const storage = new Map();
  const store = { get: (k, d) => storage.get(k) ?? d, set(k, v) { storage.set(k, v); return true; } };
  const { dom, editor } = boot({ Input: {}, window: { addEventListener() {} }, SettingRow: { paint() {} } });
  const panel = dom.document.createElement("div"); panel.id = "pm-panel-controls"; dom.body.appendChild(panel);
  editor.mountControls(store);
  const picker = dom.byId("pm-button-profiles");
  const name = picker.querySelector("input"), [mode, select] = picker.querySelectorAll("select");
  const action = text => picker.querySelectorAll("button").find(btn => btn.textContent === text);
  const saved = () => storage.get("controlButtonPresets").modes.touch.map(p => p.name).join(",");
  for (const n of ["First", "Second", "First"]) { name.value = n; action("Save as new").onclick(); }
  action("Delete").onclick();
  assert.equal(saved(), "First,Second");
  assert.equal(picker.querySelector("p").textContent, "Delete “Second” from Screen touch buttons?");
  assert.equal(dom.document.activeElement === action("Cancel"), true);
  action("Cancel").onclick();
  assert.equal(dom.document.activeElement === action("Delete"), true);
  action("Delete").onclick();
  let stopped = false;
  action("Cancel").parentNode.onkeydown({ key: "Escape", preventDefault() {}, stopPropagation() { stopped = true; } });
  assert.equal(stopped, true);
  assert.equal(action("Confirm delete"), undefined);
  action("Delete").onclick();
  const stale = action("Confirm delete");
  select.value = "profile-1"; select.onchange();
  assert.equal(action("Confirm delete"), undefined);
  stale.onclick();
  assert.equal(saved(), "First,Second");
  action("Delete").onclick();
  storage.get("controlButtonPresets").modes.touch[0].name = "Imported";
  action("Confirm delete").onclick();
  assert.equal(saved(), "Imported,Second", "same id now represents a different profile");
  action("Delete").onclick();
  mode.value = "keyboard"; mode.onchange();
  assert.equal(action("Confirm delete"), undefined);
  assert.equal(saved(), "Imported,Second");
});

/** The phone controller's Wheel Layout sheet around a real profile picker, with document capture listeners run first. */
function wheelLayout() {
  const storage = new Map();
  const store = { get: (k, d) => storage.get(k) ?? d, getStored: k => storage.get(k), subscribe: () => () => {},
    set(k, v) { storage.set(k, v); return true; } };
  const { dom, host, context } = boot({ GameStore: { store }, window: { addEventListener() {} } },
    ["js/core/log.js", "js/input/phone-pad-codec.js", "js/input/haptics.js", "js/ui/dom.js", "js/input/phone-pad-page.js"]);
  const { document } = dom, capture = [], bubble = document.addEventListener;
  document.addEventListener = (type, fn, opts) => (opts === true || opts?.capture ? capture.push([type, fn]) : bubble(type, fn));
  const sheet = document.createElement("dialog"), open = document.createElement("button"), done = document.createElement("button");
  const arrangeBtn = document.createElement("button");
  sheet.open = false; sheet.hidden = true;
  sheet.showModal = () => { sheet.open = true; };
  sheet.close = () => { sheet.open = false; };
  dom.body.append(open, sheet); sheet.append(done, arrangeBtn, host);
  open.getClientRects = () => [{}];
  vm.runInContext("PhonePadPage", context).layout({ sheet, open, done, arrangeBtn, responses: host, doc: document, body: dom.body });
  const press = (key, repeat = false) => {
    const event = { type: "keydown", key, repeat, bubbles: true, target: document.activeElement, defaultPrevented: false, propagationStopped: false,
      preventDefault() { event.defaultPrevented = true; }, stopPropagation() { event.propagationStopped = true; } };
    for (const [type, fn] of capture) if (type === "keydown" && !event.propagationStopped) fn.call(document, event);
    if (!event.propagationStopped) dom.dispatch(event.target, event);
    // A browser turns an Escape nobody cancelled into the dialog's cancel event.
    if (key === "Escape" && !event.defaultPrevented && sheet.open) dom.dispatch(sheet, { type: "cancel" });
  };
  const action = text => host.querySelectorAll("button").find(btn => btn.textContent === text);
  return { dom, sheet, open, done, arrangeBtn, host, press, action, saved: () => JSON.stringify(storage.get("controlButtonPresets")) };
}

test("Wheel Layout: the first Escape cancels a pending profile deletion, the second closes the sheet (#14107)", () => {
  const h = wheelLayout(), active = () => h.dom.document.activeElement;
  h.open.click();
  h.host.querySelector("#pm-button-profiles").querySelector("input").value = "Gentle";
  h.action("Save as new").onclick();
  const before = h.saved();
  assert.equal(JSON.parse(before).modes.phone[0].name, "Gentle");
  for (const focus of ["Cancel", "Confirm delete"]) {
    h.action("Delete").onclick();
    h.action(focus).focus();
    h.press("Escape");
    assert.equal(h.sheet.open, true, focus + ": the sheet stays open");
    assert.equal(!!h.action("Confirm delete"), false, focus + ": the review is gone");
    assert.equal(active() === h.action("Delete"), true, focus + ": focus is on Delete");
    h.press("Escape", true);
    assert.equal(h.sheet.open, true, focus + ": holding the key does not close the sheet");
    h.press("Escape");
    assert.equal(h.sheet.open, false);
    assert.equal(active() === h.open, true, "the opener has focus again");
    h.open.click();
  }
  assert.equal(h.saved(), before);
});

test("Wheel Layout: every way out of the sheet clears a pending profile deletion and keeps the profile (#14107)", () => {
  const h = wheelLayout();
  h.open.click();
  h.host.querySelector("#pm-button-profiles").querySelector("input").value = "Gentle";
  h.action("Save as new").onclick();
  const before = h.saved();
  const exits = {
    "Done": () => h.done.click(),
    "dialog cancel (Back)": () => h.dom.dispatch(h.sheet, { type: "cancel" }),
    "Escape outside the review": () => { h.done.focus(); h.press("Escape"); },
    "Move & size": () => h.arrangeBtn.click(),
  };
  for (const [name, exit] of Object.entries(exits)) {
    h.action("Delete").onclick();
    assert.equal(!!h.action("Confirm delete"), true, name);
    exit();
    assert.equal(h.sheet.open, false, name);
    assert.equal(!!h.action("Confirm delete"), false, name);
    assert.equal(h.saved(), before, name);
    if (h.dom.body.classList.contains("arranging")) h.press("Escape");
    if (!h.sheet.open) h.open.click();
  }
});

test("controller editor offers only the controls its caller supports", () => {
  const { host, dom, editor } = boot(); editor.mount(host, ["gas", "brake"], { standalone: true });
  const select = dom.byId("touch-test-button");
  assert.deepEqual(select.children.map(option => option.value), ["gas", "brake"]);
  assert.equal(select.value, "gas");
  assert.ok(dom.byId("touch-test-adaptive").parentElement.parentElement.hidden);
  const slide = dom.byId("touch-test-slide");
  assert.equal(slide.value, "inherit");
  assert.equal(slide.children[0].textContent, "STAY ON ORIGINAL PEDAL");
});

test("per-button direction, starting input, timed build and color round-trip through the editor", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const field = key => dom.byId("touch-test-" + key);
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  choose("button", "brake"); choose("press", "progressive"); choose("direction", "down");
  choose("start", "40"); choose("buildMs", "1000"); choose("brightness", "100");
  const brake = model.buttonProfile("brake");
  assert.equal(model.level(brake, model.advance(brake, 70, -45, 45)), 0.2);
  assert.equal(model.level(brake, 0, 0.5), 0.7);
  assert.equal(model.level(brake, 90), 1);
  choose("button", "gas");
  assert.equal(field("direction").value, "default");
  assert.equal(field("start").value, "default");
  choose("button", "brake");
  assert.equal(field("brightness").value, "100");
  assert.equal(field("buildMs").value, "1000");
  choose("feedback", "off"); assert.equal(field("brightness").disabled, true);
  host.querySelector("button").onclick();
  assert.equal(field("brightness").value, "46");
});

test("a stationary timed hold advances by elapsed time and stops on release", () => {
  const frames = [];
  const { model } = boot({ performance: { now: () => 100 }, requestAnimationFrame: fn => frames.push(fn) });
  const contact = { profile: { press: "progressive", start: 20, travel: 90, buildMs: 500 } };
  const values = [];
  let held = true;
  model.buildOnHold(contact, () => held, v => values.push(v));
  frames.shift()(225);
  assert.equal(values[0], 0.4);
  contact.advance = 45;
  frames.shift()(350);
  assert.equal(values[1], 1);
  held = false;
  frames.shift()(475);
  assert.equal(frames.length, 0);
  assert.equal(values.length, 2);
});

test("Boost keeps its own colors and accepts only the chosen touch gesture", () => {
  const { host, dom, model, editor, actions: controls } = boot();
  editor.mount(host);
  const choose = (id, value) => {
    const control = dom.byId("touch-test-" + id);
    control.value = value; control.onchange();
  };
  choose("button", "boost");
  choose("idleColor", "yellow"); choose("pressedColor", "white"); choose("activation", "hold");
  const events = {}, style = {}, attrs = {};
  let actions = 0;
  const el = { style: { setProperty: (key, value) => { style[key] = value; }, removeProperty: key => delete style[key] },
    setAttribute: (key, value) => { attrs[key] = value; }, removeAttribute: key => delete attrs[key],
    getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 15, right: 15 }),
    addEventListener: (key, handle) => { events[key] = handle; }, click: () => actions++ };
  controls.bindControl(el, "boost");
  assert.equal(style["--touch-custom-idle"], "var(--gold)");
  assert.equal(model.buttonOverrides("pause").activation, undefined);
  const send = (type, time, x = 5, detail = 1, pointerId = 1) => {
    let consumed = false;
    events[type]({ timeStamp: time, detail, pointerId, pointerType: "touch", clientX: x, clientY: 5,
      preventDefault() {}, stopImmediatePropagation() { consumed = true; } });
    return consumed;
  };
  send("pointerdown", 0); send("pointerup", 200);
  send("pointerdown", 300); send("pointerup", 800, 30);
  send("pointerdown", 900); send("pointercancel", 1400); send("pointerup", 1450);
  assert.equal(actions, 0);
  send("pointerdown", 1500); send("pointerup", 1950);
  assert.equal(actions, 1);
  assert.equal(send("click", 1951), true);
  assert.equal(send("click", 1951, 5, 0), false);
  choose("activation", "double");
  send("pointerdown", 2100); send("pointerup", 2120);
  send("pointerdown", 2600); send("pointerup", 2620);
  assert.equal(actions, 1);
  send("pointerdown", 2650); send("pointerup", 2700);
  assert.equal(actions, 2);
  choose("activation", "tap");
  send("pointerdown", 2800); send("pointerup", 2820);
  assert.equal(actions, 3);
  choose("activation", "quick");
  send("pointerdown", 3000); send("pointerup", 3181);
  send("pointerdown", 3200); send("pointerup", 3380);
  assert.equal(actions, 4);
  choose("activation", "long");
  send("pointerdown", 4000); send("pointerup", 4899);
  send("pointerdown", 5000); send("pointerup", 5900);
  assert.equal(actions, 5);
  choose("activation", "double");
  send("pointerdown", 6000);
  dom.dispatch(dom.document, { type: "touchend", touches: [] }); // missing pointerup
  send("pointerdown", 6100, 5, 1, 2); send("pointerup", 6120, 5, 1, 2);
  dom.dispatch(dom.document, { type: "touchend", touches: [] }); // normal first tap
  send("pointerdown", 6200, 5, 1, 3); send("pointerup", 6220, 5, 1, 3);
  assert.equal(actions, 6, "an interrupted touch releases ownership; normal lifts preserve the first tap");
  host.querySelector("button").onclick();
  assert.equal(send("pointerdown", 2900), false);
  assert.equal(style["--touch-custom-idle"], undefined);
});

test("build curves share the same start and finish and save separately per button", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const select = (key, value) => {
    const el = dom.byId("touch-test-" + key); el.value = value; el.onchange();
  };
  select("button", "brake"); select("start", "20"); select("buildMs", "1000");
  for (const [power, quarter] of [["2", 0.25], ["0.5", 0.6], ["1", 0.4]]) {
    select("buildPower", power);
    const profile = model.buttonProfile("brake");
    assert.equal(model.level(profile, 0, 0), 0.2);
    assert.ok(Math.abs(model.level(profile, 0, 0.25) - quarter) < 1e-10);
    assert.equal(model.level(profile, 0, 1), 1);
    assert.equal(model.buttonProfile("gas").buildPower, undefined);
  }
});

test("touch position maps each edge and clamps to the actual resized button", () => {
  const { model, dom, host, editor } = boot();
  editor.mount(host);
  const field = id => dom.byId("touch-test-" + id);
  const choose = (id, value) => { field(id).value = value; field(id).onchange(); };
  choose("button", "gas"); choose("start", "30");
  const el = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 80, height: 40 }) };
  const at = (x, y) => model.contactProfile("gas", undefined, { clientX: x, clientY: y }, el).start;
  for (const [edge, near, far] of [
    ["left", [10, 40], [90, 40]], ["right", [100, 40], [0, 40]],
    ["top", [50, 20], [50, 60]], ["bottom", [50, 60], [50, 20]],
  ]) {
    choose("fullEdge", edge);
    assert.equal(at(...near), 100); assert.equal(at(50, 40), 50); assert.equal(at(...far), 0);
  }
  choose("indicator", "percent");
  assert.equal(model.buttonProfile("gas").indicator, "percent");
  assert.equal(model.buttonProfile("brake").indicator, undefined);
  assert.equal(field("start").disabled, true);
  choose("fullEdge", "fixed");
  assert.equal(at(50, 40), 30);
});

test("slide responses shape direct touch travel independently of timed buildup and other buttons", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const control = key => dom.byId("touch-test-" + key);
  const select = (key, value) => { control(key).value = value; control(key).onchange(); };
  select("button", "brake"); select("press", "progressive"); select("start", "50"); select("direction", "down");
  for (const [curve, quarter] of [["fine", 0.0625], ["quick", 0.4375], ["smooth", 0.15625], ["linear", 0.25]]) {
    select("slideCurve", curve);
    const profile = model.buttonProfile("brake");
    assert.equal(model.level(profile, profile.travel / 4), 0.5 + quarter / 2);
    assert.equal(model.level(profile, -profile.travel / 4), 0.5 - quarter / 2);
    assert.equal(model.level(profile, 0, 0.5), 0.75);
    assert.equal(model.level(profile, profile.travel), 1);
    assert.equal(model.level(profile, -profile.travel), 0);
  }
  assert.equal(model.buttonOverrides("brake").slideCurve, undefined);
  select("button", "gas"); select("slideCurve", "fine");
  const gas = model.buttonProfile("gas");
  assert.equal(model.level(gas, model.DEAD_PX), 1);
  assert.equal(model.level(gas, model.DEAD_PX + gas.travel / 2), 0.75);
  assert.equal(model.level(gas, model.DEAD_PX + gas.travel), model.MIN);
  select("button", "left"); assert.equal(control("slideCurve").value, "linear");
  select("button", "gas"); assert.equal(control("slideCurve").value, "fine");
  host.querySelector("button").onclick(); assert.equal(control("slideCurve").value, "linear");
});

test("absolute mapping preserves relative settings and resets per button", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const field = key => dom.byId("touch-test-" + key);
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  assert.equal(field("sliderEdge").value, "relative");
  choose("sliderEdge", "top");
  assert.equal(model.buttonProfile("left").sliderEdge, "top");
  choose("button", "gas"); choose("press", "progressive"); choose("fullEdge", "bottom");
  choose("sliderEdge", "right");
  assert.equal(model.buttonProfile("gas").sliderEdge, "right");
  assert.equal(dom.byId("touch-test-slider-help").textContent.includes("25%, 50% and 75%"), true);
  choose("button", "brake"); assert.equal(field("sliderEdge").value, "relative");
  choose("button", "gas"); choose("sliderEdge", "relative");
  assert.equal(field("press").value, "progressive");
  assert.equal(field("fullEdge").value, "bottom");
  choose("sliderEdge", "left"); host.querySelector("button").onclick();
  assert.equal(model.buttonProfile("gas").sliderEdge, undefined);
});

test("whole percentages, curves and independent fill direction survive reloading both response editors", () => {
  const values = new Map();
  const listeners = new Set();
  const GameStore = { store: {
    get: (key, fallback) => values.get(key) ?? fallback,
    set(key, value) { values.set(key, value); for (const listener of listeners) listener({ key }); },
    subscribe(listener) { listeners.add(listener); },
  } };
  for (const standalone of [false, true]) {
    const before = boot({ GameStore });
    const ids = standalone ? ["gas", "brake"] : ["left", "right", "gas", "brake"];
    before.editor.mount(before.host, ids, { standalone });
    const choose = (key, value) => {
      const field = before.dom.byId("touch-test-" + key);
      assert.ok(field.children.some(option => option.value === value));
      field.value = value; field.onchange();
    };
    choose("button", ids[0]);
    choose("direction", "down-right"); choose("start", "73"); choose("end", "17");
    let profile = before.model.buttonProfile(ids[0]);
    assert.deepEqual([0, 45, 90].map(d => before.model.level(profile, before.model.advance(profile, d * Math.SQRT1_2, d * Math.SQRT1_2, 0)).toFixed(2)),
      ["0.73", "0.45", "0.17"]);
    choose("direction", "any");
    profile = before.model.buttonProfile(ids[0]);
    assert.equal(before.model.advance(profile, -54, -72, 0), 90);
    choose("sliderEdge", "right"); choose("sliderStart", "17"); choose("sliderEnd", "83");
    choose("sliderCurve", "fine"); choose("indicator", "bar"); choose("fillDirection", "left");

    const after = boot({ GameStore });
    after.editor.mount(after.host, ids, { standalone });
    for (const [field, expected] of Object.entries({ sliderStart: "17", sliderEnd: "83", sliderCurve: "fine", fillDirection: "left" })) {
      assert.equal(after.dom.byId("touch-test-" + field).value, expected);
    }
    const el = after.dom.document.createElement("button");
    after.actions.bindControl(el, ids[0]);
    assert.equal(el.getAttribute("data-touch-fill-direction"), "left", "fill moves independently of the rightward input");
    const contact = after.model.contactProfile(ids[0], undefined, null, {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    });
    assert.deepEqual([0, 50, 100].map(clientX => after.model.sliderLevel(contact, { clientX })).map(v => v.toFixed(3)), ["0.170", "0.335", "0.830"]);
    for (const [start, end] of [[83, 17], [37, 37]]) {
      after.model.setButtonProfile(ids[0], { sliderStart: start, sliderEnd: end, sliderCurve: "smooth" });
      const next = after.model.contactProfile(ids[0], undefined, null, { getBoundingClientRect: () => contact.sliderBounds });
      assert.deepEqual([0, 50, 100].map(clientX => Math.round(after.model.sliderLevel(next, { clientX }) * 100)), [start, (start + end) / 2, end]);
    }
    assert.equal(after.model.buttonProfile("brake").sliderEdge, undefined);
  }
});

test("absolute slider paints a single decorative quarter scale and restores its relative edge guide", () => {
  const { actions, model } = boot();
  const attributes = new Map(), children = [];
  const el = {
    setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: key => attributes.delete(key),
    appendChild: child => children.push(child),
    ownerDocument: { createElement: () => ({
      setAttribute(key, value) { this[key] = value; },
      remove() { children.splice(children.indexOf(this), 1); },
    }) },
  };
  actions.bindControl(el, "brake");
  model.setButtonProfile("brake", { sliderEdge: "left", fullEdge: "top" });
  assert.equal(attributes.get("data-touch-edge"), "left");
  assert.equal(children[0]["aria-hidden"], "true");
  assert.equal(children[0]["data-pedal-ticks"], "");
  model.setButtonProfile("brake", { sliderEdge: "bottom" });
  assert.equal(children.length, 1);
  model.setButtonProfile("brake", { feedback: false });
  assert.equal(children.length, 0);
  assert.equal(attributes.has("data-touch-edge"), false);
  model.setButtonProfile("brake", { feedback: true, sliderEdge: "relative" });
  assert.equal(attributes.get("data-touch-edge"), "top");
  assert.equal(children.length, 0);
});

test("gesture timing follows the active mode and is saved independently per button", () => {
  const windowEvents = new Map();
  const { dom, host, editor, actions, model } = boot({ window: { addEventListener: (type, fn) => windowEvents.set(type, fn) } });
  editor.mount(host);
  const control = key => dom.byId("touch-test-" + key);
  const choose = (key, value) => { control(key).value = value; control(key).onchange(); };
  const button = dom.document.createElement("button");
  button.getBoundingClientRect = () => ({ left: 0, top: 0, right: 20, bottom: 20 });
  let activations = 0;
  const events = new Map();
  button.addEventListener = (type, fn) => events.set(type, fn);
  button.click = () => activations++;
  dom.document.body.appendChild(button);
  actions.bindControl(button, "boost");
  const send = (type, timeStamp) => events.get(type)({ type, timeStamp, pointerId: 1, pointerType: "touch",
    clientX: 5, clientY: 5, preventDefault() {}, stopImmediatePropagation() {} });
  const tap = (start, end) => { send("pointerdown", start); send("pointerup", end); };
  const slider = control("gesture-time");
  choose("button", "boost");
  assert.equal(slider.parentElement.hidden, true);
  for (const [mode, saved, defaultMs, duration] of [
    ["quick", "quickMs", 180, 250], ["hold", "holdMs", 450, 600], ["long", "longHoldMs", 900, 1050],
  ]) {
    choose("activation", mode);
    assert.equal(slider.parentElement.hidden, false);
    assert.equal(slider.value, String(defaultMs));
    choose("gesture-time", String(duration));
    assert.equal(model.buttonOverrides("boost")[saved], duration);
    const before = activations;
    tap(0, mode === "quick" ? duration + 1 : duration - 1);
    assert.equal(activations, before);
    tap(2000, 2000 + duration);
    assert.equal(activations, before + 1);
  }
  choose("activation", "double");
  assert.equal(slider.value, "350");
  choose("gesture-time", "600");
  // An ordinary lift between the taps keeps the first tap armed.
  tap(4000, 4050);
  dom.document.dispatchEvent({ type: "touchend", touches: [] });
  tap(4600, 4650);
  assert.equal(activations, 4);
  tap(5000, 5050);
  windowEvents.get("blur")();
  tap(5300, 5350);
  assert.equal(activations, 4, "a tap made before blur cannot complete the gesture");
  dom.document.dispatchEvent({ type: "touchcancel", touches: [] });
  tap(5600, 5650);
  assert.equal(activations, 4, "a cancellation with no fingers clears the pending tap");
  choose("activation", "hold");
  send("pointerdown", 6000);
  dom.document.dispatchEvent({ type: "touchcancel", touches: [{ identifier: 1 }] });
  send("pointerup", 6600);
  assert.equal(activations, 5, "cancelling another finger keeps the active hold");
  choose("activation", "quick");
  assert.equal(slider.value, "250");
  assert.equal(slider.getAttribute("aria-valuetext"), "0.25 s");
  choose("button", "pause");
  choose("activation", "quick");
  assert.equal(slider.value, "180");
});

test("custom camera gestures share the picker hold and cancel with the camera screen", () => {
  const dom = makeDom(), el = dom.byId("btn-cam"), handlers = new Map();
  let timer, cycles = 0;
  const context = vm.createContext({ document: dom.document, window: {},
    setTimeout(fn, delay) { timer = { fn, delay }; return 1; }, clearTimeout() { timer = null; } });
  for (const file of ["js/input/pedal-travel.js", "js/input/touch-button-actions.js", "js/camera/cam-picker.js"]) {
    vm.runInContext(fs.readFileSync(absSrc(file), "utf8"), context, { filename: absSrc(file) });
  }
  const [model, actions, picker] = vm.runInContext("[PedalTravel, TouchButtonActions, CamPicker]", context);
  el.getBoundingClientRect = () => ({ left: 0, right: 50, top: 0, bottom: 50 });
  // The action recognizer captures each pointer before the CAM button's ordinary listener.
  const register = el.addEventListener.bind(el);
  el.addEventListener = (type, fn, capture) => capture ? handlers.set(type, fn) : register(type, fn);
  const camera = picker.attach({ $: () => el, G: { state: "race", camMode: 0 }, CAM_MODES: [{ id: "helmet", label: "Helmet" }], activeId: () => "helmet",
    PICKER_GROUPS: [{ id: "drive", label: "Driving", modes: ["helmet"] }],
    watchReplay: () => null, HOLD_MS: 340, cycleCam: () => cycles++ });
  actions.bindControl(el, "camera");
  el.click = () => el.onclick();
  const send = (type, timeStamp) => handlers.get(type)({ type, timeStamp, pointerId: 3, pointerType: "touch",
    clientX: 25, clientY: 25, preventDefault() {}, stopImmediatePropagation() {} });
  for (const [mode, threshold] of [["quick", 340], ["double", 350], ["hold", 900], ["long", 1350]]) {
    model.setButtonProfile("camera", { activation: mode });
    send("pointerdown", 100); assert.equal(timer.delay, threshold);
    timer.fn(); send("pointerup", 100 + threshold);
    assert.equal(el.getAttribute("aria-expanded"), "true", mode);
    assert.equal(cycles, 0);
    camera.hide();
  }
  send("pointerdown", 2000); send("pointerup", 2900);
  assert.equal(cycles, 1, "the selected long-hold action still cycles on release");
  send("pointerdown", 3200); camera.hide(); send("pointerup", 4100);
  assert.equal(cycles, 1, "a hold retired by pause cannot switch camera on resume");

  model.setButtonProfile("camera", { activation: "long", longHoldMs: 1200 });
  send("pointerdown", 5000); assert.equal(timer.delay, 1650);
  send("pointerup", 6200);
  assert.equal(cycles, 2, "the custom hold still activates before the picker threshold");
  send("pointerdown", 7000); timer.fn(); send("pointerup", 8650);
  assert.equal(el.getAttribute("aria-expanded"), "true");
  assert.equal(cycles, 2);
  camera.hide();

  model.setButtonProfile("camera", { activation: "quick", quickMs: 450 });
  send("pointerdown", 9000); assert.equal(timer.delay, 451);
  send("pointerup", 9450);
  assert.equal(cycles, 3, "a longer Quick Tap still fits before the camera picker opens");

  model.setButtonProfile("camera", { activation: "double", doubleTapMs: 1000 });
  send("pointerdown", 10000); send("pointerup", 10050);
  camera.hide();
  send("pointerdown", 10500); send("pointerup", 10550);
  assert.equal(cycles, 3, "a first tap from the previous screen cannot pair after resume");
  send("pointerdown", 10900); send("pointerup", 10950);
  assert.equal(cycles, 4, "two taps on the current screen still switch camera");

  model.resetButtonProfile("camera");
  model.setButtonProfile("camera", { activation: "double" });
  for (const [start, timerRan, expectedCycles] of [[12000, false, 5], [13000, true, 6]]) {
    send("pointerdown", start);
    assert.equal(timer.delay, 350);
    if (timerRan) {
      timer.fn();
      assert.equal(el.getAttribute("aria-expanded"), "true", "the picker callback ran before the queued release");
    }
    send("pointerup", start + 345);
    assert.equal(el.getAttribute("aria-expanded"), "false", "a 345 ms first tap leaves the picker closed");
    send("pointerdown", start + 450); send("pointerup", start + 500);
    assert.equal(cycles, expectedCycles, "the second release 155 ms later completes the double tap");
    assert.equal(el.getAttribute("aria-expanded"), "false");
  }
  send("pointerdown", 14000); send("pointerup", 14350);
  assert.equal(el.getAttribute("aria-expanded"), "true", "a 350 ms press opens the picker even if the timer has not run");
  assert.equal(cycles, 6);
  camera.hide();

  // #16091: a stolen capture must not reach the picker's own cancel, or the lift is swallowed.
  dom.document.body.appendChild(el);
  model.setButtonProfile("camera", { activation: "tap" });
  const steal = () => {
    let stopped = false;
    const e = { type: "lostpointercapture", pointerId: 3, pointerType: "touch", target: el, stopImmediatePropagation() { stopped = true; } };
    handlers.get(e.type)(e);
    if (!stopped) dom.dispatch(el, e);
  };
  send("pointerdown", 15000); steal(); send("pointerup", 15080); steal();
  assert.equal(cycles, 7, "a tap whose capture was stolen still switches camera once");
});

test("custom touch actions cancel on viewport changes and still accept the next gesture", () => {
  const listeners = new Map(), orientation = new Map();
  const window = { addEventListener: (type, fn) => listeners.set(type, fn),
    screen: { orientation: { addEventListener: (type, fn) => orientation.set(type, fn) } } };
  const { model, actions } = boot({ window });
  const handlers = new Map(); let clicks = 0;
  const el = { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {},
    getAttribute: () => null, getBoundingClientRect: () => ({ left: 0, right: 20, top: 0, bottom: 20 }),
    addEventListener: (type, fn) => handlers.set(type, fn), setPointerCapture() {}, click: () => clicks++ };
  actions.bindControl(el, "pause");
  const send = (type, timeStamp, pointerId) => handlers.get(type)({ pointerType: "touch", pointerId, timeStamp,
    clientX: 10, clientY: 10, preventDefault() {}, stopImmediatePropagation() {} });
  for (const mode of ["tap", "hold"]) {
    model.setButtonProfile("pause", { activation: mode });
    for (const interrupt of [listeners.get("resize"), listeners.get("orientationchange"), orientation.get("change"), listeners.get("blur")]) {
      const before = clicks;
      send("pointerdown", 0, 1); interrupt(); send("pointerup", 500, 1);
      assert.equal(clicks, before, mode + " must not activate across a viewport interruption");
      send("pointerdown", 1000, 2); send("pointerup", 1500, 2);
      assert.equal(clicks, before + 1, "a fresh gesture remains usable");
    }
  }
});

test("a tap button whose pointerup iOS dropped takes the next press while another thumb is down (#6619)", () => {
  const { model, actions } = boot({ window: { addEventListener() {} } });
  const handlers = new Map(), captured = new Set(); let clicks = 0;
  const el = { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {},
    getAttribute: () => null, getBoundingClientRect: () => ({ left: 0, right: 20, top: 0, bottom: 20 }),
    addEventListener: (type, fn) => handlers.set(type, fn), click: () => clicks++,
    setPointerCapture: id => captured.add(id), hasPointerCapture: id => captured.has(id) };
  actions.bindControl(el, "boost");
  model.setButtonProfile("boost", { activation: "tap" });
  const send = (type, timeStamp, pointerId) => handlers.get(type)({ pointerType: "touch", pointerId, timeStamp,
    clientX: 10, clientY: 10, preventDefault() {}, stopImmediatePropagation() {} });
  // Lost lift: capture went with the contact, but no pointerup, pointercancel or lostpointercapture arrived.
  send("pointerdown", 0, 1); captured.delete(1);
  send("pointerdown", 100, 2); send("pointerup", 150, 2);
  assert.equal(clicks, 1, "the second press is not swallowed by the stale first contact");
  // The same id re-pressed is stale by definition (its lift was lost).
  send("pointerdown", 200, 3); send("pointerdown", 300, 3); send("pointerup", 350, 3);
  assert.equal(clicks, 2);
  // A live first contact (capture still held) keeps the button: a second finger does not double-fire.
  send("pointerdown", 400, 4); send("pointerdown", 410, 5); send("pointerup", 420, 5); send("pointerup", 450, 4);
  assert.equal(clicks, 3, "one press per live contact, as before");
});

test("a capture steal drops a gesture button's press only when the button went away (#16091)", () => {
  const win = new Map();
  const { model, actions } = boot({ window: { addEventListener: (type, fn) => win.set(type, fn) } });
  const handlers = new Map(); let clicks = 0;
  const el = { hidden: false, isConnected: true, style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {},
    getAttribute: () => null, getBoundingClientRect: () => ({ left: 0, right: 20, top: 0, bottom: 20 }),
    addEventListener: (type, fn) => handlers.set(type, fn), setPointerCapture() {}, click: () => clicks++ };
  actions.bindControl(el, "boost");
  const event = (timeStamp, extra) => ({ pointerType: "touch", pointerId: 1, timeStamp, target: el,
    clientX: 10, clientY: 10, preventDefault() {}, stopImmediatePropagation() {}, ...extra });
  const send = (type, timeStamp) => { const e = event(timeStamp); win.get(type)?.(e); handlers.get(type)(e); };
  for (const [mode, lift] of [["tap", 50], ["quick", 50], ["hold", 900], ["long", 1500]]) {
    model.setButtonProfile("boost", { activation: mode });
    clicks = 0;
    send("pointerdown", 0); send("lostpointercapture", 20); send("pointerup", lift); send("lostpointercapture", lift);
    assert.equal(clicks, 1, mode + ": a visible button fires exactly once");
    for (const gone of ["hidden", "isConnected"]) {
      send("pointerdown", 5000); el[gone] = !el[gone]; send("lostpointercapture", 5020);
      el[gone] = !el[gone]; send("pointerup", 5000 + lift);
      assert.equal(clicks, 1, mode + ": never after " + gone + " changed");
      send("pointerdown", 6000); el[gone] = !el[gone]; send("pointerup", 6000 + lift); el[gone] = !el[gone];
      assert.equal(clicks, 1, mode + ": nor when it is gone at the lift: " + gone);
    }
    send("pointerdown", 8000); send("lostpointercapture", 8020);
    win.get("pointerup")(event(8000 + lift, { target: { id: "game" } }));
    send("pointerup", 8000 + lift);
    assert.equal(clicks, 1, mode + ": a lift elsewhere ends the press");
    send("pointerdown", 9000); send("pointerup", 9000 + lift);
    assert.equal(clicks, 2, mode + ": the next press works");
  }
  model.setButtonProfile("boost", { activation: "double" });
  clicks = 0;
  send("pointerdown", 20000); send("lostpointercapture", 20010); send("pointerup", 20050);
  send("pointerdown", 20150); send("lostpointercapture", 20160); send("pointerup", 20200);
  assert.equal(clicks, 1, "both taps of a double count through a steal");
});

test("a mouse press during a held touch leaves exactly one activation for that touch (#9465)", () => {
  const { model, actions } = boot({ window: { addEventListener() {} } });
  const handlers = new Map(), captured = new Set(); let clicks = 0;
  const el = { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {},
    getAttribute: () => null, getBoundingClientRect: () => ({ left: 0, right: 20, top: 0, bottom: 20 }),
    addEventListener: (type, fn) => handlers.set(type, fn),
    setPointerCapture: id => captured.add(id), hasPointerCapture: id => captured.has(id) };
  // The real control: el.click() dispatches a synthetic click (detail 0) through the guard.
  el.click = () => { if (!send("click", 0, 0, "touch", 0)) clicks++; };
  actions.bindControl(el, "boost");
  model.setButtonProfile("boost", { activation: "tap" });
  function send(type, timeStamp, pointerId, pointerType = "touch", detail = 1) {
    let consumed = false;
    handlers.get(type)({ pointerType, pointerId, timeStamp, detail, clientX: 10, clientY: 10,
      preventDefault() {}, stopImmediatePropagation() { consumed = true; } });
    return consumed;
  }
  const native = () => { if (!send("click", 0, 0, "touch", 1)) clicks++; };
  send("pointerdown", 0, 1); send("pointerdown", 50, 7, "mouse"); send("pointerup", 100, 1); captured.delete(1); native();
  assert.equal(clicks, 1, "the touch's trailing native click is consumed even after a mouse press");
  // Single-touch behaviour unchanged; with no touch held, a mouse click activates natively.
  send("pointerdown", 200, 2); send("pointerup", 250, 2); captured.delete(2); native();
  assert.equal(clicks, 2);
  send("pointerdown", 300, 7, "mouse"); assert.equal(send("click", 310, 7, "mouse", 1), false);
});

test("a selected slide direction reaches either a higher or lower endpoint independently of hold", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const field = key => dom.byId("touch-test-" + key);
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  choose("button", "gas");
  choose("start", "40"); choose("direction", "down"); choose("end", "80");
  let gas = model.buttonProfile("gas");
  const sample = (x, y, held = 0) => model.level(gas, model.advance(gas, x, y, -y), held);
  assert.deepEqual([sample(90, 0), sample(0, -90), sample(0, 90)], [0.4, 0.4, 0.8]);
  assert.ok(Math.abs(sample(0, 45) - 0.6) < 1e-10);
  choose("press", "progressive"); choose("end", "0"); choose("buildMs", "500"); choose("holdEnd", "60");
  gas = model.buttonProfile("gas");
  assert.equal(sample(0, 45), 0.2);
  assert.equal(sample(0, 0, 1), 0.6);
  assert.equal(sample(0, 90, 1), 0);
  assert.equal(sample(0, 180, 1), 0);
  choose("button", "brake");
  assert.equal(field("end").value, "default");
  assert.equal(field("holdEnd").disabled, true);
  choose("button", "gas");
  assert.equal(field("end").value, "0");
  assert.equal(field("holdEnd").value, "60");
  assert.match(dom.byId("touch-test-help").textContent, /Slide down to reach 0% input/);
});

test("an imported whole percentage stays selectable and a timed hold can descend below 12%", () => {
  const frames = [];
  const { host, dom, editor, model } = boot({ performance: { now: () => 100 }, requestAnimationFrame: fn => frames.push(fn) });
  model.setButtonProfile("gas", { start: 37, end: 53, holdEnd: 0, buildMs: 500 });
  editor.mount(host, ["gas", "brake"], { standalone: true });
  const field = key => dom.byId("touch-test-" + key);
  for (const [key, amount] of [["start", "37"], ["end", "53"], ["holdEnd", "0"]]) {
    assert.equal(field(key).value, amount);
    assert.ok(field(key).children.some(option => option.value === amount));
  }
  model.setButtonProfile("gas", { start: null, end: null });
  editor.mount(host);
  const contact = { profile: model.buttonProfile("gas") }, values = [];
  model.buildOnHold(contact, () => true, v => values.push(v));
  assert.equal(frames.length, 1);
  frames.shift()(350); frames.shift()(600);
  assert.deepEqual(values, [0.5, 0]);
});

test("changing absolute crossover on the phone leaves relative crossover intact", () => {
  const { host, dom, model, editor } = boot();
  model.setButtonProfile("gas", { slide: "ease" });
  editor.mount(host, ["gas"], { standalone: true });
  const field = key => dom.byId("touch-test-" + key);
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  choose("sliderEdge", "right");
  assert.equal(field("sliderEntry").value, "enter", "old crossover follows the explicit relative setting");
  choose("sliderEntry", "stay");
  assert.equal(model.buttonOverrides("gas").slide, "ease");
  choose("sliderEdge", "relative");
  assert.equal(field("slide").value, "ease");
  choose("sliderEdge", "right");
  assert.equal(field("sliderEntry").value, "stay");
});

test("Controls keeps driving choices before profiles, including after reopening", () => {
  const { dom, editor } = boot({ Input: {}, SettingRow: { paint() {} }, window: { addEventListener() {} } });
  const panel = dom.document.createElement("div");
  panel.id = "pm-panel-controls"; dom.body.appendChild(panel);
  const steer = dom.document.createElement("div"), phone = dom.document.createElement("button");
  steer.id = "pm-steer-item"; phone.id = "pm-phonepad";
  panel.append(steer, phone);
  const store = { get: (k, d) => d };
  editor.mountControls(store);
  editor.mountControls(store);
  assert.deepEqual(Array.from(panel.children, el => el.id), [steer.id, "pm-button-profiles", phone.id]);
});

test("applying a Gamepad preset leaves the legacy pad key alone while a device profile is active (#6446)", () => {
  const bindings = { throttle: [7, 0], brake: [6, 1] };
  for (const profiled of [true, false]) {
    const disk = new Map([["pad", { throttle: [0, null] }]]);
    const store = { get: (k, d) => disk.has(k) ? JSON.parse(JSON.stringify(disk.get(k))) : d, set: (k, v) => { disk.set(k, v); return true; } };
    let map = { throttle: [0, null] };
    const Input = {
      getPadMap: () => map, setPadMap: (v) => { map = v; }, padPresent: () => true, getKeyMap: () => ({}), setKeyMap() {},
      controllerProfile: () => profiled ? { id: "Wheel", saved: true } : null,
    };
    const window = { addEventListener() {}, dispatchEvent() { return true; } };
    const { dom, editor } = boot({ Input, window, Event: class { constructor(type) { this.type = type; } }, setTimeout, SettingRow: { paint() {} } });
    const panel = dom.document.createElement("div"); panel.id = "pm-panel-controls"; dom.body.appendChild(panel);
    store.set("controlButtonPresets", { v: 1, modes: { pad: [{ id: "profile-1", name: "Mine", values: bindings }] } });
    editor.mountControls(store);
    const fold = dom.byId("pm-button-profiles");
    const [modeSelect, profileSelect] = fold.querySelectorAll("select");
    modeSelect.value = "pad"; modeSelect.onchange();
    profileSelect.value = "profile-1"; profileSelect.onchange();
    fold.querySelectorAll("button").find(b => b.textContent === "Apply").onclick();
    assert.deepEqual(JSON.parse(JSON.stringify(map)), bindings, "the preset reaches Input");
    assert.deepEqual(JSON.parse(JSON.stringify(disk.get("pad"))), profiled ? { throttle: [0, null] } : bindings,
      profiled ? "an active profile keeps the legacy key an unmigrated wheel reads" : "no profile: the shared key is the store");
  }
});

test("RESPONSE preset: FULL ONLY holds full input, edits show CUSTOM, split arrows apply per arrow (#6794)", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const field = key => dom.byId("touch-test-" + key);
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  assert.equal(field("preset").value, "ease");
  choose("preset", "full");
  for (const id of ["left", "right"]) {
    const p = model.buttonProfile(id);
    for (const advance of [0, 20, 60, 400]) for (const hold of [0, 0.5, 1]) assert.equal(model.level(p, advance, hold), 1);
    assert.deepEqual([p.start, p.end, p.press, p.buildMs, model.buttonOverrides(id).adaptive], [100, 100, "instant", undefined, 1]);
  }
  assert.equal(field("preset").value, "full");
  choose("end", "80");
  assert.equal(field("preset").value, "custom");
  choose("button", "right");
  assert.equal(field("preset").value, "full");
  choose("preset", "ease");
  assert.equal(model.buttonOverrides("right").start, undefined);
  assert.equal(model.buttonOverrides("left").end, 80, "split arrows: only the selected arrow changes");
  assert.ok(dom.byId(field("preset").getAttribute("aria-describedby")).textContent.includes("RIGHT only"));
  choose("button", "left"); choose("fullEdge", "left");
  assert.equal(field("preset").value, "custom");
  choose("preset", "full");
  assert.equal(model.buttonOverrides("left").fullEdge, undefined);
  assert.equal(field("preset").value, "full");
  // export round trip keeps the preset
  choose("button", "right"); choose("preset", "full");
  const saved = JSON.parse(JSON.stringify(model.normalizeProfiles({ v: 1, buttons: { right: model.buttonOverrides("right") } })));
  assert.equal(saved.buttons.right.start, 100);
  assert.equal(saved.buttons.right.adaptive, 1);
});

// The touchButtonProfiles of his 2026-11-25 export, the file #6794 was found on, kept inline once that file retired (#7607).
const PROFILES_2026_11_25 = { v: 1, buttons: { left: { travel: 51 },
  gas: { idleColor: "white", pressedColor: "green", travel: 80, direction: "up", indicator: "bar" },
  brake: { idleColor: "white", pressedColor: "red", travel: 78, direction: "up" }, camera: { activation: "double" } } };

function mountWithProfiles(profiles, storage = new Map([["touchButtonProfiles", profiles]])) {
  const store = { get: (k, f) => storage.has(k) ? storage.get(k) : f, getStored: k => storage.get(k), subscribe: () => () => {},
    set(k, v) { storage.set(k, v); return true; } };
  const { host, dom, editor, model } = boot({ GameStore: { store } });
  editor.mount(host);
  return { storage, dom, model };
}

test("RESPONSE preset reads Bryce's 2026-11-25 profiles unchanged (#6794)", () => {
  const profiles = structuredClone(PROFILES_2026_11_25);
  const { storage, dom } = mountWithProfiles(profiles);
  assert.equal(dom.byId("touch-test-preset").value, "ease");
  assert.deepEqual(storage.get("touchButtonProfiles"), PROFILES_2026_11_25);
  assert.ok(dom.byId("touch-test-preset-help").textContent.includes("differ: slide distance is 51 px left and 90 px right"));
});

test("RESPONSE preset mounts Bryce's newest live export without rewriting it (#6794, #7607)", () => {
  const profiles = readProfile("live").settings.driving.touchButtonProfiles;
  const before = structuredClone(profiles);
  const { storage } = mountWithProfiles(profiles);
  assert.deepEqual(storage.get("touchButtonProfiles"), before);
});

const presetPicker = dom => {
  const field = key => dom.byId("touch-test-" + key);
  return { field, choose: (key, value) => { field(key).value = value; field(key).onchange(); } };
};
const plainJson = value => JSON.parse(JSON.stringify(value));
const BOX = { left: 0, top: 0, width: 100, height: 100 };

test("RESPONSE · SLIDE PAD: each arrow is hardest at its own outer edge, and it survives a reload", () => {
  const storage = new Map();
  const { dom } = mountWithProfiles(null, storage);
  const { field, choose } = presetPicker(dom);
  assert.deepEqual(field("preset").children.map(o => o.value), ["ease", "full", "pad", "custom"]);
  assert.deepEqual(field("preset").children.map(o => !!o.disabled), [false, false, false, true], "CUSTOM is a reading, not a pick");
  const matched = field("preset-help").textContent;
  choose("preset", "pad");
  assert.deepEqual(plainJson(storage.get("touchButtonProfiles")), { v: 1, buttons: { left: { sliderEdge: "left" }, right: { sliderEdge: "right" } } },
    "one pick sets both arrows and no pedal");

  const after = mountWithProfiles(null, storage), again = presetPicker(after.dom);
  const levels = id => {
    const contact = after.model.contactProfile(id, undefined, null, { getBoundingClientRect: () => BOX });
    return [0, 25, 100].map(clientX => after.model.sliderLevel(contact, { clientX }));
  };
  assert.deepEqual(levels("left"), [1, 0.75, 0]);
  assert.deepEqual(levels("right"), [0, 0.25, 1]);
  for (const id of ["left", "right"]) {
    again.choose("button", id);
    assert.equal(again.field("preset").value, "pad", id);
    let hidden = false;
    for (let el = again.field("preset"); el; el = el.parentElement) hidden ||= !!el.hidden;
    assert.equal(hidden, false, "the row stays on screen while INPUT MAPPING is positional");
    assert.equal(again.field("preset-help").textContent, matched, "no left/right mismatch note");
  }
});

test("RESPONSE · leaving SLIDE PAD leaves no slider field behind, and INPUT MAPPING brings the old slide back", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const { field, choose } = presetPicker(dom);
  const arrows = () => ["left", "right"].map(id => plainJson(model.buttonOverrides(id)));
  const full = { start: 100, end: 100, adaptive: 1 };
  choose("preset", "pad"); choose("preset", "full");
  assert.deepEqual(arrows(), [full, full]);
  assert.equal(field("preset").value, "full");
  choose("preset", "pad");
  assert.equal(field("preset").value, "pad", "a stored relative slide does not turn it CUSTOM");
  choose("preset", "ease");
  assert.deepEqual(arrows(), [{}, {}]);
  assert.equal(field("preset").value, "ease");
  // Bryce's arrows (100 / 100, following the global ADAPTIVE BUTTONS) read CUSTOM; the pad must not lose them.
  for (const id of ["left", "right"]) model.setButtonProfile(id, { start: 100, end: 100 });
  choose("preset", "pad");
  for (const id of ["left", "right"]) { choose("button", id); choose("sliderEdge", "relative"); }
  assert.deepEqual(arrows(), [{ start: 100, end: 100 }, { start: 100, end: 100 }]);
});

test("RESPONSE · a hand-made edge-to-edge arrow reads CUSTOM unless it is exactly SLIDE PAD", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const { field, choose } = presetPicker(dom);
  for (const [patch, expected] of [
    [{ sliderEdge: "left" }, "pad"], [{ sliderEdge: "left", sliderStart: 0, sliderEnd: 100 }, "pad"],
    [{ sliderEdge: "right" }, "custom"], [{ sliderEdge: "top" }, "custom"],
    [{ sliderEdge: "left", sliderStart: 12 }, "custom"], [{ sliderEdge: "left", sliderEnd: 80 }, "custom"],
    [{ sliderEdge: "left", sliderCurve: "fine" }, "custom"], [{ sliderEdge: "left", adaptive: 1 }, "custom"],
  ]) {
    model.resetButtonProfile("left"); model.setButtonProfile("left", patch);
    choose("button", "left");
    assert.equal(field("preset").value, expected, JSON.stringify(patch));
  }
  choose("preset", "pad");
  assert.deepEqual(plainJson(model.buttonOverrides("left")), { sliderEdge: "left" }, "picking it clears the hand-made range and curve");
  choose("button", "brake"); choose("sliderEdge", "left");
  let hidden = false;
  for (let el = field("preset"); el; el = el.parentElement) hidden ||= !!el.hidden;
  assert.equal(hidden, true, "the row is for the arrows only");
});

for (const name of ["nov26", "live"]) {
  test(`Bryce's saved arrows (${name}) still give full input for the whole press and read as they did`, () => {
    const profiles = readProfile(name).settings.driving.touchButtonProfiles, before = structuredClone(profiles);
    const { storage, dom, model } = mountWithProfiles(profiles);
    const { field, choose } = presetPicker(dom);
    for (const id of ["left", "right"]) {
      choose("button", id);
      assert.equal(field("sliderEdge").value, "relative");
      assert.equal(field("preset").value, "custom", "100 / 100 with ADAPTIVE BUTTONS on FOLLOW GLOBAL");
      const p = model.contactProfile(id, undefined, null, { getBoundingClientRect: () => BOX });
      for (const advance of [0, 20, 60, 400]) for (const hold of [0, 0.5, 1]) assert.equal(model.level(p, advance, hold), 1);
    }
    assert.deepEqual(storage.get("touchButtonProfiles"), before, "looking at the rows writes nothing");
  });
}

test("SLIDE DEAD ZONE ignores the first pixels of an explicit slide and is OFF until chosen", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const field = key => dom.byId("touch-test-" + key);
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  choose("button", "brake");
  assert.equal(field("deadPx").disabled, true, "inert without a slide end, so it is greyed out");
  choose("direction", "down"); choose("start", "100"); choose("end", "20"); choose("slideCurve", "quick");
  model.setButtonProfile("brake", { travel: 74 }); field("button").onchange();
  let brake = model.buttonProfile("brake");
  assert.equal(field("deadPx").disabled, false);
  assert.equal(field("deadPx").value, "0");
  assert.equal(brake.deadPx, undefined, "OFF stores nothing: the shipped no-slop slide");
  assert.ok(Math.abs(model.level(brake, 6) - (1 - 0.8 * (6 / 74) * (2 - 6 / 74))) < 1e-12, "a 6 px roll already eases the brake");
  choose("deadPx", "6");
  brake = model.buttonProfile("brake");
  assert.equal(brake.deadPx, 6);
  assert.equal(model.level(brake, 6), 1, "the roll inside the dead zone keeps full input");
  assert.ok(Math.abs(model.level(brake, 6 + 37) - 0.4) < 1e-12, "the slide starts counting after it");
  assert.equal(model.level(brake, 6 + 74), 0.2, "and still reaches the slide end");
  choose("deadPx", "0");
  assert.equal(model.buttonOverrides("brake").deadPx, undefined);
  choose("deadPx", "12"); choose("end", "default");
  assert.equal(model.buttonOverrides("brake").deadPx, undefined, "clearing the slide end clears its dead zone");
  assert.equal(JSON.stringify(model.normalizeProfiles({ v: 1, buttons: { brake: { end: 20, deadPx: 7 } } }).buttons.brake), JSON.stringify({ end: 20 }),
    "only the offered sizes survive an import");
  assert.equal(model.normalizeProfiles({ v: 1, buttons: { gas: { end: 50, deadPx: 12 } } }).buttons.gas.deadPx, 12);
  // #9490 row 2: hasOwn coerced its key, so ["red"] passed as the id "red" and re-exported as an array.
  assert.equal(model.normalizeProfiles({ v: 1, buttons: { gas: { idleColor: ["red"] } } })?.buttons?.gas?.idleColor, undefined,
    "a non-string colour id is dropped");
  assert.equal(model.normalizeProfiles({ v: 1, buttons: { gas: { idleColor: "red" } } }).buttons.gas.idleColor, "red", "a valid id is kept");
});

// #10226 m3: PedalTravel reads are pure; migrate() writes the phone fork once, at init or before the first edit.
const FORK_SHARED = { v: 1, buttons: { gas: { travel: 80 } } };

function bootFork(phone) {
  const disk = new Map([["touchButtonProfiles", structuredClone(FORK_SHARED)]]), sets = [];
  const store = {
    get: (k, d) => (disk.has(k) ? structuredClone(disk.get(k)) : d),
    getStored: (k) => disk.get(k),
    set: (k, v, opts) => { sets.push([k, structuredClone(v), opts]); if (v === undefined) disk.delete(k); else disk.set(k, v); return true; },
  };
  const document = { documentElement: { hasAttribute: (a) => phone && a === "data-phone-controller" } };
  const ctx = vm.createContext({ GameStore: { store }, document, Math, Object, Number, Set, Array, JSON });
  const PT = vm.runInContext(fs.readFileSync(absSrc("js/input/pedal-travel.js"), "utf8") + "\nPedalTravel", ctx, { filename: absSrc("js/input/pedal-travel.js") });
  return { PT, disk, sets };
}

for (const phone of [false, true]) {
  const surface = phone ? "phone" : "touch";
  test(`${surface}: reads make no set call; the fork happens once, before the first edit`, () => {
    const { PT, disk, sets } = bootFork(phone);
    // Unforked, the phone surface reads the shared map as its own; the touch surface reads its own key.
    assert.equal(PT.buttonOverrides("gas").travel, 80);
    PT.buttonProfile("gas"); PT.buttonProfile("brake");
    assert.deepEqual(sets, [], "saved() wrote the store");
    assert.equal(disk.has("phoneButtonProfiles"), false);

    PT.setButtonProfile("gas", { travel: 120 });
    assert.deepEqual(JSON.parse(JSON.stringify(sets[0])), ["phoneButtonProfiles", { ...FORK_SHARED, inherited: true }, { migration: true }], "fork first, from the pre-edit map");
    assert.equal(sets[1][0], phone ? "phoneButtonProfiles" : "touchButtonProfiles", "then the edit");
    PT.setButtonProfile("brake", { travel: 60 });
    assert.equal(sets.filter(([k, , o]) => k === "phoneButtonProfiles" && o?.migration).length, 1, "the fork runs once");
    assert.equal(PT.buttonOverrides("gas").travel, 120);
    // The other surface keeps the pre-edit map.
    const other = phone ? disk.get("touchButtonProfiles") : disk.get("phoneButtonProfiles");
    assert.equal(other.buttons.gas.travel, 80);
  });
}

test("migrate() is idempotent and leaves an already-forked phone map alone", () => {
  const { PT, sets } = bootFork(true);
  PT.migrate(); PT.migrate();
  assert.equal(sets.length, 1);
});

test("building the driving buttons (watchButtonProfile) forks before any import can edit the shared map", () => {
  const { PT, disk, sets } = bootFork(false);
  PT.watchButtonProfile("gas", () => {});
  assert.equal(sets.length, 1);
  assert.equal(sets[0][0], "phoneButtonProfiles");
  disk.set("touchButtonProfiles", { v: 1, buttons: { gas: { travel: 140 } } });   // a settings import writes Touch only
  assert.equal(disk.get("phoneButtonProfiles").buttons.gas.travel, 80);
});

test("desktop, no watcher: applying a Screen touch buttons profile forks the phone map before it writes (#10226)", () => {
  const disk = new Map([["touchButtonProfiles", structuredClone(FORK_SHARED)]]), order = [];
  const store = { get: (k, d) => disk.has(k) ? JSON.parse(JSON.stringify(disk.get(k))) : d, getStored: k => disk.get(k), subscribe: () => () => {},
    set: (k, v) => { order.push(k); if (v === undefined) disk.delete(k); else disk.set(k, v); return true; } };
  const Input = { getPadMap: () => ({}), setPadMap() {}, padPresent: () => false, getKeyMap: () => ({}), setKeyMap() {} };
  const window = { addEventListener() {}, dispatchEvent() { return true; } };
  const { dom, editor, model } = boot({ GameStore: { store }, Input, window, Event: class {}, setTimeout, SettingRow: { paint() {} } });
  const panel = dom.document.createElement("div"); panel.id = "pm-panel-controls"; dom.body.appendChild(panel);
  disk.set("controlButtonPresets", { v: 1, modes: { touch: [{ id: "profile-1", name: "Long", values: { v: 1, buttons: { gas: { travel: 140 } } } }] } });
  editor.mountControls(store);
  const fold = dom.byId("pm-button-profiles");
  const profileSelect = fold.querySelectorAll("select").at(-1);
  profileSelect.value = "profile-1"; profileSelect.onchange();
  fold.querySelectorAll("button").find(b => b.textContent === "Apply").onclick();
  assert.deepEqual(order.filter(k => k !== "controlButtonPresets").slice(0, 2), ["phoneButtonProfiles", "touchButtonProfiles"], "fork first");
  assert.equal(disk.get("touchButtonProfiles").buttons.gas.travel, 140);
  const phoneRead = model.normalizeProfiles(store.get("phoneButtonProfiles", null));   // responseMode("phone").read
  assert.notEqual(phoneRead, null);
  assert.equal(phoneRead.buttons.gas.travel, 80, "the phone keeps the pre-apply map");
});

test("a flat slide greys out SLIDE DISTANCE and SLIDE RESPONSE and says why (#14140 H3)", () => {
  const { host, dom, editor, model } = boot();
  editor.mount(host);
  const field = key => dom.byId("touch-test-" + key);
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  choose("button", "gas");
  assert.equal(field("travel").disabled, false, "the shipped gas slide is live");
  model.setButtonProfile("gas", { travel: 40, start: 100, end: 100 }); field("button").onchange();
  const gas = model.buttonProfile("gas");
  assert.equal(model.flatSlide(gas), true);
  for (const advance of [0, 20, 40, 200]) assert.equal(model.level(gas, advance), 1, "TRAVEL cannot move a flat slide");
  assert.equal(field("travel").disabled, true);
  assert.equal(field("slideCurve").disabled, true);
  assert.equal(field("deadPx").disabled, true, "a dead zone offsets a slide that never moves");
  choose("end", "20");
  assert.equal(model.flatSlide(model.buttonProfile("gas")), false);
  assert.equal(field("travel").disabled, false, "a real slide end re-enables the row");
  model.setButtonProfile("gas", { end: 100, buildMs: 500, holdEnd: 30 });
  assert.equal(model.flatSlide(model.buttonProfile("gas")), false, "a hold build moves the start, so the slide is live");
});

test("slider start, end and curve are dropped without an edge (#14140 H4)", () => {
  const { model } = boot();
  const stray = { start: 100, end: 20, sliderStart: 100, sliderEnd: 20, sliderCurve: "quick" };
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(model.normalizeProfiles({ v: 1, buttons: { brake: stray } })), { v: 1, buttons: { brake: { start: 100, end: 20 } } });
  assert.deepEqual(plain(model.normalizeProfiles({ v: 1, buttons: { brake: { ...stray, sliderEdge: "top" } } }).buttons.brake),
    { start: 100, end: 20, sliderEdge: "top", sliderStart: 100, sliderEnd: 20, sliderCurve: "quick" });
  model.setButtonProfile("brake", stray);
  model.setButtonProfile("brake", { sliderEdge: "top" });
  const brake = model.buttonProfile("brake");
  assert.deepEqual([brake.sliderStart, brake.sliderEnd, brake.sliderCurve], [undefined, undefined, undefined],
    "the first edge slider starts from the shipped 0-100 linear mapping, not the stale inverted one");
  model.setButtonProfile("brake", { sliderStart: 30, sliderEnd: 90 });
  model.setButtonProfile("brake", { sliderEdge: "relative" });
  model.setButtonProfile("brake", { sliderEdge: "top" });
  assert.equal(model.buttonProfile("brake").sliderStart, undefined, "by design: RELATIVE SLIDE clears the edge mapping (H4 trade-off)");
});

test("gamepad Back cancels a focused Button profiles review before leaving Controls", () => {
  const disk = new Map(), capture = [];
  const store = { get: (k, d) => disk.get(k) ?? d, set(k, v) { disk.set(k, v); return true; } };
  const window = { addEventListener(type, fn, opts) { if (type === "cancel" && opts === true) capture.push(fn); } };
  const { dom, editor, context } = boot({ Input: {}, window, SettingRow: { paint() {} },
    Event: class { constructor(type, opts) { this.type = type; Object.assign(this, opts); } },
    MutationObserver: class { observe() {} } }, ["js/input/pad-menu.js"]);
  const dialog = dom.document.createElement("dialog"); dialog.id = "pmsettings";
  dialog.setAttribute("data-esc-close", "pm-settings-close");
  dialog.showModal = () => { dialog.open = true; };
  dom.body.appendChild(dialog);
  dialog.appendChild(dom.byId("pm-panel-controls"));
  let backs = 0;
  dom.byId("pm-settings-close").onclick = () => { backs++; };
  window.UiLayers = { top: () => dialog };
  dom.document.readyState = "loading";
  vm.runInContext(fs.readFileSync(absSrc("js/ui/modal.js"), "utf8"), context, { filename: absSrc("js/ui/modal.js") });
  window.TopModal.wire(dialog);
  // mini-dom lacks window capture. Run that phase before TopModal's dialog listener.
  const dispatch = dialog.dispatchEvent;
  dialog.dispatchEvent = e => {
    e.target = dialog;
    e.preventDefault = () => { e.defaultPrevented = true; };
    e.stopPropagation = () => { e.stopped = true; };
    for (const fn of capture) fn(e);
    return e.stopped ? false : dispatch(e);
  };
  const pad = vm.runInContext("InputPadMenu.create({})", context);
  editor.mountControls(store);
  const picker = dom.byId("pm-button-profiles");
  picker.open = true;
  const action = text => picker.querySelectorAll("button").find(btn => btn.textContent === text);
  picker.querySelector("input").value = "Practice";
  action("Save as new").click();
  for (const target of ["Cancel", "Confirm delete"]) {
    action("Delete").click();
    action(target).focus();
    pad.escape();
    assert.equal(backs, 0, "first Back stays on Controls");
    assert.equal(action("Confirm delete"), undefined);
    assert.equal(dom.document.activeElement === action("Delete"), true);
    assert.equal(disk.get("controlButtonPresets").modes.touch.length, 1);
  }
  pad.escape();
  assert.equal(backs, 1, "next Back uses the Settings door");
});

// Real CAM picker + hudTouchTap. Window listeners are kept so a test can fire
// capture-phase touch events; mini-dom ignores the capture flag on the button.
function camTouchHarness() {
  const dom = makeDom(), timers = new Map(), win = new Map();
  let serial = 0, cycles = 0;
  const context = vm.createContext({
    document: dom.document,
    window: { addEventListener(type, fn) { const list = win.get(type) || []; list.push(fn); win.set(type, list); } },
    setTimeout(fn) { timers.set(++serial, fn); return serial; },
    clearTimeout(id) { timers.delete(id); },
    MutationObserver: class { observe() {} },
  });
  context.window.window = context.window;
  for (const file of ["js/input/hold-buttons.js", "js/camera/cam-picker.js"]) {
    vm.runInContext(fs.readFileSync(absSrc(file), "utf8"), context, { filename: absSrc(file) });
  }
  const picker = vm.runInContext("CamPicker", context);
  const el = dom.byId("btn-cam");
  el.hidden = false; el.isConnected = true;
  el.getBoundingClientRect = () => ({ left: 0, right: 50, top: 0, bottom: 50, width: 50, height: 50 });
  el.click = () => el.onclick();
  const G = { state: "race", camMode: 0, paused: false };
  const camera = picker.attach({
    $: () => el, G, CAM_MODES: [{ id: "helmet", label: "Helmet" }, { id: "cockpit", label: "Cockpit" }],
    activeId: () => "helmet",
    PICKER_GROUPS: [{ id: "drive", label: "Driving", modes: ["helmet", "cockpit"] }],
    watchReplay: () => null, HOLD_MS: 340, cycleCam: () => { cycles++; G.camMode = 1; },
    pickCam: (i) => { G.camMode = i; },
  });
  const send = (type, timeStamp, extra = {}) => {
    const e = { type, timeStamp, pointerId: 3, pointerType: "touch", clientX: 25, clientY: 25,
      target: el, preventDefault() {}, stopImmediatePropagation() { e.stopped = true; }, stopPropagation() {}, ...extra };
    dom.dispatch(el, e);
    return e;
  };
  const fireWin = (type, extra = {}) => {
    const e = { type, touches: extra.touches, preventDefault() {}, ...extra };
    for (const fn of win.get(type) || []) fn(e);
    return e;
  };
  const runTimers = () => { for (const fn of [...timers.values()]) fn(); };
  return { dom, el, G, camera, send, fireWin, runTimers, timers, cycles: () => cycles };
}

test("CAM hold then an outside press or a second-finger pick does not cycle on the CAM lift (#16344 m1)", () => {
  const outside = camTouchHarness();
  outside.send("pointerdown", 0);
  outside.runTimers();
  assert.equal(outside.dom.byId("campicker").hidden, false, "the hold opened the grid");
  const other = outside.dom.document.createElement("button");
  outside.dom.body.appendChild(other);
  outside.dom.dispatch(other, { type: "pointerdown", bubbles: true, pointerType: "touch", pointerId: 4, target: other });
  outside.send("pointerup", 400);
  outside.send("lostpointercapture", 400);
  assert.equal(outside.cycles(), 0, "lifting CAM after an outside press does not cycle");
  assert.equal(outside.G.camMode, 0);

  const pick = camTouchHarness();
  pick.send("pointerdown", 0);
  pick.runTimers();
  const tile = [...pick.dom.byId("campicker").querySelectorAll("button")].find(b => b.dataset.mode === "cockpit");
  tile.onclick({ stopPropagation() {} });
  assert.equal(pick.G.camMode, 1, "the second finger picked cockpit");
  pick.send("pointerup", 400);
  pick.send("lostpointercapture", 400);
  assert.equal(pick.cycles(), 0, "lifting CAM after a grid pick does not cycle again");
  assert.equal(pick.G.camMode, 1, "the pick is not overwritten");
});

test("a pause mid CAM press does not change camera on the lift (#16344 m2)", () => {
  const h = camTouchHarness();
  h.send("pointerdown", 0);
  h.G.paused = true;
  h.camera.hide();
  h.send("pointerup", 80);
  h.send("lostpointercapture", 80);
  assert.equal(h.cycles(), 0, "the lift after pause does not cycle");
  assert.equal(h.G.camMode, 0);
});

test("CAM lost lift: pointerleave keeps a long hold, and another finger's touchmove stops the timer (#16344 m3)", () => {
  const hold = camTouchHarness();
  hold.send("pointerdown", 0);
  hold.send("pointerleave", 20);
  hold.runTimers();
  hold.send("pointerup", 400);
  hold.send("lostpointercapture", 400);
  assert.equal(hold.dom.byId("campicker").hidden, false, "a long hold still opens the grid after pointerleave");
  assert.equal(hold.cycles(), 0);

  const lost = camTouchHarness();
  lost.send("pointerdown", 0);
  lost.send("touchstart", 0);
  lost.fireWin("touchmove", { touches: [{ identifier: 9, target: { id: "gas" } }] });
  lost.runTimers();
  assert.equal(lost.timers.size, 0, "the next touchmove from another finger stops the timer");
  assert.equal(lost.el.getAttribute("aria-expanded"), "false", "the grid does not open");
  lost.send("pointerup", 400);
  assert.equal(lost.cycles(), 0);
});
