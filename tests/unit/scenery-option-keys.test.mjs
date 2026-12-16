// scenery-option-keys.test.mjs — every key a circuit passes in a scenery helper's
// options object must be a key that helper READS (#12693, hunt #12686 R1/R2).
//
// building() reads opts.wall, never opts.col: 61 `col` keys across Anderstorp,
// Donington and Okayama fell back to default grey, silently. Nothing in the
// engine rejects an unknown key, so this test reads both sides from source:
//
//   1. THE READS. For each member of the frozen scenery(api) contract (the
//      CONTRACT list in scenery-api-contract.test.mjs) whose engine definition in
//      js/track/scenery/ takes an options-shaped last parameter, acorn-walk the
//      definition and collect the keys it reads: `opts.x`, `opts["x"]`,
//      `const { x } = opts`, through aliases (`o = opts || {}`, `c ? opts : d`,
//      `Object.assign({}, opts)`) and into every function the object is
//      forwarded to (`neonTower(..., opts)`, `models.groundPatch(spec)`).
//      Nothing here is a hand-written key list.
//   2. THE PASSES. acorn-walk js/circuits/scenery/*.js for calls to those
//      helpers (destructured from `api`, or `api.x(...)`) and collect the keys
//      of the object literal in the options slot (or of the same-file const it
//      names, spreads included).
//
// A passed key the helper never reads is a finding. Map it to the key the helper
// reads, or drop it: never teach the test to accept it.
//
// Run: node --test tests/unit/scenery-option-keys.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as acorn from "acorn";
import * as walk from "acorn-walk";
import { ROOT } from "../helpers/root.mjs";

const ENGINE = path.join(ROOT, "js/track");
const HELPER_DIR = path.join(ROOT, "js/track/scenery");
const CIRCUITS = path.join(ROOT, "js/circuits/scenery");
const CONTRACT_TEST = path.join(ROOT, "tests/unit/scenery-api-contract.test.mjs");

// An options-shaped parameter: the trailing object a helper takes.
const OPT_PARAM = /^(opt|opts|options|spec|extra)$/;
// Calls that look at a value without reading option keys off it.
const PURE = new Set(["isArray", "isFinite", "__isFinite", "stringify", "warn", "log", "push"]);
// forestEdge only queues its arguments (`(...a) => deferredFoliage.push(a)`);
// forestEdgeNow is the function that later reads them, with the same signature.
const DEFERRED = { forestEdge: "forestEdgeNow" };

const parse = (src, module) => acorn.parse(src, { ecmaVersion: "latest", locations: true, sourceType: module ? "module" : "script" });
const isFn = (n) => !!n && /^(Arrow)?Function(Expression|Declaration)$/.test(n.type);
const keyName = (k) => (k.type === "Identifier" ? k.name : String(k.value));
const paramId = (p) => (p && p.type === "AssignmentPattern" ? p.left : p);

function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...jsFiles(p));
    else if (p.endsWith(".js")) out.push(p);
  }
  return out.sort();
}

// ---------------------------------------------------------------- 1. reads
// name -> [{ fn, file, member }]. `member` defs are reachable as `x.name(...)`:
// object properties, `x.name = fn`, and locals returned as `{ name }`.
function indexDefs(files) {
  const defs = new Map();
  const add = (name, fn, file, member) => {
    if (!defs.has(name)) defs.set(name, []);
    defs.get(name).push({ fn, file, member });
  };
  const asts = files.map((file) => [file, parse(fs.readFileSync(file, "utf8"))]);
  for (const [file, ast] of asts) {
    walk.full(ast, (n) => {
      if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && isFn(n.init)) add(n.id.name, n.init, file, false);
      else if (n.type === "FunctionDeclaration" && n.id) add(n.id.name, n, file, false);
      else if (n.type === "Property" && !n.computed && isFn(n.value)) add(keyName(n.key), n.value, file, true);
      else if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && !n.left.computed && isFn(n.right))
        add(n.left.property.name, n.right, file, true);
    });
  }
  // `const group = models.modelGroup`: a bare `group(...)` is a call of the member.
  const memberAlias = new Map();
  for (const [file, ast] of asts) {
    walk.full(ast, (n) => {
      if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.init && n.init.type === "MemberExpression" && !n.init.computed)
        memberAlias.set(file + "#" + n.id.name, n.init.property.name);
    });
  }
  for (const [file, ast] of asts) {
    walk.full(ast, (n) => {
      if (n.type !== "Property" || n.computed || n.value.type !== "Identifier") return;
      for (const d of defs.get(n.value.name) || [])
        if (d.file === file && !d.member) add(keyName(n.key), d.fn, file, true);
    });
  }
  return { defs, memberAlias };
}

