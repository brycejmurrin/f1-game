// @ts-check
// Gamepad input tests for js/input/input.js (W3C Gamepad API, "standard" mapping).
//
// These mock navigator.getGamepads() with a synthetic pad snapshot, call the
// once-per-frame Input.poll(), then read the public Input surface the game loop
// uses (steer / throttle / braking and the edge-triggered consume* latches).
// No race needs to start — the input module is wired by Input.init() at load.
// Imports from ./fixtures.js, NOT from @playwright/test, so a failure attaches
// apex-state / apex-logs / page-console — a bare "expected 43 to be greater than
// 50" arrives with the car's state and the retained log ring beside it.
import { test, expect, BOOT_MS } from "../helpers/fixtures.js";

// Build a standard-mapping gamepad with the given left-stick X/Y (axes 0/1)
// and a sparse {index: value} button map, install it as the sole connected
// pad, then poll. Returns whatever `read` extracts from the page afterwards.
async function poll(page, { axisX = 0, axisY = 0, axisRX = 0, axisRY = 0, buttons = {}, connected = true } = {}, read) {
  return page.evaluate(
    ({ axisX, axisY, axisRX, axisRY, buttons, connected, readSrc }) => {
      const btns = [];
      for (let i = 0; i < 17; i++) {
        const v = buttons[i] || 0;
        btns.push({ pressed: v >= 0.5, value: v, touched: v > 0 });
      }
      const pad = connected
        ? { connected: true, mapping: "standard", axes: [axisX, axisY, axisRX, axisRY], buttons: btns }
        : null;
      navigator.getGamepads = () => [pad, null, null, null];
      window.dispatchEvent(new Event(connected ? "gamepadconnected" : "gamepaddisconnected"));
      Input.poll();
      // eslint-disable-next-line no-eval
      return (0, eval)("(" + readSrc + ")")();
    },
    { axisX, axisY, axisRX, axisRY, buttons, connected, readSrc: read.toString() }
  );
}

/* THE DRIVING LATCHES ARE NAV-GATED. Since the menus rounds made the TITLE
   overlay a nav layer, UiLayers.navOpen() is true on a freshly loaded page and
   Input.poll() routes the pad to menu navigation — which deliberately zeroes
   the pedals AND the steering (7d96bce4d: a friend race keeps simulating under
   the pause menu, and the stick navigating it was steering the car), so a pad
   cannot drive the car through an open menu. Any test
   that wants the DRIVING surface has to leave the title screen first.
   One test already carried this boilerplate inline; the two trigger tests did
   not, and had been failing ever since the gate landed — reading 0 throttle and
   calling it a regression in the trigger code. */
async function startRaceForPad(page) {
  await page.evaluate(() => window.__apex.race("monza"));
  await page.waitForFunction(() => {
    try { return window.__apex.info().track === "monza"; } catch (_) { return false; }
  }, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => { window.__apex.go(); Input.reset(); });
  expect(await page.evaluate(() => window.UiLayers.navOpen())).toBe(false);
}

/* Two cases here need more than the project's shared 120 s, and say so rather
   than reporting a bare "Test timeout exceeded".
   Every poll() is a page.evaluate against a live, rendering page, which costs
   ~15 s under SwiftShader; the edge-trigger case makes eleven of them after
   starting a race, and the HUD-button case pays a real Playwright click (which
   it needs - a programmatic .click() would not move focus, and focus is what it
   asserts). Measured 168 s and 166 s on this container. actionTimeout stays
   60 s, so a genuinely stuck locator still fails in a minute. */
test.describe.configure({ timeout: 300_000 });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  // Input.ready() alone is not enough here: several cases call __apex.race
  // immediately, and bootAgentSurface fills __apex AFTER Input.init (the
  // await that follows the sync stretch). Waiting only for ready() left
  // startRaceForPad reading null on CI's selected-specs shard.
  await page.waitForFunction(
    () => typeof Input !== "undefined" && Input.ready && Input.ready() && window.__apex != null,
    null,
    { polling: 100, timeout: BOOT_MS },
  );
  // clear any latched edges / held keys between cases
  await page.evaluate(() => Input.reset());
});

