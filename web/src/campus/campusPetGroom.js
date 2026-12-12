import * as THREE from "three";

const vertex = new THREE.Vector3(), normal = new THREE.Vector3(), grain = new THREE.Vector3();
const segment = new THREE.Vector3(), tangent = new THREE.Vector3(), offset = new THREE.Vector3(), spread = new THREE.Vector3();
const sideways = new THREE.Vector3(), surfaceUp = new THREE.Vector3();
const across = new THREE.Vector3(), forward = new THREE.Vector3(), alongHand = new THREE.Vector3();
const PALM_ASPECT = 0.085 / 0.070;

function palmRadius(pressure) {
  // A relaxed hand first touches on the fleshy pads, then spreads to its full 7 cm width.
  return 0.022 + 0.013 * Math.sqrt(pressure);
}

function handFrame(contact, direction, coat) {
  surfaceUp.copy(contact.bindNormal || coat.normal);
  if (surfaceUp.lengthSq() < 0.1) surfaceUp.set(0, 1, 0);
  forward.copy(contact.palmForward || direction).addScaledVector(surfaceUp, -surfaceUp.dot(contact.palmForward || direction));
  if (forward.lengthSq() < 0.001) forward.copy(coat.palmForward).projectOnPlane(surfaceUp);
  if (forward.lengthSq() < 0.001) forward.set(Math.abs(surfaceUp.x) < .8 ? 1 : 0, Math.abs(surfaceUp.x) < .8 ? 0 : 1, 0).projectOnPlane(surfaceUp);
  forward.normalize();
  if (contact.palmAxis) across.copy(contact.palmAxis).projectOnPlane(surfaceUp).addScaledVector(forward, -forward.dot(contact.palmAxis));
  else across.crossVectors(surfaceUp, forward);
  if (across.lengthSq() < .001) across.crossVectors(surfaceUp, forward);
  across.normalize();
}

// The same rounded footprint is used for the swept stroke, held deformation and optical contact shadow.
// A slimmer heel, fuller thumb pad and broad distal pad leave one continuous impression.
export const palmDimpleGLSL = `
uniform vec4 uPalmContact;
uniform vec3 uPalmAxis, uPalmForward, uPalmNormal;
uniform float uPalmLoad;
uniform vec4 uFingerContact[4];
// The four pulp centres are actual intersections on the bind surface.
float distalLoad(vec3 p,vec3 up,out vec3 gradient) {
  gradient=vec3(0.);
  if (distance(p,uPalmContact.xyz)>.155) return 0.;
  float load=0.;
  for (int i=0;i<4;i++) {
    float pressure=uFingerContact[i].w;
    if (pressure<=.005) continue;
    float r=.006+.006*sqrt(pressure);
    vec3 d=(p-uFingerContact[i].xyz)/r;
    float d2=dot(d,d);
    if (d2>=1.) continue;
    float contact=.70*pressure*(1.-d2)*(1.-d2);
    if (contact>load) {
      load=contact;
      gradient=(d-up*dot(d,up))*(2.8*pressure*(1.-d2)/r);
    }
  }
  return load;
}
float palmDimple(vec3 p, vec3 up, out vec3 gradient) {
  gradient = vec3(0.);
  if (uPalmLoad < .001) return 0.;
  vec3 fingerSlope;
  float fingers=distalLoad(p,up,fingerSlope);
  float r = max(.001, uPalmContact.w);
  vec3 d = (p-uPalmContact.xyz)/r;
  float x = dot(d,uPalmAxis), y = dot(d,uPalmForward)/${PALM_ASPECT.toFixed(7)}, z = dot(d,uPalmNormal);
  float heel = 1. + .18*max(-y,0.);
  float rho = length(vec3(x*heel,y,1.25*z));
  if (rho >= 1.08) {gradient=fingerSlope;return fingers;}
  float edge = clamp((rho-.18)/.90,0.,1.);
  float thumb = exp(-3.*(x+.42)*(x+.42) - 2.*(y+.18)*(y+.18));
  float knuckles = exp(-10.*(y-.48)*(y-.48));
  float hollow = exp(-7.*(x-.10)*(x-.10) - 5.*y*y);
  float pad = min(1., .96 + .08*thumb + .065*knuckles - .07*hollow);
  float load = uPalmLoad*smoothstep(0.,.65,dot(up,uPalmNormal))*pad;
  gradient = (uPalmAxis*x*heel*heel + uPalmForward*y/${PALM_ASPECT.toFixed(7)}) *
    (load*6.*edge*(1.-edge)/(.90*r*max(.001,rho)));
  gradient -= up*dot(up,gradient);
  float palm=load*(1.-edge*edge*(3.-2.*edge));
  if (fingers>palm) gradient=fingerSlope;
  return max(palm,fingers);
}
float palmOcclusion(vec3 p, vec3 up) {
  if (uPalmLoad < .001) return 0.;
  vec3 d = (p-uPalmContact.xyz)/max(.001,uPalmContact.w);
  float x = dot(d,uPalmAxis), y = dot(d,uPalmForward)/${PALM_ASPECT.toFixed(7)}, z = dot(d,uPalmNormal);
  if (dot(d,d) > 1.8) {vec3 slope;return .40*distalLoad(p,up,slope);}
  float heel = exp(-3.2*(x+.19)*(x+.19) - 8.5*(y+.58)*(y+.58));
  float pads = exp(-2.75*x*x - 13.*(y-.52)*(y-.52));
  return uPalmLoad * max(0.,dot(uPalmNormal,up))*exp(-5.*z*z)*(.45*heel+.55*pads);
}`;

