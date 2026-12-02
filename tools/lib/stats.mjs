// stats.mjs — the small order statistics tools/ report: median, nearest-rank quantile, mean.
// @doc One owner for the copied median/quantile/mean helpers; an empty input answers null (tools/perf/lib keeps NaN).

/** Median of `xs` (the input is not reordered); null when empty. */
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Nearest-rank quantile `p` (0..1) of the finite values in `xs`; null when none. */
export function quantile(xs, p) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
}

/** Arithmetic mean; null when empty. */
export function mean(a) {
  if (!a.length) return null;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s / a.length;
}
