// HH-01, a civilian sightseeing helicopter. All measurements are in metres.
// Origin at ground level under the rotor mast. Nose -Z, tail +Z, up +Y.
import * as THREE from "three";

const TAU = Math.PI * 2, RAD = Math.PI / 180;
const { lerp, smoothstep } = THREE.MathUtils;
const ivory = 0xddcfc0, orange = 0xf0440b, scarlet = 0xc62e09;
const ink = 0x131314, steel = 0x7e7870, chrome = 0xd1cbc0;
const vec = p => new THREE.Vector3(...p);

// Batch by surface finish and moving part. The many panels, seams, tubes and
// fixtures share indexed meshes. No texture loads or canvas.
class Batch {
  positions = [];
  colors = [];
  indices = [];
  color = new THREE.Color();
  point(x, y, z, color) {
    this.positions.push(x, y, z);
    if (color !== undefined) this.color.set(color);
    this.colors.push(this.color.r, this.color.g, this.color.b);
  }
  patch(color, cols, rows, at) {
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const k = this.positions.length / 3;
        this.point(...at(i / cols, j / rows), color);
        if (i && j) this.indices.push(k - cols - 2, k - cols - 1, k, k - cols - 2, k, k - 1);
      }
    }
  }
  add(color, shape, x = 0, y = 0, z = 0) {
    const first = this.positions.length / 3, coords = shape.attributes.position.array;
    for (let i = 0; i < coords.length; i += 3) this.point(coords[i] + x, coords[i + 1] + y, coords[i + 2] + z, color);
    for (const index of shape.index.array) this.indices.push(first + index);
    shape.dispose();
  }
  oval(color, x, y, z, w, h, l) {
    this.add(color, new THREE.SphereGeometry(1, 9, 6).scale(w, h, l), x, y, z);
  }
  tube(color, radius, points, segments = 6) {
    const path = new THREE.CatmullRomCurve3(points.map(vec));
    this.add(color, new THREE.TubeGeometry(path, segments, radius, radius < .024 ? 3 : radius < .04 ? 4 : 6, false));
  }
  rod(color, radius, a, b, endRadius = radius) {
    const start = vec(a), end = vec(b), axis = end.clone().sub(start);
    const tube = new THREE.CylinderGeometry(endRadius, radius, axis.length(), radius < .04 ? 4 : radius < .11 ? 6 : 10, 1, radius < .1);
    tube.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize()));
    this.add(color, tube, ...start.lerp(end, .5).toArray());
  }
  // Keep the sliding panel contiguous in each existing material batch. A
  // translation changes positions only, so the original normals still fit.
  addDoor(panel) {
    this.doorStart = this.positions.length;
    this.doorCount = panel.positions.length;
    this.positions.push(...panel.positions);
    this.colors.push(...panel.colors);
    for (const i of panel.indices) this.indices.push(i + this.doorStart/3);
  }
  doorMotion({geometry}) {
    const {doorStart:start,doorCount:count} = this;
    const attr = geometry.attributes.position, rest = attr.array.slice(start,start+count);
    return (x,z) => {
      for (let i=0; i<count; i+=3) {
        attr.array[start+i] = rest[i] + x;
        attr.array[start+i+2] = rest[i+2] + z;
      }
      attr.clearUpdateRanges();
      attr.addUpdateRange(start,count);
      attr.needsUpdate = true;
      geometry.boundingBox = geometry.boundingSphere = null;
    };
  }
  mesh(name, material) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geo.setIndex(this.indices);
    geo.computeVertexNormals();
    material.vertexColors = true;
    material.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    return mesh;
  }
}


// The canopy and the cabin share these sections. A section describes
// [z, half width, keel, roof]. The rounded nose grades into flatter doors.
const body = [
  [-3.38,.001,1.186,1.188],[-3.35,.228,1.017,1.368],[-3.23,.485,.821,1.586],
  [-3.01,.701,.688,1.826],[-2.71,.848,.612,2.054],[-2.30,.962,.573,2.279],
  [-1.69,1.044,.549,2.484],[-1.12,1.069,.541,2.562],[-.46,1.08,.534,2.584],
  [.58,1.06,.55,2.555],[1.07,.989,.614,2.50],[1.62,.856,.814,2.408],
  [2.18,.646,1.249,2.339],[2.58,.444,1.653,2.306],[3.15,.30,1.763,2.304],
  [3.75,.264,1.815,2.289],[5.71,.178,1.90,2.239],[6.01,.161,1.921,2.225]
];
function section(z) {
  let i = 1;
  while (i < body.length - 1 && z > body[i][0]) i++;
  const a = body[Math.max(i - 2, 0)], b = body[i - 1], c = body[i], d = body[Math.min(i + 1, body.length - 1)];
  const step = c[0] - b[0], t = (z - b[0]) / step;
  function sample(k) {
    const m0 = step * (c[k] - a[k]) / (c[0] - a[0]), m1 = step * (d[k] - b[k]) / (d[0] - b[0]);
    return lerp(b[k], c[k], t * t * (3 - 2 * t)) + t * (1 - t) * ((1 - t) * m0 - t * m1);
  }
  return [sample(1), sample(2), sample(3), 1 - .245 * smoothstep(z,-3.29,-1.08) * (1-smoothstep(z,1,2.65))];
}

