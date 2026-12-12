// A close-range guard coat. One guide carries a downy base, a split lock and a guard tip.
// Roots follow the finished Blender triangles, weighted by surface area and coat length.
import * as THREE from "three";
import { filterCoatShadow } from "./campusCoatTexture.js";
import { palmDimpleGLSL } from "./campusPetGroom.js";

function fibreGeometry(surface, count, tissue, spec) {
  const g = new THREE.InstancedBufferGeometry();
  const shape = [], topology = [];
  for (let hair = 0; hair < 3; hair++) {
    const i = shape.length / 3;
    shape.push(-1, 0, hair, 1, 0, hair);
    if (hair > 0) shape.push(-1, .31, hair, 1, .31, hair);
    shape.push(-1, .67, hair, 1, .67, hair, 0, 1, hair);
    const end = shape.length / 3 - 3;
    for (let j = i; j < end; j += 2) topology.push(j, j+1, j+2, j+2, j+1, j+3);
    topology.push(end, end+1, end+2);
  }
  g.setIndex(topology);
  g.setAttribute("position", new THREE.Float32BufferAttribute(shape, 3));
  function field(name, size, ArrayType = Float32Array) {
    const attr = new THREE.InstancedBufferAttribute(new ArrayType(count * size), size);
    g.setAttribute(name, attr);
    return attr;
  }
  const root = field("fibreRoot", 4), normal = field("normal", 3), groom = field("fibreGroom", 4);
  const vertices = field("rootVertices", 3, Uint16Array), weights = field("rootBary", 2);
  const skinIndex = field("skinIndex", 4, Uint16Array), skinWeight = field("skinWeight", 4), color = field("color", 3);
  const src = surface.attributes, tris = surface.index.array, areas = new Float64Array(tris.length / 3);
  const bindPosition = tissue?.bindPosition || src.position, bindNormal = tissue?.bindNormal || src.normal;
  // Interpolate the ruff and plume with the rig weights. A curled tail may lie right over the saddle.
  const plume = spec.bones.map(({ name }) => name.startsWith("tail.") ? 2 : name === "neck" ? .95 : name === "chest" ? .58 : 0);
  const p = new THREE.Vector3(), q = new THREE.Vector3(), r = new THREE.Vector3();
  let total = 0;
  for (let f = 0; f < areas.length; f++) {
    p.fromBufferAttribute(bindPosition, tris[3*f]);
    q.fromBufferAttribute(bindPosition, tris[3*f+1]).sub(p);
    r.fromBufferAttribute(bindPosition, tris[3*f+2]).sub(p);
    // Reserve more of the same guide budget for long, naturally layered hair.
    const mask = (src.fur.getX(tris[3*f]) + src.fur.getX(tris[3*f+1]) + src.fur.getX(tris[3*f+2])) / 3;
    areas[f] = total += q.cross(r).length() * (.57 + .39*mask + 1.52*Math.max(0,mask-1));
  }
  let seed = 63971;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const ids = new Uint32Array(3), bary = new Float64Array(3), joint = new Uint16Array(4), weight = new Float64Array(4);
  const influences = new Map();
  function atRoot(attr) {
    return p.fromBufferAttribute(attr, ids[0]).multiplyScalar(bary[0])
      .addScaledVector(q.fromBufferAttribute(attr, ids[1]), bary[1]).addScaledVector(r.fromBufferAttribute(attr, ids[2]), bary[2]);
  }
  let n = 0;
  for (let sample = 1; n < count && sample < count * 2; sample++) {
    // Any prefix of this sequence covers the whole coat, including at a lower distance LOD.
    const area = total * ((0.31 + sample * 0.61803398875) % 1);
    let lo = 0, hi = areas.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (areas[mid] < area) lo = mid + 1;
      else hi = mid;
    }
    ids.set(tris.subarray(3*lo, 3*lo+3));
    const u = Math.sqrt(random()), v = random();
    bary[0] = 1-u; bary[1] = u*(1-v); bary[2] = u*v;
    const length = bary[0]*src.fur.getX(ids[0]) + bary[1]*src.fur.getX(ids[1]) + bary[2]*src.fur.getX(ids[2]);
    if (length < 0.17) continue;
    atRoot(bindPosition);
    root.setXYZW(n, p.x, p.y, p.z, length);
    atRoot(bindNormal); normal.setXYZ(n, p.x, p.y, p.z);
    atRoot(src.groom).normalize(); groom.setXYZ(n, p.x, p.y, p.z);
    atRoot(src.color); color.setXYZ(n, p.x, p.y, p.z);
    vertices.setXYZ(n, ids[0], ids[1], ids[2]);
    weights.setXY(n, bary[0], bary[1]);
    influences.clear();
    for (let corner = 0; corner < 3; corner++) {
      for (let k = 0; k < 4; k++) {
        const w = src.skinWeight.getComponent(ids[corner], k) * bary[corner];
        if (!w) continue;
        const j = src.skinIndex.getComponent(ids[corner], k);
        influences.set(j, (influences.get(j) || 0) + w);
      }
    }
    joint.fill(0); weight.fill(0);
    let used = 0;
    for (const [j, w] of [...influences].sort((a,b) => b[1] - a[1])) {
      joint[used] = j; weight[used++] = w;
      if (used === 4) break;
    }
    const sum = weight[0]+weight[1]+weight[2]+weight[3];
    let fullness = 0;
    for (let k = 0; k < used; k++) fullness += plume[joint[k]] * weight[k];
    groom.setW(n, fullness / sum);
    skinIndex.setXYZW(n, ...joint);
    skinWeight.setXYZW(n, weight[0]/sum, weight[1]/sum, weight[2]/sum, weight[3]/sum);
    n++;
  }
  g.instanceCount = n;
  g.boundingSphere = surface.boundingSphere.clone();
  return g;
}

