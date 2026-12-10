// @doc Tip sweep job names and complete shard receipt checks shared by the planner and Board alarm.
// @section runner

export const JOB_PREFIX = "sweep ";
const SHARD_SUFFIX = /\s+\d+\/(\d+)$/;

/** `sweep circuits 2/4` → `circuits`; `sweep ui` → `ui`. */
export const groupOfJob = (name) => String(name || "").slice(JOB_PREFIX.length).trim().replace(SHARD_SUFFIX, "");

export function sweepJobsByGroup(jobs) {
  const groups = new Map();
  for (const job of jobs) {
    if (!String(job.name || "").startsWith(JOB_PREFIX)) continue;
    const group = groupOfJob(job.name);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(job);
  }
  return groups;
}

/** A whole-group job or exactly one job for every position in a single shard total. */
export function completeSweepGroup(group, jobs) {
  if (!group || !jobs.length) return false;
  const total = SHARD_SUFFIX.exec(jobs[0].name)?.[1];
  if (!total) return jobs.length === 1 && jobs[0].name === `${JOB_PREFIX}${group}`;
  if (jobs.length !== Number(total)) return false;
  const names = new Set(jobs.map((job) => job.name));
  return jobs.every((_, i) => names.has(`${JOB_PREFIX}${group} ${i + 1}/${total}`));
}
