import * as THREE from "three";
import { flightDisplayPoint, panelPoint, deckPoint } from "./src/campus/campusHelicopterModel.js";

const W = 256, H = 208, DEG = Math.PI / 180;
const black = "#080f15", track = "#415563", pale = "#edf3ef", cyan = "#93c9da";
const gold = "#ffd16d", mint = "#86e9b0", muted = "#b9c8cc";
const heading = degrees => String(degrees).padStart(3,"0")+"°";

// Share one indexed mesh per atlas. The dynamic glass never reuploads the
// printed switch legends, which use a separate, static sheet.
function sheet(craft, name, width, height, printed=false) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d", {alpha:printed});
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const pos = [], uv = [], idx = [];
  function quad(left,top,w,h,point) {
    const i = pos.length/3;
    for (const [a,b] of [[0,0],[1,0],[0,1],[1,1]]) {
      pos.push(...point(a,b));
      uv.push((left+1+(w-2)*a)/width,1-(top+1+(h-2)*(1-b))/height);
    }
    idx.push(i,i+1,i+2,i+1,i+3,i+2);
  }
  function mount() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo,new THREE.MeshBasicMaterial({
      map, toneMapped:false, transparent:printed, depthWrite:!printed
    }));
    mesh.name = name;
    craft.add(mesh);
    return mesh;
  }
  return {c,quad,mount};
}

function panelLegends(craft) {
  const {c,quad,mount} = sheet(craft,"Panel legends",1024,480,true);
  let cell = 0;
  function legend(label,w,h,place) {
    const x = cell%4*256, y = Math.floor(cell/4)*48;
    cell++;
    c.save();
    c.translate(x+128,y+24);
    c.scale(256*h/(48*w),1);
    c.fillStyle = "#deded6";
    c.font = "bold 35px Arial, sans-serif";
    c.textAlign = "center";
    c.fillText(label,0,12,43*w/h);
    c.restore();
    quad(x,y,256,48,(u,v)=>place(w*(u-.5),h*(v-.5)));
  }
  for (const [i,label] of ["NAV","COM","SYS","HDG","ALT","HOME"].entries()) {
    legend(label,.055,.016,(x,y)=>panelPoint(x,1.018+.04*i+y,.04));
  }
  for (const [x,label] of [[-.503,"PFD   •   L"],[-.202,"ROTOR"],[.202,"NAV"],[.503,"PFD   •   R"]]) {
    legend(label,.117,.0152,(u,v)=>panelPoint(x+u,.981+v,.033));
  }
  legend("HH-01",.075,.02,(u,v)=>panelPoint(u,.957+v,.009));
  for (const [x,keys] of [[-.503,"1 2 3 4"],[-.202,"NR VS P R"],[.202,"N E S W"],[.503,"1 2 3 4"]]) {
    for (const [i,key] of keys.split(" ").entries()) {
      legend(key,.022,.013,(u,v)=>panelPoint(x+(i-1.5)*.031+u,.94+v,.028));
    }
  }
  for (const [i,pair] of [["POWER","START"],["LIGHTS","CABIN"],["RADIO","AUDIO"],["PANEL","AUX"]].entries()) {
    for (const s of [-1,1]) {
      // Guards sit higher than the remaining keys.
      const t = i===0 ? .094 : .102+.147*i;
      legend(pair[s<0?0:1],.081,.018,(u,v)=>deckPoint(s*.06+u,t-v/.838,.015));
    }
  }
  // Engraved plates above the two outer flight displays use the last row.
  for (const [x,left,right] of [[-.503,"POLYU","HH–01"],[.503,"ALT REF","LAWN"]]) {
    const u = x<0 ? 0 : 512;
    c.fillStyle="#c6c4ba";
    c.textAlign="left";
    c.font="bold 27px Arial, sans-serif";
    c.fillText(left,u+36,466);
    c.textAlign="right";
    c.font="28px Menlo, Consolas, monospace";
    c.fillText(right,u+475,466);
    c.fillRect(u+259,444,2,27);
    quad(u,432,512,48,(a,b)=>panelPoint(x+(a-.5)*.229,1.249+(b-.5)*.024,.020));
  }
  return mount();
}

