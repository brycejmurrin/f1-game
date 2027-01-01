// dom-pressed-roving.test.mjs — Dom.paintPressed and Dom.rovingStep (#7151 UI row; #6455 rows 1 + 5).
// The table is the behaviour of the hand-written copies they replace: the select-screen
// filter chips and the PHOTO STUDIO lighting tabs wrapped ArrowLeft/ArrowRight and
// jumped on Home/End. appearance-opts' accent chips now use rovingStep too (#10579): Up/Down map to
// Left/Right and the edge keys wrap instead of clamping.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/dom.js"), "utf8");

function load() {
  const ctx = vm.createContext({});
  vm.runInContext(SRC + "\n;globalThis.Dom = Dom;", ctx, { filename: absSrc("js/ui/dom.js") });
  return ctx.Dom;
}

test("Dom.rovingStep: wrap on the arrows, Home/End jump, other keys null", () => {
  const { rovingStep } = load();
  // [key, at, count, want]
  const table = [
    ["ArrowRight", 0, 4, 1], ["ArrowRight", 3, 4, 0], ["ArrowLeft", 0, 4, 3], ["ArrowLeft", 2, 4, 1],
    ["Home", 2, 4, 0], ["End", 0, 4, 3], ["ArrowRight", 0, 1, 0], ["ArrowLeft", 0, 1, 0],
    ["ArrowUp", 1, 4, null], ["ArrowDown", 1, 4, null], ["Enter", 1, 4, null], [" ", 1, 4, null],
  ];
  for (const [key, at, count, want] of table) {
    assert.equal(rovingStep(key, at, count), want, `rovingStep(${JSON.stringify(key)}, ${at}, ${count})`);
  }
});

test("Dom.paintPressed writes one spelling from a truthy state", () => {
  const { paintPressed } = load();
  const attrs = {};
  const node = { setAttribute: (k, v) => { attrs[k] = v; } };
  for (const [on, want] of [[true, "true"], [false, "false"], [1, "true"], [0, "false"], [null, "false"], ["x", "true"]]) {
    paintPressed(node, on);
    assert.equal(attrs["aria-pressed"], want, `paintPressed(${JSON.stringify(on)})`);
  }
  // The VM realm has its own TypeError, so match the name, not the constructor.
  assert.throws(() => paintPressed(null, true), { name: "TypeError" }, "a null element throws, like the copies");
});

// #9550 m1: the three remaining roving-tab copies, frozen as they read at b2cadb86, against
// the Dom.rovingStep form each caller now uses. Same index (or element) for every key at
// both ends, an empty list, and setup-sheet's value-not-found (at = -1) chooser.
const OLD = {
  camTabKey(key, index, n) { // js/camera/tuner-panel.js
    let next = null;
    if (key === "ArrowRight") next = (index + 1) % n;
    else if (key === "ArrowLeft") next = (index - 1 + n) % n;
    else if (key === "Home") next = 0;
    else if (key === "End") next = n - 1;
    return next;
  },
  chipKey(key, i, n) { // js/camera/flyby-editor.js
    let next = null;
    if (key === "ArrowRight") next = (i + 1) % n;
    else if (key === "ArrowLeft") next = (i - 1 + n) % n;
    else if (key === "Home") next = 0;
    else if (key === "End") next = n - 1;
    return next;
  },
  chooser(key, at, options) { // js/garage/setup-sheet.js cs-category keydown
    let next;
    if (key === "ArrowLeft") next = options[(at + options.length - 1) % options.length];
    else if (key === "ArrowRight") next = options[(at + 1) % options.length];
    else if (key === "Home") next = options[0];
    else if (key === "End") next = options.at(-1);
    return next || null;
  },
};

test("#9550 m1: tuner-panel, flyby-editor and setup-sheet copies match Dom.rovingStep", () => {
  const { rovingStep } = load();
  const keys = ["ArrowRight", "ArrowLeft", "Home", "End", "ArrowUp", "ArrowDown", "Enter", " "];
  for (const n of [1, 2, 5]) {
    for (const at of [0, n - 1]) {
      for (const key of keys) {
        const msg = `${key} at ${at} of ${n}`;
        assert.equal(rovingStep(key, at, n), OLD.camTabKey(key, at, n), "camTabKey " + msg);
        assert.equal(rovingStep(key, at, n), OLD.chipKey(key, at, n), "chipKey " + msg);
      }
    }
  }
  for (const n of [0, 1, 2, 5]) {
    const options = Array.from({ length: n }, (_, k) => ({ value: "c" + k }));
    for (const at of [-1, 0, Math.max(0, n - 1)]) {
      for (const key of keys) {
        const step = rovingStep(key, at, options.length);
        const now = (step == null ? null : options[step]) || null;
        assert.equal(now, OLD.chooser(key, at, options), `chooser ${key} at ${at} of ${n}`);
      }
    }
  }
});