function skin(z, degrees, gap = 0) {
  const [width, bottom, top, power] = section(z);
  const rounded = v => Math.sign(v) * Math.abs(v) ** power;
  return [(width + gap) * rounded(Math.sin(degrees * RAD)),
    (bottom + top) / 2 + ((top - bottom) / 2 + gap) * rounded(Math.cos(degrees * RAD)), z];
}

function cabin(shell, glass, metal, side) {
  const at = (z, a, gap) => skin(z, side * a, gap);
  const sliding = side < 0;
  const door = sliding ? new Batch() : shell;
  const pane = sliding ? new Batch() : glass;
  const trim = sliding ? new Batch() : metal;
  const front = a => lerp(-.21,-.325,smoothstep(a,45,105));
  const rear = a => front(a) + 1.135;
  const join = a => -1.015 - 1.35 * smoothstep(a, 22, 132) - .25 * smoothstep(a, 120, 178);
  const along = (count, fn) => Array.from({length:count+1}, (_,i) => fn(i / count));
  // A continuous bubble windshield, including the chin under the pilots' feet.
  // Bias the sampling towards the nose so reflections sweep around the tip.
  const wind = (u,v,gap=0) => {
    const a = 180*v;
    return at(lerp(-3.38, join(a), u*u),a,gap);
  };
  glass.patch(0x151a1f, 19, 24, wind);
  shell.tube(ink,.039,along(26, v=>wind(1,v)),26);
  shell.tube(ink,.016,along(12,u=>wind(u,.535,.007)),12);
  shell.tube(ink,.012,along(13,u=>wind(.19+.69*u,.532-u*.026,.016)),13);
  // The openings between the door posts really are transparent. Keeping the
  // seats and the instrument coaming behind them gives parallax on a fly-by.
  const inset = v => .095 * (1 - smoothstep(Math.min(v,1-v),0,.135)) ** 2;
  const posts = [
    a => join(a),
    (a,v) => join(a) + .14 + inset(v),
    (a,v) => -.28 - .105*v - inset(v),
    front,
    (a,v) => -.145 - .1*v + inset(v),
    (a,v) => .812 - .09*v - inset(v),
    rear,
    () => 1.64
  ];
  for (let i=0; i<posts.length-1; ++i) {
    const window = i===1 || i===4;
    const panel = i>=3 && i<=5 ? door : shell;
    const point = (u,v,offset=0) => {
      const a = lerp(51,105,v);
      return at(lerp(posts[i](a,v),posts[i+1](a,v),u),a,offset);
    };
    const finish = window ? 0x141519 : i === 0 ? 0x242424 : ivory;
    const surface = window ? (i===4 ? pane : glass) : panel;
    surface.patch(finish,window ? 7 : i>=2 && i<=5 ? 1 : 3,10,point);
    if (!window) {
      if (i>=2) panel.patch(0x352e29,1,10,(u,v)=>point(u,v,-.042));
      continue;
    }
    for (const edge of [0,1]) {
      panel.tube(ink,.04,along(10,v=>point(edge,v)),10);
      panel.tube(ink,.041,along(7,u=>point(u,edge)),7);
    }
    if (i===4) {
      panel.tube(ink,.019,along(8,v=>point(.56,v)),8);
      trim.tube(steel,.011,along(8,u=>point(u,.52,.007)),8);
    }
  }
  // Split the skin at the door rails instead of covering a solid fuselage
  // with an animated window. The sill and header stay on the airframe.
  for (const [a,b,n,moving] of [[0,45,6,false],[45,51,1,true],[105,131,4,true],[131,180,6,false]]) {
    for (const [left,right,cols,batch] of [[join,front,10,shell],[front,rear,6,moving ? door : shell],[rear,()=>1.64,5,shell]]) {
      batch.patch(ivory,cols,n,(u,v)=>{
        const angle = lerp(a,b,v);
        return at(lerp(left(angle),right(angle),u),angle);
      });
      if (moving) {
        // Upholstered lining wraps under the clear glazing, including
        // both moving corners. Keep the exterior paint out of the cabin.
        batch.patch(a===45 ? 0x413932 : 0x312b25,Math.ceil(cols/2),a===45 ? 2 : 4,(u,v)=>{
          const angle = lerp(a===45 ? 39 : a,b,v);
          return at(lerp(left(angle),right(angle),u),angle,-.045);
        });
      }
    }
  }
  shell.patch(ivory,23,20,(u,v)=>at(1.64 + 4.37*u*(.46+.54*u),180*v));
  // Rear quarter light and its seal. A dark blind behind the small port.
  const quarter = (u,v) => at(1.015 - .08*v + u*.33 + (1-2*u)*inset(v),lerp(60+u*3,97-6*u,v),.015);
  shell.patch(ink,4,8,quarter);
  glass.patch(0x19222a,4,8,(u,v)=>{const p=quarter(u,v);p[0]+=side*.012;return p;});
  for (const e of [0,1]) {
    shell.tube(ink,.018,along(8,v=>quarter(e,v)),8);
    shell.tube(ink,.018,along(3,u=>quarter(u,e)),3);
  }
  // Painted taper on the lower doors and cowl. Its two slashes converge
  // into a single stripe beneath the tail boom.
  function stripe(color, z0, z1, rails, n=26) {
    shell.patch(color,n,5,(u,v)=>{
      const z=lerp(z0,z1,u), [a,b]=rails(u,z);
      return at(z,lerp(a,b,v),.022);
    });
  }
  const ribbon = (u,z)=>{
    const [,bottom,top,power]=section(z);
    const y = .841 + .19*(z+.78) + .587*smoothstep(z,.53,3.02);
    const t = (2*y - top - bottom)/(top-bottom);
    const a = Math.acos(Math.sign(t)*Math.abs(t)**(1/power))/RAD;
    return [a, a+39*u-11*smoothstep(z,1.8,2.7)];
  };
  // The diagonal sash crosses the bottom seal. Its lower half stays on
  // the belly; everything above the seal travels with the door.
  const band = (z0,z1,n,batch,lo,hi) => batch.patch(orange,n,3,(u,v)=>{
    const z = lerp(z0,z1,u), [a,b] = ribbon((z+.78)/3.48,z);
    return at(z,lerp(THREE.MathUtils.clamp(a,lo,hi),THREE.MathUtils.clamp(b,lo,hi),v),.022);
  });
  band(-.78,-.325,4,shell,0,180);
  band(-.325,.81,9,door,0,131);
  band(-.325,.81,9,shell,131,180);
  band(.81,2.70,16,shell,0,180);
  stripe(scarlet,-.56,2.7,(u,z)=>{
    const a=141-21*u-9*smoothstep(z,1.25,2.75);
    return [a,Math.min(180,a+u*158)];
  });
  const [upper,lower] = ribbon(1,2.7);
  stripe(orange,2.7,5.95,u=>[lerp(upper,82,u),lerp(lower,102,u)],15);
  stripe(scarlet,2.7,3.65,u=>[lerp(lower,102,u),180-u*78],8);
  // Door cuts, flush latches, track covers and the light catching their lips.
  const seam = (pts,color=0x877e76,r=.007,n=16) =>
    shell.tube(color,r,pts.map(([z,a])=>at(z,a,.027)),n);
  seam([[-2.19,108],[-2.14,126],[-1.94,131],[-.62,131],[-.485,126],[-.325,106]],0x5c534d,.007,20);
  seam([[-.21,45],[-.89,45],[-1.04,46]],0x877e76,.007,6);
  for (const edge of [front,rear]) {
    door.tube(0x534239,.009,along(13,v=>{const a=45+86*v;return at(edge(a),a,.028);}),13);
    if (sliding) {
      shell.patch(0x272524,14,1,(u,v)=>{const a=45+86*u;return at(edge(a),a,-.066*v);});
      door.patch(0x342e2a,14,1,(u,v)=>{const a=45+86*u;return at(edge(a)+(edge===front ? .006 : -.006),a,-.045*v);});
    }
  }
  for (const a of [45,131]) {
    door.tube(0x534239,.009,along(6,u=>at(lerp(front(a),rear(a),u),a,.028)),6);
    if (sliding) {
      shell.patch(0x282522,6,1,(u,v)=>at(lerp(front(a),rear(a),u),a,-.075*v));
      door.patch(0x352e29,6,1,(u,v)=>at(lerp(front(a),rear(a),u),a+(a===45 ? .3 : -.3),-.045*v));
    }
  }
  door.tube(0x201e1d,.035,along(5,u=>at(lerp(-.22,.71,u),109,-.055)),5);
  trim.tube(0x92877d,.019,[at(.36,114,-.045),at(.395,114,-.097),at(.569,114,-.097),at(.605,114,-.045)],5);
  seam([[.97,46],[1.29,48],[1.52,57],[1.55,83],[1.51,120]]);
  seam([[1.6,62],[1.88,66],[2.22,69],[2.58,68]],0x716358,.008,10);
  for (const [z,a] of [[-.61,110],[.59,110],[1.62,68]]) {
    (z===.59 ? door : shell).tube(ink,.022,[at(z-.072,a,.021),at(z+.072,a,.021)],1);
    (z===.59 ? trim : metal).tube(chrome,.012,[at(z-.058,a-.7,.039),at(z+.055,a-.7,.039)],1);
  }
  for (const [z,a] of [[-.19,49],[.88,57],[.78,103],[-1.81,92],[1.51,65],[1.51,86],[1.44,101]]) {
    const p=at(z,a,.026);
    (z>front(a) && z<rear(a) ? trim : metal).rod(steel,.014,p,[p[0]+side*.012,p[1],p[2]]);
  }
  if (sliding) {
    shell.addDoor(door);
    glass.addDoor(pane);
    metal.addDoor(trim);
  }
}

