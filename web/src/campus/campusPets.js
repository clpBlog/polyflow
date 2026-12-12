// Cats and dogs that live on the campus lawns from spring to autumn. They are modelled, rigged and
// animated in Blender (tools/build_campus_pets.py → assets/pets/campus-pets.json): a skinned body that
// carries a filtered coat and individual close-up hairs, with planted gaits and resting poses.
// Here they wander their lawn, come over to greet the visitor, meow, bark, purr and pant. Drag across
// the back or stationary tail to stroke its coat. Space and T offer the same gestures by keyboard.
import * as THREE from "three";
import { createCoatBrush, settleCoat, writeFurStroke } from "./campusPetGroom.js";
import { createPetSoftBody } from "./campusPetSoftBody.js";
import { tailProfile, markTailHit, nearestTailStation, tailContactAt, setTailContact, applyTailRest } from "./campusPetTail.js";
import { palmAcross } from "./campusPetHand.js";
import { fittedFace, fittedMouth, setPetEyelids } from "./campusPetFace.js";
import { coatTexture, speciesCoatMaps } from "./campusCoatTexture.js";
import { updateGuardCoat } from "./campusPetFibres.js";
import { centroid, clamp, inside, pointsOf } from "./campusGeometry.js";
import {
  PETTING_CURSOR, PET_CURSOR, SpritePool, campusSoundMuted, createToySound, eyeTexture,
  furMaterial, heartTexture, letterTexture, shadowTexture, wordTexture
} from "./campusToys.js";

export const PETS_URL = new URL("../../assets/pets/campus-pets.json", import.meta.url).href;
const REACH = 12;          // metres from the eye at which a pet can still be stroked
const AWAKE = 45;          // beyond this the pets hold still and cost nothing per frame
const STRAND = 0.0013;     // apparent spacing of grouped guard hairs in the short cat coat, in metres
const FADE = 0.45;         // seconds to blend from one clip to the next
const POSES = { cat: ["loaf", "sit", "stand", "sleep"], dog: ["sit", "lie", "stand"] };
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const safe = (name) => name.replace(/\./g, "_");  // bone names without the dots animation tracks use as separators
// How much a clip is showing. A clip that has never played (or has faded out) still reports weight 1, so
// only a running one counts; otherwise a resting animal would be carried along at walking speed.
const weightOf = (action) => (action?.isRunning() ? action.getEffectiveWeight() : 0);

/**
 * The residents. `spot` is [ahead, right] metres from the University Square viewpoint (facing Li Ka
 * Shing Tower); `lawn` > 0 picks the next largest campus lawns instead, with `spot` as [east, south].
 */
export const PETS = [
  { id: "mango", kind: "cat", species: "cat", pose: "loaf", coat: "tabby", zh: "芒果", en: "Mango", breed: ["橘猫", "ginger cat"], lawn: 0, spot: [5.2, -2.2], face: 18 },
  { id: "doudou", kind: "dog", species: "shiba", pose: "sit", coat: "shiba", zh: "豆豆", en: "Doudou", breed: ["柴犬", "Shiba Inu"], lawn: 0, spot: [5.6, 3.6], face: -22 },
  { id: "oreo", kind: "cat", species: "cat", pose: "sleep", coat: "tuxedo", zh: "奥利奥", en: "Oreo", breed: ["奶牛猫", "tuxedo cat"], lawn: 0, spot: [33, -12], face: 60, sleeper: true },
  { id: "erha", kind: "dog", species: "husky", pose: "lie", coat: "husky", zh: "二哈", en: "Erha", breed: ["哈士奇", "Siberian Husky"], lawn: 0, spot: [23.4, 9.4], face: -35 },
  { id: "toast", kind: "dog", species: "corgi", pose: "lie", coat: "corgi", zh: "多士", en: "Toast", breed: ["柯基", "corgi"], lawn: 1, spot: [0, 0], face: 0 },
  { id: "pudding", kind: "cat", species: "cat", pose: "sit", coat: "calico", zh: "布丁", en: "Pudding", breed: ["三花猫", "calico cat"], lawn: 2, spot: [0, 0], face: 0 }
];

// ----- placement (shared with the winter easter eggs) -----