test("an idle pad does not steer and is reported connected", async ({ page }) => {
  const r = await poll(page, { axisX: 0 }, () => ({
    steer: Input.steer(),
    connected: Input.padConnected,
  }));
  expect(r.connected).toBe(true);
  expect(Math.abs(r.steer)).toBeLessThan(0.001);
});

test("left-stick deflection steers, with a centre dead zone", async ({ page }) => {
  await startRaceForPad(page);   // steering is nav-gated too (see startRaceForPad)
  const full = await poll(page, { axisX: -1 }, () => Input.steer());
  expect(full).toBeLessThan(-0.9);

  const right = await poll(page, { axisX: 1 }, () => Input.steer());
  expect(right).toBeGreaterThan(0.9);

  // Inside the dead zone -> no steer. It is 0.05 now, not 0.14: the old value
  // was 3-7x what racing games ship (F1 defaults every axis to 0, ACC 2-4 %,
  // Forza 5) and threw away the band an F1 car's small corrections live in.
  const dz = await poll(page, { axisX: 0.03 }, () => Input.steer());
  expect(Math.abs(dz)).toBeLessThan(0.001);
  // ...and just past it the output RAMPS from zero rather than stepping to the
  // dead-zone value, which is the whole point of rescaling.
  const edge = await poll(page, { axisX: 0.07 }, () => Input.steer());
  expect(Math.abs(edge)).toBeGreaterThan(0);
  expect(Math.abs(edge)).toBeLessThan(0.05);
});

test("the d-pad ramps to full lock instead of teleporting there", async ({ page }) => {
  // It used to assign ax = +/-1 outright, bypassing the digital ramp every
  // other digital source goes through - so a d-pad tap at 300 km/h was an
  // instant full-lock input. One frame of hold is a small angle now; holding
  // it still reaches the rail.
  await startRaceForPad(page);
  // Pin the digital rack: a loaded runner + ADAPTIVE BUTTONS at race speed
  // can leave a wall-clock 700 ms hold short of the rail (CI measured 0.78).
  // The contract under test is "holding reaches full lock", not "in 700 ms".
  await page.evaluate(() => {
    Input.setAdaptiveButtons(false);
    Input.setKeyRampIn(4);
  });
  const oneFrame = await poll(page, { buttons: { 15: 1 } }, () => Input.steer());
  expect(oneFrame).toBeLessThan(0.5);
  // Drive 42 fixed physics steps. Polling samples the held direction; steer()
  // advances the digital ramp by the simulation time of each step.
  const held = await page.evaluate(() => {
    const btns = [];
    for (let i = 0; i < 17; i++) btns.push({ pressed: i === 15, value: i === 15 ? 1 : 0 });
    navigator.getGamepads = () => [{ connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: btns }, null, null, null];
    for (let i = 0; i < 42; i++) { Input.poll(); Input.steer(1 / 60); }
    return Input.steer(1 / 60);
  });
  expect(held).toBeGreaterThan(0.9);
});

test("triggers and face buttons drive throttle / brake", async ({ page }) => {
  await startRaceForPad(page);
  const rt = await poll(page, { buttons: { 7: 1 } }, () => Input.throttle());
  expect(rt).toBe(true);
  const a = await poll(page, { buttons: { 0: 1 } }, () => Input.throttle());
  expect(a).toBe(true);
  const lt = await poll(page, { buttons: { 6: 1 } }, () => Input.braking());
  expect(lt).toBe(true);
  // a barely-touched trigger (below threshold) does not count
  const soft = await poll(page, { buttons: { 7: 0.05 } }, () => Input.throttle());
  expect(soft).toBe(false);
});

