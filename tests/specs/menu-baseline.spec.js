// @ts-check
// SIX BLESSED PIXEL BASELINES — the half tools/ui/layout-audit.mjs cannot see.
//
// The audit grid measures GEOMETRY: what escapes its clipper, what no scroll can
// reach, what is under 24px or under the hardware. It needs no baseline, no
// approval step, and it scales to 380 cells. What it cannot see is IDENTITY —
// colour, type, weight, spacing, the red rule under the wordmark. A screen can
// be geometrically perfect and still ship with the wrong accent or a heading two
// sizes out, and the grid will call it green.
//
// So: a SMALL set of pixel baselines alongside it. Six, not 380 — one per
// (screen, shape) where the shapes are the two that matter most, a landscape
// phone (what the game is actually played on) and a desktop. Three screens: the
// title, and the two that carry the shared list-detail primitive.
//
// WHY SO FEW. Every baseline is a file somebody has to look at and bless when it
// changes, and a suite that asks for that 380 times gets rubber-stamped, which is
// worse than not having it. Six is a number a human will actually review.
//
// PLATFORM NOTE. These render under SwiftShader; a baseline captured on a GPU
// will not match. Regenerate with `npm run test:baseline -- --update-snapshots`
// on the same platform CI uses, and review the diff rather than accepting it.
import { test, expect, BOOT_MS } from "../helpers/fixtures.js";
import { waitGarageSheet } from "../helpers/garage-sheet.js";
import { freeBuildOff } from "../helpers/shared-page.js";
import { waitSheetShapeSettled } from "../helpers/sheetshape-boot.mjs";
import { BRYCE_WINDOWS } from "../../tools/lib/bryce-phone.mjs";

// THE PHONE CELL IS A TOUCH CELL (#13996). The old 844x390 cell was an iPhone
// 12-14 window with a fine pointer, so no `(pointer: coarse)` rule ever reached
// a golden. It is now the owner's iPhone 15 Home Screen window
// (tests/data/phone-windows.json `standalone`, 852x393) with hasTouch +
// isMobile, the title-cls.spec.js recipe. deviceScaleFactor stays 1: the
// golden compares CSS layout and identity, and DPR 3 would 9x the pixels.
const PHONE = BRYCE_WINDOWS.standalone;
const SHAPES = /** @type {const} */ ([
  ["phone-touch", { viewport: { width: PHONE.width, height: PHONE.height }, hasTouch: true, isMobile: true }],
  ["desktop", { viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false }],
]);

// THE BOUND IS A PIXEL COUNT, NOT A RATIO (#13996). `maxDiffPixelRatio: 0.01`
// let ~3,291 px move on the 844x390 phone (about one whole button label) and
// ~12,960 px on desktop. With the canvas hidden the capture is DOM over a flat
// body, so the only legitimate drift is raster dither between GL builds.
// MEASURED: browser-group run 50573127782 (llvmpipe, 2026-12-20) shot each
// golden twice — both attempts byte-identical — and differed from the
// SwiftShader-blessed title-desktop and garage-desktop by 1 px each; ci.yml's
// first runner-vs-container comparison (run 3457, 2026-09-10) agreed within
// 1-17 px. 20 covers that worst case; a real change (select-desktop's
// scroll-edge fade, 519 px, re-blessed in #14012) is far past it. Never widen
// it to get green (AGENTS.md rule 9).
const MAX_DIFF_PIXELS = 20;

const SCREENS = [
  ["title", async (/** @type {any} */ page) => {
    // already there after boot
    await page.waitForSelector("#overlay:not([hidden])");
  }],
  ["select", async (/** @type {any} */ page) => {
    await page.evaluate(() => document.getElementById("mb-race").click());
    await page.waitForFunction(() => !document.getElementById("select").hidden,
      null, { polling: 100, timeout: BOOT_MS });
    await page.waitForFunction(
      () => document.querySelectorAll("#sel-tracks .track-row").length > 5,
      null, { polling: 100, timeout: BOOT_MS });
  }],
  ["garage", async (/** @type {any} */ page) => {
    await page.evaluate(() => document.getElementById("mb-garage").click());
    // #carsetup unhides before buildSetup fills tabs (openSetup two-rAF
    // yield, #1024). Click ENGINE after the identity settle — hiding
    // #game on desktop remounts the pair sheet back to TEAM.
    await waitGarageSheet(page);
    // Free play ships `unlimitedBudget` default true (js/game.js). The blessed
    // garage goldens are the budget-cap identity (BUDGET: −N / remaining) —
    // same pin as parts-budget / parts-catalog. Without it, phone
    // garage diffs ~5% on FREE BUILD: ON (CI oversize-menu-baseline).
    if (await freeBuildOff(page)) await waitGarageSheet(page);
  }],
];