function interior(shell,metal,side) {
  // Recessed seats, head rests, webbing and a padded dashboard.
  const x=side*.465;
  for(const z of [-.74,.49]) {
    if (side<0 && z<0) {
      // Low forward seat on the sightseeing side leaves the passenger's
      // view through the windscreen unobstructed.
      shell.oval(0x211d19,x,1.136,z,.369,.302,.114);
      shell.oval(0x44392f,x,1.383,z+.03,.267,.09,.104);
      continue;
    }
    shell.oval(0x211d19,x,1.315,z,.365,.514,.127);
    shell.oval(0x342d27,x,1.87,z+.048,.23,.157,.119);
    shell.rod(0x332e2a,.038,[x,1.7,z],[x,1.84,z+.04]);
    shell.tube(0x70553d,.024,[[x+side*.166,1.68,z-.05],[x,1.48,z-.121],[x-side*.175,1.18,z-.112]]);
  }
  shell.rod(ink,.143,[0,1.19,-2.34],[.705*side,1.19,-2.34]);
  shell.rod(ink,.036,[x,.83,-1.57],[x,1.24,-1.72]);
  metal.rod(steel,.021,[x,1.25,-1.72],[x,1.29,-1.58]);
  shell.patch(0x211f1d,1,1,(u,v)=>[side*u*.83,.812,lerp(-2.65,.94,v)]);
  // Low-glare headlining and a single open cabin. The roof covers the
  // engine bay, with no opaque divider between the passenger and pilot.
  shell.patch(0x36302c,5,4,(u,v)=>[side*u*.85,2.302-.056*u*u,lerp(-1.20-.20*u,.96,v)]);
  shell.tube(0x514a44,.025,[[side*.717,2.237,-1.29],[side*.743,2.237,.83]],1);
  shell.patch(0x2a2521,1,5,(u,v)=>[side*u*(.752+.239*Math.sin(Math.PI*v)),lerp(.78,2.32,v),.925]);
  shell.patch(0x191a1b,1,1,(u,v)=>[side*u*.699,lerp(.809,1.315,v),-2.04-.22*v]);
  shell.patch(0x201f1e,1,1,(u,v)=>[side*.698,lerp(.809,1.315,v),lerp(-2.49,-2.04-.22*v,u)]);
  // Recessed flight displays and scales under the brow. Use the trim
  // and cabin finishes so they don't pulse with the exterior beacon.
  const screen = (x,y,w,h,color,batch=shell,depth=.017) =>
    batch.patch(color,1,1,(u,v)=>[side*(x+u*w),y+v*h,-2.04-.435*(y+v*h-.809)+depth]);
  for (const offset of [.07,.371]) {
    screen(offset,1.005,.264,.202,0x383634,shell,.005);
    screen(offset+.007,1.012,.25,.188,0x080e12,shell,.009);
    if (offset<.2) {
      screen(offset+.055,1.109,.154,.067,0x275377);
      screen(offset+.055,1.045,.154,.064,0x643d23);
      screen(offset+.043,1.107,.178,.005,0xadd6da,shell,.02);
      for (let i=0;i<5;i++) screen(offset+.112,1.059+.023*i,.04,.004,0x96cfde,shell,.02);
    } else {
      for (let i=0;i<3;i++) shell.patch(0x72acb1,16,1,(u,v)=>{
        const a=lerp(-2.25,2.25,u), r=.027+v*.006, y=1.123+r*Math.cos(a);
        return [side*(offset+.057+.075*i+r*Math.sin(a)),y,-2.02-.435*(y-.809)];
      });
      for (let i=0;i<3;i++) screen(offset+.034+.075*i,1.056,.043,.01,i===1 ? 0xd59146 : 0x55999e);
    }
    for (let i=0;i<6;i++) screen(offset+.022+i*.039,1.219,.021,.009,0xb6a584,metal);
  }
}

