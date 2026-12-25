// WATCH timeline scrub: each `input` event of a drag used to run replay.seek() — pose 22 cars, refresh
// the HUD, render — synchronously, many times per frame. The seek now coalesces to one per animation
// frame with the latest value; the clock text still follows every event, and `change` seeks at once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function element(tag) {
  const listeners = {}, attrs = {};
  let value = "", rangeWrites = 0;
  return { tagName: tag.toUpperCase(), dataset: {}, children: [], style: {}, hidden: false,
    classList: { add() {}, remove() {} },
    get value() { return value; },
    set value(raw) {
      value = String(raw);
      if (this.type !== "range") return;
      rangeWrites++;
      // A native range snaps to steps measured from min, within its bounds.
      const min = +this.min, max = +this.max, step = +this.step;
      const clamped = Math.min(max, Math.max(min, Number(raw)));
      const last = Math.floor((max - min) / step + 1e-9);
      const index = Math.min(last, Math.round((clamped - min) / step));
      value = index === 0 ? this.min : String(Number((min + index * step).toFixed(12)));
    },
    get rangeWrites() { return rangeWrites; },
    appendChild(n) { this.children.push(n); n.parentNode = this; return n; },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((n) => n !== this); },
    setAttribute(k, v) { attrs[k] = v; }, getAttribute(k) { return k in attrs ? attrs[k] : null; },
    addEventListener(k, fn) { listeners[k] = fn; }, dispatch(k) { if (listeners[k]) listeners[k](); } };
}

function setup({ raf, events = [], startT, duration = 100, hooks }) {
  const body = element("body"), frames = [], cancelled = [];
  const sandbox = { document: { body, createElement: element, activeElement: null }, RealReplay: { LEAD_S: 8 } };
  if (hooks) {
    sandbox.window = { TopModal: { claimEscape(fn) { hooks.escape = fn; return () => { delete hooks.escape; }; } } };
    sandbox.document.addEventListener = (type, fn) => { hooks[type] = fn; };
    sandbox.document.removeEventListener = (type, fn) => { if (hooks[type] === fn) delete hooks[type]; };
  }
  if (raf) {
    sandbox.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
    sandbox.cancelAnimationFrame = (id) => { cancelled.push(id); if (frames[id - 1]) frames[id - 1] = null; };
  }
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL("../../js/ui/watch-transport.js", import.meta.url), "utf8"), ctx);
  const W = vm.runInContext("WatchTransport", ctx);
  const seeks = [], actions = [], state = { T: 0, duration, paused: true, speed: 1, follow: "AAA", broadcast: { auto: true, locked: false, manual: false } };
  const api = { describe: () => ({ name: "GP", startT, drivers: [{ code: "AAA", name: "Alpha" }], events, speeds: [1] }), status: () => ({ ...state, T: +state.T.toFixed(2) }),
    isPausedAt: (t) => state.paused && state.T === t,
    setPaused() {}, setSpeed() {}, follow() {},
    setLocked(v) { actions.push(["lock", v]); state.broadcast.locked = v; },
    setAuto(v) { actions.push(["auto", v]); state.broadcast.auto = v; if (v) { state.broadcast.locked = false; state.broadcast.manual = false; } },
    eventStep() {},
    seekEvent(index) { const e = events[index]; if (e) this.seek(Math.max(startT || 0, e.t - 8)); },
    seek: (v) => { seeks.push(v); state.T = v; } };
  const ui = W.create({ camMode: 0 }, api); ui.start();
  const find = (key, p = body) => p.dataset.wt === key ? p : p.children.map((n) => find(key, n)).find(Boolean);
  return { ui, seeks, actions, state, frames, cancelled, find, document: sandbox.document, flush: () => frames.splice(0).forEach((f) => { if (f) f(); }) };
}

