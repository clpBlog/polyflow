// Small hand-built props for the campus easter eggs: primitives merged into a few vertex-coloured
// meshes, canvas sprites and a quiet synthesised sound bank. Nothing here is downloaded.
import { filterCoatShadow, underfurGLSL } from "./campusCoatTexture.js";
import { palmDimpleGLSL } from "./campusPetGroom.js";
import { createPetVoiceBank } from "./campusPetAudio.js";
import * as THREE from "three";

const SOUND_KEY = "polyflow.campusDroneSound";  // the drone's speaker switch mutes the pets and bells too
const UP = new THREE.Vector3(0, 1, 0);

/** Transformed primitives with per-vertex colour, joined into one non-indexed geometry. */
export class ToyMesh {
  constructor() { this.position = []; this.normal = []; this.color = []; this.uv = []; this.fur = []; }

  /**
   * `paint` is a colour or `(point, normal) => THREE.Color`, evaluated in this toy's own frame.
   * `uv` scales the primitive's texture coordinates to metres (for fur strands); `fur` is the coat
   * length there, 0 (bare: eyes, nose) to 1, or `(point, normal) => amount`.
   */
  add(geometry, matrix, paint, { uv = [1, 1], fur = 1 } = {}) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    if (flat !== geometry) geometry.dispose();
    flat.applyMatrix4(matrix);
    const { position, normal } = flat.attributes, uvs = flat.attributes.uv;
    const fixed = typeof paint === "function" ? null : new THREE.Color(paint);
    const p = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      const c = fixed || paint(p, n);
      this.position.push(p.x, p.y, p.z);
      this.normal.push(n.x, n.y, n.z);
      this.color.push(c.r, c.g, c.b);
      this.uv.push(uvs ? uvs.getX(i) * uv[0] : 0, uvs ? uvs.getY(i) * uv[1] : 0);
      this.fur.push(typeof fur === "function" ? fur(p, n) : fur);
    }
    flat.dispose();
    return this;
  }

  geometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.setAttribute("fur", new THREE.Float32BufferAttribute(this.fur, 1));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }
}

/** Placement matrix: translate to (x, y, z), rotate by Euler angles (XYZ), scale. */
export function place(x, y, z, { sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0 } = {}) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

/** Matrix that stands a primitive's +Y axis on the segment a→b, centred between them (no stretch). */
export function along(a, b) {
  const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b), dir = to.clone().sub(from).normalize();
  return new THREE.Matrix4().compose(from.add(to).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(UP, dir), new THREE.Vector3(1, 1, 1));
}

export const ball = (segments = 18, rings = 12) => new THREE.SphereGeometry(1, segments, rings);
export const lengthOf = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
/** Capsule spanning a→b with radius r. */
export const limb = (mesh, a, b, r, paint, sides = 10, fur = 1) =>
  mesh.add(new THREE.CapsuleGeometry(r, Math.max(0.001, lengthOf(a, b)), 3, sides), along(a, b), paint,
    { uv: [2 * Math.PI * r, lengthOf(a, b) + 2 * r], fur });
/** Ellipsoid centred at c with radii r (optionally rotated). */
export const blob = (mesh, c, r, paint, rotation = {}, detail = [18, 12], fur = 1) =>
  mesh.add(ball(...detail), place(c[0], c[1], c[2], { sx: r[0], sy: r[1], sz: r[2], ...rotation }), paint,
    { uv: [Math.PI * (r[0] + r[2]), Math.PI * r[1]], fur });

function canvas(width, height) {
  const element = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(width, height) : document.createElement("canvas");
  element.width = width;
  element.height = height;
  return element;
}

