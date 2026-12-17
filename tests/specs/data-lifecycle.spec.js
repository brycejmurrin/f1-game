import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";

const { LAZY_DATA } = createRequire(import.meta.url)("../../tools/manifest.cjs");

const OPENF1 = "https://api.openf1.org/v1";

async function dataReady(page) {
  await page.goto("/version.json");
  // The real shell markup: #datahub is a <dialog> (round 11), and its open
  // state is driven by TopModal mirroring `hidden` onto showModal() — so the
  // harness carries topmodal.js too (loaded below), or every open() here
  // would leave a UA-hidden closed dialog.
  await page.setContent("<dialog id=\"datahub\" class=\"screen\" data-esc-close=\"dh-close-btn\" hidden></dialog>");
  await page.evaluate(() => {
    window.Teams = { LIST: [] };
  });
  // Mirror the application's data roster, including extracted helpers before
  // each tab and hub.js last (it calls Data*.create at evaluation time).
  // Core dependencies are already resident in the app: standalone fixtures
  // must provide M4 for the telemetry model, Dom for the hub, and Log for
  // requests/open. Modal preserves the real dialog's open/close behavior.
  await page.addScriptTag({ url: "/js/core/log.js" });
  await page.addScriptTag({ url: "/js/ui/modal.js" });
  await page.addScriptTag({ url: "/js/core/mat4.js" });
  await page.addScriptTag({ url: "/js/ui/dom.js" });
  await page.addScriptTag({ url: "/js/core/i18n.js" });   // hub.js and schedule.js call I18n at init/render
  for (const file of LAZY_DATA) await page.addScriptTag({ url: "/" + file });
  await page.waitForFunction(() => typeof F1API !== "undefined" && typeof DataHub !== "undefined");
}

// Counts the schedule countdown's MutationObservers and F1API.schedule calls; every schedule call shares one pending
// response, released by window.__scheduleObserverProbe.resolve(). Date.now is skewed by __scheduleObserverProbe.skew so
// a case can step the clock past DataHub's in-flight reuse window (INFLIGHT_REUSE_MS, #13102).
async function installScheduleProbe(page) {
  await page.evaluate(() => {
    const NativeObserver = window.MutationObserver;
    const realNow = Date.now.bind(Date);
    const active = new Set();
    let resolve;
    const pending = new Promise(r => { resolve = r; });
    const probe = window.__scheduleObserverProbe = { active, made: 0, calls: 0, skew: 0, resolve: () => {
      const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
      resolve([{ round: 1, name: "Future GP", circuit: "Test Circuit", locality: "Test", country: "Test", date, time: "12:00:00Z" }]);
    } };
    Date.now = () => realNow() + probe.skew;
    window.MutationObserver = class extends NativeObserver {
      observe(target, options) {
        // The countdown watches `hidden` and child lists inside #datahub (subtree), plus `hidden` on each of the
        // hub's ancestors (no subtree): the subtree watch on the hub is its one fingerprint, counted once per instance.
        if (target && target.id === "datahub" && options.subtree &&
            options.attributeFilter && options.attributeFilter.includes("hidden")) {
          if (!active.has(this)) probe.made++;
          active.add(this);
        }
        return super.observe(target, options);
      }
      disconnect() { active.delete(this); return super.disconnect(); }
    };
    F1API.schedule = () => { probe.calls++; return pending; };
    F1API.driverStandings = () => Promise.resolve([]);
    F1API.constructorStandings = () => Promise.resolve([]);
    DataHub.init(document.getElementById("datahub"));
  });
}

test("superseded schedule responses retire native countdown observers", async ({ page }) => {
  await dataReady(page);
  await installScheduleProbe(page);
  await page.evaluate(() => {
    // Each open lands past the in-flight reuse window (90 s), so it supersedes the previous load: 40 real loads.
    for (let i = 0; i < 40; i++) {
      window.__scheduleObserverProbe.skew += 91 * 1000;
      DataHub.open("schedule");
    }
    DataHub.open("standings");
    window.__scheduleObserverProbe.resolve();
  });
  await page.waitForFunction(() => window.__scheduleObserverProbe.made === 40, null, { polling: 100 });
  expect(await page.evaluate(() => window.__scheduleObserverProbe.active.size)).toBe(1);
  expect(await page.locator("#dh-panel [data-nextgp=tile]").count()).toBe(0);
  await page.evaluate(() => DataHub.open("schedule"));
  await expect(page.locator("#dh-panel [data-nextgp=tile]")).toBeVisible();
  expect(await page.evaluate(() => ({ calls: window.__scheduleObserverProbe.calls,
    active: window.__scheduleObserverProbe.active.size }))).toEqual({ calls: 40, active: 1 });
});