function optionReader(files) {
  const { defs, memberAlias } = indexDefs(files);
  const fileOf = new Map();
  for (const list of defs.values()) for (const d of list) fileOf.set(d.fn, d.file);
  const memo = new Map();

  const binds = (f, name) => {
    const inPat = (p) => !!p && (p.type === "Identifier" ? p.name === name
      : p.type === "AssignmentPattern" ? inPat(p.left)
      : p.type === "ObjectPattern" ? p.properties.some((q) => inPat(q.value || q.argument))
      : p.type === "ArrayPattern" ? p.elements.some(inPat)
      : p.type === "RestElement" ? inPat(p.argument) : false);
    if (f.params.some(inPat)) return true;
    return f.body.type === "BlockStatement" && f.body.body.some((st) =>
      st.type === "VariableDeclaration" && st.declarations.some((d) => inPat(d.id)));
  };
  const patKeys = (pat, res) => {
    for (const pr of pat.properties) {
      if (pr.type === "RestElement") res.open.push("rest destructure");
      else if (pr.computed) res.open.push("computed destructure");
      else res.keys.add(keyName(pr.key));
    }
  };
  // Climb from a value through ?:, ||, ?? and Object.assign to the call that receives it.
  const calleeName = (c) => (c.type === "Identifier" ? c.name : c.type === "MemberExpression" && !c.computed ? c.property.name : null);
  const receiver = (anc, from) => {
    let i = from;
    for (;;) {
      const node = anc[i], par = anc[i - 1];
      if (!par) return null;
      if (par.type === "ConditionalExpression" && par.test !== node) { i--; continue; }
      if (par.type === "LogicalExpression" && par.operator !== "&&") { i--; continue; }
      if (par.type === "ObjectExpression" || par.type === "SpreadElement") { i--; continue; }
      if (par.type === "ArrayExpression") {
        // An argument list handed to an apply-style helper: run(t, ok, fn, [c, opts]).
        const call = anc[i - 2];
        if (call && call.type === "CallExpression" && call.arguments.includes(par))
          return { apply: call, arrIndex: call.arguments.indexOf(par), elem: par.elements.indexOf(node) };
        return { other: par };
      }
      if (par.type === "CallExpression" && par.arguments.includes(node)) {
        const c = par.callee;
        const name = calleeName(c);
        if (name === "assign") { i--; continue; }
        return { call: par, index: par.arguments.indexOf(node), name, member: c.type === "MemberExpression" };
      }
      if (par.type === "VariableDeclarator" && par.init === node) return { declarator: par };
      return { other: par };
    }
  };

  function readFn(fn, idx, stack) {
    const res = { keys: new Set(), open: [] };
    const pat = paramId(fn.params[idx]);
    if (!pat) return res;   // that argument is ignored: nothing is read
    if (pat.type === "RestElement") { res.open.push("rest parameter in " + path.basename(fileOf.get(fn) || "?")); return res; }
    if (pat.type === "ObjectPattern") { patKeys(pat, res); return res; }
    const aliases = new Set([pat.name]);
    const shadowed = (name, anc) => {
      for (let i = anc.length - 2; i >= 0; i--) if (isFn(anc[i]) && anc[i] !== fn && binds(anc[i], name)) return true;
      return false;
    };
    // Aliases to a fixed point: `const o = opts || {}`, `x = c ? opts : null`, `Object.assign({}, opts, …)`.
    for (let grew = true; grew;) {
      grew = false;
      walk.fullAncestor(fn.body, (n, _s, anc) => {
        if (n.type !== "Identifier" || !aliases.has(n.name) || shadowed(n.name, anc)) return;
        const r = receiver(anc, anc.length - 1);
        if (r && r.declarator && r.declarator.id.type === "Identifier" && !aliases.has(r.declarator.id.name)) {
          aliases.add(r.declarator.id.name); grew = true;
        }
      });
    }
    walk.fullAncestor(fn.body, (n, _s, anc) => {
      if (n.type !== "Identifier" || !aliases.has(n.name) || shadowed(n.name, anc)) return;
      const par = anc[anc.length - 2];
      if (!par) return;
      if (par.type === "MemberExpression") {
        if (par.object !== n) return;   // x.opts is another object's field
        if (!par.computed) res.keys.add(par.property.name);
        else if (par.property.type === "Literal") res.keys.add(String(par.property.value));
        else res.open.push("computed read, " + path.basename(fileOf.get(fn)) + ":" + par.loc.start.line);
        return;
      }
      if (par.type === "Property" && par.key === n && !par.shorthand) return;
      if (par.type === "AssignmentExpression" && par.left === n) return;   // opts = opts || {}
      if (par.type === "VariableDeclarator" && par.id === n) return;
      if (["IfStatement", "UnaryExpression", "BinaryExpression", "TemplateLiteral"].includes(par.type)) return;
      if (par.type === "LogicalExpression" && par.operator === "&&" && par.left === n) return;   // opts && opts.x
      if (par.type === "ConditionalExpression" && par.test === n) return;
      const r = receiver(anc, anc.length - 1);
      if (r && r.declarator) {
        if (r.declarator.id.type === "ObjectPattern") patKeys(r.declarator.id, res);
        return;   // an alias: its reads are walked above
      }
      if (r && r.call) {
        if (!r.name) { res.open.push("forwarded to an unnamed callee, " + path.basename(fileOf.get(fn)) + ":" + r.call.loc.start.line); return; }
        if (PURE.has(r.name)) return;
        const cal = r.call.callee;   // Object.prototype.hasOwnProperty.call(opts, "x") reads x
        if (r.name === "call" && cal.object.type === "MemberExpression" && calleeName(cal.object) === "hasOwnProperty") {
          const k = r.call.arguments[1];
          if (k && k.type === "Literal") res.keys.add(String(k.value)); else res.open.push("hasOwnProperty of a computed key");
          return;
        }
        const sub = keysOf(r.name, r.index, stack, { member: r.member, from: fileOf.get(fn) });
        sub.keys.forEach((k) => res.keys.add(k));
        res.open.push(...sub.open);
        return;
      }
      if (r && r.apply) {
        const via = applied(r, fileOf.get(fn), stack);
        via.keys.forEach((k) => res.keys.add(k));
        res.open.push(...via.open);
        return;
      }
      if (par.type === "LogicalExpression" || par.type === "ConditionalExpression") return;   // a truthiness test
      res.open.push(par.type + ", " + path.basename(fileOf.get(fn)) + ":" + par.loc.start.line);
    });
    return res;
  }

  // apply(t, ok, fn, args) => fn(t, ...args): the array element reaches fn at the spread's slot.
  function applied(r, from, stack) {
    const res = { keys: new Set(), open: [] };
    const name = calleeName(r.apply.callee);
    const cands = name ? resolve(name, r.apply.callee.type === "MemberExpression", from) : [];
    let hit = false;
    for (const { fn: ap } of cands) {
      const argsParam = paramId(ap.params[r.arrIndex]);
      if (!argsParam || argsParam.type !== "Identifier") continue;
      walk.full(ap.body, (n) => {
        if (n.type !== "CallExpression" || n.callee.type !== "Identifier") return;
        const spread = n.arguments.findIndex((a) => a.type === "SpreadElement" && a.argument.type === "Identifier" && a.argument.name === argsParam.name);
        if (spread < 0) return;
        const fnSlot = ap.params.findIndex((p) => paramId(p) && paramId(p).name === n.callee.name);
        if (fnSlot < 0) return;
        const target = r.apply.arguments[fnSlot];
        const tName = target && calleeName(target);
        if (!tName) { res.open.push("applied to an unnamed function, line " + r.apply.loc.start.line); hit = true; return; }
        const sub = keysOf(tName, spread + r.elem, stack, { member: target.type === "MemberExpression", from });
        sub.keys.forEach((k) => res.keys.add(k)); res.open.push(...sub.open); hit = true;
      });
    }
    if (!hit) res.open.push("argument array passed to " + (name || "?") + ", line " + r.apply.loc.start.line);
    return res;
  }

  // A forwarded call resolves lexically: a bare name to the same file's local (or the
  // member it aliases: `const group = models.modelGroup`), `x.name` to a member def.
  function resolve(name, member, from) {
    if (!member && from && memberAlias.has(from + "#" + name) && !(defs.get(name) || []).some((d) => d.file === from && !d.member))
      return resolve(memberAlias.get(from + "#" + name), true, from);
    let cands = defs.get(name) || [];
    if (from && !member) {
      const local = cands.filter((d) => d.file === from && !d.member);
      if (local.length) cands = local;
    }
    if (member) {
      const m = cands.filter((d) => d.member);
      cands = m.length ? m : cands.filter((d) => d.file !== from);
    }
    return cands;
  }

  // keysOf(name, idx): the keys every definition named `name` reads off argument idx;
  // where several definitions remain, the ones with an options-shaped param there.
  function keysOf(name, idx, stack = [], how = { member: false, from: null }) {
    const id = `${name}#${idx}#${how.member}#${how.from}`;
    if (memo.has(id)) return memo.get(id);
    if (stack.includes(id)) return { keys: new Set(), open: [] };
    let cands = resolve(name, how.member, how.from);
    if (cands.length > 1) {
      const shaped = cands.filter((d) => { const p = paramId(d.fn.params[idx]); return p && (p.type === "ObjectPattern" || OPT_PARAM.test(p.name)); });
      if (shaped.length) cands = shaped;
    }
    const res = { keys: new Set(), open: [] };
    if (!cands.length) res.open.push("unresolved callee " + name);
    for (const { fn } of cands) {
      const r = readFn(fn, idx, [...stack, id]);
      r.keys.forEach((k) => res.keys.add(k));
      res.open.push(...r.open);
    }
    memo.set(id, res);
    return res;
  }
  return { defs, keysOf };
}

