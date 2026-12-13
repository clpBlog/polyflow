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

const windshieldEdge = a => -1.015 - 1.35*smoothstep(a,22,132) - .25*smoothstep(a,120,178);
function cabin(shell, glass, metal, side) {
  const at = (z, a, gap) => skin(z, side * a, gap);
  const sliding = side < 0;
  const door = sliding ? new Batch() : shell;
  const pane = sliding ? new Batch() : glass;
  const trim = sliding ? new Batch() : metal;
  const front = a => lerp(-.21,-.325,smoothstep(a,45,105));
  const rear = a => front(a) + 1.135;
  const join = windshieldEdge;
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
        const lip = a===45 ? b : a-.45, liningCols = Math.ceil(cols/2);
        batch.patch(a===45 ? 0x413932 : 0x312b25,liningCols,a===45 ? 2 : 4,(u,v)=>{
          const angle = lerp(a===45 ? 39 : lip,b,v);
          return at(lerp(left(angle),right(angle),u),angle,-.045);
        });
        // Close the edges of the lining at the windshield and sill. The
        // outer paint would otherwise show through at glancing angles.
        batch.patch(0x242428,liningCols,1,(u,v)=>at(lerp(left(lip),right(lip),u),lip,-.045+.042*v));
        if (left===join) batch.patch(0x242428,1,5,(u,v)=>{
          const angle = lerp(a===45 ? 39 : lip,b,v);
          return at(join(angle),angle,-.045+.042*u);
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
  trim.tube(0xb0aba4,.018,[at(-.14,114,-.04),at(-.092,114,-.113),at(.1,114,-.113),at(.14,114,-.04)],10);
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

// Paint, satin anodising, bare alloy, vinyl and moulded rubber share one
// draw. Store their optical properties per vertex, even for the moving grip.
const finish = (color, roughness, metalness) => ({color, roughness, metalness});
const gunmetal = finish(0x373c40,.41,.56), alloy = finish(0x959a99,.33,.82);
const machined = finish(0xbebbb0,.27,.86), rubber = finish(0x191b1c,.85,.01);
const enamel = finish(0x772b20,.37,.12), vinyl = finish(0x282927,.62,.015);
const keycap = finish(0x373b3b,.52,.04), charcoal = finish(0x242725,.67,.16);

class CabinBatch extends Batch {
  surfaces = [];
  hardFaces = true;
  disc(color,count,point,radius,depth) {
    const center = this.positions.length/3;
    this.point(...point(0,0,depth),color);
    for (let i=0;i<count;i++) {
      this.point(...point(i*TAU/count,radius,depth),color);
      this.indices.push(center,center+1+i,center+1+(i+1)%count);
    }
  }
  point(x,y,z,paint) {
    super.point(x,y,z,paint.color ?? paint);
    this.surfaces.push(Math.round((paint.roughness ?? .74)*255),Math.round((paint.metalness ?? .04)*255));
  }
  mesh(name,material) {
    const mesh = super.mesh(name,material);
    mesh.geometry.setAttribute("finish",new THREE.Uint8BufferAttribute(this.surfaces,2,true));
    return mesh;
  }
}

// Round the corners in the local XY plane, with the finished face at +Z.
function pad(batch, color, place, width, height, depth, radius, bevel = 0) {
  const arcs = bevel && radius>.03 ? 3 : 1, count = 4*(arcs+1);
  function ring(inset, z) {
    const first = batch.positions.length/3;
    for (let i=0; i<count; i++) {
      const q = Math.floor(i/(arcs+1)), a = (q+(i%(arcs+1))/arcs)*Math.PI/2;
      const x = (width/2-radius)*(q===1 || q===2 ? -1 : 1);
      const y = (height/2-radius)*(q>=2 ? -1 : 1);
      batch.point(...place(x+(radius-inset)*Math.cos(a),y+(radius-inset)*Math.sin(a),z),color);
    }
    return first;
  }
  const back = ring(bevel,-depth/2);
  let edge = back;
  function extend(inset,z) {
    const next = ring(inset,z);
    for (let i=0; i<count; ++i) {
      const j = (i+1)%count;
      batch.indices.push(edge+i,edge+j,next+j,edge+i,next+j,next+i);
    }
    edge = next;
  }
  if (bevel) {
    extend(0,-depth/2+bevel);
    extend(0,depth/2-bevel);
    extend(.29*bevel,depth/2-.29*bevel);
  }
  extend(bevel,depth/2);
  // The flat face of a machined part ends at the chamfer. Only padded
  // upholstery blends the side normals across its broad front surface.
  for (const [rim,d] of [[back,-1],[edge,1]]) {
    const first = batch.hardFaces ? ring(bevel,d*depth/2) : rim;
    const center = batch.positions.length/3;
    batch.point(...place(0,0,d*depth/2),color);
    for (let i=0; i<count; i++) batch.indices.push(center,first+i,first+(i+d+count)%count);
  }
}

const seatX = .454, frontRow = -.751, rearRow = .643;
function seat(batch, side, z, close) {
  const x = side*seatX, leather = finish(0x363635,.55,.02), fabric = 0x866c56, piping = 0x9f8268;
  const back = (u,v,d) => [x+u,1.45+v,z+.14*v-d];
  const pan = (u,v,d) => [x+u,1.069+d,z-.215+v];
  const head = (u,v,d) => [x+u,1.928+v,z+.048-d];
  batch.add(0x242931,new THREE.BoxGeometry(.42,.209,.405),x,.916,z-.218);
  pad(batch,leather,pan,.604,.597,.142,.095,close ? .047 : 0);
  pad(batch,leather,back,.588,.689,.148,.11,close ? .057 : 0);
  for (const u of [-.086,.086]) batch.rod(close ? alloy : steel,.015,back(u,.323,0),head(u,-.058,0));
  pad(batch,leather,head,.38,.213,.156,.074,close ? .06 : 0);
  if (!close) return;

  // A ribbed inset set between the two raised side bolsters.
  pad(batch,fabric,(u,v,d)=>back(u,v+.023,d+.079),.386,.58,.054,.06,.022);
  pad(batch,fabric,(u,v,d)=>pan(u,v-.064,d+.07),.412,.435,.063,.054,.027);
  for (let i=0;i<5;i++) {
    const v = -.181+.082*i;
    batch.tube(0x655449,.003,[back(-.18,v+.009,.105),back(0,v,.105),back(.18,v+.009,.105)],6);
    batch.tube(0xbba389,.0018,[back(-.18,v+.006,.106),back(0,v-.003,.106),back(.18,v+.006,.106)],6);
  }
  for (const s of [-1,1]) {
    const edge = s*.228;
    pad(batch,leather,(u,v,d)=>back(u+edge,v,d+.064),.127,.598,.121,.061,.048);
    pad(batch,leather,(u,v,d)=>pan(u+edge,v,d+.06),.136,.494,.096,.062,.04);
    batch.tube(piping,.0034,[back(edge,.29,.094),back(edge,.23,.126),back(edge,0,.126),back(edge,-.26,.123)],12);
    batch.tube(piping,.0034,[pan(edge,-.236,.086),pan(edge,-.18,.109),pan(edge,.131,.109)],8);
    // Seat runners, locking pins and metal supports meet the deck.
    const rail = x+s*.201;
    batch.add(alloy,new THREE.BoxGeometry(.045,.038,.575),rail,.833,z-.214);
    batch.add(0x545962,new THREE.BoxGeometry(.035,.143,.354),rail,.921,z-.226);
    batch.add(0x35393e,new THREE.CylinderGeometry(.013,.013,.005,8),rail,.854,z-.46);
  }
  // Piped headrest with a small inset matching the airframe's orange sash.
  pad(batch,0x555250,(u,v,d)=>head(u,v,d+.073),.291,.142,.039,.05,.018);
  for (const s of [-1,1]) batch.patch(s<0 ? orange : piping,1,1,(u,v)=>head(-.052+.09*u+.012*v,.017*s+.011*v,.094));
  // Webbing lies over the top edge and follows the recline. Its buckle
  // and adjuster sit on the ribbon, not on the underlying upholstery.
  const belt = (u,v,d=0) => back(side*(.142-.298*v+u),.351-.615*v,.119+.011*Math.sin(Math.PI*v)+d);
  batch.patch(0x272930,4,12,(u,v)=>belt(.064*(u-.5),v,.003*Math.sin(Math.PI*u)));
  batch.patch(0x292b32,1,1,(u,v)=>back(side*(.11+.064*u),.351,.119-.176*v));
  for (const s of [-1,1]) batch.patch(0x605f5c,1,10,(u,v)=>belt(s*(.026+.002*u),v,.002));
  for (const v of [.235,.96]) {
    const fit = (u,y,d)=>belt(u,v-y/.615,d+.01);
    pad(batch,v>.5 ? 0x343235 : machined,fit,.083,.066,.023,.011,.007);
    pad(batch,v>.5 ? 0xe44325 : ink,(u,y,d)=>fit(u,y,d+.013),.057,.032,.009,.006,.003);
  }
  if (z===frontRow) {
    // Seatback pocket with an elastic lip facing the boarding aisle.
    pad(batch,0x292d34,(u,v,d)=>back(u,v-.079,d-.078),.496,.318,.039,.034,.016);
    batch.tube(0x756b5c,.006,[back(-.233,.058,-.092),back(0,.05,-.101),back(.233,.058,-.092)]);
    batch.tube(0x484747,.018,[back(-.156,.194,-.055),back(-.125,.211,-.114),back(.125,.211,-.114),back(.156,.194,-.055)],12);
  }
}

// Instrument faces follow the same inclined plane as the live glass.
export const panelPoint = (x,y,d=0) => [x,y,-2.04-.435*(y-.809)+d];
export const deckPoint = (x,t,h=0) => [x,.896+.024*t+h,-2.103+.838*t];
export function flightDisplayPoint(x,u,v) {
  return panelPoint(x+.25*(u-.5),1.012+.188*v,.035);
}

// The section of each encoder runs from the rubber seal at the panel to
// the recessed cap. Build the knurled grip and the engraved scale around
// the same axis, including the pitch of the instrument panel.
function encoder(batch,x,angle) {
  const y = .934;
  const radial = (a,r,d) => panelPoint(x+r*Math.sin(a),y+.917*r*Math.cos(a),d);
  const scale = (a,u,v) => radial(a+.053*(u-.5),.027+.009*v,.004);
  batch.disc(0x181a19,28,radial,.04,.002);
  for (let i=-6;i<=6;i++) {
    batch.patch(i===0 ? 0xdba660 : 0xadafa6,1,1,(u,v)=>scale(.387*i,u,v*(i%3 ? .58 : 1)));
  }
  const ring = (color,r0,r1,d0,d1,n=20) => batch.patch(color,n,1,(u,v)=>
    radial(TAU*u,lerp(r0,r1,v),lerp(d0,d1,v)));
  ring(rubber,.026,.026,.003,.009);
  ring(alloy,.026,.024,.009,.012);
  ring(gunmetal,.024,.019,.012,.012);
  // Real flutes catch the side window as the pilot turns to the console.
  batch.patch(keycap,48,1,(u,v)=>radial(TAU*u,Math.round(u*48)%2 ? .0175 : .02,.012+.025*v));
  ring(gunmetal,.02,.019,.037,.039,24);
  ring(machined,.019,.0178,.039,.041,24);
  batch.disc(charcoal,24,radial,.0178,.041);
  batch.patch(0xfff1d7,1,1,(u,v)=>{
    const length=.004+.013*v, width=.0026*(u-.5), c=Math.cos(angle), s=Math.sin(angle);
    return panelPoint(x+length*s+width*c,y+.917*(length*c-width*s),.042);
  });
}

// Two momentary trim hats and a thumb switch sit in a tilted grip above
// the pivot. Keep it in cabin coordinates so its material matches the deck.
function cyclicGrip(material) {
  const grip = new CabinBatch();
  const base = new THREE.Vector3(.438,.893,-1.55);
  const at = (x,y,z) => [base.x+x,base.y+y,base.z+z];
  const gripPath = (color,r,points,n) => grip.add(color,new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points.map(p=>vec(at(...p)))),n,r,10,false));
  gripPath(alloy,.016,[[0,-.012,0],[0,.092,-.031],[0,.135,-.027],[0,.161,-.007]],7);
  gripPath(rubber,.028,[[0,.124,-.03],[0,.161,-.011],[-.004,.219,.013],[-.004,.253,.016]],8);
  for (let i=0;i<4;i++) {
    grip.add(0x42474a,new THREE.CylinderGeometry(.029,.029,.004,12,1,true).rotateX(.36),
      ...at(-.002,.164+.016*i,-.011+.006*i));
  }
  const cap = (x,y,z)=>at(x-.006,.256+y+.34*z,.01-.34*y+z);
  pad(grip,0x282c30,cap,.11,.084,.075,.029,.019);
  pad(grip,0x44484b,(x,y,z)=>cap(x,y,z+.034),.093,.069,.016,.017,.007);
  for (const [x,y,r,color] of [[-.018,.011,.015,rubber],[.019,.011,.011,enamel],[.016,-.017,.009,alloy]]) {
    for (const [radius,depth,finish] of [[r+.003,.044,ink],[r,.05,color]]) {
      grip.add(finish,new THREE.CylinderGeometry(radius,radius,.008,12).rotateX(Math.PI/2-.328),...cap(x,y,depth));
    }
  }
  for (const dir of [-1,1]) grip.patch(0x858b8d,1,1,(u,v)=>
    cap(-.018+(u-.5)*(dir>0 ? .018 : .003),.011+(v-.5)*(dir<0 ? .018 : .003),.056));
  const mesh=grip.mesh("Cyclic grip",material);
  mesh.pivot=base;
  return mesh;
}

function coaming(batch,brow) {
  // Continue the lip under the glare shield and across the ends. A row
  // of recessed demisting slots breaks up the broad top of the dash.
  const lip = (u,v,d=0) => {
    const p = brow(u,v);
    p[1] += d;
    return p;
  };
  batch.patch(0x15171b,12,1,(u,v)=>lip(u,v,-.047));
  batch.patch(0x25272a,1,1,(u,v)=>lip(1,u,-.047*v));
  batch.patch(0x141619,12,1,(u,v)=>lip(u,1,-.047*v));
  const edge = Array.from({length:13},(_,i)=>brow(i/12,0));
  batch.add(vinyl,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge.map(vec)),16,.016,8,false));
  for (const p of edge) p[1]-=.021;
  batch.tube(0x090a0a,.0028,edge,12);
  batch.patch(rubber,1,1,(u,v)=>lip(.058+.365*u,.499+.368*v,.003));
  batch.patch(0x060708,1,1,(u,v)=>lip(.063+.355*u,.52+.336*v,.004));
  for (let i=0;i<5;i++) {
    batch.patch(rubber,1,1,(u,v)=>lip(.067+.347*u,.545+.065*i+.025*v,.005+.008*v));
    batch.patch(charcoal,1,1,(u,v)=>lip(.067+.347*u,.57+.065*i+.007*v,.013));
  }
  for (let i=0;i<4;i++) {
    batch.patch(0x222421,1,1,(u,v)=>lip(.121+.08*i+.004*u,.529+.32*v,.013));
  }
}