function texture(element) {
  const map = new THREE.CanvasTexture(element);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

let hair = null;
/** One random strand per texel; the shells keep a strand only where it is taller than the layer. */
export function hairTexture() {
  if (hair) return hair;
  const size = 256, data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([Math.random() ** 0.8 * 255, Math.random() * 255, 0, 255], i * 4);
  hair = new THREE.DataTexture(data, size, size);
  hair.wrapS = hair.wrapT = THREE.RepeatWrapping;
  hair.magFilter = THREE.NearestFilter;
  hair.minFilter = THREE.LinearMipmapLinearFilter;
  hair.generateMipmaps = true;
  hair.needsUpdate = true;
  return hair;
}

/**
 * Shell-textured fur. Each shell is the same surface pushed out along its rest normal by its share of
 * `length` (before any skinning, so fur follows a rig); strands thin out toward the tips and shade
 * darker at the roots. Shells are either instances of one InstancedMesh (`furry`) or, for skinned
 * meshes, separate meshes each given a fixed `layer`. Strands come from the `uv` (metres) or, with
 * `coatMap`, from tapered fibres sampled along the Blender groom. `fur` sets the local length, while
 * `groom` gives the direction towards the tips. A brush in bind space bends the hairs under the hand.
 */
export function furMaterial({ length = 0.012, shells = 12, density = 2, sheen = "#ffffff", droop = 0.3, layer = null, coatMap = null, brush = null, slant = 0 } = {}) {
  const material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, sheen: 0.64, sheenRoughness: 0.8, sheenColor: new THREE.Color(sheen) });
  if (coatMap && layer > 0) material.alphaToCoverage = true;
  const uniforms = {
    uFurLength: { value: length }, uFurShells: { value: shells }, uFurDroop: { value: droop }, uHair: { value: hairTexture() },
    uHairDensity: { value: density }, uFurLayer: { value: layer === null ? 0 : layer / Math.max(1, shells - 1) },
    uStrandDetail: { value: 1 },
    uFurSlant: { value: slant }, uCoatMap: { value: coatMap }
  };
  if (brush) Object.assign(uniforms, brush);
  material.userData.fur = uniforms;
  material.defines = { ...(layer === null ? {} : { FUR_LAYER: "" }), ...(coatMap ? { FUR_3D: "" } : {}) };
  material.onBeforeCompile = (shader) => {
    if (coatMap) filterCoatShadow(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
uniform float uFurLength;
uniform float uFurShells;
uniform float uFurDroop;
uniform float uFurLayer;
uniform float uFurSlant;
attribute float fur;
varying float vFurLayer;
varying float vFur;
varying vec2 vHairUv;
#ifdef FUR_3D
  attribute vec3 groom, coatBend, coatSlope;
  attribute vec4 coatPile;
  attribute float coatBody;
  varying float vBodyCover;
  attribute vec3 coatAtlas;
  varying vec3 vCoatAtlas;
  ${uniforms.uTissueState?.value ? "#define FUR_TISSUE" : ""}
  #ifdef FUR_TISSUE
    uniform highp sampler2D uTissueState;
  #endif
  uniform float uCoatTime, uCoatRelax, uCoatRelease;
  ${palmDimpleGLSL}
  varying vec3 vRest, vGroom, vCoatUp, vNapView;
  varying vec3 vCoatMark;
#endif`)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
  #ifdef FUR_3D
    float brushAge = max(0.0, uCoatTime - coatPile.w);
    float brushHold = exp(-brushAge / uCoatRelax);
    vec3 bend = coatBend * brushHold;
    vec3 coatRest = position, bindUp = normalize(normal);
    mat3 carry = mat3(1.);
    #ifdef FUR_TISSUE
      // CPU skin is deformed before skeletal posing. Recover the original point
      // for pigment, palm and nap lookup without reserving extra vertex attributes.
      int tissueTexel = gl_VertexID*2;
      ivec2 address = ivec2(tissueTexel % 128,tissueTexel / 128);
      coatRest -= texelFetch(uTissueState,address,0).xyz;
      bindUp = normalize(normal-texelFetch(uTissueState,address+ivec2(1,0),0).xyz);
      vec3 deformUp = normalize(normal), turn = cross(bindUp,deformUp);
      mat3 swing = mat3(0.,turn.z,-turn.y, -turn.z,0.,turn.x, turn.y,-turn.x,0.);
      carry += swing + (swing*swing)/max(.001,1.+dot(bindUp,deformUp));
    #endif
    vec3 palmGradient;
    float palm = palmDimple(coatRest,bindUp,palmGradient);
    objectNormal = normalize(objectNormal - carry*(palmGradient*min(.0035,.65*uFurLength*fur) + coatSlope*brushHold + bend*.22));
  #endif`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
  #ifdef FUR_LAYER
    vFurLayer = uFurLayer;
  #else
    vFurLayer = float(gl_InstanceID) / max(1.0, uFurShells - 1.0);
  #endif
  vFur = fur;
  vHairUv = uv;
  float furNormal = length(normal);
  vec3 furUp = furNormal > 1e-5 ? normal / furNormal : vec3(0.0, 1.0, 0.0);
  float furLift = vFurLayer * uFurLength * fur;
  #ifdef FUR_3D
    vCoatUp = bindUp;
    vBodyCover = coatBody;
    vCoatAtlas = coatAtlas;
    vec3 lay = groom - bindUp*dot(groom,bindUp);
    // The skin rebounds first. The part, directional sheen and raised guard hairs settle more slowly.
    vCoatMark = coatPile.xyz * vec3(brushHold, exp(-brushAge / uCoatRelease), brushHold);
    vCoatMark.y = max(vCoatMark.y, palm);
    float span = uFurLength * fur;
    // Draw the roots with the skin and advect their visible tips with the sliding palm.
    vRest = coatRest - bend * span * .86;
    vGroom = lay + bend;
    vec3 deformedNap = carry*vGroom;
    vNapView = mat3(modelViewMatrix) *
    #ifdef USE_SKINNING
      mat3(skinMatrix) *
    #endif
      deformedNap;
    float ruffled = clamp(-.94*vCoatMark.x + .63*vCoatMark.z,0.,1.);
    float vPileHeight = span * ((.66+.24*ruffled)*vCoatMark.z - 1.18*vCoatMark.y);
    furLift *= clamp(.30 + .12*smoothstep(.006,.016,uFurLength) + .63*ruffled
                   - .18*max(0.,vCoatMark.x) - .17*vCoatMark.y, .08, 1.55);
    transformed += furUp*vPileHeight + span*.65*(carry*bend)*vCoatMark.y;
    transformed += deformedNap * (furLift * vFurLayer * uFurSlant);
  #endif
  transformed += furUp * furLift;
  transformed.y -= vFurLayer * furLift * uFurDroop;`)
      .replace("#include <skinning_vertex>", `#include <skinning_vertex>
  #if defined(FUR_TISSUE) && defined(USE_COLOR)
    // The lawn occludes sky light under planted pads, chest and hocks.
    // Sample height after posing so lifted paws return to full illumination.
    float groundLight = smoothstep(0., .03 + 2. * uFurLength, transformed.y);
    vColor.rgb *= mix(vec3(.48,.50,.43),vec3(1.),groundLight);
  #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
uniform sampler2D uHair;
uniform float uHairDensity, uFurLength;
uniform sampler2D uSaddle;
uniform vec3 uSaddleCenter, uSaddleRadius;
uniform float uHasSaddle, uStrandDetail;
varying float vFurLayer;
varying float vFur;
varying vec2 vHairUv;
#ifdef FUR_3D
  varying float vBodyCover;
  varying vec3 vCoatAtlas;
  uniform sampler2D uMarkings;
  uniform float uHasMarkings;
  varying vec3 vRest, vGroom, vCoatUp, vNapView;
  varying vec3 vCoatMark;
  ${palmDimpleGLSL}
  ${underfurGLSL}
#endif`)
      .replace("#include <color_fragment>", `#include <color_fragment>
  #ifdef FUR_3D
    vec3 pattern = texture2D(uMarkings, vCoatAtlas.xy).rgb;
    diffuseColor.rgb = mix(diffuseColor.rgb, pattern, .91*vCoatAtlas.z*uHasMarkings);
    float longCoat = smoothstep(.006,.016,uFurLength);
    vec4 strand = underfur(vRest*(uHairDensity / mix(232.,300.,longCoat)), normalize(vCoatUp), vGroom);
    if (vFurLayer > 0.001) {
      float cutoff = mix(.32,.84,vFurLayer), edge = min(.10,.018+.68*fwidth(strand.b));
      float coverage = smoothstep(cutoff-edge,cutoff+edge,strand.b);
      if (vFur < .04 || coverage < .14) discard;
      diffuseColor.a *= coverage * mix(1.,.72,vFurLayer);
    }
    float aligned = max(0.,vCoatMark.x);
    float bristle = clamp(-.94*vCoatMark.x + .63*vCoatMark.z,0.,1.);
    // Unwrap the back as a single photograph around the ribs. These coordinates
    // are attached to the neutral skin, so pressing or drawing the pelt carries
    // the visible colour, individual fibres and broader sheen together.
    vec3 rib = (vRest-uSaddleCenter)/uSaddleRadius;
    float mantleAngle = atan(rib.z,rib.y);
    vec2 saddleUV = vec2(.50-.43*rib.x, .50-.30*mantleAngle);
    float saddleWeight = vBodyCover * uHasSaddle * (1.-smoothstep(.95,1.27,abs(rib.x)))
      * (1.-smoothstep(1.36,1.72,abs(mantleAngle))) * smoothstep(.14,.52,vFur);
    vec2 peltTone = texture2D(uSaddle,clamp(saddleUV,.003,.997)).rg - .50;
    float lock = strand.a-.48;
    // R already contains some lock-scale brightness. Separate the fibres so a
    // resting coat shows individual fine hairs without deep troughs between locks.
    float filament = (strand.r-.49) - .69*lock;
    float rootCleft = (1.-smoothstep(.20,.49,strand.r))*(1.-.38*smoothstep(.30,.65,strand.a));
    float fibreLight = filament*(mix(.84,.98,longCoat) + .41*bristle - .22*aligned)
      + lock*(mix(.32,.49,longCoat) + .63*bristle) - (.023+.11*bristle)*rootCleft;
    float hairTip = smoothstep(.55,.87,strand.r)*smoothstep(.39,.75,strand.g);
    float fibreGlint = hairTip*(.66+.50*bristle) + .16*smoothstep(.53,.81,strand.a);
    float fibreRelief = min(1.25,vFur)*(.22*strand.g + (mix(.13,.23,longCoat)+.45*bristle)*lock)/uHairDensity;
    float rootShade = mix(0.86, 1.07, vFurLayer);
    float palmShade = palmOcclusion(vRest, normalize(vCoatUp));
    float brushLight = -.06*aligned + .075*bristle - .13*vCoatMark.y - .31*palmShade + .045*vCoatMark.z;
    vec3 tip = mix(vec3(.036,.040,.045),.083*sqrt(diffuseColor.rgb)+vec3(.013),
      smoothstep(.04,.32,max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b))));
    float pigment = dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
    float darkCoat = 1.-smoothstep(.045,.16,pigment);
    float laidCoat = max(saddleWeight,.92*darkCoat*uHasSaddle);
    float opticalGain = exp2(dot(peltTone, mix(vec2(2.7,1.85),vec2(7.8,4.5),darkCoat)));
    diffuseColor.rgb = mix(diffuseColor.rgb, pigment*vec3(.95,.92,.89), .34*darkCoat*uHasSaddle);
    diffuseColor.rgb *= mix(1.,opticalGain,saddleWeight);
    diffuseColor.rgb *= max(.13,1.0 + min(1.0, vFur) * (rootShade - 1.0 + fibreLight*(1.-.80*saddleWeight) + brushLight));
    diffuseColor.rgb += tip*hairTip*min(1.,vFur)*(.62+.42*bristle)*(1.-.98*laidCoat);
    fibreGlint *= 1.-.92*laidCoat;
    fibreRelief *= (1.-.70*saddleWeight)*uStrandDetail;
  #else
    vec2 strand = texture2D(uHair, vHairUv * uHairDensity).rg;
    if (vFurLayer > 0.001 && (vFur < 0.05 || strand.r < 0.1 + vFurLayer * (0.9 - 0.25 * (1.0 - min(vFur, 1.0))))) discard;
    diffuseColor.rgb *= mix(0.52, 1.06, pow(vFurLayer, 0.6)) * mix(0.86, 1.12, strand.g);
  #endif`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
  #ifdef FUR_3D
    // Small ridges across the nap catch the scene lights. Filtered samples lose relief at distance.
    vec3 dpdx = dFdx(-vViewPosition), dpdy = dFdy(-vViewPosition);
    vec3 acrossX = cross(dpdy, normal), acrossY = cross(normal, dpdx);
    float det = dot(dpdx, acrossX);
    vec3 relief = (dFdx(fibreRelief) * acrossX + dFdy(fibreRelief) * acrossY) * sign(det) / max(abs(det), 1e-10);
    normal = normalize(normal - relief / max(1.0, length(relief) * 1.28));
  #endif`)
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
  #if defined(FUR_3D) && defined(USE_SHEEN)
    vec3 napView = vNapView*inversesqrt(max(.0001,dot(vNapView,vNapView)));
    float facingNap = 1.-abs(dot(napView,normalize(vViewPosition)));
    material.sheenColor *= .82 + .58*facingNap + .40*fibreGlint + .20*aligned;
    material.sheenColor += vec3(.09,.096,.10)*fibreGlint;
    material.sheenColor *= 1.-.77*laidCoat;
    material.specularColor *= 1.-.70*laidCoat;
    material.sheenRoughness = clamp(material.sheenRoughness - .17*fibreGlint, .38, .96);
  #endif`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
  #if defined(FUR_3D) && defined(USE_SHEEN) && NUM_DIR_LIGHTS > 0
    // Longitudinal reflection from the laid shafts makes a broad moving highlight
    // across the shoulder and flank. Upright locks break it into shorter glints.
    vec3 sun = directionalLights[0].direction;
    vec3 halfDir = normalize(sun + normalize(vViewPosition));
    float along = dot(napView,halfDir)-.12;
    float acrossNap = exp(-along*along*(3.5+2.5*bristle));
    float lit = max(dot(normalize(vNormal),sun),0.);
    float shade = clamp(dot(reflectedLight.directDiffuse,vec3(.21,.72,.07)) /
      max(.01,dot(material.diffuseColor,vec3(.21,.72,.07))*(.16+.40*lit)),0.,1.);
    vec3 coatLustre = mix(vec3(.85,.87,.91),material.sheenColor,.38);
    reflectedLight.directSpecular += directionalLights[0].color*coatLustre*acrossNap*sqrt(lit)*shade
      * (.023+.017*aligned)*(1.-.60*bristle)*min(1.,vFur)*(1.-.76*laidCoat);
  #endif`);
  };
  material.customProgramCacheKey = () => uniforms.uTissueState?.value ? "campus-underfur-14-tissue" : "campus-underfur-14";
  return material;
}

/** A furred mesh: `shells` instances of the same geometry, one per fur layer. */
export function furry(geometry, material, shells = material.userData.fur?.uFurShells.value || 12) {
  const mesh = new THREE.InstancedMesh(geometry, material, shells);
  const identity = new THREE.Matrix4();
  for (let i = 0; i < shells; i++) mesh.setMatrixAt(i, identity);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** An eyeball's surface: iris round the front (+x), with a slit or round pupil and a darker limbal ring. */
export function eyeTexture(iris = "#a9c24a", { slit = false, pupil = 0.38 } = {}) {
  const c = canvas(128, 64), g = c.getContext("2d"), tint = new THREE.Color(iris);
  // Most of the exposed globe is iris. A pigmented rim closes into the surrounding socket.
  g.fillStyle = "#30271f";
  g.fillRect(0, 0, 128, 64);
  const ring = g.createRadialGradient(64, 32, 2, 64, 32, 29);
  ring.addColorStop(0, "#" + tint.clone().offsetHSL(0, 0.05, 0.16).getHexString());
  ring.addColorStop(0.65, "#" + tint.getHexString());
  ring.addColorStop(0.91, "#" + tint.clone().multiplyScalar(0.38).getHexString());
  ring.addColorStop(1, "#30271f");
  g.fillStyle = ring;
  g.beginPath();
  g.ellipse(64, 32, 29, 29, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "rgba(255,255,255,0.12)";
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * 7, 32 + Math.sin(a) * 7);
    g.lineTo(64 + Math.cos(a) * (21 + i % 3), 32 + Math.sin(a) * (21 + i % 3));
    g.stroke();
  }
  g.fillStyle = "#070605";
  g.beginPath();
  if (slit) g.ellipse(64, 32, 4, 19, 0, 0, Math.PI * 2);
  else g.ellipse(64, 32, 27 * pupil, 27 * pupil, 0, 0, Math.PI * 2);
  g.fill();
  return texture(c);
}

/** A short spoken word ("喵～", "Woof!") as a sprite texture; returns the map and its aspect. */
export function wordTexture(text) {
  const font = '700 44px "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif';
  const probe = canvas(8, 8).getContext("2d");
  probe.font = font;
  const width = Math.ceil(probe.measureText(text).width + 28), c = canvas(width, 64), g = c.getContext("2d");
  g.font = font;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.lineWidth = 8;
  g.strokeStyle = "rgba(40,28,22,0.72)";
  g.strokeText(text, width / 2, 34);
  g.fillStyle = "#fffaf0";
  g.fillText(text, width / 2, 34);
  return { map: texture(c), aspect: width / 64 };
}

/** Soft round contact shadow for a toy standing on the turf. */
export function shadowTexture() {
  const c = canvas(64, 64), g = c.getContext("2d"), gradient = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  gradient.addColorStop(0, "rgba(12,20,10,0.5)");
  gradient.addColorStop(0.55, "rgba(12,20,10,0.24)");
  gradient.addColorStop(1, "rgba(12,20,10,0)");
  g.fillStyle = gradient;
  g.fillRect(0, 0, 64, 64);
  return texture(c);
}

export function heartTexture() {
  const c = canvas(64, 64), g = c.getContext("2d");
  g.translate(32, 35);
  g.beginPath();
  g.moveTo(0, 20);
  g.bezierCurveTo(-30, 2, -24, -24, 0, -10);
  g.bezierCurveTo(24, -24, 30, 2, 0, 20);
  g.fillStyle = "#ff5f86";
  g.shadowColor = "rgba(255,255,255,0.9)";
  g.shadowBlur = 5;
  g.fill();
  g.shadowBlur = 0;
  g.fillStyle = "rgba(255,255,255,0.75)";
  g.beginPath();
  g.ellipse(-10, -8, 5, 3.4, -0.6, 0, Math.PI * 2);
  g.fill();
  return texture(c);
}

/** Four-pointed twinkle with a warm halo, for gifts, sleigh sparkles and the star on the tree. */
export function sparkleTexture() {
  const c = canvas(64, 64), g = c.getContext("2d"), halo = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  halo.addColorStop(0, "rgba(255,248,214,1)");
  halo.addColorStop(0.18, "rgba(255,226,140,0.7)");
  halo.addColorStop(1, "rgba(255,200,90,0)");
  g.fillStyle = halo;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = "rgba(255,255,240,0.95)";
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4, r = i % 2 ? 4 : 30;
    g.lineTo(32 + Math.cos(angle) * r, 32 + Math.sin(angle) * r);
  }
  g.closePath();
  g.fill();
  return texture(c);
}

