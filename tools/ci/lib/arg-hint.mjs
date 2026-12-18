// arg-hint.mjs — shared "did you mean" + one-line usage for unknown CLI flags (#13524 PR 4).
// @doc Shared unknown-flag helper: did-you-mean plus a canonical one-line usage; no CLI of its own.
// @skill check-changes
//
// tools/lib/cli-args.mjs is protected, so this lives beside the CI write CLIs.
// Callers keep their own exit codes; this only formats the refusal text.
// Keep the `unknown argument` / `Unknown option` lead-in so later hooks can match it.

/** Levenshtein distance. Pure. */
export function editDistance(a, b) {
  const s = String(a), t = String(b);
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const next = s[i - 1] === t[j - 1] ? diag : Math.min(diag, prev[j], prev[j - 1]) + 1;
      diag = prev[j];
      prev[j] = next;
    }
  }
  return prev[t.length];
}

/** Closest known flag, or null. Pure. Prefers prefix hits, then edit distance ≤ maxEdits. */
export function suggestFlag(unknown, known, { maxEdits = 2 } = {}) {
  const raw = String(unknown || "");
  const name = raw.startsWith("-") ? raw : `--${raw}`;
  const pool = [...new Set((known || []).map(String))];
  if (!pool.length) return null;
  const prefix = pool.filter((k) => k.startsWith(name.slice(0, Math.min(4, name.length))) || name.startsWith(k.slice(0, Math.min(4, k.length))));
  const ranked = (prefix.length ? prefix : pool)
    .map((k) => ({ k, d: editDistance(name, k) }))
    .filter((x) => x.d > 0 && x.d <= maxEdits)
    .sort((a, b) => a.d - b.d || a.k.localeCompare(b.k));
  return ranked[0]?.k || (prefix.length === 1 ? prefix[0] : null);
}

/** Canonical one-line usage. Pure. */
export function usageLine(cmd, flags = []) {
  const list = (flags || []).filter(Boolean).join(" ");
  return list ? `usage: ${cmd} ${list}` : `usage: ${cmd}`;
}

/**
 * Unknown-flag refusal: lead-in, optional did-you-mean, accepts, one-line usage.
 * `kind` is `argument` (parseArgs) or `option` (pick-tests). Pure.
 */
export function formatUnknownArgument(unknown, { known = [], usage = "", aliases = {}, kind = "argument" } = {}) {
  const flag = String(unknown || "");
  const alias = aliases[flag];
  const near = alias || suggestFlag(flag, known);
  const lead = kind === "option" ? `Unknown option: ${flag}` : `unknown argument ${flag}`;
  const hint = near ? ` — did you mean ${near}?` : "";
  const accepts = known.length ? `\n  accepts: ${known.join(" ")}` : "";
  const use = usage ? `\n${usage}` : "";
  return `${lead}${hint}${accepts}${use}`;
}
