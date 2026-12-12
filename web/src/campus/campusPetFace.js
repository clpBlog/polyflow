import * as THREE from "three";

// Each coat has its own pair of irises, lid margins and nose leather.
// The UVs are authored in Blender, with the first row at the bottom.
function faceAtlas(encoded,width,height) {
  const bytes = atob(encoded);
  const rgba = new Uint8Array(width*height*4);
  for (let i=0, j=0; i<bytes.length; i+=3, j+=4) {
    rgba[j] = bytes.charCodeAt(i);
    rgba[j+1] = bytes.charCodeAt(i+1);
    rgba[j+2] = bytes.charCodeAt(i+2);
    rgba[j+3] = 255;
  }
  const atlas = new THREE.DataTexture(rgba,width,height);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  return atlas;
}

// Previous cached rigs did not carry the sampled film.
function irisMap(pet) {
  const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(256,256) : document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d");
  const iris = new THREE.Color(pet.iris);
  // Lift the brown stroma enough to separate it from the pupil in shade.
  const brown = iris.g < .04;
  if (brown) iris.multiplyScalar(3.65);
  const tint = gain => "#" + iris.clone().multiplyScalar(gain).getHexString();
  ctx.fillStyle = "#29251f";
  ctx.fillRect(0, 0, 256, 256);
  const ring = ctx.createRadialGradient(128, 128, 14, 128, 128, 112);
  ring.addColorStop(0, tint(.55));
  ring.addColorStop(.43, tint(.83));
  ring.addColorStop(.75, tint(.99));
  ring.addColorStop(.91, tint(.52));
  ring.addColorStop(1, "#24211e");
  ctx.fillStyle = ring;
  ctx.fillRect(0, 0, 256, 256);
  const glint = brown ? "rgba(248,193,116,.35)" : "rgba(248,225,171,.16)";
  ctx.lineWidth = brown ? 1.65 : 1;
  for (let i = 0; i < 96; i++) {
    const a = i * Math.PI / 48, x = Math.cos(a), y = Math.sin(a);
    ctx.strokeStyle = i % 3 === 0 ? glint : "rgba(48,33,22,.21)";
    ctx.beginPath();
    ctx.moveTo(128 + x * (39+i%5),128 + y * (39+i%5));
    ctx.quadraticCurveTo(128 + x * 69-y*2,128 + y*69+x*2,128 + x*(103-i%7),128 + y*(103-i%7));
    ctx.stroke();
  }
  ctx.fillStyle = "#100f10";
  ctx.beginPath();
  ctx.ellipse(128,128,pet.slit ? 49 : 74,pet.slit ? 86 : 74,0,0,Math.PI*2);
  ctx.fill();
  const shade = ctx.createLinearGradient(0, 53, 0, 128);
  shade.addColorStop(0, "rgba(13,10,8,.48)");
  shade.addColorStop(1, "rgba(13,10,8,0)");
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,256,128);
  // Small window reflections remain legible at lawn viewing distances.
  for (const [x, y, r] of [[98,98,13],[120,91,5]]) {
    const light = ctx.createRadialGradient(x,y,0,x,y,r);
    light.addColorStop(0, "rgba(255,255,255,.99)");
    light.addColorStop(.52, "rgba(242,250,255,.78)");
    light.addColorStop(1, "rgba(204,230,255,0)");
    ctx.fillStyle = light;
    ctx.fillRect(x-r,y-r,2*r,2*r);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

// A shallow arc rises from the nasal corner toward the temple. The upper
// lid travels farther than the lower one.
function lashRow(u) {
  return 12*(.45-.17*u*u+.085*u);
}

// Clip the iris to the aperture while preserving its pigment coordinates.
// This also keeps bright iris pixels from bleeding through the soft edge
// of the lid during the last few frames of a blink.
function aperture(cornea) {
  const mesh = cornea.geometry;
  const base = mesh.attributes.position, uv = mesh.attributes.uv;
  const position = base.clone(), sample = uv.clone();
  mesh.computeBoundingSphere();
  mesh.setAttribute("position",position);
  mesh.setAttribute("uv",sample);
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  const s = new THREE.Vector2(), t = new THREE.Vector2();
  return amount => {
    cornea.visible = amount < 1;
    if (!cornea.visible) return;
    for (let i=0; i<25; ++i) {
      const shut = lashRow(i/12-1);
      for (let j=0; j<=12; ++j) {
        const y = j+amount*(shut-j);
        const k = Math.min(11,Math.floor(y)), lo = k*25+i, hi = lo+25;
        a.fromBufferAttribute(base,lo).lerp(b.fromBufferAttribute(base,hi),y-k);
        s.fromBufferAttribute(uv,lo).lerp(t.fromBufferAttribute(uv,hi),y-k);
        position.setXYZ(j*25+i,a.x,a.y,a.z);
        sample.setXY(j*25+i,s.x,s.y);
      }
    }
    position.needsUpdate = sample.needsUpdate = true;
  };
}

// The fitted cornea has 25 columns from the tear duct to the temple and
// 13 rows from the lower to the upper lash. Sweep both lids over that surface
// so the pupil stays round and the canthi stay fixed throughout a blink.
function movingLid(socket, rim, eye, coat, upper, material, own) {
  const cornea = socket.userData.cornea.geometry.getAttribute("position");
  const edge = rim.geometry.getAttribute("position");
  const cols = 25, rows = 13, span = 7;
  const mesh = own(new THREE.BufferGeometry());
  const pos = new THREE.BufferAttribute(new Float32Array(cols*rows*3), 3);
  const colors = [], normals = [], index = [];
  const dark = coat.name === "tuxedo" || (coat.name === "calico" && eye.yaw < 0);
  const fur = new THREE.Color(dark ? 0x3c3029 : ({
    tabby:0xc88348, calico:0xc57637, husky:0x686052, shiba:0xb56c37, corgi:0xb17140
  })[coat.name]);
  const seam = new THREE.Color(dark ? 0x0f0d0c : 0x36201a);
  const color = new THREE.Color(), normal = new THREE.Vector3();
  for (let j=0; j<rows; j++) {
    for (let i=0; i<cols; i++) {
      const u = i/(cols-1)*2-1;
      const shade = THREE.MathUtils.smoothstep(j, upper ? .55 : .0, upper ? 3.5 : 2.7);
      color.copy(seam).lerp(fur,shade).multiplyScalar((1-.30*u*u)*(.96+.055*Math.sin(i*27+j)));
      const opacity = (1-THREE.MathUtils.smoothstep(j,1,9))*(1-.45*u**6);
      colors.push(color.r,color.g,color.b,opacity);
      // Soft lid skin follows the cheek normal, not the sharp roll of the
      // waterline or the glossy curvature of the underlying cornea.
      const yaw = eye.yaw*(1+.28*u);
      normal.set(Math.cos(yaw),.20+(upper ? 1 : -1)*.009*j,-Math.sin(yaw)).normalize();
      normals.push(normal.x,normal.y,normal.z);
      if (i<cols-1 && j<rows-1) {
        const p=j*cols+i, q=p+cols;
        if (upper === (eye.yaw > 0)) index.push(p,p+1,q,p+1,q+1,q);
        else index.push(p,q,p+1,p+1,q,q+1);
      }
    }
  }
  mesh.setAttribute("position",pos);
  const tint = new THREE.Float32BufferAttribute(colors,4);
  mesh.setAttribute("color",tint);
  mesh.setAttribute("normal",new THREE.Float32BufferAttribute(normals,3));
  mesh.setIndex(index);
  const lid = new THREE.Mesh(mesh,material);
  lid.name = upper ? "Blink • upper" : "Blink • lower";
  lid.visible = false;
  lid.frustumCulled = false;
  socket.add(lid);
  const axis = new THREE.Vector3(Math.cos(eye.yaw),.18,-Math.sin(eye.yaw)).multiplyScalar(eye.radius);
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  return amount => {
    rim.visible = amount === 0;
    lid.visible = !rim.visible;
    if (!lid.visible) return;
    for (let i=0; i<cols; i++) {
      const u = i/(cols-1)*2-1;
      const shut = lashRow(u);
      const start = upper ? 12 : 0;
      for (let j=0; j<rows; j++) {
        if (j<=span) {
          const t = j/span;
          const y = start + amount*(shut-start)*(1-t);
          const k = Math.min(11,Math.floor(y));
          a.fromBufferAttribute(cornea,k*cols+i);
          b.fromBufferAttribute(cornea,(k+1)*cols+i);
          a.lerp(b,y-k).addScaledVector(axis,.032);
        } else {
          a.fromBufferAttribute(edge,(j-span)*cols+i);
        }
        pos.setXYZ(j*cols+i,a.x,a.y,a.z);
      }
    }
    pos.needsUpdate = true;
  };
}

export function setPetEyelids(eyes, openness) {
  const amount = THREE.MathUtils.clamp((1-openness)/.82,0,1);
  for (const socket of eyes) {
    const data = socket.userData;
    if (!data.lids) {
      socket.scale.y = Math.max(.05,openness);
      if (data.cornea) data.cornea.visible = openness > .23;
      continue;
    }
    const blink = amount < .006 ? 0 : amount;
    if (data.blink === blink || (blink > 0 && blink < 1 && Math.abs(data.blink-blink)<.001)) continue;
    data.blink = blink;
    for (const move of data.lids) move(blink);
  }
}

/** Facial meshes are in the local frame of the head bone. Both eyelid rims fit the remeshed cheek. */
export function fittedFace(head, anchors, coat, own) {
  const eyes = [];
  const encoded = anchors.optics?.[coat.name];
  const map = encoded ? own(faceAtlas(encoded,64,128)) : null;
  const iris = anchors.irises?.[coat.name];
  const pigment = iris ? own(faceAtlas(iris,128,80)) : map || own(irisMap(coat));
  const materials = {
    iris: own(new THREE.MeshPhysicalMaterial({ map:pigment, vertexColors:!!map, roughness:.39, specularIntensity:.13, clearcoat:.04, clearcoatRoughness:.31 })),
    lid: own(new THREE.MeshStandardMaterial({ map, color:map ? 0xffffff : 0x352a24, vertexColors:!!map, roughness:.79 })),
    lip: own(new THREE.MeshStandardMaterial({
      color:coat.slit ? 0x705145 : 0x48352f, roughness:.89,
      vertexColors:!!map, transparent:!!map, depthWrite:!map
    })),
    nose: own(new THREE.MeshStandardMaterial({ map, color:map ? 0xffffff : coat.nose, vertexColors:true, roughness:.66 }))
  };
  for (const piece of anchors.sculpt) {
    const geometry = own(new THREE.BufferGeometry());
    geometry.setAttribute("position",new THREE.Float32BufferAttribute(piece.position,3));
    geometry.setIndex(piece.index);
    geometry.computeVertexNormals();
    if (piece.uv) geometry.setAttribute("uv",new THREE.Float32BufferAttribute(piece.uv,2));
    if (piece.shade) geometry.setAttribute("color",new THREE.Float32BufferAttribute(piece.shade.flatMap(v=>[v,v,v]),3));
    if (piece.opacity) geometry.setAttribute("color",new THREE.Float32BufferAttribute(piece.opacity.flatMap(a=>[1,1,1,a]),4));
    const mesh = new THREE.Mesh(geometry,materials[piece.material]);
    mesh.name = piece.name;
    if (piece.eye == null) {
      mesh.position.fromArray(piece.at);
      head.add(mesh);
    } else {
      if (!eyes[piece.eye]) {
        const socket = new THREE.Group();
        socket.position.fromArray(piece.at);
        head.add(socket);
        eyes[piece.eye] = socket;
      }
      const socket = eyes[piece.eye];
      if (piece.material === "iris") socket.userData.cornea = mesh;
      socket.add(mesh);
    }
  }
  if (map) {
    const material = own(new THREE.MeshStandardMaterial({
      vertexColors:true, roughness:.97, transparent:true, depthWrite:false
    }));
    eyes.forEach((socket,i) => {
      const rims = socket.children.filter(child => child.material === materials.lid);
      if (socket.userData.cornea?.geometry.attributes.position.count !== 325 ||
          rims.length !== 2 || rims.some(part => part.geometry.attributes.position.count !== 150)) return;
      socket.userData.lids = rims.map(rim =>
        movingLid(socket,rim,anchors.eyes[i],coat,rim.name === "Upper lid",material,own)
      );
      socket.userData.lids.push(aperture(socket.userData.cornea));
    });
  }
  return eyes;
}

/** The lower jaw is skinned in Blender. Span its opening with the sampled lip
 * contour and let a grooved, rounded tongue travel with the hinge. */
export function fittedMouth(head, jaw, mouth, cat, own) {
  const { rim, split, corner, chin } = mouth;
  const depth = split[1] - chin[1], width = corner[2], reach = split[0] - jaw.position.x;
  const lip = own(new THREE.BufferGeometry()), open = [], closed = [], indices = [], shades = [];
  const n = rim.length - 1;
  for (let i = -n; i <= n; ++i) {
    const [x, y, z] = rim[Math.abs(i)];
    const a = Math.abs(i) / n, side = Math.sign(i);
    const length = (x - jaw.position.x) * (1 - a ** 2);
    for (let j = 0; j <= 4; ++j) {
      const t = j / 4, fullness = Math.sin(t * Math.PI);
      const dx = depth * (.026 + .032 * fullness - .37 * t * t) * (1 - a);
      // Pin the two corners. The dark lip follows the underside of the
      // snout, leaving its upper edge fixed throughout a bark or pant.
      closed.push(x + dx, y - depth * .018 * t, z * side * (1 + .04 * fullness));
      open.push(x + dx - length * .055 * t * t, y - length * .48 * t, z * side * (1 + .04 * fullness - .12*t*t));
      // Deep occlusion behind the flews, softer burgundy along the lower lip.
      const shade = .26 + .48 * t * t + .26 * a;
      shades.push(shade, shade * (.59+.41*t), shade * (.61+.39*t));
      if (i < n && j < 4) {
        const k = (i + n)*5 + j;
        indices.push(k, k+5, k+1, k+1, k+5, k+6);
      }
    }
  }
  lip.setAttribute("position", new THREE.Float32BufferAttribute(closed, 3));
  lip.setAttribute("color", new THREE.Float32BufferAttribute(shades, 3));
  lip.morphAttributes.position = [new THREE.Float32BufferAttribute(open, 3)];
  lip.setIndex(indices);
  lip.computeVertexNormals();
  const aperture = new THREE.Mesh(lip, own(new THREE.MeshStandardMaterial({
    color:0x683d38, vertexColors:true, side:THREE.DoubleSide, roughness:.88
  })));
  aperture.visible = false;
  head.add(aperture);

  const surface = own(new THREE.BufferGeometry()), positions = [], colors = [], faces = [];
  const sides = 20, rings = 18;
  for (let i = 0; i <= rings; ++i) {
    const u = i / rings;
    const tip = Math.max(0, (u - .57) / .43);
    const bend = THREE.MathUtils.smoothstep(u, .38, 1);
    const round = Math.sqrt(Math.max(.0001, 1 - tip*tip));
    for (let k = 0; k < sides; ++k) {
      const theta = k * Math.PI * 2 / sides, z = Math.sin(theta), up = Math.cos(theta);
      const groove = Math.exp(-z*z*34) * Math.max(0, up) * round;
      const curl = THREE.MathUtils.smoothstep(u, .68, 1);
      positions.push(
        reach * (.70 + (cat ? .37 : .425) * u),
        split[1] - jaw.position.y + depth * (.14 - (cat ? .39 : .52) * curl + round * (.23 * up - .094 * groove)),
        width * (cat ? .30 : .415) * round * z * (.78 + .22 * u)
      );
      const tint = .22 + .75 * bend - .18 * groove;
      colors.push(tint, tint * (.65 + .35*u), tint * (.77 + .23*u));
      if (i < rings) {
        const a = i*sides + k, b = i*sides + (k+1)%sides;
        faces.push(a,b,a+sides, b,b+sides,a+sides);
      }
    }
  }
  surface.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  surface.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  surface.setIndex(faces);
  surface.computeVertexNormals();
  const tongue = new THREE.Mesh(surface, own(new THREE.MeshStandardMaterial({
    color:0xc57972, vertexColors:true, roughness:.53
  })));
  tongue.visible = false;
  jaw.add(tongue);
  return { chin:aperture, tongue };
}
