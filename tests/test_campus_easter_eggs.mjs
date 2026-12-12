import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { indexBuildings } from "../web/src/campus/campusModel.js";
import { vueFixture } from "./vue-fixture.mjs";

const model = JSON.parse(await readFile(new URL("../web/assets/polyu-campus.json", import.meta.url), "utf8"));
const index = indexBuildings(model);

// Sprite textures only need a 2D context that accepts drawing calls under Node.
const ignore = () => {};
const context = new Proxy({}, {
  get: (target, key) => (key in target ? target[key]
    : key === "measureText" ? () => ({ width: 12 })
      : key === "createRadialGradient" || key === "createLinearGradient" ? () => ({ addColorStop: ignore }) : ignore),
  set: (target, key, value) => { target[key] = value; return true; }
});
globalThis.OffscreenCanvas ??= class { constructor(width, height) { this.width = width; this.height = height; } getContext() { return context; } };

async function campusFixture(t) {
  const fixture = await vueFixture(t);
  const dir = join(fixture.root, "node_modules", "three");
  await mkdir(dir);
  await writeFile(join(dir, "package.json"), '{"type":"module","main":"index.js"}');
  await copyFile(new URL("../web/vendor/three.module.min.js", import.meta.url), join(dir, "index.js"));
  const THREE = await import(pathToFileURL(join(dir, "index.js")).href);
  return { fixture, THREE };
}

let pets = null;
const petData = async () => (pets ||= JSON.parse(await readFile(new URL("../web/assets/pets/campus-pets.json", import.meta.url), "utf8")));

/** The parts of the campus scene the pets and the Christmas eggs read. */
function lawnScene(THREE, extra = {}) {
  const square = model.areas.find((area) => area.n === "University Square").r[0], lawn = [];
  for (let i = 0; i < square.length; i += 2) lawn.push([square[i], square[i + 1]]);
  const [lat0, lon0] = model.origin;
  return {
    model, index, lawn,
    centerOf: (id) => { const b = index.get(id); return b && [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2]; },
    lawnEye: new THREE.Vector3(-10.26, 1.99, 117.31), drone: { home: new THREE.Vector3(-7.1, 0.35, 111.3) },
    treeData: [], tallTrees: () => [], occupied: () => false, lawnHeight: (type) => (type === "park" ? 0.38 : 0.34),
    localPoint: ([lat, lon]) => [(lon - lon0) * 111320 * Math.cos((lat0 * Math.PI) / 180), (lat0 - lat) * 110574],
    scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(68, 1.5, 0.08, 3500), hooks: {},
    ...extra
  };
}

test("the lawn cats and dogs lie on open turf, two of them within reach of the lawn viewpoint", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { PETS, campusLawns, petPlaces, clearSpot } = await fixture.load("campus/campusPets.js");
  const { inside } = await fixture.load("campus/campusGeometry.js");
  const scene = lawnScene(THREE), lawns = campusLawns(model), places = petPlaces(scene);
  assert.equal(lawns[0].name, "University Square");
  assert.equal(places.filter(Boolean).length, PETS.length);
  const pad = (x,z) => Math.hypot(x + 1.886,z - 99.15) < 5.15;
  const spot = clearSpot({...scene, hooks:{petBlocked:pad}}, lawns[0], [-1.886,99.15]);
  assert.ok(spot && !pad(...spot), "a pet greeting the walker waits outside the landing area");
  places.forEach((place, i) => {
    assert.ok(inside([place.x, place.z], lawns[PETS[i].lawn].ring), place.def.id);
    for (const other of places.slice(i + 1)) assert.ok(Math.hypot(other.x - place.x, other.z - place.z) > 2, `${place.def.id} / ${other.def.id}`);
  });
  for (const id of ["mango", "doudou"]) {
    const p = places.find((place) => place.def.id === id), d = Math.hypot(p.x - scene.lawnEye.x, p.z - scene.lawnEye.z);
    assert.ok(d > 2.4 && d < 9, `${id} lies ${d.toFixed(1)} m from the viewpoint`);
    assert.ok(Math.hypot(p.x - scene.drone.home.x, p.z - scene.drone.home.z) > 2.6, `${id} keeps off the parked drone`);
  }
});

test("the Blender export carries a rigged, furred mesh and gait clips for each species", async () => {
  const pets = JSON.parse(await readFile(new URL("../web/assets/pets/campus-pets.json", import.meta.url), "utf8"));
  for (const name of ["cat", "shiba", "husky", "corgi"]) {
    const spec = pets.species[name];
    assert.ok(spec, name);
    assert.ok(spec.mesh.count > 1500, `${name} has a real mesh`);
    const face = spec.anchors.sculpt;
    assert.equal(face.filter(part => part.material === "iris").length, 2, `${name} has two fitted corneas`);
    assert.equal(face.filter(part => part.material === "lid").length, 4);
    for (const part of face) {
      const count = part.position.length / 3;
      assert.ok(part.index.length > 0 && part.index.every(i => Number.isInteger(i) && i >= 0 && i < count));
      if (part.material === "iris") assert.equal(part.uv.length, 2 * count);
    }
    const groom = Buffer.from(spec.mesh.groom, "base64");
    assert.equal(groom.length, spec.mesh.count * 3, `${name} has one comb direction per vertex`);
    for (let i = 0; i < groom.length; i += 3) {
      const length = Math.hypot(groom.readInt8(i), groom.readInt8(i + 1), groom.readInt8(i + 2));
      assert.ok(Math.abs(length - 127) < 1, `${name} has a unit groom direction at vertex ${i / 3}`);
    }
    for (const bone of ["root", "hips", "spine", "chest", "neck", "head", "jaw", "tail.1", "upperarm.L", "thigh.R", "foot.L"]) {
      assert.ok(spec.bones.some((b) => b.name === bone), `${name} has ${bone}`);
    }
    for (const clip of ["stand", "walk", "sit"]) assert.ok(spec.clips[clip], `${name} ${clip}`);
    for (const pose of ["sit", ...(name === "cat" ? ["sleep", "loaf"] : ["lie"])]) {
      const rise = spec.clips["rise_" + pose];
      assert.ok(rise && !rise.loop && rise.duration > 0.6, `${name} can rise from ${pose}`);
    }
    assert.ok(spec.clips.walk.speed > 0.15 && spec.clips.walk.speed < 1.5, `${name} walks at ${spec.clips.walk.speed} m/s`);
  }
  assert.ok(pets.species.husky.coats.husky, "the husky replaces the golden retriever");
  assert.ok(pets.species.shiba.clips.trot && pets.species.cat.clips.loaf && pets.species.cat.clips.sleep);
});

test("each lawn resident has a continuous skin, a registered coat, and its own iris and lid maps", async () => {
  const { species } = await petData();
  const coats = new Set(), irises = new Set();
  for (const [name, {mesh, anchors}] of Object.entries(species)) {
    const bytes = Buffer.from(mesh.index, "base64");
    const indices = mesh.indexType === "uint32" ? new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length/4)
      : new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length/2);
    const edges = new Map(), neighbours = Array.from({length: mesh.count}, () => []);
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = indices[i+j], b = indices[i+(j+1)%3];
        assert.ok(a !== b && a < mesh.count && b < mesh.count, name);
        const edge = Math.min(a,b)*mesh.count + Math.max(a,b);
        edges.set(edge, (edges.get(edge) || 0)+1);
        neighbours[a].push(b);
        neighbours[b].push(a);
      }
    }
    assert.ok([...edges.values()].every(n => n === 2), name + " has no open seams");
    const visited = new Set([0]);
    for (const a of visited) for (const b of neighbours[a]) visited.add(b);
    assert.equal(visited.size, mesh.count, name + " has no detached parts");
    for (const coat of Object.keys(mesh.colors)) {
      const uv = Buffer.from(mesh.markings[coat], "base64");
      assert.equal(uv.length, mesh.count * 6);
      assert.ok(uv.some((byte, i) => i % 6 === 5 && byte > 128), coat + " has painted areas");
      assert.equal(Buffer.from(anchors.optics[coat], "base64").length, 64*128*3);
      assert.equal(Buffer.from(anchors.irises[coat], "base64").length, 128*80*3);
      coats.add(mesh.markings[coat]);
      irises.add(anchors.irises[coat]);
    }
  }
  assert.equal(coats.size, 6);
  assert.equal(irises.size, 6);
});