test("reopening schedule within the reuse window reuses its in-flight load (#13102)", async ({ page }) => {
  await dataReady(page);
  await installScheduleProbe(page);
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) DataHub.open("schedule");
    DataHub.open("standings");
    window.__scheduleObserverProbe.resolve();
  });
  await page.waitForFunction(() => window.__scheduleObserverProbe.made === 1, null, { polling: 100 });
  expect(await page.locator("#dh-panel [data-nextgp=tile]").count()).toBe(0);
  await page.evaluate(() => DataHub.open("schedule"));
  await expect(page.locator("#dh-panel [data-nextgp=tile]")).toBeVisible();
  expect(await page.evaluate(() => ({ calls: window.__scheduleObserverProbe.calls, made: window.__scheduleObserverProbe.made,
    active: window.__scheduleObserverProbe.active.size }))).toEqual({ calls: 1, made: 1, active: 1 });
});

async function openLive(page) {
  await page.evaluate(() => {
    DataHub.init(document.getElementById("datahub"));
    DataHub.open();
  });
  await page.locator(".dh-tab").filter({ hasText: "LIVE" }).click();
  await expect(page.locator(".dh-picker")).toBeVisible();
  await expect(page.locator(".dh-pick-select").first()).not.toHaveText("loading…");
}

async function installPickerApi(page, options = {}) {
  await page.evaluate((config) => {
    function deferred() {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      return { promise, resolve };
    }
    const meetings = [
      { meetingKey: 1, name: "Alpha GP", year: 2026 },
      { meetingKey: 2, name: "Beta GP", year: 2026 },
      { meetingKey: 3, name: "Gamma GP", year: 2026 }
    ];
    const sessions = [
      { sessionKey: 11, meetingKey: 3, year: 2026, name: "Practice", type: "Practice" },
      { sessionKey: 12, meetingKey: 3, year: 2026, name: "Qualifying", type: "Qualifying" },
      { sessionKey: 13, meetingKey: 3, year: 2026, name: "Race", type: "Race" }
    ];
    window.__life = {
      meetingCalls: [], sessionCalls: [], driverCalls: [],
      weatherCalls: [], positionCalls: [], intervalCalls: [], telemetryCalls: [], interval: null
    };
    F1API.schedule = () => Promise.resolve([]);
    F1API.driverStandings = () => Promise.resolve([]);
    F1API.constructorStandings = () => Promise.resolve([]);
    F1API.sessionResult = () => Promise.resolve([]);
    F1API.latestSession = () => Promise.resolve(sessions[0]);
    F1API.meetings = (year) => {
      if (year === 2026 && !config.deferCurrentMeetings) return Promise.resolve(meetings);
      const d = deferred();
      window.__life.meetingCalls.push({ year, resolve: d.resolve });
      return d.promise;
    };
    F1API.sessionsForMeeting = (meetingKey) => {
      if (meetingKey === 3) return Promise.resolve(sessions);
      const d = deferred();
      window.__life.sessionCalls.push({ meetingKey, resolve: d.resolve });
      return d.promise;
    };
    F1API.sessionDrivers = (sessionKey) => {
      if (!config.deferDrivers && !config.deferLive) {
        return Promise.resolve([{ num: 1, code: "INI", name: "Initial Driver" }]);
      }
      const d = deferred();
      window.__life.driverCalls.push({ sessionKey, resolve: d.resolve });
      return d.promise;
    };
    // LIVE asks weather as a date>= delta (#12554 A2): {value, cursor}.
    F1API.liveWeather = (sessionKey, cursor) => {
      if (!config.deferLive) return Promise.resolve({ value: null, cursor: cursor || null });
      const d = deferred();
      window.__life.weatherCalls.push({ sessionKey, resolve: d.resolve });
      return d.promise;
    };
    F1API.positions = (sessionKey) => {
      if (!config.deferLive) return Promise.resolve(null);
      const d = deferred();
      window.__life.positionCalls.push({ sessionKey, resolve: d.resolve });
      return d.promise;
    };
    F1API.livePositions = (sessionKey, cursor) => {
      if (!config.deferLive) return Promise.resolve({ values: [], cursor: cursor || null });
      const d = deferred();
      window.__life.positionCalls.push({ sessionKey, cursor, resolve: d.resolve });
      return d.promise;
    };
    F1API.intervals = (sessionKey) => {
      if (!config.deferLive) return Promise.resolve(null);
      const d = deferred();
      window.__life.intervalCalls.push({ sessionKey, resolve: d.resolve });
      return d.promise;
    };
    F1API.liveIntervals = (sessionKey, cursor) => {
      if (!config.deferLive) return Promise.resolve({ values: {}, cursor: cursor || null });
      const d = deferred();
      window.__life.intervalCalls.push({ sessionKey, cursor, resolve: d.resolve });
      return d.promise;
    };
    F1API.fastestLap = (sessionKey, num) => {
      if (!config.deferTelemetry) return Promise.resolve(null);
      const d = deferred();
      window.__life.telemetryCalls.push({ sessionKey, num, resolve: d.resolve });
      return d.promise;
    };
    if (config.captureInterval) {
      const nativeSetTimeout = window.setTimeout.bind(window);
      const nativeClearTimeout = window.clearTimeout.bind(window);
      window.setTimeout = (fn, ms, ...args) => {
        if (ms === 30000) { window.__life.interval = fn; return 987654; }
        return nativeSetTimeout(fn, ms, ...args);
      };
      window.clearTimeout = (id) => { if (id !== 987654) nativeClearTimeout(id); };
    }
  }, options);
}