// Countersunk slotted screws. Angles vary between fasteners, not frames.
function fastener(batch,place,angle) {
  const point = (a,r,d) => place(Math.sin(a)*r,Math.cos(a)*r,d);
  batch.disc(ink,10,point,.0062,0);
  batch.patch(alloy,10,1,(u,v)=>point(u*TAU,.0053-.0013*v,.0003+.0015*v));
  batch.disc(alloy,10,point,.004,.0018);
  const c=Math.cos(angle),s=Math.sin(angle);
  batch.patch(0x0a0b0c,1,1,(u,v)=>place(.007*(u-.5)*c-.0016*(v-.5)*s,.007*(u-.5)*s+.0016*(v-.5)*c,.002));
}

function flightDeck(batch, close) {
  const graphite = close ? charcoal : 0x292e36;
  batch.patch(graphite,1,1,(u,v)=>panelPoint((u-.5)*1.39,.809+.469*v));
  for (const s of [-1,1]) {
    batch.patch(0x34363b,1,1,(u,v)=>panelPoint(.695*s,.809+.469*v,-.206*u));
    // Swept anti-glare hood wraps around the ends of the fascia.
    const brow = (u,v) => {
      const t = Math.max(0,(u-.5)*2);
      return panelPoint(s*(Math.min(2*u,1)*.64+.094*Math.sin(1.42*t)),1.323-.088*(1-Math.cos(1.42*t))-.015*v*v,.092-.32*v);
    };
    batch.patch(close ? vinyl : 0x24262a,12,2,brow);
    batch.patch(0x1d2126,12,1,(u,v)=>{const p=brow(u,0);p[1]-=.047*v;return p;});
    for (const x of [s*.202,s*.503]) {
      if (!close) {
        batch.patch(0x152129,1,1,(u,v)=>panelPoint(x+.266*(u-.5),1.005+v*.202,.01));
        continue;
      }
      // Raised metal chassis, rubber inner lip, then the display at d=.035.
      const bezel = (u,v,d)=>panelPoint(x+u,1.106+v,.014+d);
      pad(batch,gunmetal,bezel,.291,.237,.03,.014,.004);
      pad(batch,rubber,(u,v,d)=>bezel(u,v,d+.014),.277,.221,.012,.012,.004);
      for (const a of [-1,1]) {
        for (const b of [-1,1]) {
          const cx=x+a*.134,cy=1.106+b*.107;
          fastener(batch,(u,v,d)=>panelPoint(cx+u,cy+v,.035+d),a*b*(x+cy));
        }
        batch.patch(gunmetal,1,1,(u,v)=>panelPoint(x+.254*(u-.5),1.106+a*(.094+.01*v),.036+.006*v));
        batch.patch(gunmetal,1,1,(u,v)=>panelPoint(x+a*(.125+.009*v),1.106+.19*(u-.5),.036+.006*v));
      }
      // Inner windows carry the live mode annunciators. The outer ones
      // take etched identification plates instead of a bank of lamps.
      const inner = Math.abs(x)<.3;
      pad(batch,inner ? rubber : gunmetal,(u,v,d)=>panelPoint(x+u,1.249+v,.009+d),.264,.035,.019,.005,.002);
      for (const a of [-1,1]) fastener(batch,(u,v,d)=>panelPoint(x+u+a*.123,1.249+v,.019+d),x*5+a);
      // A raised printing strip brings the legends past the bezel lip.
      pad(batch,0x1a1c21,(u,v,d)=>panelPoint(x+u,.981+v,.016+d),.131,.021,.031,.005);
      for (const a of [-1,1]) encoder(batch,x+a*.102,.387*(a+(Math.abs(x)<.3 ? s : -s)));
      pad(batch,0x16191b,(u,v,d)=>panelPoint(x+u,.934+v,d+.004),.134,.061,.011,.007);
      for (let i=0;i<4;i++) {
        const cx = x+(i-1.5)*.031;
        pad(batch,keycap,(u,v,d)=>panelPoint(cx+u,.934+v,d+.016),.026,.044,.021,.004,.002);
        for (let j=0;j<2;j++) batch.patch(ink,1,1,(u,v)=>panelPoint(cx+.017*(u-.5),.919+.004*j+.002*v,.028));
      }
    }
    if (!close) continue;
    coaming(batch,brow);
    pad(batch,0x191c20,(u,v,d)=>panelPoint(.666*s+u,1.104+v,.004+d),.037,.192,.009,.006);
    for (let i=0;i<10;i++) {
      batch.patch(0x50545a,1,1,(u,v)=>panelPoint(s*(.652+.028*u),1.025+.017*i+v*.007,.009+.006*v));
    }
    batch.tube(gunmetal,.008,[panelPoint(s*.69,.876,.01),panelPoint(s*.69,1.242,.01)],1);
    batch.patch(0x14171b,1,1,(u,v)=>panelPoint(s*(.12+.575*u),.809+v*.061,.004));
    batch.tube(0x41454a,.006,[panelPoint(s*.12,.873,.005),panelPoint(s*.69,.873,.005)],1);
    for (let i=0;i<28;i++) {
      batch.patch(0x25292d,1,1,(u,v)=>panelPoint(s*(.16+.018*i+.007*u),.815+.044*v,.006));
    }
  }
  if (!close) return;
  pad(batch,0x151719,(u,v,d)=>panelPoint(u,.957+v,.004+d),.091,.031,.008,.006);
  pad(batch,0x15191e,(u,v,d)=>panelPoint(u,1.122+v,.012+d),.094,.274,.026,.01);
  for (let i=0;i<6;i++) {
    const y = 1.018+.04*i;
    pad(batch,i===5 ? enamel : keycap,(u,v,d)=>panelPoint(u,y+v,.031+d),.066,.029,.013,.004,.002);
  }
  // Tapered centre pedestal. Stagger the toggle guards and isolate the
  // pilot's cyclic on the right, below the displays.
  const deck = deckPoint;
  batch.patch(gunmetal,1,1,(u,t)=>deck((.5-u)*(.308-.068*t),t));
  for (const s of [-1,1]) {
    batch.patch(graphite,1,1,(t,v)=>deck(s*(.154-.034*t),t,-.15*v));
    batch.tube(charcoal,.007,[deck(s*.149,0),deck(s*.117,1)],1);
    batch.patch(ink,1,1,(u,v)=>deck(s*(.006+.106*u),.086+.62*v,.003));
    for (let i=0;i<4;i++) {
      const t=.16+.147*i;
      pad(batch,charcoal,(x,y,d)=>deck(s*.06+x,t+y,.008+d),.099,.113,.01,.005,.002);
      fastener(batch,(u,v,d)=>deck(s*(.137-.027*t)+u,t+v,d+.001),i*4+s);
      for (const j of [-1,1]) {
        const x=s*.06+.022*j;
        batch.add(0x15191e,new THREE.BoxGeometry(.039,.01,.059),...deck(x,t+.012,.016));
        // Rockers pivot in the recessed well, leaving clearance for
        // the printed legends and the raised guards on the upper bank.
        const key = (u,v,h)=>deck(x+u,t+.012+v,.03+h-.17*v);
        pad(batch,i===0 && s>0 ? enamel : keycap,key,.032,.061,.018,.005,.003);
        batch.patch(i===0 ? 0xd29e51 : 0x90a69f,1,1,(u,v)=>key(.012*(u-.5),-.018+.004*v,.01));
        for (let k=0;k<3;k++) batch.patch(0x191c20,1,1,(u,v)=>key(.02*(u-.5),.005+.006*k+.003*v,.01));
        if (i===0) {
          const gx=s*.06+j*.044;
          batch.tube(alloy,.0033,[deck(gx,t-.02,.011),deck(gx,t-.011,.048),deck(gx,t+.039,.048),deck(gx,t+.049,.011)],7);
        }
      }
    }
  }
  batch.patch(graphite,1,1,(u,v)=>deck(.24*(u-.5),1,-.1*v));
  pad(batch,graphite,(x,z,y)=>deck(x,.864+z,.022+y),.222,.21,.05,.037,.019);
  for (let i=0;i<4;i++) {
    const r=.084-.014*i;
    batch.add(0x1d2025,new THREE.CylinderGeometry(r,r-.012,.009,16,1,true),.438,.826+.02*i,-1.55);
    batch.add(0x33383b,new THREE.CylinderGeometry(r-.024,r,.011,16,1,i<3),.438,.836+.02*i,-1.55);
  }
  for (const side of [-1,1]) {
    const x=.438+side*.126;
    const pedal = (u,v,d)=>[x+u,.913+v,-1.865-.34*v+d];
    batch.tube(gunmetal,.016,[[x,.819,-1.814],[x,.861,-1.853],[x,.931,-1.885]],4);
    batch.add(rubber,new THREE.CylinderGeometry(.026,.038,.022,16),x,.827,-1.815);
    batch.add(alloy,new THREE.CylinderGeometry(.026,.027,.005,16,1,true),x,.84,-1.815);
    pad(batch,gunmetal,pedal,.124,.083,.025,.012,.005);
    for (const s of [-1,1]) fastener(batch,(u,v,d)=>pedal(s*.052+u,v,.013+d),side*2+s);
    for (let i=0;i<5;i++) {
      const y=-.03+.013*i;
      batch.patch(rubber,1,1,(u,v)=>pedal(.082*(u-.5),y+.009*v,.015+.002*v));
      batch.patch(keycap,1,1,(u,v)=>pedal(.082*(u-.5),y+.009+.002*v,.017-.005*v));
    }
  }
}