test("a sparse brush stroke combs its whole path, stays on the touched surface and relaxes after release", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createCoatBrush, settleCoat, writeFurStroke } = await fixture.load("campus/campusPetGroom.js");
  const geometry = new THREE.BufferGeometry(), x = [-0.16, -0.08, 0, 0.08, 0.16, 0.24];
  const points = x.map((at) => [at, 0, 0]);
  points.push([-0.08, 0, -0.02]);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(), 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(points.flatMap((_, i) => [0, 0, i === x.length ? -1 : 1]), 3));
  geometry.setAttribute("groom", new THREE.Float32BufferAttribute(points.flatMap(() => [-1, 0, 0]), 3));
  geometry.setAttribute("fur", new THREE.Float32BufferAttribute(points.map(() => 1), 1));
  const spec = { scale: 1, fur: 0.008 }, groom = createCoatBrush(geometry, spec);
  const pet = { spec, groom, s: { lastBrush: -1e9 } };
  const draw = (at, now, start) => writeFurStroke(pet, {
    bindPoint: new THREE.Vector3(at, 0, 0), bindNormal: new THREE.Vector3(0, 0, 1), region: "back", pressure: 0.9
  }, 0.16, now, start);
  draw(-0.16, 1000, true);
  const against = draw(0, 1090);
  draw(0.16, 1180);
  assert.ok(against.speed > 0.5 && against.nap < -0.95);
  assert.ok(groom.pile.getX(1) < -0.65, "the gap between pointer events carries a raised nap");
  assert.ok(groom.pile.getW(1) < groom.pile.getW(3), "the start and end of a stroke settle at different times");
  assert.equal(groom.pile.getY(x.length), 0, "the far side of the thin surface is untouched");
  assert.ok(settleCoat(pet, 1680), "the visible stroke outlasts the hand");
  const along = draw(0.16, 1700, true);
  const smoothed = draw(0, 1800);
  assert.equal(along.speed, 0);
  assert.ok(smoothed.nap > 0.95 && groom.pile.getX(3) > 0.65, "a reverse pass flattens the raised fibres");
  assert.equal(settleCoat(pet, 12000), false);
});

test("one palm compresses a continuous, oriented footprint at the same physical size on cats and dogs", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createCoatBrush, writeFurStroke, settleCoat } = await fixture.load("campus/campusPetGroom.js");
  const samples = [[0,0,0], [-.012,0,0], [.012,0,0], [.031,0,0], [0,.031,0], [0,-.024,0], [.052,0,0]];
  function held(scale, pressure) {
    const geometry = new THREE.BufferGeometry(), spec = { scale, fur: .01 };
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(samples.flat(),3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(samples.flatMap(() => [0,0,1]),3));
    geometry.setAttribute("groom", new THREE.Float32BufferAttribute(samples.flatMap(() => [0,1,0]),3));
    geometry.setAttribute("fur", new THREE.Float32BufferAttribute(samples.map(() => 1),1));
    const pet = { spec, groom: createCoatBrush(geometry,spec), s: { lastBrush: -Infinity } };
    const contact = { bindPoint: new THREE.Vector3(), bindNormal: new THREE.Vector3(0,0,1),
      palmAxis: new THREE.Vector3(1,0,0), palmForward: new THREE.Vector3(0,1,0), pressure };
    writeFurStroke(pet, contact, 0, 100, true);
    settleCoat(pet, 100, contact); settleCoat(pet, 1400, contact);
    const u = pet.groom.uniforms;
    assert.equal(u.uPalmLoad.value, pressure);
    assert.ok(u.uPalmAxis.value.equals(contact.palmAxis) && u.uPalmForward.value.equals(contact.palmForward));
    assert.ok(samples.every((_, i) => pet.groom.bend.getX(i) === 0 && pet.groom.bend.getY(i) === 0));
    settleCoat(pet, 1450);
    assert.ok(u.uPalmLoad.value < pressure && u.uPalmLoad.value > pressure * .7, "lifting the palm releases it gradually");
    return samples.map((_, i) => pet.groom.pile.getY(i));
  }
  const strong = held(1, 1), light = held(1, .1);
  assert.deepEqual(held(2.7,1), strong);
  for (const i of [0,1,2,4,5]) assert.ok(strong[i] > .035, "palm centre, fleshy pads, finger base and heel all touch");
  assert.ok(strong[4] > strong[3] * 1.5, "the footprint extends towards the fingers");
  assert.ok(strong[3] > .02 && light[3] === 0, "pressure widens the footprint");
  assert.equal(strong[6], 0);
});

test("a resting palm loads without a stroke, and a sliding palm parts both sides of the fur", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createCoatBrush, writeFurStroke, settleCoat } = await fixture.load("campus/campusPetGroom.js");
  const points = [[0,0,0], [0,.028,0], [0,-.028,0], [0,.070,0]];
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(),3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(points.flatMap(() => [0,0,1]),3));
  g.setAttribute("groom", new THREE.Float32BufferAttribute(points.flatMap(() => [1,0,0]),3));
  g.setAttribute("fur", new THREE.Float32BufferAttribute(points.map(() => 1),1));
  const spec = { scale:1, fur:.006 }, pet = { spec, groom:createCoatBrush(g,spec), s:{lastBrush:-Infinity} };
  const contact = {bindPoint:new THREE.Vector3(), bindNormal:new THREE.Vector3(0,0,1), pressure:.52,
    palmForward:new THREE.Vector3(1,0,0), palmAxis:new THREE.Vector3(0,1,0)};
  settleCoat(pet, 100, contact);
  settleCoat(pet, 1200, contact);
  const {uniforms, bend, pile, slope} = pet.groom;
  assert.equal(uniforms.uPalmLoad.value, .52);
  assert.ok(points.every((_,i) => pile.getX(i)===0 && pile.getZ(i)===0 && bend.getX(i)===0));
  function drag(x, time, start=false) {
    contact.bindPoint.x=x;
    contact.pressure=.90;
    return writeFurStroke(pet,contact,start ? 0 : .14,time,start);
  }
  drag(-.07,1300,true);
  drag(.07,1400);
  assert.ok(bend.getX(0)>.10, "stroking in the existing direction visibly drags the tips forward");
  assert.ok(bend.getY(1)>.25 && bend.getY(2)<-.25, "the tips part away from the lane on both sides");
  assert.ok(pile.getY(0)>pile.getY(1) && pile.getZ(1)>pile.getZ(0), "compressed centre and raised bank");
  assert.ok(slope.getY(1)*slope.getY(2)<0, "the two shoulders catch light in different directions");
  const along = pile.getZ(0);
  drag(-.07,1500);
  assert.ok(pile.getZ(0)>along+.10 && pile.getX(0)<-.5, "reversing raises the short hair in the lane");
  assert.ok(bend.getX(3)===0 && pile.getY(3)===0, "the surrounding coat keeps its previous direction");
});

test("close-up guard hairs are rooted on the Blender skin and share its stroke and skeleton", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const scene = lawnScene(THREE), api = createPets(scene, {data: await petData()});
  api.setSeason("summer");
  const pet = api.pets.find((p) => p.def.id === "mango"), surface = pet.shells[0].geometry;
  // Enter close-up while the shoulder is already indented. Scattering on the
  // current deformed geometry would apply the same movement twice to new roots.
  const { bindPosition,bindNormal } = pet.tissue;
  const chest = pet.skeleton.bones.findIndex(b=>b.name==="chest");
  const shoulder = Array.from(surface.attributes.skinIndex.array).findIndex((v,k)=>k%4===0 && v===chest)/4;
  assert.ok(shoulder>=0);
  const contact = {bindPoint:new THREE.Vector3().fromBufferAttribute(bindPosition,shoulder),
    bindNormal:new THREE.Vector3().fromBufferAttribute(bindNormal,shoulder),pressure:.95,region:"back"};
  pet.tissue.step(.12,contact);
  scene.camera.position.copy(pet.root.position).add(new THREE.Vector3(0,.25,.5));
  api.step(1/60,100);
  const guard = pet.guardCoat, geom = guard.geometry;
  assert.ok(guard.isSkinnedMesh && geom.isInstancedBufferGeometry && geom.instanceCount > 5000);
  assert.equal(guard.skeleton, pet.shells[0].skeleton);
  assert.equal(pet.groom.texture.image.data.buffer, surface.attributes.coatBend.data.array.buffer);
  assert.equal(pet.shells[0].material.userData.fur.uTissueState.value,pet.tissue.texture);
  assert.ok("FUR_TISSUE" in guard.material.defines);
  const local = new THREE.Vector3(), p = new THREE.Vector3(), expected = new THREE.Vector3(), displaced = new THREE.Vector3();
  let maxDisplacement = 0;
  const {fibreRoot, rootVertices, rootBary, skinWeight} = geom.attributes;
  for (let i = 0; i < geom.instanceCount; i += 9) {
    const weights = [rootBary.getX(i), rootBary.getY(i), 1-rootBary.getX(i)-rootBary.getY(i)];
    expected.set(0,0,0); displaced.set(0,0,0);
    for (let j = 0; j < 3; j++) {
      const vertex = rootVertices.getComponent(i,j);
      expected.addScaledVector(p.fromBufferAttribute(bindPosition,vertex), weights[j]);
      displaced.addScaledVector(p.fromBufferAttribute(surface.attributes.position,vertex), weights[j]);
    }
    assert.ok(local.fromBufferAttribute(fibreRoot,i).distanceTo(expected) < 1e-5);
    maxDisplacement = Math.max(maxDisplacement,displaced.distanceTo(expected));
    assert.ok(Math.abs(skinWeight.getX(i)+skinWeight.getY(i)+skinWeight.getZ(i)+skinWeight.getW(i)-1) < 1e-5);
  }
  assert.ok(maxDisplacement>.001, "sampled roots include the moved shoulder");
  scene.size = { width: 390, height: 400 };
  scene.camera.position.copy(pet.root.position).add(new THREE.Vector3(0,.24,.97));
  api.step(1/60,112);
  assert.equal(guard.visible, false, "a small animal on screen uses the filtered coat");
  scene.size.height = 1800;
  api.step(1/60,114);
  assert.ok(guard.visible && geom.instanceCount > 1000, "resolved close-up fibres return at the same distance");
  scene.camera.position.x += 20;
  api.step(1/60,117);
  assert.equal(pet.guardCoat, guard);
  assert.equal(geom.instanceCount, 0);
  assert.equal(guard.visible, false);
  api.dispose();
});