test("WATCH director buttons include their visible labels in their accessible names across ownership changes", () => {
  const t = setup({ raf: false });
  const auto = t.find("auto"), lock = t.find("lock");
  const labels = () => {
    for (const button of [auto, lock, t.find("photo")]) {
      assert.ok(button.getAttribute("aria-label").toLowerCase().includes(button.textContent.toLowerCase()),
        `${button.textContent} must remain usable by its visible name`);
      assert.equal(button.type, "button", "native button activation remains available");
    }
    assert.match(auto.getAttribute("aria-label"), /TV director choose the driver and camera/);
    assert.match(lock.getAttribute("aria-label"), /keep following the selected driver and camera/);
  };
  labels();
  assert.equal(auto.getAttribute("aria-pressed"), "true");
  assert.equal(lock.getAttribute("aria-pressed"), "false");
  lock.dispatch("click");
  assert.deepEqual(t.actions, [["lock", true]], "FOLLOW LOCK still delegates its existing action");
  assert.equal(auto.getAttribute("aria-pressed"), "false");
  assert.equal(lock.getAttribute("aria-pressed"), "true");
  labels();
  auto.dispatch("click");
  assert.deepEqual(t.actions, [["lock", true], ["auto", true]], "AUTO still delegates its existing action");
  assert.equal(auto.getAttribute("aria-pressed"), "true");
  assert.equal(lock.getAttribute("aria-pressed"), "false");
  labels();
  assert.equal(t.state.paused, true);
  assert.equal(t.state.follow, "AAA");
  assert.deepEqual(t.seeks, [], "naming and ownership actions do not seek the replay");
  t.ui.stop();
});

test("WATCH event availability writes only on change and updates at both seek boundaries", () => {
  const t = setup({ raf: false, events: [
    { t: 18, lap: 1, text: "First event" }, { t: 50, lap: 2, text: "Last event" },
  ] });
  const prev = t.find("prev"), next = t.find("next"), writes = [];
  for (const [key, el] of [["prev", prev], ["next", next]]) {
    let value = el.disabled;
    Object.defineProperty(el, "disabled", {
      get: () => value,
      set(v) { writes.push([key, v]); value = v; },
    });
  }
  assert.equal(prev.disabled, true); assert.equal(next.disabled, false);
  for (let i = 0; i < 100; i++) t.ui.tick(0.1);
  assert.deepEqual(writes, [], "a paused replay must not mutate unchanged disabled attributes");
  t.state.T = 11; t.ui.paint();
  assert.deepEqual(writes, [], "the previous event is unavailable at the exact one-second margin");
  t.state.T = 11.01; t.ui.paint();
  assert.deepEqual(writes, [["prev", false]], "crossing the previous-event boundary enables it immediately");
  t.state.T = 41; t.ui.paint();
  assert.deepEqual(writes, [["prev", false], ["next", true]], "the final event disables NEXT at the exact margin");
  t.state.T = 40.99; t.ui.paint();
  assert.deepEqual(writes.at(-1), ["next", false], "a rewind re-enables NEXT immediately");
  t.state.T = 0; t.ui.paint();
  assert.deepEqual(writes.at(-1), ["prev", true], "a rewind before the first event disables PREVIOUS");
  writes.length = 0;
  t.state.follow = "OTHER"; t.state.reel = 2; t.state.reelIdx = 1;
  t.state.broadcast.locked = true; t.state.paused = false;
  for (let i = 0; i < 50; i++) t.ui.tick(0.1);
  assert.deepEqual(writes, [], "follow, reel, director and play-state changes preserve unchanged availability");
  t.ui.stop();
});

test("50 scrub `input` events cost at most one seek (one paint) before the next frame", () => {
  const t = setup({ raf: true });
  assert.equal(t.find("event").textContent, "RACE IN PROGRESS", "a replay without highlight events has not finished");
  const seek = t.find("seek");
  for (let i = 1; i <= 50; i++) { seek.value = String(i); seek.dispatch("input"); }
  assert.ok(t.seeks.length <= 1, `seeks before the frame: ${t.seeks.length}`);
  assert.equal(t.find("time").textContent, "0:50.0", "the clock text still follows every event");
  t.flush();
  assert.deepEqual(t.seeks, [50], "one seek with the latest value");
  seek.value = "60"; seek.dispatch("input"); seek.value = "61"; seek.dispatch("change");
  assert.equal(t.seeks.at(-1), 61, "`change` seeks at once");
  t.flush();
  assert.equal(t.seeks.at(-1), 61, "a stale pending value never overwrites the committed seek");
  t.ui.stop();
});

