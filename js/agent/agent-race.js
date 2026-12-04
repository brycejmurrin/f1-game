/* Apex 26 — AgentRace: shared race/count predicates for the agent surface (#7932 m10, #8333 rows 4 and 10).
   Countdown and the running race share one helper so apex, agentview rollout and apex-cam stay aligned. */
const AgentRace = (function () {
  "use strict";

  function raceOrCount(G) {
    const st = G && G.state;
    return st === "race" || st === "count";
  }

  return { raceOrCount };
})();
Object.freeze(AgentRace);