test("a blink closes both lids over each iris and reopens without distorting the pupil", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const { setPetEyelids } = await fixture.load("campus/campusPetFace.js");
  const api = createPets(lawnScene(THREE), {data: await petData()});
  api.setSeason("spring");
  for (const pet of api.pets) {
    assert.equal(pet.eyes.length, 2);
    setPetEyelids(pet.eyes, 1);
    const open = pet.eyes.map(eye => eye.userData.cornea.geometry.attributes.uv.array.slice());
    setPetEyelids(pet.eyes, .45);
    for (const [i, eye] of pet.eyes.entries()) {
      assert.equal(eye.scale.y, 1, "the entire eye never flattens");
      assert.ok(eye.userData.cornea.visible);
      assert.notDeepEqual(eye.userData.cornea.geometry.attributes.uv.array, open[i]);
    }
    setPetEyelids(pet.eyes, .06);
    for (const eye of pet.eyes) {
      assert.ok(!eye.userData.cornea.visible);
      const lids = eye.children.filter(part => part.visible);
      assert.equal(lids.length, 2);
      const [lower, upper] = lids.map(part => part.geometry.attributes.position.array);
      assert.deepEqual(lower.slice(0, 75), upper.slice(0, 75), "both lash lines meet");
    }
    setPetEyelids(pet.eyes, 1);
    for (const [i, eye] of pet.eyes.entries()) {
      assert.ok(eye.userData.cornea.visible);
      assert.deepEqual(eye.userData.cornea.geometry.attributes.uv.array, open[i]);
    }
  }
  api.dispose();
});

test("continued panting and ear movement stay within the joint's range", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const scene = lawnScene(THREE), pets = createPets(scene, { data: await petData() });
  pets.setSeason("spring");
  const dog = pets.pets.find((p) => p.def.id === "doudou"), neutral = new THREE.Quaternion();
  scene.camera.position.copy(dog.root.position).add(new THREE.Vector3(2, 1, 0));
  dog.s.ai.until = dog.s.idleCallAt = Infinity;
  pets.step(1/60, 980);
  assert.equal(dog.tongue.visible, false, "a quietly resting dog keeps its mouth closed");
  dog.s.joy = .9;
  dog.s.twitchAt = 900;
  let moved = false;
  for (let i = 0; i < 150; i++) {
    pets.step(1 / 60, 1000 + i * 1000 / 60);
    const earAngle = dog.ears[dog.s.twitchEar].bone.quaternion.angleTo(neutral);
    moved ||= earAngle > 0.10;
    assert.ok(earAngle < 0.26, "an ear flick returns to its authored rotation each frame");
    assert.ok(dog.jaw.quaternion.angleTo(neutral) < 0.24, "each pant opens the jaw at its hinge");
  }
  assert.ok(moved, "the ears actually flicked");
  assert.ok(dog.tongue.visible, "the dog actually panted");
  pets.dispose();
});

test("resting animals support their weight on the skinned paws, breast and haunch", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const pets = createPets(lawnScene(THREE), { data: await petData() });
  pets.setSeason("summer");
  const point = new THREE.Vector3();
  for (const id of ["mango", "doudou", "erha", "toast"]) {
    const pet = pets.pets.find((p) => p.def.id === id), mesh = pet.shells[0];
    for (const pose of pet.kind === "cat" ? ["loaf", "sleep", "sit"] : ["lie", "sit"]) {
      pet.mixer.stopAllAction();
      pet.actions[pose].reset().play();
      pet.mixer.update(0.01);
      pet.root.updateMatrixWorld(true);
      const lows = new Map(), indices = mesh.geometry.attributes.skinIndex;
      for (let i = 0; i < indices.count; i++) {
        mesh.getVertexPosition(i, point);
        const bone = pet.skeleton.bones[indices.getX(i)].name;
        lows.set(bone, Math.min(lows.get(bone) ?? Infinity, point.y));
      }
      const supports = ["forepaw_L", "forepaw_R", "hindpaw_L", "hindpaw_R"];
      if (pose !== "sit") supports.push("chest");
      for (const bone of supports) assert.ok(Math.abs(lows.get(bone)) < 0.012, `${id} ${pose} ${bone}: ${lows.get(bone)} m`);
      assert.ok(Math.abs(Math.min(...["hips", "thigh_L", "thigh_R"].map((b) => lows.get(b)))) < 0.012, `${id} rests on its haunch`);
    }
  }
  pets.dispose();
});

test("a stroke follows the posed skin triangle, breaks over empty space and cancels without a pat", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const scene = lawnScene(THREE, { lawnView: {} }), pets = createPets(scene, { data: await petData() });
  pets.setSeason("spring");
  const cat = pets.pets.find((p) => p.def.id === "mango"), mesh = cat.shells[0], geo = mesh.geometry;
  scene.petFocus = { pet: cat };
  scene.camera.position.copy(cat.root.position).add(new THREE.Vector3(0, 0.9, 0));
  pets.step(1 / 60, 1000);
  const rayAt = (offset) => {
    const center = cat.hitBody.c.clone();
    center.x += offset;
    const origin = cat.spine.localToWorld(center);
    origin.y += 0.8;
    return new THREE.Ray(origin, new THREE.Vector3(0, -1, 0));
  };
  const ray = rayAt(0), at = pets.hit(ray);
  assert.equal(at.pet, cat);
  const rest = new THREE.Vector3(), posed = new THREE.Vector3(), point = new THREE.Vector3();
  for (let k = 0; k < 3; k++) {
    const vertex = geo.index.getX(at.faceIndex * 3 + k), weight = at.barycentric.getComponent(k);
    rest.addScaledVector(point.fromBufferAttribute(geo.attributes.position, vertex), weight);
    posed.addScaledVector(mesh.getVertexPosition(vertex, point), weight);
  }
  assert.ok(mesh.localToWorld(posed).distanceTo(at.point) < 1e-5, "the hand meets the bent triangle in world space");
  assert.ok(rest.distanceTo(at.bindPoint) < 1e-6, "the brush uses that same triangle before skinning");
  assert.ok(Math.abs(at.bindNormal.length() - 1) < 1e-6);
  const contactTime = cat.s.lastTouch;
  pets.begin(at, ray, 1010, { hover: true, pressure: 0.30 });
  assert.equal(cat.s.lastTouch, contactTime, "entering the hover area alone does not pat the cat");
  const nextRay = rayAt(0.032), next = pets.hit(nextRay);
  assert.equal(pets.move(nextRay, { pixels: 8, now: 1040, pressure: 0.30 }), true);
  assert.equal(cat.s.lastBrush, 1040);
  assert.ok(cat.brush.uBrushPoint.value.distanceTo(next.bindPoint) < 1e-6, "a drag paints under the hand");
  const joy = cat.s.joy, brushPoint = cat.brush.uBrushPoint.value.clone();
  const miss = new THREE.Ray(ray.origin, new THREE.Vector3(0, 1, 0));
  assert.equal(pets.move(miss, { pixels: 30, now: 1070 }), false);
  assert.equal(cat.s.lastBrush, 1040, "crossing the silhouette stops painting");
  assert.ok(cat.brush.uBrushPoint.value.equals(brushPoint));
  pets.move(rayAt(-0.035), { pixels: 8, now: 1100 });
  assert.equal(cat.s.joy, joy, "re-entering starts a fresh stroke without counting the gap");
  pets.end(1120, { cancel: true });
  assert.equal(cat.s.joy, joy, "cancelling a hover or touch never rewards a tap");
  pets.dispose();
});

