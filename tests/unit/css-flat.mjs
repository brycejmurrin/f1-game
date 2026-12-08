/* css-flat.mjs — resolve CSS Nesting the way the cascade does, for unit tests that read a sheet as text.
   flatRules(css): ordered records [at-rule chain, full selector, declarations] (a nested `& x` / `x` under a
   single complex parent P reads `P x` ≡ `:is(P) x`; under a list it reads `:is(P1, P2) x`).
   unnestCss(css): the same sheet written back out WITHOUT style-rule nesting, so a regex or
   tests/helpers/css-rules.mjs (which flattens at-rules only) sees `P x { … }` exactly as before a nesting carve.
   Pinned by tests/unit/css-flat-equivalence-9289.test.mjs (#9289). */
const ws = (s) => s.replace(/\s+/g, " ").trim();

/** Split at top-level occurrences of `ch` (outside (), [] and strings). */
function splitTop(s, ch) {
  const out = [];
  let depth = 0, q = "", from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === ch && depth === 0) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out;
}

function stripComments(css) {
  let out = "", q = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (q) { out += c; if (c === "\\") out += css[++i] ?? ""; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") { q = c; out += c; continue; }
    if (c === "/" && css[i + 1] === "*") { const end = css.indexOf("*/", i + 2); i = end < 0 ? css.length : end + 1; out += " "; continue; }
    out += c;
  }
  return out;
}

/** Parse a block body into items: { decl } | { stmt } | { prelude, body }. */
function parseBlock(src) {
  const items = [];
  let depth = 0, q = "", from = 0, open = -1;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "{" && depth === 0) {
      if (open < 0) open = i;
      let d = 1, j = i + 1, qq = "";
      for (; j < src.length && d; j++) {
        const cj = src[j];
        if (qq) { if (cj === "\\") j++; else if (cj === qq) qq = ""; continue; }
        if (cj === '"' || cj === "'") qq = cj;
        else if (cj === "{") d++;
        else if (cj === "}") d--;
      }
      items.push({ prelude: ws(src.slice(from, open)), body: src.slice(open + 1, j - 1) });
      i = j - 1; from = j; open = -1;
    } else if (c === ";" && depth === 0) {
      const t = ws(src.slice(from, i));
      if (t) items.push(t.startsWith("@") ? { stmt: t } : { decl: t });
      from = i + 1;
    }
  }
  const tail = ws(src.slice(from));
  if (tail) items.push(tail.startsWith("@") ? { stmt: tail } : { decl: tail });
  return items;
}

function resolveSel(parent, prelude) {
  const kids = splitTop(prelude, ",").map(ws);
  if (parent == null) return kids.join(", ");
  const ps = splitTop(parent, ",").map(ws);
  const p = ps.length === 1 ? ps[0] : ":is(" + ps.join(", ") + ")";
  return kids.map((k) => (k.includes("&") ? k.replace(/&/g, p) : p + " " + k)).join(", ");
}

const GROUPING = /^@(media|supports|layer|container|scope|document|starting-style)\b/;

function flatten(items, ctx, sel, out) {
  let run = [];
  const flush = () => { if (run.length) { out.push([ctx.join(" | "), sel, run]); run = []; } };
  for (const it of items) {
    if (it.decl != null) { run.push(it.decl); continue; }
    flush();
    if (it.stmt != null) { out.push([ctx.join(" | "), sel, "@stmt " + it.stmt]); continue; }
    if (it.prelude.startsWith("@")) {
      if (GROUPING.test(it.prelude)) flatten(parseBlock(it.body), ctx.concat(it.prelude), sel, out);
      else out.push([ctx.join(" | "), sel, it.prelude + " { " + ws(it.body) + " }"]);   // @keyframes, @font-face: opaque
    } else {
      flatten(parseBlock(it.body), ctx, resolveSel(sel, it.prelude), out);
    }
  }
  flush();
}

export function flatRules(css) {
  const out = [];
  flatten(parseBlock(stripComments(css)), [], null, out);
  return out;
}


/** Write flatRules' records back out as plain CSS (each record wrapped in its own at-rule chain). */
export function unnestCss(css) {
  return flatRules(css).map(([ctx, sel, body]) => {
    const inner = typeof body === "string" ? (body.startsWith("@stmt ") ? body.slice(6) + ";" : body)
      : `${sel} { ${body.join("; ")}; }`;
    const chain = ctx ? ctx.split(" | ") : [];
    return chain.map((c) => c + " { ").join("") + inner + " }".repeat(chain.length);
  }).join("\n");
}
export { stripComments };