const fibreShader = `
attribute vec4 fibreRoot, fibreGroom;
attribute vec3 rootVertices;
attribute vec2 rootBary;
varying vec4 vFibre;
uniform vec2 uFibreLod;
uniform highp sampler2D uBrushState;
#ifdef FUR_TISSUE
  uniform highp sampler2D uTissueState;
#endif
uniform float uGuardLength, uAnimalScale, uCoatTime, uCoatRelax, uCoatRelease;
${palmDimpleGLSL}
// Use integral instance IDs so adjacent roots stay distinct on mobile GPUs.
float fibreRandom(uint k) {
  k = (k ^ (k >> 16u)) * 0x7feb352du;
  k = (k ^ (k >> 15u)) * 0x846ca68bu;
  return float(k ^ (k >> 16u)) * (1.0 / 4294967296.0);
}
void sampleBrush(float index, float w, inout vec3 bend, inout vec3 mark, inout vec3 shift, inout vec3 normalShift) {
  int texel = int(index)*2;
  ivec2 p = ivec2(texel % 128, texel / 128);
  #ifdef FUR_TISSUE
    shift += w * texelFetch(uTissueState,p,0).xyz;
    normalShift += w * texelFetch(uTissueState,p+ivec2(1,0),0).xyz;
  #endif
  vec4 pile = texelFetch(uBrushState, p + ivec2(1,0), 0);
  float age = max(0.0, uCoatTime - pile.w), hold = exp(-age/uCoatRelax);
  bend += w * hold * texelFetch(uBrushState, p, 0).xyz;
  mark += w * pile.xyz * vec3(hold, exp(-age/uCoatRelease), hold);
}`;

