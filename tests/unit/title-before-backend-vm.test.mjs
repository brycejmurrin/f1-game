/* title-before-backend-vm.test.mjs — #7683 (#7492 P11a): which title doors are
 * bound while the 3D backend is still loading?
 *
 * The REAL js/game.js boots in tools/lib/game-vm.cjs with RendererBoot.start()
 * replaced by a promise that never settles, the state a phone sits in while the
 * three.js island downloads. The golden names the doors bound at that moment.
 *
 * TODAY: none. game.js awaits rendererBoot.start() before TitleMenu.create, so
 * every door waits on three.js and a tap only lands in index.html's BOOT TAP
 * queue (html[data-booted] stays unset). The control boot proves the probe sees
 * doors when boot completes, so the empty golden is not vacuous. P11b (wire the
 * title before the await, decision D2 A) changes BOUND_WHILE_BACKEND_LOADS to the
 * doors that need no engine; this file is the test it turns.
 *
 * Run: node --test tests/unit/title-before-backend-vm.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));
const MANIFEST = require(path.join(ROOT, "tools/manifest.cjs"));
const RENDERER_BOOT = "js/render/renderer-boot.js";

// Every title door the shell paints (#menu-buttons), read from index.html.
const DOORS = [...new Set(fs.readFileSync(path.join(ROOT, "index.html"), "utf8")
  .match(/id="mb-[a-z]+"/g).map((m) => m.slice(4, -1)))].sort();

// The golden. P11b edits this line, nothing else.
const BOUND_WHILE_BACKEND_LOADS = [];

/** Boot, then report which doors carry a click handler and whether html[data-booted] is set. */
async function bootAndProbe({ stallBackend }) {
  let sandbox = null;
  const clickBound = new Set();
  const onSandbox = (sb) => {
    sandbox = sb;
    const byId = sb.document.getElementById.bind(sb.document);
    sb.document.getElementById = (id) => {
      const el = byId(id);
      if (el && DOORS.includes(id) && !el.__probed) {
        Object.defineProperty(el, "__probed", { value: true });
        const add = el.addEventListener;
        el.addEventListener = function (type, fn, o) { if (type === "click") clickBound.add(id); return add.call(this, type, fn, o); };
      }
      return el;
    };
  };
  let starts = 0;
  const onEval = (rel, ctx) => {
    if (!stallBackend || rel !== RENDERER_BOOT) return;
    const RB = ctx.RendererBoot;
    ctx.RendererBoot = Object.freeze(Object.assign({}, RB, {
      create(...a) { return Object.assign({}, RB.create(...a), { start: () => { starts++; return new Promise(() => {}); } }); },
    }));
  };
  let game = null, bootError = null;
  try { game = await createGame({ onSandbox, onEval }); }
  catch (e) { bootError = e; }
  const doc = sandbox.document;
  const bound = DOORS.filter((id) => {
    const el = doc.getElementById(id);
    return typeof el.onclick === "function" || clickBound.has(id);
  });
  const booted = Object.prototype.hasOwnProperty.call(doc.documentElement.dataset || {}, "booted");
  if (game && game.close) game.close();
  return { bound, booted, starts, bootError };
}

test("title doors bound while rendererBoot.start() never resolves (golden)", { timeout: 120000 }, async () => {
  assert.ok(DOORS.length >= 15 && DOORS.includes("mb-race"), "index.html paints the title doors");

  const control = await bootAndProbe({ stallBackend: false });
  assert.equal(control.bootError, null, "the control boot reaches __apex");
  assert.ok(control.booted, "a completed boot sets html[data-booted]");
  assert.deepEqual(["mb-career", "mb-daily", "mb-race"].filter((id) => control.bound.indexOf(id) < 0), [],
    "a full boot binds the doors, so the probe can see a bound door");

  const stalled = await bootAndProbe({ stallBackend: true });
  assert.equal(stalled.starts, 1, "game.js asked the backend to start exactly once");
  assert.notEqual(stalled.bootError, null, "boot is parked on the backend: __apex never appears");
  assert.deepEqual(stalled.bound, BOUND_WHILE_BACKEND_LOADS, "doors bound before three.js has loaded");
  assert.equal(stalled.booted, BOUND_WHILE_BACKEND_LOADS.length > 0,
    "html[data-booted] (the shell's cue that a tap now acts) is set only when a door is bound");
});