test("releasing a painted scrub avoids a duplicate pose while paused and commits the live clock", () => {
  const t = setup({ raf: true });
  const seek = t.find("seek");
  function drag(v) { seek.value = String(v); seek.dispatch("input"); t.flush(); }
  drag(50); seek.dispatch("change");
  assert.deepEqual(t.seeks, [50], "release at the painted time needs no second seek");
  drag(51); seek.value = "52"; seek.dispatch("change");
  assert.deepEqual(t.seeks, [50, 51, 52], "release can supply a final value between frames");
  t.state.paused = false;
  drag(60); t.state.T += 0.1; seek.dispatch("change");
  assert.deepEqual(t.seeks.slice(-2), [60, 60], "restore the chosen time if playback advanced");
  t.ui.stop();
});

test("a frame that fires after stop() seeks nothing", () => {
  const t = setup({ raf: true });
  const seek = t.find("seek");
  seek.value = "7"; seek.dispatch("input");
  assert.equal(t.frames.length, 1, "scrub armed one rAF");
  t.ui.stop();
  assert.deepEqual(t.cancelled, [1], "stop() cancelAnimationFrames the scrub");
  t.flush();
  assert.deepEqual(t.seeks, []);
});

test("without requestAnimationFrame the scrub still seeks (no lost input)", () => {
  const t = setup({ raf: false });
  const seek = t.find("seek");
  seek.value = "12"; seek.dispatch("input");
  assert.deepEqual(t.seeks, [12]);
  t.ui.stop();
});


test("WATCH chapters name each lap, clock and event, seek with lead-in and preserve ownership", () => {
  const events = [{ t: 3, lap: 1, text: "Start" }, { t: 90, lap: 2, text: "Safety car" }, { t: 99, lap: 3, text: "Pit stop" }];
  const t = setup({ raf: true, events });
  assert.equal(t.find("chapters").hidden, false);
  assert.equal(t.find("chapter-jump").disabled, true, "blank choice cannot jump");
  const pick = t.find("chapter");
  assert.equal(pick.getAttribute("aria-label"), "RACE EVENT");
  assert.deepEqual(pick.children.slice(1).map(o => o.textContent), ["L1 · 0:03 · Start", "L2 · 1:30 · Safety car", "L3 · 1:39 · Pit stop"]);
  for (const paused of [true, false]) {
    t.state.paused = paused; t.state.broadcast.locked = true;
    const seek = t.find("seek"); seek.value = "20"; seek.dispatch("input");
    for (const [i, target] of [[0, 0], [1, 82], [2, 91]]) {
      pick.value = String(i); pick.dispatch("change");
      assert.equal(t.seeks.at(-1), target);
      assert.equal(pick.value, String(i), "native select retains the chapter for the next ArrowDown");
      const jump = t.find("chapter-jump");
      assert.equal(jump.disabled, false);
      const count = t.seeks.length;
      jump.dispatch("click");
      assert.equal(t.seeks.length, count + 1, "repeat action seeks once without changing selection");
      assert.equal(t.seeks.at(-1), target);
      assert.equal(pick.value, String(i));
      assert.equal(t.state.paused, paused); assert.equal(t.state.follow, "AAA");
      assert.equal(t.state.broadcast.locked, true);
    }
    t.flush(); assert.equal(t.seeks.at(-1), 91, "pending scrub cannot overwrite chapter");
  }
  pick.value = ""; const count = t.seeks.length; pick.dispatch("change");
  assert.equal(t.seeks.length, count, "blank choice does not seek");
  assert.equal(t.find("chapter-jump").disabled, true);
  t.ui.stop(); t.ui.start();
  assert.equal(t.find("chapter-jump").disabled, true, "re-entry starts with no selected chapter");
  assert.equal(t.find("chapter").children.length, 4, "re-entry rebuilds exactly one event choice set");
});