// Moulded kick panel under the side window. Follow the same curved seam as
// the windshield and stop before the sliding door's leading edge.
function kickPanel(batch,side) {
  const at = (u,v,inset=0)=>{
    const a=105+26*v;
    return skin(lerp(windshieldEdge(a),-.42,u),side*a,-.067-inset);
  };
  batch.patch(vinyl,10,4,at);
  for (const v of [0,1]) batch.patch(rubber,10,1,(u,t)=>at(u,v,-.03*t));
  for (const u of [0,1]) batch.patch(rubber,1,4,(t,v)=>at(u,v,-.03*t));
  batch.patch(rubber,10,1,(u,v)=>at(u,.136+.064*v,.005));
  batch.patch(gunmetal,10,1,(u,v)=>at(u,.15+.011*v,.006));
  for (const u of [.18,.58,.93]) {
    batch.patch(rubber,1,4,(t,v)=>at(u+.005*t,v,.005));
  }
}

function interior(batch, close) {
  flightDeck(batch, close);
  if (close) batch.hardFaces = false;
  for (const side of [-1,1]) {
    for (const z of [frontRow,rearRow]) seat(batch,side,z,close);
    // Follow the taper under the windows. Bridge the lining to the
    // stationary door sill, including the two curved ends of the floor.
    const sill = (t,u=0) => skin(lerp(-2.36,.94,t),side*131,lerp(close && t<.56 ? -.073 : -.048,.001,u));
    // Pull the toe board inboard of the curved hull at the nose. A flat
    // floor otherwise pokes out of the paint beside the rudder pedals.
    const floor = (u,t) => [side*u*lerp(close ? .665 : .73,.828,smoothstep(t,0,.31)),.812,lerp(-2.36,.94,t)];
    batch.patch(0x34383e,1,12,floor);
    batch.patch(0x292d32,1,12,(u,t)=>{
      const a=floor(1,t),b=sill(t);
      return [lerp(a[0],b[0],u),lerp(a[1],b[1],u),a[2]];
    });
    batch.patch(0x262a30,1,12,(u,t)=>sill(t,u));
    // Roof lining and rear bulkhead.
    batch.patch(0x605f5e,5,4,(u,v)=>[side*u*.85,2.302-.056*u*u,lerp(-1.20-.20*u,.96,v)]);
    batch.patch(0x3c4047,1,5,(u,v)=>[side*u*(.752+.239*Math.sin(Math.PI*v)),lerp(.78,2.32,v),.925]);
    if (!close) continue;
    kickPanel(batch,side);
    batch.tube(0x4d4d4d,.029,[[side*.717,2.228,-1.29],[side*.743,2.228,.83]],1);
    batch.tube(0xb4a797,.008,[[side*.68,2.23,-1.27],[side*.703,2.23,.88]],1);
    for (const z of [-.87,.48]) {
      pad(batch,0x292e35,(x,y,d)=>[side*.571+x,2.247-d,z+y],.124,.304,.034,.045,.014);
      pad(batch,0xffe2b3,(x,y,d)=>[side*.571+x,2.227-d,z+y],.078,.227,.013,.034,.006);
    }
    // The ridged entry step and rails stay with the floor as the door slides.
    for (let i=0;i<6;i++) {
      const x = side*(.715+.019*i);
      batch.add(i===5 ? 0xdd8b3f : 0x686c6d,new THREE.BoxGeometry(.011,.008,1.096),x,.82,.245);
    }
    for (let i=0;i<3;i++) {
      batch.add(i ? 0x292c2e : steel,new THREE.BoxGeometry(.012,.005,3.018),side*(.115+.021*i),.814,-.604);
    }
    for (const z of [-.91,.485]) {
      batch.add(0x1c2024,new THREE.BoxGeometry(.557,.004,.68),side*.451,.815,z-.036);
    }
    for (let i=0;i<14;i++) {
      batch.add(rubber,new THREE.BoxGeometry(.438,.005,.026),side*.44,.815,-1.947+.041*i);
    }
  }
  if (!close) return;
  pad(batch,0x272d32,(u,v,d)=>[u,1.81+v,.917-d],.374,.614,.055,.045,.015);
  for (let i=0;i<9;i++) batch.add(0x555c60,new THREE.BoxGeometry(.28,.008,.014),0,1.888+.021*i,.883);
  batch.add(0x24272c,new THREE.BoxGeometry(.256,.018,2.08),0,2.291,-.14);
  for (const z of [-1,-.38,.26,.84]) {
    batch.tube(0x525353,.018,[[-.722,2.243,z],[0,2.273,z],[.722,2.243,z]]);
  }
}