function contractMembers() {
  let list = null;
  walk.full(parse(fs.readFileSync(CONTRACT_TEST, "utf8"), true), (n) => {
    if (n.type === "VariableDeclarator" && n.id.name === "CONTRACT") list = n.init.elements.map((e) => e.value);
  });
  assert.ok(list && list.length > 50, "CONTRACT list not found in scenery-api-contract.test.mjs");
  return list;
}

// helper name -> { index, reads:Set, open:[] } for every contract member with an options param.
function helperReads() {
  const reader = optionReader(jsFiles(ENGINE));
  const out = new Map();
  for (const name of contractMembers()) {
    const target = DEFERRED[name] || name;
    const own = (reader.defs.get(target) || []).filter((d) => d.file.startsWith(HELPER_DIR + path.sep) && !d.member);
    const shaped = own.filter((d) => {
      const p = paramId(d.fn.params[d.fn.params.length - 1]);
      return p && (p.type === "ObjectPattern" || OPT_PARAM.test(p.name));
    });
    if (!shaped.length) continue;
    const index = shaped[0].fn.params.length - 1;
    const r = reader.keysOf(target, index, [], { member: false, from: shaped[0].file });
    out.set(name, { index, reads: r.keys, open: [...new Set(r.open)], file: path.relative(ROOT, shaped[0].file) });
  }
  return out;
}