function segmentDistance([x, z], [ax, az], [bx, bz]) {
  const dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

/** Campus lawns, largest first: University Square, then the other grass and park patches on campus. */
export function campusLawns(model) {
  const campus = (model.campus || []).map(pointsOf);
  const area = (ring) => Math.abs(ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  return (model.areas || []).filter((a) => a.t === "grass" || a.t === "park")
    .map((a) => ({ ring: pointsOf(a.r[0]), type: a.t, name: a.n || "" }))
    .filter((a) => a.name === "University Square" || campus.some((ring) => inside(centroid(a.ring), ring)))
    .map((a) => ({ ...a, area: area(a.ring) }))
    .sort((a, b) => (b.name === "University Square") - (a.name === "University Square") || b.area - a.area);
}

/** The viewpoint frame on University Square: (ahead, right) → [x, z], looking at Li Ka Shing Tower. */
export function lawnFrame(eye, tower) {
  if (!eye || !tower) return null;
  const yaw = Math.atan2(tower[0] - eye.x, eye.z - tower[1]), f = [Math.sin(yaw), -Math.cos(yaw)], r = [Math.cos(yaw), Math.sin(yaw)];
  return (ahead, right) => [eye.x + f[0] * ahead + r[0] * right, eye.z + f[1] * ahead + r[1] * right];
}

function trunks(scene) {
  return [...(scene.treeData || []).map((t) => [t.x, t.z, Math.max(1.8, (t.radius || 2) * 0.55)]),
    ...(scene.tallTrees?.() || []).map(([tx, tz]) => [tx, tz, 3.6])];
}

/** Nearest clear patch of turf: inside the lawn, off its edges, clear of buildings, trunks and the drone. */
export function clearSpot(scene, lawn, [x, z], keepAway = [], trees = trunks(scene)) {
  const ok = (p) => inside(p, lawn.ring) &&
    !scene.hooks?.petBlocked?.(p[0],p[1]) &&
    lawn.ring.every((a, i) => segmentDistance(p, a, lawn.ring[(i + 1) % lawn.ring.length]) > 1.2) &&
    !scene.occupied?.(p) && trees.every(([tx, tz, r]) => Math.hypot(tx - p[0], tz - p[1]) > r) &&
    keepAway.every(([ax, az, r]) => Math.hypot(ax - p[0], az - p[1]) > r);
  for (let radius = 0; radius <= 9; radius += 0.6) {
    const steps = radius ? Math.ceil((radius * Math.PI * 2) / 0.6) : 1;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2, p = [x + Math.cos(a) * radius, z + Math.sin(a) * radius];
      if (ok(p)) return p;
    }
  }
  return null;
}

/** Where each resident starts, or null if its lawn is missing. */
export function petPlaces(scene) {
  const lawns = campusLawns(scene.model || {}), frame = lawnFrame(scene.lawnEye, scene.centerOf?.("M")), trees = trunks(scene);
  const keepAway = [];
  if (scene.lawnEye) keepAway.push([scene.lawnEye.x, scene.lawnEye.z, 2.4]);
  if (scene.drone?.home) keepAway.push([scene.drone.home.x, scene.drone.home.z, 2.6]);
  return PETS.map((def) => {
    const lawn = lawns[def.lawn];
    if (!lawn || (def.lawn === 0 && !frame)) return null;
    const wish = def.lawn === 0 ? frame(...def.spot) : [centroid(lawn.ring)[0] + def.spot[0], centroid(lawn.ring)[1] + def.spot[1]];
    const spot = clearSpot(scene, lawn, wish, keepAway, trees);
    if (!spot) return null;
    keepAway.push([spot[0], spot[1], 2.2]);
    // Face the viewpoint (residents of the square) or the middle of their lawn, turned by `face` degrees.
    const look = def.lawn === 0 && scene.lawnEye ? [scene.lawnEye.x, scene.lawnEye.z] : centroid(lawn.ring);
    const heading = Math.atan2(-(look[1] - spot[1]), look[0] - spot[0]) + (def.face * Math.PI) / 180;
    return { def, lawn, x: spot[0], z: spot[1], y: scene.lawnHeight?.(lawn.type) ?? 0.34, heading };
  });
}

// ----- the Blender export -----

let pending = null;
/** Fetch the modelled pets once per page. */
export function loadPets(fetcher = globalThis.fetch) {
  pending ||= fetcher(PETS_URL).then(response => {
    if (!response.ok) throw new Error("pets " + response.status);
    return response.json();
  }).catch(error => {
    pending = null; // A later lawn visit can retry after a network interruption.
    throw error;
  });
  return pending;
}

function bytes(b64) {
  const raw = atob(b64), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
const floats = (b64) => new Float32Array(bytes(b64).buffer);

/** Project the moving paw pads onto the lawn. A lifting paw casts a softer, wider shadow. */
function pawShadowMaterial(shade) {
  const material = shade.clone();
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float pawWidth;\nvarying float vContact;")
      .replace("#include <skinning_vertex>", `#include <skinning_vertex>
        float lift = smoothstep(0.22 * pawWidth, 1.30 * pawWidth, transformed.y);
        vContact = (1.0 - lift) * 1.42;
        transformed.xz += (uv - 0.5) * vec2(1.36, -1.0) * pawWidth * (1.0 + 0.75 * lift);
        transformed.y = 0.0045;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vContact;")
      .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.a *= vContact;");
  };
  return material;
}

function pawShadows(legs, skeleton, scale, material, own) {
  const centers = [], widths = [], joints = [], weights = [], uvs = [], indices = [];
  for (const leg of legs) {
    // Follow the pad beyond the wrist so the shadow stays under the toes
    // when the animal lies down, bends the hock or flexes the paw mid-step.
    const pad = leg.lower.children.find(child => /^(fore|hind)paw_/.test(child.name));
    const bone = skeleton.bones.indexOf(pad || leg.lower);
    const origin = leg.lower.localToWorld(leg.tip.clone());
    origin.x += .010 * scale;
    const first = widths.length;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      centers.push(origin.x, origin.y, origin.z);
      widths.push(.098 * scale);
      joints.push(bone, 0, 0, 0);
      weights.push(1, 0, 0, 0);
      uvs.push(u, v);
    }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  const g = own(new THREE.BufferGeometry());
  g.setAttribute("position", new THREE.Float32BufferAttribute(centers, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("pawWidth", new THREE.Float32BufferAttribute(widths, 1));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(joints, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  g.setIndex(indices);
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.bind(skeleton);
  return mesh;
}

/** Share immutable bind data and animation clips. Each resident owns its mutable coat attributes. */
function template(spec, own) {
  const m = spec.mesh, n = m.count, skinIndex = bytes(m.skinIndex), rawWeights = bytes(m.skinWeight), weights = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const sum = rawWeights[i * 4] + rawWeights[i * 4 + 1] + rawWeights[i * 4 + 2] + rawWeights[i * 4 + 3] || 1;
    for (let k = 0; k < 4; k++) weights[i * 4 + k] = rawWeights[i * 4 + k] / sum;
  }
  const indexBytes = bytes(m.index);
  // The dorsal map follows the hide. A curled tail can lie above the rump in
  // bind space, but still carries its own coat rather than the rump's markings.
  const bodyJoint = spec.bones.map(b => ({ hips:1, spine:1, chest:1, neck:.46 })[b.name] || 0);
  const dorsal = new Uint8Array(n);
  for (let i=0; i<n; i++) {
    let coverage = 0;
    for (let k=0; k<4; k++) coverage += bodyJoint[skinIndex[i*4+k]] * weights[i*4+k];
    dorsal[i] = Math.round(255*coverage);
  }
  const shared = {
    position: new THREE.BufferAttribute(floats(m.position), 3),
    normal: new THREE.BufferAttribute(floats(m.normal), 3),
    skinIndex: new THREE.Uint16BufferAttribute(Uint16Array.from(skinIndex), 4),
    skinWeight: new THREE.BufferAttribute(weights, 4),
    coatBody: new THREE.Uint8BufferAttribute(dorsal,1,true),
    fur: new THREE.BufferAttribute(Float32Array.from(bytes(m.fur), (v) => v / 100), 1)
  };
  if (m.groom) {
    shared.groom = new THREE.BufferAttribute(new Int8Array(bytes(m.groom).buffer), 3, true);
  } else {
    // Earlier cached exports have length masks but no per-vertex groom.
    const fallback = new Int8Array(n * 3);
    for (let i = 0; i < n; i++) fallback.set([-117, -49, 0], i * 3);
    shared.groom = new THREE.BufferAttribute(fallback, 3, true);
  }
  const index = new THREE.BufferAttribute(m.indexType === "uint32" ? new Uint32Array(indexBytes.buffer) : new Uint16Array(indexBytes.buffer), 1);
  const tint = new THREE.Color();
  const geometry = (coat) => {
    const g = new THREE.BufferGeometry(), srgb = bytes(m.colors[coat]), color = new Float32Array(n * 3);
    for (const [name, attribute] of Object.entries(shared)) g.setAttribute(name, attribute);
    for (let i = 0; i < n; i++) {
      tint.setRGB(srgb[i * 3] / 255, srgb[i * 3 + 1] / 255, srgb[i * 3 + 2] / 255, THREE.SRGBColorSpace);
      color.set([tint.r, tint.g, tint.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(color, 3));
    // XY follows the surface in the bind pose. Z feathers the portrait
    // and flank colours onto the vertex-dyed legs, ears and tail.
    const registration = m.markings?.[coat];
    g.setAttribute("coatAtlas", new THREE.BufferAttribute(
      registration ? new Uint16Array(bytes(registration).buffer) : new Uint16Array(n * 3), 3, true));
    g.setIndex(index);
    g.computeBoundingSphere();
    return own(g);
  };
  const clips = {};
  for (const [name, c] of Object.entries(spec.clips)) {
    const times = floats(c.times), tracks = [];
    for (const [key, values] of Object.entries(c.tracks)) {
      const [bone, property] = [key.slice(0, key.lastIndexOf(".")), key.slice(key.lastIndexOf(".") + 1)];
      const Track = property === "quaternion" ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
      tracks.push(new Track(`${safe(bone)}.${property}`, times, floats(values)));
    }
    clips[name] = Object.assign(new THREE.AnimationClip(name, c.duration, tracks), { speed: c.speed || 0 });
  }
  return { spec, geometry, clips };
}

const tmp = { v: new THREE.Vector3(), w: new THREE.Vector3(), o: new THREE.Vector3(), d: new THREE.Vector3(), q: new THREE.Quaternion(), r: new THREE.Quaternion(), e: new THREE.Euler(), m: new THREE.Matrix4() };
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const ik = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), aim: new THREE.Vector3(), wrist: new THREE.Vector3(),
  pole: new THREE.Vector3(), elbow: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), paw: new THREE.Vector3(),
  hold: new THREE.Quaternion(), turn: new THREE.Quaternion(), parent: new THREE.Quaternion(), world: new THREE.Quaternion() };

/** Turn a bone (in world space) so that its `from` direction points along `to`. */
function swing(bone, from, to) {
  ik.turn.setFromUnitVectors(from.normalize(), to.normalize());
  bone.parent.getWorldQuaternion(ik.parent);
  bone.getWorldQuaternion(ik.world);
  bone.quaternion.copy(ik.parent.invert().multiply(ik.turn).multiply(ik.world));
  bone.updateWorldMatrix(false, true);
}

/**
 * Put a leg's paw tip at `target` (world): a two-bone solve for the upper and middle bones, bending in
 * the plane the leg already bends in, with the paw keeping its animated angle to the ground.
 */
function reachPaw(leg, paw, target) {
  const { upper, middle, lower } = leg;
  upper.getWorldPosition(ik.a);
  middle.getWorldPosition(ik.b);
  lower.getWorldPosition(ik.c);
  lower.getWorldQuaternion(ik.hold);
  const wrist = ik.wrist.copy(target).sub(paw).add(ik.c);
  const l1 = ik.a.distanceTo(ik.b), l2 = ik.b.distanceTo(ik.c);
  const aim = ik.aim.copy(wrist).sub(ik.a), d = clamp(aim.length(), Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);
  aim.normalize();
  const pole = ik.pole.copy(ik.b).sub(ik.a);
  pole.addScaledVector(aim, -pole.dot(aim));
  if (pole.lengthSq() < 1e-10) return;
  pole.normalize();
  const cos = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const elbow = ik.elbow.copy(ik.a).addScaledVector(aim, l1 * cos).addScaledVector(pole, l1 * Math.sqrt(1 - cos * cos));
  swing(upper, ik.from.copy(ik.b).sub(ik.a), ik.to.copy(elbow).sub(ik.a));
  middle.getWorldPosition(ik.b);
  lower.getWorldPosition(ik.c);
  swing(middle, ik.from.copy(ik.c).sub(ik.b), ik.to.copy(wrist).sub(ik.b));
  middle.getWorldQuaternion(ik.parent);
  lower.quaternion.copy(ik.parent.invert().multiply(ik.hold));
  lower.updateWorldMatrix(false, true);
}

/**
 * `options.data` supplies the parsed export directly (tests); in the page it is fetched on first need.
 */
export function createPets(scene, { data: given = null } = {}) {
  const group = new THREE.Group();
  group.name = "campus-pets";
  group.visible = false;
  const owned = [], own = (item) => { owned.push(item); return item; };
  let pets = null, stroke = null, hinted = false, building = false, disposed = false;
  const win = scene.canvas?.ownerDocument?.defaultView || globalThis;
  const sound = createToySound(win, () => campusSoundMuted(win, scene));
  let lastAudibleCall = -Infinity;
  const noted = new Set(), words = new Map();
  const english = () => (scene.canvas?.ownerDocument?.documentElement?.lang || "").startsWith("en");

  function note(id, icon, zh, en) {
    if (noted.has(id)) return;
    noted.add(id);
    scene.hooks?.onNote?.({ icon, zh, en });
  }

  function ensure() {
    if (pets || building) return;
    building = true;
    if (given) build(given);
    else loadPets().then((data) => { if (!disposed) { build(data); scene.requestRender?.(); } }).catch(() => {});
  }

  function build(data) {
    const shade = own(new THREE.MeshBasicMaterial({ map: own(shadowTexture()), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    const coatMap = own(coatTexture());
    const kit = {
      coatMap, coats: speciesCoatMaps(coatMap, own, () => disposed, () => scene.requestRender?.()),
      contact: own(pawShadowMaterial(shade)),
      shade, plane: own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), ball: own(new THREE.SphereGeometry(1, 16, 12)),
      glossy: own(new THREE.MeshPhysicalMaterial({ roughness: 0.62, clearcoat: 0.08, clearcoatRoughness: 0.4 })),
      mouth: own(new THREE.MeshStandardMaterial({ color: 0x5c2a2f, roughness: 0.75 })),
      tongue: own(new THREE.MeshStandardMaterial({ color: 0xb77876, roughness: 0.63 })),
      whisker: own(new THREE.LineBasicMaterial({ color: 0xffedd7, transparent: true, opacity: 0.62, depthWrite: false })),
      chin: own(new THREE.MeshStandardMaterial({ color: 0xd9cabc, roughness: 0.96 }))
    };
    const signals = new THREE.Group();
    group.add(signals);
    const hearts = new SpritePool(signals, own(heartTexture()), 28, { size: 0.15 });
    const snooze = new SpritePool(signals, own(letterTexture("z")), 6, { size: 0.12 });
    const said = Array.from({ length: 8 }, () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, toneMapped: false }));
      sprite.visible = false;
      signals.add(sprite);
      return { sprite, age: 0, life: 0, aspect: 1, size: 0.1 };
    });
    group.userData.pools = { hearts, snooze, said };
    group.userData.signals = signals;
    const templates = {};
    pets = [];
    for (const placed of petPlaces(scene)) {
      const spec = placed && data.species?.[placed.def.species];
      if (!spec) continue;
      templates[placed.def.species] ||= template(spec, own);
      pets.push(rig(placed, templates[placed.def.species], kit));
    }
    scene.scene?.add(group);
  }

  /** Bind the coat to its Blender skeleton and attach the fitted facial parts to the head. */
  function rig(placed, tpl, kit) {
    const { def } = placed, spec = tpl.spec, kind = spec.kind, coat = spec.coats[def.coat], anchors = spec.anchors;
    const root = new THREE.Group();
    root.name = "pet-" + def.id;
    const bones = spec.bones.map((b) => Object.assign(new THREE.Bone(), { name: safe(b.name) }));
    const byName = {};
    spec.bones.forEach((b, i) => { bones[i].position.fromArray(b.pos); byName[safe(b.name)] = bones[i]; });
    spec.bones.forEach((b, i) => { if (b.parent) byName[safe(b.parent)].add(bones[i]); });
    root.add(byName.root);
    root.updateMatrixWorld(true);
    const skeleton = own(new THREE.Skeleton(bones)), geometry = tpl.geometry(def.coat), shells = [];
    const tissue = createPetSoftBody(geometry, spec);
    const groom = createCoatBrush(geometry, spec), brush = groom.uniforms, coatDetail = kit.coats(kind);
    const strandDetail = { value: 0 };
    own(tissue.texture);
    own(groom.texture);
    const sheen = { tuxedo: "#4a4a52", husky: "#6a6f78", calico: "#e8e0d2", shiba: "#e0b58a", corgi: "#e0b58a", tabby: "#e8c29a" }[def.coat] || "#e8dcc8";
    const saddleCenter = byName.spine.localToWorld(new THREE.Vector3(...spec.hit.body.c));
    const saddleRadius = new THREE.Vector3(...spec.hit.body.r);
    const material = own(furMaterial({ length: spec.fur, shells: 1, density: 1 / (STRAND * Math.sqrt(spec.scale)),
      sheen, layer: 0, brush, coatMap: kit.coatMap, droop: 0.10, slant: kind === "cat" ? 1.35 : 1.12 }));
    material.userData.fur.uCoatMap = coatDetail.uniform;
    Object.assign(material.userData.fur, {
      uSaddle: coatDetail.saddle, uHasSaddle: coatDetail.hasSaddle, uStrandDetail: strandDetail,
      uMarkings: coatDetail.markings, uHasMarkings: coatDetail.hasMarkings,
      uSaddleCenter: { value: saddleCenter }, uSaddleRadius: { value: saddleRadius }
    });
    material.userData.fur.uTissueState = { value: tissue.texture };
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.name = "fur-0";
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    root.add(mesh);
    mesh.bind(skeleton);
    shells.push(mesh);

    // Face: eyes, nose, mouth, chin and tongue ride the head and jaw bones.
    const head = byName.head, jaw = byName.jaw;
    let eyes;
    if (anchors.sculpt?.length) {
      eyes = fittedFace(head, anchors, coat, own);
    } else {
      const eyeMaterial = own(new THREE.MeshPhysicalMaterial({ map: own(eyeTexture(coat.iris, { slit: !!coat.slit, pupil: kind === "dog" ? 0.55 : 0.3 })),
        roughness: 0.23, clearcoat: 0.72, clearcoatRoughness: 0.09 }));
      eyes = anchors.eyes.map((e) => {
        const socket = new THREE.Group(), eye = new THREE.Mesh(own(new THREE.SphereGeometry(e.radius, 24, 16)), eyeMaterial);
        socket.position.fromArray(e.at);
        socket.rotation.set(0, e.yaw, 0.06);
        socket.add(eye);
        head.add(socket);
        return socket;
      });
    }
    const part = (material, at, radii, parent, color) => {
      const mesh = new THREE.Mesh(kit.ball, color ? own(Object.assign(material.clone(), { color: new THREE.Color(color) })) : material);
      mesh.position.fromArray(at);
      mesh.scale.fromArray(radii);
      parent.add(mesh);
      return mesh;
    };
    if (!anchors.sculpt) part(kit.glossy, anchors.nose.at, anchors.nose.radii, head, coat.nose);
    let chin, tongue;
    if (anchors.mouth.rim) {
      ({ chin, tongue } = fittedMouth(head, jaw, anchors.mouth, kind === "cat", own));
    } else {
      // Support older locally cached pets without a skinned jaw.
      chin = part(kit.chin, anchors.jaw.chin, anchors.jaw.radii, jaw);
      chin.position.y += .0036 * spec.scale;
      chin.scale.multiplyScalar(.91);
      const mouth = part(kit.mouth, anchors.mouth.at, anchors.mouth.radii, head);
      mouth.scale.y *= .56;
      tongue = part(kit.tongue, anchors.tongue.at, anchors.tongue.radii, jaw);
      tongue.position.x -= .0049 * spec.scale;
      tongue.scale.multiplyScalar(.81);
      tongue.visible = false;
    }
    if (anchors.whiskers) {
      const points = anchors.whiskers.flat().map((p) => new THREE.Vector3(...p));
      head.add(new THREE.LineSegments(own(new THREE.BufferGeometry().setFromPoints(points)), kit.whisker));
    }

    const shadow = new THREE.Mesh(kit.plane, kit.shade);
    const hitBody = { c: new THREE.Vector3(...spec.hit.body.c), r: new THREE.Vector3(...spec.hit.body.r) };
    const hitHead = { c: new THREE.Vector3(...spec.hit.head.c), r: new THREE.Vector3(...spec.hit.head.r) };
    shadow.scale.set(hitBody.r.x * 2.8, 1, hitBody.r.z * 3.4);
    shadow.position.set(byName.spine.position.x + hitBody.c.x, 0.004, 0);
    shadow.renderOrder = -1;
    root.add(shadow);

    const tail = [1, 2, 3, 4, 5].map((i) => byName[`tail_${i}`]).filter(Boolean);
    const tailEnd = new THREE.Vector3().fromArray(spec.tips?.["tail.5"] || [-0.05, 0, 0]);
    const wagAxes = tail.map((bone, i) => {
      const along = (tail[i + 1]?.position || tailEnd).clone();
      return along.cross(Z).normalize().lengthSq() > 0.5 ? along.normalize() : new THREE.Vector3(0, 1, 0);
    });
    const ears = ["L", "R"].map((tag, i) => ({ bone: byName[`ear_${tag}`], side: i ? 1 : -1 })).filter((ear) => ear.bone);
    const legs = [];
    for (const [upper, middle, lower] of [["upperarm", "forearm", "hand"], ["thigh", "shin", "foot"]]) {
      for (const tag of ["L", "R"]) {
        const tip = spec.tips?.[`${lower}.${tag}`], bones = [upper, middle, lower].map((name) => byName[`${name}_${tag}`]);
        if (!tip || bones.some((bone) => !bone)) continue;
        const end = new THREE.Vector3().fromArray(tip);
        const rest = bones[2].localToWorld(end.clone()).y - root.position.y;
        legs.push({ upper: bones[0], middle: bones[1], lower: bones[2], tip: end, rest, reach: bones[1].position.length() + bones[2].position.length() + end.length(), lock: false, held: new THREE.Vector3(), blend: 0 });
      }
    }
    root.add(pawShadows(legs, skeleton, spec.scale, kit.contact, own));
    const mixer = new THREE.AnimationMixer(root), actions = {};
    for (const [name, clip] of Object.entries(tpl.clips)) actions[name] = mixer.clipAction(clip);
    const start = actions[def.pose] ? def.pose : "stand";
    actions[start].play();

    root.position.set(placed.x, placed.y, placed.z);
    root.rotation.y = placed.heading;
    group.add(root);
    const now = performance.now();
    return {
      brush, groom, tissue, coatDetail, strandDetail, surface: { vertices: new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3), current: false },
      def, spec, kind, root, bones: byName, skeleton, shells, mixer, actions, clip: start, eyes, tongue, chin, jaw, head, neck: byName.neck, spine: byName.spine,
      tail, tailEnd, tailProfile: tailProfile(tail,tailEnd,skeleton,geometry,spec.scale),
      wagAxes, ears, legs, hitBody, hitHead, lawn: placed.lawn, sleeper: !!def.sleeper,
      clipPose: bones.map((bone) => bone.quaternion.clone()), clipHipPosition: byName.hips.position.clone(), transition: null,
      radius: (kind === "dog" ? 0.36 : 0.3) * (spec.scale || 1),
      s: {
        pose: start, ai: { mode: "rest", until: now + 3000 + Math.random() * 9000, target: null },
        speed: 0, stroke: 0, joy: 0, tailRest: null,
        lastTouch: -1e9, lastBrush: -1e9, hand: new THREE.Vector3(), onHead: false, heart: 0, look: 0, lean: 0, wagPhase: 0,
        blinkAt: 1500 + Math.random() * 3000, blinkUntil: 0, glanceAt: 2000 + Math.random() * 4000, glance: [0, 0],
        twitchAt: 2500 + Math.random() * 4000, twitchUntil: 0, twitchEar: 0, awakeUntil: 0, snoozeAt: 0, auto: null,
        lid: 1, mouth: null, callAt: 0, touchCallAt: 0, idleCallAt: now + 20000 + Math.random() * 30000, greetAt: 0, seen: false
      }
    };
  }

  /** A resting animal pushes through its paws to stand. Play those same keys in reverse to settle. */
  function changePose(pet, from, name, previous) {
    const rising = from !== name && pet.actions["rise_" + from], settling = from !== name && pet.actions["rise_" + name];
    const transition = rising || settling, next = transition || pet.actions[name];
    const phase = !transition && previous?.getClip().speed && next.getClip().speed
      ? previous.time / previous.getClip().duration : 0;
    next.reset();
    next.clampWhenFinished = !!transition;
    next.setLoop(transition ? THREE.LoopOnce : THREE.LoopRepeat, transition ? 1 : Infinity);
    next.setEffectiveTimeScale(transition && !rising ? -1 : 1);
    next.setEffectiveWeight(1);
    next.time = transition && !rising ? next.getClip().duration : phase * next.getClip().duration;
    next.play();
    const stoppingForHand = name === "stand" && (scene.petFocus?.pet === pet || stroke?.pet === pet || pet.s.auto);
    if (previous) previous.crossFadeTo(next, transition || previous.clampWhenFinished ? 0.10 : stoppingForHand ? 0.14 : FADE, false);
    pet.transition = transition ? { action: next, posture: rising ? from : name } : null;
  }

  function play(pet, name) {
    if (!pet.actions[name] || pet.clip === name) return;
    if (pet.transition) {
      const { action, posture } = pet.transition;
      action.paused = false;
      action.setEffectiveTimeScale(name === posture ? -1 : 1);
    } else {
      changePose(pet, pet.clip, name, pet.actions[pet.clip]);
    }
    pet.clip = name;
  }

  function finishTransition(pet) {
    const state = pet.transition;
    if (!state?.action.paused) return;
    const at = state.action.time === 0 ? state.posture : "stand";
    changePose(pet, at, pet.clip, state.action);
  }

  // ----- behaviour -----

  function visitorDistance(pet) {
    const camera = scene.camera;
    if (!camera || !scene.lawnView || scene.droneView || scene.helicopterView || scene.walkView?.guide) return Infinity;
    return Math.hypot(camera.position.x - pet.root.position.x, camera.position.z - pet.root.position.z);
  }

  function pathClear(pet, [tx, tz]) {
    const { x, z } = pet.root.position, trees = trunks(scene);
    for (let i = 1; i <= 10; i++) {
      const p = [x + ((tx - x) * i) / 10, z + ((tz - z) * i) / 10];
      if (!inside(p, pet.lawn.ring) || scene.hooks?.petBlocked?.(...p) ||
        trees.some(([a, b, r]) => Math.hypot(a - p[0], b - p[1]) < r * 0.8)) return false;
    }
    return true;
  }

  function wanderTarget(pet) {
    const keep = pets.filter((other) => other !== pet).map((other) => [other.root.position.x, other.root.position.z, 2]);
    if (scene.lawnEye) keep.push([scene.lawnEye.x, scene.lawnEye.z, 1.8]);
    if (scene.drone?.home) keep.push([scene.drone.home.x, scene.drone.home.z, 2.4]);
    for (let tries = 0; tries < 6; tries++) {
      // Mostly somewhere ahead, so it sets off in a gentle curve rather than wheeling round.
      const a = -pet.root.rotation.y + (Math.random() - 0.5) * (tries < 4 ? 3.2 : Math.PI * 2), r = 2.5 + Math.random() * 7;
      const spot = clearSpot(scene, pet.lawn, [pet.root.position.x + Math.cos(a) * r, pet.root.position.z + Math.sin(a) * r], keep);
      if (spot && Math.hypot(spot[0] - pet.root.position.x, spot[1] - pet.root.position.z) > 1.2 && pathClear(pet, spot)) return spot;
    }
    return null;
  }

  /** Where a greeting dog sits: a couple of metres in front of the visitor, on the same lawn. */
  function greetTarget(pet) {
    const camera = scene.camera, forward = camera.getWorldDirection(tmp.d), flat = Math.hypot(forward.x, forward.z) || 1;
    const wish = [camera.position.x + (forward.x / flat) * 2.3, camera.position.z + (forward.z / flat) * 2.3];
    return clearSpot(scene, pet.lawn, wish, pets.filter((other) => other !== pet).map((other) => [other.root.position.x, other.root.position.z, 1.2]));
  }

  function acousticPosition(pet, reach) {
    const camera = scene.camera;
    if (!camera || scene.petFocus?.pet && scene.petFocus.pet !== pet) return { gain: 0, pan: 0 };
    const to = tmp.v.copy(pet.root.position).sub(camera.position);
    to.y += pet.spec.scale * .18;
    const distance = to.length(), falloff = clamp(1 - distance / reach, 0, 1);
    const right = tmp.w.set(1, 0, 0).applyQuaternion(camera.quaternion);
    return { gain: Math.sqrt(falloff) * Math.min(1, 1.9 / Math.max(1, distance)), pan: .76 * to.normalize().dot(right) };
  }

  function brushSound(pet, { speed, nap, pressure }, distance, region) {
    const { gain, pan } = acousticPosition(pet, 6);
    const coat = pet.kind === "cat" ? .16 : pet.def.species === "husky" ? .94 : .69;
    sound.brush({ speed, distance, nap, pressure, coat, gain, pan, tail: region === "tail" });
  }

  function call(pet, mood, now, gesture = false) {
    if (now < (gesture ? pet.s.touchCallAt : pet.s.callAt)) return;
    if (gesture) pet.s.touchCallAt = now + 4800;
    pet.s.callAt = now + 8000 + Math.random() * 2500;
    const dog = pet.kind === "dog", { gain, pan } = acousticPosition(pet, 13);
    let length = 0;
    if (gain > .01 && now - lastAudibleCall > (gesture ? 1000 : 5500)) {
      length = dog ? sound.bark({ pan, gain, mood, size: pet.def.species === "husky" ? 1.35 : pet.def.species === "corgi" ? .91 : 1 })
        : sound.meow({ pan, gain, mood, pitch: pet.def.id === "oreo" ? .90 : pet.def.id === "pudding" ? 1.09 : 1 });
      if (length) lastAudibleCall = now;
    }
    const seconds = length || (dog ? .24 : mood === "mrrp" ? .27 : .53);
    pet.s.mouth = { start: now, ms: seconds * 1000, count: 1, dog };
    const dogWord = mood === "huff" ? (english() ? "Huff~" : "呼～") : (english() ? "Woof!" : "汪！");
    say(pet, dog ? dogWord : mood === "mrrp" ? (english() ? "Mrrp~" : "咕噜～") : english() ? "Meow~" : "喵～");
  }

  function say(pet, text) {
    let word = words.get(text);
    if (!word) words.set(text, word = wordTexture(text));
    const pool = group.userData.pools.said, slot = pool.find((item) => !item.sprite.visible) || pool[0];
    slot.sprite.material.map = word.map;
    slot.sprite.material.needsUpdate = true;
    slot.aspect = word.aspect;
    slot.size = 0.08 * (pet.spec.scale || 1);
    slot.age = 0;
    slot.life = 1.5;
    pet.head.updateWorldMatrix(true, false);
    slot.sprite.position.copy(pet.head.localToWorld(tmp.v.set(pet.hitHead.c.x, pet.hitHead.c.y + pet.hitHead.r.y * 2.2, 0)));
    slot.sprite.visible = true;
  }

  /** Decide what each animal does next: rest in a pose, wander, or come and greet the visitor. */
  function think(pet, dt, now) {
    const s = pet.s, ai = s.ai, dog = pet.kind === "dog", near = visitorDistance(pet);
    const awake = !pet.sleeper || now < s.awakeUntil;
    if (scene.petFocus?.pet === pet || now - s.lastTouch < 2500 || s.auto || stroke?.pet === pet) {
      if (ai.mode === "walk" || ai.mode === "approach") { ai.mode = "rest"; ai.target = null; s.pose = "stand"; play(pet, "stand"); }
      ai.until = Math.max(ai.until, now + 3000);
      return;
    }
    if (scene.reduced) return;
    if (dog && awake && near < 8.5 && (ai.mode === "rest" || ai.mode === "walk") && now > s.greetAt) {
      const target = greetTarget(pet);
      if (target) {
        Object.assign(ai, { mode: "approach", target, retarget: now + 700 });
        s.greetAt = now + 30000;
        call(pet, "hello", now);
      }
    }
    if (!dog && awake && near < 4 && !s.seen && Math.random() < 0.02) { s.seen = true; call(pet, "hello", now); }
    if (near > 8) s.seen = false;
    if (near < 16 && now > s.idleCallAt) {
      s.idleCallAt = now + 28000 + Math.random() * 40000;
      if (awake && Math.random() < (dog ? 0.3 : 0.45)) call(pet, dog ? "woof" : "hello", now);
    }
    if (ai.mode === "approach") {
      if (now > ai.retarget) { ai.retarget = now + 700; ai.target = greetTarget(pet) || ai.target; }
      if (near > 11) { ai.mode = "rest"; ai.until = now + 4000; play(pet, "stand"); s.pose = "stand"; }
    } else if (ai.mode === "greet") {
      if (near > 10) { ai.mode = "rest"; ai.until = now + 3000; s.pose = "stand"; play(pet, "stand"); }
    } else if (ai.mode === "halt") {
      // Stopped and standing; now settle: sit in front of the visitor, or rest in some pose.
      if (now > ai.until) {
        if (ai.next === "greet") { ai.mode = "greet"; s.pose = "sit"; }
        else {
          ai.mode = "rest";
          ai.until = now + 6000 + Math.random() * 12000;
          const poses = POSES[pet.kind];
          s.pose = poses[Math.floor(Math.random() * poses.length)];
        }
        play(pet, s.pose);
      }
    } else if (ai.mode === "rest" && now > ai.until && near > 2) {
      if (pet.sleeper && !awake) { ai.until = now + 15000; s.pose = "sleep"; play(pet, "sleep"); }
      else if (Math.random() < 0.6 && (ai.target = wanderTarget(pet))) { ai.mode = "walk"; ai.started = now; ai.departAt = 0; }
      else {
        const poses = POSES[pet.kind];
        s.pose = poses[Math.floor(Math.random() * poses.length)];
        play(pet, s.pose);
        ai.until = now + 7000 + Math.random() * 12000;
      }
    }
    // Moving (locomote() advances the body at the clips' own speed, so planted paws stay put).
    if ((ai.mode === "walk" || ai.mode === "approach") && ai.target) {
      // A sitting or lying animal gets up before it sets off.
      if (pet.clip !== "walk" && pet.clip !== "trot" && pet.clip !== "stand") { play(pet, "stand"); ai.departAt = now + 600; }
      if (pet.transition || now < (ai.departAt || 0)) return;
      const { x, z } = pet.root.position, [tx, tz] = ai.target, distance = Math.hypot(tx - x, tz - z);
      // A greeting dog trots over but drops to a walk for the last stretch...
      play(pet, ai.mode === "approach" && pet.actions.trot && distance > 1.4 ? "trot" : "walk");
      if (distance < 0.35 || (ai.mode === "walk" && now - ai.started > 30000)) {
        // ...then stops and stands a moment before it sits or lies down.
        Object.assign(ai, { next: ai.mode === "approach" ? "greet" : "rest", mode: "halt", until: now + 650, target: null });
        play(pet, "stand");
        return;
      }
      // Turn only as fast as it is moving, in an arc round the middle of its body: an animal steps round,
      // it doesn't spin on the spot (the planted paws hold their ground either way).
      const turn = wrapAngle(Math.atan2(-(tz - z), tx - x) - pet.root.rotation.y);
      const rate = Math.min(1.2, 0.1 + s.speed / 1.4) * Math.min(1, weightOf(pet.actions.walk) + weightOf(pet.actions.trot));
      const step = clamp(turn, -rate * dt, rate * dt), mid = pet.hitBody.c.x + pet.spine.position.x;
      if (step) {
        const h = pet.root.rotation.y, cx = Math.cos(h) * mid, cz = -Math.sin(h) * mid;
        pet.root.rotation.y = h + step;
        pet.root.position.x += cx - Math.cos(h + step) * mid;
        pet.root.position.z += cz + Math.sin(h + step) * mid;
      }
    }
  }

  function locomote(pet, dt) {
    const s = pet.s, { walk, trot } = pet.actions;
    // With reduced motion the clips hold still, and so does the animal (moving it would slide it along).
    s.speed = scene.reduced || s.tailRest?.touching ? 0 : weightOf(walk) * (walk?.getClip().speed || 0) + weightOf(trot) * (trot?.getClip().speed || 0);
    if (s.speed < 1e-3) return;
    const h = pet.root.rotation.y, nx = pet.root.position.x + Math.cos(h) * s.speed * dt, nz = pet.root.position.z - Math.sin(h) * s.speed * dt;
    if (inside([nx, nz], pet.lawn.ring) && !scene.hooks?.petBlocked?.(nx,nz)) pet.root.position.set(nx, pet.root.position.y, nz);
    else if (s.ai.mode === "walk" || s.ai.mode === "approach") {
      s.ai.mode = "rest";
      s.ai.until = performance.now() + 2000;
      s.ai.target = null;
      play(pet, "stand");
      s.pose = "stand";
    }
  }

  /**
   * Foot locking: a paw that touches down on the walk or trot stays on that spot of grass until the clip
   * lifts it, the leg bending to keep it there however the body moves or turns. Once the paw is up in the
   * air it lets go and, over a moment, swings back onto the clip's own path.
   */
  function plant(pet, dt) {
    const moving = weightOf(pet.actions.walk) + weightOf(pet.actions.trot), ground = pet.root.position.y;
    for (const leg of pet.legs) {
      leg.lower.updateWorldMatrix(true, false);
      const paw = leg.lower.localToWorld(ik.paw.copy(leg.tip)), lift = paw.y - ground - leg.rest;
      if (moving > 0.5 && lift < 0.003 && !leg.lock && leg.blend < 0.05) { leg.lock = true; leg.held.copy(paw); }
      if (leg.lock && (moving <= 0.5 || lift > 0.012 || leg.held.distanceTo(paw) > leg.reach * 0.5)) leg.lock = false;
      leg.blend = leg.lock ? 1 : Math.max(0, leg.blend - (dt || 1) / 0.18);
      if (leg.blend < 0.01) continue;
      const target = tmp.o.set(paw.x + (leg.held.x - paw.x) * leg.blend, leg.lock ? Math.max(paw.y, leg.held.y) : paw.y, paw.z + (leg.held.z - paw.z) * leg.blend);
      reachPaw(leg, paw, target);
    }
  }

  // ----- layered on the clips: gaze, face, ears, tail -----

  function overlay(pet, dt, now, camera) {
    const s = pet.s, t = now / 1000, reduced = !!scene.reduced, dog = pet.kind === "dog";
    const awake = !pet.sleeper || now < s.awakeUntil, asleep = pet.clip === "sleep";
    pet.root.updateMatrixWorld(true);
    const near = camera ? camera.position.distanceTo(pet.root.position) : Infinity;
    // Head: lean into a stroking hand, look at a nearby visitor, or glance about.
    let want = 0, yaw = 0, pitch = 0, roll = 0;
    if (s.stroke > 0.12 && !asleep) {
      // A cheek or withers rub tips the neck toward the hand. Keep the ribs and planted feet still.
      const side = clamp(s.hand.z / ((s.onHead ? pet.hitHead : pet.hitBody).r.z || 1), -1, 1);
      const contact = s.stroke * (reduced ? 0 : 1);
      s.lean += (side - s.lean) * (1 - Math.exp(-dt * 7));
      pet.neck.quaternion.multiply(tmp.q.setFromEuler(tmp.e.set(0.045 * s.lean * contact, -0.065 * s.lean * contact, 0.055 * contact, "YZX")));
      pet.head.quaternion.multiply(tmp.q.setFromEuler(tmp.e.set(0.09 * s.lean * contact, -0.08 * s.lean * contact, (s.onHead ? 0.19 : 0.07) * contact, "YZX")));
    }
    // The overhead detail camera is the visitor's view of the fur. Keep the head
    // in its resting pose until the hand reaches it.
    else if (awake && !asleep && scene.petFocus?.pet !== pet && camera && near < 7.5) {
      const local = pet.root.worldToLocal(tmp.v.copy(camera.position)).sub(pet.root.worldToLocal(pet.head.getWorldPosition(tmp.o)));
      yaw = clamp(Math.atan2(-local.z, local.x), -.66, .66);
      pitch = clamp(Math.atan2(local.y, Math.hypot(local.x, local.z)), -.24, dog ? .18 : .23);
      want = .72 * THREE.MathUtils.smoothstep(local.x / Math.max(.001, Math.hypot(local.x,local.z)), -.52, .42);
    } else if (awake && !asleep && !reduced && scene.petFocus?.pet !== pet) {
      if (now > s.glanceAt) { s.glanceAt = now + 3500 + Math.random() * 5000; s.glance = [(Math.random() - 0.5) * 1.1, (Math.random() - 0.4) * 0.3]; }
      [yaw, pitch] = s.glance;
      want = 0.6;
    }
    s.look += (want - s.look) * (dt ? 1 - Math.exp(-dt * 4) : 1);
    if (s.look > 0.01 && want) {
      tmp.q.setFromEuler(tmp.e.set(roll, yaw, pitch, "YZX"));
      // Judge the sightline in the body frame so the seated chest cannot tilt the muzzle a second time.
      tmp.q.premultiply(pet.root.getWorldQuaternion(tmp.r));
      tmp.q.premultiply(pet.head.parent.getWorldQuaternion(tmp.r).invert());
      pet.head.quaternion.slerp(tmp.q, s.look);
    }
    // Eyes: half shut with pleasure, shut asleep, the odd blink.
    if (!reduced && now > s.blinkAt) { s.blinkAt = now + 2200 + Math.random() * 3800; s.blinkUntil = now + 140; }
    const lid = !awake || asleep ? 0.06 : now < s.blinkUntil ? 0.1 : s.stroke > 0.25 ? 0.3 : 1;
    s.lid += (lid - s.lid) * (dt ? 1 - Math.exp(-dt * 18) : 1);
    setPetEyelids(pet.eyes,s.lid);
    // Mouth: open for a call; a happy or hot dog pants with its tongue out.
    let open = 0;
    if (s.mouth) {
      const k = (now - s.mouth.start) / s.mouth.ms;
      if (k >= 1) s.mouth = null;
      else open = s.mouth.dog ? Math.abs(Math.sin(k * Math.PI * s.mouth.count)) * .32 : Math.sin(k * Math.PI) * .26;
    }
    const happy = dog ? clamp(s.joy * 1.3 + s.stroke, 0, 1.6) : 0;
    const panting = dog && awake && (happy > .42 || s.speed > .72);
    if (panting && !open) open = .178 + .036 * Math.sin(t * 6.2);
    if (open) pet.jaw.quaternion.multiply(tmp.q.setFromAxisAngle(Z, -open));
    pet.chin.visible = open > .06;
    if (pet.chin.morphTargetInfluences) pet.chin.morphTargetInfluences[0] = Math.min(1, open * 2);
    pet.tongue.visible = panting || (open > 0.2 && !dog);
    // Occasional ear flicks and a slight tilt during a head stroke.
    if (!reduced && now > s.twitchAt) { s.twitchAt = now + 2500 + Math.random() * 4500; s.twitchUntil = now + 260; s.twitchEar = Math.random() < 0.5 ? 0 : 1; }
    pet.ears.forEach((ear, i) => {
      const flick = now < s.twitchUntil && i === s.twitchEar ? Math.sin(((s.twitchUntil - now) / 260) * Math.PI) : 0;
      ear.bone.quaternion.multiply(tmp.q.setFromAxisAngle(X, ear.side * 0.25 * flick));
      ear.bone.quaternion.multiply(tmp.q.setFromAxisAngle(Z, -0.2 * s.stroke * (s.onHead ? 1 : 0)));
    });
    // Tail: dogs wag (harder when happy or greeting), cats swish.
    if (s.tailRest?.touching) return;
    const wagRate = dog ? 1.25 + 1.8 * Math.min(1, happy) + (near < 5 ? 0.65 : 0) : asleep ? 0.16 : 0.42;
    const wagAmp = reduced ? 0 : dog ? 0.12 + 0.29 * Math.min(1, happy) + (near < 5 ? 0.10 : 0) : (asleep ? 0.015 : 0.075) + 0.08 * s.stroke;
    s.wagPhase = (s.wagPhase + dt * wagRate * Math.PI * 2) % (Math.PI * 2);
    pet.tail.forEach((bone, i) => {
      const gain = dog ? 0.66 - 0.075 * i : 0.18 + 0.17 * i;
      const angle = gain * wagAmp * Math.sin(s.wagPhase - 0.32 * i);
      bone.quaternion.multiply(tmp.q.setFromAxisAngle(pet.wagAxes[i], angle));
    });
  }

  function animate(pet, dt, now, camera, held) {
    const s = pet.s, reduced = !!scene.reduced;
    if (s.auto) {
      const focus = scene.petFocus?.pet === pet ? scene.petFocus : null;
      const k = (now - s.auto.start) / (s.auto.until - s.auto.start);
      if (k >= 1) {
        setTailContact(pet, false);
        sound.releaseBrush();
        s.auto = null;
        focus?.hand?.(scene, null);
      }
      else if (s.auto.kind === "stroke") {
        const c = pet.hitBody.c, r = pet.hitBody.r;
        // Run the virtual hand over the posed back, with exactly the same surface samples as a pointer.
        const top = pet.spine.localToWorld(tmp.v.set(c.x + r.x * (0.78 - 1.56 * k), c.y, 0));
        top.y += 1.2 * pet.spec.scale;
        const at = skinContact(pet, pick.ray.set(top, pick.down));
        if (at) {
          at.pressure = 0.65;
          const travel = s.auto.last ? at.bindPoint.distanceTo(s.auto.last) : 0;
          feel(pet, at, travel, now, !s.auto.last);
          s.auto.last = at.bindPoint;
          s.auto.contact = at;
          focus?.hand?.(scene, at, at.pressure);
        } else { s.auto.last = null; s.auto.contact = null; }
      } else {
        const at=tailContactAt(pet,.12+.84*k,scene.camera.getWorldDirection(tmp.d).negate());
        at.pressure=.55;
        const travel=s.auto.last ? at.bindPoint.distanceTo(s.auto.last) : 0;
        feel(pet,at,travel,now,!s.auto.last);
        s.auto.last=at.bindPoint; s.auto.contact=at;
        focus?.hand?.(scene,at,at.pressure);
      }
    }
    const touching = !!held || now - s.lastTouch < 170;
    s.stroke += ((touching ? 1 : 0) - s.stroke) * (1 - Math.exp(-dt * (touching ? 10 : 2.5)));
    pet.brush.uBrushPressure.value = held ? s.stroke * held.pressure :
      s.stroke * Math.exp(-Math.max(0, now - s.lastBrush - 170) * 0.0025);
    s.joy = Math.max(0, s.joy - dt * 0.07);
    think(pet, dt, now);
    // Three.js skips rewriting unchanged keyframe values. Restore the sampled pose before
    // updating, otherwise the previous frame's jaw, ear, tail or foot offsets accumulate.
    pet.skeleton.bones.forEach((bone, i) => bone.quaternion.copy(pet.clipPose[i]));
    pet.bones.hips.position.copy(pet.clipHipPosition);
    pet.mixer.update(reduced && !touching ? 0 : dt);
    pet.clipHipPosition.copy(pet.bones.hips.position);
    pet.skeleton.bones.forEach((bone, i) => pet.clipPose[i].copy(bone.quaternion));
    finishTransition(pet);
    locomote(pet, dt);
    overlay(pet, dt, now, camera);
    applyTailRest(pet, dt);
    plant(pet, dt);
    pet.surface.current = pet.surface.poseCurrent = false;
    const near = camera ? camera.position.distanceTo(pet.root.position) : Infinity;
    if (pet.sleeper && now > s.awakeUntil && pet.clip === "sleep" && !reduced && near < 18 && now > s.snoozeAt) {
      s.snoozeAt = now + 2400;
      group.userData.pools.snooze.spawn(pet.head.localToWorld(tmp.v.set(pet.hitHead.c.x, pet.hitHead.c.y + pet.hitHead.r.y * 1.6, 0)), { velocity: [0.05, 0.16, 0.02], life: 2.6, size: 0.1, sway: 0.4 });
    }
    return touching || !!s.tailRest || s.stroke > 0.01 || s.speed > 0.03 || !!s.mouth;
  }

  // ----- stroking -----

  const pick = {
    ray: new THREE.Ray(), localRay: new THREE.Ray(), inverse: new THREE.Matrix4(), down: new THREE.Vector3(0, -1, 0),
    a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), sample: new THREE.Vector3(),
    restU: new THREE.Vector3(), restV: new THREE.Vector3(), nearest: new THREE.Vector3(), sphere: new THREE.Sphere()
  };

  /** Intersect the actual skin once per input sample. The deformed positions are shared by
   * all input events until the next animation update. Barycentric coordinates carry the contact
   * back to the same triangle on the rest mesh, including across blended shoulder/neck joints. */
  function skinContact(pet, ray, following = false) {
    const mesh = pet.shells[0], geometry = mesh.geometry, surface = pet.surface;
    const { a, b, c, sample, nearest, localRay, sphere } = pick;
    mesh.updateWorldMatrix(true, false);
    localRay.copy(ray).applyMatrix4(pick.inverse.copy(mesh.matrixWorld).invert());
    sphere.copy(geometry.boundingSphere);
    sphere.radius *= 2;
    if (!localRay.intersectsSphere(sphere)) return null;
    // Once the palm is down, pick a material point on the skeletal pose. The
    // hand still rests on the displaced triangle below. Recasting into its own
    // transient dent otherwise exposes a distant belly or leg on alternate frames.
    const vertices = following ? (surface.posed ||= surface.vertices.clone()) : surface.vertices;
    const current = following ? "poseCurrent" : "current";
    if (!surface[current]) {
      pet.root.updateMatrixWorld(true);
      for (let i = 0; i < vertices.count; i++) {
        if (following) mesh.applyBoneTransform(i,sample.fromBufferAttribute(pet.tissue.bindPosition,i));
        else mesh.getVertexPosition(i,sample);
        vertices.setXYZ(i,sample.x,sample.y,sample.z);
      }
      surface[current] = true;
    }
    const index = geometry.index.array;
    let distanceSq = Infinity, face = -1;
    for (let offset = 0; offset < index.length; offset += 3) {
      a.fromBufferAttribute(vertices, index[offset]);
      b.fromBufferAttribute(vertices, index[offset + 1]);
      c.fromBufferAttribute(vertices, index[offset + 2]);
      if (!localRay.intersectTriangle(a, b, c, false, sample)) continue;
      const d = localRay.origin.distanceToSquared(sample);
      if (d < distanceSq) { distanceSq = d; face = offset; nearest.copy(sample); }
    }
    if (face < 0) return null;
    const ids = [index[face], index[face + 1], index[face + 2]];
    const barycentric = THREE.Triangle.getBarycoord(nearest, a.fromBufferAttribute(vertices, ids[0]),
      b.fromBufferAttribute(vertices, ids[1]), c.fromBufferAttribute(vertices, ids[2]), new THREE.Vector3());
    if (following) {
      mesh.getVertexPosition(ids[0],a);mesh.getVertexPosition(ids[1],b);mesh.getVertexPosition(ids[2],c);
      nearest.copy(a).multiplyScalar(barycentric.x).addScaledVector(b,barycentric.y).addScaledVector(c,barycentric.z);
    }
    const point = mesh.localToWorld(nearest.clone()), distance = ray.origin.distanceTo(point);
    if (distance > REACH) return null;
    const bindPoint = new THREE.Vector3(), bindNormal = new THREE.Vector3(), attrs = geometry.attributes;
    const { bindPosition, bindNormal: restNormals } = pet.tissue;
    const worldNormal = THREE.Triangle.getNormal(a, b, c, new THREE.Vector3()).transformDirection(mesh.matrixWorld);
    if (worldNormal.dot(ray.direction) > 0) worldNormal.negate();
    const palmAxis = palmAcross(worldNormal, scene.camera, pet, new THREE.Vector3(), point);
    const palmForward = new THREE.Vector3().crossVectors(worldNormal, palmAxis);
    // The palm's width and length must follow the same patch of coat as its joints move.
    b.sub(a); c.sub(a);
    const d00 = b.dot(b), d01 = b.dot(c), d11 = c.dot(c), det = d00 * d11 - d01 * d01;
    a.fromBufferAttribute(bindPosition, ids[0]);
    const restU = pick.restU.fromBufferAttribute(bindPosition, ids[1]).sub(a);
    const restV = pick.restV.fromBufferAttribute(bindPosition, ids[2]).sub(a);
    for (const axis of [palmAxis, palmForward]) {
      axis.transformDirection(pick.inverse);
      if (det <= 1e-16) continue;
      const d0 = axis.dot(b), d1 = axis.dot(c);
      axis.copy(restU).multiplyScalar((d11*d0 - d01*d1) / det)
        .addScaledVector(restV, (d00*d1 - d01*d0) / det).normalize();
    }
    let head = 0, tail = 0, tailBone = 0, coatLoft = 0;
    ids.forEach((idx, corner) => {
      const fraction = barycentric.getComponent(corner);
      coatLoft += attrs.fur.getX(idx) * fraction;
      bindPoint.addScaledVector(a.fromBufferAttribute(bindPosition, idx), fraction);
      bindNormal.addScaledVector(a.fromBufferAttribute(restNormals, idx), fraction);
      for (let k = 0; k < 4; k++) {
        const bone = pet.skeleton.bones[attrs.skinIndex.getComponent(idx, k)].name;
        const weight = fraction * attrs.skinWeight.getComponent(idx, k);
        if (bone === "head" || bone.startsWith("ear_")) head += weight;
        if (bone.startsWith("tail_")) { tail+=weight; tailBone+=weight*(Number(bone.slice(5))-1); }
      }
    });
    const region = tail > 0.5 ? "tail" : head > 0.5 ? "head" : "back";
    const contact = { owner: api, pet, region, point, bindPoint, bindNormal: bindNormal.normalize(), faceIndex: face / 3,
      barycentric, distance, worldNormal, palmAxis, palmForward, coatLoft, cursor: PET_CURSOR, stroke: true };
    return region === "tail" ? markTailHit(contact,tailBone/tail) : contact;
  }

  function hit(ray) {
    if (!pets || !group.visible || !scene.lawnView || scene.droneView) return null;
    let best = null;
    for (const pet of pets) {
      if (scene.petFocus && scene.petFocus.pet !== pet) continue;
      if (pet.root.position.distanceTo(ray.origin) > REACH + 1.5) continue;
      const at = skinContact(pet, ray);
      if (at && (!best || at.distance < best.distance)) best = at;
    }
    return best;
  }

  function begin(target, ray, now = performance.now(), options = {}) {
    const pet = target.pet, hover = options.hover ?? target.hover ?? false;
    let at = target.bindPoint ? target : skinContact(pet, ray);
    if (target.region === "tail" && at?.region !== "tail") {
      at = tailContactAt(pet,nearestTailStation(pet,target.point),ray.direction.clone().negate());
    }
    if (!at) return false;
    pet.s.auto = null;
    setTailContact(pet, at.region === "tail");
    stroke = { pet, hover, contact: hover ? null : at, initialContact: hover ? at : null,
      moved: 0, left: false, pressure: options.pressure ?? target.pressure ?? (hover ? .28 : .72) };
    at.pressure = stroke.pressure;
    if (at.region === "tail") pet.s.lastTouch = now;
    if (!hover) {
      sound.prime();
      feel(pet,at,0,now,true);
    }
    return true;
  }

  function move(ray, { pixels = 0, now = performance.now(), pressure } = {}) {
    if (!stroke) return false;
    const { pet } = stroke;
    const prior=stroke.contact || stroke.initialContact;
    const at=skinContact(pet,ray,!!prior);
    // Give the ray time to cross a silhouette. A wagging tail can briefly
    // cover the back, and a thin gap between haunches can expose the far leg.
    if (at && prior && pixels<12 && at.bindPoint.distanceToSquared(prior.bindPoint)>.038**2) {
      const probe=stroke.crossing;
      if (!probe || probe.region!==at.region || probe.point.distanceToSquared(at.bindPoint)>.07**2) {
        stroke.crossing={region:at.region,point:at.bindPoint.clone(),start:now,pixels:0};
      }
      const crossing=stroke.crossing;
      crossing.pixels+=pixels;
      if (now-crossing.start<70 && crossing.pixels<14) return true;
    }
    stroke.crossing=null;
    setTailContact(pet, at?.region === "tail");
    stroke.initialContact = null;
    if (!at) {
      if (stroke.contact) sound.releaseBrush();
      stroke.contact = null;
      stroke.left = true;
      return false;
    }
    const previous = stroke.contact;
    const travel = previous ? at.bindPoint.distanceTo(previous.bindPoint) : 0;
    at.pressure = clamp(pressure ?? stroke.pressure, 0, 1);
    if (previous && travel < 1e-5 && pixels < 0.5) {
      stroke.contact = at;
      return true;
    }
    const start = !previous || travel > 0.22 * pet.spec.scale || at.bindNormal.dot(previous.bindNormal) < -0.25;
    stroke.contact = at;
    stroke.moved += start ? 0 : travel;
    feel(pet, at, start ? 0 : travel, now, start);
    return true;
  }

  function wake(pet, now) {
    if (pet.sleeper && now > pet.s.awakeUntil) note("wake-" + pet.def.id, "🐱", `${pet.def.zh}被你摸醒了，伸了个懒腰`, `${pet.def.en} wakes up and stretches`);
    pet.s.awakeUntil = now + 14000;
    if (pet.clip === "sleep") { pet.s.pose = "loaf"; play(pet, "loaf"); }
  }

  function feel(pet, contact, travel, now, start = false) {
    const s = pet.s;
    wake(pet, now);
    const strokeInfo = writeFurStroke(pet, contact, travel, now, start);
    if (!start && travel > 0 && strokeInfo) brushSound(pet, strokeInfo, travel, contact.region);
    s.lastTouch = now;
    s.onHead = contact.region === "head";
    s.hand.copy(contact.point);
    (s.onHead ? pet.head : pet.spine).worldToLocal(s.hand);
    s.joy = Math.min(1.6, s.joy + travel * 1.5);
    s.heart += travel;
    if (s.heart > 0.2) {
      s.heart = 0;
      pet.head.updateWorldMatrix(true, false);
      const at = pet.head.localToWorld(tmp.v.set(pet.hitHead.c.x, pet.hitHead.c.y + pet.hitHead.r.y * 1.3, (Math.random() - 0.5) * 0.04));
      group.userData.pools.hearts.spawn(at, { velocity: [(Math.random() - 0.5) * 0.12, 0.42 + Math.random() * 0.2, (Math.random() - 0.5) * 0.12], life: 1.5 });
    }
    if (s.joy > 0.35) {
      if (pet.kind === "cat") note("pet-" + pet.def.id, "🐱", `${pet.def.breed[0]}${pet.def.zh}舒服得眯起眼，打起了呼噜`, `${pet.def.en} the ${pet.def.breed[1]} closes their eyes and purrs`);
      else note("pet-" + pet.def.id, "🐶", `${pet.def.breed[0]}${pet.def.zh}开心得直摇尾巴`, `${pet.def.en} the ${pet.def.breed[1]} can't stop wagging`);
    }
  }

  function end(now = performance.now(), { cancel = false } = {}) {
    if (!stroke) return;
    const { pet, moved, contact, left, hover } = stroke;
    setTailContact(pet, false);
    if (!cancel && !hover && !left && contact && contact.region !== "tail" && moved < 0.02) {
      sound.pat(pet.kind);
      call(pet, pet.kind === "cat" ? "mrrp" : "huff", now, true);
      pet.s.joy = Math.min(1.6, pet.s.joy + 0.18);
      pet.s.heart = 0.25;
      feel(pet, contact, 0, now, true);
    }
    sound.releaseBrush();
    stroke = null;
  }

  function endStroke() { if (stroke) end(performance.now(), { cancel: true }); }

  /** Keep the walker from stepping onto a resident. */
  function collide(view) {
    if (!pets || !group.visible || !view?.eye) return;
    for (const pet of pets) {
      const dx = view.eye.x - pet.root.position.x, dz = view.eye.z - pet.root.position.z, d = Math.hypot(dx, dz);
      if (d < pet.radius && d > 1e-6) { view.eye.x = pet.root.position.x + (dx / d) * pet.radius; view.eye.z = pet.root.position.z + (dz / d) * pet.radius; }
    }
  }

  function nearestInFront(maxDistance = 4.5) {
    if (!pets) return null;
    const camera = scene.camera, forward = camera.getWorldDirection(tmp.d);
    let best = null;
    for (const pet of pets) {
      const to = tmp.v.copy(pet.root.position).sub(camera.position), d = to.length();
      if (d > maxDistance || to.normalize().dot(forward) < 0.25) continue;
      if (!best || d < best.d) best = { pet, d };
    }
    return best?.pet || null;
  }

  function onKey(event) {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || !group.visible || !scene.lawnView || scene.droneView || scene.helicopterView || scene.active === false) return;
    const key = event.code === "Space" || event.key === " " ? "space" : event.code === "KeyT" ? "t" : null;
    const target = event.target, doc = scene.canvas?.ownerDocument;
    if (!key || target?.closest?.("button, a, input, textarea, select, [contenteditable], [role=textbox]") || doc?.querySelector?.("[data-checkin-deck]")) return;
    const stage = scene.canvas?.parentElement;
    if (stage && target && target !== doc?.body && !stage.contains(target)) return;
    const pet = scene.petFocus?.pet || nearestInFront();
    if (!pet || (stroke && !stroke.hover)) return;
    event.preventDefault();
    if (stroke?.hover) scene.endStroke?.(true);
    const now = performance.now();
    setTailContact(pet, key === "t");
    pet.s.auto = { kind: key === "t" ? "tail" : "stroke", start: now, until: now + 900 };
    pet.s.awakeUntil = now + 14000;
    if (pet.clip === "sleep") { pet.s.pose = "loaf"; play(pet, "loaf"); }
    sound.prime();
    call(pet, pet.kind === "cat" ? "mrrp" : "huff", now, true);
    scene.requestRender?.();
  }
  win.addEventListener?.("keydown", onKey);

  function setSeason(next) {
    const visible = next !== "winter";
    if (visible) ensure();
    if (group.visible !== visible) {
      group.visible = visible;
      if (!visible) {
        endStroke(); sound.hush();
        for (const pet of pets || []) { pet.tissue.reset(); pet.surface.current = false; pet.s.auto = null; setTailContact(pet, false); }
      }
    }
  }

  function step(dt, now) {
    if (!pets || !group.visible) return { alive: false, busy: false };
    group.userData.signals.visible = !scene.petFocus;
    const camera = scene.camera;
    let alive = false, busy = false, voice = null;
    for (const pet of pets) {
      pet.root.visible = !scene.petFocus || scene.petFocus.pet === pet;
      if (!pet.root.visible) continue;
      const near = camera ? camera.position.distanceTo(pet.root.position) : Infinity, s = pet.s;
      const held = stroke?.pet === pet ? stroke.contact || stroke.initialContact : null;
      const resting = scene.petFocus?.pet === pet ? scene.petFocus.restContact : null;
      const palm = held || s.auto?.contact || resting;
      setTailContact(pet, palm?.region === "tail" || (!held && s.auto?.kind === "tail"));
      if (pet.tissue.step(dt, palm)) { pet.surface.current = false; busy = true; }
      // A tail curled against the haunch must not leave a palm-sized dent on the back.
      if (settleCoat(pet, now, palm?.region === "tail" ? null : palm) && near < AWAKE) busy = true;
      // At lawn distance the individual shafts cover less than one pixel. Render their
      // filtered colour on the opaque hide and bring back physical guard hair at close range.
      const focalPixels = (scene.size?.height || 768) / (2 * Math.tan((camera?.fov || 60) * Math.PI / 360));
      const coatPixels = focalPixels * (.55 * pet.spec.scale) / Math.max(.05, near);
      const detail = THREE.MathUtils.smoothstep(coatPixels, 300, 560);
      pet.strandDetail.value = detail;
      if (coatPixels > 40 || near < 5 * Math.sqrt(pet.spec.scale)) pet.coatDetail.load();
      updateGuardCoat(pet, near, own, detail);
      if (near > AWAKE && !s.auto && !s.tailRest && s.stroke < 0.01 && !(stroke?.pet === pet)) continue;
      if (animate(pet, dt, now, camera, held)) busy = true;
      alive = alive || !scene.reduced;
      const afterStroke = clamp(s.joy * 1.65, 0, 1) * Math.exp(-Math.max(0, now - s.lastTouch - 450) / 1050);
      // A resting palm still feels the animal breathing. Follow the same pressure and release as its coat.
      const restingBreath = Math.sqrt(pet.brush.uPalmLoad.value) * (pet.kind === "cat" ? .49 : .35);
      const warmth = Math.max(afterStroke, restingBreath);
      if (near < 6 && warmth > .012) {
        const { gain, pan } = acousticPosition(pet, 6);
        const level = gain * warmth * (s.mouth ? .36 : 1);
        if (level > (voice?.level || .012)) voice = { kind: pet.kind, level, pan };
      }
      if (!hinted && scene.walkView && near < 3.6) {
        hinted = true;
        scene.hooks?.onNote?.({ icon: "🐾", zh: `拖动抚摸${pet.def.breed[0]}${pet.def.zh}`, en: `Drag across ${pet.def.en} to pet them` });
      }
    }
    sound.level("purr", voice?.kind === "cat" ? voice.level : 0, voice?.pan || 0);
    sound.level("pant", voice?.kind === "dog" ? voice.level : 0, voice?.pan || 0);
    if (voice) busy = true;
    const pools = group.userData.pools;
    if (pools.hearts.step(dt)) busy = true;
    if (pools.snooze.step(dt)) alive = true;
    for (const item of pools.said) {
      if (!item.sprite.visible) continue;
      item.age += dt;
      const k = item.age / item.life;
      if (k >= 1) { item.sprite.visible = false; continue; }
      busy = true;
      item.sprite.position.y += dt * 0.22;
      const size = item.size * Math.min(1, k * 8);
      item.sprite.scale.set(size * item.aspect, size, 1);
      item.sprite.material.opacity = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    }
    return { alive, busy };
  }

  const api = {
    group,
    nearby: () => group.visible ? nearestInFront(REACH) : null,
    primeSound: () => sound.prime(),
    restingContact(pet) {
      const { c, r } = pet.hitBody;
      const above = pet.spine.localToWorld(tmp.w.set(c.x + .30 * r.x, c.y, c.z - .32 * r.z));
      above.y += pet.spec.scale * 1.4;
      const hit = skinContact(pet, pick.ray.set(above, pick.down));
      if (hit) hit.pressure = .53;
      return hit;
    },
    finishPetting(pet) {
      pet.s.auto = null;
      setTailContact(pet, false);
      if (pet.tissue.reset()) pet.surface.current = false;
      sound.releaseBrush();
    },
    pettingCursor: PETTING_CURSOR,
    get pets() { return pets || []; },
    get stroking() { return !!stroke; },
    get handContact() { return stroke?.contact || stroke?.initialContact; },
    setSeason, step, hit, begin, move, end, endStroke, collide, play,
    setActive(value) { sound.setActive(value); if (!value) endStroke(); },
    dispose() {
      disposed = true;
      win.removeEventListener?.("keydown", onKey);
      sound.dispose();
      for (const pet of pets || []) { pet.mixer.stopAllAction(); pet.mixer.uncacheRoot(pet.root); }
      group.removeFromParent();
      for (const item of owned) item.dispose?.();
      for (const word of words.values()) word.map.dispose();
      for (const pool of Object.values(group.userData.pools || {})) for (const item of pool.items || pool) item.sprite.material.dispose();
    }
  };
  return api;
}