export function letterTexture(text, color = "#eef6ff") {
  const c = canvas(64, 64), g = c.getContext("2d");
  g.font = "italic 700 46px Georgia, serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineWidth = 6;
  g.strokeStyle = "rgba(30,40,70,0.55)";
  g.strokeText(text, 32, 34);
  g.fillStyle = color;
  g.fillText(text, 32, 34);
  return texture(c);
}

/** A rounded speech bubble with up to three lines; returns the texture and its aspect (w/h). */
export function bubbleTexture(lines) {
  const font = '600 34px "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif';
  const probe = canvas(8, 8).getContext("2d");
  probe.font = font;
  const width = Math.ceil(Math.min(900, Math.max(...lines.map((line) => probe.measureText(line).width)) + 56));
  const height = 34 + lines.length * 46 + 26;
  const c = canvas(width, height), g = c.getContext("2d"), r = 26, h = height - 22;
  g.fillStyle = "rgba(255,253,247,0.97)";
  g.strokeStyle = "rgba(143,19,41,0.85)";
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(r, 2);
  g.arcTo(width - 2, 2, width - 2, h, r);
  g.arcTo(width - 2, h, 2, h, r);
  g.lineTo(width / 2 + 16, h);
  g.lineTo(width / 2, height - 3);
  g.lineTo(width / 2 - 8, h);
  g.arcTo(2, h, 2, 2, r);
  g.arcTo(2, 2, width - 2, 2, r);
  g.closePath();
  g.fill();
  g.stroke();
  g.font = font;
  g.fillStyle = "#3a1f1a";
  g.textAlign = "center";
  g.textBaseline = "middle";
  lines.forEach((line, i) => g.fillText(line, width / 2, 30 + 23 + i * 46 - 6));
  return { map: texture(c), aspect: width / height };
}

