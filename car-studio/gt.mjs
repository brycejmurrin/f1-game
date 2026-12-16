// Compact front-mid-engine endurance coupe. All stations in metres.
export function gt({ T, paint, accent, carbon, rubber, metal, glass, box, rod, mesh, mat }) {
  const dark = mat(0x090a10, .1, .68)
  const white = new T.MeshBasicMaterial({color:0xf3ffff})
  const red = new T.MeshBasicMaterial({color:0xff1939})
  const trim = mat(0x384050)
  const skins = new Map()
  // Assemble one indexed skin per material while keeping hard panel seams.
  let reverse = false
  function sheet(rows, material) {
    // The native game pass uses vertex normals even on double-sided panels.
    if (reverse) rows.reverse()
    if (!skins.has(material)) skins.set(material, { vertices:[], faces:[] })
    const {vertices, faces} = skins.get(material)
    const n = rows[0].length
    rows.forEach((row,i) => row.forEach((point,j) => {
      const k = vertices.length / 3
      vertices.push(...point)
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
  const zs = stations.map(a=>a[0])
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
    const point = ({z,w},f,y) => [s*f*w,y,z-Math.sign(z)*Math.max(0,Math.abs(z)-1.82)*.28*f*f]
    const strip = (list,a,b,m) => sheet(list.map(r=>[point(r,a,r.h),point(r,b,r.h)]),m)
    for (const list of [sections.filter(r=>r.z<=-1.37),sections.filter(r=>r.z>=.9)]) {
      strip(list,0,.088,carbon)
      strip(list,.088,.122,accent)
      strip(list,.122,.138,carbon)
      strip(list,.138,.585,paint)
    }
    // Continue the body inboard beneath the window line.
    sheet(sections.map(r=>[
      point(r,.585,r.h),point(r,.735,r.h+.68*(r.y-r.h)),
      point(r,.87,r.y),point(r,.94,r.y-.005),point(r,.986,r.y-.025),
      point(r,1,r.y-.055)
    ]),paint)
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
      sheet(arch.map(r=>[point(r,.666,r.bottom),point(r,.666,.115)]),dark)
    }
    sheet(sections.map(r=>[point(r,.995,r.bottom),point(r,.69,r.bottom)]),dark)
    for (const r of [sections[0],sections.at(-1)]) {
      reverse = s*r.z<0
      sheet([[0,.12,.487,.585,.735,.87,.94,.986,1].map(f=>point(r,f,.125)),
        [0,.12,.487,.585,.735,.87,.94,.986,1].map((f,i)=>point(r,f,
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
    sheet(crown.slice(0,3),glass)
    const cap = roof.slice(2,6)
    const roofStrip = (a,b,m) => sheet(cap.map(([z,y,,w])=>[a,b].map(f=>
      [s*f*w,y-.013*f/.74,z])),m)
    roofStrip(0,.14,carbon)
    roofStrip(.14,.197,accent)
    roofStrip(.197,.74,paint)
    sheet(crown.slice(2,6).map(row=>row.slice(1)),paint)
    sheet(crown.slice(5,7),carbon)
    sheet(crown.slice(6),glass)
    const belt = roof.map(([z,,y])=>[s*(.806+.061*z*z),y-.038,z])
    const side = crown.map((row,i)=>[row[2],belt[i]])
    sheet(side.slice(0,3),paint)
    sheet(side.slice(2,8),glass)
    sheet(side.slice(7),paint)
    sheet([side[0],[[s*.55,.79,-1.37],[s*.91,.84,-1.37]]],paint)
    sheet([side[8],[[s*.53,.71,.9],[s*.84,.786,.9]]],paint)
    roof.slice(1).forEach((_,i)=>{
      rod(crown[i][2],crown[i+1][2],.032,paint)
      rod(belt[i],belt[i+1],.021,carbon)
    })
    rod(crown[3][2],belt[3],.036,carbon)
    rod([s*.54,1.174,.06],[s*.709,.69,.789],.023,trim)
    rod([s*.54,1.174,.06],[s*.55,1.155,-.65],.023,trim)
    rod([s*.55,1.155,-.65],[s*.685,.14,-.77],.023,trim)
    rod([s*.68,.19,-.75],[s*.718,.712,.63],.022,trim)
    rod([s*.68,.701,-.65],[s*.718,.17,.65],.022,trim)
    box(s*.815,.416,-.009,.089,.585,1.84,dark)
    // Mirrors on twin stalks and full-length skirts.
    rod([s*.854,.73,.535],[s*1.042,.879,.438],.022,carbon)
    rod([s*.86,.69,.444],[s*1.042,.879,.438],.014,carbon)
    const mirror = mesh(new T.SphereGeometry(1,16,10),accent)
    mirror.position.set(s*1.071,.883,.436)
    mirror.scale.set(.126,.064,.081)
    box(s*1.071,.884,.382,.163,.069,.021,metal)
    box(s*.897,.108,0,.172,.064,1.98,carbon)
    box(s*.982,.133,0,.014,.018,1.94,accent)
    // Rising sill graphic, brake inlet, and slanted door lockup.
    const flank = (z,h,offset=0) => [s*(.896+Math.max(0,Math.abs(z)-.30)*(z>0 ? .121 : .094)+offset),h,z]
    const slash = (a,b,m) => sheet([-.95,-.52,-.30,.3,.80].map(z=>{
      const rise = .205+(.8-z)**2*.15
      return [flank(z,a*rise),flank(z,b*rise)]
    }),m)
    slash(.62,.9,carbon)
    slash(.9,1,accent)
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
      rod(lamp(.566,.517+h,2.269-h*1.7),lamp(.85,.569+h,2.164-h*1.2),.011,white)
    }
    for (let j=0;j<3;j++) {
      const x=.622+.082*j
      rod(lamp(x,.584+j*.016,2.14-j*.02),lamp(x,.601+j*.016,2.116-j*.02),.021,metal)
    }
    // Outer cooling ducts and canards.
    const duct = box(s*.706,.298,2.254,.332,.256,.068,dark)
    duct.rotation.y=s*.22
    for (let j=0;j<3;j++) box(s*.713,.205+j*.074,2.285,.32,.018,.04,carbon).rotation.y=s*.22
    for (const y of [.219,.347]) box(s*.908,y,2.112,.135,.021,.36,carbon).rotation.x=.22
    for (let j=0;j<5;j++) {
      const z=1.49+j*.081
      const y=.648-(z-1.49)*.131
      box(s*.324,y,z,.276,.012,.079,dark).rotation.x=.13
      box(s*.324,y+.008,z,.278,.009,.053,carbon).rotation.x=.33
      const gill = box(s*.856,.825-j*.008,1.444+j*.052,.119,.019,.042,carbon)
      gill.rotation.x=.32
    }
    // Swan neck supports, side plates and rear lamps.
    rod(lamp(.439,.738,-1.988),lamp(.439,1.176,-1.889),.032,carbon)
    rod(lamp(.439,1.176,-1.889),lamp(.439,1.162,-2.142),.032,carbon)
    box(s*.969,1.146,-2.14,.023,.19,.399,carbon).rotation.x=.105
    box(s*.985,1.189,-2.14,.011,.027,.396,accent).rotation.x=.105
    box(s*.539,.57,-2.28,.719,.133,.065,dark).rotation.y=-s*.169
    for (const y of [.555,.602]) rod(lamp(.226,y,-2.384),lamp(.883,y,-2.272),.012,red)
    for (const x of [.13,.35,.59,.79]) box(s*x,.134,-2.195,.022,.169,.388,carbon)
    rod(lamp(.521,.282,-2.301),lamp(.521,.282,-2.38),.084,metal)
    rod(lamp(.521,.282,-2.38),lamp(.521,.282,-2.384),.069,dark)
  }
  reverse = false
  // Two curved bumper lips, with a faceted central splitter.
  for (const s of [-1,1]) {
    reverse = s>0
    const sweep = [[0,2.409],[.535,2.401],[.852,2.337],[.964,2.238],[.995,2.068],[.998,1.832]]
    const lip = (h,d,m) => sheet(sweep.map(([x,z])=>[[s*x,h,z],[s*x,h+d,z]]),m)
    lip(.061,.035,carbon)
    lip(.096,.015,accent)
    sheet(sweep.map(([x,z])=>[[s*x,.111,z],[s*x*.72,.111,1.81]]),carbon)
    sheet(sweep.map(([x,z])=>[[s*x,.061,z],[s*x*.72,.061,1.81]]),dark)
    // Accent on the endplate, high-level rain lights and rear valance.
    box(s*.864,.462,-2.206,.032,.117,.026,red)
    rod([s*.14,.415,-2.343],[s*.792,.415,-2.343],.011,accent)
    rod([s*.792,.415,-2.343],[s*.92,.202,-2.224],.012,accent)
    for (let j=0;j<3;j++) box(s*.271,.24+j*.044,-2.348,.265,.012,.018,dark)
  }
  reverse = false
  wordmark((x,y)=>[x*.206,1.165-y*.018,-2.225+y*.175],white)
  box(0,.109,0,1.301,.079,4.523,dark)

  box(0,.276,2.313,1.061,.308,.089,dark)
  for (let i=-7;i<=7;i++) box(.066*i,.27,2.357,.012,.292,.013,trim).rotation.z=i*.018
  for (let j=0;j<5;j++) box(0,.166+j*.054,2.356,1.056,.006,.006,carbon)
  box(0,.42,2.353,1.055,.015,.021,accent)
  box(0,.411,2.373,.093,.083,.016,carbon).rotation.z=.785
  box(0,.411,2.383,.055,.055,.008,accent).rotation.z=.785
  box(0,.577,-2.329,.119,.06,.015,red)
  box(0,.269,-2.304,1.684,.256,.082,carbon)
  box(0,1.128,-2.14,1.94,.047,.345,carbon).rotation.x=.105
  box(0,1.175,-2.302,1.94,.033,.034,accent)
  // Cabin, shoulder straps, steering column and switch panel.
  box(0,.521,-.963,1.59,.789,.204,dark)
  box(.355,.603,-.474,.448,.797,.098,rubber).rotation.x=-.183
  box(.355,1.005,-.549,.279,.25,.153,rubber)
  box(.355,.28,-.152,.459,.111,.593,rubber)
  for (const x of [.245,.465]) box(x,.62,-.414,.061,.604,.028,accent).rotation.x=-.183
  rod([-.55,1.155,-.65],[.55,1.155,-.65],.023,trim)
  rod([-.55,1.155,-.65],[.685,.14,-.77],.023,trim)
  for (const s of [-1,1]) {
    box(s*.645,.754,.035,.251,.04,1.51,carbon)
    box(s*.531,.664,.035,.029,.165,1.51,rubber)
    rod([s*.55,.776,-.69],[s*.55,.776,.76],.009,trim)
  }
  box(0,.645,.691,1.613,.219,.448,rubber)
  box(0,.61,.462,1.511,.012,.016,accent)
  rod([.355,.795,.325],[.355,.632,.616],.038,carbon)
  // Driver-facing vents and defrost slots, with a stitched edge on the dash.
  for (const x of [-.625,-.255,.636]) {
    rod([x,.681,.473],[x,.681,.443],.058,trim)
    rod([x,.681,.443],[x,.681,.438],.049,dark)
    for (let j=-2;j<=2;j++) box(x,.681+j*.016,.434,.089-.011*Math.abs(j),.007,.012,carbon)
  }
  for (const x of [-.413,.413]) {
    box(x,.757,.809,.379,.005,.038,dark)
    box(x,.76,.809,.372,.004,.007,trim)
  }
  rod([-.69,.756,.471],[.69,.756,.471],.003,trim)
  wordmark((x,y)=>[-.421-x*.05,.669+y*.044,.463],white)
  // Guarded switches and recessed illuminated push-buttons.
  const cyan = new T.MeshBasicMaterial({color:0x4eeaff})
  box(-.011,.522,.44,.237,.377,.087,carbon).rotation.x=.18
  for (const x of [-.084,-.013,.058]) for (const y of [.519,.588,.657]) {
    const z=.396+.182*(y-.522)
    const colour=y>.62 ? red : x>0 ? accent : cyan
    rod([x,y,z+.008],[x,y,z-.014],.023,dark)
    rod([x,y,z-.014],[x,y,z-.018],.018,metal)
    rod([x,y,z-.018],[x,y,z-.025],.015,colour)
    box(x,y,z-.026,.014,.003,.003,dark)
    box(x,y+.026,z+.003,.029,.003,.008,white)
    if (y>.62) box(x+.026,y,z-.015,.004,.044,.039,trim)
  }
  for (const x of [-.115,.093]) for (const y of [.448,.69]) {
    const z=.396+.182*(y-.522)
    rod([x,y,z+.011],[x,y,z-.006],.006,metal)
  }
  rod([-.078,.728,.902],[-.352,.787,.82],.009,carbon)
  rod([-.671,.747,.83],[.082,.806,.807],.011,carbon)
  rod([0,1.101,.183],[0,1.222,.109],.012,carbon)
  box(0,1.101,.183,.31,.091,.043,carbon)
  box(0,1.101,.159,.278,.063,.008,metal)
  for (const [material,{vertices,faces}] of skins) {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    geo.setIndex(faces)
    geo.computeVertexNormals()
    const finish = material === paint ? paint : material.clone()
    finish.side = T.DoubleSide
    mesh(geo,finish)
  }
}
