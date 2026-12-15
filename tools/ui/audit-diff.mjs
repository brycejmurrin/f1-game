// LAYOUT AUDIT DIFF — compare two layout-audit audit.json files cell by cell.
// @doc Library behind `layout-audit --diff <before.json>`: added / fixed findings per screen|viewport cell (no browser).
// @skill survey-ui-matrix
//
// A finding is one entry of a category layout-audit counts as "something to
// look at": clipped, offscreen, docOverflowX, errors, tinyTaps, underHardware,
// starved, hudOverlap. Identity is category + element (+ the clipping ancestor for
// `clipped`), so a box that moved a few px is not a new finding, but a control
// that newly clips is. A cell skipped in either run is listed as unmeasured,
// never as a pass.
import fs from "node:fs";

const LISTS = ["clipped", "offscreen", "tinyTaps", "underHardware", "starved", "hudOverlap", "errors"];

/** The finding keys of one audit row, as a Set of strings. */
export function rowFindings(row) {
  const out = new Set();
  // Multiple controls can share a descriptor (e.g. SVG groups clipped by
  // #title-car). Number repeats per identity so list order and box movement
  // stay irrelevant, but an increase or decrease survives Set comparison.
  for (const cat of LISTS) {
    const counts = new Map();
    for (const f of row[cat] || []) {
      const name = typeof f === "string" ? f : `${f.el}${f.by ? " past " + f.by : ""}`;
      const count = (counts.get(name) || 0) + 1;
      counts.set(name, count);
      out.add(count === 1 ? `${cat}: ${name}` : `${cat} #${count}: ${name}`);
    }
  }
  if (row.docOverflowX) out.add("docOverflowX");
  return out;
}

// Identity of one cell: screen | viewport, plus the theme when it is not the
// default dark (theme-axis.mjs), so a `--theme=dark,light` run's rows neither
// overwrite nor diff against each other, and every pre-axis row (no `theme`,
// measured dark) keeps the key it always had.
export const auditCellKey = (r) => r.screen + "|" + r.viewport + (r.theme && r.theme !== "dark" ? "|" + r.theme : "");
const cellKey = auditCellKey;

/**
 * Diff two parsed audit.json objects ({rows:[…]}).
 * Returns {added, removed, skipped, missing, absent, unmeasured, compared}: added/removed are
 * [{cell, finding}]; skipped = cells skipped in either run; missing = cells in
 * `before` absent from `after` (outside the re-run's scope).
 */
export function diffAudits(before, after) {
  const b = new Map((before.rows || []).map((r) => [cellKey(r), r]));
  const a = new Map((after.rows || []).map((r) => [cellKey(r), r]));
  const added = [], removed = [], skipped = [], missing = [], absent = [], unmeasured = [];
  let compared = 0;
  for (const [cell, ar] of a) {
    const br = b.get(cell);
    // rootPresent:false = the screen's root was missing/hidden, so nothing was measured: never clean (#8142).
    if (ar.rootPresent === false) { absent.push(cell); continue; }
    if (ar.skipped || br?.skipped || br?.rootPresent === false) { skipped.push(cell); continue; }
    const af = rowFindings(ar);
    const bf = br ? rowFindings(br) : new Set();
    compared++;
    // A legacy report did not check these pairs. Never claim it proved a
    // regression or fix, and still require a comparable run for a clean verdict.
    function record(list, finding, source, other) {
      const entry = { cell, finding };
      if (finding.startsWith("hudOverlap: ")) {
        if (other && !Array.isArray(other.hudOverlap)) {
          unmeasured.push({ ...entry, side: other === br ? "baseline" : "after" });
          return;
        }
        if (source.hudOverlapTransient?.includes(finding.slice("hudOverlap: ".length))) entry.transient = true;
      }
      list.push(entry);
    }
    for (const f of af) if (!bf.has(f)) record(added, f, ar, br);
    for (const f of bf) if (!af.has(f)) record(removed, f, br, ar);
  }
  for (const cell of b.keys()) if (!a.has(cell)) missing.push(cell);
  return { added, removed, skipped, missing, absent, unmeasured, compared };
}

/** Only comparable results can pass. A missing root, incompatible HUD
 *  measurements or a run with no measured cells needs another capture. */
export function diffVerdict(d) {
  if (d.added.length) return "NEW";
  if ((d.absent || []).length) return "ABSENT";
  if (d.unmeasured?.length) return "UNMEASURED";
  if (!d.compared) return "EMPTY";
  return "ok";
}

/** Human summary lines; the last line starts `= diff`. */
export function formatDiff(d) {
  const lines = [];
  for (const [sign, changes] of [["+", d.added], ["-", d.removed]]) {
    for (const x of changes) lines.push(`${sign} ${x.cell}  ${x.finding}${x.transient ? " (one of two samples)" : ""}`);
  }
  for (const x of d.unmeasured || []) lines.push(`? ${x.cell}  ${x.finding} (no ${x.side} measurement, rerun that cell)`);
  for (const c of d.skipped) lines.push(`? ${c}  skipped (unmeasured; re-run that cell alone)`);
  for (const c of d.absent || []) lines.push(`! ${c}  root absent (nothing measured; not clean)`);
  if (d.missing.length) lines.push(`  ${d.missing.length} baseline cell(s) not in the new run (out of scope)`);
  lines.push(`= diff ${diffVerdict(d)}: ${d.compared} cells compared, `
    + `${d.added.length} new, ${d.removed.length} fixed, ${d.skipped.length} skipped`);
  return lines;
}

/** CLI body: prints the diff; returns 1 when `after` has a finding `before`
 *  lacked, or for absent, unmeasured or empty comparisons; 2 when either file is missing. */
export function runDiff(beforePath, afterPath) {
  for (const [what, p] of [["baseline", beforePath], ["after", afterPath]]) {
    if (!fs.existsSync(p)) { console.error(`layout-audit --diff: ${what} audit not found: ${p}`); return 2; }
  }
  const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
  const d = diffAudits(read(beforePath), read(afterPath));
  for (const l of formatDiff(d)) console.log(l);
  return diffVerdict(d) === "ok" ? 0 : 1;
}
