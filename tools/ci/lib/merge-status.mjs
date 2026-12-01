// merge-status.mjs — the merge-gate `gate` COMMIT STATUS as a reader sees it (#7837 F1).
// @doc The merge-gate `gate` commit status (land.yml): its state, age, measured tip and the STALE / REFUSED / ARM-RACE flags.
//
// land.yml posts merge-gate's verdict as the commit status `gate` on the PR head (context `gate`, description the
// `= merge-gate passed|refused|waiting|error …` line cut at 140 chars; the ruleset requires it). It is NOT the
// ready-gate `Structural guards` check-run, which pr-board shows as READY. On 2026-12-01 the board showed only the
// ready-gate and hid 34 refused or hours-old merge gates behind `gate=passed → NONE` (#7837 root cause 1).
// Pure helpers; the reader passes the `commits/<sha>/statuses` page (newest first, as the API returns it).

/** Minutes after which a passed or waiting merge gate is STALE: land.yml re-gates well inside this when it works. */
export const STALE_MIN = 45;
/** Minutes a passed, unarmed `land` PR may sit before it is an ARM-RACE (post/arm lost the race to a tip move). */
export const ARM_RACE_MIN = 5;
/** Minutes after which a passed, CLEAN, unarmed gate is CLEAN-UNARMED: nothing will arm it (#7803 #7808 sat 5 h). */
export const CLEAN_UNARMED_MIN = 30;
/** Minutes a gate measured on a moved tip gets to re-gate before it is STALE (land.yml's `retry` re-gates at once). */
export const REGATE_GRACE_MIN = 10;

const STATE = { success: "passed", failure: "refused", pending: "waiting", error: "error" };

/** The tip a `gate` description says it measured (12+ hex chars), else null. Pure.
 *  Forms: `tip=<sha>` (the full line, when it survived the 140-char cut), `the gate measured <sha> (now …)`,
 *  `between trusted-rows (<a>) and land-gate (<b>)` (the land-gate half). */
export function measuredTip(description) {
  const d = String(description || "");
  const m = /\btip=([0-9a-f]{7,40})\b/.exec(d) || /\bmeasured ([0-9a-f]{7,40})\b/.exec(d) || /\bland-gate \(([0-9a-f]{7,40})\)/.exec(d);
  return m ? m[1] : null;
}

/** The `<row>=FAIL` rows of a refusal line, in order. Pure. */
export const refusedRows = (description) => [...String(description || "").matchAll(/\b([a-z][\w-]*)=FAIL\b/g)].map((m) => m[1]);

/** The newest `gate` status in a statuses page → { state: none|passed|refused|waiting|error, at, description, tip,
 *  rows, url }. Pure. */
export function mergeStatus(statuses) {
  const g = (Array.isArray(statuses) ? statuses : []).filter((s) => s?.context === "gate")
    .sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0))[0];
  if (!g) return { state: "none", at: null, description: "", tip: null, rows: [], url: null };
  const description = String(g.description || "");
  return { state: STATE[g.state] || String(g.state || "none"), at: g.created_at || null, description,
    tip: measuredTip(description), rows: g.state === "failure" ? refusedRows(description) : [], url: g.target_url || null };
}

/** True when `tip` (a prefix, as the description cut it) is not the deploy tip. Unknown either side: false. Pure. */
export const tipMoved = (tip, deployTip) => !!(tip && deployTip && !String(deployTip).toLowerCase().startsWith(String(tip).toLowerCase()));

/** A PR a merge train can board (merge-train.mjs carCandidates): open, ready, `land`, no `hold`, not armed, not a
 *  train itself. Its gate state does not matter: the screen re-measures every car on the fold. Pure. */
export function trainBoardable({ draft, land, hold, armed, branch = "" }) {
  return !draft && !!land && !hold && !armed && !String(branch).startsWith("train/");
}

/**
 * The flags an orchestrator acts on, from one row's merge status. Pure.
 *   REFUSED <rows>   the gate refused; a refusal on `retest` alone of a train-boardable PR says `(boards a train)`:
 *                    the train screen re-tests it on the fold, so it is not a sync reason (#7837 F4).
 *   STALE <age>      passed or waiting, and older than STALE_MIN, or measured on a tip that has since moved and
 *                    REGATE_GRACE_MIN old (a re-gate in flight is not a stall).
 *   ARM-RACE <age>   passed on a `land` PR, unarmed for ARM_RACE_MIN or more.
 *   CLEAN-UNARMED <age>  passed, mergeable_state `clean`, unarmed, and older than CLEAN_UNARMED_MIN or measured on a
 *                    tip that has since moved: the success will never arm; it replaces STALE and ARM-RACE on that row
 *                    (orchestrator addendum on #7837, 2026-12-01 02:40Z).
 * @param {{ state: string, at: string|null, tip: string|null, rows: string[] }} ms
 * @param {{ deployTip?: string|null, armed?: boolean, land?: boolean, boardable?: boolean, mergeableState?: string|null, now?: number }} ctx
 * @returns {string[]}
 */
export function mergeFlags(ms, { deployTip = null, armed = false, land = false, boardable = false, mergeableState = null, now = Date.now() } = {}) {
  if (!ms || ms.state === "none") return [];
  const mins = (now - Date.parse(ms.at || "")) / 60000;
  const age = Number.isFinite(mins) ? ageWord(mins) : "?";
  const out = [];
  if (ms.state === "refused") {
    const rows = ms.rows.length ? ms.rows.join(",") : "?";
    out.push(`REFUSED ${rows}${ms.rows.length === 1 && ms.rows[0] === "retest" && boardable ? " (boards a train)" : ""}`);
  }
  if (ms.state === "passed" && !armed && mergeableState === "clean" && (mins >= CLEAN_UNARMED_MIN || tipMoved(ms.tip, deployTip))) {
    return [`CLEAN-UNARMED ${age}`];
  }
  if (ms.state === "passed" || ms.state === "waiting") {
    const moved = tipMoved(ms.tip, deployTip) && mins >= REGATE_GRACE_MIN;
    if (moved || mins >= STALE_MIN) out.push(`STALE ${age}${moved ? ` measured ${String(ms.tip).slice(0, 8)}, tip ${String(deployTip).slice(0, 8)}` : ""}`);
  }
  if (ms.state === "passed" && land && !armed && mins >= ARM_RACE_MIN) out.push(`ARM-RACE ${age}`);
  return out;
}

/** "45m", "3h", "2d" for a number of minutes. Pure. */
export function ageWord(mins) {
  const m = Math.max(0, Math.round(mins));
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}

/** `passed 12m @83e21108`, `refused 3h`, `-`: the MERGE column. Pure. */
export function mergeLabel(ms, now = Date.now()) {
  if (!ms || ms.state === "none") return "-";
  const mins = (now - Date.parse(ms.at || "")) / 60000;
  return `${ms.state} ${Number.isFinite(mins) ? ageWord(mins) : "?"}${ms.tip ? ` @${ms.tip.slice(0, 8)}` : ""}`;
}