test("empty or invalid WATCH events hide chapters", () => {
  const empty = setup({ raf: false });
  assert.equal(empty.find("chapters").hidden, true);
  assert.equal(empty.find("chapter-jump").disabled, true);
  assert.equal(setup({ raf: false, events: [{ t: NaN, lap: 1, text: "Unknown" }] }).find("chapters").hidden, true);
});

test("the timeline reaches footage before lights-out (#2202)", () => {
  const t = setup({ raf: false, startT: -10 });
  const seek = t.find("seek");
  assert.equal(seek.min, "-10");
  seek.value = "-10"; seek.dispatch("change");
  assert.deepEqual(t.seeks, [-10]);
  assert.equal(seek.value, "-10", "the slider is not clamped at 0");
  t.ui.stop();
  assert.equal(setup({ raf: false }).find("seek").min, "0", "no pre-start footage: the timeline starts at 0");
});

test("WATCH shows time before lights-out while scrubbing and when paused", () => {
  const t = setup({ raf: true, startT: -10 });
  const seek = t.find("seek"), time = t.find("time");
  t.document.activeElement = seek;
  for (const [value, label] of [["-8", "−0:08.0"], ["-0.2", "−0:00.2"], ["0", "0:00.0"], ["1.2", "0:01.2"]]) {
    seek.value = value;
    seek.dispatch("input");
    assert.equal(time.textContent, label, "scrub preview at " + value);
    t.flush();
    seek.dispatch("change");
    assert.equal(time.textContent, label, "committed clock at " + value);
    assert.equal(seek.getAttribute("aria-valuetext"), label + " of 1:40", "spoken clock at " + value);
  }
  t.ui.stop();
});

test("WATCH scrubs reach both fractional recording endpoints exactly once", () => {
  const startT = Math.fround(-5.03), duration = Math.fround(299.94);
  const t = setup({ raf: true, startT, duration });
  const seek = t.find("seek");
  assert.equal(seek.step, "0.1");
  for (const [bound, time] of [["min", startT], ["max", duration]]) {
    seek.value = seek[bound];
    seek.dispatch("input");
    t.flush();
    seek.dispatch("change");
    assert.equal(t.seeks.at(-1), time, `the ${bound} position reaches the exact recording time`);
    assert.equal(seek.value, seek[bound], `pausing at ${bound} keeps the thumb at the endpoint`);
  }
  assert.deepEqual(t.seeks, [startT, duration]);
  t.ui.stop();
});

test("WATCH endpoint hold keeps the slider, elapsed and spoken clock at duration", () => {
  const t = setup({ raf: false, duration: 30.4 });
  const seek = t.find("seek");
  seek.value = seek.max;
  seek.dispatch("change");
  assert.deepEqual(t.seeks, [30.4]);

  t.state.paused = false;
  t.state.T = 33.1;
  t.ui.tick(0.1);
  assert.equal(seek.value, seek.max);
  assert.equal(t.find("time").textContent, "0:30");
  assert.equal(seek.getAttribute("aria-valuetext"), "0:30 of 0:30", "playback keeps whole seconds");
  assert.equal(t.state.T, 33.1, "the results hold keeps its own clock");
  assert.deepEqual(t.seeks, [30.4], "painting the endpoint does not seek the replay");
  t.ui.stop();
});

