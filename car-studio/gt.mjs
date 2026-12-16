// Compact front-mid-engine endurance coupe. All stations in metres.
export function gt({ T, paint, accent, carbon, rubber, metal, glass, box, rod, mesh, mat }) {
  const dark = mat(0x090a10, .1, .68)
  const white = new T.MeshBasicMaterial({color:0xf3ffff})
  const red = new T.MeshBasicMaterial({color:0xff1939})
  const trim = mat(0x384050)
  const skins = new Map()
  // Assemble one indexed skin per material while keeping hard panel seams.
  function sheet(rows, material) {
    if (!skins.has(material)) skins.set(material, { vertices:[], faces:[] })
    const {vertices, faces} = skins.get(material)
    const n = rows[0].length
    rows.forEach((row,i) => row.forEach((point,j) => {
      const k = vertices.length / 3
      vertices.push(...point)
      if (i && j) faces.push(k-n-1,k-n,k, k-n-1,k,k-1)
    }))
  }
  // z, half beam, hood height, shoulder height. Wheel openings cut the sill.
  const stations = [
    [-2.32,.913,.711,.689],[-2.14,.976,.764,.765],[-1.82,1.00,.78,.815],
    [-1.37,1.01,.79,.859],[-.88,.934,.775,.816],[-.35,.894,.746,.794],
    [.31,.89,.731,.768],[.90,.961,.71,.786],[1.37,1.01,.647,.807],
    [1.80,1,.601,.767],[2.12,.960,.554,.657],[2.32,.878,.487,.519]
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
    const point = ({z,w},f,y) => [s*f*w,y,z-Math.sign(z)*Math.max(0,Math.abs(z)-1.82)*.28*f*f]
    const strip = (list,a,b,m) => sheet(list.map(r=>[point(r,a,r.h),point(r,b,r.h)]),m)
    for (const list of [sections.filter(r=>r.z<=-1.37),sections.filter(r=>r.z>=.9)]) {
      strip(list,0,.088,carbon)
      strip(list,.088,.107,accent)
      strip(list,.107,.585,paint)
    }
    // Continue the body inboard beneath the window line.
    sheet(sections.map(r=>[
      point(r,.585,r.h),point(r,.735,r.h+.68*(r.y-r.h)),
      point(r,.87,r.y),point(r,.94,r.y-.005),point(r,.986,r.y-.025),
      point(r,1,r.y-.055)
    ]),paint)
    sheet(sections.map(r=>[point(r,1,r.y-.055),point(r,.995,r.bottom)]),paint)
    sheet(sections.map(r=>[point(r,.995,r.bottom),point(r,.69,r.bottom)]),dark)
    for (const r of [sections[0],sections.at(-1)]) {
      sheet([[0,.12,.487,.585,.735,.87,.94,.986,1].map(f=>point(r,f,.125)),
        [0,.12,.487,.585,.735,.87,.94,.986,1].map((f,i)=>point(r,f,
          [r.h,r.h,r.h,r.h,r.h+.68*(r.y-r.h),r.y,r.y-.005,r.y-.025,r.y-.055][i]))],paint)
    }
    // Glasshouse longitudinal loft. Pillars align with the cage at each end.
    const roof = [
      [-1.37,.79,.800,.71],[-1.02,1.005,.796,.659],[-.695,1.206,.78,.611],
      [-.54,1.26,.769,.606],[-.22,1.29,.76,.609],[.087,1.25,.751,.619],
      [.169,1.209,.748,.634],[.82,.779,.736,.736],[.90,.71,.736,.748]
    ]
    const crown = roof.map(([z,y,,w])=>[[0,y,z],[s*w*.74,y-.013,z],[s*w,y-.042,z]])
    sheet(crown.slice(0,3),glass)
    sheet(crown.slice(2,6),paint)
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
    sheet([[[s*.892,.17,.25],[s*.902,.341,-.329]],
      [[s*.955,.17,-.95],[s*.949,.639,-.905]]],carbon)
    rod([s*.91,.36,-.33],[s*.956,.659,-.904],.012,accent)
    box(s*.916,.675,-.39,.016,.034,.178,carbon)
    // Headlamp nacelles and two slim blades following the bumper sweep.
    const lamp = (x,y,z) => [s*x,y,z]
    sheet([[lamp(.51,.479,2.309),lamp(.59,.604,2.089)],
      [lamp(.854,.504,2.224),lamp(.903,.68,2.021)]],carbon)
    for (const h of [0,.032]) {
      rod(lamp(.566,.517+h,2.269-h*1.7),lamp(.85,.569+h,2.164-h*1.2),.011,white)
    }
    // Outer cooling ducts and canards.
    const duct = box(s*.706,.298,2.254,.332,.256,.068,dark)
    duct.rotation.y=s*.22
    for (let j=0;j<3;j++) box(s*.713,.205+j*.074,2.285,.32,.018,.04,carbon).rotation.y=s*.22
    for (const y of [.219,.347]) box(s*.908,y,2.112,.135,.021,.36,carbon).rotation.x=.22
    for (let j=0;j<5;j++) {
      const z=1.49+j*.081
      box(s*.324,.638-(z-1.49)*.119,z,.276,.016,.07,carbon).rotation.x=.118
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
  box(0,.109,0,1.301,.079,4.523,dark)
  box(0,.086,2.091,1.983,.056,.628,carbon)
  box(0,.113,2.397,1.846,.019,.022,accent)
  box(0,.276,2.313,1.061,.308,.089,dark)
  for (let i=-7;i<=7;i++) box(.066*i,.27,2.357,.012,.292,.013,trim)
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
  box(-.011,.522,.44,.237,.377,.087,carbon).rotation.x=.18
  for (const x of [-.084,-.013,.058]) for (const y of [.524,.603,.661]) {
    rod([x,y,.424],[x,y,.368],.017,y>.62?red:metal)
  }
  rod([-.078,.728,.902],[-.352,.787,.82],.009,carbon)
  rod([-.671,.747,.83],[.082,.806,.807],.011,carbon)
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