test("qualifying round activation retains focus and advances Tab to the next round", async ({ page }) => {
  await dataReady(page);
  await installPickerApi(page);
  await page.evaluate(() => {
    const qualifying = { sessionKey: 12, meetingKey: 3, year: 2026, name: "Qualifying", type: "Qualifying" };
    window.__classificationCalls = { results: 0, drivers: 0 };
    F1API.latestSession = () => Promise.resolve(qualifying);
    F1API.sessionResult = () => {
      window.__classificationCalls.results++;
      return Promise.resolve([{ pos: 1, num: 1, duration: [85, 84, 83], gap: [0, 0, 0] }]);
    };
    F1API.sessionDrivers = () => {
      window.__classificationCalls.drivers++;
      return Promise.resolve([]);
    };
    DataHub.init(document.getElementById("datahub"));
    DataHub.open("results");
  });

  const rounds = page.locator(".dh-rounds");
  const overall = rounds.getByRole("button", { name: "OVERALL" });
  const q1 = rounds.getByRole("button", { name: "Q1", exact: true });
  const q2 = rounds.getByRole("button", { name: "Q2", exact: true });
  await expect(overall).toHaveAttribute("aria-pressed", "true");
  await q1.focus();
  await page.keyboard.press("Enter");
  await expect(q1).toBeFocused();
  await expect(q1).toHaveAttribute("aria-pressed", "true");
  await expect(overall).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("columnheader", { name: "Q2", exact: true })).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(q2).toBeFocused();
  expect(await page.evaluate(() => window.__classificationCalls)).toEqual({ results: 1, drivers: 1 });
});

test("meeting session lists refresh recent meetings but retain historic lists", async ({ page }) => {
  let recentMeetingSessionRequests = 0;
  let historicMeetingSessionRequests = 0;
  const now = Date.now();
  const recentDate = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
  const historicDate = new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString();

  await page.route(`${OPENF1}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/meetings")) {
      await route.fulfill({
        json: [
          { meeting_key: 101, meeting_name: "Recent GP", date_start: recentDate },
          { meeting_key: 202, meeting_name: "Historic GP", date_start: historicDate }
        ]
      });
      return;
    }
    if (url.searchParams.get("meeting_key") === "101") recentMeetingSessionRequests++;
    if (url.searchParams.get("meeting_key") === "202") historicMeetingSessionRequests++;
    await route.fulfill({ json: [] });
  });

  await page.goto("/version.json");
  await page.setContent("<div></div>");
  await page.addScriptTag({ url: "/js/core/log.js" });   // warnFetchFail logs through Log
  await page.addScriptTag({ url: "/js/data/api-transport.js" });
  await page.addScriptTag({ url: "/js/data/api.js" });
  await page.waitForFunction(() => typeof F1API !== "undefined");
  await page.evaluate(async () => {
    localStorage.clear();
    await F1API.meetings(2026);
    await F1API.sessionsForMeeting(101);
    await F1API.sessionsForMeeting(202);
    [101, 202].forEach((key) => {
      const url = `https://api.openf1.org/v1/sessions?meeting_key=${key}`;
      const cacheKey = `apex26.api.${url}`;
      const cached = JSON.parse(localStorage.getItem(cacheKey));
      cached.t -= 11 * 60 * 1000;
      localStorage.setItem(cacheKey, JSON.stringify(cached));
    });
    await F1API.sessionsForMeeting(101);
    await F1API.sessionsForMeeting(202);
  });

  expect(recentMeetingSessionRequests).toBe(2);
  expect(historicMeetingSessionRequests).toBe(1);
});