function skids(shell,metal,s) {
  const rail = (z,y) => [s*1.135,y,z];
  metal.tube(0x74695a,.046,[[-2.48,.289],[-2.25,.127],[-2.03,.055],[-1.72,.046],[-1.38,.046],[1.02,.046],[1.36,.046],[1.51,.05]]
    .map(([z,y])=>rail(z,y)),19);
  for(const z of [-1.47,.75]) {
    metal.tube(0xa39785,.046,[[s*.31,.716,z-.17],[s*.69,.597,z-.145],[s*.918,.444,z-.09],rail(z,.061)],8);
    metal.rod(steel,.057,rail(z-.106,.061),rail(z+.113,.061));
    shell.rod(ink,.046,rail(z-.194,.048),rail(z-.115,.048));
    shell.rod(ink,.065,[s*.52,.585,z-.15],[s*.685,.601,z-.15]);
  }
  shell.rod(ink,.046,rail(-2.02,.054),rail(-1.7,.046));
}

// A flat tapered airfoil, with independently painted sections along its span.
function foil(batch, profile, point) {
  for (let i = 1; i < profile.length; i++) {
    const [along, lead, trail, color] = profile[i];
    const [start, l0, t0] = profile[i - 1];
    for (const face of [-1,1]) {
      batch.patch(color, 1, 1, (u,v) => point(lerp(start,along,u), lerp(lerp(l0,lead,u), lerp(t0,trail,u),v), face));
    }
    for (const edge of [0,1]) {
      batch.patch(color, 1, 1, (u,v) => point(lerp(start,along,u), edge ? lerp(t0,trail,u) : lerp(l0,lead,u), v*2-1));
    }
    if (i === profile.length - 1) batch.patch(color, 1, 1, (u,v) => point(along, lerp(lead,trail,u), v*2-1));
  }
}