/** All shells on one animal read the same brushed fibres. Their timestamps are in seconds since its first pat. */
export function createCoatBrush(geometry, spec) {
  const count = geometry.getAttribute("position").count;
  // The skin reads attributes directly. Guard hairs sample exactly the same values at
  // their barycentric roots, without copying each brush stroke to thousands of new hairs.
  const width = 128, height = Math.ceil(count * 2 / width);
  const pixels = new Float32Array(width * height * 4);
  const buffer = new THREE.InterleavedBuffer(pixels.subarray(0, count * 8), 8).setUsage(THREE.DynamicDrawUsage);
  const bend = new THREE.InterleavedBufferAttribute(buffer, 3, 0);
  const pile = new THREE.InterleavedBufferAttribute(buffer, 4, 4);
  const slope = new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  geometry.setAttribute("coatBend", bend);
  geometry.setAttribute("coatPile", pile);
  geometry.setAttribute("coatSlope", slope);
  return {
    uniforms: {
      uBrushPressure: { value: 0 }, uBrushPoint: { value: new THREE.Vector3() }, uBrushDir: { value: new THREE.Vector3(-1, 0, 0) },
      uCoatTime: { value: 0 }, uCoatRelax: { value: .72 + Math.min(.90, spec.fur * 57) },
      uCoatRelease: { value: .40 + 15 * spec.fur },
      uFingerContact: { value:Array.from({length:4},()=>new THREE.Vector4(0,0,0,0)) },
      uPalmContact: { value: new THREE.Vector4() }, uPalmNormal: { value: new THREE.Vector3() },
      uPalmAxis: { value: new THREE.Vector3(0,0,1) }, uPalmForward: { value: new THREE.Vector3(1,0,0) }, uPalmLoad: { value: 0 }
    },
    epoch: null, lastStep: null, pressTarget: 0, until: -Infinity, normal: new THREE.Vector3(),
    palmAxis: new THREE.Vector3(0,0,1), palmForward: new THREE.Vector3(1,0,0), geometry, bend, pile, slope, texture
  };
}

/**
 * Sweep the palm footprint between successive surface contacts. A denser ridge on either side of the hand and
 * a compressed centre remain on the actual vertices after the pointer has moved on.
 */
