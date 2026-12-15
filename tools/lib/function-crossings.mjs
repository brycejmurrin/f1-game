// @doc Ranks a file's top-level functions by boundary crossings, for extract-module.mjs --rank.
//
// Why (skill-creator review 2026-12-12, slim-bloat): picking a carve range meant sorting lsp_outline rows by hand by
// how many file-scope names each function touches. A function's crossings are the distinct names it reads from the
// file's module scope (each becomes a `G.<name>` or a parameter after a move: `out`) plus the references to it from
// the rest of the file (`in`). The module scope is the body of a lone IIFE (`(function () { … })()`, the js/ shape)
// or the program itself. Fewest crossings first = the cheapest whole function to carve.
import * as espree from "espree";
import * as eslintScope from "eslint-scope";

/** Source text → the module scope and its parse. Throws on a parse error. */
function moduleScope(src) {
  const ast = espree.parse(src, { ecmaVersion: 2023, range: true, loc: true, sourceType: "script" });
  const sm = eslintScope.analyze(ast, { ecmaVersion: 2023 });
  const g = sm.globalScope;
  const iife = (e) => {
    const call = e && (e.type === "CallExpression" ? e : e.type === "UnaryExpression" ? e.argument : null);
    return call && call.type === "CallExpression" && /Function/.test(call.callee.type) ? call.callee : null;
  };
  // The biggest top-level IIFE (`(function(){…})()` or `const X = (function(){…})()`) when it holds most of the file.
  const fn = ast.body.map((s) => iife(s.type === "ExpressionStatement" ? s.expression
    : s.type === "VariableDeclaration" && s.declarations.length === 1 ? s.declarations[0].init : null))
    .filter(Boolean).sort((a, b) => (b.range[1] - b.range[0]) - (a.range[1] - a.range[0]))
    .find((f) => (f.range[1] - f.range[0]) * 2 > src.length) || null;
  const scope = fn ? sm.acquire(fn) : g;
  return { scope: scope || g, sm };
}

/** Top-level `function f(){}` and `const f = function/arrow` in the module scope → [{ name, line, endLine, node }]. */
function topFunctions(scope) {
  const out = [];
  for (const v of scope.variables) {
    for (const d of v.defs) {
      const n = d.type === "FunctionName" ? d.node
        : d.type === "Variable" && d.node.init && /Function/.test(d.node.init.type) ? d.node.init : null;
      if (n) out.push({ name: v.name, variable: v, node: d.type === "FunctionName" ? n : d.node, line: n.loc.start.line, endLine: n.loc.end.line });
    }
  }
  return out;
}

const inside = (r, node) => r[0] >= node.range[0] && r[1] <= node.range[1];

/** Source → [{ name, line, endLine, lines, out, in, crossings, outNames }], fewest crossings first. Pure. */
export function rankFunctions(src) {
  const { scope, sm } = moduleScope(src);
  const fns = topFunctions(scope);
  const moduleVars = new Set(scope.variables);
  return fns.map((f) => {
    const outNames = new Set();
    for (const s of sm.scopes) {
      if (!inside(s.block.range, f.node)) continue;
      for (const ref of s.references) {
        const v = ref.resolved;
        if (v && moduleVars.has(v) && v !== f.variable) outNames.add(v.name);
      }
    }
    const inbound = f.variable.references.filter((ref) => !inside(ref.identifier.range, f.node)).length;
    return { name: f.name, line: f.line, endLine: f.endLine, lines: f.endLine - f.line + 1, out: outNames.size, in: inbound,
      crossings: outNames.size + inbound, outNames: [...outNames].sort() };
  }).sort((a, b) => a.crossings - b.crossings || b.lines - a.lines || a.line - b.line);
}

/** Source → Map name → `let|const|var|function|class|param` for every module-scope (then program-scope) name; a name
 *  not declared in the file is absent (the caller prints it as `global`). Why (skill audit 2026-12-14, slim-bloat):
 *  extract-module's analyse pass listed free names untagged, so which were `let`s (the `G` accessors a carve costs)
 *  meant grepping the file by hand. Throws on a parse error. Pure. */
export function declKinds(src) {
  const { scope, sm } = moduleScope(src);
  const kinds = new Map();
  for (const s of [scope, sm.globalScope]) {
    for (const v of s.variables) {
      const d = v.defs[0];
      if (!d || kinds.has(v.name)) continue;
      kinds.set(v.name, d.type === "Variable" ? d.parent.kind : d.type === "FunctionName" ? "function"
        : d.type === "ClassName" ? "class" : d.type === "Parameter" ? "param" : d.type.toLowerCase());
    }
  }
  return kinds;
}

/** Compact rows: `name×crossings  L<start>-<end> (<lines> lines) out=<n> in=<n>`. Pure. */
export function rankLines(rows, { top = 40 } = {}) {
  return rows.slice(0, top).map((r) => `${r.name}×${r.crossings}  L${r.line}-${r.endLine} (${r.lines} lines) out=${r.out} in=${r.in}`);
}