function airframe(shell, glass, metal, lights) {
  // Two faired turbine housings. Hide the roots in the roof, leaving a
  // shallow saddle behind the mast and the angled exhausts visible aft.
  for (const s of [-1,1]) {
    const first = glass.indices.length;
    cabin(shell, glass, metal, s);
    // The port side is mirrored. Keep the transparent outer faces in the
    // same pass so the opposite window never draws over a near reflection.
    if (s < 0) {
      const indices = glass.indices;
      for (let i = first; i < indices.length; i += 3) {
        [indices[i+1], indices[i+2]] = [indices[i+2], indices[i+1]];
      }
    }
    interior(shell,metal,s);
    skids(shell,metal,s);
    const pod = (u,v,h=0) => {
      const t=lerp(-Math.PI/2,Math.PI/2,u), a=TAU*v;
      const r=Math.cos(t)**.81;
      return [s*(.333+(.487+h)*r*Math.sin(a)),Math.max(2.34,2.43+(.506+h)*r*Math.cos(a)-.052*Math.sin(t)),.52+1.276*Math.sin(t)];
    };
    shell.patch(ivory,14,12,pod);
    shell.patch(ink,6,6,(u,v)=>pod(.14+u*.126,.033+.164*v,.023));
    for (let i=0;i<4;i++){
      const t=.055+.037*i;
      metal.tube(steel,.009,[.14,.18,.22,.26].map(u=>pod(u,t,.032)),4);
    }
    for (const u of [.4,.623]) shell.tube(0x594d44,.007,
      Array.from({length:10},(_,i)=>pod(u,.035*i,.008)),10);
    metal.rod(0x726559,.196,[s*.51,2.62,1.24],[s*.834,2.552,1.565],.168);
    shell.rod(0x100e0c,.146,[s*.834,2.552,1.565],[s*.847,2.549,1.578],.135);
    metal.rod(chrome,.012,[s*.35,2.35,1.84],[s*.141,2.338,2.39]);
    // Low, swept horizontal stabilizers.
    foil(shell, [[.115,4.59,5.39],[1.07,4.95,5.42,ivory],[1.28,5.037,5.41,orange]],
      (x,z,t)=>[s*x,2.045+.045*x+t*.034,z]);
    lights.oval(s>0 ? 0x57f2aa : 0xff3623,s*1.275,2.11,5.118,.034,.034,.062);
  }
  const spine = Array.from({length:20},(_,i)=>(i/19)**2);
  shell.tube(ink,.025,spine.map(x=>skin(-3.38+2.365*x,0)),18);
  shell.tube(ink,.022,spine.map(x=>skin(-3.38+.765*x,180)),10);
  metal.tube(0x3b3836,.016,[[-.15,.671,-2.32],[-.15,.465,-2.33],[-.15,.481,-2.11]]);
  shell.rod(ink,.081,[0,.614,-2.08],[0,.491,-2.08],.064);
  lights.rod(0xffdfae,.048,[0,.502,-2.108],[0,.50,-2.158]);
  for(const z of [2.91,4.32,5.39]) {
    shell.tube(0x5c5148,.009,Array.from({length:21},(_,i)=>skin(z,i*18,.004)),20);
  }
  metal.rod(chrome,.015,[0,2.29,3.14],[0,2.431,3.247]);
  shell.rod(ink,.019,[0,2.421,3.217],[0,2.425,3.411]);
  for(const [y,h,r,c] of [[2.76,.222,.32,ink],[2.98,.083,.23,steel],[3.063,.22,.108,chrome],[3.16,.076,.249,ink],[3.21,.033,.251,steel],[3.26,.112,.159,steel]]) {
    metal.rod(c,r,[0,y,0],[0,y+h,0]);
  }
  addTail(shell,lights);
}