export function writeFurStroke(pet, contact, travel, now, start) {
  const coat = pet.groom, u = coat.uniforms, point = contact.bindPoint;
  const attrs = coat.geometry.attributes, { groom, fur } = attrs;
  const position = pet.tissue?.bindPosition || attrs.position;
  const normals = pet.tissue?.bindNormal || attrs.normal;
  const scale = pet.spec.scale;
  if (coat.epoch === null) coat.epoch = now;
  const time = (now - coat.epoch) * 0.001, interval = (now - pet.s.lastBrush) * 0.001;
  const previous = u.uBrushPoint.value;
  segment.subVectors(point, previous);
  const gap = segment.length();
  const newStroke = start || interval < 0 || interval > 0.28 || gap > 0.28 * scale
    || (contact.bindNormal && coat.normal.dot(contact.bindNormal) < -0.1);
  const dt = newStroke ? 1 / 60 : Math.min(0.12, interval);
  if (newStroke) { previous.copy(point); segment.set(0, 0, 0); }
  const length = segment.length(), speed = newStroke ? 0 : travel / Math.max(0.004, dt);
  const glide = Math.tanh(speed / .21);
  if (length > 1e-5) u.uBrushDir.value.copy(segment).multiplyScalar(1 / length);
  const direction = u.uBrushDir.value;
  const pressure = THREE.MathUtils.clamp(contact.pressure ?? 0.68, 0.05, 1);
  const radius = palmRadius(pressure), reach2 = (1.42 * PALM_ASPECT * radius)**2, length2 = length * length;
  handFrame(contact, direction, coat);
  const exposure = dt + Math.min(1, length / radius) * 0.045;
  let alignment = 0, total = 0;

  for (let i = 0; i < position.count; i++) {
    if (fur.getX(i) < 0.05) continue;
    vertex.fromBufferAttribute(position, i);
    offset.subVectors(vertex, previous);
    const t = length2 ? THREE.MathUtils.clamp(offset.dot(segment) / length2, 0, 1) : 0;
    offset.addScaledVector(segment, -t);
    const d2 = offset.lengthSq();
    if (d2 >= reach2) continue;
    normal.fromBufferAttribute(normals, i);
    // The same brush can be wider than a leg. Keep its effect on the visible side.
    let facing = 1;
    if (contact.bindNormal) {
      surfaceUp.copy(contact.bindNormal);
      if (!newStroke && coat.normal.lengthSq() > 0) surfaceUp.lerp(coat.normal, 1 - t).normalize();
      facing = THREE.MathUtils.smoothstep(normal.dot(surfaceUp), 0, 0.65);
    }
    if (!facing) continue;
    sideways.copy(across); alongHand.copy(forward);
    if (!newStroke) {
      sideways.lerp(coat.palmAxis, 1-t).normalize();
      alongHand.lerp(coat.palmForward, 1-t).normalize();
    }
    // Along a diagonal stroke the closest point on the swept ellipse differs from
    // the closest point on the centre line. Minimise distance in the palm's frame.
    const sx = segment.dot(sideways), sy = segment.dot(alongHand)/PALM_ASPECT, sz = 1.25*segment.dot(surfaceUp);
    const pathMetric = sx*sx + sy*sy + sz*sz;
    if (pathMetric > 1e-10) {
      const correction = (offset.dot(sideways)*sx + offset.dot(alongHand)/PALM_ASPECT*sy + 1.25*offset.dot(surfaceUp)*sz)/pathMetric;
      offset.addScaledVector(segment, -THREE.MathUtils.clamp(correction, -t, 1-t));
    }
    const x = offset.dot(sideways)/radius, y = offset.dot(alongHand)/(radius*PALM_ASPECT), z = offset.dot(surfaceUp)/radius;
    const heel = 1 + .18*Math.max(-y,0), d = Math.hypot(x*heel, y, 1.25*z);
    if (d >= 1.42) continue;
    const edge = 1 - THREE.MathUtils.smoothstep(d, .85, 1.42);
    const thumb = Math.exp(-3*(x+.42)**2 - 2*(y+.18)**2), knuckles = Math.exp(-10*(y-.48)**2);
    const hollow = Math.exp(-7*(x-.10)**2-5*y*y), pad = Math.min(1, .96+.08*thumb+.065*knuckles-.07*hollow);
    const centre = pad * (1-THREE.MathUtils.smoothstep(d,.18,1.08));
    const shoulder = Math.exp(-(((d - .84) / .26) ** 2));
    grain.fromBufferAttribute(groom, i).addScaledVector(normal, -normal.dot(grain)).normalize();
    tangent.copy(direction).addScaledVector(normal, -direction.dot(normal)).normalize();
    const nap = grain.dot(tangent);
    const acrossGrain = Math.sqrt(Math.max(0, 1 - nap*nap));
    const ruffle = Math.max(0,-nap) + .27*acrossGrain;
    // Fibre tips collect ahead of the moving palm and at either side. The rise is
    // deepest across and against the nap. A return pass lays those same tips down.
    const leading = Math.max(0, offset.dot(tangent) / radius);
    const bank = shoulder * (.57 + .38*ruffle) + Math.min(1, leading) * .44 * centre;
    alignment += nap * centre * facing;
    total += centre * facing;
    spread.copy(offset);
    spread.addScaledVector(normal, -spread.dot(normal)).multiplyScalar(1/radius);
    const deposit = 1 - Math.exp(-exposure * (23 + 20 * glide) * edge * facing);
    const age = Math.max(0, time - coat.pile.getW(i));
    const carry = (1 - deposit) * Math.exp(-age / u.uCoatRelax.value);
    const pressCarry = (1 - deposit) * Math.exp(-age / u.uCoatRelease.value);
    const sweep = pressure * glide;
    tangent.multiplyScalar(1.24 + .26*ruffle).addScaledVector(grain,-.75);
    tangent.multiplyScalar(centre*sweep).addScaledVector(spread, (1.65*bank + .52*centre)*sweep);
    coat.bend.setXYZ(i, coat.bend.getX(i) * carry + tangent.x * deposit,
      coat.bend.getY(i) * carry + tangent.y * deposit, coat.bend.getZ(i) * carry + tangent.z * deposit);
    // Shade the new surface with the analytic slope of its continuous cross-section.
    // Interpolating these slopes keeps a short-hair lane smooth over sparse dog triangles.
    const ramp = THREE.MathUtils.clamp((d-.18)/.9,0,1);
    const slopeY = 1.18 * pad * 6*ramp*(1-ramp)/.9 * pressure;
    const slopeZ = -.90*2*(d-.84)/(.26*.26)*shoulder*(.57+.38*ruffle)*sweep;
    const tilt = THREE.MathUtils.clamp((slopeY+slopeZ)*pet.spec.fur*fur.getX(i)/radius,-.72,.72);
    spread.normalize().multiplyScalar(tilt*deposit);
    coat.slope.setXYZ(i,coat.slope.getX(i)*carry+spread.x,coat.slope.getY(i)*carry+spread.y,coat.slope.getZ(i)*carry+spread.z);
    coat.pile.setXYZW(i,
      coat.pile.getX(i) * carry + nap * centre * sweep * deposit,
      coat.pile.getY(i) * pressCarry + centre * pressure * deposit,
      coat.pile.getZ(i) * carry + (bank + .33*ruffle*centre) * sweep * deposit, time);
  }
  if (total) {
    coat.bend.data.needsUpdate = true;
    coat.slope.needsUpdate = true;
    coat.texture.needsUpdate = true;
  }
  previous.copy(point);
  coat.palmAxis.copy(across); coat.palmForward.copy(forward);
  if (contact.bindNormal) coat.normal.copy(contact.bindNormal);
  else coat.normal.set(0, 0, 0);
  u.uCoatTime.value = Math.max(u.uCoatTime.value, time);
  coat.until = now + 6000 * u.uCoatRelax.value;
  pet.s.lastBrush = now;
  return { speed, pressure, nap: total ? alignment / total : 0 };
}