// The aperture reflected in each display is the same physical side window.
// Trace only as far as the cabin wall, without a cube map or transparent pass.
function displayGlass(material) {
  const daylight = { value:1 };
  material.onBeforeCompile = shader => {
    shader.uniforms.hatchLight = daylight;
    const io = "varying vec3 panelEye, panelPos;\n";
    shader.vertexShader = io + shader.vertexShader.replace("#include <project_vertex>", `
      #include <project_vertex>
      panelEye = -mvPosition.xyz * mat3(modelViewMatrix);
      panelPos = position;
    `);
    shader.fragmentShader = io + "uniform float hatchLight;\n" +
      shader.fragmentShader.replace("#include <opaque_fragment>", `
        vec3 eye = normalize(panelEye);
        vec3 plane = normalize(vec3(0.,.435,1.));
        vec3 ray = reflect(-eye,plane);
        float t = (.99 - sign(ray.x)*panelPos.x) / max(.05,abs(ray.x));
        vec2 hit = panelPos.yz + t*ray.yz;
        float pane = smoothstep(1.24,1.48,hit.x) * (1.-smoothstep(2.02,2.17,hit.x))
          * smoothstep(-2.,-1.62,hit.y) * (1.-smoothstep(.64,.83,hit.y))
          * smoothstep(.025,.14,abs(hit.y+.3));
        float rake = 1.-clamp(dot(eye,plane),0.,1.);
        vec2 local = vec2(fract(3.*vMapUv.x),1.-(1.-vMapUv.y)*${(H+28)/H});
        vec2 edge = .5-abs(local-.5);
        float rim = min(edge.x,edge.y);
        // A soft top reflection of the canopy follows the sightline across
        // the four separate cover plates. The lip shades the LCD beneath it.
        float sweep = ray.y - .31*ray.x;
        float upper = smoothstep(.58,1.,local.y);
        float gloss = .001 + .032*rake*rake + pane*(.018+.05*rake);
        gloss += upper*(.022+.026*smoothstep(.07,.11,sweep));
        gloss += .017*(1.-smoothstep(.002,.012,rim));
        outgoingLight *= local.y<0. ? .88 : (.49+.51*smoothstep(.004,.052,rim))*(1.-.12*upper);
        outgoingLight += vec3(.61,.82,1.)*gloss*hatchLight;
        #include <opaque_fragment>
      `);
  };
  return daylight;
}

