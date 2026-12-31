/* #10907 — portrait cockpit: the centred rear-view frame must end left of the
   camera pill. Reads css/hud.css and css/touch-controls.css (no browser) and
   evaluates the portrait cap against the pill's own tokens.

   Reported on a 393×852 portrait viewport, cockpit camera: #hud-mirror
   x 154–239, #btn-cam ("COCKPIT") x 229–331. The frame is the 120px floor
   painted at the portrait readable zoom (10/14). The pill's border box is
   wider than its 76px min-width: 76px of label at --fs-micro 14, plus
   padding (2 * --gap) and a 1px border each side = 102px. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { cssRules, decl, rulesFor } from "../helpers/css-rules.mjs";

const hud = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");
const touch = fs.readFileSync(path.join(ROOT, "css/touch-controls.css"), "utf8");
const HUD = cssRules(hud);
const TOUCH = cssRules(touch);

const PORTRAIT = /@media \(orientation: portrait\) and \(max-width: 500px\)/;
const BASE_MIR_W = "clamp(120px, min(calc(18 * var(--vwzh)), calc(36svh / var(--hud-z))), 300px)";

/* The retest's cockpit, in the tokens those two rules actually use.
   --tap-hud is :root's 44px tap (not the touch body's 52) times BUTTON SIZE.
   --hud-z is the portrait readable floor fitHud publishes (10/14): 120px ×
   that zoom is the 85.7px frame the retest boxed as x 154–239. */
const REPORTED = {
  vw: 393, vh: 852, hudZ: 10 / 14, btnZ: 1, tap: 44, gap: 12, sar: 0, fsMicro: 14,
};

function portraitMirror() {
  return rulesFor(HUD, "#hud-mirror", { context: PORTRAIT }).find((r) => r.decls.has("--mir-w")) || null;
}

/* Lengths in px. vw/svh resolve against the scenario. var() uses env, else
   its fallback. Enough for the mirror cap and nothing else. */