/** Manage sustained contact separately from directional strokes so resting the hand does not add a directional stroke. */
export function settleCoat(pet, now, contact = null) {
  const coat = pet.groom;
  if (coat.epoch === null) {
    if (!contact) return false;
    coat.epoch = now;
  }
  const u = coat.uniforms, target = contact ? THREE.MathUtils.clamp(contact.pressure ?? 0.68, 0, 1) : 0;
  const elapsed = coat.lastStep === null ? 1 / 60 : Math.max(0, (now - coat.lastStep) * 0.001);
  // An idle reduced-motion canvas can sleep until a pen changes pressure or lifts.
  const dt = target !== coat.pressTarget ? Math.min(0.033, elapsed) : elapsed;
  coat.pressTarget = target;
  coat.lastStep = Math.max(coat.lastStep ?? now, now);
  u.uCoatTime.value = Math.max(u.uCoatTime.value, (now - coat.epoch) * 0.001);
  if (contact) {
    const p = contact.bindPoint;
    u.uPalmContact.value.set(p.x, p.y, p.z, palmRadius(target));
    handFrame(contact, coat.palmForward, coat);
    u.uPalmAxis.value.copy(across); u.uPalmForward.value.copy(forward);
    if (contact.bindNormal) u.uPalmNormal.value.copy(contact.bindNormal);
    else u.uPalmNormal.value.copy(coat.normal);
  }
  u.uPalmLoad.value += (target - u.uPalmLoad.value) * -Math.expm1(-dt / (target ? 0.070 : 0.21));
  const moving = Math.abs(u.uPalmLoad.value - target) > 0.002;
  if (!moving) u.uPalmLoad.value = target;
  return moving || now < coat.until;
}
