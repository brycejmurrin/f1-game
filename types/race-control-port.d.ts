/** RaceControl's private capabilities, constructed once by create(G).
 * Scalar reads are live, never snapshots or new state owners. The machine owns
 * its caution state; it cannot mutate the session, grid or network service.
 * Commands retain their original receivers. Announce returns false when absent
 * or rejected so local notification retries remain independent of host authority.
 * DebrisWorld, Storm, TyreModel and Log remain explicit legacy global dependencies.
 */
interface RaceControlPort {
  readonly state: GameCtx["state"];
  readonly session: GameCtx["session"];
  readonly timeTrial: boolean;
  /** A full-field practice session (G.practice; session stays "race"): cautions top out at VSC (#12246). */
  readonly practice: boolean;
  readonly _s8Stamp: GameCtx["_s8Stamp"];
  readonly raceT: number;
  readonly raceWeather: GameCtx["raceWeather"];
  /** null means no leader; undefined preserves a present, incomplete harness car. */
  readonly leaderLap: number | null | undefined;
  /** Race seed for the SC restart draw (#13593). Optional: harnesses omit it. */
  readonly seed?: () => number;
  readonly readCaution: () => unknown;
  readonly writeCaution: (enabled: boolean) => void;
  readonly networkActive: () => boolean;
  readonly ownsRaceControl: () => boolean;
  /** Borrowed payload for synchronous publication; existing transport owns copying.
   *  stormSince/wxHeld/capHoldT (and the clock's stormAtStart, stormLastT, capHoldLevel)
   *  ride the same snapshot so a race-control hand-off keeps the storm window (#8342 row 1).
   *  endCued/wxR ride it so a guest can open the SC restart window (#13593).
   *  flagAgeT/flagPeak are the hard cap's clock, so a guest that takes over ends a flag when the host would (#15595). */
  readonly reportCaution: (data: {
    level: number; sector: number; frac: number; cause: string;
    total: number; sectors: number[]; sinceT: number; phase: string;
    stormSince: number | null; stormAtStart: boolean; stormLastT: number;
    wxHeld: number; capHoldT: number; capHoldLevel: number;
    endCued: boolean; wxR: number; flagAgeT: number; flagPeak: number;
  }) => void;
  /** Same boolean contract as GameCtx.announce — false means absent/rejected (retry). */
  readonly announce: (text: string, seconds: number, kind: string) => boolean;
  readonly wetness: () => number | undefined;
  /** Per-frame RETIRED-card tick (js/race/retired-card.js); optional. */
  readonly playerWait?: () => void;
  /** Cars stopped on the road (js/race/stopped-cars.js): null, or the flag they ask for. Optional: harnesses omit it. */
  readonly stopped?: (step: number) => { level: number; sector: number; frac: number; cause: string; n: number } | null;
  readonly stoppedReset?: () => void;
  /** Tyre wear/thermal model active (TyreModel.on); false when RACE SETTINGS › TYRES is off. */
  readonly tyresOn: () => boolean;
}