// #9618 m1+m2+m3: the exact `setAttribute("aria-pressed", x ? "true" : "false")` copies outside js/ui now call
// Dom.paintPressed; the per-file call counts pin it. Left out (VM tests load them without dom.js):
// career-ui.js, race-settings.js, setup-sheet.js, real-race-tab.js; m3: tuner-panel.js (camera-tuner-a11y), free-cam.js,
// photo-cam.js, photo-looks.js (free-cam, photo-kit, photomode-hold), bench-run.js, metrics-panel.js, xr-ui.js (xr-phase0),
// lobby.js (net-lobby-lifecycle).
const REPOINTED = {
  "js/career/career-setup-ui.js": 6, "js/career/season-ui.js": 2,
  "js/editor/designer.js": 14, "js/data/live.js": 3, "js/data/telemetry-view.js": 7,
  "js/data/results.js": 1, "js/data/telemetry.js": 1,
  // #9618 m3 (the two whose VM tests load them with a Dom)
  "js/audio/panel.js": 1, "js/perf/phone-recorder.js": 1,
};
for (const [file, n] of Object.entries(REPOINTED)) {
  test(`${file}: ${n} Dom.paintPressed call(s), no hand-written aria-pressed copy`, () => {
    const src = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.equal((src.match(/Dom\.paintPressed\(/g) || []).length, n);
    assert.equal((src.match(/setAttribute\("aria-pressed", [^;]*? \? "true" : "false"\)/g) || []).length, 0);
  });
}

// #9662: the `setAttribute("aria-pressed", String(x))` sites with a proven-boolean x call Dom.paintPressed; none remain in
// js/ (the change-only setter wrappers setAttr/attrIf/attr are a different shape). career-ui.js and setup-sheet.js still
// hold #9618's ternary copies, so this table pins only the String form.
const REPOINTED_9662 = {
  "js/camera/cockpit-preview.js": 1, "js/career/career-planning-ui.js": 2, "js/career/career-ui.js": 1,
  "js/data/telemetry-player.js": 2, "js/data/telemetry-replay.js": 1,
  "js/editor/bridge-panel.js": 1, "js/editor/scenery-panel.js": 1, "js/editor/selection-panel.js": 1,
  "js/garage/arrival.js": 1, "js/garage/setup-camera.js": 5, "js/garage/setup-experiments.js": 2,
  "js/garage/setup-sheet.js": 4, "js/garage/surface-inspection.js": 1, "js/input/phone-pad-page.js": 8,
  "js/learn-drills/grip.js": 1, "js/learn-drills/lines.js": 1, "js/learn-drills/stint.js": 1,
  "js/learn-drills/telemetry.js": 1, "js/share/share-card-chips.js": 1, "js/ui/experience.js": 1,
};
for (const [file, n] of Object.entries(REPOINTED_9662)) {
  test(`${file}: ${n} Dom.paintPressed call(s), no String(x) aria-pressed copy (#9662)`, () => {
    const src = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.equal((src.match(/Dom\.paintPressed\(/g) || []).length, n);
    assert.equal((src.match(/setAttribute\(\s*["']aria-pressed["']\s*,\s*String\(/g) || []).length, 0);
  });
}

test("#10579: appearance-opts chip row delegates to Dom.rovingStep (edges wrap, Up/Down map; the DOM-level pin is appearance-opts test 24)", () => {
  const { rovingStep } = load();
  const map = (k) => (k === "ArrowUp" ? "ArrowLeft" : k === "ArrowDown" ? "ArrowRight" : k);
  assert.equal(rovingStep(map("ArrowLeft"), 0, 5), 4, "Left on first wraps to last");
  assert.equal(rovingStep(map("ArrowUp"), 0, 5), 4, "Up on first wraps to last");
  assert.equal(rovingStep(map("ArrowRight"), 4, 5), 0, "Right on last wraps to first");
  assert.equal(rovingStep(map("ArrowDown"), 4, 5), 0, "Down on last wraps to first");
  assert.equal(rovingStep("Home", 3, 5), 0);
  assert.equal(rovingStep("End", 1, 5), 4);
});

test("#11317 H1: Dom.rovingStep takes the event and lets Alt/Ctrl/Meta+Arrow pass", () => {
  const { rovingStep } = load();
  assert.equal(rovingStep({ key: "ArrowRight" }, 1, 4), 2, "a plain event steps like its key");
  assert.equal(rovingStep({ key: "Home" }, 3, 4), 0);
  for (const mod of ["altKey", "ctrlKey", "metaKey"]) {
    for (const key of ["ArrowLeft", "ArrowRight", "Home", "End"]) {
      assert.equal(rovingStep({ key, [mod]: true }, 1, 4), null, `${mod}+${key} passes`);
    }
  }
  assert.equal(rovingStep({ key: "ArrowLeft", shiftKey: true }, 1, 4), 0, "Shift is not a browser shortcut");
});

// A source rule over the callers, not a behaviour test. A caller that hands rovingStep `e.key` skips the modifier
// check above, then preventDefaults the browser's own Alt+ArrowLeft (Back). Four tab rows still did. A caller that
// passes a bare key has to test the modifiers itself first (appearance-opts remaps Up/Down, so it does).
test("source rule: each Dom.rovingStep caller hands over the event or checks the modifiers itself", () => {
  const files = fs.readdirSync(path.join(ROOT, "js"), { recursive: true })
    .map((f) => path.join("js", String(f))).filter((f) => f.endsWith(".js") && f !== path.join("js", "ui", "dom.js"));
  const calls = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), "utf8");
    for (const m of text.matchAll(/Dom\.rovingStep\(\s*([^,]+),/g)) {
      calls.push({ at: f + ": " + m[0], arg: m[1].trim(), guarded: /altKey/.test(text.slice(Math.max(0, m.index - 600), m.index)) });
    }
  }
  assert.ok(calls.length >= 6, "the scan finds the callers (" + calls.length + ")");
  const bare = calls.filter((c) => !/^(e|ev|event)$/.test(c.arg) && !c.guarded).map((c) => c.at);
  assert.deepEqual(bare, [], "a bare key reaches rovingStep with no modifier check");
});

// #16339: the rule above only reads files that already call the helper, so a hand-written copy was invisible to it.
// This one reads every js/ file: all four key names and a `%` wrap inside one short stretch of code is a roving row
// written by hand. Lists of key names with no wrap (menu-nav's caret keys, apex-bridge's key roster) do not match.
function handWrittenRows(text) {
  // One pass, strings kept: a "js/race/*" in a line comment or a string must not open a block comment.
  const code = text.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "$1");
  const KEYS = [/\bArrowLeft\b/, /\bArrowRight\b/, /\bHome\b/, /\bEnd\b/, /%/];
  return [...code.matchAll(/\bArrow(?:Left|Right)\b/g)].some((m) => {
    const near = code.slice(Math.max(0, m.index - 250), m.index + 420);
    return KEYS.every((k) => k.test(near));
  });
}

// Rows that are more than a tab row, each with its reason. Shrink this list; a new entry needs a reason too.
const HAND_WRITTEN_OK = {
  "js/camera/cam-picker.js": "a popup grid: a focus outside it starts at -1, and Escape is in the same chain",
  "js/data/hub.js": "the ring adds the menu and CLOSE buttons, and Home/End cover the tabs only",
  "js/ui/setting-row.js": "a radio group: Space and Enter pick, and Shift passes",
};

test("source rule: no js/ file writes its own arrow-key tab row; Dom.rovingStep is the one copy (#16339)", () => {
  const found = fs.readdirSync(path.join(ROOT, "js"), { recursive: true }).map((f) => "js/" + String(f).split(path.sep).join("/"))
    .filter((f) => f.endsWith(".js") && f !== "js/ui/dom.js" && handWrittenRows(fs.readFileSync(path.join(ROOT, f), "utf8")));
  assert.deepEqual(found.sort(), Object.keys(HAND_WRITTEN_OK).sort(), "use Dom.rovingStep(e, at, count)");
});

test("the hand-written row scan sees each shape the copies had, and passes the helper's callers", () => {
  const chain = 'if (e.key === "ArrowRight") n = (i + 1) % c; else if (e.key === "ArrowLeft") n = (i - 1 + c) % c; else if (e.key === "Home") n = 0; else if (e.key === "End") n = c - 1;';
  const table = 'const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: c - 1 }[e.key]; show((to + c) % c);';
  const list = 'if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return; n = (at + d + c) % c;';
  const tight = 'if(e.key==="Home")n=0;else if(e.key==="End")n=c-1;else if(e.key==="ArrowLeft")n=(i-1+c)%c;else if(e.key==="ArrowRight")n=(i+1)%c;';
  for (const src of [chain, table, list, tight, `// see js/race/*\n${chain}\n/* end */`, `const g = "js/*";\n${chain}\n/* end */`]) assert.equal(handWrittenRows(src), true, src);
  const mapped = 'const key = e.key === "ArrowUp" ? "ArrowLeft" : e.key === "ArrowDown" ? "ArrowRight" : e.key; const n = Dom.rovingStep(key, at, c);';
  for (const src of [mapped, "const KEYS = { ArrowLeft: 1, ArrowRight: 1, Home: 1, End: 1 };", "// " + chain]) assert.equal(handWrittenRows(src), false, src);
});
