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
    // Leave the stateless gear lookup available for resets and manual recovery.
    // Hold the taller gear through small speed losses during a torque cut.
    autoGear(car,top) {
      const next = drive.gear(car.speed,top);
      if (next === car.gear-1 && car.speed >= drive.high(next,top)*.96) return car.gear;
      return next;
    },
    // The engine mixer, HUD and wheel share a normalized rev range.
    rpm(car, top, idle, redline) {
      const fraction = Math.max(0,car.speed) / Math.max(1,drive.high(car.gear || 1,top));
      return Math.max(idle,redline * Math.min(1.04,fraction));
    },
    // Piecewise torque delivery below, through and above the power band.
    pull(car, top, dt=0, throttle=0) {
      const r = Math.max(0,Math.min(1,car.speed / drive.high(car.gear || 1,top)));
      const [low,mid,peak] = spec.curve;
      let torque = r < .7 ? low+(mid-low)*r/.7 : mid+(peak-mid)*(r-.7)/.3;
      // Exhaust flow builds pressure under load. A short gear cut retains
      // most of the boost while a lift into a hairpin vents it quickly.
      if (spec.turbo) {
        const flow = Math.min(1,r*1.7);
        const target = flow * throttle * (car.shiftT > 0 ? .72 : 1);
        const pressure = car.turboSpool || 0;
        car.turboSpool = pressure + (target-pressure)*(1-Math.exp(-dt*(target>pressure ? 4 : 9)));
        torque *= 1 - spec.turbo*(flow-car.turboSpool);
      }
      return torque * (car.shiftT > 0 ? .12 : 1);
    }
  };
  return Object.freeze(drive);
}

export const handling = Object.freeze({
  F2: profile({
    id:'F2',
    description:'F2 · 6 speeds · Turbo kick at mid revs, strong aero grip and late braking.',
    speed:.94, accel:.91, cornering:.96, braking:.89, brakeAero:.24, aero:.78, inertia:.97, lock:.99, coast:.94,
    ratios:[.355,.50,.633,.757,.875,1.055], curve:[.88,1.08,1.01], pitch:.82, shift:.065,
    turbo:.23, brightness:.96, springRate:12, transfer:.95
  }),
  F3: profile({
    id:'F3',
    description:'F3 · 6 speeds · Light turn-in and a high-revving V6. Carry speed through corners.',
    speed:.85, accel:.79, cornering:.91, braking:.74, brakeAero:.16, aero:.59, inertia:.88, lock:1.05, coast:.84,
    ratios:[.34,.49,.625,.754,.881,1.055], curve:[.92,1.01,1.13], pitch:.76, shift:.085,
    brightness:1.15, springRate:14, transfer:1.02
  }),
  GT: profile({
    id:'GT',
    description:'GT · 6 speeds · Strong low revs, ABS and slower turn-in. Brake early.',
    speed:.83, accel:.735, cornering:.83, braking:.63, brakeAero:.06, aero:.24, inertia:1.36, lock:.92, coast:.74,
    ratios:[.364,.519,.66,.785,.897,1.04], curve:[1.17,1.05,.93], pitch:.69, shift:.105, fixedWing:true,
    brightness:.78, springRate:7, transfer:1.28,
    // Modulate real pedal pressure from the last physics step's front lock.
    // Release quickly, reapply gradually and hand back control at crawl speed.
    abs(car,top,dt,braking) {
      if (!braking || car.speed < .06*top) {
        car.absCut = 0;
        return 1;
      }
      const lock = car.wheelLock || 0;
      const cut = car.absCut || 0;
      car.absCut = Math.min(.45, Math.max(0,cut + dt*(lock > .02 ? 7*lock : -.85)));
      return 1 - car.absCut;
    }
  })
});