test("the skin under a moving palm carries the coat pattern, then recovers while the skeleton stays planted", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const scene = lawnScene(THREE, { lawnView: {}, reduced: true });
  const pets = createPets(scene, { data: await petData() });
  pets.setSeason("spring");
  const cats = pets.pets.filter(p => p.kind === "cat");
  assert.equal(cats[0].tissue.bindPosition, cats[1].tissue.bindPosition);
  assert.notEqual(cats[0].shells[0].geometry.attributes.position.array, cats[1].shells[0].geometry.attributes.position.array,
    "cats share their neutral body, and each deforms its own skin");
  for (const id of ["mango", "erha"]) {
    const pet = pets.pets.find(p => p.def.id === id), mesh = pet.shells[0];
    scene.petFocus = { pet };
    scene.camera.position.copy(pet.root.position).add(new THREE.Vector3(0,1,0));
    const { position } = mesh.geometry.attributes, rest = pet.tissue.bindPosition;
    const root = pet.root.position.clone(), p = new THREE.Vector3(), delta = new THREE.Vector3();
    const rayAt = offset => {
      const at = pet.hitBody.c.clone();
      at.x += offset;
      pet.spine.localToWorld(at);
      at.y += pet.spec.scale * 1.3;
      return new THREE.Ray(at, new THREE.Vector3(0,-1,0));
    };
    let now = 1000;
    function step(frames) {
      for (let i=0; i<frames; i++) pets.step(1/60, now += 1000/60);
    }
    function shifts() {
      let along = 0, max = 0, compression = 0;
      for (let i=0; i<rest.count; i++) {
        delta.fromBufferAttribute(position,i).sub(p.fromBufferAttribute(rest,i));
        along = Math.max(along, delta.x);
        compression = Math.min(compression, delta.dot(p.fromBufferAttribute(pet.tissue.bindNormal,i)));
        max = Math.max(max, delta.length());
      }
      return {along,max,compression};
    }
    step(1);
    const ray = rayAt(-.045), hit = pets.hit(ray);
    assert.equal(hit?.pet, pet);
    assert.ok(pets.begin(hit, ray, now, {pressure:.9}));
    step(20);
    assert.ok(shifts().compression < -.003, id+" visibly indents under sustained pressure");
    for (let i=1; i<=14; i++) {
      pets.move(rayAt(-.045+.085*i/14), {now,pixels:8,pressure:.9});
      step(1);
    }
    const dragging = shifts();
    assert.ok(dragging.along > .004, id+" moves skin vertices along the stroke");
    const ray2 = rayAt(.04), movedHit = pets.hit(ray2);
    assert.ok(movedHit && ray2.distanceToPoint(movedHit.point) < 1e-5);
    const recoveredBindPoint = new THREE.Vector3();
    for (let k=0; k<3; k++) {
      const vertex = mesh.geometry.index.getX(3*movedHit.faceIndex+k);
      recoveredBindPoint.addScaledVector(p.fromBufferAttribute(rest,vertex),movedHit.barycentric.getComponent(k));
    }
    assert.ok(recoveredBindPoint.distanceTo(movedHit.bindPoint) < 1e-6, "a displaced triangle keeps its original marking");
    // Following a continuous stroke intersects the uncompressed skeletal pose.
    // The presented point is still the true position of that same material.
    pets.move(ray2,{now,pixels:0,pressure:.9});
    const tracked=pets.handContact, posedPoint=new THREE.Vector3(), visiblePoint=new THREE.Vector3();
    for (let k=0;k<3;k++) {
      const i=mesh.geometry.index.getX(3*tracked.faceIndex+k),w=tracked.barycentric.getComponent(k);
      posedPoint.addScaledVector(mesh.applyBoneTransform(i,p.fromBufferAttribute(rest,i)),w);
      visiblePoint.addScaledVector(mesh.getVertexPosition(i,p),w);
    }
    assert.ok(ray2.distanceToPoint(mesh.localToWorld(posedPoint))<1e-5,"the palm cannot chase a dent made by its own pressure");
    assert.ok(mesh.localToWorld(visiblePoint).distanceTo(tracked.point)<1e-5,"the resting hand remains attached to the displaced skin");
    step(30);
    const holding = shifts();
    assert.ok(holding.along < dragging.along * .65 && holding.compression < -.003,
      id+" relaxes its lateral stretch while the stationary palm still presses down");
    pets.end(now,{cancel:true});
    step(1);
    assert.ok(shifts().max > holding.max*.2, "release preserves inertia");
    step(120);
    assert.ok(shifts().max < .0005, id+" settles back to within half a millimetre of its neutral surface");
    assert.ok(pet.root.position.distanceTo(root) < 1e-7, "the feet and body root stay planted");
  }
  pets.dispose();
});

test("pressing across the ribs moves the flank without folding skin triangles inside out", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const pets = createPets(lawnScene(THREE), { data: await petData() });
  pets.setSeason("spring");
  for (const id of ["mango", "erha"]) {
    const pet = pets.pets.find(p => p.def.id === id), geo = pet.shells[0].geometry;
    const { tissue, spec } = pet, rest = tissue.bindPosition, posed = geo.attributes.position;
    const x = spec.bones.find(b => b.name === "spine").pos[0] + spec.hit.body.c[0];
    const minHeight = spec.bones.find(b => b.name === "hips").pos[1]*.85;
    let radius = 0;
    for (let i=0; i<rest.count; i++) {
      if (Math.abs(rest.getX(i)-x)<.014 && rest.getY(i)>minHeight) radius = Math.max(radius, rest.getZ(i));
    }
    const neutral = new THREE.BufferGeometry().setAttribute("position", rest).setAttribute("normal",tissue.bindNormal).setIndex(geo.index);
    const probe = new THREE.Mesh(neutral, new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0,-1,0);
    for (let frame=-14; frame<=22; frame++) {
      const across = radius*(-.62 + Math.max(0,frame)*1.38/22);
      ray.set(new THREE.Vector3(x,2,across), down);
      const h = ray.intersectObject(probe)[0];
      assert.ok(h);
      tissue.step(1/60, { bindPoint:h.point, bindNormal:h.normal, palmForward:new THREE.Vector3(1,0,0), pressure:.95, region:"back" });
    }
    let edge = 0;
    for (let i=0; i<rest.count; i++) {
      if (Math.abs(rest.getX(i)-x)<.075 && rest.getZ(i)>.89*radius && rest.getY(i)>minHeight) {
        edge = Math.max(edge, posed.getZ(i)-rest.getZ(i));
      }
    }
    assert.ok(edge > .001 && edge < .016, id+" keeps the visible side displacement within the anchored flank");
    const a = new THREE.Vector3(), b = a.clone(), c = a.clone(), before = a.clone(), after = a.clone();
    function faceNormal(points, j, out) {
      a.fromBufferAttribute(points,geo.index.getX(j));
      b.fromBufferAttribute(points,geo.index.getX(j+1)).sub(a);
      c.fromBufferAttribute(points,geo.index.getX(j+2)).sub(a);
      return out.crossVectors(b,c);
    }
    for (let j=0; j<geo.index.count; j+=3) {
      faceNormal(rest,j,before); faceNormal(posed,j,after);
      if (before.lengthSq()>1e-14) assert.ok(before.dot(after)>0, id+" preserves winding at triangle "+j/3);
    }
    neutral.dispose(); probe.material.dispose();
  }
  pets.dispose();
});

test("a quiet palm sustains breathing without brushing and releases it when the hand lifts", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const sources = [], node = () => ({ connect(to) { this.output = to; return to; }, disconnect() {} });
  class MeterContext {
    currentTime = 0;
    sampleRate = 12000;
    destination = node();
    createGain() {
      return { ...node(), gain: { value: 0, setTargetAtTime(value) { this.value = value; }, cancelScheduledValues() {} } };
    }
    createBuffer(channels, length, rate) {
      const data = new Float32Array(length);
      return { duration: length / rate, getChannelData: () => data };
    }
    createBufferSource() {
      const source = { ...node(), start() {}, stop() {} };
      sources.push(source);
      return source;
    }
    async close() {}
  }
  const scene = lawnScene(THREE, { lawnView: {}, canvas: { ownerDocument: { defaultView: { AudioContext: MeterContext } } } });
  const pets = createPets(scene, { data: await petData() });
  pets.setSeason("spring");
  for (const id of ["mango", "erha"]) {
    const pet = pets.pets.find((p) => p.def.id === id);
    scene.petFocus = { pet };
    scene.camera.position.copy(pet.root.position).add(new THREE.Vector3(0, 1, 0));
    pets.step(1 / 60, 1000);
    const origin = pet.spine.localToWorld(pet.hitBody.c.clone());
    origin.y += .75;
    const ray = new THREE.Ray(origin, new THREE.Vector3(0,-1,0)), before = sources.length;
    pets.begin(pets.hit(ray), ray, 1010, { pressure: .9 });
    for (let i = 1; i <= 100; i++) pets.step(.05, 1010 + i * 50);
    assert.equal(sources.length, before + 1, id);
    const breathing = sources.at(-1);
    assert.ok(breathing.loop && breathing.output.gain.value > .17, id);
    pets.end(6020, { cancel: true });
    for (let i = 1; i <= 60; i++) pets.step(.05, 6020 + i * 50);
    assert.equal(breathing.output.gain.value, 0, id);
  }
  pets.dispose();
});

test("Space pets the focused animal on its coat and keeps it in place", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const win = new EventTarget();
  const scene = lawnScene(THREE, { lawnView: {}, canvas: { ownerDocument: { defaultView: win } } });
  const pets = createPets(scene, { data: await petData() });
  pets.setSeason("spring");
  const cat = pets.pets.find((p) => p.def.id === "mango"), start = cat.root.position.clone();
  scene.petFocus = { pet: cat };
  scene.camera.position.copy(start).add(new THREE.Vector3(1, 1, 0));
  cat.s.ai.until = 0;
  const key = Object.assign(new Event("keydown", { cancelable: true }), { code: "Space" });
  win.dispatchEvent(key);
  assert.ok(key.defaultPrevented);
  const now = performance.now(), samples = [];
  for (let i = 0; i < 70; i++) {
    pets.step(1 / 60, now + i * 1000 / 60);
    if (cat.s.lastBrush >= now) samples.push(cat.brush.uBrushPoint.value.x);
  }
  assert.ok(Math.max(...samples) - Math.min(...samples) > 0.09, "the virtual hand travels over the posed back");
  assert.ok(cat.root.position.distanceTo(start) < 0.001, "a focused pet stays on its patch of grass");
  assert.equal(cat.s.auto, null);
  pets.dispose();
});