function materialFor(pet) {
  const source = pet.shells[0].material;
  const material = new THREE.MeshPhysicalMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: source.roughness,
    transparent: true, depthWrite: false, forceSinglePass: true,
    specularIntensity: .23, sheen: .39 * source.sheen, sheenColor: source.sheenColor, sheenRoughness: source.sheenRoughness });
  const lod = material.userData.fibreLod = new THREE.Vector2();
  if (pet.tissue?.texture) material.defines = { ...material.defines, FUR_TISSUE: "" };
  material.onBeforeCompile = shader => {
    filterCoatShadow(shader);
    if (pet.tissue?.texture) shader.uniforms.uTissueState = { value: pet.tissue.texture };
    Object.assign(shader.uniforms, pet.brush, { uBrushState: {value: pet.groom.texture},
      uGuardLength: {value: pet.spec.fur}, uAnimalScale: {value: pet.spec.scale}, uFibreLod: {value: lod} });
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\n" + fibreShader)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
      vec3 bend = vec3(0.), mark = vec3(0.), shift = vec3(0.), normalShift = vec3(0.);
      sampleBrush(rootVertices.x, rootBary.x, bend, mark, shift, normalShift);
      sampleBrush(rootVertices.y, rootBary.y, bend, mark, shift, normalShift);
      sampleBrush(rootVertices.z, 1.-rootBary.x-rootBary.y, bend, mark, shift, normalShift);
      vec3 root = fibreRoot.xyz+shift, bindUp = normalize(normal), up = normalize(normal+normalShift);
      vec3 turn = cross(bindUp,up);
      mat3 carry = mat3(1.);
      #ifdef FUR_TISSUE
        mat3 swing = mat3(0.,turn.z,-turn.y, -turn.z,0.,turn.x, turn.y,-turn.x,0.);
        carry += swing + (swing*swing)/max(.001,1.+dot(bindUp,up));
      #endif
      vec3 palmGradient;
      mark.y = max(mark.y, palmDimple(fibreRoot.xyz, bindUp, palmGradient));
      bend = carry*bend;
      palmGradient = carry*palmGradient;
      vec3 flow = carry*(fibreGroom.xyz - bindUp*dot(bindUp,fibreGroom.xyz));
      vec3 side = cross(up,flow);
      if (dot(side,side)<0.0001) side = cross(up,abs(up.y)<0.9 ? vec3(0.,1.,0.) : vec3(1.,0.,0.));
      side = normalize(side);
      uint guide = uint(gl_InstanceID) + 1u;
      float t = position.y, layer = position.z;
      float rnd = fibreRandom(guide*4u+uint(layer)), tuft = fibreRandom(guide+93881u);
      float base = 1.-step(.5,layer), tip = step(1.5,layer);
      float fan = (rnd-.5)*1.48;
      float curl = .12*sin(dot(fibreRoot.xyz,vec3(45.,61.,87.))/uAnimalScale) + (tuft-.5)*.23;
      float span = uGuardLength*fibreRoot.w;
      float longCoat = smoothstep(.006,.016,uGuardLength);
      float plume = min(1.,fibreGroom.w) * smoothstep(.46,1.18,fibreRoot.w);
      float tail = smoothstep(1.,2.,fibreGroom.w);
      float len = span * (.96 + .42*tuft + .52*(rnd-.5)) * (1. - .21*base + .18*tip);
      len *= mix(.6,1.,smoothstep(.23,.89,fibreRoot.w)) * (1.-.25*tail*(1.-longCoat));
      float raised = clamp(-.94*mark.x+.63*mark.z,0.,1.);
      float lift = clamp(mix(.46,.78,longCoat) + .42*plume + .90*raised + .29*mark.z
                         - .31*max(mark.x,0.) - .58*mark.y,.07,1.90);
      lift *= .73 + .36*fibreRandom(guide*4u+3u) + .15*rnd;
      // The tips of an upset lock gather while its anchored roots retain their spacing.
      float comb = min(1.,length(bend)*.66 + mark.z*.44);
      float gathered = mix(1.,.36,comb);
      vec3 down = vec3(0.,-1.,0.);
      vec3 drape = down - up*dot(down,up);
      vec3 lay = (1. + .37*tail)*flow + bend + (.08*longCoat+.12*plume)*drape;
      vec3 drift = side * (curl*mix(.70,1.,raised) + fan*mix(.088,.18,raised)*gathered);
      objectNormal = normalize(up - .48*bend + .13*side*(rnd-.5) - palmGradient*min(0.0035,0.65*span));
      vColor.rgb *= (.78 + .30*t + (.23+.10*raised)*(tuft-.5) + .17*(rnd-.5))
                   * (1.-.10*mark.x-.14*mark.y-.24*palmOcclusion(fibreRoot.xyz,bindUp)+.12*mark.z);
      vColor.rgb += vec3(.006,.0058,.0055)*smoothstep(.76,.98,tuft)*(.35+.65*raised)*t*t;
      `)
      .replace("#include <begin_vertex>", `
      vec3 transformed = root + side*fan*span*.29*mix(1.,gathered,t) + flow*(rnd-.5)*span*.28;
      transformed += span*(up*((.66+.24*raised)*mark.z-1.18*mark.y)+.65*bend*mark.y);
      transformed += len * (up*(.99*t-.46*t*t)*lift + lay*(1.08*t+.41*t*t) + drift*t*t);
      vec3 tangent = up*(.99-.92*t)*lift + lay*(1.08+.82*t) + drift*(2.*t);
      vec3 viewRoot = (modelViewMatrix*skinMatrix*vec4(root,1.)).xyz;
      vec3 viewNormal = normalize(normalMatrix*mat3(skinMatrix)*up);
      float grazing = 1.-abs(dot(viewNormal,normalize(viewRoot)));
      float rim = smoothstep(.45,.90,grazing);
      float opacity = min(1.,.09 + (.5+.13*base)*rim + .07*plume + .33*raised);
      float fade = smoothstep(0.,.17,1.-float(gl_InstanceID)/max(1.,uFibreLod.x));
      vFibre = vec4(position.x,t,rnd,opacity*fade*uFibreLod.y*(1.-.68*mark.y));
      // Orient the width across the projected shaft. A fixed tangent-plane strip
      // disappears edge-on, exactly where it should break up the silhouette.
      vec3 viewTangent = mat3(modelViewMatrix)*mat3(skinMatrix)*tangent;
      vec2 axis = viewTangent.xy - viewRoot.xy * (viewTangent.z / min(-.001,viewRoot.z));
      vec2 across = vec2(-axis.y,axis.x) * inversesqrt(dot(axis,axis)+.003);
      float width = span * (.124 + .17*base - .076*tip) * (.78+.44*rnd);
      width *= (1.-.5*t) * (.42+.58*rim) * (1.-.48*comb);
      `)
      .replace("#include <project_vertex>", `#include <project_vertex>
      gl_Position.xy += mat2(projectionMatrix) * across * (position.x * width);
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vFibre;")
      .replace("#include <color_fragment>", `#include <color_fragment>
      float t = vFibre.y, rnd = vFibre.z;
      // Recover lateral distance across the last triangular section, too.
      float s = vFibre.x / clamp((1.-t)/.33,.001,1.);
      float phase = (s + .09*sin(5.*t+6.*rnd)) * (10.+8.*rnd);
      float resolved = 1.-smoothstep(1.2,3.12,fwidth(phase));
      float strand = cos(phase) * resolved;
      float pixel = fwidth(s);
      float edge = (1.-smoothstep(.12,1.,abs(s))) * (1.-smoothstep(1.,4.,pixel));
      float taper = smoothstep(0.,.09,t)*(1.-smoothstep(.34,.99,t));
      diffuseColor.a *= vFibre.w * edge * taper * (.73+.27*strand);
      diffuseColor.rgb *= 1.+.21*strand;
      `)
      .replace("#include <normal_fragment_begin>",
      "#include <normal_fragment_begin>\n normal *= faceDirection;");
  };
  material.customProgramCacheKey = () => "campus-guard-coat-8";
  return material;
}