const handPath = "M11 17.5V9a1.9 1.9 0 0 1 3.8 0v6.2V7.1a1.9 1.9 0 0 1 3.8 0v8.1V8.6a1.9 1.9 0 0 1 3.8 0v7.2-3.4a1.9 1.9 0 0 1 3.8 0V20c0 5.4-3.5 9.3-8.8 9.3-3.6 0-5.6-1.6-7.6-4.6L6.1 19.8a2 2 0 0 1 3.1-2.5Z";
function handCursor(fill, extra = "") {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'>${extra}<path d='${handPath}' fill='${fill}' stroke='#6b3f2a' stroke-width='1.6' stroke-linejoin='round'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 17 18`;
}
/** Open palm over a pettable animal; a pressed palm with motion marks while stroking. */
export const PET_CURSOR = handCursor("#fff1df") + ", grab";
export const PETTING_CURSOR = handCursor("#ffd9c2", "<path d='M3 9.5c1.2-1.6 2.6-2.4 4.2-2.6M2.6 14c.8-1 1.7-1.5 2.8-1.6' stroke='#ff7d9a' stroke-width='1.6' fill='none' stroke-linecap='round'/>") + ", grabbing";

/** Additive camera-facing glow or twinkle. */
export function glowSprite(map, color = 0xffffff, size = 1, opacity = 1) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  sprite.scale.setScalar(size);
  return sprite;
}