test("face/shoulder buttons fire edge-triggered actions exactly once", async ({ page }) => {
  await startRaceForPad(page);
  // establish the released baseline so the next poll sees a rising edge
  await poll(page, { buttons: {} }, () => true);
  // press X (boost) — one rising edge
  const first = await poll(page, { buttons: { 2: 1 } }, () => Input.consumeBoostToggle());
  expect(first).toBe(true);
  // still held → no new edge
  const held = await poll(page, { buttons: { 2: 1 } }, () => Input.consumeBoostToggle());
  expect(held).toBe(false);

  await poll(page, { buttons: {} }, () => true);
  const ot = await poll(page, { buttons: { 3: 1 } }, () => Input.consumeOvertake());
  expect(ot).toBe(true);

  await poll(page, { buttons: {} }, () => true);
  const up = await poll(page, { buttons: { 5: 1 } }, () => Input.consumeShiftUp());
  expect(up).toBe(true);

  await poll(page, { buttons: {} }, () => true);
  const down = await poll(page, { buttons: { 4: 1 } }, () => Input.consumeShiftDown());
  expect(down).toBe(true);

  await poll(page, { buttons: {} }, () => true);
  // CAM cycles on the RELEASE of a tap (#6271: a 340 ms hold opens the picker
  // instead). Press and release in ONE evaluate so no frame-loop poll can age
  // the press past the hold threshold in between.
  const cam = await poll(page, { buttons: { 8: 1 } }, () => {
    const onPress = Input.consumeCameraCycle();
    navigator.getGamepads()[0].buttons[8] = { pressed: false, value: 0, touched: false };
    Input.poll();
    return { onPress, onRelease: Input.consumeCameraCycle(), menu: Input.consumeCameraMenu() };
  });
  expect(cam).toEqual({ onPress: false, onRelease: true, menu: false });
});

test("on the title overlay the pad routes to menu-nav, never the driving latches", async ({ page }) => {
  // The routing truth the test above works around: a fresh page sits on the
  // title overlay, which IS a nav layer, so a face-button edge must arm no
  // driving latch. This is what keeps a pad press on the menu from also
  // firing a boost/shift the moment a race later starts.
  expect(await page.evaluate(() => window.UiLayers.navOpen())).toBe(true);
  await poll(page, { buttons: {} }, () => true);
  const boost = await poll(page, { buttons: { 2: 1 } }, () => Input.consumeBoostToggle());
  expect(boost).toBe(false);
});

test("disconnecting a held driving pad clears controls and reconnects neutrally", async ({ page }) => {
  await startRaceForPad(page);
  await page.evaluate(() => window.__apex.headless(true));
  const held = await poll(page, { axisX: -1, buttons: { 7: 1 } }, () => ({
    steer: Input.steer(), throttle: Input.throttle(), level: Input.throttleLevel(),
  }));
  expect(held.steer).toBeLessThan(-0.9);
  expect(held.throttle).toBe(true);
  expect(held.level).toBeGreaterThan(0.9);
  const cleared = await poll(page, { connected: false }, () => ({
    connected: Input.padConnected, steer: Input.steer(), throttle: Input.throttle(),
    throttleLevel: Input.throttleLevel(), brake: Input.braking(), brakeLevel: Input.brakeLevel(),
  }));
  expect(cleared).toEqual({ connected: false, steer: 0, throttle: false, throttleLevel: 0, brake: false, brakeLevel: 0 });
  // Losing the last pad pauses a race. Reconnecting must not replay the old pedal.
  const neutral = await poll(page, {}, () => ({ connected: Input.padConnected, steer: Input.steer(), throttle: Input.throttle() }));
  expect(neutral).toEqual({ connected: true, steer: 0, throttle: false });
  await expect(page.locator("#pausemenu")).toBeVisible();
  await page.locator("#pm-resume").click();
  const resumed = await poll(page, { axisX: 1, buttons: { 7: 0.75 } }, () => ({ steer: Input.steer(), throttle: Input.throttleLevel() }));
  expect(resumed.steer).toBeGreaterThan(0.9);
  expect(resumed.throttle).toBeGreaterThan(0.5);
});

