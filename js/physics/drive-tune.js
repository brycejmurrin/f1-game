/* Apex 26 — DriveTune: the live driving-feel lets (PACE, wheelbase, steer, grip).
   Pure state bag. game.js keeps the G getters; sliders write the same fields. */
const DriveTune = (function () {
  "use strict";

  function create(pace = 1.0) {
    return {
      PACE: pace,
      WHEELBASE: 3.2,
      STEER_EXPO: 2.4,
      STEER_MAX_SLIP: 0.32,
      STEER_SPEED_REF: 60,
      DRIFT: 0,
      FRONT_GRIP: 0.94,
      YAW_DAMP: 1.0,
      YAW_INERTIA: 0.58,
      PLAYER_GRIP: 1.15,
      ROAD_FOLLOW: 0,
      // The opt-in torque-balanced wheel state (#1628, OFF by decision 2026-10-27)
      // is not in this bag: WheelState.enabled() is the gate (apex26.wheelState).
    };
  }

  return { create };
})();
Object.freeze(DriveTune);