/** Short-lived floating sprites (hearts, snoozing z's) drawn from a fixed pool. */
export class SpritePool {
  constructor(parent, map, count, { size = 0.14, additive = false } = {}) {
    this.items = Array.from({ length: count }, () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, toneMapped: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
      sprite.visible = false;
      parent.add(sprite);
      return { sprite, life: 0, age: 0, velocity: new THREE.Vector3(), size, sway: 0 };
    });
    this.next = 0;
  }

  spawn(position, { velocity = [0, 0.5, 0], life = 1.4, size, sway = 0.6 } = {}) {
    const item = this.items[this.next];
    this.next = (this.next + 1) % this.items.length;
    item.sprite.position.copy(position);
    item.velocity.set(...velocity);
    item.life = life;
    item.age = 0;
    item.sway = sway * (Math.random() < 0.5 ? -1 : 1);
    item.base = size ?? item.size;
    item.sprite.visible = true;
    item.sprite.scale.setScalar(0.01);
    return item;
  }

  /** Advances every live sprite; true while any is still on screen. */
  step(dt) {
    let live = false;
    for (const item of this.items) {
      if (!item.sprite.visible) continue;
      item.age += dt;
      const t = item.age / item.life;
      if (t >= 1) { item.sprite.visible = false; continue; }
      live = true;
      item.sprite.position.addScaledVector(item.velocity, dt);
      item.sprite.position.x += Math.sin(item.age * 5) * item.sway * dt * 0.25;
      item.sprite.scale.setScalar(item.base * Math.min(1, t * 6) * (1 + 0.25 * t));
      item.sprite.material.opacity = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
    }
    return live;
  }

  clear() { for (const item of this.items) item.sprite.visible = false; }
}