export function createInstruments(craft) {
  // The two pilot seats share the same attitude reference. The other two
  // pages carry engine / vertical speed data and heading-up navigation.
  const scale = globalThis.devicePixelRatio>1.25 ? 1.5 : 1.25;
  const {c,quad,mount} = sheet(craft,"Flight displays",W*3*scale,(H+28)*scale);
  for (const [x,page] of [[-.503,0],[-.202,1],[.202,2],[.503,0]]) {
    quad(W*page*scale,0,W*scale,H*scale,(u,v)=>flightDisplayPoint(x,u,v));
  }
  for (const [i,x] of [-.202,.202].entries()) {
    quad(i*W*scale,(H+2)*scale,W*scale,25*scale,
      (u,v)=>panelPoint(x+(u-.5)*.224,1.249+(v-.5)*.022,.020));
  }
  c.scale(scale,scale);
  const screens = mount(), labels = panelLegends(craft);
  const daylight = displayGlass(screens.material);

  function rect(x,y,w,h,color) {
    c.fillStyle = color;
    c.fillRect(x,y,w,h);
  }
  function text(label,x,y,size,color,maxWidth=256) {
    c.font = size>=22 ? "600 "+size+"px Menlo, Consolas, monospace" : "600 "+size+"px Arial, sans-serif";
    c.textAlign = "center";
    c.fillStyle = color;
    c.fillText(label,x,y,maxWidth);
  }
  function arc(x,y,r,a,b,width,color) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    c.arc(x,y,r,a,b);
    c.stroke();
  }
  function triangle(x,y,w,h,color) {
    c.beginPath();
    c.moveTo(x-w/2,y);
    c.lineTo(x+w/2,y);
    c.lineTo(x,y+h);
    c.fillStyle = color;
    c.fill();
  }
  // Batch all ticks of the same weight in one stroke. Angles are measured
  // clockwise from the top of the instrument.
  function ticks(x,y,r,a,step,count,length,width,color) {
    c.beginPath();
    for (let i=0;i<count;i++) {
      const dx=Math.sin(a+i*step), dy=-Math.cos(a+i*step);
      c.moveTo(x+r*dx,y+r*dy);
      c.lineTo(x+(r-length)*dx,y+(r-length)*dy);
    }
    c.lineWidth=width;
    c.strokeStyle=color;
    c.stroke();
  }

  // Fixed pointers over live vertical tapes. Suppress numbers below the
  // launch surface, and keep the units upright as the horizon banks.
  function tape(side,value,unit) {
    const x=128+side*98, inner=x-side*26;
    rect(x-26,4,52,152,"#0c1825cd");
    rect(inner,4,1.5,152,muted);
    for (let n=-7;n<=7;n++) {
      const v=Math.floor(value/2)*2+n*2, y=80+(value-v)*4.6;
      if (v<0 || y<23 || y>150) continue;
      rect(inner,y,(v%10 ? 5 : 10)*side,1.5,pale);
      if (!(v%10) && y>30 && Math.abs(y-80)>24) text(v,x+side*4,y+5,15,pale);
    }
    rect(x-26,4,52,18,"#0e1d28");
    text(unit,x,18,14,cyan);
    rect(x-27,62,54,36,pale);
    rect(x-25,64,50,32,black);
    c.save();
    c.translate(inner,80);
    c.rotate(side*Math.PI/2);
    triangle(0,0,17,9,pale);
    triangle(0,-2,15,8,black);
    c.restore();
    text(value,x,90,28,pale,47);
  }

  const sky = c.createLinearGradient(0,-110,0,0);
  sky.addColorStop(0,"#0c2e65");
  sky.addColorStop(1,"#407fa5");
  const earth = c.createLinearGradient(0,0,0,109);
  earth.addColorStop(0,"#97673f");
  earth.addColorStop(1,"#412e24");
  function attitude(pitch,roll,hdg,speed,alt) {
    c.save();
    c.beginPath();
    c.rect(4,4,248,152);
    c.clip();
    c.translate(128,80);
    c.rotate(roll);
    const horizon=210*pitch;
    c.save();
    c.translate(0,horizon);
    rect(-180,-220,360,220,sky);
    rect(-180,0,360,220,earth);
    c.restore();
    arc(0,0,59,-150*DEG,-30*DEG,1.5,pale);
    ticks(0,0,64,-60*DEG,10*DEG,13,6,2,pale);
    ticks(0,0,70,-60*DEG,30*DEG,5,12,2.5,pale);
    rect(-160,horizon-1,320,2,pale);
    for (let n=-6;n<=6;n++) {
      if (!n) continue;
      const y=horizon+210*n*5*DEG, w=n%2 ? 20 : 48;
      if (y < -38 || y > 65 || Math.abs(y) < 6) continue;
      rect(-w/2,y-1,w,2,pale);
      if (!(n%2) && Math.abs(y)>18+45*Math.abs(Math.tan(roll))) {
        for (const side of [-1,1]) {
          rect(side*23-1,y,2,-Math.sign(n)*5,pale);
          text(Math.abs(5*n),side*38,y+5,14,pale);
        }
      }
    }
    c.restore();
    tape(-1,speed,"KM/H");
    tape(1,alt,"M");
    for (const side of [-1,1]) {
      rect(128+side*40-22,76,44,8,black);
      rect(124+side*22,76,8,14,black);
      rect(128+side*40-20,78,40,4,gold);
      rect(126+side*22,78,4,10,gold);
    }
    rect(122,74,12,12,black);
    rect(124,76,8,8,gold);
    triangle(128,32,13,-10,gold);

    // Heading tape moves continuously through the 359° / 000° transition.
    rect(4,156,248,48,"#101e28");
    rect(4,156,248,1.5,muted);
    for (let n=-13;n<=13;n++) {
      const deg=Math.floor(hdg/2)*2+n*2, x=128+(deg-hdg)*5;
      if (x<6 || x>250) continue;
      rect(x-1,157,2,deg%10 ? 6 : 12,muted);
      if (!(deg%10) && x>16 && x<240 && Math.abs(x-128)>58)
        text(String((deg+360)%360/10).padStart(2,"0"),x,190,17,pale);
    }
    rect(85,161,86,41,muted);
    rect(87,163,82,37,black);
    triangle(128,163,17,-9,gold);
    text(heading(hdg),128,193,30,pale);
  }

  function header(left,right,color=cyan) {
    rect(4,4,248,23,"#15232d");
    rect(4,27,248,1,track);
    text(left,76,22,15,cyan);
    text(right,202,22,15,color,91);
  }

  function systems(rpm,climb,pitch,roll) {
    header("ROTOR   RPM","V/S   M/S");
    const start=-135*DEG, span=270*DEG, needle=start+span*rpm/360;
    const zero=start-Math.PI/2;
    arc(74,103,63,zero,zero+span,5,track);
    if (rpm) arc(74,103,63,zero,needle-Math.PI/2,5,mint);
    ticks(74,103,59,start,span/36,37,5,1.6,muted);
    ticks(74,103,59,start,span/8,9,11,2.5,pale);
    for (let i=0;i<=4;i++) {
      const a=start+span*i/4;
      text(i*90,74+37*Math.sin(a),108-37*Math.cos(a),13,muted);
    }
    c.save();
    c.translate(74,103);
    c.rotate(needle);
    triangle(0,-12,6,-54,pale);
    triangle(0,-69,12,11,gold);
    c.restore();
    rect(41,84,66,36,black);
    text(rpm,74,112,31,mint);
    rect(149,32,1,133,track);

    // Signed digits continue to report rates beyond the end of the bar.
    const rate=Math.round(climb*10)/10;
    text((rate>0?"+":"")+rate.toFixed(1),186,108,26,pale,66);
    const level=60*Math.max(-1,Math.min(1,climb/15));
    rect(238,38,7,120,track);
    rect(238,98-level,7,level,level<0 ? gold : mint);
    for (let i=-6;i<=6;i++) {
      const y=98-i*10;
      rect(i%2 ? 234 : 229,y,i%2 ? 4 : 9,1.5,muted);
      if (!(i%2) && i) text(Math.abs(i)*2.5,214,y+5,13,muted);
    }
    rect(225,96-level,23,4,pale);
    rect(5,168,246,1,track);
    for (const [label,x,value] of [["PIT",27,pitch],["ROL",149,roll]]) {
      const deg=Math.round(value/DEG);
      text(label,x,193,15,cyan);
      text((deg>0?"+":"")+deg+"°",x+54,195,22,pale);
    }
  }

  function compass(hdg,phase,bearing,distance,manual) {
    header("HDG UP",phase,manual ? mint : cyan);
    const angle=hdg*DEG, x=80, y=117;
    arc(x,y,71,0,2*Math.PI,2,track);
    arc(x,y,33,0,2*Math.PI,1.5,track);
    ticks(x,y,71,-angle,5*DEG,72,5,1.4,muted);
    ticks(x,y,71,-angle,10*DEG,36,9,2,pale);
    ticks(x,y,71,-angle,30*DEG,12,14,2.5,pale);
    for (let n=0;n<12;n++) {
      const t=n*30*DEG-angle;
      text(n%3 ? 3*n : "NESW"[n/3],x+46*Math.sin(t),y+5-46*Math.cos(t),
        n%3 ? 13 : 18,n ? pale : gold);
    }
    triangle(x,32,13,12,gold);
    const home=distance>2 && Number.isFinite(bearing);
    if (home) {
      c.save();
      c.translate(x,y);
      c.rotate((bearing-hdg)*DEG);
      rect(-1,-65,2,43,mint);
      rect(-1,22,2,42,mint);
      triangle(0,-59,15,-17,mint);
      c.restore();
    }
    rect(x-1.5,y-17,3,36,gold);
    rect(x-16,y-4,32,3,gold);
    rect(x-8,y+11,16,3,gold);
    rect(159,32,1,168,track);
    for (const [label,value,top] of [["HDG",heading(hdg),47],
      ["HOME",distance+" M",104],["BRG",home ? heading(Math.round(bearing)%360) : "---",161]]) {
      text(label,206,top,15,label==="HDG" ? cyan : mint);
      text(value,206,top+30,28,pale,84);
      if (top<161) rect(164,top+38,84,1,track);
    }
  }

  function annunciators(rpm,climb,phase,manual,inbound) {
    const live=rpm>0;
    const lamps=[
      ["ROTOR",live],["CLIMB",climb>.25],["DESC",climb<-.25],
      ["TOUR",live && !manual && !inbound],["MAN",live && manual && !inbound],[phase==="land" ? "LAND" : "RTH",inbound]
    ];
    for (const [i,[label,lit]] of lamps.entries()) {
      const x=i*W/3;
      rect(x+2,H+2,W/3-4,25,lit ? "#19382f" : "#181d20");
      rect(x+4,H+3,W/3-8,1.5,lit ? "#71927f" : "#3a4144");
      text(label,x+W/6,H+20,15,lit ? "#a7f2bd" : "#687175");
    }
  }

  let next = 0, previous = "", lastPhase, lastNight, lastInbound;
  function update({pitch,roll,rotorSpeed,yaw,phase,speed=0,climb=0,homeDistance=0,homeBearing,manual,night,returning,time=0},height) {
    if (!screens.visible) return;
    const inbound=phase==="return" || phase==="land" || (returning && phase!=="parked");
    // The HUD reads the same sample as the glass, even during a fast turn.
    if (time < next && rotorSpeed>0 && lastPhase===phase && lastNight===night && lastInbound===inbound) return false;
    lastPhase = phase;
    lastNight = night;
    lastInbound = inbound;
    next = time+.06;
    daylight.value=night ? .08 : 1;
    screens.material.color.setScalar(night ? .62 : 1);
    labels.material.color.set(night ? 0xecad69 : 0xced2d6);
    const hdg = (Math.round(-yaw/DEG)%360+360)%360;
    const alt = Math.max(0,Math.round(height)), rpm = Math.round(360*rotorSpeed);
    const kmh = Math.round(Math.abs(speed)*3.6), distance = Math.round(homeDistance);
    const status = !rpm ? "PARK" : phase==="approach" ? "APP" : (phase || "flight").toUpperCase();
    const signature = [hdg,alt,rpm,kmh,Math.round(climb*10),Math.round(homeBearing),distance,
      Math.round(pitch*200),Math.round(roll*200),status,manual,inbound].join();
    if (signature===previous) return;
    previous = signature;
    rect(0,0,W*3,H+28,black);
    annunciators(rpm,climb,phase,manual,inbound);
    attitude(pitch,roll,hdg,kmh,alt);
    c.save();
    c.translate(W,0);
    systems(rpm,climb,pitch,roll);
    c.translate(W,0);
    compass(hdg,status,homeBearing,distance,manual);
    c.restore();
    screens.material.map.needsUpdate = true;
  }
  return {
    update,
    set visible(value) { screens.visible = labels.visible = value; next = 0; },
    dispose() {
      for (const mesh of [screens,labels]) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        mesh.material.map.dispose();
        mesh.material.dispose();
      }
    }
  };
}