test("stroking a cat shuts its eyes, floats hearts and names it; winter takes the pets indoors", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const notes = [];
  const scene = lawnScene(THREE, { lawnView: {}, hooks: { onNote: (line) => notes.push(line) } });
  const pets = createPets(scene, { data: await petData() });
  pets.setSeason("spring");
  assert.ok(pets.group.visible);
  assert.equal(pets.pets.length, 6);
  assert.ok(pets.pets.some((pet) => pet.def.species === "husky"), "a husky lives on the square");
  const mango = pets.pets.find((pet) => pet.def.id === "mango"), eye = scene.lawnEye;
  mango.root.updateMatrixWorld(true);
  const aim = (local) => new THREE.Ray(eye.clone(), mango.spine.localToWorld(local.clone()).sub(eye).normalize());
  scene.camera.position.copy(eye);
  scene.camera.lookAt(mango.root.position);
  scene.camera.updateMatrixWorld();
  const ray = aim(mango.hitBody.c), target = pets.hit(ray);
  assert.ok(target?.pet === mango && target.stroke, "the cat is under the pointer");
  const pressure = 0.9;
  assert.ok(pets.begin(target, ray, 1000, { pressure }));
  const { c, r } = mango.hitBody;
  let now = 1000;
  for (let i = 0; i < 40; i++, now += 33) {
    pets.move(aim(new THREE.Vector3(c.x + r.x * 0.6 * Math.sin(i / 3), c.y + r.y * 0.9, 0)), { pixels: 12, now });
    pets.step(1 / 30, now);
  }
  assert.ok(mango.s.joy > 0.5, `joy ${mango.s.joy}`);
  assert.ok(mango.s.lid < 0.5, "eyes half shut with pleasure");
  for (let i = 0; i < 12; i++, now += 33) pets.step(1 / 30, now);
  assert.ok(Math.abs(mango.brush.uPalmLoad.value - pressure) < .025, "the coat stays compressed while the hand rests on it");
  assert.ok(pets.pets.filter((pet) => pet !== mango).every((pet) => pet.brush.uBrushPressure.value === 0), "only the touched coat is pressed");
  assert.ok(pets.group.userData.pools.hearts.items.some((item) => item.sprite.visible), "hearts float up");
  assert.ok(notes.some((line) => line.zh.includes("芒果") && line.en.includes("Mango")));
  pets.end(now);
  assert.equal(pets.stroking, false);
  pets.setSeason("winter");
  assert.equal(pets.group.visible, false);
  assert.equal(pets.hit(ray), null);
  pets.dispose();
});

// Sample real, raycastable tail skin from several sides of the Blender model; on
// curled tails the section nearest a top-down ray can be a different winding.
function visibleTailSample(THREE, pets, pet, tailContactAt, station) {
  let best, error = Infinity;
  for (const axis of [[0,1,0],[0,-1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]]) {
    const surface = tailContactAt(pet,station,new THREE.Vector3(...axis));
    const ray = new THREE.Ray(surface.point.clone().addScaledVector(surface.worldNormal,.12),surface.worldNormal.clone().negate());
    const hit = pets.hit(ray);
    const difference = hit?.region === "tail" ? Math.abs(hit.tailAt-station) : Infinity;
    if (difference < error) { best = {hit,ray}; error = difference; }
  }
  assert.ok(error < .13, pet.def.id + " exposes tail skin at " + station);
  return best;
}

test("hovering, pressing and stroking keep the entire visible tail still on all four species", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const { tailContactAt, refreshTailContact } = await fixture.load("campus/campusPetTail.js");
  const scene = lawnScene(THREE, {lawnView:{}});
  const pets = createPets(scene, {data:await petData()});
  pets.setSeason("spring");
  let now = performance.now();
  const tick = () => pets.step(1/60, now+=1000/60);
  for (const id of ["mango","erha","doudou","toast"]) {
    const pet = pets.pets.find(p=>p.def.id===id);
    scene.petFocus = {pet};
    scene.camera.position.copy(pet.root.position).y += 1;
    for (let i=0;i<12;i++) tick();
    for (const hover of [true,false]) {
      const samples = [.25,.50,.70,.90].map(k=>visibleTailSample(THREE,pets,pet,tailContactAt,k));
      const landmarks = () => {
        pet.root.updateMatrixWorld(true);
        return [...samples.map(s=>refreshTailContact(s.hit).point.clone()),
          ...pet.tail.map(b=>b.getWorldPosition(new THREE.Vector3())),pet.tail.at(-1).localToWorld(pet.tailEnd.clone())];
      };
      const home = landmarks();
      const drift = () => Math.max(...landmarks().map((p,i)=>p.distanceTo(home[i])));
      const back = pet.spine.localToWorld(pet.hitBody.c.clone());
      const backRay = new THREE.Ray(back.clone().add(new THREE.Vector3(0,2,0)),new THREE.Vector3(0,-1,0));
      const backHit = pets.hit(backRay);
      assert.ok(backHit && backHit.region !== "tail");
      pets.begin(backHit,backRay,now,{hover});
      let last = 0;
      for (const {hit,ray} of samples) {
        assert.ok(pets.move(ray,{pixels:12,now}));
        assert.ok(pets.handContact.tailAt>last && Math.abs(pets.handContact.tailAt-hit.tailAt)<.01);
        last = pets.handContact.tailAt;
        for (let i=0;i<12;i++) { tick(); assert.ok(drift()<.00003,id+" fixed tail material"); }
        const shifted = ray.clone();
        const side = new THREE.Vector3().crossVectors(hit.tailTangent,ray.direction).normalize();
        shifted.origin.addScaledVector(side,hit.tailRadius*.13);
        assert.ok(pets.move(shifted,{pixels:3,now}) && pets.handContact.region==="tail");
        tick();
        assert.ok(drift()<.00003,id+" fixed crosswise contact");
      }
      if (hover) {
        // Return directly from tail to body without ending the pointer stroke.
        pets.move(backRay,{pixels:20,now});
        assert.ok(pets.handContact && pets.handContact.region!=="tail");
      }
      pets.end(now,{cancel:true});
      tick();
      assert.ok(drift()<.0014,id+" the first released frame blends from the touch pose");
      let free = 0;
      for (let i=0;i<70;i++) { tick(); free=Math.max(free,drift()); }
      assert.ok(free>.001,id+" the free tail resumes normal movement");
    }
  }
  pets.dispose();
});

test("T moves the hand from root to tip while a standing dog's tail remains still", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const win = new EventTarget(), scene = lawnScene(THREE,{lawnView:{},canvas:{ownerDocument:{defaultView:win}}});
  const pets = createPets(scene,{data:await petData()});
  pets.setSeason("summer");
  const pet = pets.pets.find(p=>p.def.id==="erha");
  const samples = [];
  scene.petFocus = {pet,hand:(_,hit)=>{ if (hit) samples.push(hit.tailAt); }};
  scene.camera.position.copy(pet.root.position).y += 1;
  pets.step(1/60,performance.now());
  const positions = () => [...pet.tail.map(b=>b.getWorldPosition(new THREE.Vector3())),pet.tail.at(-1).localToWorld(pet.tailEnd.clone())];
  const before = positions();
  win.dispatchEvent(Object.assign(new Event("keydown",{cancelable:true}),{code:"KeyT"}));
  const start = pet.s.auto.start;
  for (let i=0;i<53;i++) {
    pets.step(1/60,start+i*1000/60);
    assert.ok(positions().every((p,k)=>p.distanceTo(before[k])<.00001));
  }
  assert.ok(samples[0]<.14 && samples.at(-1)>.90);
  for (let i=53;i<105;i++) pets.step(1/60,start+i*1000/60);
  assert.equal(pet.s.auto,null);
  assert.equal(pet.s.tailRest,null);
  pets.dispose();
});

test("a wandering cat walks its lawn on the Blender walk cycle", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets, campusLawns } = await fixture.load("campus/campusPets.js");
  const { inside } = await fixture.load("campus/campusGeometry.js");
  const scene = lawnScene(THREE);
  const pets = createPets(scene, { data: await petData() });
  pets.setSeason("autumn");
  const mango = pets.pets.find((pet) => pet.def.id === "mango"), lawn = campusLawns(model)[0].ring;
  const from = mango.root.position.clone(), target = [from.x + 2.5, from.z - 1.5];
  scene.camera.position.set(from.x + 8, 1.6, from.z);
  Object.assign(mango.s.ai, { mode: "walk", target, started: 0 });
  const arm = mango.bones.upperarm_L, angles = new Set();
  for (let i = 0, now = 1000; i < 480; i++, now += 33) {
    pets.step(1 / 30, now);
    angles.add(Math.round(arm.quaternion.angleTo(new THREE.Quaternion()) * 20));
    assert.ok(inside([mango.root.position.x, mango.root.position.z], lawn), "stays on the lawn");
  }
  assert.ok(Math.hypot(mango.root.position.x - target[0], mango.root.position.z - target[1]) < 0.8, "reaches its spot");
  assert.ok(angles.size > 4, "the forelegs swing through the stride");
  assert.notEqual(mango.clip, "walk", "and settles into a rest pose");
  pets.dispose();
});

