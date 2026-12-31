/* Shared pit-crew draw helpers and the crew body. Motion, service, choreography,
 * the bay crew (scene-crew.js) and the arrival clock call these. */
const GarageCrewDraw = (function () {
  "use strict";
  const acc = () => ({ pos: [], nrm: [], col: [], mat: [], idx: [] });
  // Smoothstep, clamped (M4.smoothstep). The arrival shutter and the service phases share it.
  const ease = (x) => M4.smoothstep(x);
  // Yaw about Y, then an optional local X tilt. rx 0 is a prop on the bay;
  // the service jack's pump is the tilt. Column-major, written into m.
  function place(m, x, y, z, yaw, rx = 0) {
    const c = Math.cos(yaw), s = Math.sin(yaw), cx = Math.cos(rx), sx = Math.sin(rx);
    m[0] = c; m[1] = 0; m[2] = -s; m[3] = 0;
    m[4] = s * sx; m[5] = cx; m[6] = c * sx; m[7] = 0;
    m[8] = s * cx; m[9] = -sx; m[10] = c * cx; m[11] = 0;
    m[12] = x; m[13] = y; m[14] = z; m[15] = 1;
    return m;
  }
  // Parent * local. M4.mulTo, so the in-race stop does not keep a second product.
  function mul(out, a, b) { return M4.mulTo(out, a, b); }
  /* THE BODY (GarageCrewDraw.body): the pit crew's body, Blender-authored
   * (tools/gen/blender/crew-body.py). Each part is a loft of superellipse rings
   * sized from the ANSUR II male medians plus overall bulk: a one-piece team
   * overall with shoulder epaulettes, side stripes and a chest patch, a full-face
   * helmet with a chin bar and visor (F1 Sporting Regulations art. 34.13: helmet
   * and eye protection for everyone working on a car at a stop), gauntlet gloves
   * and low-cut pit shoes. Paint is by slot, so one table dresses every team.
   *
   * Part frames match GarageCrewMotion's rigid parts: the torso in standing
   * figure metres (+z forward), limbs along +y from their proximal joint (leg
   * and arm fronts are local -z), the boot about the foot target with its sole
   * 0.08 m below it, the helmet about the head centre. segment() bakes a part
   * between two joints for the posed looks (scene-crew.js). */
  // @blender-body:start
  // Blender 4.3.2; tools/gen/blender/crew-body.py; superellipse ring lofts.
  // Source SHA256: 175e09dd5c0d30e65dfca637408a3c82bf977c70f5ad1385c2727295ead16e11
  const PARTS = {"torso":{"axis":"y","sides":14,"p":2.52,"rings":[[0.83,0,0,0,-0.01,0],[0.86,0.15,0.11,0,-0.012,0],[0.92,0.185,0.135,0,-0.012,0],[0.985,0.178,0.128,0,-0.006,2],[1.035,0.17,0.122,0,0,0],[1.245,0.174,0.133,0,0.014,0],[1.3,0.178,0.135,0,0.016,0],[1.337,0.188,0.129,0,0.012,0],[1.423,0.168,0.105,0,-0.004,0],[1.47,0.078,0.072,0,0.004,2],[1.515,0.068,0.064,0,0.008,2],[1.525,0,0,0,0.008,2]],"panels":[[2,4,8,337,23],[2,4,8,157,203],[1,6,7,22,158],[1,6,7,202,338],[2,4,8,83,97],[1,7,9,326,34],[1,7,9,146,214]]},"head":{"axis":"y","sides":16,"p":2.45,"rings":[[0.168,0,0,0,-0.012,0],[0.158,0.07,0.085,0,-0.012,0],[0.124,0.114,0.135,0,-0.009,0],[0.072,0.132,0.154,0,-0.002,0],[0.055,0.136,0.158,0,0,2],[0.006,0.135,0.159,0,0.004,2],[-0.034,0.127,0.15,0,0.009,0],[-0.065,0.121,0.147,0,0.025,0],[-0.121,0.103,0.131,0,0.035,2],[-0.148,0.084,0.104,0,0.012,2],[-0.152,0,0,0,0.012,2]],"panels":[[4,4,6,19,161],[2,7,8,63,117],[1,3,4,0,360],[1,6,7,340,20],[1,6,7,160,200]]},"upper":{"axis":"y","sides":8,"p":2.4,"rings":[[-0.035,0,0,0,0,0],[-0.02,0.05,0.05,0,0,1],[0.035,0.064,0.062,0,0,0],[0.087,0.062,0.06,0,-0.003,0],[0.108,0.055,0.055,0,-0.004,0],[0.28,0.046,0.046,0,0,0],[0.315,0.04,0.04,0,0,0],[0.33,0,0,0,0,0]],"panels":[[1,1,3,0,360],[2,3,4,0,360]]},"fore":{"axis":"y","sides":8,"p":2.8,"rings":[[-0.03,0,0,0,0,0],[-0.015,0.042,0.042,0,0,0],[0.04,0.052,0.05,0,0,0],[0.182,0.045,0.044,0,0,5],[0.206,0.047,0.045,0,0,5],[0.227,0.041,0.04,0,0,5],[0.29,0.034,0.032,0,0,5],[0.321,0.033,0.041,0,-0.007,5],[0.355,0.037,0.05,0,-0.006,5],[0.383,0.035,0.041,0,0.004,5],[0.401,0.025,0.029,0,0.012,5],[0.412,0,0,0,0.014,5]],"panels":[[1,4,5,0,360],[1,7,9,220,320]]},"thigh":{"axis":"y","sides":8,"p":2.24,"rings":[[-0.06,0,0,0,0,0],[-0.045,0.07,0.075,0,0,0],[0,0.094,0.098,0,0.004,0],[0.09,0.096,0.098,0,0.002,0],[0.293,0.078,0.078,0,-0.003,0],[0.338,0.069,0.07,0,-0.004,0],[0.415,0.065,0.073,0,-0.013,0],[0.465,0.04,0.045,0,-0.006,0],[0.475,0,0,0,-0.006,0]],"panels":[[2,5,7,215,325],[1,2,5,335,25],[1,2,5,155,205]]},"shin":{"axis":"y","sides":8,"p":2.15,"rings":[[-0.035,0,0,0,0,3],[-0.02,0.05,0.052,0,0,3],[0.03,0.062,0.068,0,-0.006,3],[0.12,0.064,0.068,0,0.01,3],[0.32,0.048,0.048,0,0.004,3],[0.348,0.046,0.046,0,0,3],[0.44,0.042,0.042,0,0,3],[0.46,0,0,0,0,3]],"panels":[[2,0,3,214,326],[2,5,7,0,360]]},"boot":{"axis":"z","sides":12,"p":3.65,"rings":[[-0.078,0,0,0,-0.035,2],[-0.072,0.042,0.045,0,-0.035,2],[-0.05,0.052,0.06,0,-0.02,2],[0,0.056,0.065,0,-0.015,2],[0.064,0.058,0.054,0,-0.026,2],[0.113,0.057,0.035,0,-0.045,2],[0.173,0.052,0.031,0,-0.049,2],[0.198,0.03,0.018,0,-0.062,2],[0.204,0,0,0,-0.07,2]],"panels":[[6,0,8,214,326],[1,3,5,340,20],[1,3,5,160,200],[0,4,5,25,155]]}};
  // @blender-body:end
  // Slot → colour: 0 overall, 1 accent, 2 trim (collar, cuffs, waist), 3 lower
  // leg, 4 visor, 5 glove, 6 sole. VISOR stays GarageCrew's dark visor.
  const TRIM = [0.06, 0.06, 0.07], VISOR = [0.05, 0.06, 0.08], GLOVE = [0.07, 0.07, 0.08], SOLE = [0.035, 0.035, 0.04];
  // Resolve panel layouts once at mesh build time. Match both colours so
  // edited liveries keep their chosen paint, independent of chassis style.
  function palette(c1, c2, part) {
    const team = typeof Teams !== "undefined" && Teams.LIST && Teams.LIST.find(t =>
      t.color.every((v, i) => v === c1[i]) && t.color2.every((v, i) => v === c2[i]));
    const id = team && team.id;
    let fabric = c1, lower = c1;
    if (id === "haas" || id === "mclaren") {
      lower = TRIM;
      if (part === "upper") fabric = TRIM;
    } else if (id === "redbull" || id === "audi") {
      lower = c1.map(v => .045 + v * .33);
      if (part === "torso" || part === "fore") fabric = lower;
    } else if (id === "cadillac") {
      if (part === "fore") fabric = c2;
    } else if (part === "upper" && id !== "ferrari" && id !== "williams" && id !== "astonmartin") {
      fabric = c2.map((v, i) => .76 * v + .24 * c1[i]);
    }
    if (part === "thigh") fabric = lower;
    return [fabric, c2, TRIM, lower.map(v => v * .72), VISOR, GLOVE, SOLE];
  }
  // V8 versions differ by an ulp in pow. Quantize the dimensionless
  // superellipse factor before scaling so the loft and its normals replay identically.
  const se = (v, e) => Math.sign(v) * Math.round(Math.pow(Math.abs(v), e) * 1e12) / 1e12;
  // The ring grid of one part: [ring][side] → [x, y, z] in part space.
  function grid(spec) {
    const n = spec.sides, e = 2 / spec.p, g = [];
    for (const r of spec.rings) {
      const row = [];
      for (let j = 0; j <= n; j++) {
        const a = j / n * Math.PI * 2, u = r[3] + r[1] * se(Math.cos(a), e), v = r[4] + r[2] * se(Math.sin(a), e);
        row.push(spec.axis === "z" ? [u, v, r[0]] : [u, r[0], v]);
      }
      g.push(row);
    }
    return g;
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => TrackGeom.cross(a, b);   // the one copy (#8015 m2), read at call time
  function slotOf(spec, i, j) {
    const a = (j + 0.5) / spec.sides * 360;
    let s = spec.rings[i][5];
    for (const [slot, r0, r1, a0, a1] of spec.panels || []) {
      if (i < r0 || i >= r1) continue;
      if (a0 <= a1 ? a >= a0 && a <= a1 : a >= a0 || a <= a1) s = slot;
    }
    return s;
  }
  // Tailor the existing loft before normals are computed. Use metres rather
  // than ring indices so the same cuts survive the high detail subdivision.
  function tailor(name, g) {
    for (const row of g) for (const v of row) {
      const [x, y, z] = v;
      if (name === "head") {
        if (y < -.038 && y > -.13 && z > .06) {
          v[2] += .017 * (1 - Math.abs(x) / .14);
          v[0] *= .94;
        }
        if (y >= -.034 && y <= .055 && z > 0) v[2] += .009 * z / .16;
        // Brow lip, swept-back corners of the shield and a lifted rear rim.
        if (y > .08) v[0] *= .96;
        if (y >= -.034 && y <= .055 && z > 0)
          v[1] += (.013 - .16*y) * Math.pow(Math.abs(x)/.136, 2);
        if (y < -.056 && z < 0) v[1] += .018 * Math.min(1,-10*z);
        if (y<-.12) {
          // A close-fitting padded opening behind the protruding chin.
          v[0]*=.94;
          v[2]-=.011*Math.max(0,1-z/.14);
        }
      } else if (name === "torso") {
        // Shape the deltoid socket and taper below the ribs. Relax the
        // fabric where it bunches immediately over the waist closure.
        if (y > .91 && y < 1.34) {
          const fold = .006 * Math.sin(51 * y + x * 12 + z * 7);
          v[2] += fold * Math.sign(z);
          v[0] *= 1 + fold * 4;
        }
        if (y >= 1.245 && y < 1.47) {
          const shoulder = Math.min(1,(y-1.245)/.09);
          v[0] *= 1+.14*shoulder;
          v[1] += .017*shoulder*Math.abs(x)/.188;
        }
        // Broad rear yoke, sloping trapezius and a scooped front.
        // Blend in metres so the subdivided loft has the same profile.
        if (y>=1.337) {
          const shoulder=Math.max(0,1-Math.abs(y-1.423)/.086);
          const collar=Math.max(0,Math.min(1,(y-1.423)/.047));
          const rim=Math.max(0,Math.min(1,(y-1.47)/.045));
          const back=Math.max(-1,Math.min(1,-z/.073));
          v[1] += shoulder*(.022-.017*Math.min(1,Math.abs(x)/.17)+.006*back)
            + collar*(.005+.009*back)-.024*rim;
          v[0]*=1+collar*(.19-.10*rim);
          v[2]=v[2]*(1+.18*collar) + .008*rim;
        }
      } else if (name === "upper") {
        const shoulder = Math.max(0, Math.min(1,(.167-y)/.13));
        v[0] *= 1.06 + .18*shoulder;
        v[2] *= 1.07 + .18*shoulder;
        if (y < .035) v[1] -= .033*(.035-y)/.07;
        // Round the elbow into the cuff rather than pinching the seam.
        if (y>.16) {
          const bulk=1+.12*Math.min(1,(y-.16)/.12);
          v[0]*=bulk; v[2]*=bulk;
        }
        if (y > .07 && y < .14) v[1] += .009*z/.06;
      } else if (name === "thigh" && y > .32 && y < .45 && z < 0) {
        v[2] *= 1.14;
      } else if (name === "fore") {
        if (y > .35) {
          v[2] += .022 * Math.pow((y - .35) / .062, 2);
          v[0] *= .90;
        } else if (y < .21) {
          v[0] *= 1.10; v[2] *= 1.10;
        }
      }
    }
  }
  // Small closed, smooth-shaded fittings baked into each shared animated
  // mesh once, with no extra draw calls or per-frame hardware allocation.
  function fittings(d, name, accent) {
    const rubber = [.088, .093, .105], stitch = [.32,.34,.37];
    function pad(x,y,z,a,b,c,color) {
      const at = d.pos.length / 3;
      for (const [u,v,w] of [[1,0,0],[0,1,0],[-1,0,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
        d.pos.push(x+a*u,y+b*v,z+c*w); d.nrm.push(u,v,w); d.col.push(...color); d.mat.push(0);
      }
      for (let i=0; i<4; i++) {
        const j = (i+1)%4;
        d.idx.push(at+i,at+j,at+4,at+j,at+i,at+5);
      }
    }
    if (name === "head") {
      for (const s of [-1,1]) {
        pad(s*.13,-.015,-.016,.018,.046,.043,rubber);
        pad(s*.145,-.015,-.016,.006,.017,.017,stitch);
        pad(s*.03,-.087,.181,.018,.009,.009,rubber);
        pad(s*.139,.027,.028,.010,.022,.024,TRIM);
        pad(s*.147,.027,.028,.005,.009,.009,stitch);
        pad(s*.060,.140,-.048,.014,.010,.043,TRIM);
      }
    } else if (name === "fore") {
      pad(0,.341,-.049,.022,.039,.023,rubber);
      for (let i=0;i<4;i++) {
        const k = i-1.5;
        pad(k*.017,.39-.003*k*k,.043,.008,.021,.023,i%2 ? rubber : [.115,.12,.13]);
      }
    } else if (name === "torso") {
      // Flat fabric tape follows the chest profile across the front.
      // Each band forms one strip with shared edge vertices.
      function tape(path, horizontal, half, color, rise=0) {
        let at = d.pos.length/3;
        for (let i=0;i<path.length;i++) {
          const [x,y,z]=path[i];
          for (const s of [-1,1]) {
            d.pos.push(x+(horizontal?0:-s*half),y+(horizontal?s*half:0),z);
            d.col.push(...color); d.mat.push(0);
            const l=Math.hypot(x*3,rise,1);
            d.nrm.push(x*3/l,rise/l,1/l);
          }
          if (i) d.idx.push(at-2,at,at+1,at-2,at+1,at-1);
          at+=2;
        }
      }
      const reflective=[.83,.86,.88];
      tape([[0,1.018,.13],[0,1.245,.156],[0,1.30,.160],[0,1.337,.151],[0,1.437,.108],[0,1.465,.091]],false,.006,TRIM);
      pad(0,1.386,.134,.008,.021,.011,stitch);
      // Pocket flap, reflective ID tabs and contrasting shoulder tape.
      tape([[.044,1.28,.157],[.083,1.28,.151],[.119,1.28,.135]],true,.027,TRIM);
      tape([[.049,1.293,.16],[.083,1.293,.154],[.115,1.293,.142]],true,.004,accent);
      tape([[-.119,1.29,.135],[-.08,1.29,.157],[-.048,1.29,.161]],true,.010,reflective);
      for(const sign of [-1,1]) {
        const path=[[.045,1.418,.115],[.108,1.397,.114],[.166,1.386,.084]];
        for(const p of path) p[0]*=sign;
        tape(sign===1?path:path.reverse(),true,.008,accent,.45);
      }
      pad(0,1.234,-.122,.095,.018,.009,accent);
      pad(0,1.006,.128,.036,.017,.011,stitch);
    }
    return d;
  }
  /** Loft part `name` into acc `out` with livery c1/c2. `T` (optional) maps
   *  part-space points and normals: { p(v) → v, n(v) → v }. */
  function build(out, name, c1, c2, T) {
    const spec = D ? D(name) : PARTS[name], g = grid(spec), n = spec.sides, cols = palette(c1, c2, name);
    tailor(name, g);
    const R = g.length, raw = [];
    // Which way is out depends on the axis and on whether the rings climb or
    // descend (the helmet's run crown-down): measure it against the axis.
    let outward = 0;
    for (let i = 0; i < R - 1; i++) {
      const row = [], r = spec.rings[i], o = spec.axis === "z" ? [r[3], r[4], r[0]] : [r[3], r[0], r[4]];
      for (let j = 0; j < n; j++) {
        const c = cross(sub(g[i + 1][j + 1], g[i][j]), sub(g[i][j + 1], g[i + 1][j])), m = sub(g[i + 1][j + 1], o);
        outward += c[0] * m[0] + c[1] * m[1] + c[2] * m[2];
        row.push(c);
      }
      raw.push(row);
    }
    const flip = outward >= 0 ? 1 : -1;
    // Smooth normals: each grid vertex averages its quads' diagonal normals.
    const qn = raw.map((row) => row.map((c) => [c[0] * flip, c[1] * flip, c[2] * flip]));
    const nrm = (i, j) => {
      const s = [0, 0, 0];
      for (const di of [-1, 0]) for (const dj of [-1, 0]) {
        const qi = i + di, qj = ((j + dj) % n + n) % n;
        if (qi < 0 || qi >= R - 1) continue;
        const q = qn[qi][qj]; s[0] += q[0]; s[1] += q[1]; s[2] += q[2];
      }
      const l = Math.hypot(s[0], s[1], s[2]) || 1;
      return [s[0] / l, s[1] / l, s[2] / l];
    };
    // One vertex per grid point and paint slot, so slot borders stay crisp.
    const seen = new Map();
    const vert = (i, j, slot) => {
      const k = (i * (n + 1) + j) * 8 + slot;
      let at = seen.get(k);
      if (at !== undefined) return at;
      let p = g[i][j], q = nrm(i, j % n);
      if (T) { p = T.p(p); q = T.n(q); }
      // Baked edge highlights and occlusion keep seam, cuff and visor
      // details legible in the same diffuse vertex channels on mobile.
      const [x,y,z] = g[i][j], ax = Math.abs(x);
      const mix = (a,b,t) => a.map((v,k)=>v+(b[k]-v)*t);
      const light = [.81,.84,.87], graphite = [.12,.136,.158];
      let color = cols[slot], shade = 1;
      if (name==="torso") {
        if (slot===2 && y>=1.035 && y<=1.445 && ax<.079 && z>.09)
          color=mix(cols[0],TRIM,.17);
        if (slot===1) color=mix(c1,c2,y<1.31?.73:.30);
        // Match the seat of the suit to the trousers below the belt.
        if (y<.985 && slot!==2) color=mix(cols[3],TRIM,.08);
        else if (slot===0 && y<1.04) color=mix(color,TRIM,.18);
        shade = .95+.08*Math.sin(51*y+12*x+7*z);
        if (y>1.455) {
          // Woven stand collar with a dark binding at the opening.
          color=mix(cols[0],TRIM,slot===2 ? .66 : .21);
          shade=.93-.35*Math.max(0,Math.min(1,(y-1.474)/.025));
        }
        if (ax>.15 && y>1.20) shade*=.76;
      } else if (name==="head") {
        if (slot===4) {
          const glint = Math.exp(-Math.pow((x+.054)/.053,2));
          color = y>.04 ? mix([.12,.20,.26],[.55,.69,.74],glint)
            : y>-.012 ? mix([.036,.068,.10],[.10,.17,.19],glint) : [.017,.024,.036];
        } else if(slot===1 && y>.045) color=mix(c2,light,.25);
        else if(slot===2 && z>.12 && y<-.034) color=mix(c1,TRIM,.32);
        else if(y<-.06 || z<-.06) shade=.78;
      } else if (name==="upper") {
        if(slot===1) color=mix(c1,c2,y<.05?.12:.38);
        if(slot===2) color=mix(TRIM,c2,.28);
        shade=y>.27?.64:y<-.01?.85:1;
      } else if (name==="fore") {
        if (slot===5) color=mix(GLOVE,graphite,y<.216?.16:y<.318?.67:.34);
        if (slot===1 && y>.31) color=mix(graphite,c1,.55);
        if (slot===0 && y<.04) shade=.72;
      } else if (name==="thigh") {
        if (slot===1) color=mix(cols[0],c2,y<.28?.36:.58);
        if (slot===2 && y<.41) color=graphite;
        shade = y<.07?.68:.97;
      } else if (name==="shin" && slot===2 && y<.12) {
        color=mix(TRIM,graphite,.54);
      } else if (name==="boot" && slot===2) {
        color=mix(TRIM,graphite,z>.13?.31:y>.008?.88:.08);
      }
      if(shade!==1)color=color.map(v=>Math.min(1,v*shade));
      const surface = slot === 4 ? 32 : slot === 6 ? 22 : 0;
      at = out.pos.length / 3;
      out.pos.push(p[0], p[1], p[2]); out.nrm.push(q[0], q[1], q[2]); out.col.push(...color); out.mat.push(surface);
      // Optional authoring diagnostics. Vertex shading varies within a paint slot.
      if (out.paintSlots) out.paintSlots.push(slot);
      seen.set(k, at);
      return at;
    };
    // A ring with both radii 0 is collapsed to a point (a closed end).
    const closed = (i) => spec.rings[i][1] === 0 && spec.rings[i][2] === 0;
    for (let i = 0; i < R - 1; i++) for (let j = 0; j < n; j++) {
      const s = slotOf(spec, i, j), a = vert(i, j, s), b = vert(i + 1, j, s), c = vert(i + 1, j + 1, s), d = vert(i, j + 1, s);
      // Skip the zero-area half of a quad on a closed ring.
      const closedLo = closed(i), closedHi = closed(i + 1);
      if (flip > 0) { if (!closedHi) out.idx.push(a, b, c); if (!closedLo) out.idx.push(a, c, d); }
      else { if (!closedHi) out.idx.push(a, c, b); if (!closedLo) out.idx.push(a, d, c); }
    }
    return out;
  }
  // EXTREME ("crewHi"): D is GarageHiPrims.denseSpec while its detail() scope runs
  // (set through body.hi): a denser copy of the loft, same frames, rest lengths and slots.
  let D;
  /** The full-face helmet about head centre H (GarageCrew.helmet's contract). */
  function helmet(out, H, c1, c2) {
    return build(out, "head", c1, c2, { p: (v) => [v[0] + H[0], v[1] + H[1], v[2] + H[2]], n: (v) => v });
  }
  /** Part `name` baked between joints a → b (its +y along a→b, scaled to the
   *  span over the part's rest length `len`), x kept as near world x as the
   *  span allows, so leg and arm fronts face the figure's front like the rig. */
  function segment(out, name, a, b, c1, c2, len, y0 = 0) {
    const d = sub(b, a), L = Math.hypot(d[0], d[1], d[2]) || 1, Y = [d[0] / L, d[1] / L, d[2] / L];
    let X = [1 - Y[0] * Y[0], -Y[0] * Y[1], -Y[0] * Y[2]], lx = Math.hypot(X[0], X[1], X[2]);
    if (lx < 1e-4) { X = [-Y[1] * Y[0], 1 - Y[1] * Y[1], -Y[1] * Y[2]]; lx = Math.hypot(X[0], X[1], X[2]); }
    X = [X[0] / lx, X[1] / lx, X[2] / lx];
    const Z = cross(X, Y), k = L / len;
    // Rest-down limbs (Y ≈ -y) keep the rig's frame: local -z faces the front.
    const map = (v, s) => [X[0] * v[0] + Y[0] * v[1] * s + Z[0] * v[2], X[1] * v[0] + Y[1] * v[1] * s + Z[1] * v[2], X[2] * v[0] + Y[2] * v[1] * s + Z[2] * v[2]];
    return build(out, name, c1, c2, {
      p: (v) => { const w = map([v[0], v[1] - y0, v[2]], k); return [a[0] + w[0], a[1] + w[1], a[2] + w[2]]; },
      n: (v) => { const w = map(v, 1); const l = Math.hypot(w[0], w[1], w[2]) || 1; return [w[0] / l, w[1] / l, w[2] / l]; },
    });
  }
  /** A boot about foot point f, facing +z, its sole at f.y + lift - 0.08. */
  function boot(out, f, c1, c2, lift = 0) {
    return build(out, "boot", c1, c2, { p: (v) => [v[0] + f[0], v[1] + f[1] + lift, v[2] + f[2]], n: (v) => v });
  }
  // Garage communications staff. Bake the cap, radio and face into one
  // replacement head in the same neck frame, with +z toward the car.
  function radioHead(team, accent, chief) {
    const d = acc(), black = [.034,.044,.062], slate = [.13,.16,.19];
    const skin = chief ? [.49,.277,.17] : [.84,.55,.36];
    const beard = skin.map(v => v * (chief ? .40 : .72));
    const cap = chief ? black : team;
    // Rings in mm, bottom to top. Closed ends share one centre vertex.
    function shell(n, rows, color, x=0, slope=0) {
      let last;
      for (let r=0;r<rows.length;r++) {
        const [y,a,b,z,tint=color,shift=0]=rows[r];
        const below=rows[Math.max(0,r-1)], above=rows[Math.min(rows.length-1,r+1)];
        const dx=(above[5] || 0)-(below[5] || 0);
        const dy=above[0]-below[0], da=above[1]-below[1], db=above[2]-below[2], dz=above[3]-below[3];
        const row=[];
        for(let i=0;i<(a?n:1);i++){
          const u=Math.sin(i*2*Math.PI/n), v=Math.cos(i*2*Math.PI/n);
          // Include the loft tangent through the chin and crown. Pure
          // radial normals flatten the face and hide the cap's rounded top.
          const nx=a?u*b:0, front=a?v*a:0;
          const ny=a ? -(nx*(u*da+dx)+front*(v*db+dz))/(dy+slope*dz) : last?1:-1;
          const nz=front+slope*ny, len=Math.hypot(nx,ny,nz);
          row.push(d.mat.length);
          d.pos.push((x+shift+a*u)*.001,(y-slope*b*v)*.001,(z+b*v)*.001);
          d.col.push(...tint); d.mat.push(0); d.nrm.push(nx/len,ny/len,nz/len);
        }
        if(last)for(let i=0;i<n;i++){
          const j=(i+1)%n, a=last[i%last.length], b=row[j%row.length];
          if(last.length>1)d.idx.push(a,last[j],b);
          if(row.length>1)d.idx.push(a,b,row[i]);
        }
        last=row;
      }
    }
    const lens=(x,y,z,a,b,c,col,n=4)=>shell(n,[[y-b,0,0,z],[y,a,c,z],[y+b,0,0,z]],col,x);
    shell(8,[[-179,0,0,-29],[-150,68,66,-26,skin.map(v=>v*.65)],[-100,56,60,-24,skin.map(v=>v*.82)],[-87,56,82,14,beard],[-52,72,95,5,skin.map(v=>v*.86)],[-5,83,103,-1],[43,83,99,-4],[69,0,0,0]],skin);
    lens(0,-26,100,13,19,19,skin,4);
    lens(0,-54,100,20,2,3,beard,4);
    shell(8,[[-26,0,0,67],[-15,83,53,55],[16,89,57,53,[.21,.31,.38]],[19,0,0,60]],black);
    shell(8,[[23,0,0,0],[26,94,111,-5],[48,93,110,-6,cap.map(v=>v*.81)],[91,83,94,-9],[113,48,57,-10],[120,0,0,-10]],cap);
    shell(8,[[26,0,0,107],[29,88,79,107],[36,88,79,107,chief?team:accent],[38,0,0,107]],cap,0,.075);
    // Spring band, ear seals and livery inserts.
    shell(6,[[9,0,0,-15],[10,106,24,-15],[95,94,22,-15],[127,47,19,-15],[130,0,0,-15]],black);
    for(const s of [-1,1]){
      shell(6,[[-63,0,0,-10],[-47,28,40,-10],[33,29,46,-12],[54,0,0,-12]],black,s*95);
      lens(s*120,-6,-10,13,46,36,chief?slate:team);
      lens(s*132,-5,-10,4,19,14,chief?accent:team,4);
    }
    shell(4,[[-63,0,0,123,black,54],[-59,7,9,119,black,51],[-24,7,9,8],[-18,0,0,0]],black,-89);
    lens(-24,-58,120,23,12,14,black);
    return d;
  }
  const body = Object.freeze({ radioHead, PARTS, build, fittings, helmet, segment, boot, palette, hi: (f) => (D = f) });
  function uploadMeshes(gfx, build) {
    const owned = [];
    try {
      return build(data => {
        const handle = gfx.createMesh(data);
        if (!handle || handle._phase === 4) throw new Error("Crew mesh upload failed");
        owned.push(handle);
        return handle;
      });
    } catch (error) {
      for (const handle of owned) gfx.freeMesh(handle);
      throw error;
    }
  }
  // Service can load before or after the scene. Both read the same binding.
  let service;
  return Object.freeze({ acc, uploadMeshes, ease, place, mul, body,
    get service() { return service; },
    registerService(api) { service = api; return api; }
  });
})();