test("a transient getGamepads() hole recovers WITHOUT a gamepadconnected event", async ({ page }) => {
  // gamepadconnected only fires on connection / first input — it never
  // re-fires for a pad that stayed plugged in. A one-frame null (focus loss,
  // a second pad's unplug, a stale slot) therefore used to latch padConnected
  // false for the rest of the session. The poll now re-probes on a ~1 s
  // throttle while disconnected.
  await startRaceForPad(page);   // the steer read below is nav-gated
  await poll(page, { axisX: -1 }, () => Input.steer());          // pad live
  const r = await page.evaluate(() => {
    navigator.getGamepads = () => [null, null, null, null];      // transient hole
    Input.poll();
    const dropped = Input.padConnected;
    const pad = { connected: true, mapping: "standard", axes: [-1, 0, 0, 0],
                  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })) };
    navigator.getGamepads = () => [pad, null, null, null];       // pad back, NO event
    for (let i = 0; i < 65; i++) Input.poll();                   // > the 60-frame re-probe throttle
    return { dropped, recovered: Input.padConnected, steer: Input.steer() };
  });
  expect(r.dropped).toBe(false);
  expect(r.recovered).toBe(true);
  expect(r.steer).toBeLessThan(-0.9);
});

test("keyboard driving remains active after using a HUD button", async ({ page }) => {
  await page.evaluate(() => window.__apex.race("monza", "day", "dry"));
  await page.waitForFunction(() => window.__apex.info().track === "monza", null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => {
    window.__apex.go();
    Input.reset();
  });
  /* FOCUS IT AND ACTIVATE IT OURSELVES, rather than through a Playwright click.
     What this test guards is "a HUD control has FOCUS and the driving keys keep
     working" — the focus is the whole precondition, the click is just how a
     player gets there. A real locator click stalls on actionability against a
     rendering page (measured: the full 60 s actionTimeout on a #btn-cam that
     resolved immediately; docs/TESTING.md prices a Playwright click at 80-113 s
     here against 0.3-0.6 s for a DOM one), and a bare .click() would not focus
     a button — so do both, explicitly, and assert the state that matters. */
  const camera = page.getByRole("button", { name: "Camera" });
  await page.waitForFunction(() => {
    const b = document.getElementById("btn-cam");
    return !!b && !b.hidden;
  }, null, { polling: 100, timeout: 30_000 });
  await page.evaluate(() => {
    const b = document.getElementById("btn-cam");
    b.focus();
    b.click();
  });
  await expect(camera).toBeFocused();

  await page.keyboard.down("KeyW");
  expect(await page.evaluate(() => Input.throttle())).toBe(true);
  await page.keyboard.up("KeyW");
  expect(await page.evaluate(() => Input.throttle())).toBe(false);
});

async function holdKeyboardPointerAndTouch(page) {
  return page.evaluate(() => {
    Input.setSteerMode("touch");
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowDown", bubbles: true }));
    document.getElementById("btn-throttle").dispatchEvent(
      new PointerEvent("pointerdown", { pointerId: 41, bubbles: true })
    );
    // Touch steering is an anchored DRAG, so holding lock takes a touchstart to
    // set the anchor and a touchmove to displace from it — a bare touchstart is
    // (correctly) worth zero steering. See tests/specs/touch-steer.spec.js.
    const send = (type, x) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "changedTouches", { value: [{ identifier: 7, clientX: x, clientY: 200 }] });
      document.getElementById("game").dispatchEvent(e);
    };
    send("touchstart", 10);
    send("touchmove", window.innerWidth + 4000);   // well past full lock, then clamped
    return { brake: Input.braking(), throttle: Input.throttle(), steer: Input.steer() };
  });
}

test("window blur releases held keyboard, pointer, and touch input", async ({ page }) => {
  const held = await holdKeyboardPointerAndTouch(page);
  expect(held).toEqual({ brake: true, throttle: true, steer: 1 });

  const released = await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    return { brake: Input.braking(), throttle: Input.throttle(), steer: Input.steer() };
  });
  expect(released).toEqual({ brake: false, throttle: false, steer: 0 });
});

