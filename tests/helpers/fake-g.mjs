// A GameCtx-checked fake of the G façade (#5982).
//
// A hand-rolled `{ … }` fake can invent members the real G lacks (`isRaining`
// was fed to six tests; G has no such member), and then a test models a
// façade that does not exist. `fakeG(partial)` refuses any own key that is
// not a member of `interface GameCtx` in types/game-ctx.d.ts — the same
// parser the parity check uses (tools/check/check-gctx.mjs scanDts) — and
// closes the object like js/game.js closes the real G, so a module under test
// that writes a non-member throws too. Keep test-only recorders (a list of
// announcements, caught cautions) in the test's own closure, not on the fake.
import vm from "node:vm";
import * as acorn from "acorn";
import * as walk from "acorn-walk";
import { scanDts } from "../../tools/check/check-gctx.mjs";
import { absSrc } from "./abs-src.mjs";
import { symbolSource, GAME_REL } from "./game-source.mjs";

let members = null;

/** The member names of `interface GameCtx` (cached). */
export function gameCtxMembers() {
  if (!members) members = new Set(scanDts().members.keys());
  return members;
}

/** The own keys of `obj` that GameCtx does not declare (getters are not invoked). */
export function nonMembers(obj) {
  const known = gameCtxMembers();
  return Object.getOwnPropertyNames(obj).filter((k) => !known.has(k));
}

/**
 * @template {object} T
 * @param {T} partial  the members this test needs, real names only
 * @param {{ open?: boolean }} [opts]  open: leave the fake extensible (default: closed, like the real G)
 * @returns {T}
 */
export function fakeG(partial, opts = {}) {
  const bad = nonMembers(partial);
  if (bad.length) {
    throw new TypeError(`fakeG: not GameCtx members (types/game-ctx.d.ts): ${bad.join(", ")} — `
      + "a fake may only carry members the real G has; keep test recorders outside the fake");
  }
  return opts.open ? partial : Object.preventExtensions(partial);
}

let netMembers = null;

/** Run js/game.js's netPlayDeps() (#9281 m2) alone in a vm whose free names resolve on `scope`
 *  (G, qualiNet, raceT, …; a missing name reads undefined) and return the bag it builds. */
export function netPlayDepsIn(scope) {
  const ctx = vm.createContext(new Proxy(scope, { has: () => true, get: (t, k) => t[k] }));
  return vm.runInContext(symbolSource("function netPlayDeps() {") + ";netPlayDeps()", ctx, { filename: absSrc(GAME_REL) });
}

/** The member names of NetPlay's deps bag: the own keys of the bag game.js netPlayDeps()
 *  returns, built over a G whose every member is a plain slot (getters are not invoked). */
export function netPlayDepsMembers() {
  if (netMembers) return netMembers;
  const G = new Proxy({}, { getOwnPropertyDescriptor: () => ({ value: undefined, writable: true, enumerable: true, configurable: true }) });
  return (netMembers = new Set(Object.getOwnPropertyNames(netPlayDepsIn({ G, Object }))));
}

/**
 * A NetPlayDeps-checked fake: like fakeG, but against the keys of game.js's real
 * netPlayDeps() bag, since NetPlay.create takes that bag and never the G façade.
 * @template {object} T
 * @param {T} partial
 * @returns {T}
 */
export function fakeNetDeps(partial) {
  const known = netPlayDepsMembers();
  const bad = Object.getOwnPropertyNames(partial).filter((k) => !known.has(k));
  if (bad.length) {
    throw new TypeError(`fakeNetDeps: not members of game.js netPlayDeps(): ${bad.join(", ")} — `
      + "NetPlay reads only its deps bag; keep test recorders outside the fake");
  }
  return Object.preventExtensions(partial);
}

/**
 * The NetPlay deps-bag fake the net tests share (no G: NetPlay.create takes
 * game.js's netPlayDeps() bag, #9281): `n` cars, car `local` is the player
 * (-1: a spectator). `over` adds or replaces members (still checked).
 */
export function netStubG(n = 2, local = 0, over = {}) {
  const cars = Array.from({ length: n }, (_, i) => ({
    idx: i, local: i === local, human: i === local, isPlayer: i === local,
    s: i * 10, x: 0, px: 0, pz: 0, speed: 0, head: 0, lap: 0, mods: null,
    name: "D" + i, code: "D" + i, driverId: "drv" + i,
  }));
  return fakeNetDeps({
    cars, player: local >= 0 ? cars[local] : null,
    track: { total: 5000, n: 500 },
    lapsTarget: 3, raceT: 20, netNow: null, netStart: null, COUNTDOWN_S: 3,
    wireId: (car) => car.idx,
    setCarRole(car, human, isLocal) { car.human = human; car.local = isLocal; },
    worldFromTrack: (s, x) => ({ x, z: s }),
    announce() {},
    ...over,
  });
}

/**
 * The top-level keys of every `const G = { … }` object literal in `src` (at any
 * depth) that `known` lacks, sorted and unique: the ghosts a hand-rolled fake
 * carries (#13174). Computed keys, spreads, other names and non-literal inits
 * (`const G = fakeG({…})`) are not read.
 * @param {string} src  a test file's text
 * @param {Set<string>} [known]  the member names (default: GameCtx's)
 * @param {string} [file]  for the parse error
 * @returns {string[]}
 */
export function ghostKeys(src, known = gameCtxMembers(), file = "<src>") {
  let ast;
  try {
    ast = acorn.parse(src, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true });
  } catch (e) {
    throw new Error(`${file}: acorn could not parse it (${e.message}); the ghost scan must see every test file`);
  }
  const ghosts = new Set();
  walk.full(ast, (n) => {
    if (n.type !== "VariableDeclaration" || n.kind !== "const") return;
    for (const d of n.declarations) {
      if (d.id.type !== "Identifier" || d.id.name !== "G" || d.init?.type !== "ObjectExpression") continue;
      for (const p of d.init.properties) {
        if (p.type !== "Property" || p.computed) continue;
        const k = p.key.type === "Identifier" ? p.key.name : String(p.key.value);
        if (!known.has(k)) ghosts.add(k);
      }
    }
  });
  return [...ghosts].sort();
}