test("latest year response owns the meeting options", async ({ page }) => {
  await dataReady(page);
  await installPickerApi(page);
  await openLive(page);

  await page.getByRole("button", { name: "2025", exact: true }).click();
  await page.getByRole("button", { name: "2024", exact: true }).click();
  await page.evaluate(() => {
    window.__life.meetingCalls.find((x) => x.year === 2024).resolve([
      { meetingKey: 24, name: "Last Selected Year GP", year: 2024 }
    ]);
  });
  await expect(page.locator(".dh-pick-select").first().locator("option")).toHaveText(["Last Selected Year GP"]);
  await page.evaluate(() => {
    window.__life.meetingCalls.find((x) => x.year === 2025).resolve([
      { meetingKey: 25, name: "Stale Year GP", year: 2025 }
    ]);
  });

  await expect(page.locator(".dh-pick-select").first().locator("option")).toHaveText(["Last Selected Year GP"]);
});

test("latest meeting response owns the session options", async ({ page }) => {
  await dataReady(page);
  await installPickerApi(page);
  await openLive(page);

  const gp = page.locator(".dh-pick-select").first();
  await gp.selectOption("1");
  await gp.selectOption("2");
  await page.evaluate(() => {
    window.__life.sessionCalls.find((x) => x.meetingKey === 2).resolve([
      { sessionKey: 22, meetingKey: 2, name: "Last Selected Meeting Session", type: "Practice" }
    ]);
  });
  await expect(page.locator(".dh-pick-select").nth(1).locator("option")).toHaveText(["Last Selected Meeting Session"]);
  await page.evaluate(() => {
    window.__life.sessionCalls.find((x) => x.meetingKey === 1).resolve([
      { sessionKey: 21, meetingKey: 1, name: "Stale Meeting Session", type: "Practice" }
    ]);
  });

  await expect(page.locator(".dh-pick-select").nth(1).locator("option")).toHaveText(["Last Selected Meeting Session"]);
});

test("latest telemetry driver response owns the driver chips", async ({ page }) => {
  await dataReady(page);
  await installPickerApi(page, { deferDrivers: true });
  await page.evaluate(() => {
    DataHub.init(document.getElementById("datahub"));
    DataHub.open();
  });
  await page.locator(".dh-tab").filter({ hasText: "TELEMETRY" }).click();
  await expect(page.locator(".dh-picker")).toBeVisible();
  await expect(page.locator(".dh-pick-select").nth(1).locator("option")).toHaveCount(3);

  const session = page.locator(".dh-pick-select").nth(1);
  await session.selectOption("12");
  await session.selectOption("13");
  await page.evaluate(() => {
    window.__life.driverCalls.find((x) => x.sessionKey === 13).resolve([
      { num: 13, code: "NEW", name: "Latest Driver" }
    ]);
  });
  await expect(page.locator(".dh-dchip")).toHaveText(["NEW · Driver"]);
  await page.evaluate(() => {
    window.__life.driverCalls.find((x) => x.sessionKey === 12).resolve([
      { num: 12, code: "OLD", name: "Stale Driver" }
    ]);
  });

  await expect(page.locator(".dh-dchip")).toHaveText(["NEW · Driver"]);
});

