/** Shared populated career payload in pre-migration shapes (hand-authored). */
export function populatedCareerBody(overrides = {}) {
  return {
    flavour: "driver",
    team: "haas",
    money: 5120,
    year: 2026,
    rep: 44,
    seat: 0,
    driver: { name: "Populated Driver", code: "POP", num: 17 },
    seed: 4242,
    season: {
      round: 3,
      pts: { AAA: 43 },
      teamPts: { haas: 43 },
      driverCodes: {},
      finishes: {},
      roundPts: {},
    },
    owned: ["sport", "sport_brakes"],
    fitted: { brakes: "sport" },
    results: [{ r: 0, p: 1, pts: 25 }, { r: 1, p: 3, pts: 15 }],
    history: [
      { pos: 2, cPos: 3, wins: 1, podiums: 3, pts: 200, year: 2025 },
      { pos: 1, cPos: 2, wins: 2, podiums: 5, pts: 280, year: 2024 },
    ],
    tally: { seasons: 2, wins: 3, podiums: 8, titles: 1, cTitles: 0, pts: 480 },
    dev: { "haas:0": { craft: 2, awareness: -1, consistency: 1, experience: 5 } },
    tdev: { haas: 1 },
    deal: { salary: 12, bonusPt: 6, left: 2, years: 2 },
    budgetLvl: 1,
    facility: 2,
    paidSponsors: [],
    offers: [],
    moves: [],
    seats: {},
    obj: null,
    aiParts: {},
    ...overrides,
  };
}

export function careerFileEnvelope(careerKey, career) {
  return {
    format: "apex26-career-v1",
    exportedAt: "2026-12-17T00:00:00.000Z",
    build: "populated-migration-test",
    excluded: "synthetic populated legacy saves for save-migrate ladder tests",
    count: 1,
    careers: { [careerKey]: career },
  };
}