/** Point bursts for confetti and fireworks: preallocated, coloured per particle, falling under gravity. */
export class Burst {
  constructor(parent, map, capacity = 600, { size = 0.16, additive = false } = {}) {
    this.capacity = capacity;
    this.position = new Float32Array(capacity * 3);
    this.color = new Float32Array(capacity * 3);
    this.velocity = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.age = new Float32Array(capacity);
    this.tint = new Float32Array(capacity * 3);
    this.gravity = new Float32Array(capacity);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("color", new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.points = new THREE.Points(geometry, new THREE.PointsMaterial({ map, size, vertexColors: true, transparent: true,
      depthWrite: false, sizeAttenuation: true, toneMapped: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.next = 0;
    this.live = 0;
    parent.add(this.points);
  }

  emit(origin, count, { speed = 3, up = 2.5, colors = [0xffffff], life = 1.6, gravity = 6, spread = 1 } = {}) {
    const tint = new THREE.Color();
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % this.capacity;
      const theta = Math.random() * Math.PI * 2, phi = Math.acos(2 * Math.random() - 1), s = speed * (0.45 + 0.55 * Math.random());
      this.position.set([origin.x, origin.y, origin.z], i * 3);
      this.velocity.set([Math.sin(phi) * Math.cos(theta) * s * spread, Math.cos(phi) * s * 0.6 + up, Math.sin(phi) * Math.sin(theta) * s * spread], i * 3);
      tint.set(colors[n % colors.length]);
      this.tint.set([tint.r, tint.g, tint.b], i * 3);
      this.life[i] = life * (0.7 + 0.3 * Math.random());
      this.age[i] = 0;
      this.gravity[i] = gravity;
    }
    this.live = this.capacity;
    this.points.visible = true;
  }

  step(dt) {
    if (!this.points.visible) return false;
    let alive = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.age[i] >= this.life[i]) { this.color.set([0, 0, 0], i * 3); this.position[i * 3 + 1] = -1e4; continue; }
      this.age[i] += dt;
      const k = i * 3, fade = Math.max(0, 1 - this.age[i] / this.life[i]);
      this.velocity[k + 1] -= this.gravity[i] * dt;
      this.velocity[k] *= 1 - 1.2 * dt;
      this.velocity[k + 2] *= 1 - 1.2 * dt;
      this.position[k] += this.velocity[k] * dt;
      this.position[k + 1] += this.velocity[k + 1] * dt;
      this.position[k + 2] += this.velocity[k + 2] * dt;
      const twinkle = 0.75 + 0.25 * Math.sin(this.age[i] * 30 + i);
      this.color[k] = this.tint[k] * fade * twinkle;
      this.color[k + 1] = this.tint[k + 1] * fade * twinkle;
      this.color[k + 2] = this.tint[k + 2] * fade * twinkle;
      alive++;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
    if (!alive) this.points.visible = false;
    return alive > 0;
  }
}

/** Chain of points drawn as a smooth tapered tube with a rounded tip; rebuilt in place every frame. */
export class TailTube {
  constructor(material, { segments = 14, sides = 8, radius = [0.026, 0.016], length = 0.3, paint = () => new THREE.Color(0xffffff) } = {}) {
    this.segments = segments;
    this.sides = sides;
    this.radius = radius;
    const rings = segments + 1, count = rings * sides + 1;
    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3), uvs = new Float32Array(count * 2), fur = new Float32Array(count).fill(1), index = [];
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < sides; j++) {
        const c = paint(i / segments, (j / sides) * Math.PI * 2);
        colors.set([c.r, c.g, c.b], (i * sides + j) * 3);
        uvs.set([(i / segments) * length, (j / sides) * 2 * Math.PI * radius[0]], (i * sides + j) * 2);
        if (i < segments) {
          const a = i * sides + j, b = i * sides + ((j + 1) % sides), d = a + sides, e = b + sides;
          index.push(a, d, b, b, d, e);
        }
      }
    }
    const tip = rings * sides, end = paint(1, 0);
    colors.set([end.r, end.g, end.b], tip * 3);
    for (let j = 0; j < sides; j++) index.push(segments * sides + j, tip, segments * sides + ((j + 1) % sides));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("normal", new THREE.BufferAttribute(this.normals, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute("fur", new THREE.BufferAttribute(fur, 1));
    geometry.setIndex(index);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.5);
    this.geometry = geometry;
    this.mesh = material ? new THREE.Mesh(geometry, material) : null;
    this.curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)], false, "centripetal");
    this.point = new THREE.Vector3();
    this.tangent = new THREE.Vector3();
    this.normal = new THREE.Vector3();
    this.binormal = new THREE.Vector3();
  }

  /** Lay the tube along `points` (local Vector3s, base first). */
  update(points) {
    const { segments, sides, positions, normals, curve, point, tangent, normal, binormal } = this;
    curve.points = points;
    const [r0, r1] = this.radius;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      curve.getPoint(t, point);
      curve.getTangent(t, tangent);
      if (i === 0) {
        normal.set(0, 1, 0);
        if (Math.abs(normal.dot(tangent)) > 0.9) normal.set(1, 0, 0);
      }
      // Parallel transport keeps the colour seam from twisting as the tail bends.
      binormal.crossVectors(tangent, normal).normalize();
      normal.crossVectors(binormal, tangent).normalize();
      const round = t > 0.86 ? Math.sqrt(Math.max(0, 1 - ((t - 0.86) / 0.14) ** 2)) : 1;
      const r = (r0 + (r1 - r0) * t) * (0.35 + 0.65 * round);
      for (let j = 0; j < sides; j++) {
        const a = (j / sides) * Math.PI * 2, cos = Math.cos(a), sin = Math.sin(a), k = (i * sides + j) * 3;
        const nx = normal.x * cos + binormal.x * sin, ny = normal.y * cos + binormal.y * sin, nz = normal.z * cos + binormal.z * sin;
        positions[k] = point.x + nx * r;
        positions[k + 1] = point.y + ny * r;
        positions[k + 2] = point.z + nz * r;
        normals[k] = nx;
        normals[k + 1] = ny;
        normals[k + 2] = nz;
      }
    }
    const tip = (segments + 1) * sides * 3;
    positions[tip] = point.x + tangent.x * r1 * 0.35;
    positions[tip + 1] = point.y + tangent.y * r1 * 0.35;
    positions[tip + 2] = point.z + tangent.z * r1 * 0.35;
    normals.set([tangent.x, tangent.y, tangent.z], tip);
    const geometry = this.geometry;
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.normal.needsUpdate = true;
    geometry.boundingSphere.center.copy(points[0]);
  }
}