test("LIVE and TELEMETRY picker requests do not invalidate each other", async ({ page }) => {
  await dataReady(page);
  await installPickerApi(page, { deferCurrentMeetings: true });
  await page.evaluate(() => {
    DataHub.init(document.getElementById("datahub"));
    DataHub.open();
  });
  await page.locator(".dh-tab").filter({ hasText: "LIVE" }).click();
  await expect.poll(() => page.evaluate(() => window.__life.meetingCalls.length)).toBe(1);
  await expect(page.locator(".dh-pick-select").first()).toHaveText("loading…");

  await page.locator(".dh-tab").filter({ hasText: "TELEMETRY" }).click();
  await expect.poll(() => page.evaluate(() => window.__life.meetingCalls.length)).toBe(2);
  await page.evaluate(() => {
    window.__life.meetingCalls[1].resolve([
      { meetingKey: 3, name: "Gamma GP", year: 2026 }
    ]);
  });
  await expect(page.locator(".dh-dchip")).toBeVisible();

  await page.evaluate(() => {
    window.__life.meetingCalls[0].resolve([
      { meetingKey: 3, name: "Gamma GP", year: 2026 }
    ]);
  });
  await page.locator(".dh-tab").filter({ hasText: "LIVE" }).click();

  await expect(page.locator(".dh-pick-select").first()).toHaveText("Gamma GP");
  await expect(page.locator(".dh-pick-select").nth(1)).not.toHaveText("loading…");
});