// --------------------------------------------------------------- 2. passes
// Each call in js/circuits/scenery/*.js that hands a helper an options object:
// { file, line, helper, keys:[...], unresolved? }.
function passedOptions(helpers, files = jsFiles(CIRCUITS)) {
  const rows = [];
  for (const file of files) {
    const ast = parse(fs.readFileSync(file, "utf8"));
    const fromApi = new Set();     // names destructured from `api`
    const consts = new Map();      // same-file const NAME = { ... }
    walk.full(ast, (n) => {
      if (n.type !== "VariableDeclarator" || !n.init) return;
      if (n.id.type === "ObjectPattern" && n.init.type === "Identifier" && n.init.name === "api")
        for (const p of n.id.properties) if (p.type === "Property" && p.value.type === "Identifier") fromApi.add(keyName(p.key));
      if (n.id.type === "Identifier" && n.init.type === "ObjectExpression") consts.set(n.id.name, n.init);
    });
    const keysOfObj = (obj, seen = new Set()) => {
      const keys = [], unresolved = [];
      for (const p of obj.properties) {
        if (p.type === "SpreadElement") {
          const t = p.argument;
          if (t.type === "Identifier" && consts.has(t.name) && !seen.has(t.name)) {
            const sub = keysOfObj(consts.get(t.name), new Set([...seen, t.name]));
            keys.push(...sub.keys); unresolved.push(...sub.unresolved);
          } else unresolved.push("...spread");
        } else if (p.computed) unresolved.push("[computed]");
        else keys.push(keyName(p.key));
      }
      return { keys, unresolved };
    };
    walk.full(ast, (n) => {
      if (n.type !== "CallExpression") return;
      const c = n.callee;
      let helper = null;
      if (c.type === "Identifier" && fromApi.has(c.name)) helper = c.name;
      else if (c.type === "MemberExpression" && !c.computed && c.object.type === "Identifier" && c.object.name === "api") helper = c.property.name;
      if (!helper || !helpers.has(helper)) return;
      const arg = n.arguments[helpers.get(helper).index];
      if (!arg) return;
      let obj = arg.type === "ObjectExpression" ? arg : null;
      if (!obj && arg.type === "Identifier" && consts.has(arg.name)) obj = consts.get(arg.name);
      if (!obj) return;   // a computed options value: nothing literal to check
      const { keys, unresolved } = keysOfObj(obj);
      rows.push({ file: path.relative(ROOT, file), line: n.loc.start.line, helper, keys, unresolved });
    });
  }
  return rows;
}

