// device-table-parity.test.mjs — the HUD survey's device table (tools/lib/hud-survey-matrix.mjs) and the
// menu survey's viewports (tools/ui/menu-screens.mjs) are kept by hand; an id both name must be the same
// window, and a menu id the HUD table lacks is on a named list (#7408 row 15 / #7935 m5).
// Run: node --test tests/unit/device-table-parity.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { DEVICES } from "../../tools/lib/hud-survey-matrix.mjs";
import { VIEWPORTS } from "../../tools/ui/menu-screens.mjs";

// Menu-only windows: no HUD capture runs on them today. Adding one to DEVICES drops it from here.
const MENU_ONLY = new Set(["bryce-safari-short", "desktop-macbook-pro-16-m4", "desktop-narrow-860x560",
  "desktop-portrait-1080x1920"]);

test("every menu viewport id is a HUD device of the same size, or on the menu-only list", () => {
  for (const [id, ctx] of VIEWPORTS) {
    const dev = DEVICES[id];
    if (MENU_ONLY.has(id)) {
      assert.equal(dev, undefined, `${id} is a HUD device now: take it off MENU_ONLY`);
      continue;
    }
    assert.ok(dev, `${id}: menu viewport with no HUD device (add it to DEVICES or to MENU_ONLY)`);
    assert.deepEqual([dev.w, dev.h], [ctx.viewport.width, ctx.viewport.height], `${id}: HUD and menu disagree on the window`);
  }
});

test("the menu-only list names only real menu viewports", () => {
  const ids = new Set(VIEWPORTS.map(([id]) => id));
  for (const id of MENU_ONLY) assert.ok(ids.has(id), `${id} is not a menu viewport`);
});
