/* real-career.mjs — a started DRIVER career in a VM: the real Career, Teams and SaveMigrate with the screens that show
 * its record (experience.js, licence.js, career-ui.js). Store, parts and circuits are the smallest stubs Career.start needs.
 * Used by career-experience.test.mjs and licence.test.mjs; the stub Careers the hub tests build spread careerRecord (#16338).
 */
import vm from "node:vm";
import { absSrc } from "./abs-src.mjs";
import { i18nStub } from "./i18n-stub.mjs";
import { makeDom } from "./mini-dom.mjs";
import { read } from "./root.mjs";
import { screensStub } from "./screens-stub.mjs";

export function realCareer() {
  const dom = makeDom(), stored = new Map(), copy = (v) => JSON.parse(JSON.stringify(v));
  const tracks = Array.from({ length: 24 }, (_, i) => ({ id: "t" + i, name: "T" + i }));
  const ctx = vm.createContext({ console, document: dom.document, I18n: i18nStub(), ScrollFade: { refresh() {} } });
  ctx.window = ctx;
  ctx.Screens = screensStub((id) => dom.byId(id));
  ctx.GameStore = {
    store: { get: (k, d) => (stored.has(k) ? copy(stored.get(k)) : d), set: (k, v) => { stored.set(k, copy(v)); return true; } },
    seasonDriverId: (t, i) => t + ":" + i, migrateCareer: (c) => c,
  };
  ctx.Parts = { getFactorySetup: () => ({}), setLegality() {}, getCost: () => 1000, CATALOG: [], legalityKey: () => "" };
  ctx.Tracks = { LIST: tracks, SEASON: tracks.slice(), seasonIndex: (i) => i };
  const run = (path) => vm.runInContext(read(path), ctx, { filename: absSrc(path) });
  for (const path of ["js/core/log.js", "js/core/mat4.js", "js/core/hash32.js", "js/data/teams.js", "js/data/driver-ratings.js",
    "js/career/save-migrate.js", "js/career/regulations.js", "js/career/career-planning.js", "js/career/career-market.js",
    "js/career/career-objectives.js", "js/career/career.js", "js/career/season-cal.js", "js/ui/dom.js", "js/career/experience.js",
    "js/career/licence.js", "js/career/career-guide.js", "js/career/career-setup-ui.js", "js/career/career-ui.js"]) run(path);
  const g = vm.runInContext("({ Career, CareerExperience, CareerScreen, DriverLicence, SaveMigrate })", ctx), { Career } = g;
  ctx.GameStore.CAREER_V = g.SaveMigrate.CAREER_V;
  Career.start({ flavour: "driver", teamId: "haas", seed: 9, calendar: "24" });
  Career.engage(true);
  const ui = g.CareerScreen.create({ $: dom.byId, els: { overlay: dom.byId("overlay") }, trackIdx: 0, cssCol: () => "#fff",
    season: Career.data().season });
  return { Career, dom, ui, totals: g.CareerExperience.totals, licence: g.DriverLicence };
}

// The two record readers are pure over the career handed in, so one real pair serves every stub Career.
const { tallyOf, recordOf } = realCareer().Career;
export const careerRecord = Object.freeze({ tallyOf, recordOf });
