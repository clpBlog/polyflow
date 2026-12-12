import * as THREE from "three";

// A shared pair of displays, mirrored in layout for the two front seats.
// All four faces use a single unlit atlas so exposure follows the displays.
export function createInstruments(craft) {
  const panel = document.createElement("canvas");
  panel.width = 512;
  panel.height = 208;
  const c = panel.getContext("2d", {alpha:false});
  const map = new THREE.CanvasTexture(panel);
  map.colorSpace = THREE.SRGBColorSpace;
  const pos = [], uv = [], idx = [];
  for (const side of [-1,1]) for (const primary of [true,false]) {
    const x = side*(primary ? .503 : .202), u = primary ? 0 : .5;
    const i = pos.length/3;
    for (const [a,b] of [[0,0],[1,0],[0,1],[1,1]]) {
      const y = 1.012+.188*b;
      pos.push(x+(a-.5)*.25,y,-2.012-.435*(y-.809));
      uv.push(u+.002+.496*a,.004+.992*b);
    }
    idx.push(i,i+1,i+2,i+1,i+3,i+2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(idx);
  const screens = new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map,toneMapped:false}));
  screens.name = "Flight displays";
  craft.add(screens);
  const pale = "#c3dadd", cyan = "#65caca", gold = "#eaae54", mint = "#74d9a5";
  function rect(x,y,w,h,color) {
    c.fillStyle = color;
    c.fillRect(x,y,w,h);
  }
  function text(label,x,y,size,color) {
    c.font = "bold "+size+"px monospace";
    c.textAlign = "center";
    c.fillStyle = color;
    c.fillText(label,x,y);
  }
  function arc(x,y,r,a,b,width,color) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    c.arc(x,y,r,a,b);
    c.stroke();
  }
  let next = 0, previous = "";
  function update({pitch,roll,rotorSpeed,yaw},height) {
    const now = performance.now();
    if (now < next && rotorSpeed > 0) return;
    next = now+80;
    const hdg = (Math.round(-yaw*180/Math.PI)%360+360)%360;
    const alt = Math.max(0,Math.round(height)), rpm = Math.round(360*rotorSpeed);
    const signature = [hdg,alt,rpm,Math.round(pitch*200),Math.round(roll*200)].join();
    if (signature===previous) return;
    previous = signature;
    rect(0,0,512,208,"#07131d");
    // Attitude ladder moves behind a fixed, amber reference.
    c.save();
    c.beginPath();
    c.rect(7,7,242,148);
    c.clip();
    c.translate(128,81);
    c.rotate(roll);
    c.translate(0,165*pitch);
    rect(-160,-160,320,160,"#295e84");
    rect(-160,0,320,160,"#7c4a32");
    rect(-160,-2,320,4,pale);
    for (let i=-6;i<=6;i++) {
      const w = i%2 ? 20 : 46;
      if (i) rect(-w/2,15*i-1,w,2,pale);
    }
    c.restore();
    for (const s of [-1,1]) {
      rect(128+s*55-26,79,52,5,gold);
      rect(126+s*29,79,5,13,gold);
    }
    rect(124,77,8,8,gold);
    for (let i=-12;i<=12;i++) {
      const x = 128+11*i-1.1*(hdg%10);
      if (x<70 || x>186) rect(x,164,2,i%3 ? 8 : 17,cyan);
    }
    text(String(hdg).padStart(3,"0")+"°",128,194,34,pale);
    // Actual rotor speed follows the four-bladed main shaft (six rev/s).
    const a = .77*Math.PI, span = 1.46*Math.PI;
    arc(327,98,55,a,a+span,9,"#304453");
    if (rpm) arc(327,98,55,a,a+span*rotorSpeed,9,mint);
    for (let i=0;i<=12;i++) {
      const t = a+span*i/12;
      arc(327,98,43,t-.024,t+.024,i%3 ? 5 : 11,pale);
    }
    text(rpm,327,111,34,mint);
    text("RPM",327,159,21,cyan);
    rect(397,24,2,157,"#344957");
    text("ALT",451,62,21,cyan);
    text(alt,451,112,44,pale);
    text("M",451,144,20,cyan);
    rect(409,164,83,6,"#304453");
    rect(409,164,83*Math.min(1,alt/150),6,gold);
    map.needsUpdate = true;
  }
  return {update, dispose() {
    screens.removeFromParent();
    geo.dispose();
    screens.material.dispose();
    map.dispose();
  }};
}