function unreadKeys() {
  const helpers = helperReads();
  const out = [];
  for (const r of passedOptions(helpers))
    for (const k of r.keys)
      if (!helpers.get(r.helper).reads.has(k)) out.push(`${r.file}:${r.line} ${r.helper}({ ${k} })`);
  return out;
}

// ------------------------------------------------------------------ tests
// Today's offenders, as file + helper + key (no line numbers, so an unrelated edit
// does not churn it). It only shrinks: #12693 empties it in the same PR.
const ALLOWED_UNREAD = [
  "js/circuits/scenery/anderstorp.js building({ col })",
  "js/circuits/scenery/bahrain.js building({ setback })",
  "js/circuits/scenery/cota.js building({ roof })",
  "js/circuits/scenery/donington.js broadcastCompound({ col })",
  "js/circuits/scenery/donington.js building({ col })",
  "js/circuits/scenery/donington.js building({ flat })",
  "js/circuits/scenery/donington.js building({ roof })",
  "js/circuits/scenery/donington.js spectatorHill({ h })",
  "js/circuits/scenery/fuji.js motorhome({ roof })",
  "js/circuits/scenery/fuji.js pine({ slim })",
  "js/circuits/scenery/imola.js mountain({ col })",
  "js/circuits/scenery/interlagos.js building({ roof })",
  "js/circuits/scenery/istanbul.js building({ roof })",
  "js/circuits/scenery/jerez.js building({ roof })",
  "js/circuits/scenery/mexico.js building({ roof })",
  "js/circuits/scenery/miami.js building({ roof })",
  "js/circuits/scenery/monaco.js building({ setback })",
  "js/circuits/scenery/mont_tremblant.js building({ roof })",
  "js/circuits/scenery/monza.js building({ roof })",
  "js/circuits/scenery/mosport.js broadcastCompound({ col })",
  "js/circuits/scenery/mosport.js spectatorHill({ h })",
  "js/circuits/scenery/okayama.js building({ col })",
  "js/circuits/scenery/okayama.js building({ floors })",
  "js/circuits/scenery/okayama.js building({ roof })",
  "js/circuits/scenery/okayama.js spectatorHill({ h })",
  "js/circuits/scenery/okayama.js spectatorHill({ steps })",
  "js/circuits/scenery/singapore.js building({ roof })",
  "js/circuits/scenery/suzuka.js building({ roof })",
  "js/circuits/scenery/suzuka.js building({ setback })",
];

