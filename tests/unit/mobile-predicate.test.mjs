// One mobile predicate (#10699 render, #11763 garage/lighting/perf/audio): every backend publishes
// mobileTier === isMobile (glx-facade.js), so callers read isMobile only. (a) pins the facade's truth table,
// forceMobileTier included; (b) pins that no mobileTier read is left in the files that used to OR the two.
// The mobileTier key stays on the backend handles (bridge, backend-surface-parity).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { ROOT } from "../helpers/root.mjs";
const FACADE = "js/render/shared/glx-facade.js";

function boot(ua, { touch = 0, ls = {} } = {}) {
  const src = fs.readFileSync(path.join(ROOT, FACADE), "utf8");
  return vm.runInNewContext(src + ";GLX", {
    navigator: { userAgent: ua, maxTouchPoints: touch },
    localStorage: { getItem: (k) => (k in ls ? ls[k] : null) },
  }, { filename: path.join(ROOT, FACADE) });
}

test("facade truth table: mobileTier === isMobile on every device, forceMobileTier included", () => {
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
  const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36";
  const rows = [
    ["iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", {}, true],
    ["Android", "Mozilla/5.0 (Linux; Android 15; Pixel 9)", {}, true],
    ["iPad as Mac (touch)", MAC, { touch: 5 }, true],
    ["Mac desktop", MAC, {}, false],
    ["Windows desktop", WIN, {}, false],
    ["desktop + forceMobileTier=1", WIN, { ls: { "apex26.forceMobileTier": "1" } }, true],
    ["desktop + forceMobileTier=0", WIN, { ls: { "apex26.forceMobileTier": "0" } }, false],
    ["phone + legacy gfxHigh=1", "iPhone", { ls: { "apex26.gfxHigh": "1" } }, true],
  ];
  for (const [name, ua, opts, phone] of rows) {
    const g = boot(ua, opts);
    assert.equal(g.isMobile, phone, `${name}: isMobile`);
    assert.equal(g.mobileTier, g.isMobile, `${name}: mobileTier === isMobile`);
  }
});

test("no mobileTier read remains at the former OR sites (isMobile is the one predicate)", () => {
  const files = ["js/render/shared/assets.js", "js/render/shared/gfx-hi.js", "js/render/shared/mirror-pass.js",
    "js/render/three/tlx-shadow.js", "js/render/three/tlx-texhandle.js",
    "js/garage/setup-camera.js", "js/garage/scene.js", "js/garage/prebuild.js", "js/garage/pit-signs.js",
    "js/lighting/lamp-bake.js", "js/perf/title-warm.js", "js/audio/signal.js"];
  for (const f of files) {
    const code = fs.readFileSync(path.join(ROOT, f), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.doesNotMatch(code, /\bmobileTier\b/, `${f} still reads mobileTier in code`);
  }
});