/** Ray against an ellipsoid (centre c, radii r) in the same frame; nearest positive distance or null. */
export function rayEllipsoid(origin, direction, c, r) {
  const ox = (origin.x - c.x) / r.x, oy = (origin.y - c.y) / r.y, oz = (origin.z - c.z) / r.z;
  const dx = direction.x / r.x, dy = direction.y / r.y, dz = direction.z / r.z;
  const a = dx * dx + dy * dy + dz * dz, b = 2 * (ox * dx + oy * dy + oz * dz), k = ox * ox + oy * oy + oz * oz - 1;
  const disc = b * b - 4 * a * k;
  if (disc < 0) return null;
  const root = Math.sqrt(disc), t0 = (-b - root) / (2 * a), t1 = (-b + root) / (2 * a);
  return t0 > 0 ? t0 : t1 > 0 ? t1 : null;
}

/** Whether the visitor has muted the campus speakers (shared with the drone's rotor sound). */
export function campusSoundMuted(win, scene) {
  if (scene?.droneAudio) return scene.droneAudio.muted;
  try { return win.localStorage.getItem(SOUND_KEY) === "off"; } catch { return false; }
}

const NOTE = { C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, C6: 1046.5, E6: 1318.5, G6: 1568, C7: 2093 };
// The opening of "Jingle Bells" (J. Pierpont, 1857; public domain), in beats.
const JINGLE = [["E5", 1], ["E5", 1], ["E5", 2], ["E5", 1], ["E5", 1], ["E5", 2], ["E5", 1], ["G5", 1], ["C5", 1.5], ["D5", 0.5], ["E5", 3]];

/**
 * Purring, panting, sleigh bells and chimes, all synthesised. The context opens on the first sound
 * a gesture asks for, follows the scene's visibility and stays silent while the speakers are muted.
 */