test("blur and hidden release remote steering until a fresh sample", async ({ page }) => {
  await startRaceForPad(page);
  const states = await page.evaluate(() => {
    const sample = (steer) => Input.remoteSample({ source: "phone", steer, thr: 1, brk: 1 });
    const state = () => ({ active: Input.remoteActive(), steers: Input.remoteSteers(),
      steer: Input.steer(), throttle: Input.throttle(), brake: Input.braking() });
    sample(0.8);
    const held = state();
    window.dispatchEvent(new Event("blur"));
    const blurred = state();
    sample(0);
    const resumed = state();
    sample(0.8);
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    return { held, blurred, resumed, hidden: state() };
  });
  expect(states.held.active).toBe(true);
  expect(states.held.steer).toBeGreaterThan(0);
  expect(states.held.throttle).toBe(true);
  const released = { active: false, steers: false, steer: 0, throttle: false, brake: false };
  expect(states.blurred).toEqual(released);
  expect(states.hidden).toEqual(released);
  expect(states.resumed.active).toBe(true);
  expect(states.resumed.steers).toBe(true);
  expect(states.resumed.steer).toBe(0);
});

test("document becoming hidden releases held keyboard, pointer, and touch input", async ({ page }) => {
  const held = await holdKeyboardPointerAndTouch(page);
  expect(held).toEqual({ brake: true, throttle: true, steer: 1 });

  const released = await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    return { brake: Input.braking(), throttle: Input.throttle(), steer: Input.steer() };
  });
  expect(released).toEqual({ brake: false, throttle: false, steer: 0 });
});

/* ---------------------------------------------------------------------------
 * GAMEPAD MENU NAVIGATION — the UWP gamepad/keyboard-parity mapping settled in
 * docs/research/PLATFORM-INPUT-NOTES.md §8, shipped in js/input/input.js
 * (padNavPoll / padActivate / padEscape / padSeedFocus). pollGamepad() dispatches REAL
 * synthetic KeyboardEvents at `document` when UiLayers.anyOpen() is true, so
 * these tests exercise the same seam a keyboard uses — js/ui/menu-nav.js and
 * js/ui/modal.js — rather than a second focus-mover. A newly-open menu
 * seeds one ArrowDown without waiting for a D-pad press (UWP "one focus visual
 * should always be visible"); menu sticks use PAD_NAV_DEADZONE (0.22), larger
 * than driving's PAD_DEADZONE (0.14).
 * ------------------------------------------------------------------------- */

async function openSelectForPad(page) {
  // BOOT_MS on both — this is a copy of menu-keyboard.spec.js's openSelect and
  // inherited its two unmeasured 8 s budgets. Same predicate, same starved
  // SwiftShader main thread, same fix; every other wait in this file already
  // reads BOOT_MS.
  await page.evaluate(() => document.getElementById("mb-race").click());
  await page.waitForFunction(() => !document.getElementById("select").hidden, null, { polling: 100, timeout: BOOT_MS });
  await page.waitForFunction(() => document.querySelectorAll("#sel-tracks .track-row").length > 5, null, { polling: 100, timeout: BOOT_MS });
}