test("WATCH announces the endpoint when the timeline stays focused during playback", () => {
  const t = setup({ raf: false, duration: 30.001 });
  const seek = t.find("seek");
  t.state.T = 28;
  t.ui.tick(0.1);
  t.document.activeElement = seek;
  t.state.paused = false;
  t.state.T = 29;
  t.ui.tick(0.1);
  assert.equal(seek.getAttribute("aria-valuetext"), "0:28.0 of 0:30.00", "in-range playback stays quiet");
  t.state.T = t.state.duration;
  t.ui.tick(0.1);
  assert.equal(seek.value, seek.max);
  assert.equal(seek.getAttribute("aria-valuetext"), "0:30 of 0:30", "the endpoint updates even with focus");
  t.ui.stop();
});

test("WATCH paused steps change the visible and spoken time by one tenth in both directions", () => {
  const t = setup({ raf: true, startT: -10, duration: 30 });
  const seek = t.find("seek"), time = t.find("time");
  t.document.activeElement = seek;
  const step = (v) => {
    seek.value = String(v); seek.dispatch("input");
    const preview = time.textContent;
    t.flush(); seek.dispatch("change");
    assert.equal(time.textContent, preview, "the preview and the committed clock agree at " + v);
    assert.equal(seek.getAttribute("aria-valuetext"), preview + " of 0:30");
    return preview;
  };
  const stops = [-0.2, -0.1, 0, 2.9, 3, 3.1, 3.2, 3.9, 4];
  const labels = ["−0:00.2", "−0:00.1", "0:00.0", "0:02.9", "0:03.0", "0:03.1", "0:03.2", "0:03.9", "0:04.0"];
  assert.deepEqual(stops.map(step), labels);
  assert.deepEqual(stops.slice().reverse().map(step), labels.slice().reverse());
  t.state.paused = false; t.state.T = 5.7; t.ui.paint();
  assert.equal(time.textContent, "0:05", "playback returns to whole seconds");
  assert.equal(seek.getAttribute("aria-valuetext"), "−0:00.2 of 0:30", "focused playback stays quiet");
  seek.value = "6.4"; seek.dispatch("input");
  assert.equal(time.textContent, "0:06", "a scrub during playback keeps whole seconds");
  t.ui.stop();
});

test("WATCH steps on and off a fractional recording bound always change the time", () => {
  for (const [startT, duration] of [[-5.03, 299.94], [-5.004, 299.904], [Math.fround(-5.1), Math.fround(30.1)]]) {
    const t = setup({ raf: true, startT, duration });
    const seek = t.find("seek"), time = t.find("time");
    for (const [bound, inward, exact] of [["min", 0.1, startT], ["max", -0.1, duration]]) {
      const seen = [];
      for (const i of [0, 1, 2, 1, 0]) {
        seek.value = String(+seek[bound] + i * inward);
        const chosen = seek.value;
        seek.dispatch("input"); t.flush(); seek.dispatch("change");
        assert.equal(seek.value, chosen, `the thumb stays where it was put: ${bound} of ${startT}..${duration}, step ${i}`);
        assert.ok(seek.getAttribute("aria-valuetext").startsWith(time.textContent + " of "));
        if (i === 0) assert.equal(t.seeks.at(-1), exact);
        seen.push(time.textContent);
      }
      assert.equal(new Set(seen.slice(0, 3)).size, 3, seen.join(" "));
      assert.deepEqual(seen.slice(3), [seen[1], seen[0]], "reverse stepping is symmetric");
    }
    t.ui.stop();
  }
});

test("WATCH stable pause writes the clock and spoken value once", () => {
  const t = setup({ raf: false, startT: -5.03, duration: 299.94 });
  const seek = t.find("seek"), time = t.find("time");
  const writes = [], setAttribute = seek.setAttribute;
  let text = time.textContent;
  Object.defineProperty(time, "textContent", { get: () => text, set(v) { writes.push(v); text = v; } });
  seek.setAttribute = (k, v) => { writes.push(v); setAttribute(k, v); };
  for (const [T, label] of [[12.33, "0:12.3"], [299.94, "4:59.94"], [-5.03, "−0:05.03"]]) {
    t.state.T = T; writes.length = 0;
    for (let i = 0; i < 100; i++) t.ui.tick(0.1);
    assert.deepEqual(writes, [label + " of 4:59.94", label]);
  }
  t.ui.stop();
});

