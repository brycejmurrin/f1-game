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