// test.beforeEach (top of file) already did page.goto + Input.reset for every
// test in this file, including this describe block — no extra setup needed.
test.describe("Gamepad menu navigation", () => {
  test("D-pad down moves focus onto the open menu", async ({ page }) => {
    await openSelectForPad(page);
    await page.evaluate(() => document.activeElement.blur());
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

    await poll(page, { buttons: { 13: 1 } }, () => true);   // d-pad down
    expect(await page.evaluate(() =>
      document.getElementById("select").contains(document.activeElement))).toBe(true);
  });

  test("the left stick navigates too, past the steering dead zone", async ({ page }) => {
    await openSelectForPad(page);
    await page.evaluate(() => document.activeElement.blur());

    // axis 1 is left-stick Y; +1 is "down" on the standard mapping.
    await poll(page, { axisY: 1 }, () => true);
    expect(await page.evaluate(() =>
      document.getElementById("select").contains(document.activeElement))).toBe(true);
  });

  test("D-pad left, right and up also seed focus", async ({ page }) => {
    await openSelectForPad(page);
    for (const btn of [14, 15, 12]) {
      await page.evaluate(() => document.activeElement.blur());
      await poll(page, { buttons: { [btn]: 1 } }, () => true);
      expect(await page.evaluate(() =>
        document.getElementById("select").contains(document.activeElement))).toBe(true);
    }
  });

  test("the right stick navigates when the left stick is centred", async ({ page }) => {
    await openSelectForPad(page);
    await page.evaluate(() => document.activeElement.blur());
    await poll(page, { axisRY: 1 }, () => true);
    expect(await page.evaluate(() =>
      document.getElementById("select").contains(document.activeElement))).toBe(true);
  });

  // A DRIVING test that happens to live in this describe block: pedal travel
  // is not menu navigation, so it needs the car, not an open menu.
  test("trigger travel is analog", async ({ page }) => {
    await startRaceForPad(page);
    // A rescaled dead zone (input.js PAD_PEDAL_DZ 0.12), not a 0.12 gate:
    // travel ramps from 0 at the dead zone to 1 at the stop, no 12 % step.
    const pedal = (v) => (v - 0.12) / (1 - 0.12);
    const rt = await poll(page, { buttons: { 7: 0.4 } }, () => Input.throttleLevel());
    expect(rt).toBeCloseTo(pedal(0.4), 2);
    const lt = await poll(page, { buttons: { 6: 0.55 } }, () => Input.brakeLevel());
    expect(lt).toBeCloseTo(pedal(0.55), 2);
  });

  test("A activates the focused control", async ({ page }) => {
    await openSelectForPad(page);
    const picked = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("#sel-tracks .track-row")];
      const row = rows.find((r) => !r.classList.contains("active"));
      row.focus();
      return row.textContent.trim().replace(/\s+/g, " ").slice(0, 20);
    });
    await poll(page, { buttons: { 0: 1 } }, () => true);   // A
    // The click lands the pick: wait for the active row to become the focused one.
    await expect.poll(() => page.evaluate(() =>
      (document.querySelector("#sel-tracks .track-row.active") || {}).textContent
        ?.trim().replace(/\s+/g, " ").slice(0, 20)), { timeout: 5000 }).toBe(picked);
  });

  test("A seeds focus rather than clicking when nothing is focused yet", async ({ page }) => {
    await openSelectForPad(page);
    await page.evaluate(() => document.activeElement.blur());
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

    await poll(page, { buttons: { 0: 1 } }, () => true);   // A, nothing focused
    expect(await page.evaluate(() =>
      document.getElementById("select").contains(document.activeElement))).toBe(true);
  });

  test("B closes a plain-div screen via its data-esc-close control", async ({ page }) => {
    await openSelectForPad(page);
    await poll(page, { buttons: { 1: 1 } }, () => true);   // B
    // The close runs through vt() (view transition or its fallback): wait for it.
    await expect(page.locator("#select")).toBeHidden();
    expect(await page.evaluate(() => document.getElementById("select").hidden)).toBe(true);
    expect(await page.evaluate(() => document.getElementById("overlay").hidden)).toBe(false);
  });

  /* THE ONE THAT ISN'T OBVIOUS. A native <dialog>'s "Escape closes it" is a
     browser DEFAULT ACTION tied to a TRUSTED key event (Chromium's
     CloseWatcher takes the key's release — PLATFORM-INPUT-NOTES.md §1) and
     does NOT fire for a synthetic, untrusted KeyboardEvent — measured directly
     against a bare <dialog> with no listeners while building this feature.
     B must instead dispatch the `cancel` Event TopModal already listens for
     on every dialog.screen (js/ui/modal.js wire()), which is what this
     pins: that #pausemenu (a real <dialog>) actually closes. */
  test("B closes a native <dialog> screen (pause menu)", async ({ page }) => {
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => {
      try { return window.__apex.info().track === "monza"; } catch (_) { return false; }
    }, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      window.__apex.park(0.1);
      const rd = document.getElementById("rotate-device"); if (rd) rd.hidden = true;
      document.getElementById("pausemenu").hidden = false;
    });
    // TopModal mirrors the `hidden` write into showModal() from a MutationObserver.
    await expect.poll(() => page.evaluate(() => document.getElementById("pausemenu").matches(":modal")),
      { timeout: 5000 }).toBe(true);
    await page.evaluate(() => Input.reset());

    await poll(page, { buttons: { 1: 1 } }, () => true);   // B
    await expect.poll(() => page.evaluate(() => document.getElementById("pausemenu").hidden),
      { timeout: 5000 }).toBe(true);
  });

  test("bumpers page the menu instead of shifting gears", async ({ page }) => {
    await openSelectForPad(page);
    await page.evaluate(() => document.getElementById("sel-go").focus());

    await poll(page, { buttons: { 5: 1 } }, () => true);   // RB
    expect(
      await page.evaluate(() => Input.consumeShiftUp()),
      "RB must not also fire the driving shift-up edge while a menu is open"
    ).toBe(false);
    expect(await page.evaluate(() =>
      document.getElementById("select").contains(document.activeElement))).toBe(true);
  });

  test("triggers dispatch PageUp/PageDown, not the driving pedals", async ({ page }) => {
    await openSelectForPad(page);
    await page.evaluate(() => {
      window.__padKeys = [];
      document.addEventListener("keydown", (e) => window.__padKeys.push(e.key), true);
    });

    await poll(page, { buttons: { 7: 1 } }, () => true);   // RT
    await poll(page, { buttons: {} }, () => true);         // release, arms the next edge
    await poll(page, { buttons: { 6: 1 } }, () => true);   // LT
    const keys = await page.evaluate(() => window.__padKeys);
    expect(keys).toContain("PageDown");
    expect(keys).toContain("PageUp");
  });

  test("RT pages the open lesson's own document (#14759)", async ({ page }) => {
    await page.setViewportSize({ width: 852, height: 393 });
    await page.locator("#mb-learn").click();
    await page.locator("#learn-open-aero").click();
    const top = () => page.evaluate(() => {
      const d = /** @type {HTMLIFrameElement} */ (document.getElementById("learn-lab")).contentDocument;
      // The frame starts as a complete about:blank: wait for the lesson itself, laid out taller than its window.
      const s = d && d.location.pathname.includes("/learn/aero/") && d.readyState === "complete" ? d.scrollingElement : null;
      return s && s.scrollHeight > s.clientHeight ? s.scrollTop : -1;
    });
    await expect.poll(top, { timeout: BOOT_MS }).toBe(0);
    await poll(page, { buttons: { 7: 1 } }, () => true);
    await poll(page, { buttons: {} }, () => true);
    await expect.poll(top).toBeGreaterThan(0);
  });

  test("gamepad drives the car normally with no menu open (regression guard)", async ({ page }) => {
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => {
      try { return window.__apex.info().track === "monza"; } catch (_) { return false; }
    }, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 40); Input.reset(); });
    // Racing, and the title/menu layers have come down.
    await page.waitForFunction(() => window.__apex.info().state === "race" && !window.UiLayers.anyOpen(),
      null, { polling: 100, timeout: 10000 });
    expect(await page.evaluate(() => window.UiLayers.anyOpen())).toBe(false);

    const r = await poll(page, { axisX: -1, buttons: { 7: 1 } }, () => ({
      steer: Input.steer(),
      throttle: Input.throttle(),
    }));
    expect(r.steer).toBeLessThan(-0.9);
    expect(r.throttle).toBe(true);

    // Shoulder/trigger buttons still drive (shift/camera), exactly as before.
    await poll(page, { buttons: {} }, () => true);
    const up = await poll(page, { buttons: { 5: 1 } }, () => Input.consumeShiftUp());
    expect(up).toBe(true);
  });

  test("a held D-pad direction repeats after the initial delay, not before", async ({ page }) => {
    await openSelectForPad(page);
    await page.evaluate(() => document.activeElement.blur());

    // First poll: the "first press" behaviour — seeds focus onto the current
    // selection, same as a real key (see MenuNav.currentItem()). Then poll
    // again with the SAME held direction in the SAME task: no real time has
    // passed, so this must NOT move focus — the repeat guard under test.
    // One evaluate, not two: poll() leaves the fake pad installed and the
    // game's own frame loop polls it every rAF, so on a slow runner the gap
    // between two round trips crossed the 450 ms delay and a repeat fired
    // "immediately" (CI run 39510411238, input 4/4: both attempts red, on
    // opposite sides of the gate).
    const { seeded, again } = await page.evaluate(() => {
      const btns = [];
      for (let i = 0; i < 17; i++) btns.push({ pressed: i === 13, value: i === 13 ? 1 : 0, touched: i === 13 });
      const pad = { connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: btns };
      navigator.getGamepads = () => [pad, null, null, null];
      window.dispatchEvent(new Event("gamepadconnected"));
      Input.poll();
      const seeded = document.activeElement.textContent;
      Input.poll();
      return { seeded, again: document.activeElement.textContent };
    });
    expect(seeded).toBeTruthy();
    expect(again).toBe(seeded);

    // Held past the initial delay, a repeat fires. The frame loop keeps
    // polling the held pad, so repeats may already have run (130 ms apart):
    // wait for focus to leave the seed rather than sampling once. The poll keeps
    // the direction held, so it also covers the 450 ms initial delay (the old
    // fixed 600 ms sleep before it).
    await expect.poll(async () => {
      await poll(page, { buttons: { 13: 1 } }, () => true);
      return page.evaluate(() => document.activeElement.textContent);
    }, { timeout: 5000 }).not.toBe(seeded);

    // Releasing the direction (neutral) clears the repeat state instantly.
    await poll(page, { buttons: {} }, () => true);
  });

  test("an idle pad seeds focus when a menu opens, without a D-pad press", async ({ page }) => {
    await openSelectForPad(page);
    await page.evaluate(() => document.activeElement.blur());
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

    await poll(page, { buttons: {} }, () => true);
    expect(await page.evaluate(() =>
      document.getElementById("select").contains(document.activeElement))).toBe(true);
  });

  test("a later idle poll does not re-seed after focus is cleared", async ({ page }) => {
    await openSelectForPad(page);
    await page.evaluate(() => document.activeElement.blur());
    await poll(page, { buttons: {} }, () => true);
    expect(await page.evaluate(() =>
      document.getElementById("select").contains(document.activeElement))).toBe(true);

    await page.evaluate(() => document.activeElement.blur());
    await poll(page, { buttons: {} }, () => true);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  });

  test("menu stick nav uses a larger deadzone than driving; right stick still falls back", async ({ page }) => {
    // 0.18 is past PAD_DEADZONE (0.14) but inside PAD_NAV_DEADZONE (0.22).
    // MENU half first, from the title: the DRIVING half needs a race (pad
    // steering is nav-gated), and a race cannot reopen the circuit select.
    await openSelectForPad(page);
    await poll(page, { buttons: {} }, () => true);   // seed once
    const seeded = await page.evaluate(() => document.activeElement && document.activeElement.textContent);
    expect(seeded).toBeTruthy();

    await poll(page, { axisY: 0.18 }, () => true);
    expect(await page.evaluate(() => document.activeElement && document.activeElement.textContent)).toBe(seeded);

    await page.evaluate(() => document.activeElement.blur());
    await poll(page, { axisX: 0.18, axisY: 0, axisRY: 1 }, () => true);
    expect(await page.evaluate(() =>
      document.getElementById("select").contains(document.activeElement))).toBe(true);

    // ...and the same 0.18 DOES steer once the car is the thing being driven.
    await startRaceForPad(page);
    const drive = await poll(page, { axisX: 0.18 }, () => Input.steer());
    expect(Math.abs(drive)).toBeGreaterThan(0.001);
  });
});
