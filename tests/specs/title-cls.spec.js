// @ts-check
// TITLE CLS (#7924 m14, folded from #8556).
//
// Software Chromium, emulated iPhone 15 landscape, measured CLS 0.21: one
// cluster from 1.9 s to 3.3 s moved #menu-buttons and #menu-secondary
// (issue #8556, tree 4c2586fb). LCP was 351 ms, so the jump is a late
// re-layout, not a slow load. This spec is that reading on CI: the sum of
// layout-shift entries with no recent input, at the phone-windows.json
// standalone cell (852×393, coarse pointer, its safe-area insets).
//
// The late write is data-home-rows="7" (js/ui/title-layout.js floorTier).
// css/menu-destinations.css paints that 3-column grid at this window before
// the attribute exists, so the write does not move the box.
//
// The observer is installed before navigation. Insets are set before goto so
// they are part of the first layout, not a shift of their own. Nothing here
// calls headless() or strips data-intro until after the sum is read: those
// are not the player's first paint. prefers-reduced-motion is the Playwright
// default, the same pin as the trace.
import { test, expect, bootApex, BOOT_MS } from "../helpers/fixtures.js";
import { BRYCE_WINDOWS } from "../../tools/lib/bryce-phone.mjs";

const win = BRYCE_WINDOWS.standalone;

test.use({
  viewport: { width: win.width, height: win.height },
  hasTouch: true,
  isMobile: true,
});

test("title layout-shift sum stays under 0.1 at the iPhone 15 landscape window", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  expect(win.width, "phone-windows.json standalone").toBe(852);
  expect(win.height, "phone-windows.json standalone").toBe(393);

  await page.addInitScript(() => {
    const bag = { sum: 0, shifts: [], error: "", mark: 0, markT: -1 };
    window.__titleCls = bag;
    try {
      if (!window.PerformanceObserver || !PerformanceObserver.supportedEntryTypes.includes("layout-shift")) {
        bag.error = "layout-shift unsupported";
        return;
      }
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.hadRecentInput) continue;
          const sources = [];
          for (const s of e.sources || []) {
            const n = s.node;
            if (!n) continue;
            sources.push(n.id ? "#" + n.id : n.nodeName.toLowerCase());
          }
          bag.sum += e.value;
          bag.shifts.push({ v: e.value, t: e.startTime, sources });
        }
      });
      po.observe({ type: "layout-shift", buffered: true });
    } catch (err) {
      bag.error = String(err && err.message || err);
    }
  });

  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: win.insets });
    await bootApex(page, { timeout: BOOT_MS });
    await page.waitForFunction(() => {
      const root = document.documentElement;
      return window.__apex && document.getElementById("menu-secondary")
        && root.hasAttribute("data-booted") && document.fonts.status === "loaded";
    }, null, { polling: 100, timeout: BOOT_MS });
    // One quiet second after the last shift, so a fit that lands just after
    // data-booted is in the sum. A page that never settles still reports.
    try {
      await page.waitForFunction(() => {
        const c = window.__titleCls;
        if (!c || c.error) return true;
        const last = c.shifts.length ? c.shifts[c.shifts.length - 1].t : 0;
        if (!c.mark || last > c.markT) { c.mark = performance.now(); c.markT = last; }
        return performance.now() - c.mark >= 1000;
      }, null, { polling: 100, timeout: 20_000 });
    } catch { /* still shifting: the sum below is the verdict */ }

    const report = await page.evaluate(() => {
      const c = window.__titleCls || { sum: 0, shifts: [], error: "missing" };
      const by = new Map();
      for (const s of c.shifts) {
        const key = s.sources && s.sources.length ? s.sources.join(" ") : "(no source)";
        by.set(key, (by.get(key) || 0) + s.v);
      }
      const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
        .map(([nodes, value]) => ({ nodes, value: Math.round(value * 10000) / 10000 }));
      const mb = document.getElementById("menu-buttons");
      return {
        sum: c.sum, n: c.shifts.length, error: c.error || "",
        top,
        shape: document.body.dataset.shape || "",
        density: document.body.dataset.density || "",
        floor: mb ? (mb.getAttribute("data-home-floor") || "") : "",
        rows: mb ? (mb.getAttribute("data-home-rows") || "") : "",
        tf: mb ? (mb.style.getPropertyValue("--tf") || "") : "",
        vw: innerWidth, vh: innerHeight,
        coarse: matchMedia("(pointer: coarse)").matches,
      };
    });

    console.log("title-cls " + JSON.stringify({
      sum: Math.round(report.sum * 10000) / 10000,
      n: report.n, floor: report.floor, rows: report.rows, tf: report.tf,
      shape: report.shape, density: report.density, top: report.top,
    }));
    testInfo.annotations.push({ type: "cls", description: String(report.sum) });

    expect(report.error, "layout-shift observer").toBe("");
    expect(report.coarse, "the iPhone window is a coarse pointer").toBe(true);
    expect(report.vw).toBe(852);
    expect(report.vh).toBe(393);
    expect(report.sum, `layout-shift sum ${report.sum} floor=${report.floor || "(unset)"} rows=${report.rows || "(unset)"} tf=${report.tf || "1"} ${JSON.stringify(report.top)}`).toBeLessThan(0.1);
  } finally {
    await page.evaluate(() => { try { window.__apex && window.__apex.headless(true); } catch (_) {} }).catch(() => {});
    await cdp.detach().catch(() => {});
  }
});
