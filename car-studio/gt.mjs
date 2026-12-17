// Compact front-mid-engine endurance coupe. All stations in metres.
export function gt({ T, paint:primary, accent, carbon, rubber, metal, glass, box, rod, mesh, mat }, profile={}, livery={}) {
  const {front,rear,body} = profile
  // Map the native editor's paint zones onto the coupe's corresponding panels.
  function zone(rgb,fallback) {
    if (!Array.isArray(rgb)) return fallback
    const m=fallback.clone()
    m.color.setRGB(...rgb,T.SRGBColorSpace)
    return m
  }
  const split=livery?.bodySplit==='lr'
  const striped=!split && (livery?.stripe || livery?.noseStripe)
  const stripe=zone(livery?.stripe,accent), nose=zone(livery?.noseStripe,stripe)
  const mirrorPaint=zone(livery?.mirrorTint,accent), plates=zone(livery?.endplate,carbon)
  const lowerPaint=zone(livery?.lower,accent)
  const highWing = rear === 'sprint', lowWing = rear === 'endurance'
  const wingY = highWing ? 1.194 : lowWing ? .967 : 1.128
  const span = highWing ? 1.017 : lowWing ? .882 : .969
  const chord = highWing ? .385 : lowWing ? .251 : .345
  const dark = mat(0x090a10, .1, .68)
  const white = new T.MeshBasicMaterial({color:0xf3ffff})
  const runningLight = front === 'endurance' ? new T.MeshBasicMaterial({color:0xffc732}) : white
  const red = new T.MeshBasicMaterial({color:0xff1939})
  const pull = red.clone()
  pull.name='GT door pulls'
  const trim = mat(0x384050)
  const padding = mat(0x10141c,0,.81)
  const panelFinish = mat(0x242a32,.32,.36)
  const ice = mat(0x45ddff), flame = mat(0xff5423), lime = mat(0xb8fa2b)
  const piping = ({ice,ember:flame,lime})[profile.trim] ?? accent
  const skins = new Map()
  // Tinted safety glass and its opaque border share the same surface type.
  // Only the clear portion goes into the renderer's alpha pass.
  const border = glass.clone()
  border.color.setHex(0x101a26)
  border.opacity = .9
  // Assemble one indexed skin per material while keeping hard panel seams.
  let reverse = false
  function sheet(rows, material, shade) {
    // The native game pass uses vertex normals even on double-sided panels.
    if (reverse) rows.reverse()
    if (!skins.has(material)) skins.set(material, { vertices:[], faces:[] })
    const skin = skins.get(material)
    const {vertices, faces} = skin
    if (shade && !skin.light) skin.light = Array(vertices.length/3).fill(1)
    const n = rows[0].length
    rows.forEach((row,i) => row.forEach((point,j) => {
      const k = vertices.length / 3
      vertices.push(...point)
      if (skin.light) skin.light.push(shade?.[j] ?? 1)
      if (i && j) faces.push(k-n-1,k-n,k, k-n-1,k,k-1)
    }))
  }
  // Vector marks survive both the studio and the game's vertex-colour bake.
  function wordmark(at,material) {
    const strokes = [
      [0,0,.51,1],[.51,1,.97,0],[.27,.33,.74,.33],
      [1.24,0,1.24,1],[1.24,1,2,1],[2,1,2,.53],[2,.53,1.24,.53],
      [2.36,0,2.36,1],[2.36,1,3.16,1],[2.36,.52,3,.52],[2.36,0,3.16,0],
      [3.47,0,4.33,1],[3.47,1,4.33,0]
    ]
    for (const [x,y,u,v] of strokes) {
      const size = .092/Math.hypot(u-x,v-y)
      const dx = (v-y)*size, dy = (x-u)*size
      sheet([[x,y],[u,v]].map(([a,b])=>[-1,1].map(f=>at(a+.16*b+f*dx-2.25,b+f*dy))),material)
    }
  }
  // z, half beam, hood height, shoulder height. Wheel openings cut the sill.
  const stations = [
    [-2.32,.913,.711,.689],[-2.14,.976,.764,.765],[-1.82,1.00,.78,.815],
    [-1.37,1.01,.79,.871],[-.88,.934,.775,.816],[-.35,.894,.746,.794],
    [.31,.89,.731,.768],[.90,.961,.71,.786],[1.37,1.01,.66,.839],
    [1.80,1,.601,.782],[2.12,.960,.554,.657],[2.24,.929,.532,.594],[2.32,.878,.487,.519]
  ]
  const zs = [...stations.map(a=>a[0]),-.72,.77,-1.71,-1.4,1.41,1.71,1.78]
  for (const axle of [-1.37,1.37]) {
    for (let i=0;i<=24;i++) zs.push(axle+.389*Math.cos(i*Math.PI/24))
    for (const side of [-1,1]) zs.push(axle+side*.39)
  }
  const sections = [...new Set(zs)].sort((a,b)=>a-b).map(z=>{
    const i = Math.max(1, stations.findIndex(a=>a[0]>=z))
    const prev = stations[i-1], next = stations[i]
    const [,w,h,y] = prev.map((v,j)=>v+(next[j]-v)*(z-prev[0])/(next[0]-prev[0]))
    const d = Math.abs(Math.abs(z)-1.37)
    const bottom = d > .38901 ? .125 : .345+Math.sqrt(Math.max(0,.389**2-d*d))
    return {z,w,h,y,bottom}
  })
  for (const s of [-1,1]) {
    reverse = s>0
    const paint = split && s>0 ? accent : primary
    const pin = split ? (s>0 ? primary : accent) : accent
    const point = ({z,w},f,y) => [s*f*w,y,z-Math.sign(z)*Math.max(0,Math.abs(z)-1.82)*.28*f*f]
    const strip = (list,a,b,m) => sheet(list.map(r=>[point(r,a,r.h),point(r,b,r.h)]),m)
    for (const list of [sections.filter(r=>r.z<=-1.37),sections.filter(r=>r.z>=.9)]) {
      if (striped) {
        strip(list,0,.025,paint)
        strip(list,.025,.138,list[0].z>0 ? nose : stripe)
      } else {
        strip(list,0,.088,carbon)
        strip(list,.088,.122,pin)
        strip(list,.122,.138,carbon)
      }
      if (list[0].z<0) {
        strip(list,.138,.585,paint)
      } else {
        strip(list,.138,.19,paint)
        strip(list,.49,.585,paint)
        strip(list.filter(r=>r.z<=1.41),.19,.49,paint)
        strip(list.filter(r=>r.z>=1.78),.19,.49,paint)
      }
    }
    // Return the shoulder into the outer window seal between the pillars.
    // Extending the hood width through the cabin would cover the door pulls.
    sheet(sections.map(r=>r.z>=-.72 && r.z<=.77
      ? [[s*.712,.758,r.z],[s*.716,.774,r.z],point(r,.81,r.y)]
      : [point(r,.585,r.h),point(r,.735,r.h+.68*(r.y-r.h)),point(r,.81,r.y)]
    ),paint)
    sheet(sections.map(r=>[
      point(r,.94,r.y-.005),point(r,.986,r.y-.025),
      point(r,1,r.y-.055)
    ]),paint)
    // Recessed pressure outlets follow the same curved skin as the fenders.
    const shoulder = rows => sheet(rows.map(r=>[
      point(r,.81,r.y),point(r,.94,r.y-.005)
    ]),paint)
    shoulder(sections.filter(r=>r.z<=-1.71))
    shoulder(sections.filter(r=>r.z>=-1.4 && r.z<=1.41))
    shoulder(sections.filter(r=>r.z>=1.71))
    function outlet(a,b,left,right,depth,count,hood=false) {
      const rows = sections.filter(r=>r.z>=a && r.z<=b)
      const level = (r,t)=>hood ? r.h : r.y-.005*t
      const sample = (r,t,d) => point(r,left+t*(right-left),level(r,t)-d)
      sheet(rows.map(r=>[sample(r,0,0),sample(r,.06,depth),
        sample(r,.94,depth),sample(r,1,0)]),dark)
      for (const r of [rows[0],rows.at(-1)]) {
        sheet([[sample(r,0,0),sample(r,1,0)],[sample(r,.06,depth),sample(r,.94,depth)]],carbon)
      }
      for (let i=0;i<count;i++) {
        const line = (offset,d) => {
          const z=a+(b-a)*(i+offset)/count
          const hi=rows.findIndex(r=>r.z>=z)
          const lo=rows[hi-1], next=rows[hi]
          const t=(z-lo.z)/(next.z-lo.z)
          return [.018,.982].map(side=>{
            const end=sample(next,side,d)
            return sample(lo,side,d).map((v,j)=>v+t*(end[j]-v))
          })
        }
        sheet([line(.08,depth*.76),line(.74,-.009),line(.85,-.007)],carbon)
      }
    }
    outlet(1.41,1.78,.19,.49,.051,5,true)
    outlet(1.41,1.71,.81,.94,.028,5)
    outlet(-1.71,-1.4,.81,.94,.034,6)
    sheet(sections.map(r=>{
      const t = Math.max(0,1-Math.abs(r.z))
      const span = r.y-.055-r.bottom
      return [point(r,1,r.y-.055),point(r,1,r.bottom+.88*span),
        point(r,.998-.014*t,r.bottom+.37*span),
        point(r,.995-.025*t,r.bottom+.13*span),point(r,.995,r.bottom)]
    }),paint)
    // Narrow rolled flange around the arch and a recessed dark liner.
    for (const axle of [-1.37,1.37]) {
      const arch = sections.filter(r=>Math.abs(r.z-axle)<=.3901)
      sheet(arch.map(r=>[point(r,.998,r.bottom+.018),point(r,1.006,r.bottom+.006),
        point(r,.995,r.bottom)]),paint)
      if (body === 'sprint') {
        // Bolt-on arch extensions follow the original tyre aperture.
        sheet(arch.map(r=>[point(r,.994,r.bottom+.057),point(r,1.04,r.bottom+.038),
          point(r,1.047,r.bottom+.013),point(r,1.004,r.bottom+.006)]),carbon)
        sheet(arch.map(r=>[point(r,1.041,r.bottom+.038),point(r,1.048,r.bottom+.023)]),pin)
        for (const r of arch.filter((_,i)=>i%5===2)) {
          rod(point(r,1.043,r.bottom+.019),point(r,1.052,r.bottom+.019),.007,metal)
        }
      }
      sheet(arch.map(r=>[point(r,.666,r.bottom),point(r,.666,.115)]),dark)
    }
    sheet(sections.map(r=>[point(r,.995,r.bottom),point(r,.69,r.bottom)]),dark)
    for (const r of [sections[0],sections.at(-1)]) {
      reverse = s*r.z<0
      sheet([[0,.12,.487,.585,.735,.81,.94,.986,1].map(f=>point(r,f,r.z<0 && f<=.87 ? .194 : .125)),
        [0,.12,.487,.585,.735,.81,.94,.986,1].map((f,i)=>point(r,f,
          [r.h,r.h,r.h,r.h,r.h+.68*(r.y-r.h),r.y,r.y-.005,r.y-.025,r.y-.055][i]))],paint)
    }
    reverse = s>0
    // Glasshouse longitudinal loft. Pillars align with the cage at each end.
    const roof = [
      [-1.37,.79,.800,.71],[-1.02,1.005,.796,.659],[-.695,1.206,.78,.611],
      [-.54,1.26,.769,.606],[-.22,1.29,.76,.609],[.087,1.25,.751,.619],
      [.169,1.209,.748,.634],[.82,.779,.736,.736],[.90,.71,.736,.748]
    ]
    const crown = roof.map(([z,y,,w])=>[[0,y,z],[s*w*.74,y-.013,z],[s*w,y-.042,z]])
    function between(a,b,t) {
      return a.map((p,i)=>p.map((v,j)=>v+t*(b[i][j]-v)))
    }
    const rearSeal=between(crown[0],crown[1],.093)
    sheet([crown[0],rearSeal],border)
    sheet([rearSeal,crown[1],crown[2]],glass)
    const cap = roof.slice(2,6)
    const roofStrip = (a,b,m) => sheet(cap.map(([z,y,,w])=>[a,b].map(f=>
      [s*f*w,y-.013*f/.74,z])),m)
    if (striped) {
      roofStrip(0,.041,paint)
      roofStrip(.041,.197,stripe)
    } else {
      roofStrip(0,.14,carbon)
      roofStrip(.14,.197,pin)
    }
    roofStrip(.197,.74,paint)
    sheet(crown.slice(2,6).map(row=>row.slice(1)),paint)
    sheet(crown.slice(5,7),carbon)
    if (body === 'endurance') {
      // Shallow roof duct flares into the roof skin behind the driver.
      sheet([[-.58,.077,1.241,1.25],[-.28,.154,1.264,1.344],
        [-.048,.184,1.265,1.369],[.026,.175,1.251,1.358]].map(([z,w,base,top])=>
        [[0,top,z],[s*w*.82,top-.008,z],[s*w,top-.023,z],[s*(w+.033),base,z]]),paint)
      sheet([[[0,1.356,.026],[s*.144,1.348,.026],[s*.175,1.335,.026]],
        [[0,1.261,.026],[s*.15,1.257,.026],[s*.207,1.251,.026]]],dark)
      rod([0,1.356,.027],[s*.145,1.348,.027],.008,pin)
      // Rear quarter-window vents stay behind the driver.
      for (let j=0;j<4;j++) {
        const y=.809+j*.078
        const x=s*(.825-j*.037)
        box(x,y,-.603,.092,.019,.161,carbon).rotation.z=-s*.28
      }
    }
    // Ceramic header and perimeter seals leave the driver's eye line clear.
    const header = between(crown[6],crown[7],.071)
    const scuttle = between(crown[7],crown[8],.56)
    sheet([crown[6],header],dark)
    sheet([header,crown[7],scuttle],glass)
    sheet([scuttle,crown[8]],border)
    for (const row of [crown[0],crown[2],header,crown[8]]) {
      rod(row[0],row[1],.009,rubber)
      rod(row[1],row[2],.009,rubber)
    }
    const belt = roof.map(([z,,y])=>[s*(.806+.061*z*z),y-.038,z])
    const side = crown.map((row,i)=>[row[2],belt[i]])
    sheet(side.slice(0,3),paint)
    const windows = side.slice(2,8)
    const windowEdge = windows.map(([top,base])=>top.map((v,j)=>v+.105*(base[j]-v)))
    sheet(windows.map(([top],i)=>[top,windowEdge[i]]),border)
    sheet(windows.map(([,base],i)=>[windowEdge[i],base]),glass)
    rod(...side[2],.014,rubber)
    rod(...side[7],.014,rubber)
    sheet(side.slice(7),paint)
    sheet([side[0],[[s*.55,.79,-1.37],[s*.91,.84,-1.37]]],paint)
    sheet([side[8],[[s*.53,.71,.9],[s*.84,.786,.9]]],paint)
    roof.slice(1).forEach((_,i)=>{
      rod(crown[i][2],crown[i+1][2],.032,paint)
      rod(belt[i],belt[i+1],.021,carbon)
    })
    rod(crown[3][2],belt[3],.036,carbon)
    // Energy-absorbing sleeve, taped seams and a reinforced cage foot.
    const cage = t=>[s*(.54+.169*t),1.174-.484*t,.06+.729*t]
    rod(cage(0),cage(1),.023,trim)
    rod(cage(.04),cage(.79),.029,padding)
    for (const t of [.11,.585,.766]) {
      rod(cage(t),cage(t+.017),.03,panelFinish)
      rod(cage(t+.018),cage(t+.023),.03,piping)
    }
    rod(cage(.813),cage(.868),.027,metal)
    box(s*.684,.78,.684,.097,.018,.129,trim)
    box(s*.684,.79,.684,.077,.009,.106,padding)
    for (const x of [.647,.72]) rod([s*x,.789,.64],[s*x,.796,.64],.005,metal)
    rod([s*.54,1.174,.06],[s*.55,1.155,-.65],.023,trim)
    rod([s*.55,1.155,-.65],[s*.685,.14,-.77],.023,trim)
    rod([s*.68,.19,-.75],[s*.718,.712,.63],.022,trim)
    rod([s*.68,.701,-.65],[s*.718,.17,.65],.022,trim)
    box(s*.815,.416,-.009,.089,.585,1.84,dark)
    // Mirrors on twin stalks and full-length skirts.
    rod([s*.854,.73,.535],[s*1.042,.879,.438],.022,carbon)
    rod([s*.86,.69,.444],[s*1.042,.879,.438],.014,carbon)
    const mirror = mesh(new T.SphereGeometry(1,16,10),mirrorPaint)
    mirror.position.set(s*1.071,.883,.436)
    mirror.scale.set(.126,.064,.081)
    box(s*1.071,.884,.382,.163,.069,.021,metal)
    box(s*.897,.108,0,.172,.064,1.98,carbon)
    box(s*.982,.133,0,.014,.018,1.94,lowerPaint)
    if (body === 'sprint') {
      box(s*.98,.108,-.32,.117,.049,1.32,carbon)
      for (let j=0;j<3;j++) {
        box(s*(1.026-j*.018),.17,-.882+j*.158,.018,.161,.127,pin).rotation.x=-.53
      }
    }
    // Rising sill graphic, brake inlet, and slanted door lockup.
    const flank = (z,h,offset=0) => [s*(.896+Math.max(0,Math.abs(z)-.30)*(z>0 ? .121 : .094)+offset),h,z]
    const slash = (a,b,m) => sheet([-.95,-.52,-.30,.3,.80].map(z=>{
      const rise = .205+(.8-z)**2*.15
      return [flank(z,a*rise),flank(z,b*rise)]
    }),m)
    slash(.62,.9,striped ? accent : carbon)
    slash(.9,1,striped ? carbon : pin)
    sheet([-.95,-.52,-.30,.3,.80].map(z=>[flank(z,.127),flank(z,(.205+(.8-z)**2*.15)*.62)]),carbon)
    sheet([[flank(-.90,.21,.009),flank(-.90,.53,.009)],
      [flank(-.51,.192,.009),flank(-.42,.337,.009)]],dark)
    for (const z of [-.84,-.76,-.68]) rod(flank(z,.218,.014),flank(z,.424-(z+.84)*.35,.014),.009,trim)
    wordmark((x,y)=>flank(.107-s*x*.154,.435+y*.146,.007),white)
    rod(flank(-.503,.67),flank(-.435,.38),.004,carbon)
    rod(flank(.69,.67),flank(.758,.26),.004,carbon)
    box(s*.916,.675,-.39,.016,.034,.178,carbon)
    // Headlamp nacelles and two slim blades following the bumper sweep.
    const lamp = (x,y,z) => [s*x,y,z]
    sheet([[lamp(.51,.479,2.309),lamp(.59,.604,2.089)],
      [lamp(.854,.504,2.224),lamp(.903,.68,2.021)]],carbon)
    for (const h of [0,.032]) {
      rod(lamp(.566,.517+h,2.269-h*1.7),lamp(.85,.569+h,2.164-h*1.2),.011,runningLight)
    }
    for (let j=0;j<3;j++) {
      const x=.622+.082*j
      rod(lamp(x,.584+j*.016,2.14-j*.02),lamp(x,.601+j*.016,2.116-j*.02),.021,metal)
    }
    // Outer cooling ducts and canards.
    const duct = box(s*.706,.298,2.254,.332,.256,.068,dark)
    duct.rotation.y=s*.22
    for (let j=0;j<3;j++) box(s*.713,.205+j*.074,2.285,.32,.018,.04,carbon).rotation.y=s*.22
    if (front === 'sprint') {
      for (let j=0;j<3;j++) {
        const y=.184+j*.108, width=.223-j*.029
        box(s*.926,y,2.112,width,.019,.401,carbon).rotation.x=.257
        box(s*(.926+width/2),y,2.112,.014,.047,.401,pin).rotation.x=.257
      }
      rod(lamp(.483,.403,2.355),lamp(.606,.102,2.476),.011,metal)
    } else if (front === 'endurance') {
      // Night package recesses paired projectors inside each brake intake.
      for (const x of [.625,.775]) {
        const z=2.325-(x-.625)*.22
        rod(lamp(x,.307,z-.06),lamp(x,.307,z),.074,carbon)
        rod(lamp(x,.307,z),lamp(x,.307,z+.009),.061,metal)
        rod(lamp(x,.307,z+.009),lamp(x,.307,z+.015),.05,runningLight)
      }
      box(s*.911,.203,2.109,.149,.022,.362,carbon).rotation.x=.15
    } else {
      for (const y of [.219,.347]) box(s*.908,y,2.112,.135,.021,.36,carbon).rotation.x=.22
    }
    // Swan neck supports, side plates and rear lamps.
    rod(lamp(.439,.738,-1.988),lamp(.439,wingY+.048,-1.889),.032,carbon)
    rod(lamp(.439,wingY+.048,-1.889),lamp(.439,wingY+.034,-2.142),.032,carbon)
    const plate = highWing ? .291 : lowWing ? .133 : .19
    box(s*span,wingY+.018,-2.14,.023,plate,chord+.054,plates).rotation.x=.105
    box(s*(span+.016),wingY+plate*.32,-2.14,.011,.027,chord+.051,pin).rotation.x=.105
    if (highWing) {
      rod(lamp(.439,.815,-1.977),lamp(.66,wingY-.014,-2.081),.021,carbon)
    } else if (lowWing) {
      sheet([[0,.758,-2.201],[.781,.75,-2.192],[.933,.731,-2.128]].map(([x,y,z])=>
        [lamp(x,y-.042,z),lamp(x,y+.076,z-.088),lamp(x,y+.076,z-.123),lamp(x,y-.044,z-.1)]),paint)
    }
    box(s*.539,.57,-2.28,.719,.133,.065,dark).rotation.y=-s*.169
    for (const y of [.555,.602]) rod(lamp(.226,y,-2.384),lamp(.883,y,-2.272),.012,red)
    // Underfloor exit and splayed diffuser vanes, clearing both tailpipes.
    const ramp = [[-2.387,.195,.84],[-2.21,.135,.828],[-2.035,.092,.76],[-1.82,.0695,.648]]
    sheet(ramp.map(([z,y,w])=>[lamp(0,y,z),lamp(w,y,z)]),carbon)
    for (const f of [.16,.43,.79,.995]) {
      const wall = offset=>ramp.map(([z,y,w])=>[
        lamp(w*f+offset,y+.008,z),lamp(w*f+offset,.052,z)])
      const left=wall(-.008),right=wall(.008)
      sheet(left,carbon)
      sheet(right,carbon)
      sheet([left[0],right[0]],trim)
      sheet(left.map((row,i)=>[row[1],right[i][1]]),dark)
    }
    rod(lamp(.521,.282,-2.301),lamp(.521,.282,-2.38),.084,metal)
    rod(lamp(.521,.282,-2.38),lamp(.521,.282,-2.384),.069,dark)
  }
  reverse = false
  // Two curved bumper lips, with a faceted central splitter.
  for (const s of [-1,1]) {
    reverse = s>0
    const sweep = [[0,2.409],[.535,2.401],[.852,2.337],[.964,2.238],[.995,2.068],[.998,1.832]]
    if (front === 'sprint') {
      for (const station of sweep) station[1] += .11*(station[1]-1.832)/.577
    }
    const lip = (h,d,m) => sheet(sweep.map(([x,z])=>[[s*x,h,z],[s*x,h+d,z]]),m)
    lip(.061,.035,carbon)
    lip(.096,.015,accent)
    sheet(sweep.map(([x,z])=>[[s*x,.111,z],[s*x*.72,.111,1.81]]),carbon)
    sheet(sweep.map(([x,z])=>[[s*x,.061,z],[s*x*.72,.061,1.81]]),dark)
    // Accent on the endplate, high-level rain lights and rear valance.
    box(s*.864,.462,-2.206,.032,.117,.026,red)
    rod([s*.14,.415,-2.343],[s*.792,.415,-2.343],.011,accent)
    rod([s*.792,.415,-2.343],[s*.853,.352,-2.343],.012,accent)
    rod([s*.853,.352,-2.343],[s*.92,.202,-2.224],.012,accent)
    for (let j=0;j<3;j++) box(s*.271,.24+j*.044,-2.348,.265,.012,.018,dark)
  }
  reverse = false
  wordmark((x,y)=>[x*.206,wingY+.037-y*.018,-2.225+y*.175],white)
  box(0,.109,.22,1.301,.079,4.08,dark)

  box(0,.276,2.313,1.061,.308,.089,dark)
  for (let i=-7;i<=7;i++) box(.066*i,.27,2.357,.012,.292,.013,trim).rotation.z=i*.018
  for (let j=0;j<5;j++) box(0,.166+j*.054,2.356,1.056,.006,.006,carbon)
  box(0,.42,2.353,1.055,.015,.021,accent)
  box(0,.411,2.373,.093,.083,.016,carbon).rotation.z=.785
  box(0,.411,2.383,.055,.055,.008,accent).rotation.z=.785
  box(0,.577,-2.329,.119,.06,.015,red)
  box(0,.292,-2.297,1.684,.21,.096,carbon)
  const wingPaint=zone(livery?.rearWing || livery?.wing,carbon)
  box(0,wingY,-2.14,2*span+.002,.047,chord,wingPaint).rotation.x=.105
  box(0,wingY+.047,-2.14-chord*.47,2*span+.002,.033,.034,accent)
  if (highWing) box(0,wingY+.104,-2.235,2*span,.029,.156,wingPaint).rotation.x=.24
  // Cabin, shoulder straps, steering column and switch panel.
  box(0,.521,-.963,1.59,.789,.204,dark)
  box(.355,.603,-.474,.448,.797,.098,rubber).rotation.x=-.183
  box(.355,1.005,-.549,.279,.25,.153,rubber)
  box(.355,.28,-.152,.459,.111,.593,rubber)
  for (const x of [.245,.465]) box(x,.62,-.414,.061,.604,.028,accent).rotation.x=-.183
  rod([-.55,1.155,-.65],[.55,1.155,-.65],.023,trim)
  rod([-.55,1.155,-.65],[.685,.14,-.77],.023,trim)
  for (const s of [-1,1]) {
    // Two folded door skins wrap around a tapered, open pull pocket. The
    // recessed base sits above the intrusion bar and below the padded rail.
    const rail = (outline,finish) => sheet([-.72,.77].map(z=>
      outline.map(([x,y])=>[s*x,y,z])),finish)
    rail([[.759,.422],[.684,.515],[.675,.548],[.707,.576],[.78,.585]],carbon)
    rail([[.706,.576],[.696,.657],[.712,.728],[.74,.751],[.785,.757]],padding)
    rail([[.664,.672],[.724,.679],[.755,.732],[.772,.764],[.765,.783],
      [.738,.792],[.716,.785],[.686,.748]],carbon)
    rail([[.575,.713],[.553,.708],[.545,.691],[.545,.643],[.564,.626],[.642,.591],
      [.707,.594],[.708,.658],[.681,.681]],padding)
    rail([[.56,.635],[.644,.601],[.683,.609]],trim)
    rod([s*.568,.714,-.69],[s*.568,.714,.7],.003,piping)
    rod([s*.727,.786,-.69],[s*.727,.786,.71],.005,trim)
    reverse=s>0
    const point=(u,z,d=0)=>[s*(.575+.111*u+.32*d),.713+.035*u-d,z]
    for(const [a,b] of [[-.72,.061],[.415,.77]]) {
      sheet([a,b].map(z=>[point(0,z),point(1,z)]),carbon)
    }
    // Contoured bezel follows the opening, then turns down to its floor.
    const rim = [[0,.061],[.76,.061],[1,.114],[1,.37],[.73,.415],[0,.415],[0,.061]]
    const pocket = (scale,d)=>rim.map(([u,z])=>point(.5+(u-.5)*scale,.238+(z-.238)*scale,d))
    const surround=pocket(1,0), edge=pocket(.86,-.006), floor=pocket(.66,.055)
    sheet(surround.map((p,i)=>[p,edge[i]]),trim,[.72,1])
    sheet(edge.map((p,i)=>[p,floor[i]]),carbon,[.64,.17])
    sheet([[floor[0],floor[1]],[point(.17,.156,.055),floor[2]],[point(.17,.325,.055),floor[3]],[floor[5],floor[4]]],dark)
    for(const [a,b] of [[.061,.114],[.415,.37]]) {
      sheet([[point(.76,a),point(1,b)],[point(1,a),point(1,b)]],carbon)
    }
    const strap = [[.124,.03],[.153,-.005],[.198,-.019],[.292,-.012],[.349,.03]]
    sheet(strap.map(([z,d])=>[point(.35,z,d),point(.66,z,d)]),pull)
    sheet(strap.map(([z,d])=>[point(.41,z,d-.001),point(.436,z,d-.001)]),white)
    for(const z of [.124,.349]) {
      box(s*.641,.689,z,.058,.023,.033,panelFinish).rotation.z=s*.29
      rod(point(.5,z,.032),point(.5,z,.024),.006,metal)
    }
    for(const z of [.042,.435]) for(const u of [.18,.85]){
      rod(point(u,z,.003),point(u,z,-.004),.005,metal)
    }
  }
  reverse=false
  // The inboard and outboard webbing fans converge at individual quick
  // releases beside the steering column. Interleaved cross tapes are offset
  // from the rails so the weave is visible even without material textures.
  rod([-.55,1.106,-.68],[.668,1.106,-.68],.015,trim)
  rod([-.55,.538,-.68],[.668,.538,-.68],.015,trim)
  const webbing = mat(0x292d34,.08,.79)
  const binding = mat(0x4e5560,.1,.78)
  for (const side of [-1,1]) {
    const outer=side===1
    const x=outer ? .627 : -.163
    const y=outer ? .819 : .761
    const z=outer ? .401 : .302
    const rearX=outer ? .649 : -.094
    const anchor=[x,y,z]
    const back=[rearX,.824,-.68]
    rod([rearX,.531,-.68],[rearX,1.118,-.68],.016,trim)
    // Offset both sides of each woven tape in three dimensions.
    const at = (t,lane,offset=0,layer=0)=>[
      x+(back[0]-x)*t+side*(.013*Math.sin(t*Math.PI)+layer),
      y+(back[1]+lane*.267-y)*t+offset,z+(back[2]-z)*t]
    const ties=[.225,.39,.563,.728,.896]
    const path=[.044,.147,.315,.48,.67,.835,1]
    for (const lane of [-1,0,1]) {
      // The faces point in opposite directions. A rounded selvage catches
      // highlights, with a dark line where each strap tucks under a cross tie.
      reverse=!outer
      sheet(path.map(t=>[at(t,lane,-.021),at(t,lane,-.018,-.003),
        at(t,lane,.018,-.003),at(t,lane,.021)]),webbing,[.38,.7,1,.63])
      reverse=outer
      sheet(path.map(t=>[at(t,lane,-.021),at(t,lane,-.018,.003),
        at(t,lane,.018,.003),at(t,lane,.021)]),webbing)
      reverse=!outer
      sheet(path.map(t=>[at(t,lane,.016,-.0033),at(t,lane,.018,-.0033)]),binding)
      box(...at(1,lane),.036,.054,.048,metal)
    }
    for(const t of ties) {
      const tie = [-1,0,1]
      reverse=outer
      sheet(tie.map(lane=>[at(t-.024,lane,0,-.004),at(t+.024,lane,0,-.004)]),dark)
      sheet(tie.map(lane=>[at(t-.018,lane,0,-.0045),at(t-.015,lane,0,-.009),
        at(t+.015,lane,0,-.009),at(t+.018,lane,0,-.0045)]),binding,[.4,.89,1,.5])
      for (const lane of [-1,1]) {
        sheet([-.009,.009].map(offset=>[at(t-.01,lane,offset,-.0095),
          at(t+.01,lane,offset,-.0095)]),webbing)
      }
    }
    reverse=false
    // Retaining pin, forged latch and red release tab.
    rod([x,y-.067,z+.094],anchor,.017,metal)
    rod(anchor,[x,y,z-.06],.025,padding)
    rod([x,y,z-.012],[x,y,z-.022],.028,metal)
    rod([x,y,z-.026],[x,y,z-.044],.027,red)
    rod([x-.026,y,z-.054],[x+.026,y,z-.054],.009,metal)
    box(x,y+.022,z-.031,.024,.021,.027,red)
    const loop=[[.024,-.03],[.058,-.012],[.062,.009],[.019,.023],[-.029,.024]]
    sheet(loop.map(([h,d])=>[[x-.012,y+h,z+d],[x+.012,y+h,z+d]]),red)
    sheet(loop.map(([h,d])=>[[x-.009,y+h+.001,z+d-.001],[x-.007,y+h+.001,z+d-.001]]),white)
  }
  // The flocked dash sits below the existing live steering display. Its curved
  // lip and contrasting seam wrap around the instrument hood.
  box(0,.645,.691,1.613,.219,.448,padding)
  box(0,.61,.462,1.511,.012,.016,piping)
  const brow = [[-.772,.759,.551],[-.56,.769,.469],[-.249,.771,.451],
    [.115,.77,.45],[.177,.795,.452],[.533,.795,.452],[.58,.766,.466],[.77,.755,.538]]
  sheet(brow.map(([x,y,z])=>[[x,y-.048,z+.019],[x,y-.012,z],[x,y,z+.013],
    [x,y-.001,z+.063],[x,.754,.82]]),padding)
  for(let i=1;i<brow.length;i++) {
    const seam = ([x,y,z])=>[x,y-.015,z-.001]
    rod(seam(brow[i-1]),seam(brow[i]),.002,piping)
  }
  rod([.355,.795,.325],[.355,.632,.616],.038,carbon)
  rod([.355,.758,.39],[.355,.746,.413],.046,metal)
  rod([.355,.75,.404],[.355,.747,.41],.047,piping)
  // Billet vent collars, direction tabs and windscreen discharge grilles.
  for (const x of [-.625,-.255,.636]) {
    rod([x,.681,.473],[x,.681,.443],.058,trim)
    rod([x,.681,.443],[x,.681,.438],.049,dark)
    for (let j=-2;j<=2;j++) box(x,.681+j*.016,.434,.089-.011*Math.abs(j),.007,.012,carbon).rotation.x=.31
    box(x,.68,.423,.016,.043,.016,panelFinish)
    box(x,.681,.414,.014,.003,.002,metal)
  }
  for (const x of [-.413,.413]) {
    box(x,.757,.809,.379,.005,.038,dark)
    box(x,.76,.809,.372,.004,.007,trim)
  }
  wordmark((x,y)=>[-.421-x*.05,.669+y*.044,.463],white)

  // Switch panel pitched towards the seat. All controls and legends share
  // this basis, including the native renderer's vertex-colour-only path.
  const orientation = new T.Quaternion().setFromEuler(new T.Euler(.427,-.428,0,'YXZ'))
  const centre = new T.Vector3(-.029,.615,.374)
  const panelPoint = (x,y,d)=>new T.Vector3(x,y,-d).applyQuaternion(orientation).add(centre)
  function key(x,y,d,w,h,depth,finish) {
    const part=box(0,0,0,w,h,depth,finish)
    part.quaternion.copy(orientation)
    part.position.copy(panelPoint(x,y,d))
    return part
  }
  function dial(x,y,d,r,h,finish) {
    rod(panelPoint(x,y,d).toArray(),panelPoint(x,y,d+h).toArray(),r,finish)
  }
  const glyph = {
    A:'25755',B:'65656',C:'34443',E:'74647',F:'74644',G:'34553',I:'72227',
    L:'44447',M:'57755',N:'57555',P:'65644',R:'65655',S:'34216',T:'72222'
  }
  function label(text,x,y,d,size) {
    for(let i=0;i<text.length;i++) for(let j=0;j<5;j++) for(let k=0;k<3;k++) {
      if (!(glyph[text[i]][j] & (4>>k))) continue
      const u=x+((text.length-1)*2-4*i+1-k)*size, v=y+(2-j)*size
      sheet([.5,-.5].map(b=>[-.5,.5].map(a=>panelPoint(u+a*size,v+b*size,d).toArray())),white)
    }
  }
  key(0,-.027,-.042,.28,.379,.084,carbon)
  // Chamfered cheeks tie the sloped keypad into the centre tunnel.
  for (const side of [-1,1]) {
    sheet([-.207,.147].map(y=>[panelPoint(side*.132,y,.002).toArray(),
      panelPoint(side*.15,y,-.019).toArray(),panelPoint(side*.15,y,-.112).toArray()]),carbon)
  }
  key(0,-.027,.001,.269,.366,.006,panelFinish)
  key(0,.142,.005,.224,.004,.002,piping)
  for (const x of [-.123,.123]) for (const y of [-.197,.139]) {
    dial(x,y,.004,.006,.004,metal)
    key(x,y,.009,.007,.0016,.002,dark).rotateZ(.68)
  }
  // Main isolator, starter and lights use independent safety colours.
  for (const [x,name,finish] of [[.083,'IGN',flame],[0,'START',red],[-.083,'LGT',ice]]) {
    const y=.083
    key(x,.121,.005,.076,.026,.003,dark)
    label(name,x,.121,.0075,.0038)
    dial(x,y,.004,.031,.009,dark)
    dial(x,y,.013,.026,.005,metal)
    dial(x,y,.018,.023,.007,finish)
    if(name==='START') {
      dial(x,y,.025,.016,.002,red)
      for (const side of [-1,1]) key(side*.035,y,.021,.005,.063,.035,flame)
    } else {
      dial(x,y,.025,.017,.006,padding)
      key(x,y+.005,.033,.004,.019,.003,white)
    }
  }
  // Rotary selectors with recessed collars, index marks and raised pointers.
  for(const [x,name,finish,angle] of [[.063,'ABS',ice,.58],[-.063,'TC',lime,-.39]]) {
    const y=-.025
    key(x,y,.005,.106,.112,.003,padding)
    dial(x,y,.007,.035,.009,trim)
    dial(x,y,.016,.028,.011,finish)
    dial(x,y,.027,.023,.005,dark)
    key(x,y,.033,.014,.051,.011,finish).rotateZ(angle)
    key(x-.016*Math.sin(angle),y+.016*Math.cos(angle),.04,.004,.014,.003,white).rotateZ(angle)
    for(let j=-5;j<=5;j++){
      const a=j*.466
      key(x+.042*Math.sin(a),y+.042*Math.cos(a),.008,.003,.008,.002,j===0?finish:white).rotateZ(-a)
    }
    label(name,x,y-.045,.009,.0036)
  }
  for (const [x,name,finish] of [[.083,'PIT',lime],[0,'FAN',ice],[-.083,'RAIN',flame]]) {
    key(x,-.139,.011,.066,.059,.015,dark)
    key(x,-.139,.02,.053,.042,.007,panelFinish)
    key(x,-.125,.025,.041,.004,.002,finish)
    label(name,x,-.144,.025,.0033)
  }
  rod([-.078,.732,.906],[-.352,.797,.791],.009,carbon)
  rod([-.671,.766,.798],[.082,.806,.797],.011,carbon)
  rod([0,1.101,.183],[0,1.222,.109],.012,carbon)
  box(0,1.101,.183,.31,.091,.043,carbon)
  box(0,1.101,.159,.278,.063,.008,metal)
  for (const [material,{vertices,faces,light}] of skins) {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    if (light) geo.setAttribute('cabinShade',new T.Float32BufferAttribute(light,1))
    geo.setIndex(faces)
    geo.computeVertexNormals()
    const finish = material.clone()
    if (material === primary) finish.userData.paintSkin = true
    finish.side = T.DoubleSide
    const panel = mesh(geo,finish)
    if (material === border) panel.userData.gtGlass = true
    if (material === glass) {
      // One triangle layer avoids counting the opacity twice during baking.
      finish.side = T.FrontSide
      panel.userData.gtPane = true
      finish.color.setHex(0x34485c)
      finish.metalness = .6
      finish.roughness = .17
      panel.userData.gtGlass = true
    }
  }
}