// Recessed transverse fan with a rolled lip, dark bore and swept fin.
// The fin roots follow the outside of the duct, keeping the opening clear.
const fanY = 2.07, fanZ = 6.30;
function addTail(shell, lights) {
  const lip = [[-.148,.497],[-.175,.524,0xa5a198],[-.169,.56,0xeee6da],
    [-.122,.658,ivory],[-.062,.69,ivory],[.062,.69,ivory],[.122,.658,ivory],
    [.169,.56,ivory],[.175,.524,0xeee6da],[.148,.497,0xa5a198],[-.148,.497,0x484744]];
  for (let i = 1; i < lip.length; i++) {
    const [x0,r0] = lip[i-1], [x1,r1,color] = lip[i];
    shell.patch(color, 26, 1, (u,v) => {
      const a = u*TAU, r = lerp(r0,r1,v);
      return [lerp(x0,x1,v), fanY+r*Math.cos(a), fanZ+r*Math.sin(a)];
    });
  }
  for (const s of [-1,1]) {
    for (const up of [true,false]) {
      const edge = (u,v) => {
        const a = lerp(-1.40,.95,u);
        const y = fanY + (up ? 1 : -1) * .636*Math.cos(a);
        const z = fanZ + .636*Math.sin(a);
        const tipY = up ? 3.83-.035*u : 1.08+.022*u;
        const tipZ = up ? 6.38+.55*u : 6.03+.56*u;
        const x = lerp(.117,.043,v) * Math.sin(Math.PI*u)**.44;
        return [s*x, lerp(y,tipY,v), lerp(z,tipZ,v)];
      };
      const rows = up ? [[0],[.86,ivory],[.875,0xb1a79b],[1,ivory]] :
        [[0],[.59,ivory],[.62,scarlet],[1,orange]];
      for (let j = 1; j < rows.length; j++) {
        const [end,paint] = rows[j], start = rows[j-1][0];
        shell.patch(up ? orange : scarlet, 3, 1, (u,v) => edge(.21*u,lerp(start,end,v)));
        shell.patch(paint, 6, 1, (u,v) => edge(.21+.79*u,lerp(start,end,v)));
      }
    }
    // The fairing carries the fan bearings, clear of the moving blades.
    shell.rod(orange,.082,[s*.121,fanY,5.57],[s*.117,fanY,fanZ],.043);
    shell.rod(steel,.071,[s*.114,fanY,fanZ],[s*.165,fanY,fanZ],.053);
    shell.rod(chrome,.048,[s*.165,fanY,fanZ],[s*.20,fanY,fanZ],.017);
    for (const a of [.62,2.28]) {
      shell.rod(0x625d55,.015,[s*.065,fanY,fanZ],
        [s*.086,fanY+.514*Math.cos(a),fanZ+.514*Math.sin(a)]);
    }
  }
  lights.rod(0xff4722,.036,[0,3.82,6.51],[0,3.89,6.51],.03);
}