for (const [shapeName, shape] of SHAPES) {
  test.describe(`menu identity — ${shapeName}`, () => {
    test.use(shape);

    for (const [screenName, open] of SCREENS) {
      test(`${screenName} looks like itself`, async ({ page }) => {
        // PIN THE CALENDAR DAY. The title's DAILY door names the day's seeded
        // venue and weather (js/race/daily-challenge.js dayKey), so an unpinned
        // clock changes the title golden every UTC midnight — BAKU · WET when
        // blessed, MEXICO CITY · RAIN a day later (2026-09-25). setFixedTime
        // fakes Date only; timers and rAF keep running, so boot is unchanged.
        // https://playwright.dev/docs/clock
        await page.clock.setFixedTime(new Date("2026-09-01T12:00:00Z"));
        await page.goto("/");
        // BOOT_MS, not a hand-rolled 15 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
        await page.waitForFunction(() => window.__apex && window.__apex.race,
          null, { polling: 100, timeout: BOOT_MS });
        // Stop the render loop: the 3D scene behind the menus is different every
        // frame, so a baseline that includes it can never match. It also unblocks
        // Playwright's actionability checks, which wait on animation frames this
        // app's render loop starves under SwiftShader.
        await page.evaluate(() => {
          AppearanceStudio.setScene("static", "still");
          window.__apex.headless(true);
        });
        await page.emulateMedia({ reducedMotion: "reduce" });
        // The touch cell must really be coarse, or the golden proves nothing
        // about the phone's `(pointer: coarse)` rules (#13996 Done-when).
        expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
          `${shapeName}: (pointer: coarse)`).toBe(shape.hasTouch);
        await open(page);
        // HIDE THE CANVAS, do not mask it. "A pixel or two of dither"
        // understated the backdrop problem: the 3D frame is rasterized by
        // SwiftShader, and a different SwiftShader build renders a uniformly
        // different frame — measured 2026-08-21, all six goldens diffed
        // 19-21% on an UNTOUCHED tree in a fresh container, entirely in
        // canvas pixels. And Playwright's `mask:` is no fix here: #game is
        // position:fixed inset:0, so masking its BOX paints magenta over the
        // whole viewport, menus included (reviewed goldens were solid
        // magenta). visibility:hidden on the canvas is the house pattern
        // (survey-ui-matrix setup) — the menus render over the body's own
        // deterministic background and the suite finally measures what its
        // header claims: IDENTITY — colour, type, weight, spacing.
        await page.evaluate(() => {
          for (const canvas of document.querySelectorAll("#game, #game-soft")) canvas.style.visibility = "hidden";
        });
        // `ready` is not enough: it resolves when a worker is active for the
        // registration, before clients.claim(). CI 37466745467 logged
        // controllerchange at 9855ms during the 12.1s phone title shot —
        // the claim restyled CSS/fonts after ready, FOUT widened .bigbtn
        // min-content, and RACE A FRIEND wrapped onto its own row (GARAGE
        // clipped). Wait until this page is controlled, then two rAFs,
        // then fonts. Do NOT set serviceWorkers:"block": Playwright
        // resolves register() with undefined and the shell overlayed
        // r.scope (CI 37463034163).
        await page.waitForFunction(() => {
          if (!navigator.serviceWorker) return true;
          return !!navigator.serviceWorker.controller;
        }, null, { polling: 100, timeout: 15_000 }).catch(() => {});
        await page.evaluate(() => new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        }));
        // Wait for production stylesheet activation; never repair the page.
        // EVERY deferred sheet, not three of them (#3505): index.html flips ~27
        // `media=print` links to `all` on load. settings-controls.css (gold ON,
        // sound-button gap) and experience.css (lower-door ink) were not awaited,
        // so a late load changed the capture while it stayed stable.
        await page.waitForFunction(() => {
          const links = [...document.querySelectorAll('link[rel="stylesheet"]')];
          return links.length > 0 && links.every((l) => (l.media === "all" || l.media === "") && !!l.sheet);
        }, null, { polling: 100, timeout: BOOT_MS });
        await page.evaluate(async () => {
          await Promise.all([
            document.fonts.load('italic 800 48px "Titillium Web"'),
            document.fonts.load('600 16px "Titillium Web"'),
            document.fonts.load('700 16px "Titillium Web"'),
          ]);
          await document.fonts.ready;
        });
        await page.waitForFunction(() => {
          if (!document.fonts) return true;
          const faces = [...document.fonts];
          const loaded = (style, weight) => faces.some((f) => {
            const fam = String(f.family).replace(/["']/g, "");
            return fam === "Titillium Web"
              && String(f.weight) === String(weight)
              && f.style === style
              && f.status === "loaded";
          });
          if (!loaded("italic", 700) || !loaded("normal", 600) || !loaded("normal", 700)) {
            return false;
          }
          // Used-face gate: fontFamily is always the stack. Measure the
          // face .bigbtn actually requests (italic 800), not 700-normal.
          const ctx = document.createElement("canvas").getContext("2d");
          if (!ctx) return true;
          const sample = "HOW TO PLAY RACE";
          ctx.font = 'italic 800 48px "Titillium Web"';
          const tit = ctx.measureText(sample).width;
          ctx.font = "italic 800 48px Arial, sans-serif";
          const fb = ctx.measureText(sample).width;
          return Math.abs(tit - fb) > 2;
        }, null, { polling: 100, timeout: BOOT_MS });
        // The sound label is rewritten by AriaState (textContent drops the
        // data-fold span until it re-wraps), and a stray pointer or focus lights
        // a door: wait for the wrap, park the pointer, blur.
        if (screenName === "title") {   // the other goldens keep their natural focus ring
          await page.waitForFunction(() => !!document.querySelector("#soundbtn [data-fold]"),
            null, { polling: 100, timeout: 15_000 });
          await page.mouse.move(0, 0);
          await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
        }
        await waitSheetShapeSettled(page);
        if (screenName === "title") {
          // Capture the natural top of the destination scroller. RACE must
          // be visible; later groups can be reached by scrolling.
          await page.waitForFunction(() => {
            const primary = document.getElementById("mb-race");
            if (!primary || primary.hidden) return false;
            const g = primary.getBoundingClientRect();
            return g.height > 8 && g.width > 40
              && g.top >= -1 && g.bottom <= window.innerHeight + 1;
          }, null, { polling: 100, timeout: 15_000 });
        }
        if (screenName === "garage") {
          await page.evaluate(() => {
            const el = document.querySelector('#cs-tabs [data-cs-cat="engine"]');
            if (!el) throw new Error("menu-baseline: no ENGINE tab after settle");
            el.click();
          });
          await page.waitForFunction(() => {
            const tab = document.querySelector('#cs-tabs [data-cs-cat="engine"]');
            const opts = document.getElementById("cs-options");
            return !!(tab && tab.getAttribute("aria-selected") === "true"
              && opts && /INSPECT ENGINE/i.test(opts.textContent || ""));
          }, null, { polling: 100, timeout: 15_000 });
        }
        // Preserve the natural page state with every title capture. CI
        // 38833820199 differed in lower-door compositing and the sound glyph;
        // stable screenshots alone cannot distinguish that from stale layout.
        if (screenName === "title") {
          const state = await page.evaluate(() => {
            const props = ["mask-image", "mask-composite", "-webkit-mask-composite", "mask-mode", "mask-size",
              "background", "opacity", "transform", "zoom", "filter", "isolation", "overflow", "font", "gap", "padding"];
            const styles = (el, pseudo = null) => {
              const cs = getComputedStyle(el, pseudo);
              return Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)]));
            };
            return {
              controlled: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
              activeElement: document.activeElement ? document.activeElement.id || document.activeElement.tagName : null,
              sheets: [...document.querySelectorAll('link[rel="stylesheet"]')]
                .map((l) => ({ href: l.getAttribute("href"), media: l.media, sheet: !!l.sheet })),
              userAgent: navigator.userAgent, devicePixelRatio,
              viewport: { width: innerWidth, height: innerHeight },
              fonts: [...document.fonts].map((f) => ({ family: f.family, style: f.style, weight: f.weight, status: f.status })),
              elements: ["overlay", "menu-buttons", "menu-explore", "menu-secondary", "mb-watch", "mb-photo", "mb-data", "soundbtn"]
                .map((id) => {
                  const el = document.getElementById(id);
                  if (!el) throw new Error(`menu-baseline: missing diagnostic target ${id}`);
                  return { id, classes: el.className, rect: el.getBoundingClientRect().toJSON(),
                    clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop,
                    hovered: el.matches(":hover"), styles: styles(el), before: styles(el, "::before"), after: styles(el, "::after") };
                }),
            };
          });
          await test.info().attach("menu-capture-state", {
            body: JSON.stringify({ browserVersion: page.context().browser().version(), ...state }, null, 2),
            contentType: "application/json",
          });
        }
        await expect(page).toHaveScreenshot(`${screenName}-${shapeName}.png`, {
          maxDiffPixels: MAX_DIFF_PIXELS,
          animations: "disabled",
          // toHaveScreenshot's own expect timeout defaults to 5s, and a
          // 1440x900 capture under SwiftShader does not finish in that — the
          // three desktop baselines failed to generate on exactly this, while
          // the smaller phone ones came out fine.
          timeout: 60_000,
        });
      });
    }
  });
}
