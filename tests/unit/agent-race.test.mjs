/* AgentRace.raceOrCount(G) — menu / count / race pin (#7932 m10, #8333 rows 4 and 10). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = fs.readFileSync(new URL("../../js/agent/agent-race.js", import.meta.url), "utf8");

function raceOrCount(state) {
  const ctx = vm.createContext({ Object });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/agent/agent-race.js") });
  return vm.runInContext(
    "AgentRace.raceOrCount(" + JSON.stringify({ state }) + ")",
    ctx,
    { filename: absSrc("js/agent/agent-race.js") },
  );
}

// Pin table: old inline `G.state === "race" || G.state === "count"` on d59924e.
const PIN = [
  ["menu", false],
  ["count", true],
  ["race", true],
];

test("raceOrCount matches the menu / count / race pin table", () => {
  for (const [state, want] of PIN) {
    assert.equal(raceOrCount(state), want, state);
    assert.equal(state === "race" || state === "count", want, "pin baseline " + state);
  }
});