test("every scenery(api) helper's options reads resolve from source", () => {
  const helpers = helperReads();
  // The helpers hunt #12686 named must all be covered, or the walk silently missed them.
  for (const name of ["building", "motorhome", "broadcastCompound", "pine", "cypress", "spectatorHill", "mountain", "forestEdge", "groundPatch"])
    assert.ok(helpers.has(name), `${name} not found as an options-taking helper`);
  assert.ok(helpers.size >= 50, `only ${helpers.size} options-taking helpers found`);
  const open = [...helpers].filter(([, h]) => h.open.length).map(([n, h]) => `${n} (${h.file}): ${h.open.join("; ")}`);
  assert.deepEqual(open, [], "a helper forwards its options where this test cannot follow; teach the walker the form, never allowlist the helper");
});

test("building()'s reads come from city.js and exclude the hunt's dead keys", () => {
  const b = helperReads().get("building");
  assert.equal(b.file, path.join("js", "track", "scenery", "city.js"));
  for (const k of ["wall", "arch", "kind", "windowCol", "lit", "floor"]) assert.ok(b.reads.has(k), `building should read ${k}`);
  for (const k of ["col", "roof", "flat", "setback", "floors"]) assert.ok(!b.reads.has(k), `building does not read ${k}`);
});

test("the walker flags an unread key and accepts read ones (fixture)", (t) => {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "optkeys-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, "fixture.js");
  fs.writeFileSync(f, `(function () {
    function scenery(api) {
      const { building } = api;
      const BASE = { wall: [1, 1, 1] };
      building(1, 1, 2, 3, 4, 5, { ...BASE, col: [0, 0, 0] });
      api.building(1, 1, 2, 3, 4, 5, { arch: "flat" });
    }
  })();`);
  const helpers = helperReads();
  const rows = passedOptions(helpers, [f]);
  assert.equal(rows.length, 2);
  const unread = rows.flatMap((r) => r.keys.filter((k) => !helpers.get(r.helper).reads.has(k)));
  assert.deepEqual(unread, ["col"]);
});

test("no circuit passes a scenery helper an options key it never reads", () => {
  const found = unreadKeys();
  const strip = (s) => s.replace(/:\d+ /, " ");
  const left = found.filter((s) => !ALLOWED_UNREAD.includes(strip(s)));
  assert.deepEqual(left, [], "map each key to one the helper reads (building: col -> wall, flat:true -> arch:\"flat\"), or drop it");
  const stale = ALLOWED_UNREAD.filter((a) => !found.some((s) => strip(s) === a));
  assert.deepEqual(stale, [], "fixed: remove these from ALLOWED_UNREAD");
});