// Integrate the apparent sweep of each blade over a short exposure. The
// centre of each smear follows the actual blade, fading at both edges.
function rotorSweep(radius, count, tail) {
  const positions = [], colors = [], indices = [], tint = new THREE.Color();
  const rings = tail ? [[.14,ink,0],[.23,steel,.5],[.84,steel,.37],[1,chrome,.18]] :
    [[.096,ink,0],[.17,0xc7b8a2,.56],[.25,0xff8c49,.74],[.38,0xffead7,.74],
      [.72,0xfff0e8,.47],[.84,0xeddcdb,.42],[.92,0xe78b54,.27],[1,0xff9550,0]];
  const slices = tail ? 5 : 10;
  for (let blade = 0; blade < count; blade++) {
    for (let j = 0; j <= slices; j++) {
      const t = 2*j/slices-1;
      for (const [i,[r,color,alpha]] of rings.entries()) {
        const angle = TAU*blade/count + t*(tail ? .38 : .22+.022/r);
        const k = positions.length/3, stride = rings.length;
        positions.push(radius*r*Math.cos(angle), tail ? 0 : radius*r*r*.006, radius*r*Math.sin(angle));
        tint.set(color);
        colors.push(tint.r,tint.g,tint.b,alpha*(1-t*t)**2.5);
        if (i && j) indices.push(k-stride-1,k-stride,k,k-stride-1,k,k-1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors,4));
  geometry.setIndex(indices);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    transparent:true, side:THREE.DoubleSide, vertexColors:true, depthWrite:false, forceSinglePass:true
  }));
}

function createRotor(tail) {
  const hub = new Batch(), blades = new Batch();
  const count = tail ? 9 : 4, radius = tail ? .478 : 5;
  if (tail) {
    hub.rod(0x766d64,.089,[0,-.089,0],[0,.089,0]);
  } else {
    // A shallow spun cap sits on top of the four pitch links.
    hub.rod(0x534d48,.175,[0,-.12,0],[0,.032,0]);
    hub.rod(ink,.35,[0,.017,0],[0,.052,0],.37);
    hub.rod(0xc9c2b9,.37,[0,.052,0],[0,.124,0],.18);
    hub.rod(0xf3e8d9,.18,[0,.124,0],[0,.139,0],.069);
  }
  for (let i = 0; i < count; i++) {
    const angle = i*TAU/count, c = Math.cos(angle), s = Math.sin(angle);
    const local = (x,z,y) => [(c*x-s*z)*radius, y*radius, (s*x+c*z)*radius];
    if (!tail) {
      hub.rod(0x948676,.052,local(.02,0,0),local(.163,0,0),.029);
      hub.rod(0x393532,.048,local(.068,0,0),local(.126,0,0),.061);
      hub.rod(chrome,.019,local(.025,.015,-.052),local(.061,.015,0));
      hub.rod(0x9c8d78,.015,local(.035,-.014,-.042),local(.11,-.007,-.004));
    }
    const profile = tail ? [[.15,-.065,.06],[.62,-.08,.078,0x45484b],[1,-.019,.141,0x737572]] :
      [[.12,-.009,.009],[.2,-.023,.024,0x736d65],[.82,-.023,.026,0x444448],
        [.88,-.023,.026,0xd8d2cb],[.96,-.02,.033,0xb75028],[1,-.008,.043,0x464444]];
    foil(blades, profile, (x,z,t) => local(x,z,tail ? t*.005+z*.31 : t*.002+z*.1+x*x*.006));
  }
  const rotor = hub.mesh(tail ? "Tail rotor" : "Main rotor", new THREE.MeshPhongMaterial());
  const bladeMesh = blades.mesh("Blades", new THREE.MeshPhongMaterial({transparent:true, forceSinglePass:true}));
  const sweep = rotorSweep(radius, count, tail);
  sweep.name = "Blade trails";
  rotor.add(bladeMesh,sweep);
  if (tail) {
    rotor.rotation.z = -Math.PI/2;
    rotor.position.set(0,fanY,fanZ);
  } else {
    rotor.position.y = 3.43;
    rotor.rotation.y = .19;
  }
  const spinAxis = new THREE.Vector3(0,1,0);
  return { rotor, advance(dt,speed) {
    rotor.rotateOnAxis(spinAxis,dt*speed*TAU*(tail ? 28 : 6));
    const blur = smoothstep(speed,tail ? .08 : .22, tail ? .64 : 1);
    sweep.visible = blur > 0;
    sweep.material.opacity = blur;
    bladeMesh.material.opacity = 1-blur*(tail ? .86 : .955);
    bladeMesh.material.depthWrite = blur < .1;
  }};
}