test("a planted paw stays where it landed through every walk and trot cycle", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const data = await petData(), scene = lawnScene(THREE);
  const pets = createPets(scene, { data });
  pets.setSeason("spring");
  const paws = ["hand_L", "hand_R", "foot_L", "foot_R"], tip = new THREE.Vector3();
  for (const id of ["mango", "doudou", "erha", "toast"]) {
    const pet = pets.pets.find((p) => p.def.id === id), tips = data.species[pet.def.species].tips;
    for (const name of ["walk", "trot"]) {
      const action = pet.actions[name];
      if (!action) continue;
      pet.mixer.stopAllAction();
      action.reset().setEffectiveWeight(1).play();
      const speed = action.getClip().speed, heading = pet.root.rotation.y, frames = Math.ceil(action.getClip().duration * 60) * 3;
      const track = paws.map(() => []);
      for (let i = 0; i < frames; i++) {
        pet.mixer.update(1 / 60);
        pet.root.position.x += (Math.cos(heading) * speed) / 60;
        pet.root.position.z -= (Math.sin(heading) * speed) / 60;
        pet.root.updateMatrixWorld(true);
        paws.forEach((bone, k) => {
          pet.bones[bone].localToWorld(tip.fromArray(tips[bone.replace("_", ".")]));
          track[k].push([tip.x, tip.y - pet.root.position.y, tip.z]);
        });
      }
      let worst = 0;
      for (const points of track) {
        const ground = Math.min(...points.map((p) => p[1]));
        let landed = null;
        for (const [x, y, z] of points) {
          if (y > ground + 0.004) { landed = null; continue; }
          landed ||= [x, z];
          worst = Math.max(worst, Math.hypot(x - landed[0], z - landed[1]));
        }
      }
      assert.ok(worst < 0.015, `${id} ${name}: a planted paw slides ${(worst * 100).toFixed(1)} cm`);
    }
  }
  pets.dispose();
});

test("turning as it walks, a dog's planted paws hold their spot on the grass", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const data = await petData(), scene = lawnScene(THREE);
  const pets = createPets(scene, { data });
  pets.setSeason("spring");
  const erha = pets.pets.find((pet) => pet.def.id === "erha"), from = erha.root.position.clone();
  scene.camera.position.set(from.x + 9, 1.6, from.z);
  const side = erha.root.rotation.y + Math.PI / 2;  // a target off to its left: it walks round in an arc
  Object.assign(erha.s.ai, { mode: "walk", target: [from.x + Math.cos(side) * 3, from.z - Math.sin(side) * 3], started: 1000, departAt: 0 });
  const tips = data.species.husky.tips, track = erha.legs.map(() => []), tip = new THREE.Vector3();
  let turned = 0, last = erha.root.rotation.y;
  for (let i = 0, now = 1000; i < 420; i++, now += 1000 / 60) {
    pets.step(1 / 60, now);
    turned += Math.abs(erha.root.rotation.y - last);
    last = erha.root.rotation.y;
    if (erha.clip !== "walk" || erha.s.speed < 0.5) continue;
    erha.legs.forEach((leg, k) => {
      leg.lower.localToWorld(tip.copy(leg.tip));
      track[k].push([tip.x, tip.y - erha.root.position.y, tip.z]);
    });
  }
  assert.ok(turned > 0.8, "it turned as it walked");
  let worst = 0;
  for (const points of track) {
    const ground = Math.min(...points.map((p) => p[1]));
    let landed = null;
    for (const [x, y, z] of points) {
      if (y > ground + 0.004) { landed = null; continue; }
      landed ||= [x, z];
      worst = Math.max(worst, Math.hypot(x - landed[0], z - landed[1]));
    }
  }
  assert.ok(Object.keys(tips).length === 5 && worst < 0.02, `planted paws slide ${(worst * 100).toFixed(1)} cm while it turns`);
  pets.dispose();
});

test("an animal stands up before it walks off and stops before it sits or lies down", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const scene = lawnScene(THREE);
  const pets = createPets(scene, { data: await petData() });
  pets.setSeason("summer");
  const erha = pets.pets.find((pet) => pet.def.id === "erha"), from = erha.root.position.clone();
  scene.camera.position.set(from.x + 9, 1.6, from.z);
  const h = erha.root.rotation.y;
  Object.assign(erha.s.ai, { mode: "walk", target: [from.x + Math.cos(h) * 3, from.z - Math.sin(h) * 3], started: 1000, departAt: 0 });
  const resting = ["sit", "lie", "loaf", "sleep"];
  const others = pets.pets.filter((pet) => pet !== erha).map((pet) => ({ pet, at: pet.root.position.clone(), stayed: true }));
  let walked = false, slid = 0, halted = false;
  for (let i = 0, now = 1000; i < 600; i++, now += 1000 / 60) {
    pets.step(1 / 60, now);
    for (const other of others) other.stayed &&= other.pet.s.ai.mode === "rest";
    walked ||= erha.clip === "walk";
    halted ||= erha.s.ai.mode === "halt";
    const lying = resting.some((name) => (erha.actions[name]?.getEffectiveWeight() || 0) > 0.05 && erha.actions[name].isRunning());
    if (lying) slid = Math.max(slid, erha.s.speed);
  }
  assert.ok(walked && halted, "it walked over and came to a halt");
  assert.ok(slid < 0.02, `it never moves while getting up or settling down (${slid.toFixed(3)} m/s)`);
  for (const { pet, at, stayed } of others) if (stayed) assert.ok(pet.root.position.distanceTo(at) < 0.01, `${pet.def.id} keeps still while it rests`);
  assert.ok(others.some((other) => other.stayed), "some of the others rested throughout");
  pets.dispose();
});

test("a dog trots over to greet a visitor on the lawn and barks", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createPets } = await fixture.load("campus/campusPets.js");
  const scene = lawnScene(THREE, { lawnView: {} });
  const pets = createPets(scene, { data: await petData() });
  pets.setSeason("summer");
  const doudou = pets.pets.find((pet) => pet.def.id === "doudou"), eye = scene.lawnEye;
  scene.camera.position.copy(eye);
  scene.camera.lookAt(doudou.root.position.x, eye.y, doudou.root.position.z);
  scene.camera.updateMatrixWorld();
  const start = Math.hypot(doudou.root.position.x - eye.x, doudou.root.position.z - eye.z);
  let barked = false, trotted = false;
  for (let i = 0, now = 1000; i < 300; i++, now += 33) {
    pets.step(1 / 30, now);
    barked ||= !!doudou.s.mouth?.dog;
    trotted ||= doudou.clip === "trot";
  }
  const end = Math.hypot(doudou.root.position.x - eye.x, doudou.root.position.z - eye.z);
  assert.ok(barked, "barks on noticing the visitor");
  assert.ok(trotted, "trots over");
  assert.ok(end < Math.min(start, 3.2), `comes close: ${start.toFixed(1)} → ${end.toFixed(1)} m`);
  assert.equal(doudou.s.ai.mode, "greet");
  assert.equal(doudou.clip, "sit");
  pets.dispose();
});

test("Santa's sleigh flies a closed round over University Square, clear of every roof", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { flightPath } = await fixture.load("campus/campusChristmas.js");
  const { lawnFrame } = await fixture.load("campus/campusPets.js");
  const { inside, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const scene = lawnScene(THREE), path = flightPath(scene, lawnFrame(scene.lawnEye, scene.centerOf("M")));
  const roofs = [...model.buildings, ...model.city].map((volume) => ({ ring: pointsOf(volume.r[0]), h: volume.h }));
  let length = 0;
  path.forEach((p, i) => {
    length += p.distanceTo(path[(i + 1) % path.length]);
    assert.ok(p.y >= 28);
    for (const roof of roofs) if (inside([p.x, p.z], roof.ring)) assert.ok(p.y >= roof.h + 11.9, `${p.y.toFixed(1)} m over a ${roof.h} m roof`);
  });
  assert.ok(length > 400 && length < 700, `about a minute a lap: ${length.toFixed(0)} m`);
  assert.ok(path.some((p) => inside([p.x, p.z], scene.lawn)), "the round passes over the lawn");
  const [tx, tz] = scene.centerOf("M"), tower = index.get("M").height;
  for (const p of path) if (Math.hypot(p.x - tx, p.z - tz) < 30) assert.ok(p.y > tower + 10, "high past Li Ka Shing Tower");
});