function evalLen(expr, env) {
  const s = String(expr);
  let i = 0;
  const skip = () => { while (s[i] === " ") i++; };
  function exprAdd() {
    let v = term();
    for (;;) {
      skip();
      if (s[i] === "+") { i++; v += term(); }
      else if (s[i] === "-") { i++; v -= term(); }
      else break;
    }
    return v;
  }
  function term() {
    let v = unary();
    for (;;) {
      skip();
      if (s[i] === "*") { i++; v *= unary(); }
      else if (s[i] === "/") { i++; v /= unary(); }
      else break;
    }
    return v;
  }
  function unary() {
    skip();
    if (s[i] === "+") { i++; return unary(); }
    if (s[i] === "-") { i++; return -unary(); }
    return primary();
  }
  function args() {
    const out = [exprAdd()];
    for (;;) {
      skip();
      if (s[i] !== ",") break;
      i++;
      out.push(exprAdd());
    }
    skip();
    if (s[i] === ")") i++;
    return out;
  }
  function primary() {
    skip();
    if (s[i] === "(") { i++; const v = exprAdd(); skip(); if (s[i] === ")") i++; return v; }
    if (s.startsWith("var(", i)) {
      i += 4;
      skip();
      const start = i;
      while (s[i] && s[i] !== "," && s[i] !== ")") i++;
      const name = s.slice(start, i).trim();
      skip();
      let fallback = null;
      if (s[i] === ",") { i++; fallback = exprAdd(); }
      skip();
      if (s[i] === ")") i++;
      if (Object.prototype.hasOwnProperty.call(env, name)) return env[name];
      if (fallback === null) throw new Error(`unset ${name}`);
      return fallback;
    }
    const fn = /^(min|max|clamp|calc)\(/.exec(s.slice(i));
    if (fn) {
      i += fn[0].length;
      const xs = args();
      if (fn[1] === "min") return Math.min(...xs);
      if (fn[1] === "max") return Math.max(...xs);
      if (fn[1] === "clamp") return Math.min(Math.max(xs[0], xs[1]), xs[2]);
      return xs[0];
    }
    const m = /^(-?(?:\d+\.?\d*|\.\d+))(px|vw|svh)?/.exec(s.slice(i));
    if (!m) throw new Error(`cannot read "${s.slice(i, i + 24)}" in ${s}`);
    i += m[0].length;
    const n = Number(m[1]);
    if (m[2] === "vw") return n / 100 * env.vw;
    if (m[2] === "svh") return n / 100 * env.vh;
    return n;
  }
  const v = exprAdd();
  skip();
  if (i !== s.length) throw new Error(`trailing "${s.slice(i)}" in ${s}`);
  return v;
}

function scenarioEnv(t, extra) {
  return Object.assign({
    vw: t.vw,
    vh: t.vh,
    "--hud-z": t.hudZ,
    "--vwzh": (t.vw / 100) / t.hudZ,
    "--tap-hud": t.tap * t.btnZ,
    "--gap": t.gap,
    "--sar": t.sar,
    "--hud-btn-z": t.btnZ,
    "--fs-hud-micro": t.fsMicro,
  }, extra);
}

/* Pill box in screen px, from the touch-controls rules (not from the mirror's
   copy of them). Portrait chrome height is --tap-hud; the in-race right is
   the island inset plus that height plus --gap / 2. */
function pillBox(t, labelPx) {
  const chromeH = t.tap * t.btnZ;
  const right = (10 + t.sar) + chromeH + t.gap / 2;
  const minW = 76 * t.btnZ;
  const pad = t.gap * t.btnZ;
  const width = Math.max(minW, labelPx + 2 * pad + 2);
  return { right, width, left: t.vw - right - width };
}

function painted(localW, t) {
  const visual = localW * t.hudZ;
  return { visual, right: t.vw / 2 + visual / 2 };
}

function mirrorLocals(rule, t) {
  const env = scenarioEnv(t);
  for (const name of ["--mir-cam-air", "--mir-cam-r", "--mir-cam-label", "--mir-cam-w", "--mir-room", "--mir-w"]) {
    env[name] = evalLen(rule.decls.get(name), env);
  }
  return env;
}

test("the shipped frame stays centred; only a portrait phone overrides its width", () => {
  assert.equal(decl(HUD, "#hud-mirror", "--mir-w"), BASE_MIR_W, "landscape and desktop keep the centred clamp");
  assert.equal(decl(HUD, "#hud-mirror", "left"), "50%");
  assert.equal(decl(HUD, "#hud-mirror", "transform"), "translateX(-50%)");
  assert.equal(decl(HUD, "#hud-mirror", "height"), "calc(var(--mir-w) * 2 / 7)");
  const cap = portraitMirror();
  assert.ok(cap, "portrait phone #hud-mirror cap");
  assert.deepEqual(cap.context, ["@layer hud", "@media (orientation: portrait) and (max-width: 500px)"]);
  for (const prop of ["top", "left", "transform", "height", "width"]) {
    assert.equal(cap.decls.has(prop), false, `portrait cap must not move ${prop}`);
  }
});

test("portrait cockpit: the capped frame ends left of the COCKPIT pill (#10907)", () => {
  const cap = portraitMirror();
  assert.ok(cap, "portrait phone #hud-mirror cap");
  assert.equal(cap.decls.get("--mir-cam-air"), "8px");
  assert.equal(cap.decls.get("--mir-cam-r"),
    "calc(var(--hud-island-chrome-inset, 10px + var(--sar)) + var(--tap-hud) + var(--gap) / 2)");
  assert.equal(cap.decls.get("--mir-cam-label"),
    "calc(76px * var(--fs-hud-micro) / 14px * var(--hud-btn-z, 1))");
  assert.equal(cap.decls.get("--mir-cam-w"),
    "calc(var(--mir-cam-label) + 2 * var(--gap) * var(--hud-btn-z, 1) + 2px)");
  assert.equal(cap.decls.get("--mir-room").startsWith("calc((100vw - 2 * (var(--mir-cam-r) + var(--mir-cam-w) + var(--mir-cam-air)))"), true);
  assert.equal(cap.decls.get("--mir-w").startsWith(`min(${BASE_MIR_W}, max(48px, var(--mir-room)))`), true);

  // The pill side of the same tokens, read from touch-controls.css.
  const portraitChrome = rulesFor(TOUCH, ":is(#btn-cam, #pausebtn, #campicker)", { context: /@media \(orientation: portrait\)/ })
    .find((r) => r.decls.has("--hud-chrome-h"));
  assert.ok(portraitChrome, "portrait chrome height");
  assert.equal(portraitChrome.decls.get("--hud-chrome-h"), "var(--tap-hud)");
  const portraitCam = rulesFor(TOUCH, "#btn-cam", { context: /@media \(orientation: portrait\)/ })
    .find((r) => r.decls.has("min-width"));
  assert.ok(portraitCam, "portrait #btn-cam min-width");
  assert.equal(portraitCam.decls.get("min-width"), "calc(76px * var(--hud-btn-z))");
  assert.equal(portraitCam.decls.get("padding"), "0 calc(var(--gap) * var(--hud-btn-z))");
  assert.equal(decl(TOUCH, ":is(#btn-cam, #pausebtn, #campicker)", "--hud-chrome-gap"), "calc(var(--gap) / 2)");
  assert.equal(decl(TOUCH, "body.in-race:not(.hud-hidden) > #btn-cam", "right"),
    "calc(var(--hud-island-chrome-inset, 10px + var(--sar)) + var(--hud-chrome-h) + var(--hud-chrome-gap))");
  assert.equal(decl(TOUCH, "#btn-cam", "border").startsWith("1px"), true);

  for (const t of [REPORTED, { ...REPORTED, hudZ: 1 }]) {
    const locals = mirrorLocals(cap, t);
    const label = locals["--mir-cam-label"];
    const pill = pillBox(t, label);
    assert.equal(Math.abs(locals["--mir-cam-r"] - pill.right) < 1e-6, true, "cap inset is the pill's right");
    assert.equal(Math.abs(locals["--mir-cam-w"] - pill.width) < 1e-6, true, "cap width is the pill's border box");
    const frame = painted(locals["--mir-w"], t);
    const base = painted(evalLen(BASE_MIR_W, scenarioEnv(t)), t);
    assert.equal(base.right > pill.left, true,
      `uncapped frame must overlap on ${t.vw} at zoom ${t.hudZ} (the bug)`);
    assert.equal(frame.right < pill.left, true,
      `capped frame still crosses the pill (${frame.right.toFixed(2)} vs ${pill.left.toFixed(2)})`);
    assert.equal(Math.abs((pill.left - frame.right) - 8) < 0.05, true,
      `clearance should be the 8px air, got ${(pill.left - frame.right).toFixed(2)}`);
  }
});

test("hood camera: the portrait cap does not change the frame's top or height ratio", () => {
  const cap = portraitMirror();
  assert.ok(cap, "portrait phone #hud-mirror cap");
  assert.equal(decl(HUD, "#hud-mirror", "top"),
    // --visor-top is the HELMET opening (#16040): 0 on the hood, so the first term decides there.
    "max(calc(8px + var(--sat) / var(--hud-z) + var(--hud-top-h, var(--hud-top-h-0)) + 8px), calc(var(--visor-top, 0px) / var(--hud-z)))");
  assert.equal(cap.decls.has("top"), false);
  assert.equal(cap.decls.has("height"), false);
  // Height stays width * 2/7, so a narrower frame ends higher. The hood's
  // 3px gap under the frame (mirror bottom y 142, gaps y 145) cannot shrink.
  assert.equal(decl(HUD, "#hud-mirror", "height"), "calc(var(--mir-w) * 2 / 7)");
});