test("LIVE refreshes coalesce and AUTO schedules only after settlement", async ({ page }) => {
  await dataReady(page);
  await installPickerApi(page, { deferLive: true, captureInterval: true });
  await openLive(page);
  await expect.poll(() => page.evaluate(() => window.__life.weatherCalls.length)).toBe(1);

  await page.getByRole("button", { name: /REFRESH/ }).click();
  expect(await page.evaluate(() => window.__life.weatherCalls.length)).toBe(1);
  await page.getByRole("button", { name: "AUTO", exact: true }).click();
  expect(await page.getByRole("button", { name: /REFRESH/ }).getAttribute("aria-pressed")).toBeNull();
  await expect(page.getByRole("button", { name: "AUTO", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => {
    const life = window.__life;
    life.weatherCalls[0].resolve(null);
    life.positionCalls[0].resolve([{ num: 44, pos: 1 }]);
    life.intervalCalls[0].resolve(null);
    life.driverCalls[0].resolve([{ num: 44, code: "NEW", name: "Newest Driver" }]);
  });
  const liveData = page.locator(".dh-split-R").first();
  await expect(liveData).toContainText("Newest Driver");
  await expect.poll(() => page.evaluate(() => typeof window.__life.interval)).toBe("function");
  await page.evaluate(() => window.__life.interval());
  await expect.poll(() => page.evaluate(() => window.__life.weatherCalls.length)).toBe(2);
});

async function settleLiveBatch(page, index, name) {
  await page.evaluate(({ index, name }) => {
    const life = window.__life;
    life.weatherCalls[index].resolve(null);
    life.positionCalls[index].resolve([{ num: 44, pos: 1 }]);
    life.intervalCalls[index].resolve(null);
    life.driverCalls[index].resolve([{ num: 44, code: "NEW", name }]);
  }, { index, name });
}

for (const sort of ["POS", "TEAM"]) {
  test(`LIVE AUTO retains focused ${sort} after replacing classification controls`, async ({ page }) => {
    await dataReady(page);
    await installPickerApi(page, { deferLive: true, captureInterval: true });
    await openLive(page);
    await settleLiveBatch(page, 0, "Initial Driver");
    await expect(page.locator(".dh-split-R")).toContainText("Initial Driver");
    await page.getByRole("button", { name: "AUTO", exact: true }).click();
    const control = page.getByRole("button", { name: sort, exact: true });
    const team = page.getByRole("button", { name: "TEAM", exact: true });
    await team.click();
    if (sort === "POS") await team.press("Shift+Tab");
    await expect(control).toBeFocused();
    await page.evaluate(() => window.__life.interval());
    await expect.poll(() => page.evaluate(() => window.__life.weatherCalls.length)).toBe(2);
    await settleLiveBatch(page, 1, "Updated Driver");
    await expect(page.locator(".dh-split-R")).toContainText("Updated Driver");
    await expect(control).toBeFocused();
    await expect(control).toHaveAttribute("aria-pressed", sort === "TEAM" ? "true" : "false");
    await expect(team).toHaveAttribute("aria-pressed", "true");
  });
}

for (const destination of ["AUTO", "REFRESH", "another tab", "closed hub"]) {
  test(`LIVE settlement does not reclaim sort focus after moving to ${destination}`, async ({ page }) => {
    await dataReady(page);
    await installPickerApi(page, { deferLive: true, captureInterval: true });
    await openLive(page);
    await settleLiveBatch(page, 0, "Initial Driver");
    await expect(page.locator(".dh-split-R")).toContainText("Initial Driver");
    await page.getByRole("button", { name: "AUTO", exact: true }).click();
    await page.getByRole("button", { name: "TEAM", exact: true }).click();
    await page.evaluate(() => {
      window.__life.liveBody = document.querySelector(".dh-split-R");
      window.__life.interval();
    });
    await expect.poll(() => page.evaluate(() => window.__life.weatherCalls.length)).toBe(2);
    let destinationControl = destination === "REFRESH"
      ? page.getByRole("button", { name: /REFRESH/ })
      : page.getByRole("button", { name: "AUTO", exact: true });
    if (destination === "another tab") {
      destinationControl = page.locator(".dh-tab").filter({ hasText: "SCHEDULE" });
    } else if (destination === "closed hub") {
      await page.locator("#dh-close-btn").click();
      await expect(page.locator("#datahub")).toBeHidden();
      await page.evaluate(() => {
        const outside = document.createElement("button");
        outside.textContent = "Outside hub";
        document.body.appendChild(outside);
      });
      destinationControl = page.getByRole("button", { name: "Outside hub", exact: true });
    }
    await destinationControl.click();
    await expect(destinationControl).toBeFocused();
    await settleLiveBatch(page, 1, "Updated Driver");
    await expect.poll(() => page.evaluate(() => window.__life.liveBody.textContent)).toContain("Updated Driver");
    await expect(destinationControl).toBeFocused();
  });
}

test("closing the hub clears the NEXT GP countdown interval", async ({ page }) => {
  await dataReady(page);
  await page.evaluate(() => {
    const nativeSetInterval = window.setInterval.bind(window);
    const nativeClearInterval = window.clearInterval.bind(window);
    const active = new Set();
    let nextId = 700000;
    window.__scheduleTimers = active;
    window.setInterval = (fn, ms, ...args) => {
      if (ms !== 1000) return nativeSetInterval(fn, ms, ...args);
      const id = ++nextId;
      active.add(id);
      return id;
    };
    window.clearInterval = (id) => {
      active.delete(id);
      if (id < 700000) nativeClearInterval(id);
    };
    // NEXT is start + RACE_MS (4 h). A fixed 2026-12-06T13:00:00Z stopped
    // being NEXT at 17:00Z that day, so the tile was never mounted (train #8901).
    const start = new Date(Date.now() + 36 * 3600 * 1000);
    const iso = start.toISOString();
    F1API.schedule = () => Promise.resolve([{
      round: 24,
      name: "Abu Dhabi Grand Prix",
      circuit: "Yas Marina Circuit",
      locality: "Abu Dhabi",
      country: "UAE",
      date: iso.slice(0, 10),
      time: iso.slice(11, 19) + "Z",
      sessions: {
        fp1: { date: "2026-12-04", time: "09:30:00Z" },
        fp2: { date: "2026-12-04", time: "13:00:00Z" },
        fp3: { date: "2026-12-05", time: "10:30:00Z" },
        q: { date: "2026-12-05", time: "14:00:00Z" }
      }
    }]);
    DataHub.init(document.getElementById("datahub"));
    DataHub.open("schedule");
  });

  await expect(page.locator('[data-nextgp="tile"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__scheduleTimers.size)).toBe(1);
  await page.evaluate(() => DataHub.close());
  await expect.poll(() => page.evaluate(() => window.__scheduleTimers.size)).toBe(0);
});

test("deselecting every telemetry driver synchronously restores the empty state", async ({ page }) => {
  await dataReady(page);
  await installPickerApi(page, { deferTelemetry: true });
  await page.evaluate(() => {
    DataHub.init(document.getElementById("datahub"));
    DataHub.open();
  });
  await page.locator(".dh-tab").filter({ hasText: "TELEMETRY" }).click();
  const driver = page.locator(".dh-dchip").first();
  await expect(driver).toBeVisible();

  // Current flow: chip click selects; the LOAD FASTEST LAP button starts the fetch.
  await driver.click();
  await page.getByRole("button", { name: "LOAD FASTEST LAP" }).click();
  await expect.poll(() => page.evaluate(() => window.__life.telemetryCalls.length)).toBe(1);
  await expect(page.locator(".dh-telem-detail .dh-spinner")).toHaveCount(1);
  await driver.click();

  await expect(page.locator(".dh-telem-detail .dh-spinner")).toHaveCount(0);
  await expect(page.locator(".dh-telem-detail")).toContainText("Select one driver");
});

test("data hub exposes modal tabs, traps focus, and restores its opener", async ({ page }) => {
  await dataReady(page);
  await installPickerApi(page);
  await page.evaluate(() => {
    const opener = document.createElement("button");
    opener.id = "data-opener";
    opener.textContent = "Open data";
    const after = document.createElement("button");
    after.id = "after-data";
    after.textContent = "After data";
    document.body.prepend(opener);
    document.body.appendChild(after);
    DataHub.init(document.getElementById("datahub"));
    opener.focus();
    DataHub.open();
  });

  const dialog = page.getByRole("dialog", { name: "F1 DATA HUB" });
  // A real <dialog> since round 11 — assert the modality itself, not an
  // aria-modal attribute nobody writes any more.
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((d) => d.matches(":modal"))).toBe(true);
  await expect(page.getByRole("tablist")).toBeVisible();
  const schedule = page.getByRole("tab", { name: "SCHEDULE" });
  const standings = page.getByRole("tab", { name: "STANDINGS" });
  await expect(schedule).toHaveAttribute("aria-selected", "true");
  await expect(schedule).toBeFocused();
  await schedule.press("ArrowRight");
  await expect(standings).toBeFocused();
  await expect(standings).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", await standings.getAttribute("id"));

  // Containment, platform-shaped: what Tab reaches next depends on whether
  // the tab panel has settled (an error panel carries a RETRY button, a
  // spinner carries nothing), so pinning "close is next" was a race the old
  // hand-rolled trap happened to win. And a native modal dialog does not
  // hard-wrap the way that trap did — sequential focus may hop through the
  // UA chrome (activeElement === body in headless) between cycles. The
  // platform's actual promise, the same one menu-keyboard asserts for
  // #track-detail, is that the BACKGROUND stays inert: Tab can never reach
  // the opener page's controls while the dialog is up.
  await standings.focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    const where = await page.evaluate(() => {
      const ae = document.activeElement;
      const d = document.getElementById("datahub");
      if (d.contains(ae)) return "in";
      if (ae === document.body || ae === document.documentElement) return "chrome";
      return ae.id || ae.className || ae.tagName;
    });
    expect(["in", "chrome"]).toContain(where);
  }

  await page.keyboard.press("Escape");
  await expect(page.locator("#data-opener")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#after-data")).toBeFocused();
});

test("telemetry popup is a labelled modal and restores driver focus", async ({ page }) => {
  await dataReady(page);
  await installPickerApi(page);
  await page.evaluate(() => {
    DataHub.init(document.getElementById("datahub"));
    DataHub.open();
  });
  await page.locator(".dh-tab").filter({ hasText: "TELEMETRY" }).click();
  const driver = page.getByRole("button", { name: "Select Initial Driver" });
  await driver.click();
  // Current flow: the popup opens from LOAD FASTEST LAP, not from the chip itself.
  await page.getByRole("button", { name: "LOAD FASTEST LAP" }).click();

  const popup = page.getByRole("dialog", { name: /Initial Driver/ });
  // A real <dialog> since round 11: the platform asserts the role and the
  // modality, so the old aria-modal attribute pin is replaced by the thing
  // it stood for — the dialog actually being modal.
  await expect(popup).toBeVisible();
  expect(await popup.evaluate((d) => d.matches(":modal"))).toBe(true);
  const close = page.getByRole("button", { name: "Close telemetry" });
  await expect(close).toBeFocused();
  // Background inertness, not hard-wrap (see the hub test above): the hub's
  // tabs and the page's buttons must be unreachable while the nested modal
  // is topmost; a UA-chrome hop (body) between cycles is platform behavior.
  await page.keyboard.press("Tab");
  const where = await page.evaluate(() => {
    const ae = document.activeElement;
    const p = document.querySelector("dialog.dh-tpopup");
    if (p && p.contains(ae)) return "in";
    if (ae === document.body || ae === document.documentElement) return "chrome";
    return ae.id || ae.className || ae.tagName;
  });
  expect(["in", "chrome"]).toContain(where);
  await close.click();
  await expect(driver).toBeFocused();
});
