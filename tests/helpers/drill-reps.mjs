/* drill-reps.mjs — where a drill VM helper's drive() stops on a multi-rep drill (#13601, orchestrator ruling
 * 7844563241). A drill with `reps: {n}` (js/learn-drills/registry.js) settles only after n goal events: host.tick()
 * stays null and no card goes up until the set settles, and the medal and the learnMedals.v1 store are written only
 * then. So a helper's drive(…, {until}) asks this watcher after every frame:
 *
 *   until "rep" (default): the first rep boundary (state().rep.i advances) returns THAT rep's own score, read from
 *     host.active().reps.list, plus the variant being run. A rep carries no medal and saves nothing. Calibration
 *     rows (refs, tiers, late/no-brake) drive one rep each, so their cost stays one goal event.
 *   until "set": the settled set (host.tick()'s or host.lastResult()'s result), medal and store written.
 *
 * A drill without reps settles on its one event in either mode, as before. The set's LAST rep settles the set, so
 * "rep" refuses to start there (RETRY first). */

/** @param host a DrillRegistry host; @param until "rep" | "set". Returns watch(settled) → a result, or null to go on. */
export function repWatch(host, until = "rep") {
  if (until !== "rep" && until !== "set") throw new Error("drive: until is 'rep' or 'set', not " + until);
  const rep0 = host.state()?.rep || null;
  if (until === "rep" && rep0 && rep0.i >= rep0.n) throw new Error("drive: rep " + rep0.i + "/" + rep0.n + " would settle the set; RETRY first or drive {until:'set'}");
  return function watch(settled) {
    if (settled) return settled;   // the set settled (or a single-event drill finished)
    if (until === "set" || !rep0) return null;
    const st = host.state();
    if (!st || !st.rep || st.rep.i <= rep0.i) return null;
    const list = host.active()?.reps?.list || [];
    if (list.length !== st.rep.i - 1) throw new Error("drive: rep " + (st.rep.i - 1) + " ended but score() banked nothing");
    return { ...list[list.length - 1], variant: st.variant, rep: st.rep.i - 1, n: st.rep.n };
  };
}
