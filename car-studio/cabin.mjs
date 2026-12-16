// Driver-only surfaces. Formula stations use native Car3D coordinates before
// the same chassis fit as the shell, steering column, mirror glass and seat.
export function cabin({box,rod,carbon,rubber,metal,accent,mat},id) {
  const graphite=mat(0x131821,.16,.53), edge=mat(0x414954,.42,.48);
  const safety=mat(0xd93826,.2,.35), green=mat(0x71e3bc,.1,.32);
  const bolt=(x,y,z,r=.004)=>{
    rod([x,y,z],[x,y,z-.003],r,metal);
    box(x,y,z-.003,r*.9,r*.28,.001,graphite).rotation.z=.55;
  };
  if(id==='GT'){
    // Close the pedal box back to the seat and behind both front arches.
    box(0,.139,.02,1.64,.035,1.99,carbon);
    box(0,.372,.895,1.62,.49,.045,graphite);
    for(const s of [-1,1]){
      box(s*.795,.407,.047,.055,.556,1.78,rubber);
      box(s*.686,.37,.642,.235,.46,.59,carbon);
      rod([s*.737,.602,-.59],[s*.737,.602,.57],.027,graphite);
      for(const z of [-.19,.32]) box(s*.735,.603,z,.059,.059,.018,edge);
    }
    // Raised instrument hood, recessed demister grille and quarter-turn fasteners.
    box(.355,.774,.598,.40,.045,.245,graphite);
    box(.355,.784,.472,.416,.017,.018,carbon);
    for(let i=-7;i<=7;i++) box(.355+i*.022,.798,.606,.010,.004,.103,rubber);
    for(const x of [.172,.538]) bolt(x,.771,.474,.006);
    return;
  }

  // A sealed dash bulkhead overlaps the lower tub and the padded coaming.
  // The opening behind the steering rack must never expose the inboard hubs.
  box(0,.472,.462,.615,.454,.036,graphite);
  box(0,.693,.435,.468,.021,.055,carbon);
  rod([0,.677,.271],[0,.62,.457],.032,graphite);
  rod([0,.671,.289],[0,.665,.311],.038,metal);
  for(const s of [-1,1]){
    box(s*.254,.51,.21,.03,.326,.508,carbon).rotation.z=-s*.09;
    rod([s*.245,.654,.005],[s*.213,.665,.429],.012,rubber);
    rod([s*.238,.664,.005],[s*.209,.676,.429],.0018,edge);
    // Recessed switch banks sit beyond the full sweep of the grips.
    const x=s*.189;
    box(x,.602,.423,.071,.142,.035,rubber);
    box(x,.602,.403,.064,.134,.008,edge);
    box(x,.602,.398,.055,.127,.005,graphite);
    for(const d of [-1,1]) for(const y of [.548,.656]) bolt(x+d*.021,y,.396,.003);
    for(const [y,finish] of [[.625,s>0?safety:green],[.575,accent]]){
      rod([x,y,.397],[x,y,.39],.016,metal);
      rod([x,y,.39],[x,y,.385],.013,rubber);
      rod([x,y,.386],[x,y,.38],.009,finish);
      box(x,y,.379,.011,.002,.001,graphite).rotation.z=s*.4;
      for(let j=-2;j<=2;j++){
        const a=j*.59;
        box(x+Math.sin(a)*.021,y+Math.cos(a)*.021,.394,.0016,.004,.001,metal).rotation.z=-a;
      }
    }
    box(s*.17,.692,.406,.058,.003,.002,accent);
    for(const dx of [.096,.221]) bolt(s*dx,.689,.406);
  }
}
