/* css-contrast.mjs — WCAG contrast of css/ colour values, computed from the stylesheets (no browser).
   Used by light-title-contrast-11125.test.mjs. `lookup` is a custom-property getter: (name) => value.
   paint(value, lookup)  → { c: [r, g, b] 0-255, a }: hex, rgba(), var(), transparent, color-mix (oklab, srgb)
                           and the one relative form used in css/, oklch(from X clamp(…l…) 0 0).
   stops(value, lookup)  → the colour stops of a linear-gradient, or the one flat colour.
   over(paint, ground)   → opaque rgb.   ratio(rgb, rgb) → WCAG 2 contrast.
   The OKLab maths match tests/unit/nontext-contrast.test.mjs (checked there against Chromium). */
const s2l = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const l2s = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export function toOklab(rgb) {
  const [R, G, B] = rgb.map((v) => s2l(v / 255));
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
function fromOklab([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]
    .map((v) => Math.max(0, Math.min(255, l2s(v) * 255)));
}

const lum = (rgb) => rgb.map((v) => s2l(v / 255)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
export function ratio(a, b) {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export const over = ({ c, a }, ground) => c.map((v, i) => v * a + ground[i] * (1 - a));

/** Split at top-level commas. */
function splitTop(s) {
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) { out.push(s.slice(from, i).trim()); from = i + 1; }
  }
  return [...out, s.slice(from).trim()];
}
/** var(--x) and var(--x, fallback) both read --x: the lookup must know it. */
const deref = (value, lookup) => {
  let v = String(value).trim(), m;
  while ((m = v.match(/^var\((--[\w-]+)(?:\)$|,)/))) v = String(lookup(m[1])).trim();
  return v;
};

export function paint(value, lookup) {
  const v = deref(value, lookup);
  let m;
  if (v === "transparent") return { c: [0, 0, 0], a: 0 };
  if ((m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i))) {
    const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join("") : m[1];
    return { c: [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)), a: 1 };
  }
  if ((m = v.match(/^rgba?\(([^)]+)\)$/))) {
    const n = m[1].split(",").map(Number);
    return { c: n.slice(0, 3), a: n[3] ?? 1 };
  }
  if ((m = v.match(/^oklch\(from (.+) clamp\(0, \(([\d.]+) - l\) \* (\d+), 1\) 0 0\)$/))) {
    const l = Math.max(0, Math.min(1, (+m[2] - toOklab(paint(m[1], lookup).c)[0]) * +m[3]));
    return { c: fromOklab([l, 0, 0]), a: 1 };
  }
  if ((m = v.match(/^color-mix\(\s*in (oklab|srgb)\s*,([\s\S]+)\)$/))) {
    const ops = splitTop(m[2]).map((s) => {
      const p = s.match(/^([\s\S]*?)\s+([\d.]+)%$/);
      return { ...paint(p ? p[1] : s, lookup), p: p ? +p[2] / 100 : null };
    });
    if (ops.length !== 2) throw new Error(`two-operand color-mix expected: ${v}`);
    const [A, B] = ops;
    const pa = A.p ?? (B.p == null ? 0.5 : 1 - B.p), pb = B.p ?? 1 - pa, sum = pa + pb;
    const a = (A.a * pa + B.a * pb) / sum;                          // premultiplied, as CSS does
    if (!a) return { c: [0, 0, 0], a: 0 };
    const [to, from] = m[1] === "oklab" ? [toOklab, fromOklab] : [(x) => x, (x) => x];
    const x = to(A.c), y = to(B.c);
    return { c: from(x.map((q, i) => (q * A.a * pa + y[i] * B.a * pb) / (sum * a))), a: a * Math.min(1, sum) };
  }
  throw new Error(`cannot resolve colour: ${v}`);
}

export function stops(value, lookup) {
  const v = deref(value, lookup);
  const m = v.match(/^linear-gradient\(([\s\S]+)\)$/);
  if (!m) return [paint(v, lookup)];
  const parts = splitTop(m[1]);
  return parts.slice(/^[\d.]+deg|^in /.test(parts[0]) ? 1 : 0).map((s) => paint(s.replace(/\s+[\d.]+%$/, ""), lookup));
}
