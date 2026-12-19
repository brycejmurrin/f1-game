import { populatedCareerBody } from "./populated-career-fixture.mjs";

/** Mirror js/career/save-migrate.js CAREER_MIGRATIONS (save-migrate.test pins the count). */
export const CAREER_MIGRATION_STEPS = [
  (c) => { c.season = c.season || { round: 0, pts: {}, teamPts: {}, driverCodes: {} }; },
  (c) => { c.briefStake = null; c.sponsorPicks = {}; },
  (c) => { c.splitGrant = true; },
  (c) => { c.talks = c.talks && typeof c.talks === "object" && !Array.isArray(c.talks) ? c.talks : null; },
  (c) => { if (!("mediaRound" in c)) c.mediaRound = null; },
];

export function careerStartVersion(c) {
  if (c.v === undefined) return 0;
  if (typeof c.v === "string" && /^\d+$/.test(c.v)) return Number(c.v);
  return Number.isSafeInteger(c.v) && c.v >= 0 ? c.v : null;
}

export function playerLadderSnapshot(c) {
  return {
    history: JSON.parse(JSON.stringify(c.history || [])),
    tally: JSON.parse(JSON.stringify(c.tally || {})),
    results: (c.results || []).map((r) => ({ r: r.r, p: r.p, pts: r.pts })),
    owned: [...(c.owned || [])].sort(),
    dev: JSON.parse(JSON.stringify(c.dev || {})),
  };
}

export const POPULATED_AFTER_FULL = {
  history: populatedCareerBody().history,
  tally: populatedCareerBody().tally,
  results: populatedCareerBody().results,
  ownedSorted: ["sport", "sport_brakes"],
  devRow: populatedCareerBody().dev["haas:0"],
  seasonPts: { "haas:0": 43 },
};