test("Santa answers a tap on his cap with a jointed wave and keeps his seat", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { createChristmas } = await fixture.load("campus/campusChristmas.js");
  const scene = lawnScene(THREE, { season: "winter", walkView: {} });
  const christmas = createChristmas(scene);
  t.after(() => christmas.dispose());
  christmas.step(1 / 30, 1000);
  const [body, head, shoulder, elbow] = ["body", "head", "shoulder", "elbow"]
    .map(name => christmas.group.getObjectByName("Santa • " + name));
  assert.equal(head.parent, body);
  assert.equal(elbow.parent, shoulder);
  for (const { geometry } of [body, head, shoulder, elbow]) {
    assert.equal(geometry.attributes.color.count, geometry.attributes.position.count);
    assert.ok(geometry.index.array.every(i => i < geometry.attributes.position.count));
  }
  const seat = body.position.clone(), rest = shoulder.quaternion.clone();
  christmas.step(1 / 30, 3600);
  const cap = head.localToWorld(new THREE.Vector3(0, .54, 0));
  const eye = head.localToWorld(new THREE.Vector3(0, .54, 4));
  const hit = christmas.hit(new THREE.Ray(eye, cap.sub(eye).normalize()));
  assert.equal(hit?.kind, "team");
  christmas.tap(hit, 3600);
  christmas.step(1 / 30, 4200);
  const inward = elbow.quaternion.clone();
  assert.ok(shoulder.quaternion.angleTo(rest) > .5);
  christmas.step(1 / 30, 4600);
  assert.ok(inward.angleTo(elbow.quaternion) > .4, "the forearm swings independently");
  assert.ok(body.position.equals(seat));
  scene.reduced = true;
  christmas.step(1 / 30, 4700);
  assert.ok(shoulder.quaternion.angleTo(rest) < 1e-6);
});

test("Christmas shows only in winter while walking or flying, and found gifts are kept for that Christmas", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const xmas = await fixture.load("campus/campusChristmas.js");
  const saved = new Map(), storage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, String(value)) };
  const notes = [];
  const scene = lawnScene(THREE, {
    season: "winter", lawnView: {}, hooks: { onNote: (line) => notes.push(line) },
    canvas: { ownerDocument: { defaultView: { localStorage: storage }, documentElement: { lang: "zh-CN" } } }
  });
  const christmas = xmas.createChristmas(scene);
  christmas.step(1 / 30, 1000);
  assert.equal(christmas.status().active, false, "not while just standing on the lawn");
  scene.walkView = { eye: scene.lawnEye.clone() };
  christmas.step(1 / 30, 1033);
  assert.deepEqual(christmas.status(), { active: true, found: 0, total: xmas.GIFTS.length });
  assert.ok(notes.some((line) => line.zh.includes("圣诞老人在天上飞")));

  const layout = xmas.christmasLayout(scene);
  const orbit = christmas.group.getObjectByName("Christmas • orbiting gold dust");
  assert.ok(orbit?.isPoints && orbit.geometry.getAttribute("orbit").count > 500);
  const light = orbit.material.uniforms;
  assert.ok(light.uWave.value < 0, "the tree is settled until the visitor taps");
  const treePoint = new THREE.Vector3(...layout.tree).add(new THREE.Vector3(0, 3, 0));
  const ray = new THREE.Ray(treePoint.clone().add(new THREE.Vector3(0, 0, 5)), new THREE.Vector3(0, 0, -1));
  const treeHit = christmas.hit(ray);
  assert.equal(treeHit?.kind, "tree");
  christmas.tap(treeHit, 1200);
  christmas.step(1/30, 2200);
  assert.ok(light.uWave.value > .3 && light.uWave.value < .6);
  scene.reduced = true;
  scene.night = true;
  christmas.step(1/30, 2400);
  assert.equal(light.uTime.value, 0, "the reduced-motion tree keeps its particle positions");
  assert.ok(light.uWave.value < 0 && light.uNight.value === 1);
  scene.reduced = false;
  for (const id of ["polyu", "entrance", "hokwok", "garden", "roof"]) assert.ok(layout.gifts[id], id);
  const [x, y, z] = layout.gifts.polyu, gift = new THREE.Vector3(x, y + 0.3, z), from = gift.clone().add(new THREE.Vector3(2.5, 1.2, 0));
  const target = christmas.hit(new THREE.Ray(from, gift.clone().sub(from).normalize()));
  assert.equal(target?.kind, "gift");
  assert.ok(christmas.tap(target));
  assert.equal(christmas.status().found, 1);
  assert.deepEqual(JSON.parse(saved.get("polyflow.campusChristmasGifts")), { year: xmas.christmasYear(), found: ["polyu"] });
  assert.ok(notes.some((line) => line.zh.startsWith("找到礼物 1/6")));

  assert.equal(xmas.christmasYear(new Date(2027, 0, 10)), 2026, "January still belongs to last Christmas");
  storage.setItem("polyflow.campusChristmasGifts", JSON.stringify({ year: 2020, found: ["polyu"] }));
  assert.equal(xmas.loadFound(storage).size, 0, "an old Christmas starts a fresh hunt");

  scene.season = "spring";
  christmas.step(1 / 30, 1066);
  assert.equal(christmas.status().active, false);
  christmas.dispose();
});

test("pressing on a lawn pet strokes it instead of turning the view", async (t) => {
  const { fixture } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const canvas = new EventTarget(), window = new EventTarget(), calls = [];
  canvas.ownerDocument = { defaultView: window };
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  const owner = { begin: () => (calls.push("begin"), true), move: (ray, { pixels }) => calls.push("move " + Math.round(pixels)), end: () => calls.push("end") };
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    canvas, view: { yaw: 0, pitch: 0 }, lawnView: { yaw: 0.4, pitch: 0.1 }, size: { width: 900, height: 600 },
    pointers: new Map(), hooks: {}, raycaster: { ray: {}, setFromCamera() {} }, camera: {}, applyCamera() {}, requestRender() {},
    pets: owner, touchAt: (x) => (x < 450 ? { owner, stroke: true, cursor: "grab" } : null)
  });
  scene.listen();
  const pointer = (type, x, y, buttons) => canvas.dispatchEvent(Object.assign(new Event(type),
    { pointerId: 3, pointerType: "mouse", button: 0, buttons, clientX: x, clientY: y }));
  pointer("pointerdown", 100, 300, 1);
  pointer("pointermove", 140, 300, 1);
  pointer("pointermove", 180, 310, 1);
  pointer("pointerup", 180, 310, 0);
  assert.deepEqual(calls, ["begin", "move 40", "move 41", "end"]);
  assert.equal(scene.lawnView.yaw, 0.4, "the view held still while stroking");
  assert.equal(scene.stroke, null);
  pointer("pointerdown", 600, 300, 1);
  pointer("pointermove", 700, 300, 1);
  pointer("pointerup", 700, 300, 0);
  assert.notEqual(scene.lawnView.yaw, 0.4, "away from a pet the drag still looks around");
});

test("a petting close-up frames the selected coat on a phone and restores the visitor's camera", async (t) => {
  const { fixture, THREE } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const { createPets } = await fixture.load("campus/campusPets.js");
  const current = lawnScene(THREE), changes = [];
  const scene = Object.assign(Object.create(CampusScene.prototype), current, {
    canvas: { style: {} }, size: { width: 360, height: 570 }, reduced: true,
    lawnView: { eye: current.lawnEye, yaw: .24, pitch: -.09 },
    hooks: { onPetFocus: (def) => changes.push(def?.id || null) }, requestRender() {}
  });
  scene.pets = createPets(scene, { data: await petData() });
  scene.pets.setSeason("spring");
  scene.applyCamera();
  const oldEye = scene.camera.position.clone(), oldDirection = scene.camera.quaternion.clone(), oldFov = scene.camera.fov;
  const cat = scene.pets.pets.find(p => p.def.id === "mango");
  assert.ok(scene.openPetFocus(cat));
  scene.applyCamera();
  assert.ok(scene.camera.position.distanceTo(cat.root.position) < oldEye.distanceTo(cat.root.position) / 2);
  assert.ok(!scene.turnLawnView(30, 20));
  const widthAtCoat = cat.spec.scale * .42;
  const left = cat.root.localToWorld(new THREE.Vector3(-.10, .18, 0)).project(scene.camera);
  const right = cat.root.localToWorld(new THREE.Vector3(widthAtCoat, .18, 0)).project(scene.camera);
  assert.ok(Math.abs(left.x) < 1 && Math.abs(right.x) < 1);
  assert.ok(Math.abs(left.x - right.x) > .8, "the torso and head occupy enough of the screen to stroke");
  const rest = scene.pets.restingContact(cat);
  assert.equal(rest.region, "back");
  assert.ok(rest.barycentric && rest.pressure > 0);
  scene.petFocus.zoomTarget = 1.72;
  scene.applyCamera();
  const detail = rest.point.clone().project(scene.camera);
  assert.ok(Math.abs(detail.x) < .8 && Math.abs(detail.y) < .8, "the shoulder remains in reach in the fur close-up");
  assert.equal(scene.petFocus.zoom, 1.72, "reduced motion reaches the detail view immediately");
  scene.closePetFocus();
  assert.deepEqual(changes, ["mango", null]);
  assert.ok(scene.camera.position.distanceTo(oldEye) < 1e-8);
  assert.ok(scene.camera.quaternion.angleTo(oldDirection) < 1e-6);
  assert.equal(scene.camera.fov, oldFov);
  scene.pets.dispose();
});