// A small, deterministic tile for cast grain and directional brushing. Mips
// remove subpixel detail when the camera goes back to the normal flight view.
function cabinGrain() {
  const data = new Uint8Array(128*128*4);
  let seed = 31;
  for (let i=0;i<data.length;i++) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const map = new THREE.DataTexture(data,128,128);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

// Local occlusion from the repeated instrument cases, their knobs and the
// switch wells. Depth is measured from the inclined fascia or pedestal, so
// the shadow of a control darkens its mounting plate, never its own cap.
const cabinLight = `
  uniform sampler2D cabinGrain;
  uniform float cabinDay;
  float recess(vec2 delta, vec2 halfSize, float blur) {
    return 1.-smoothstep(0.,blur,length(max(abs(delta)-halfSize,0.)));
  }
  float deckShade(vec3 p) {
    float ax = abs(p.x);
    float d = p.z + 2.04 + .435*(p.y-.809);
    float shade = 1.;
    if (ax<.7 && d>-.008 && d<.07 && p.y<1.28) {
      float u = ax-(ax>.3525 ? .503 : .202);
      vec2 bezel = vec2(u,p.y-1.106);
      float knob = length(vec2(abs(u)-.102,1.09*(p.y-.934)));
      float frame = recess(bezel+vec2(.002,.012),vec2(.142,.117),.024);
      float keys = recess(vec2(u,p.y-.929),vec2(.066,.03),.015);
      float buttons = recess(vec2(p.x,p.y-1.116),vec2(.047,.14),.021);
      float ring = 1.-smoothstep(.022,.044,knob);
      shade *= 1.-(.58*max(frame,max(keys,buttons))+.23*ring)*(1.-smoothstep(.002,.026,d));
      shade *= .36+.64*smoothstep(.008,.041,d+max(0.,knob-.019));
      shade *= .78+.22*smoothstep(.88,1.02,p.y);
      shade *= 1.-.51*smoothstep(1.15,1.29,p.y);
    } else if (ax<.16 && p.z>-2.102 && p.z< -1.26 && p.y<.951) {
      float t=(p.z+2.103)/.838;
      float h=p.y-.896-.024*t;
      float row=clamp(floor((t-.098)/.147),0.,3.);
      vec2 delta=vec2(abs(ax-.06)-.022,t-.172-row*.147);
      float well=recess(delta,vec2(.018,.031),.019);
      shade *= 1.-.8*well*(1.-smoothstep(.011,.032,h));
      shade *= .35+.65*smoothstep(.06,.33,t);
    }
    return shade;
  }
`;

function closeCabin() {
  const batch = new CabinBatch();
  interior(batch,true);
  const material = new THREE.MeshStandardMaterial();
  const grain = cabinGrain();
  const day = {value:1};
  material.userData.day = day;
  material.addEventListener("dispose",()=>grain.dispose());
  material.onBeforeCompile = shader => {
    shader.uniforms.cabinGrain = {value:grain};
    shader.uniforms.cabinDay = day;
    const coords = "varying vec3 vCabin; varying mat3 vFrame; varying vec2 vFinish;\n";
    shader.vertexShader = coords + "attribute vec2 finish;\n" +
      shader.vertexShader.replace("#include <project_vertex>", `
      #include <project_vertex>
      vCabin = position;
      vFinish = finish;
      vFrame = mat3(modelViewMatrix);
    `);
    shader.fragmentShader = coords + cabinLight + shader.fragmentShader.replace("#include <normal_fragment_maps>", `
      #include <normal_fragment_maps>
      vec3 p = vCabin;
      vec2 uv = p.xy + vec2(.37,.91)*p.z;
      vec4 grit = texture2D(cabinGrain,uv*5.)-.5;
      float brushed = texture2D(cabinGrain,uv*vec2(.32,7.)).g-.5;
      float tooth = mix(grit.b,brushed,vFinish.y);
      roughnessFactor = clamp(vFinish.x+.12*tooth,.19,.96);
      metalnessFactor = vFinish.y;
      diffuseColor.rgb *= 1.+.42*tooth;
      normal = normalize(normal + vFrame * grit.xyz * (.038+.087*vFinish.x));
      // Nicks in the paint scatter the grazing reflections of the windows.
      vec3 axis = normal * vFrame;
      vec3 eye = normalize(vViewPosition) * vFrame;
      vec3 ray = reflect(-eye,axis);
      float rake = 1.-clamp(dot(eye,axis),0.,1.);
      float polish = (1.-roughnessFactor)*(1.-roughnessFactor);
      float side = smoothstep(.42,.96,abs(ray.x)) * smoothstep(-.26,.48,ray.y);
      float front = smoothstep(.2,.9,-ray.z) * smoothstep(-.32,.36,ray.y);
      float windowLight = .11+.86*side+1.04*front;
      vec3 skySpec = vec3(.78,.9,1.)*windowLight*polish*(.08+.66*vFinish.y+.52*rake*rake);
    `).replace("#include <opaque_fragment>", `
      float x = abs(p.x)-${seatX};
      float v = p.y-1.45;
      float z = p.z - (p.z<-.26 ? ${frontRow} : ${rearRow});
      float d = .14*v-z;
      float shade = deckShade(p);
      if (p.y < 1.01) {
        // Shadow beneath the seats, and falloff into the footwells.
        vec2 edge = max(vec2(abs(x),abs(z+.215))-vec2(.205,.236),0.);
        shade *= .25+.75*smoothstep(.0,.205,length(edge));
        shade *= 1.-.57*(1.-smoothstep(-2.04,-1.47,p.z))*(1.-smoothstep(.83,1.01,p.y));
        shade *= 1.-.45*smoothstep(.54,.86,abs(p.x))*(1.-smoothstep(.91,1.01,p.y));
        if (p.y<.83) {
          shade *= .45+.55*smoothstep(.1,.32,abs(p.x));
          shade *= .3+.7*smoothstep(.03,.15,length(vec2(p.x-.438,p.z+1.55)));
          shade *= .36+.64*smoothstep(.025,.12,length(vec2(abs(p.x-.438)-.126,p.z+1.85)));
        }
      } else if (abs(x)<.32 && z>-.56 && z<.19) {
        // Padded centre panels, rolled seams and a soft shadow under the belt.
        float inset = 1.-smoothstep(.12,.20,abs(x));
        if (v < -.27) {
          shade *= mix(1.,(.62+.38*inset)*(.35+.65*smoothstep(.11,.31,d)),smoothstep(.0,.11,d));
        } else if (v<.325 && d>.07 && d<.116 && abs(x)<.2) {
          float belt = abs(x-(.142-.298*(.351-v)/.615));
          float seam = abs(fract((v+.181-.25*x*x)/.082+.5)-.5);
          float fabric = (.56+.44*inset)*(.38+.62*smoothstep(.024,.063,belt));
          if (v>-.205 && v<.177) fabric *= .67+.33*smoothstep(.0,.30,seam);
          fabric *= .45+.55*smoothstep(-.303,-.161,v);
          shade *= mix(1.,fabric,1.-smoothstep(.176,.2,abs(x)));
        }
      } else if (p.z>.85) {
        shade *= .40+.60*smoothstep(.0,.48,abs(x));
      }
      // Project the windshield rail and the edge of the roof along the
      // actual campus sunlight. The static campus shadow map stays cached.
      float sun = 1.;
      #if NUM_DIR_LIGHTS > 0
        vec3 beam = directionalLights[0].direction * vFrame;
        vec2 roof = p.xz+beam.xz*(2.32-p.y)/max(.14,beam.y);
        float glass = smoothstep(1.22,1.53,-roof.y);
        float post = 1.-smoothstep(.025,.086,abs(roof.x));
        sun = max(glass*(1.-.84*post),smoothstep(.7,1.,abs(roof.x)));
      #endif
      float panel = smoothstep(.8,.95,p.y)*(1.-smoothstep(1.25,1.33,p.y))*(1.-smoothstep(-2.03,-1.79,p.z));
      sun *= 1.-.79*panel;
      outgoingLight -= (1.-sun)*(.91*reflectedLight.directDiffuse+.92*reflectedLight.directSpecular);
      outgoingLight += mix(.14,1.,cabinDay)*skySpec;
      // Soft sky fill in the shade of the cowl. At night the warm pedestal
      // illumination falls off before it reaches the pedals and upholstery.
      float cowl = smoothstep(.78,.91,p.y)*(1.-smoothstep(1.26,1.35,p.y))*(1.-smoothstep(-1.93,-1.17,p.z));
      float fill = .5+.5*max(0.,dot(axis,normalize(vec3(-.6,.63,.54))));
      float pool = .29+.71*recess(vec2(p.x,p.z+1.8),vec2(.07,.34),.42);
      vec3 warm = vec3(1.,.476,.18)*pool;
      vec3 cool = vec3(.51,.76,1.)*panel;
      vec3 albedo = diffuseColor.rgb;
      vec3 bounce = (.83*warm+.32*cool)*(albedo*.47+vec3(.017));
      vec3 ambient = (.58*albedo+vec3(.011))*(.91+.42*abs(p.x))*(1.+.29*tooth);
      outgoingLight += cowl*fill*mix(bounce,ambient,cabinDay);
      // Soft, stitched return along the forward edge of the glare shield.
      // Attenuate stitching before it can alias into a moving dotted line.
      float arc = max(0.,abs(p.x)-.64);
      float seam = p.y-1.311+arc*arc*6.;
      float stitch = smoothstep(.17,.27,abs(fract(p.x*87.)-.5));
      float fade = 1.-smoothstep(.003,.009,fwidth(p.x));
      if (p.y>1.23 && p.z> -2.175 && p.z< -2.113 && p.z+2.04+.435*(p.y-.809)>.098) {
        float thread = 1.-smoothstep(.0008,.0022,abs(seam));
        outgoingLight *= 1.-.66*(1.-smoothstep(.001,.004,abs(seam)));
        outgoingLight += vec3(.18,.146,.11)*thread*stitch*fade*mix(.1,1.,cabinDay);
      }
      outgoingLight *= shade;
      #include <opaque_fragment>
    `);
  };
  return batch.mesh("Cabin interior",material);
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
  const exteriorCount = shell.indices.length;
  interior(shell,false);
  const bodyMesh = shell.mesh("Airframe", new THREE.MeshPhysicalMaterial({roughness:.37, metalness:.12, clearcoat:.54, clearcoatRoughness:.23}));
  const trim = metal.mesh("Brushed trim", new THREE.MeshStandardMaterial({roughness:.24,metalness:.84}));
  const glazing = glass.mesh("Tinted canopy", canopyMaterial());
  const lamps = lights.mesh("Navigation lights", new THREE.MeshBasicMaterial({toneMapped:false}));
  const main = createRotor(false), tail = createRotor(true);
  group.add(bodyMesh, trim, glazing, lamps, main.rotor, tail.rotor);
  const panels = [shell.doorMotion(bodyMesh), metal.doorMotion(trim), glass.doorMotion(glazing)];
  // Keep the parked model in its original draw budget. Only build a
  // close-up interior on boarding and skip the exterior proxy in its place.
  let detailed, grip;
  function setCabin(inside, night=false) {
    if (inside && !detailed) {
      detailed = closeCabin();
      grip = cyclicGrip(detailed.material);
      detailed.add(grip);
      group.add(detailed);
    }
    if (!detailed) return;
    detailed.material.userData.day.value = night ? 0 : 1;
    detailed.visible = inside;
    bodyMesh.geometry.setDrawRange(0,inside ? exteriorCount : Infinity);
  }
  let opening = 0;
  function setDoor(fraction) {
    const t = THREE.MathUtils.clamp(fraction,0,1);
    if (opening===t) return;
    opening = t;
    const x = -.159*smoothstep(t,0,.24), z = 1.29*smoothstep(t,.2,1);
    for (const move of panels) move(x,z);
  }
  function update(dt, rpm, time, sun = 1, sample) {
    glazing.material.userData.sun.value = sun;
    const speed = THREE.MathUtils.clamp(rpm,0,1);
    main.advance(dt,speed);
    tail.advance(dt,speed);
    if (grip) {
      if (sample) grip.material.userData.day.value = sample.night ? 0 : 1;
      const tilt = value => THREE.MathUtils.clamp(value || 0,-.21,.21);
      grip.rotation.set(tilt(sample?.pitch),0,tilt(sample?.roll),"YXZ");
    }
    lamps.material.color.setScalar(.65 + speed * (.75 + 1.4 * Math.max(0,Math.cos(time*TAU)) ** 10));
  }
  update(0,0,0);
  return { group, update, setDoor, setCabin, dispose() {
    group.removeFromParent();
    const materials = new Set();
    group.traverse(node => { if (node.isMesh) { node.geometry.dispose(); materials.add(node.material); } });
    for (const material of materials) material.dispose();
  }};
}