export function createToySound(win, isMuted = () => false, { context = null } = {}) {
  const Audio = win.AudioContext || win.webkitAudioContext;
  let ctx = null, master = null, noise = null, bells = null, petVoices = null, primed = false, failed = false, disposed = false, active = true;
  const loops = new Map();
  function petBank() {
    if (!primed || !open()) return null;
    return petVoices ||= createPetVoiceBank(ctx, master, noiseBuffer);
  }

  function open() {
    if (disposed || failed || (!Audio && !context) || !active || isMuted()) return null;
    if (!ctx) {
      try {
        ctx = context || new Audio();
        master = ctx.createGain();
        master.gain.value = 0.55;
        master.connect(ctx.destination);
      } catch {
        failed = true;
        return null;
      }
    }
    if (ctx.state === "suspended" && !ctx.startRendering) ctx.resume().catch(() => {});
    return ctx;
  }

  function noiseBuffer() {
    if (noise) return noise;
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return noise;
  }

  function bellBuffer() {
    if (bells) return bells;
    const rate = ctx.sampleRate, length = Math.ceil(rate * 2.4);
    bells = ctx.createBuffer(1, length, rate);
    const data = bells.getChannelData(0);
    for (let start = 0; start < length; start += Math.floor(rate * (0.07 + Math.random() * 0.05))) {
      const tones = Array.from({ length: 4 }, () => 2600 + Math.random() * 3800), decay = rate * (0.05 + Math.random() * 0.06);
      const level = 0.12 + Math.random() * 0.12;
      for (let i = 0; i < decay * 4 && start + i < length; i++) {
        const envelope = Math.exp(-i / decay) * level;
        let sum = 0;
        for (const f of tones) sum += Math.sin((2 * Math.PI * f * i) / rate);
        data[start + i] += sum * envelope * 0.25;
      }
    }
    for (let i = 0; i < 200; i++) { data[i] *= i / 200; data[length - 1 - i] *= i / 200; }
    return bells;
  }

  function glide(param, value, seconds = 0.2) {
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + seconds);
  }

  const voices = {
    sleigh() {
      const source = ctx.createBufferSource(), out = ctx.createGain();
      source.buffer = bellBuffer();
      source.loop = true;
      out.gain.value = 0;
      source.connect(out).connect(master);
      source.start();
      return { out, nodes: [source], gain: 0.9 };
    }
  };

  /** Continuous voice at level 0–1; 0 fades it out. */
  function level(name, value, pan = 0) {
    if (name === "purr" || name === "pant") {
      if (!active || isMuted()) { petVoices?.hush(); return; }
      const bank = value > .008 ? petBank() : petVoices;
      bank?.breath(name, value, pan);
      return;
    }
    const voice = loops.get(name);
    if (!(value > 0.001) || !active || isMuted()) {
      if (voice && voice.level > 0) { glide(voice.out.gain, 0, 0.25); voice.level = 0; }
      return;
    }
    if (!voice && !open()) return;
    const v = voice || loops.set(name, { ...voices[name](), level: 0 }).get(name);
    if (Math.abs(v.level - value) < 0.02) return;
    v.level = value;
    glide(v.out.gain, value * v.gain, 0.18);
  }

  function bell(freq, at, gain = 0.15, decay = 1) {
    for (const [ratio, amount, fall] of [[1, 1, 1], [2.76, 0.4, 0.42], [5.4, 0.16, 0.22]]) {
      const osc = ctx.createOscillator(), amp = ctx.createGain(), end = at + decay * fall;
      osc.frequency.value = freq * ratio;
      amp.gain.setValueAtTime(0.0001, at);
      amp.gain.exponentialRampToValueAtTime(gain * amount, at + 0.008);
      amp.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(amp).connect(master);
      osc.start(at);
      osc.stop(end + 0.05);
    }
  }

  function thump(at, from = 190, to = 70, gain = 0.4, decay = 0.18) {
    const osc = ctx.createOscillator(), amp = ctx.createGain();
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + decay);
    amp.gain.setValueAtTime(gain, at);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(amp).connect(master);
    osc.start(at);
    osc.stop(at + decay + 0.05);
  }

  function hiss(at, { frequency = 1800, q = 0.7, gain = 0.2, decay = 0.25, type = "bandpass" } = {}) {
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), amp = ctx.createGain();
    source.buffer = noiseBuffer();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    amp.gain.setValueAtTime(gain, at);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    source.connect(filter).connect(amp).connect(master);
    source.start(at, Math.random());
    source.stop(at + decay + 0.05);
  }

  return {
    level,
    /** Open (or resume) the context; call from inside a user gesture. */
    prime() { primed = true; open(); },
    brush(options) { petBank()?.stroke(options); },
    releaseBrush() { petVoices?.releaseBrush(); },
    meow(options) { return petBank()?.meow(options) || 0; },
    bark(options) { return petBank()?.bark(options) || 0; },
    jingle() {
      if (!open()) return;
      let t = ctx.currentTime + 0.05;
      for (const [note, beats] of JINGLE) { bell(NOTE[note], t, 0.13, 0.9); t += beats * 0.16; }
      for (let i = 0; i < 14; i++) hiss(ctx.currentTime + 0.05 + i * 0.16, { frequency: 7600, q: 0.6, gain: 0.05, decay: 0.07, type: "highpass" });
    },
    chime() {
      if (!open()) return;
      const t = ctx.currentTime + 0.03;
      thump(t, 240, 90, 0.25, 0.12);
      hiss(t, { frequency: 900, gain: 0.12, decay: 0.08 });
      ["C6", "E6", "G6", "C7"].forEach((note, i) => bell(NOTE[note], t + 0.08 + i * 0.075, 0.11, 0.8));
    },
    pat(kind = "cat") {
      petBank()?.pat(kind);
    },
    boom() {
      if (!open()) return;
      const t = ctx.currentTime + 0.02;
      thump(t, 120, 38, 0.5, 0.7);
      hiss(t, { frequency: 420, q: 0.5, gain: 0.3, decay: 0.8, type: "lowpass" });
      for (let i = 0; i < 9; i++) hiss(t + 0.25 + Math.random() * 0.6, { frequency: 5200, gain: 0.05, decay: 0.05, type: "highpass" });
    },
    setActive(value) {
      active = value;
      if (!ctx || ctx.state === "closed") return;
      if (!value) { petVoices?.hush(true); if (!ctx.startRendering) ctx.suspend().catch(() => {}); }
      else if (loops.size && !ctx.startRendering) ctx.resume().catch(() => {});
    },
    /** Silence every continuous voice (muted, or nothing left to purr at). */
    hush() { petVoices?.hush(); for (const name of loops.keys()) level(name, 0); },
    dispose() {
      disposed = true;
      petVoices?.dispose();
      for (const voice of loops.values()) for (const node of voice.nodes) { try { node.stop(); } catch { /* already stopped */ } }
      loops.clear();
      if (master) master.disconnect();
      try { if (!context) ctx?.close().catch(() => {}); } catch { /* already closed */ }
      ctx = null;
    }
  };
}
