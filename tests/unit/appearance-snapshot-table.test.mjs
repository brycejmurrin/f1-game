// #7923 m20: the eager AppearanceStudio stub and the lazy AppearanceStudioBody
// each carried ENUMS, DEFAULTS, VISUAL_KEYS, LOOKS and normalizeSnapshot.
// This pin deep-equals those tables and the normalizer's output. It passes
// while both copies exist and after the body reads the stub's copy.
//
// Run: node --test tests/unit/appearance-snapshot-table.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import path from "node:path";
import { ROOT, read } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";

const STUB_REL = "js/ui/appearance-studio.js";
const BODY_REL = "js/ui/appearance-studio-ui.js";
const TABLES = ["ENUMS", "DEFAULTS", "VISUAL_KEYS", "LOOKS"];

// One object covers the named bad fields; {} is the empty input.
const INPUTS = [
  {
    uiTheme: "nope",
    hudScale: 10,
    hudAccentHex: "#AABBCC",
    hudBtnOpacity: 999,
    hudLayout: { v: 1 },
  },
  {},
];

function asVar(source, name) {
  return source.replace(new RegExp(`^const ${name}\\b`, "m"), `var ${name}`);
}

function sliceLiteral(source, name) {
  const token = `const ${name} = `;
  const at = source.indexOf(token);
  if (at < 0) return null;
  let i = at + token.length;
  while (source[i] === " " || source[i] === "\n") i += 1;
  if (source[i] !== "{") return null;
  let depth = 0;
  const start = i;
  for (; i < source.length; i += 1) {
    const c = source[i];
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    } else if (c === "\"" || c === "'") {
      const q = c;
      i += 1;
      while (i < source.length && source[i] !== q) {
        if (source[i] === "\\") i += 1;
        i += 1;
      }
    }
  }
  return null;
}

function evalObject(source, name, rel) {
  const lit = sliceLiteral(source, name);
  if (!lit) return null;
  return vm.runInNewContext(`(${lit})`, Object.create(null), { filename: absSrc(rel), timeout: 1000 });
}

function readTable(api, source, name, rel) {
  if (api && api[name] != null) return api[name];
  const own = evalObject(source, name, rel);
  if (own) return own;
  if (source.indexOf(`AppearanceStudio.${name}`) >= 0) return null;
  return null;
}

const plain = (v) => JSON.parse(JSON.stringify(v));

function boot() {
  const stubSrc = read(path.join(ROOT, STUB_REL));
  const bodySrc = read(path.join(ROOT, BODY_REL));
  const defaultsSrc = read(path.join(ROOT, "js/data/settings-defaults.js"));
  const context = vm.createContext({
    GameStore: { store: { get: (_k, d) => d, set: () => true } },
    Log: { info() {}, warn() {} },
    setTimeout,
    clearTimeout,
    document: { body: null, addEventListener() {}, hidden: true },
    window: { matchMedia: () => ({ matches: false }) },
  });
  ensureM4(context);
  vm.runInContext(asVar(defaultsSrc, "SettingsDefaults"), context, { filename: absSrc("js/data/settings-defaults.js") });
  vm.runInContext(asVar(stubSrc, "AppearanceStudio"), context, { filename: absSrc(STUB_REL) });
  vm.runInContext(asVar(bodySrc, "AppearanceStudioBody"), context, { filename: absSrc(BODY_REL) });
  return { stubSrc, bodySrc, studio: context.AppearanceStudio, body: context.AppearanceStudioBody };
}

test("appearance snapshot tables and normalizeSnapshot match across the stub and the body", () => {
  const { stubSrc, bodySrc, studio, body } = boot();
  assert.equal(typeof studio.normalizeSnapshot, "function");
  assert.equal(typeof body.normalizeSnapshot, "function");
  for (const name of TABLES) {
    const stubTable = readTable(studio, stubSrc, name, STUB_REL);
    let bodyTable = readTable(body, bodySrc, name, BODY_REL);
    // After the body drops its own literal it reads the stub's table at call time.
    if (bodyTable == null && bodySrc.indexOf(`AppearanceStudio.${name}`) >= 0) bodyTable = stubTable;
    assert.ok(stubTable != null, `stub ${name}`);
    assert.ok(bodyTable != null, `body ${name}`);
    assert.deepEqual(plain(bodyTable), plain(stubTable), name);
  }
  for (const input of INPUTS) {
    assert.deepEqual(plain(body.normalizeSnapshot(input)), plain(studio.normalizeSnapshot(input)));
  }
  const bodyFns = bodySrc.match(/function normalizeSnapshot\b/g);
  if (!bodyFns) assert.equal(body.normalizeSnapshot, studio.normalizeSnapshot);
});
