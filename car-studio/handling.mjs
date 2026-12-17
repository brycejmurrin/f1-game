// Fractions of the game's F1 reference speed. Keep PACE, tyres, team upgrades,
// drag, fuel, wind and surface effects in the existing driving simulation.
function profile(spec) {
  const ratios = Object.freeze(spec.ratios);
  const drive = {
    ...spec,
    fit(base) {
      for (const stat of ['speed','accel','cornering','braking']) base[stat] *= spec[stat];
      // Keep runtime helpers out of serialized builds and replay snapshots.
      Object.defineProperty(base,'drive',{value:drive});
      return base;
    },
    // Approximate aero-assisted braking. The base rating is the average
    // over a stop from reference speed, where mean squared speed is 1/3.
    brakeLoad(speed, top, wing) {
      const v = Math.max(0,Math.min(1,speed/top));
      return 1 + spec.brakeAero * (wing*v*v - 1/3);
    },
    high(gear, top) { return top * spec.speed * (ratios[Math.min(6,gear)-1] ?? 0); },
    gear(speed, top) {
      for (let g=1; g<6; g++) if (speed <= drive.high(g,top)+.01) return g;
      return 6;
    },
    // The engine mixer, HUD and wheel share a normalized rev range.
    rpm(car, top, idle, redline) {
      const fraction = Math.max(0,car.speed) / Math.max(1,drive.high(car.gear || 1,top));
      return Math.max(idle,redline * Math.min(1.04,fraction));
    },
    // Piecewise torque delivery below, through and above the power band.
    pull(car, top) {
      const r = Math.max(0,Math.min(1,car.speed / drive.high(car.gear || 1,top)));
      const [low,mid,peak] = spec.curve;
      const torque = r < .7 ? low+(mid-low)*r/.7 : mid+(peak-mid)*(r-.7)/.3;
      return torque * (car.shiftT > 0 ? .12 : 1);
    }
  };
  return Object.freeze(drive);
}

export const handling = Object.freeze({
  F2: profile({
    description:'F2 · 6 speeds · Turbo kick at mid revs, strong aero grip and late braking.',
    speed:.94, accel:.91, cornering:.96, braking:.89, brakeAero:.24, aero:.78, inertia:.97, lock:.99, coast:.94,
    ratios:[.355,.50,.633,.757,.875,1.055], curve:[.88,1.08,1.01], pitch:.82, shift:.065
  }),
  F3: profile({
    description:'F3 · 6 speeds · Light turn-in and a high-revving V6. Carry speed through corners.',
    speed:.85, accel:.79, cornering:.91, braking:.74, brakeAero:.16, aero:.59, inertia:.88, lock:1.05, coast:.84,
    ratios:[.34,.49,.625,.754,.881,1.055], curve:[1.01,1,1.09], pitch:.76, shift:.085
  }),
  GT: profile({
    description:'GT · 6 speeds · Strong low revs, slower turn-in and longer stops. Brake early.',
    speed:.83, accel:.735, cornering:.83, braking:.63, brakeAero:.06, aero:.24, inertia:1.36, lock:.92, coast:.74,
    ratios:[.364,.519,.66,.785,.897,1.04], curve:[1.17,1.05,.93], pitch:.69, shift:.105, fixedWing:true
  })
});