// Preserve narrow highlights beyond the resolution of the shared diffuse sky
// probe. The city at the horizon rolls across the curved windshield as the
// camera moves. The overcast and night views keep only the campus reflections.
function canopyMaterial() {
  const material = new THREE.MeshPhysicalMaterial({
    roughness:.085, metalness:.1, ior:1.54, clearcoat:.3, clearcoatRoughness:.09,
    transparent:true, opacity:.78, depthWrite:false
  });
  const sun = { value:1 };
  material.userData.sun = sun;
  material.onBeforeCompile = shader => {
    shader.uniforms.canopySun = sun;
    shader.fragmentShader = `
      uniform float canopySun;
      float variation(float v) { return fract(sin(v * 37.545 + 3.4) * 431.384); }
      vec3 highlights(vec3 ray) {
        float x = atan(ray.x,ray.z) * 16.;
        float h = ray.y;
        float n = variation(floor(x));
        float roof = n * .12 + .016;
        float silhouette = smoothstep(roof-.008,roof+.01,h);
        float u = fract(x);
        float window = smoothstep(.14,.23,fract(7.*u))*(1.-smoothstep(.52,.71,fract(7.*u)));
        float floorLine = smoothstep(.14,.31,fract(h*32.));
        float tower = (.014+.063*floorLine*window)*(.3+1.2*n)*step(.0,h);
        float band = exp(-9.*abs(h-.16));
        float cloud = sin(1.9*x + 23.*h)*sin(1.1*x-7.*h)*.053 + sin(4.*x+48.*h)*.013;
        float haze = exp(-2.6*abs(h-.22+cloud));
        vec3 sky = vec3(.057,.088,.123)*haze + vec3(.162,.089,.031)*band;
        vec3 warm = vec3(1.,.635,.33);
        float lightAngle = max(0.,dot(ray,normalize(vec3(-.61,.64,-.9))));
        float glow = .28*pow(lightAngle,22.)+1.28*pow(lightAngle,210.)+2.1*pow(lightAngle,1400.);
        float cloudEdge = exp(-21.*abs(h-.50+cloud)) * (.045+.2*lightAngle) * smoothstep(-.022,.04,cloud);
        vec3 skyline = mix(warm*tower,sky+warm*cloudEdge,silhouette) * (.63+.37*lightAngle);
        return skyline + warm*glow + vec3(.052,.027,.012)*exp(-130.*abs(h-.009));
      }
      ` + shader.fragmentShader.replace("#include <opaque_fragment>", `
        vec3 ray = inverseTransformDirection(reflect(-geometryViewDir,normal),viewMatrix);
        // Three renders the interior of transparent shells as a separate
        // pass with the winding reversed. Both passes have front-facing pixels.
        #ifdef FLIP_SIDED
          diffuseColor.a *= .11;
        #else
          outgoingLight = outgoingLight * .67 + highlights(ray) * canopySun * .72;
        #endif
        #include <opaque_fragment>
      `);
  };
  return material;
}

export function createHelicopterModel() {
  const group = new THREE.Group(), shell = new Batch(), glass = new Batch(), metal = new Batch(), lights = new Batch();
  group.name = "HH-01";
  airframe(shell, glass, metal, lights);
  const bodyMesh = shell.mesh("Airframe", new THREE.MeshPhysicalMaterial({roughness:.37, metalness:.12, clearcoat:.54, clearcoatRoughness:.23}));
  const trim = metal.mesh("Brushed trim", new THREE.MeshStandardMaterial({roughness:.24,metalness:.84}));
  const glazing = glass.mesh("Tinted canopy", canopyMaterial());
  const lamps = lights.mesh("Navigation lights", new THREE.MeshBasicMaterial({toneMapped:false}));
  const main = createRotor(false), tail = createRotor(true);
  group.add(bodyMesh, trim, glazing, lamps, main.rotor, tail.rotor);
  const panels = [shell.doorMotion(bodyMesh), metal.doorMotion(trim), glass.doorMotion(glazing)];
  let opening = 0;
  function setDoor(fraction) {
    const t = THREE.MathUtils.clamp(fraction,0,1);
    if (opening===t) return;
    opening = t;
    const x = -.159*smoothstep(t,0,.24), z = 1.29*smoothstep(t,.2,1);
    for (const move of panels) move(x,z);
  }
  function update(dt, rpm, time, sun = 1) {
    glazing.material.userData.sun.value = sun;
    const speed = THREE.MathUtils.clamp(rpm,0,1);
    main.advance(dt,speed);
    tail.advance(dt,speed);
    lamps.material.color.setScalar(.65 + speed * (.75 + 1.4 * Math.max(0,Math.cos(time*TAU)) ** 10));
  }
  update(0,0,0);
  return { group, update, setDoor, dispose() {
    group.removeFromParent();
    group.traverse(node => { if (node.isMesh) { node.geometry.dispose(); node.material.dispose(); } });
  }};
}