test("the Blender palm stays flat on the moving coat as pressure changes", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const loaderPath = join(fixture.root, "GLTFLoader.js");
  await copyFile(new URL("../web/vendor/gltf-loader.module.min.js", import.meta.url), loaderPath);
  const { GLTFLoader } = await import(pathToFileURL(loaderPath));
  const glb = await readFile(new URL("../web/assets/pets/petting-hand.glb", import.meta.url));
  const { scene: model } = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), "");
  const { PettingHand } = await fixture.load("campus/campusPetHand.js");
  const { createPets } = await fixture.load("campus/campusPets.js");
  const scene = lawnScene(THREE, { lawnView: {}, canvas: { style: {} }, reduced: true });
  const pets = createPets(scene, { data: await petData() });
  pets.setSeason("spring");
  const cat = pets.pets.find(p => p.def.id === "mango"), hand = new PettingHand(scene);
  hand.attach(model);
  const palm = model.getObjectByName("PettingHand").userData;
  assert.ok(palm.palmWidth > .055 && palm.palmWidth < .10);
  assert.ok(palm.palmLength > .07 && palm.palmLength < .13);
  assert.ok(hand.morphs.length > 0);
  const center = cat.spine.localToWorld(cat.hitBody.c.clone());
  scene.camera.position.copy(center).add(new THREE.Vector3(-.1,.8,.2));
  scene.camera.lookAt(center);
  const contact = pets.hit(new THREE.Ray(scene.camera.position, center.clone().sub(scene.camera.position).normalize()));
  assert.equal(contact.pet, cat);
  assert.ok(Math.abs(contact.palmAxis.length() - 1) < 1e-5);
  assert.ok(Math.abs(contact.palmAxis.dot(contact.palmForward)) < .3);
  const mesh = cat.shells[0], tri = mesh.geometry.index, pad = new THREE.Vector3();
  assert.equal(hand.fingerPads.length,4);
  assert.ok(hand.fingerPads.every(p=>Number.isInteger(p.index) && Number.isInteger(p.mid.index)));
  for (const pressure of [0, .5, 1]) {
    cat.root.position.x += .035;
    hand.touch(contact, pressure);
    assert.ok(model.visible && scene.canvas.style.cursor === "none");
    for (const node of hand.morphs) assert.equal(node.morphTargetInfluences[node.morphTargetDictionary.Press], pressure);
    const centerLocal = new THREE.Vector3().fromArray(palm.palmCenterNeutral)
      .lerp(new THREE.Vector3().fromArray(palm.palmCenterPressed), pressure);
    const palmPoint = model.localToWorld(centerLocal);
    const dorsal = new THREE.Vector3(0, 0, 1).applyQuaternion(model.quaternion);
    assert.ok(dorsal.dot(hand.normal) > .99, "the palm rests parallel to the back");
    const skin = new THREE.Vector3();
    for (let i = 0; i < 3; i++) {
      mesh.getVertexPosition(tri.getX(contact.faceIndex * 3 + i), pad);
      skin.addScaledVector(pad, contact.barycentric.getComponent(i));
    }
    mesh.localToWorld(skin);
    const offset = palmPoint.sub(skin);
    assert.ok(offset.length() <= cat.spec.fur * contact.coatLoft + 1e-6);
    assert.ok(offset.clone().projectOnPlane(hand.normal).length() < 1e-6, "the palm follows the posed triangle as the pet moves");
    const padGaps=hand.fingerPads.map((finger,i)=>{
      const centre=finger.mesh.localToWorld(finger.mesh.getVertexPosition(finger.index,new THREE.Vector3()));
      const ray=new THREE.Ray(centre.addScaledVector(hand.normal,.09),hand.normal.clone().negate());
      const at=pets.hit(ray);
      const gap=at?.pet===cat ? Math.abs(at.distance-.09) : Infinity;
      if (gap>.012) assert.equal(cat.brush.uFingerContact.value[i].w,0,"a finger in the air carries no fur load");
      return gap;
    });
    assert.ok(padGaps.filter(gap=>gap<.005).length>=3,"individual finger pulps follow the curved coat: "+padGaps.join(", "));
    if (pressure) assert.ok(cat.brush.uFingerContact.value.filter(spot=>spot.w>.05).length>=3);
  }
  // Pick visible tail skin over a distal bone using the same rays as the lawn.
  let tailContact;
  for (const bone of cat.tail.slice(2).reverse()) {
    const at = bone.getWorldPosition(new THREE.Vector3());
    for (const direction of [[0,1,0],[0,.2,1],[0,.2,-1],[-1,0,0]]) {
      const outward = new THREE.Vector3(...direction).normalize();
      const hit = pets.hit(new THREE.Ray(at.clone().addScaledVector(outward,.22), outward.negate()));
      if (hit?.pet === cat && hit.region === "tail") { tailContact = hit; break; }
    }
    if (tailContact) break;
  }
  assert.ok(tailContact?.tailTangent && tailContact.tailRadius > 0, "the chosen surface belongs to the posed tail");
  assert.ok(hand.canCup && hand.morphs.every(node => node.morphTargetDictionary.TailCup != null));
  let previousCup = 0;
  for (const pressure of [0, .5, 1]) {
    hand.touch(tailContact, pressure);
    assert.ok(hand.tailCup > previousCup && hand.tailCup <= 1);
    assert.ok(cat.brush.uFingerContact.value.every(spot=>spot.w===0),"the body finger poses release for a tail grip");
    previousCup = hand.tailCup;
    const alongTail = tailContact.tailTangent.clone().projectOnPlane(hand.normal).normalize();
    const across = new THREE.Vector3(1,0,0).applyQuaternion(model.quaternion);
    assert.ok(Math.abs(alongTail.dot(across)) > .9, "the fingers reach over the tail and the knuckles follow its length");
    for (const node of hand.morphs) {
      assert.equal(node.morphTargetInfluences[node.morphTargetDictionary.TailCup], hand.tailCup);
      assert.equal(node.morphTargetInfluences[node.morphTargetDictionary.Press], pressure);
    }
    const padPoint = model.localToWorld(hand.anchor.clone()).sub(tailContact.point);
    assert.ok(padPoint.clone().projectOnPlane(hand.normal).length() < 1e-6);
    assert.ok(padPoint.length() <= cat.spec.fur * tailContact.coatLoft + 1e-6);
  }
  // At either edge of a haunch a crosswise tail admits two grips. Only one
  // leaves the wrist and forearm in view from above the animal.
  const cameraPosition = scene.camera.position.clone(), cameraRotation = scene.camera.quaternion.clone();
  scene.camera.position.set(0,0,.72);
  scene.camera.lookAt(0,0,0);
  for (const side of [-1,1]) {
    const root = new THREE.Group();
    const pet = {root,spine:root,shells:[],spec:cat.spec,
      hitBody:{c:new THREE.Vector3(.10*side,0,0),r:new THREE.Vector3(.096,.17,.08)}};
    hand.hide();
    hand.touch({pet,region:"tail",point:new THREE.Vector3(),worldNormal:new THREE.Vector3(0,0,1),
      tailTangent:new THREE.Vector3(0,1,0),tailRadius:.013},.65);
    const sleeve = model.localToWorld(new THREE.Vector3(0,-.075,.022));
    assert.ok(sleeve.x*side < -.06, "the sleeve reaches the tail from outside the projected haunch");
  }
  scene.camera.position.copy(cameraPosition);
  scene.camera.quaternion.copy(cameraRotation);
  hand.touch(contact, .5);
  assert.equal(hand.tailCup, 0, "the open palm returns upon reaching the back");
  scene.reduced = false;
  scene.requestRender = () => {};
  hand.withdraw();
  assert.ok(model.visible && hand.releasingAt != null, "the wrist lifts before the hand leaves the frame");
  hand.touch(contact, .5);
  assert.equal(hand.releasingAt, null, "returning to the animal cancels the withdrawal");
  assert.equal(hand.arrivingAt,null,"a one-sample edge miss or mouse-up never restarts the landing animation");
  const beforeTurn=model.quaternion.clone();
  hand.lastFrame=performance.now()-1000/60;
  const oldContact=hand.contact;
  hand.touch(tailContact,.64);
  assert.ok(model.quaternion.angleTo(beforeTurn)<.085,"a nearby frame cannot flip the wrist across an overlapping tail");
  assert.ok(hand.reachAt!=null,"the hand reaches a separate depth instead of teleporting");
  hand.touch(oldContact,.5);
  hand.withdraw();
  hand.releasingAt -= 300;
  hand.update();
  assert.equal(model.visible, false);
  assert.equal(scene.canvas.style.cursor, "");
  hand.dispose();
  assert.equal(model.parent, null);
  pets.dispose();
});