test("WATCH paused paint avoids repeated writes on a fractional timeline", () => {
  const t = setup({ raf: false, startT: -5.03, duration: 299.94 });
  const seek = t.find("seek");
  t.state.T = 12.33;
  t.ui.paint();
  const writes = seek.rangeWrites;
  for (let i = 0; i < 100; i++) t.ui.tick(0.1);
  assert.equal(seek.rangeWrites, writes, "an unchanged replay time writes no slider value");
  t.state.T = 12.41;
  t.ui.paint();
  assert.equal(seek.rangeWrites, writes + 1, "a new tenth of a second still moves the slider");
  t.ui.stop();
});


test("WATCH chapter lead-in includes available footage before lights-out", () => {
  const t = setup({ raf: false, startT: -10, events: [{ t: 3, lap: 1, text: "Opening pass" }] });
  const chapter = t.find("chapter"); chapter.value = "0"; chapter.dispatch("change");
  assert.deepEqual(t.seeks, [-5]);
  t.ui.stop();
});

test("WATCH More yields to hidden layers and dismisses on Escape, outside tap or tab away", () => {
  const hooks = {};
  const { ui, find } = setup({ hooks });
  const more = find("more"), summary = more.children[0];
  let focused = 0;
  summary.focus = () => { focused++; };
  more.hidden = false; more.open = true;
  more.contains = node => node === summary;
  more.getClientRects = () => [];
  assert.equal(hooks.escape({}), false, "a hidden transport leaves Escape to the foreground screen");
  more.getClientRects = () => [{}];
  assert.equal(hooks.escape({ defaultPrevented: true }), false);
  hooks.pointerdown({ target: summary });
  assert.equal(more.open, true, "a native summary click still toggles normally");
  assert.equal(hooks.escape({}), true);
  assert.equal(more.open, false);
  assert.equal(hooks.escape({}), false, "the next Escape can pause the race");
  for (const type of ["pointerdown", "focusin"]) {
    more.open = true;
    hooks[type]({ target: find("play") });
    assert.equal(more.open, false);
  }
  assert.equal(focused, 1, "only Escape returns focus to the summary");
  ui.stop();
  assert.deepEqual(hooks, {}, "teardown releases the claims and document listeners");
});

test("a WATCH tick between a scrub input and its frame keeps the chosen time visible and spoken", () => {
  const t = setup({ raf: true, startT: -1.03, duration: 9.94 });
  const seek = t.find("seek"), time = t.find("time");
  t.document.activeElement = seek;
  for (const [value, target, label, total, paused] of [
    [seek.min, -1.03, "−0:01.03", "0:09.94", true],
    [seek.max, 9.94, "0:09.94", "0:09.94", true],
    ["4", 4, "0:04", "0:09", false],
  ]) {
    t.state.paused = paused;
    const before = t.seeks.length;
    seek.value = value; seek.dispatch("input");
    t.ui.tick(0.1);
    assert.equal(time.textContent, label);
    assert.equal(seek.getAttribute("aria-valuetext"), label + " of " + total);
    assert.equal(t.seeks.length, before, "the tick does not seek early");
    t.flush();
    assert.deepEqual(t.seeks.slice(before), [target]);
    t.ui.tick(0.1);
    assert.equal(time.textContent, label, "the posed clock agrees with the preview");
    seek.dispatch("change");
  }
  seek.value = "6"; seek.dispatch("input");
  t.document.activeElement = null; seek.dispatch("blur");
  assert.equal(time.textContent, "0:06", "leaving the slider before the frame keeps the chosen time");
  assert.equal(seek.value, "6", "the thumb stays with the clock");
  t.flush();
  t.state.T = 7; t.ui.tick(0.1);
  assert.equal(time.textContent, "0:07", "the clock follows playback again after the seek");
  t.ui.stop();
});