export function updateGuardCoat(pet, distance, own, screenDetail) {
  const near = distance / Math.sqrt(pet.spec.scale);
  if (!pet.guardCoat && near < 3.3 && screenDetail > .005) {
    const source = pet.shells[0];
    const count = Math.round(5700 + 1500 * pet.spec.scale);
    const g = own(fibreGeometry(source.geometry, count, pet.tissue, pet.spec));
    const hair = new THREE.SkinnedMesh(g, own(materialFor(pet)));
    hair.name = "guard-coat";
    hair.frustumCulled = false;
    hair.receiveShadow = source.receiveShadow;
    hair.bind(pet.skeleton, source.bindMatrix);
    pet.root.add(hair);
    pet.guardCoat = hair;
    pet.guardCount = g.instanceCount;
  }
  if (pet.guardCoat) {
    const density = (1 - THREE.MathUtils.smoothstep(near, 1.1, 3.3)) * screenDetail;
    const opacity = THREE.MathUtils.smoothstep(screenDetail, .005, .35) * (1 - THREE.MathUtils.smoothstep(near, 2.35, 3.3));
    const count = opacity > 0 ? Math.round(pet.guardCount * density) : 0;
    pet.guardCoat.visible = count > 0;
    pet.guardCoat.geometry.instanceCount = count;
    pet.guardCoat.material.userData.fibreLod.set(count, opacity);
  }
}
