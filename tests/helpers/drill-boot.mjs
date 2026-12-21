/* drill-boot.mjs — the scaffold the nine LEARN drill VM helpers (tests/helpers/*-drill-vm.mjs) shared by copy (#7925 m6).
 *
 *   REFS                                   tests/data/learn-drill-refs.json, every helper's --write target
 *   await bootDrill(id, { game, prep })    boot the game VM, launch `id` through game.js's own host (__apex.drillLaunch),
 *                                          step to the rolling start, headless; returns { g, G }
 *   await bootLazy(game, rels)             boot the game VM and run the LEARN files a drill's own DrillRegistry host needs
 *   writeRefs(key, entry)                  refs[key] = entry, written back exactly as the helpers always wrote it
 *   await drillGame(opts)                  createGame(opts) on the FROZEN Monza (DRILL_PINS, #14200): the drills hard-code
 *                                          Monza and their suites pin scores, medals and traces byte for byte, so a live
 *                                          Monza geometry change (#14179) must not move them. `live: true` (or an explicit
 *                                          pinCircuits) opts out, for a suite that asserts on the shipped Monza.
 *
 * The drill helpers keep their drivers, ladders and tier rules; only the boot and the write live here. */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { ROOT } from "./root.mjs";
import { absSrc } from "./abs-src.mjs";

const require = createRequire(import.meta.url);
export const REFS = path.join(ROOT, "tests", "data", "learn-drill-refs.json");

const createGame = (opts) => require(path.join(ROOT, "tools", "lib", "game-vm.cjs")).createGame(opts);

/** The circuits every drill boot reads from tests/data/circuit-pins.json instead of js/circuits/ (#14199 seam). */
export const DRILL_PINS = Object.freeze(["monza"]);

/** createGame's options with the drill pin applied: explicit pinCircuits wins, `live: true` boots the live files
 *  (pinCircuits [] also beats an APEX_PIN_CIRCUITS env), otherwise DRILL_PINS. */
export function drillGameOpts({ live = false, ...opts } = {}) {
  return opts.pinCircuits != null ? opts : { ...opts, pinCircuits: live ? [] : [...DRILL_PINS] };
}

/** Boot the game VM for a drill suite: createGame on the frozen Monza unless `live: true`. */
export const drillGame = (opts) => createGame(drillGameOpts(opts));

/** Boot (drillGame: frozen Monza unless game.live), run `prep(g)` (state the drill must see at launch), launch `id` through __apex.drillLaunch, step until the
 *  drill race is past staging (at most `maxSteps`), then headless unless `headless: false`. Throws with `<id>-drill-vm:`. */
export async function bootDrill(id, { game = {}, prep, maxSteps = 600, headless = true } = {}) {
  const g = await drillGame(game);
  const G = g.G;
  if (prep) prep(g);
  const launched = await g.apex.drillLaunch(id);
  if (!launched || !launched.ok) throw new Error(`${id}-drill-vm: launch refused ` + JSON.stringify(launched));
  const up = await g.stepUntil(() => G.state === "race" && g.apex.drillState().staging === false, { maxSteps });
  if (!up.ok) throw new Error(`${id}-drill-vm: the drill race never started ` + JSON.stringify(g.apex.drillState()));
  if (headless) g.apex.headless(true);
  return { g, G };
}

/** Boot and run each repo-relative file in `rels` in the game's context (a drill driven by its own host). */
export async function bootLazy(game, rels) {
  const g = await drillGame(game);
  for (const rel of rels) vm.runInContext(readFileSync(absSrc(rel), "utf8"), g.ctx, { filename: absSrc(rel) });
  return g;
}

/** Replace refs[key] in `file` (default REFS) with `entry`: two-space JSON plus a newline, byte for byte the old form. */
export function writeRefs(key, entry, file = REFS) {
  const refs = JSON.parse(readFileSync(file, "utf8"));
  refs[key] = entry;
  writeFileSync(file, JSON.stringify(refs, null, 2) + "\n");
  return refs;
}
