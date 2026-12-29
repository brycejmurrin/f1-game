/* career-rollover-effects.test.mjs — which WAY a winter moves things (#14748).
 *
 * Bounds, reload equality and same-seed identity all survive a flipped sign, so
 * these pin direction through the real Career.rollover(): a team that beats
 * expectations gains development, a driver who finishes first develops more
 * than the same driver finishing last, and the winter report flags a rules
 * change only on the winter that crosses an era.
 *
 * Run: node --test tests/unit/career-rollover-effects.test.mjs   (test:state-unit)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

const TEAM = "haas";

function startCareer() {
  const stored = new Map();
  const copy = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const ctx = vm.createContext({ console });
  ctx.window = ctx;
  ctx.GameStore = {
    CAREER_V: 3,
    store: { get: (k, d) => (stored.has(k) ? copy(stored.get(k)) : d),
             set: (k, v) => { stored.set(k, copy(v)); return true; } },
    seasonDriverId: (t, i) => t + ":" + i, migrateCareer: (c) => c,
  };
  const list = ["albert_park", "shanghai", "suzuka", "miami"].map((id) => ({ id, name: id }));
  ctx.Tracks = { LIST: list, SEASON: list.slice(), seasonIndex(i) { return this.LIST.indexOf(this.SEASON[i]); } };
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/core/hash32.js", "js/data/teams.js", "js/data/driver-ratings.js",
    "js/physics/consts.js", "js/car/parts.js", "js/career/save-migrate.js", "js/career/regulations.js",
    "js/career/career-planning.js", "js/career/career-market.js", "js/career/career.js", "js/career/season-cal.js"]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  const { Career, Teams, Regulations } = vm.runInContext("({ Career, Teams, Regulations })", ctx);
  Career.start({ flavour: "driver", teamId: TEAM, seed: 5, seat: 0, slot: 0 });
  Career.engage(true);
  return { Career, Regulations, real: Teams.LIST.filter((t) => Teams.isReal(t)) };
}

// Finish the season as it stands and take the real winter.
function winter(Career) {
  const c = Career.data();
  c.season.round = Career.roundsTotal();
  if (c.deal) c.deal.left = 3;   // no contract to answer
  assert.ok(Career.rollover(), "the season rolled over");
  return c;
}

test("a slow team that wins develops over the winter; the fastest team that scores nothing falls back", () => {
  const { Career, real } = startCareer();
  const top = real.find((t) => t.tier === 0);
  const low = real.findLast((t) => t.tier === 4);
  assert.ok(top && low, "the grid has a tier 0 and a tier 4 team");
  const { season } = Career.data();
  for (const t of real) season.teamPts[t.id] = t === low ? 500 : t === top ? 0 : 50;
  const { tdev } = winter(Career);
  assert.ok(tdev[low.id] > 0, `${low.id} won from tier 4: tdev ${tdev[low.id]}`);
  assert.ok(tdev[top.id] < 0, `${top.id} came last from tier 0: tdev ${tdev[top.id]}`);
});

test("the same driver on the same seed develops more pace from finishing first than from finishing last", () => {
  const paceAfter = (first) => {
    const { Career, real } = startCareer();
    const { season, seat } = Career.data();
    const me = `${TEAM}:${seat}`;
    for (const t of real) t.drivers.forEach((d, i) => { season.pts[`${t.id}:${i}`] = 50; });
    assert.ok(me in season.pts, "the player's own seat is in the standings");
    season.pts[me] = first ? 500 : 0;
    const c = winter(Career);
    assert.equal(c.history.at(-1).pos, first ? 1 : real.length * 2, "the season ended where the case says");
    return c.dev[me].pace;
  };
  const best = paceAfter(true), worst = paceAfter(false);
  assert.ok(best > worst, `first ${best}, last ${worst}`);
});

test("the winter report flags a rules change only on the winter that crosses an era", () => {
  const { Career, Regulations } = startCareer();
  const span = Regulations.seasonsLeft(0);
  assert.ok(span > 1 && span <= Career.CAREER_SEASONS, `a career reaches the first era change (${span} seasons)`);
  for (let n = 1; n <= span; n++) {
    assert.equal(winter(Career).winterReport.eraChanged, n === span, `winter ${n} of ${span}`);
  }
});

// #14946 — MY TEAM season goal, hidden promise, stale custom-team tier.
function loadGrid(customTeam) {
  const stored = new Map();
  if (customTeam) stored.set("customTeam", customTeam);
  const copy = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const ctx = vm.createContext({ console });
  ctx.window = ctx;
  ctx.GameStore = {
    CAREER_V: 3,
    store: { get: (k, d) => (stored.has(k) ? copy(stored.get(k)) : d),
             set: (k, v) => { stored.set(k, copy(v)); return true; } },
    seasonDriverId: (t, i) => t + ":" + i, migrateCareer: (c) => c,
  };
  const list = ["albert_park", "shanghai", "suzuka", "miami"].map((id) => ({ id, name: id }));
  ctx.Tracks = { LIST: list, SEASON: list.slice(), seasonIndex(i) { return this.LIST.indexOf(this.SEASON[i]); } };
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/core/hash32.js", "js/data/teams.js", "js/data/driver-ratings.js",
    "js/physics/consts.js", "js/car/parts.js", "js/career/save-migrate.js", "js/career/team-identity.js",
    "js/career/regulations.js", "js/career/career-planning.js", "js/career/career-market.js", "js/career/career.js",
    "js/career/season-cal.js"]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  const { Career, Teams, DriverRatings } = vm.runInContext("({ Career, Teams, DriverRatings })", ctx);
  const custom = Teams.sanitizeCustom(customTeam || Teams.DEFAULT_CUSTOM);
  const i = Teams.LIST.findIndex((t) => t.id === "custom");
  if (i >= 0) Teams.LIST.splice(i, 1);
  Teams.LIST.push(custom);
  return { Career, Teams, DriverRatings, stored };
}

function driverCode(Career, Teams, id) {
  const c = Career.data();
  if (c.seats && c.seats[id] && c.seats[id].code) return c.seats[id].code;
  const [teamId, seat] = String(id).split(":");
  const team = Teams.LIST.find((t) => t.id === teamId);
  const d = team && team.drivers[seat | 0];
  return d ? d.code : "";
}

test("#14946 MY TEAM start ignores a hidden DRIVER promise", () => {
  const { Career } = loadGrid();
  const started = Career.start({ flavour: "myteam", teamId: "custom", seed: 9, amb: 2 });
  assert.equal(started.deal.ambition, 1);
});

test("#14946 a second MY TEAM career is priced from the captured identity tier", () => {
  const slow = { id: "custom", name: "Old Team", short: "OLD", engine: "Custom", tier: 4, custom: true,
    color: [0.1, 0.1, 0.1], color2: [0.2, 0.2, 0.2],
    stats: { speed: 70, accel: 70, cornering: 70, braking: 70 },
    drivers: [{ name: "You", code: "YOU", num: 99 }] };
  const fast = Object.assign({}, slow, { name: "New Team", short: "NEW", tier: 0 });
  const { Career, Teams, stored } = loadGrid(slow);
  Career.start({ flavour: "myteam", teamId: "custom", seed: 3, slot: 0 });
  const i = Teams.LIST.findIndex((t) => t.id === "custom");
  Teams.LIST[i] = Teams.sanitizeCustom(slow);
  stored.set("customTeam", fast);
  const next = Career.start({ flavour: "myteam", teamId: "custom", seed: 4, slot: 1 });
  assert.equal(next.deal.bonusPt, 24, "tier 0 identity, not leftover tier 4 (bonus 8)");
});

test("#14946 MY TEAM redraws the season goal each winter", () => {
  const { Career } = loadGrid();
  Career.start({ flavour: "myteam", teamId: "custom", seed: 3 });
  Career.engage(true);
  const labels = [];
  for (let n = 0; n < 5; n++) {
    const c = Career.data();
    labels.push(`${c.deal.goal.type}:${c.deal.goal.value}`);
    assert.equal(c.deal.goal.type, Career.goalTypeFor(c.year));
    winter(Career);
  }
  assert.ok(new Set(labels).size > 1, `seed 3 kept ${labels[0]} every season`);
});

test("#14946 a beatRival goal keeps naming the same driver after a winter swap", () => {
  const { Career, Teams } = loadGrid();
  Career.start({ flavour: "driver", teamId: "haas", seed: 4, seat: 0 });
  Career.engage(true);
  const c = Career.data();
  c.deal.goal = { type: "beatRival", value: "mercedes:1" };
  c.deal.left = 3;
  assert.equal(driverCode(Career, Teams, "mercedes:1"), "ANT");
  winter(Career);
  const after = Career.data();
  assert.ok((after.moves || []).some((m) => m.out === "ANT" || m.code === "ANT"),
    "seed 4 moves Antonelli in the winter market");
  assert.notEqual(driverCode(Career, Teams, "mercedes:1"), "ANT",
    "the old seat no longer holds Antonelli");
  assert.equal(after.deal.goal.type, "beatRival");
  assert.equal(driverCode(Career, Teams, after.deal.goal.value), "ANT");
  assert.equal(Career.goalLabel(after.deal.goal).includes("ANT"), true);
});

// #15210 — before the margin and the top-driver rule, Verstappen left Red Bull in 66 % of first winters.
test("#15210 over 2,000 first winters no team trades its best driver, and every swap is a clear upgrade", () => {
  const { Career, Teams, DriverRatings } = loadGrid();
  const N = 2000;
  let withSwap = 0;
  for (let seed = 1; seed <= N; seed++) {
    Career.start({ flavour: "driver", teamId: "haas", seed, seat: 1, slot: 0 });
    Career.engage(true);
    const c = winter(Career);
    assert.equal(driverCode(Career, Teams, "redbull:0"), "VER", `seed ${seed}: Verstappen stays`);
    if (!c.moves.length) continue;
    withSwap++;
    // Walk the swaps backwards from the grid as it stands, undoing each: every one is checked on the grid it was made on.
    const grid = {};
    for (const t of Teams.LIST.filter((x) => Teams.isReal(x))) for (const i of [0, 1]) {
      const code = driverCode(Career, Teams, `${t.id}:${i}`);
      grid[`${t.id}:${i}`] = { code, rating: DriverRatings.overall(DriverRatings.get(code, t.tier, c.dev[`${t.id}:${i}`])) };
    }
    const seatOf = (teamId, code) => [0, 1].map((i) => `${teamId}:${i}`).find((id) => grid[id].code === code);
    const mate = (id) => grid[id.replace(/.$/, (i) => 1 - i)];
    for (const m of c.moves.slice().reverse()) {
      const to = seatOf(m.to, m.code), from = seatOf(m.from, m.out);
      const climber = grid[to].rating, dropped = grid[from].rating;
      assert.ok(climber - dropped >= 2, `seed ${seed}: ${m.code} ${climber} for ${m.out} ${dropped}`);
      assert.ok(mate(from).rating > climber, `seed ${seed}: ${m.code} was not ${m.from}'s best driver`);
      assert.ok(mate(to).rating > dropped, `seed ${seed}: ${m.out} was not ${m.to}'s best driver`);
      [grid[to], grid[from]] = [grid[from], grid[to]];
    }
  }
  const rate = withSwap / N;
  assert.ok(rate > 0.02 && rate < 0.3, `some first winters still trade a seat, most do not: ${rate}`);
});
