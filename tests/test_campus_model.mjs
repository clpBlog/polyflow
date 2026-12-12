import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { STOPS, blockIds, buildingTag, frame, indexBuildings, nextCampusClass, parseRoom } from "../web/src/campus/campusModel.js";
import { DONOR_CARDS, donorForBuilding } from "../showcase-site/src/campus/campusDonors.js";
import { vueFixture } from "./vue-fixture.mjs";

const model = JSON.parse(await readFile(new URL("../web/assets/polyu-campus.json", import.meta.url), "utf8"));
const index = indexBuildings(model);

test("the OpenStreetMap campus model carries attribution and every tour stop resolves to real buildings", () => {
  assert.equal(model.license, "ODbL-1.0");
  assert.match(model.attribution, /OpenStreetMap/);
  for (const id of ["M", "V", "L", "Y", "Z", "PQ", "core-A"]) assert.ok(index.has(id), id);
  assert.ok(index.get("V").volumes.some((volume) => volume.skillion), "Innovation Tower keeps its sloped roofs");
  const bridge = (model.walks || []).find((walk) => walk.covered && walk.layer === 3 && walk.p.some((v, i) => i % 2 && v < -210));
  assert.ok(bridge, "the covered footbridge from the main campus to Block Z is in the data");
  for (const stop of STOPS) {
    for (const id of stop.ids) assert.ok(index.has(id), `${stop.id} → ${id}`);
    if (stop.ids.length) assert.ok(frame(stop.ids, index).radius > 5, stop.id);
  }
});

test("the Block Z footbridge lands at level 2 and the slip road it crosses ramps down beneath it", () => {
  const pairs = (flat) => flat.reduce((out, v, i) => (i % 2 ? out : [...out, [v, flat[i + 1]]]), []);
  const bridge = model.walks.find((walk) => walk.through);
  assert.ok(bridge, "the footbridge that carries on through Block Z keeps its passage");
  assert.equal(bridge.level, 2);
  const [start] = pairs(bridge.through), end = pairs(bridge.through).at(-1), ends = pairs(bridge.p);
  assert.ok(ends.some(([x, z]) => Math.hypot(x - start[0], z - start[1]) < 1), "the passage starts where the bridge meets Block Z");
  assert.ok(index.get("Z").minX <= end[0] && end[0] <= index.get("Z").maxX && index.get("Z").minZ <= end[1] && end[1] <= index.get("Z").maxZ);

  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const [a, b] = ends, deck = bridge.level * 4.3;
  let under = 0;
  for (const road of model.roads.filter((road) => road.ys)) {
    const points = pairs(road.p);
    for (let j = 1; j < points.length; j++) {
      const c = points[j - 1], d = points[j], ac = cross(a, b, c), ad = cross(a, b, d);
      if (cross(c, d, a) * cross(c, d, b) >= 0 || ac * ad >= 0) continue;
      const t = ac / (ac - ad), height = road.ys[j - 1] + (road.ys[j] - road.ys[j - 1]) * t;
      assert.ok(height < deck - 4, `a ramp passes ${height.toFixed(1)} m high under the ${deck} m deck`);
      under++;
    }
  }
  assert.ok(under >= 1, "the Hung Hom Bypass slip road is one of the ramps under the bridge");
});

test("a building label omits its repeated block name and retains confirmed floors", () => {
  const z = index.get("Z");
  assert.equal(buildingTag(z, false, z.zh), "");
  assert.equal(buildingTag(z, true, z.en), "");
  const counted = { ...z, estimated: false, levels: 9 };
  assert.equal(buildingTag(counted, false, "Ｚ座"), "9 层");
  assert.equal(buildingTag(counted, true, "BLOCK Z"), "9 floors");
  assert.equal(buildingTag(counted, true, "Teaching Wing"), "Block Z · 9 floors");
});

async function campusFixture(t) {
  // Use the browser modules and their vendored Three.js without needing a WebGL context.
  const fixture = await vueFixture(t);
  const dir = join(fixture.root, "node_modules", "three");
  await mkdir(dir);
  await writeFile(join(dir, "package.json"), '{"type":"module","main":"index.js"}');
  await copyFile(new URL("../web/vendor/three.module.min.js", import.meta.url), join(dir, "index.js"));
  const THREE = await import(pathToFileURL(join(dir, "index.js")).href);
  return { fixture, THREE };
}

test("looking around from the lawn keeps the eye fixed and restores the previous orbit", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const eye = new THREE.Vector3(-10.26, 1.99, 117.31);
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    index, lawnEye: eye, layout: { cx: .32, cy: .52 }, size: { width: 1100, height: 680 },
    camera: new THREE.PerspectiveCamera(), pointers: new Map(), hovered: null,
    view: { target: new THREE.Vector3(64, 8, -3), yaw: 1, pitch: .5, dist: 62, fov: 41 },
    overlays: [], ring: { visible: true }, skyDome: { visible: false }
  });
  scene.applyCamera();
  const orbit = scene.camera.position.clone(), orbitZoom = scene.camera.fov;
  assert.ok(scene.enterLawnView());
  assert.ok(scene.camera.position.equals(eye));
  const [x, z] = scene.centerOf("M");
  const roof = scene.project(x, index.get("M").height, z);
  assert.ok(roof.visible && Math.abs(roof.x - scene.size.width / 2) < 1 && roof.y > 0 && roof.y < scene.size.height / 2);
  const before = scene.camera.getWorldDirection(new THREE.Vector3());
  scene.turnLawnView(25, 10);
  assert.ok(scene.camera.position.equals(eye));
  assert.ok(scene.camera.getWorldDirection(new THREE.Vector3()).angleTo(before) > .2);
  assert.equal(scene.ring.visible, false);
  assert.ok(scene.exitLawnView());
  assert.ok(scene.camera.position.equals(orbit));
  assert.equal(scene.camera.fov, orbitZoom);
  assert.equal(scene.ring.visible, true);
});

test("walking uses fixed eye height, slides along walls and stays on campus or a connected footbridge", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { createWalkWorld, stepWalk, walkInput, WALK_EYE } = await fixture.load("campus/campusWalk.js");
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const material = new THREE.MeshBasicMaterial();
  t.after(() => material.dispose());
  const box = (x, y, z, width, height, depth) => {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    t.after(() => geometry.dispose());
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    return mesh;
  };
  const ground = box(0, 0.12, 0, 24, 0.24, 24);
  const wall = box(2, 2, 0, 0.05, 4, 8), bridge = box(9, 0.15, 6, 6, 0.3, 1.6);
  bridge.userData.walkLink = true;
  const trunkGeometry = new THREE.CylinderGeometry(0.35, 0.4, 5, 12);
  t.after(() => trunkGeometry.dispose());
  const trunk = new THREE.InstancedMesh(trunkGeometry, material, 1);
  trunk.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-2, 2.74, 0));
  const outline = { campus: [[-8,-8,-8,8,8,8,8,-8]], areas: [{ t: "pool", r: [[4,4,4,5,5,5,5,4]] }] };
  const world = createWalkWorld([ground, wall, bridge, trunk], outline);
  const approach = { eye: new THREE.Vector3(0, 0.24 + WALK_EYE, 0), yaw: 0, input: walkInput({ right: -1 }) };
  for (let i = 0; i < 20; i++) stepWalk(approach, 0.1, world);
  assert.ok(approach.eye.x > -1.4 && approach.eye.x < -1.25, "stop against the rendered surface of an instanced tree trunk");
  assert.equal(world.ground(4.5, 4.5, 0.24), null, "water is not a walking surface");
  assert.equal(world.ground(8.5, 0, 0.24), null, "city paving does not open the campus boundary");
  assert.ok(Math.abs(world.ground(8.5, 6, 0.24) - 0.3) < 0.001, "a surveyed deck can carry the walker beyond the boundary");

  const eye = new THREE.Vector3(0, 0.24 + WALK_EYE, 0), standing = { eye, yaw: 0, pitch: 0.18 };
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    lawnView: standing, walkWorld: world, pointers: new Map(), applyCamera() {}, requestRender() {}
  });
  assert.ok(scene.enterWalkView());
  assert.equal(scene.enterDroneView(), false);
  scene.setWalkInput({ right: 1 });
  const walk = scene.walkView;
  for (let i = 0; i < 60; i++) stepWalk(walk, 0.1, world);
  assert.ok(walk.eye.x > 1.55 && walk.eye.x < 1.77, "stop a body's width before a thin wall");
  assert.ok(walk.blockedSeconds > 0.25);
  scene.setWalkInput({ right: 1, forward: 1 });
  for (let i = 0; i < 10; i++) stepWalk(walk, 0.1, world);
  assert.ok(walk.eye.z < -1.5 && walk.eye.x < 1.77, "diagonal motion slides along the wall");
  assert.equal(walk.blockedSeconds, 0);
  assert.ok(Math.abs(walk.eye.y - (0.24 + WALK_EYE)) < 0.001);
  scene.turnLawnView(32, 10);
  assert.equal(standing.yaw, 0);
  scene.setWalkInput({});
  walk.cameraY = walk.eye.y - 0.18;
  scene.advanceWalkTo(scene.lastWalkStep + 16);
  assert.ok(walk.cameraY < walk.eye.y && walk.cameraY > walk.eye.y - 0.18, "the camera rises gradually onto a tread");
  for (let i = 0; i < 40; i++) scene.advanceWalkTo(scene.lastWalkStep + 16);
  assert.equal(walk.cameraY, walk.eye.y, "the resting camera reaches exact eye height after the final step");
  scene.reduced = true;
  walk.cameraY = walk.eye.y + 0.18;
  scene.advanceWalkTo(scene.lastWalkStep + 16);
  assert.equal(walk.cameraY, walk.eye.y, "reduced motion positions the camera on the tread immediately");
  scene.setWalkInput({ forward: 1 });
  scene.active = true;
  scene.setActive(false);
  assert.deepEqual(walk.input, walkInput());
  assert.ok(scene.exitWalkView());
  assert.equal(scene.lawnView, standing);
  assert.deepEqual(eye.toArray(), [0, 0.24 + WALK_EYE, 0]);
  scene.droneView = {};
  assert.equal(scene.enterWalkView(), false);
});

test("the lawn drone can be picked on both screens, flown and returned to the same viewpoint", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const { pointsOf } = await fixture.load("campus/campusGeometry.js");
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    index, model, lawn: pointsOf(model.areas.find(area => area.n === "University Square").r[0]),
    lawnEye: new THREE.Vector3(-10.26, 1.99, 117.31), layout: { cx: 0.5, cy: 0.5 },
    scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(),
    view: { target: new THREE.Vector3(0, 15, 0), yaw: 1, pitch: 0.5, dist: 90, fov: 41 },
    size: { width: 1146, height: 842 }, raycaster: new THREE.Raycaster(), visibilityRay: new THREE.Raycaster(),
    pointers: new Map(), hovered: null, pickables: [], lawnOccluders: [], buildings: new Map(), disposables: [],
    overlays: [], ring: { visible: false }, skyDome: { visible: false },
    material(options) { return this.track(new THREE.MeshStandardMaterial(options)); }
  });
  t.after(() => { for (const item of scene.disposables) item.dispose(); });
  scene.buildDrone();
  scene.applyCamera();
  const orbit = scene.camera.position.clone();
  assert.ok(scene.enterLawnView());
  scene.scene.updateMatrixWorld(true);
  const anchor = scene.anchor("campus-drone");
  for (const [width, height] of [[1146, 842], [390, 620]]) {
    scene.size = { width, height };
    scene.applyCamera();
    const p = scene.project(anchor.x, anchor.y, anchor.z);
    assert.ok(p.visible && p.x > 0 && p.x < width && p.y > height / 2 && p.y < height);
    for (const volume of index.get("M").volumes) {
      for (const [x, z] of pointsOf(volume.r[0])) {
        assert.ok(scene.project(x, volume.h, z).y > 0, "the original tower viewpoint still includes its crown");
      }
    }
    // Hit the craft below its label, as a visitor can by touching the body or a rotor.
    let hits = 0;
    for (let dy = -24; dy <= 48; dy += 4) {
      if (scene.pick(p.x, p.y + dy) === "campus-drone") hits++;
    }
    assert.ok(hits > 0, "the 3D craft itself is a target");
  }

  scene.turnLawnView(7, -5);
  const lawnPosition = scene.camera.position.clone(), lawnRotation = scene.camera.quaternion.clone();
  const advance = seconds => {
    for (let i = 0; i < 60 * seconds; i++) scene.stepDrone(1 / 60);
    scene.applyCamera();
  };
  assert.ok(scene.enterDroneView());
  advance(2);
  const hover = scene.camera.position.clone();
  assert.ok(hover.y > lawnPosition.y, "takeoff lifts the camera above the lawn");
  scene.setDroneInput({ right: 1 });
  scene.lastFlightStep = performance.now() - 20;
  scene.setDroneInput({});
  scene.applyCamera();
  assert.ok(scene.camera.position.distanceTo(hover) > 0.2, "a 20 ms tap moves even before the next animation frame");
  scene.setDroneInput({ forward: 1, lift: 1 });
  advance(1);
  const moved = scene.camera.position.clone();
  assert.ok(moved.y > hover.y + 1 && Math.hypot(moved.x - hover.x, moved.z - hover.z) > 1);
  scene.setDroneInput({});
  advance(2);
  const stopped = scene.camera.position.clone();
  advance(0.5);
  assert.ok(scene.camera.position.distanceTo(stopped) < 0.12, "the drone hovers after release");
  scene.turnLawnView(50, -20);
  assert.ok(scene.exitDroneView());
  assert.ok(scene.camera.position.equals(lawnPosition));
  assert.ok(scene.camera.quaternion.angleTo(lawnRotation) < 1e-6);

  // During a campus walk, picking and launching the drone transitions directly to flight and lands back in walk mode.
  scene.walkWorld = { ground: () => 0.24 };
  assert.ok(scene.enterWalkView());
  scene.walkView.eye.set(-6.5, 2.04, 114.2);
  scene.walkView.cameraY = 2.04;
  scene.walkView.yaw = 0.22;
  scene.applyCamera();
  const walkPosition = scene.camera.position.clone();
  const wp = scene.project(anchor.x, anchor.y, anchor.z);
  let walkHits = 0;
  for (let dy = -24; dy <= 48; dy += 4) {
    if (scene.pick(wp.x, wp.y + dy) === "campus-drone") walkHits++;
  }
  assert.ok(walkHits > 0, "the 3D drone remains pickable while walking");
  assert.ok(scene.enterDroneView());
  assert.equal(scene.walkView, null);
  assert.ok(scene.droneView?.resumeWalk);
  advance(0.6);
  assert.ok(scene.exitDroneView());
  assert.ok(scene.walkView, "landing restores the walker");
  assert.ok(scene.camera.position.distanceTo(walkPosition) < 1e-6);
  assert.ok(scene.jump());
  scene.advanceWalkTo(scene.lastWalkStep + 100);
  assert.ok(scene.walkView.eye.y > walkPosition.y);
  assert.ok(scene.enterDroneView());
  assert.ok(scene.exitDroneView());
  assert.ok(Math.abs(scene.walkView.cameraY - (0.24 + 1.65)) < 1e-6, "launching mid-jump resumes at standing height");
  assert.ok(!scene.walkView.jump);
  assert.ok(scene.exitWalkView());

  assert.ok(scene.enterDroneView());
  assert.ok(scene.exitLawnView(), "leaving the campus viewpoint can also end a flight");
  assert.ok(!scene.droneView && scene.camera.position.equals(orbit));
});

test("held flight input keeps rendering when the frame timestamp precedes the input event", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const { droneInput } = await fixture.load("campus/campusDrone.js");
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    lawnView: {}, droneView: { eye: new THREE.Vector3(0, 4, 0), yaw: 0, takingOff: false, launchTarget: 4, input: droneInput() },
    flightWorld: { floor: 0, ceiling: 160, cx: 0, cz: 0, radius: 50, obstacles: [], trees: [] }
  });
  scene.setDroneInput({ turn: 1, forward: 1 });
  const pressed = scene.lastFlightStep;
  assert.equal(scene.advanceDroneTo(pressed - 1), true, "keep the next frame scheduled");
  assert.equal(scene.lastFlightStep, pressed, "never integrate backwards");
  assert.equal(scene.droneView.yaw, 0);
  assert.ok(scene.advanceDroneTo(pressed + 17));
  assert.ok(scene.droneView.yaw > 0 && scene.droneView.eye.z < 0);
  scene.setDroneInput({});
  assert.equal(scene.advanceDroneTo(pressed + 33), false, "released input no longer schedules flight frames");
});

test("canvas look handles a burst of pointer moves and recovers after losing capture", async t => {
  const { fixture } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const canvas = new EventTarget(), window = new EventTarget();
  let layouts = 0, cameraUpdates = 0, picks = 0;
  canvas.ownerDocument = { defaultView: window };
  canvas.getBoundingClientRect = () => { layouts++; return { left: 20, top: 10 }; };
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    canvas, view: { yaw: 0, pitch: 0 }, lawnView: { yaw: 0, pitch: 0 }, size: { width: 900, height: 600 },
    pointers: new Map(), hooks: { onPick: () => picks++ }, applyCamera: () => cameraUpdates++,
    requestRender() {}, pick() { return null; }
  });
  scene.listen();
  const pointer = (type, x, y, target = canvas) => target.dispatchEvent(Object.assign(new Event(type),
    { pointerId: 1, pointerType: "mouse", button: 0, buttons: type === "pointermove" ? 1 : 0, clientX: x, clientY: y }));
  for (const airborne of [false, true]) {
    scene.droneView = airborne ? { yaw: 0, pitch: 0 } : null;
    const view = scene.droneView || scene.lawnView;
    pointer("pointerdown", 100, 90);
    for (let i = 1; i <= 90; i++) pointer("pointermove", 100 + i, 90 - i / 3);
    assert.ok(Math.abs(view.yaw + 15 * Math.PI / 180) < 1e-8);
    assert.ok(Math.abs(view.pitch + 5 * Math.PI / 180) < 1e-8);
    pointer("lostpointercapture", 198, 70);
    assert.equal(scene.drag, null);
    assert.equal(scene.pointers.size, 0);
    pointer("pointerdown", 92, 44);
    pointer("pointerup", 1110, 410, window);
    assert.equal(scene.pointers.size, 0, "release outside the canvas ends the gesture");
    assert.equal(picks, 0, "an off-canvas release is not a tap");
    pointer("pointerdown", 100, 90);
    window.dispatchEvent(new Event("blur"));
    assert.equal(scene.pointers.size, 0, "switching windows clears a captured drag");
  }
  assert.ok(layouts <= 2, "dragging uses viewport deltas without forcing layout on every move");
  assert.equal(cameraUpdates, 0, "camera matrices are updated by the render frame");
});

test("logical landscape coordinates match for building picks, orbit, pinch, touch look and pet strokes", async t => {
  const { fixture } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const w = 800, h = 360, left = 15, top = 22;
  for (const rotated of [false, true]) {
    const canvas = new EventTarget(), win = new EventTarget();
    canvas.ownerDocument = { defaultView: win };
    canvas.closest = selector => rotated && selector === ".campus-landscape-rotated" ? canvas : null;
    canvas.getBoundingClientRect = () => ({left, top, width:rotated ? h : w, height:rotated ? w : h});
    const picks = [], rays = [];
    const scene = Object.assign(Object.create(CampusScene.prototype), {
      canvas, size:{width:w,height:h}, pointers:new Map(), hooks:{onPick(id){ picks.push(id); }},
      view:{yaw:0,pitch:.6,dist:100}, zoom:true, limits:{min:5,max:300}, requestRender(){},
      pick:(x,y)=>[x,y], pickSpot:()=>null
    });
    scene.listen();
    const send = (type,x,y,id=1) => canvas.dispatchEvent(Object.assign(new Event(type), {
      pointerType:"touch", pointerId:id, button:0, buttons:type==="pointerup"?0:1, pressure:.5,
      clientX:left+(rotated ? h-y : x), clientY:top+(rotated ? x : y)
    }));
    send("pointerdown",460,75); send("pointerup",460,75);
    assert.deepEqual(picks,[[460,75]]);
    send("pointerdown",120,80); send("pointermove",180,105); send("pointerup",180,105);
    assert.ok(Math.abs(scene.view.yaw + .348) < 1e-8);
    assert.ok(Math.abs(scene.view.pitch - .7) < 1e-8);
    send("pointerdown",150,80); send("pointerdown",250,80,2); send("pointermove",350,80,2);
    assert.equal(scene.view.dist,50);
    send("pointerup",350,80,2); send("pointerup",150,80);
    for (const mode of ["lawnView", "walkView", "droneView"]) {
      scene.lawnView = {yaw:0, pitch:0};
      const view = scene[mode] = {yaw:0, pitch:0};
      send("pointerdown",400,180);
      send("pointermove",460,150);
      assert.ok(view.yaw > 0 && view.pitch > 0, mode + " looks right and up on a right-up swipe");
      send("pointermove",340,210);
      assert.ok(view.yaw < 0 && view.pitch < 0, mode + " looks left and down on a left-down swipe");
      send("pointerup",340,210);
      scene[mode] = null;
    }
    const owner={begin:()=>true, move:()=>true, end(){}};
    Object.assign(scene,{lawnView:{},camera:{},pets:{hit:()=>({stroke:true,owner,distance:1})},
      raycaster:{ray:{},setFromCamera(position){rays.push([position.x,position.y]);}},blockedAlong:()=>false});
    send("pointerdown",200,90); send("pointermove",600,270); send("pointerup",600,270);
    assert.deepEqual(rays,[[-.5,.5],[.5,-.5]]);
  }
});

test("turning the stage releases held canvas gestures without a pointercancel or an accidental tap", async t => {
  const { fixture } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const canvas = new EventTarget(), win = new EventTarget(), captured = new Set();
  let rotated = false, picks = 0;
  canvas.ownerDocument = { defaultView:win };
  canvas.closest = () => rotated ? canvas : null;
  canvas.setPointerCapture = id => captured.add(id);
  canvas.hasPointerCapture = id => captured.has(id);
  canvas.releasePointerCapture = id => captured.delete(id);
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    canvas, size:{width:800,height:360}, pointers:new Map(), hooks:{onPick(){ picks++; }},
    view:{yaw:0,pitch:.6,dist:100}, zoom:true, limits:{min:5,max:300},
    updateDrawingBuffer(){}, applyCamera(){}, render(){}, requestRender(){}
  });
  scene.listen();
  const send = (type, x, y, id=1) => canvas.dispatchEvent(Object.assign(new Event(type), {
    pointerType:"touch", pointerId:id, button:0, buttons:type==="pointerup"?0:1, clientX:x, clientY:y
  }));
  send("pointerdown",50,70);
  scene.resize(800,360,2);
  assert.equal(captured.size,1,"a pixel-density-only change keeps the active drag");
  send("pointermove",100,70);
  const beforeTurn = {...scene.view};
  rotated = true;
  send("pointermove",390,120); // The first move can arrive before resize.
  send("pointerup",390,120);
  assert.deepEqual(scene.view,beforeTurn);
  assert.equal(scene.drag,null);
  assert.equal(scene.velocity,0);
  assert.equal(captured.size,0);
  send("pointerdown",310,90); send("pointerdown",310,190,2);
  send("pointermove",310,290,2);
  assert.equal(scene.view.dist,50,"new touches work in the new orientation");
  scene.resize(360,800,2);
  assert.equal(captured.size,0);
  assert.equal(scene.pinch,null);
  send("pointermove",80,30,2); send("pointerup",80,30,2); send("pointerup",310,90);
  assert.equal(scene.view.dist,50);
  assert.equal(picks,0);

  const calls = [], focus = {hand(_scene,target){calls.push(target);}};
  scene.petFocus = focus;
  scene.stroke = { id:3, owner:{end(_now,options){calls.push(options.cancel);}} };
  captured.add(3);
  win.dispatchEvent(new Event("orientationchange")); // Includes a 180° turn with the same size.
  assert.deepEqual(calls,[true,null]);
  assert.equal(captured.size,0);
  assert.equal(scene.petFocus,focus);
});

test("drone flight respects the ground, campus edge and thin buildings while allowing rooftop flight", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { droneInput, flightObstacles, stepFlight } = await fixture.load("campus/campusDrone.js");
  const wall = { b: 0, h: 4, r: [[-5, -3, 5, -3, 5, -3.1, -5, -3.1]] };
  const world = { cx: 0, cz: 0, radius: 12, floor: 1, ceiling: 9, trees: [], obstacles: flightObstacles([wall]) };
  const flight = { eye: new THREE.Vector3(0, 2, 1), yaw: 0, pitch: 0, launchTarget: 2, takingOff: false };
  function fly(input, frames = 40) {
    flight.input = droneInput(input);
    for (let i = 0; i < frames; i++) stepFlight(flight, 0.1, world);
  }
  fly({ forward: 1 });
  assert.ok(flight.eye.z > -3 && flight.eye.z < -1);
  assert.ok(flight.blockedSeconds > 0.25, "holding forward at an obstacle raises the flight hint");
  fly({ lift: -1 });
  assert.equal(flight.eye.y, world.floor);
  fly({ lift: 1 });
  assert.equal(flight.eye.y, world.ceiling);
  assert.equal(flight.blockedSeconds, 0);
  fly({ forward: 1 });
  assert.ok(flight.eye.z < -8 && Math.hypot(flight.eye.x, flight.eye.z) <= world.radius);
  const stopped = flight.eye.clone();
  fly({ forward: NaN, lift: Infinity });
  assert.ok(flight.eye.equals(stopped));
});

test("drone movement key presses and releases match across keyboard layouts and input methods", async t => {
  const { load } = await vueFixture(t);
  const { flightKeyName } = await load("campus/campusDroneControls.js");
  for (const letter of "wasdeq") {
    const code = "Key" + letter.toUpperCase();
    assert.equal(flightKeyName({ code, key: "Process", isComposing: true }), letter);
    assert.equal(flightKeyName({ code, key: "Unidentified" }), letter);
    assert.equal(flightKeyName({ code, key: letter.toUpperCase() }), letter);
  }
  assert.equal(flightKeyName({ code: "KeyW", key: "z" }), "w");
  assert.equal(flightKeyName({ key: "W" }), "w");
  assert.equal(flightKeyName({ code: "Unidentified", key: "ArrowLeft" }), "ArrowLeft");
});

test("drone media uses the same centered crop for framing and export in either orientation", async t => {
  const { load } = await vueFixture(t);
  const { droneMediaFrame } = await load("campus/campusDroneMedia.js");
  for (const [w, h] of [[1440, 810], [390, 750], [302, 235]]) {
    const original = droneMediaFrame(w, h, "original");
    assert.ok(Math.abs(original.width - w) < 1e-6 && Math.abs(original.height - h) < 1e-6);
    assert.ok(Math.abs(original.x) < 1e-6 && Math.abs(original.y) < 1e-6);
    for (const [ratio, aspect] of [["3:4", 3 / 4], ["9:16", 9 / 16]]) {
      const rect = droneMediaFrame(w, h, ratio);
      assert.ok(Math.abs(rect.width / rect.height - aspect) < 1e-6);
      assert.deepEqual([rect.x + rect.width / 2, rect.y + rect.height / 2], [w / 2, h / 2]);
      assert.ok(Math.abs(rect.width - w) < 1e-6 || Math.abs(rect.height - h) < 1e-6);
      assert.deepEqual(droneMediaFrame(w, h, aspect), rect);
    }
  }
});

test("the tower's broad front stair rises from the square onto the colonnade landing", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { buildLiKaShingTower } = await fixture.load("campus/campusTower.js");
  const { createWalkWorld } = await fixture.load("campus/campusWalk.js");
  const { edge } = await fixture.load("campus/campusGeometry.js");
  const tiles = Object.fromEntries(["plainBrick", "mBrick", "mGlass", "mPlum", "mSlab", "mDrum"]
    .map(key => [key, { tileW: 8, tileH: 4 }]));
  const ef = frame(["EF"], index);
  const geometry = buildLiKaShingTower(index.get("M"), tiles, [ef.x, ef.z]);
  const material = new THREE.MeshBasicMaterial();
  t.after(() => { geometry.dispose(); material.dispose(); });
  const mesh = new THREE.Mesh(geometry, material);
  const groundGeometry = new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2).translate(0, 0.27, 0);
  t.after(() => groundGeometry.dispose());
  const walking = createWalkWorld([mesh, new THREE.Mesh(groundGeometry, material)], model);
  // The surveyed south facade runs east along the north end of University Square.
  const front = edge([4.3, 51.9], [37, 60.9]);
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  let floor = 0.27;
  for (let offset = 5.35; offset > 0.1; offset -= 0.1) {
    const [x, z] = front.at(9, offset);
    floor = walking.ground(x, z, floor);
    assert.notEqual(floor, null, "a visitor can climb every tread");
  }
  assert.ok(Math.abs(floor - 1.17) < 0.01, "walking reaches the real landing level");
  for (const along of [9, 24]) {
    const levels = [];
    for (let offset = 5.35; offset >= -1.8; offset -= 0.1) {
      const [x, z] = front.at(along, offset);
      ray.set(new THREE.Vector3(x, 2.8, z), down);
      const hit = ray.intersectObject(mesh, false)[0];
      const y = hit?.point.y ?? 0.27;
      if (!levels.length || Math.abs(y - levels.at(-1)) > 0.05) levels.push(y);
    }
    assert.equal(levels.length, 7, "the square and six successive step heights lead to the lobby");
    for (let i = 1; i < levels.length; i++) {
      const rise = levels[i] - levels[i - 1];
      assert.ok(rise > 0.12 && rise < 0.19, "every riser is one shallow step up");
    }
  }
});

test("Hotel ICON has one selectable footprint group with a supported tower above its teaching podium", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { buildHotelIcon, HOTEL_PARTS } = await fixture.load("campus/campusHotel.js");
  const hotel = index.get("hotel-icon");
  assert.deepEqual(hotel.volumes.map(v => v.part).sort(), ["podium", "residence", "terrace", "tower"]);
  assert.deepEqual([hotel.height, hotel.levels], [114, 28]);
  assert.match(hotel.en, /Hotel ICON.*School of Hotel and Tourism Management/);
  assert.deepEqual([hotel.minX, hotel.maxX, hotel.minZ, hotel.maxZ], [-15.5, 57.3, 351.3, 440.6]);
  const cityRings = new Set(model.city.map(volume => JSON.stringify(volume.r)));
  for (const volume of hotel.volumes) assert.ok(!cityRings.has(JSON.stringify(volume.r)), volume.part);

  const tile = { tileW: 8, tileH: 4 };
  const geometry = buildHotelIcon(hotel, { hotelGlass: tile, hotelPanel: tile, zGlass: tile });
  const material = new THREE.MeshBasicMaterial();
  t.after(() => { geometry.dispose(); material.dispose(); });
  for (const name of ["position", "normal", "uv"]) assert.ok(geometry.getAttribute(name).array.every(Number.isFinite), name);
  assert.deepEqual(geometry.groups.map(group => group.materialIndex), HOTEL_PARTS.map((_, i) => i));
  let count = 0;
  for (const group of geometry.groups) {
    assert.equal(group.start, count);
    assert.ok(group.count > 0 && group.count % 3 === 0);
    count += group.count;
  }
  assert.equal(count, geometry.getAttribute("position").count);
  assert.ok(Math.abs(geometry.boundingBox.max.y - hotel.height) < 1, "the crown reaches the indexed architectural height");

  const mesh = new THREE.Mesh(geometry, HOTEL_PARTS.map(() => material));
  const top = (x, z) => new THREE.Raycaster(new THREE.Vector3(x, 130, z), new THREE.Vector3(0, -1, 0))
    .intersectObject(mesh)[0]?.point.y;
  assert.ok(top(25, 389) > 100, "the upper tower can be picked at its surveyed position");
  const podium = top(16, 435);
  assert.ok(podium > 10 && podium < 20, "the south end of the podium remains below the tower");
  // Halfway up the opening between the podium and the tower, the view through
  // the building is clear. Across the opening the glazed returns flank both ends.
  const opening = new THREE.Raycaster(new THREE.Vector3(36.2, 24, 374.4), new THREE.Vector3(-0.747, 0, 0.665).normalize(), 0, 42);
  assert.equal(opening.intersectObject(mesh).length, 0, "the atrium remains open across the complex");
  const centre = new THREE.Vector3(26.4, 24, 383);
  for (const [direction, reach] of [[-1, 9], [1, 11]]) {
    const along = new THREE.Vector3(0.665, 0, 0.747).normalize().multiplyScalar(direction);
    const hits = new THREE.Raycaster(centre, along, 0, reach).intersectObject(mesh);
    assert.ok(hits.some(hit => hit.face.materialIndex === HOTEL_PARTS.indexOf("atrium")), "a glazed support meets the tower");
  }
});

test("Block Z keeps its distinct exterior materials and a walkable level-two passage", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { buildBlockZ } = await fixture.load("campus/campusLandmarks.js");
  const tile = { tileW: 8, tileH: 4 };
  const tiles = { zBrick: tile, zStone: tile, zGlass: tile, glass: tile, mCurtain: tile, plainBrick: tile };
  const { geometry, height } = buildBlockZ(index.get("Z"), tiles);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  t.after(() => { geometry.dispose(); material.dispose(); });

  await t.test("the full mesh has finite attributes, complete material ranges and a plausible roof height", () => {
    for (const attr of ["position", "normal", "uv"]) {
      assert.ok(geometry.getAttribute(attr).array.every(Number.isFinite), attr);
    }
    assert.deepEqual(geometry.groups.map(group => group.materialIndex), [0, 1, 2, 3, 4, 5, 6]);
    let nextVertex = 0;
    for (const group of geometry.groups) {
      assert.equal(group.start, nextVertex);
      assert.ok(group.count > 0 && group.count % 3 === 0);
      nextVertex += group.count;
    }
    assert.equal(nextVertex, geometry.getAttribute("position").count);
    for (const top of [height, geometry.boundingBox.max.y]) assert.ok(top > 40 && top <= 75);
    // The southern teaching wing has one more occupied floor than the northern one.
    const roof = geometry.groups.find(group => group.materialIndex === 3);
    const vertices = geometry.getAttribute("position");
    const midZ = (index.get("Z").minZ + index.get("Z").maxZ) / 2;
    let southRoof = 0, northRoof = 0;
    for (let i = roof.start; i < roof.start + roof.count; i++) {
      if (vertices.getZ(i) > midZ) southRoof = Math.max(southRoof, vertices.getY(i));
      else northRoof = Math.max(northRoof, vertices.getY(i));
    }
    assert.ok(northRoof > 0.7 * southRoof && northRoof < southRoof, "both wings rise above the podium, with ZS taller than ZN");
  });

  await t.test("no facade, floor or ceiling cuts through the surveyed covered walkway", () => {
    const mesh = new THREE.Mesh(geometry, Array(7).fill(material));
    const ray = new THREE.Raycaster();
    const bridge = model.walks.find(walk => walk.through);
    const through = bridge.through;
    // Include the last metre outside the facade so sealing the gateway itself also fails.
    const roadEnd = bridge.p.slice(-2);
    const approach = new THREE.Vector2(roadEnd[0] - through[0], roadEnd[1] - through[1]).normalize();
    const path = [through[0] + approach.x, through[1] + approach.y, ...through];
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 2; i < path.length; i += 2) {
      const start = new THREE.Vector3(path[i - 2], 0, path[i - 1]);
      const end = new THREE.Vector3(path[i], 0, path[i + 1]);
      const direction = end.clone().sub(start).normalize();
      const length = end.distanceTo(start);
      for (const y of [8.7, 10.5, 12]) {
        ray.set(start.clone().setY(y), direction);
        ray.far = length;
        assert.equal(ray.intersectObject(mesh).length, 0, `blocked walkway at ${y} m, segment ${i / 2}`);
      }
      for (const fraction of [0, .5, 1]) {
        ray.set(start.clone().lerp(end, fraction).setY(8.41), up);
        ray.far = 12.59 - 8.41;
        assert.equal(ray.intersectObject(mesh).length, 0, `insufficient headroom on segment ${i / 2}`);
      }
    }
  });
});

test("the Core P stairs join the station bridge and the raised library foyer", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const { buildLibrary } = await fixture.load("campus/campusSquare.js");
  const { CORE_P, CORE_P_HALL, corePStairHead } = await fixture.load("campus/campusGates.js");
  const { edge, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    model, index, occupied: () => false, buildArches() {}, facades: { gateBrick: { tileW: 4.6, tileH: 2.28 } },
    material: () => material, physical: () => material, scene: new THREE.Scene(), disposables: []
  });
  const bridges = scene.buildFootbridges(), gate = bridges.landings.find(item => item.kind === "gate");
  assert.ok(gate);
  const down = CORE_P.down.map(p => scene.localPoint(p)), upper = scene.localPoint(CORE_P.up);
  const landing = corePStairHead(down);
  const ray = new THREE.Raycaster();
  const hits = (meshes, a, b, y) => {
    const start = new THREE.Vector3(a[0], y, a[1]), end = new THREE.Vector3(b[0], y, b[1]);
    ray.set(start, end.clone().sub(start).normalize());
    ray.far = start.distanceTo(end);
    return ray.intersectObjects(meshes, false).length;
  };
  for (const y of [gate.deck + 0.6, gate.deck + 1.7]) {
    assert.equal(hits(scene.scene.children, landing.at(-landing.back, 0), landing.at(landing.front, 0), y), 0,
      "the side stair opens through the bridge parapet and upper screen");
    assert.ok(hits(scene.scene.children, landing.at(-landing.back, -3), landing.at(landing.front, -3), y) > 0,
      "the bridge still has a railing beside the stair");
  }
  // The two station ways meet at an angle directly above the side stair. Sample just
  // inside the outside edge of the bend, where square-ended roof sections left a notch.
  const approaches = model.walks.map(walk => pointsOf(walk.p)).filter(points =>
    [points[0], points.at(-1)].some(p => Math.hypot(p[0] - down[0][0], p[1] - down[0][1]) < 6));
  assert.equal(approaches.length, 2);
  const [toward, away] = approaches.map(points => {
    const [a, b] = [points[0], points.at(-1)];
    return Math.hypot(a[0] - down[0][0], a[1] - down[0][1]) < 6 ? edge(a, points[1]) : edge(b, points.at(-2));
  });
  const joint = toward.at(0), reach = (gate.width + 0.8) * 0.46;
  const outer = new THREE.Vector3(joint[0], gate.deck + 3.1, joint[1]);
  const turn = Math.sign(toward.ux * away.uz - toward.uz * away.ux);
  outer.x += turn * (toward.uz - away.uz) * reach / 2;
  outer.z += turn * (away.ux - toward.ux) * reach / 2;
  ray.set(outer, new THREE.Vector3(0, -1, 0));
  ray.far = 0.6;
  assert.ok(ray.intersectObjects(scene.scene.children, false).length > 0, "the station roof meets at the bend");

  const hall = { point: upper, halfWidth: CORE_P_HALL.halfWidth, floor: gate.deck + CORE_P_HALL.floor, soffit: gate.deck + CORE_P_HALL.soffit };
  const tile = { tileW: 6, tileH: 3 }, library = index.get("L");
  const geom = buildLibrary(library, { plainBrick: tile, ribbon: tile, mGlass: tile, mDrum: tile }, null, hall);
  const mesh = new THREE.Mesh(geom, material);
  // Cast across the real library elevation, including both brick piers and recessed windows.
  const ring = pointsOf(library.volumes[0].r[0]);
  const sides = ring.map((p, i) => edge(p, ring[(i + 1) % ring.length]));
  const gap = side => Math.hypot(...side.at(Math.max(0, Math.min(side.length, side.along(upper)))).map((x, i) => x - upper[i]));
  const face = sides.reduce((best, side) => gap(side) < gap(best) ? side : best);
  const mid = face.along(upper);
  for (const offset of [-2, 0, 2]) {
    const a = face.at(mid + offset, 1.5), b = face.at(mid + offset, -1.5);
    assert.equal(hits([mesh], a, b, hall.floor + 1.6), 0, "the library facade leaves the foyer open");
    assert.ok(hits([mesh], a, b, hall.soffit + 0.5) > 0, "the library still spans the foyer");
  }
  for (const item of [...scene.disposables, geom, gate.gate.geometry, material]) item.dispose();
});

test("the station bridge forks towards the library foyer and the indoor Core P stair", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const { Mesher, addCap, edge, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const { LIBRARY_PARTS } = await fixture.load("campus/campusSquare.js");
  const { CORE_P_LOBBY_PARTS } = await fixture.load("campus/campusLandmarks.js");
  const { CORE_LOBBY_PARTS } = await fixture.load("campus/campusCoreLobbies.js");
  const { WING_PARTS } = await fixture.load("campus/campusArcades.js");
  const { GATE_PARTS } = await fixture.load("campus/campusGates.js");
  const { createWalkWorld, stepWalk, WALK_EYE } = await fixture.load("campus/campusWalk.js");
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const tile = { tileW: 6, tileH: 3, material };
  const surfaces = parts => Object.fromEntries(parts.map(name => [name, material]));
  const ids = ["L", "P", "core-P", "PQ", "core-Q", "QT", "core-T", "TU", "core-U"];
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    model, index: new Map(ids.map(id => [id, { ...index.get(id) }])),
    lawn: pointsOf(model.areas.find(area => area.n === "University Square").r[0]),
    scene: new THREE.Scene(), disposables: [], collectWalkMeshes: true, walkMeshes: [],
    roofs: surfaces(["city", "white", "campus"]), landmark: surfaces(["metal", "concrete", "podiumPaving"]),
    facades: Object.fromEntries(["city", "core", "plainBrick", "gateBrick", "ribbon", "mGlass", "mDrum"].map(name => [name, tile])),
    details: { library: surfaces(LIBRARY_PARTS), corePLobby: surfaces(CORE_P_LOBBY_PARTS),
      coreLobby: surfaces(CORE_LOBBY_PARTS), arcade: surfaces(WING_PARTS) },
    gateMaterials: () => surfaces(GATE_PARTS),
    physical: () => material, material: () => material
  });
  t.after(() => { for (const geometry of scene.disposables) geometry.dispose(); material.dispose(); });
  const paving = new Mesher();
  for (const ring of model.campus) addCap(paving, [pointsOf(ring)], () => 0.24);
  scene.addMesh(paving.geometry(), material);
  scene.buildCity();
  const bridges = scene.buildFootbridges();
  const gate = bridges.landings.find(landing => landing.kind === "gate");
  scene.buildCampus(gate);
  scene.buildLandings([gate], bridges);
  const world = createWalkWorld(scene.walkMeshes, model);

  // These are surveyed points in the campus coordinate system, independent of the gate geometry.
  const bridge = [[110, 96.84], [99.89, 93.36], [98.33, 93.00]];
  const [x, z] = bridge[0], entryFloor = world.ground(x, z, gate.deck);
  assert.notEqual(entryFloor, null);
  assert.ok(Math.abs(entryFloor - gate.deck) < 0.05);
  const view = { eye: new THREE.Vector3(x, entryFloor + WALK_EYE, z), input: { forward: 1, right: 0 }, yaw: 0 };
  const walkTo = ([targetX, targetZ]) => {
    let largestRise = 0;
    for (let frame = 0; frame < 1200; frame++) {
      const dx = targetX - view.eye.x, dz = targetZ - view.eye.z, distance = Math.hypot(dx, dz);
      if (distance < 0.045) return largestRise;
      view.yaw = Math.atan2(dx, -dz);
      // A 40 Hz held input, including all collision checks against the rendered geometry.
      const oldHeight = view.eye.y;
      stepWalk(view, 0.025, world);
      const rise = Math.abs(view.eye.y - oldHeight);
      assert.ok(rise < 0.39, "a single stride stays on a connected walking surface");
      largestRise = Math.max(rise, largestRise);
      if (view.blockedSeconds > 0.3) break;
    }
    assert.fail(`blocked heading to (${targetX}, ${targetZ}) at (${view.eye.x.toFixed(2)}, ${view.eye.z.toFixed(2)})`);
  };
  const routes = [
    // OSM ways 365250733, 1128120475 and 714970894: library-side entrance and upper passage.
    { name: "left", approach: [[96.33, 93.46], [89.96, 97.68]], head: [78.43, 94.56], passage: [[73.42, 93.19]] },
    // OSM ways 749320731, 1128120476 and 727724967: indoor stair and corridor into the circular Core P.
    { name: "right", approach: [[99.39, 88.38]], head: [100.84, 81.43], passage: [[102.85, 72.18], [107.71, 51.67], [109.35, 45.90]] }
  ];
  for (const { name, approach, head, passage } of routes) {
    for (const point of [...bridge.slice(1), ...approach]) walkTo(point);
    const footHeight = view.eye.y - WALK_EYE;
    assert.ok(Math.abs(footHeight - entryFloor) < 0.27, `${name} approach reaches its stair at bridge level`);
    assert.ok(walkTo(head) > 0.09, `${name} stair has individual treads`);
    assert.ok(view.eye.y - WALK_EYE > footHeight + 0.55, `${name} stair reaches a raised landing`);
    for (const point of passage) walkTo(point);
    if (name === "right") {
      // Take the two flights inside P, then the covered route through Q and T to U.
      const link = [[109.98, 49.03], [111.85, 49.79], [113.60, 43.38], [112.06, 42.96],
        [110.23, 49.62], [108.50, 49.15], [109.40, 45.85], [111.51, 38.13],
        [123.15, -5.23], [137, -58], [144.60, -88.1], [149.30, -105.2]];
      for (const point of link) walkTo(point);
      assert.ok(Math.abs(view.eye.y - WALK_EYE - 0.30) < 0.05, "the stair leads down to the teaching podium");
      for (const point of [passage.at(-1), ...link.slice(0, -1)].reverse()) walkTo(point);
    }
    for (const point of [...bridge, ...approach, head, ...passage.slice(0, -1)].reverse()) walkTo(point);
    assert.ok(Math.abs(view.eye.y - WALK_EYE - entryFloor) < 0.05, `${name} entrance leads back to the station bridge deck`);
  }

  // Anita Chan Lai Ling Building (Block P) uses vertical brick blades with narrow recessed windows
  // rather than horizontal ribbon bands, and encloses its podium passage so views never pierce hollow walls.
  const blockPMesh = scene.buildings.get("P").mesh;
  const eastSide = edge([108.2, 83.4], [115.7, 56.8]);
  const inwardEast = new THREE.Vector3(-eastSide.nx, 0, -eastSide.nz);
  let proudBrickHits = 0, recessedSlotHits = 0;
  for (let a = 1.2; a < eastSide.length - 1.2; a += 0.35) {
    const [x, z] = eastSide.at(a, 1.0);
    const hit = new THREE.Raycaster(new THREE.Vector3(x, 14.2, z), inwardEast, 0, 3).intersectObject(blockPMesh, false)[0];
    assert.ok(hit, "Block P upper elevation is completely enclosed");
    if (hit.distance < 1.08) proudBrickHits++;
    else if (hit.distance > 1.35) recessedSlotHits++;
  }
  assert.ok(proudBrickHits > recessedSlotHits * 2 && recessedSlotHits > 3,
    "Block P alternates wide vertical brick blades with narrow recessed window slots");

  const bridgeFront = edge([95.8, 90.4], [108.2, 83.4]);
  const intoFront = new THREE.Vector3(-bridgeFront.nx, 0, -bridgeFront.nz);
  const colonnadeEye = bridgeFront.at(10.5, 1.5);
  const podiumHit = new THREE.Raycaster(
    new THREE.Vector3(colonnadeEye[0], gate.deck + 2.2, colonnadeEye[1]), intoFront, 0, 12
  ).intersectObject(blockPMesh, false)[0];
  assert.ok(podiumHit, "Block P encloses the recessed podium wall behind its bridge colonnade");

  // Neither the Library nor Block P may jut out in front of the Core P name planter or emblem wall.
  const gateMesh = scene.buildings.get("gate-P").mesh;
  const buildingMeshes = ["L", "P"].map(id => scene.buildings.get(id).mesh);
  for (const along of [-5.8, -4.6, -3.6, -1.8, 0.9]) {
    const viewer = bridgeFront.at(along, 4.2);
    const lookIn = new THREE.Vector3(-bridgeFront.nx, 0, -bridgeFront.nz);
    const ray = new THREE.Raycaster(new THREE.Vector3(viewer[0], gate.deck + 1.15, viewer[1]), lookIn, 0, 6);
    const gateHit = ray.intersectObject(gateMesh, false)[0];
    assert.ok(gateHit, `Core P entrance wall is present at offset ${along}`);
    const blocker = ray.intersectObjects(buildingMeshes, false)[0];
    assert.ok(!blocker || blocker.distance > gateHit.distance + 0.02,
      `no Library or Block P pier clips in front of Core P planter/living wall at offset ${along}`);
  }
});

test("the library's west brick piers overhang a recessed public frontage", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { buildLibrary, libraryFront } = await fixture.load("campus/campusSquare.js");
  const { pointsOf } = await fixture.load("campus/campusGeometry.js");
  const library = index.get("L");
  const lawn = pointsOf(model.areas.find(area => area.n === "University Square").r[0]);
  const tile = { tileW: 8, tileH: 4 };
  const geometry = buildLibrary(library, { plainBrick: tile, gateBrick: tile, ribbon: tile, mGlass: tile, mDrum: tile }, lawn);
  const material = new THREE.MeshBasicMaterial();
  t.after(() => { geometry.dispose(); material.dispose(); });
  const mesh = new THREE.Mesh(geometry, material);
  const front = libraryFront(pointsOf(library.volumes[0].r[0]), lawn);
  for (const i of [front.voidEdge, front.galleryEdge]) {
    const side = front.edges[i];
    const inward = new THREE.Vector3(-side.nx, 0, -side.nz);
    let recessed = 0, galleryWall = 0, bays = 0;
    for (let a = 2; a < side.length - 2; a++) {
      const [x, z] = side.at(a, 1);
      const firstHit = y => new THREE.Raycaster(new THREE.Vector3(x, y, z), inward, 0, 12).intersectObject(mesh, false)[0]?.distance ?? Infinity;
      assert.ok(firstHit(10) < 3, "the brick or its inset window spans the upper floor");
      const lobby = firstHit(2.6);
      if (lobby > 3) recessed++;
      if (lobby > 3 && lobby < 10) galleryWall++;
      bays++;
    }
    assert.ok(recessed > bays / 2, "most of this frontage is open for at least two metres below the piers");
    if (i === front.galleryEdge) assert.ok(galleryWall > bays / 2, "the gallery is enclosed behind its colonnade");
  }
});

test("the library visitor stays in the second pane right of University Gallery and winks once per approach", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { buildLibrary, libraryFront, LIBRARY_PARTS, galleryWink } = await fixture.load("campus/campusSquare.js");
  const { pointsOf } = await fixture.load("campus/campusGeometry.js");
  const library = index.get("L"), lawn = pointsOf(model.areas.find(a => a.n === "University Square").r[0]);
  const tile = { tileW: 8, tileH: 4 };
  const geometry = buildLibrary(library, { gateBrick: tile, ribbon: tile, mDrum: tile }, lawn);
  const map = new THREE.Texture();
  t.after(() => { geometry.dispose(); map.dispose(); });
  const front = libraryFront(pointsOf(library.volumes[0].r[0]), lawn), side = front.edges[front.galleryEdge];
  const groups = geometry.groups.filter(g => LIBRARY_PARTS[g.materialIndex] === "visitor");
  assert.deepEqual(groups.map(g => g.count), [6], "a single two-triangle decal");
  const { position, normal } = geometry.attributes;
  // This bank of thirteen windows starts 25.2 m along the gallery and ends at the return wall.
  const pitch = (side.length - 2.1 - 25.2) / 13, centre = 25.2 + 1.5 * pitch;
  const [x0, z0] = side.at(0);
  for (let i = groups[0].start; i < groups[0].start + 6; i++) {
    const x = position.getX(i), z = position.getZ(i), y = position.getY(i);
    const along = side.along([x, z]), offset = (x - x0) * side.nx + (z - z0) * side.nz;
    assert.ok(Math.abs(along - centre) < pitch / 2 - 0.047, "clear of the two vertical mullions");
    assert.ok(y > 1.13 && y < 3.54, "between the terrace and the lintel");
    assert.ok(offset > -3.3 && offset < -3.27, "flush against the outside of the glass");
    assert.ok(normal.getX(i) * side.nx + normal.getZ(i) * side.nz > 0.99, "faces the square");
  }

  const step = galleryWink(geometry, map);
  function visitorAt(distance) {
    const [x, z] = side.at(centre, -3.3 + distance);
    return { eye: new THREE.Vector3(x, 2.79, z), yaw: Math.atan2(-side.nx, side.nz), pitch: 0 };
  }
  const near = visitorAt(2), far = visitorAt(12);
  step(far, 0);
  assert.equal(map.offset.x, 0);
  step(near, 1000);
  step(near, 1300);
  assert.ok(map.offset.x > 0);
  step(near, 1900);
  step(near, 2200);
  assert.equal(map.offset.x, 0, "staying by the glass does not restart the wink");
  step(far, 3000);
  step(near, 4000);
  step(near, 4300);
  assert.ok(map.offset.x > 0, "returning to the window re-arms the wink");
  step(null, 4400);
  assert.equal(map.offset.x, 0, "leaving walk mode restores the original pose");
});

test("Shaw plaza has two connected walking levels above the Fong Hall service street", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const { createWalkWorld } = await fixture.load("campus/campusWalk.js");
  const { edge, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const { SHAW_AMENITIES_PARTS } = await fixture.load("campus/campusShawAmenities.js");
  const { SHAW_HALL_PARTS } = await fixture.load("campus/campusShawHalls.js");
  const material = new THREE.MeshBasicMaterial(), tile = { tileW: 6, tileH: 3, material };
  const surfaces = names => Object.fromEntries(names.map(name => [name, material]));
  const ids = ["VA", "VS", "fong-shu-chuen-hall"];
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    model, index: new Map(ids.map(id => [id, { ...index.get(id) }])),
    facades: { gateBrick: tile, plainBrick: tile, ribbon: tile, zStone: tile, zGlass: tile }, roofs: { campus: material },
    landmark: { metal: material, concrete: material, podiumPaving: material },
    details: { shawAmenities: surfaces(SHAW_AMENITIES_PARTS), shawHalls: { VS: surfaces(SHAW_HALL_PARTS), [ids[2]]: surfaces(SHAW_HALL_PARTS) } },
    scene: new THREE.Scene(), disposables: []
  });
  scene.buildCampus();
  const plane = new THREE.PlaneGeometry(500, 500).rotateX(-Math.PI / 2).translate(0, 0.24, 0);
  t.after(() => { plane.dispose(); material.dispose(); for (const object of scene.disposables) object.dispose(); });
  const world = createWalkWorld([...scene.pickables, new THREE.Mesh(plane, material)], model);
  assert.deepEqual(scene.pickables.map(mesh => mesh.userData.buildingId), ids);
  const ring = pointsOf(index.get("VA").volumes[0].r[0]), east = edge(ring[0], ring[1]), south = edge(ring[3], ring[0]);
  const walk = (e, along, from, to, floor) => {
    const steps = Math.ceil(Math.abs(to - from) / 0.1);
    for (let i = 0; i <= steps; i++) {
      const [x, z] = e.at(along, from + (to - from) * i / steps);
      floor = world.ground(x, z, floor);
      assert.notEqual(floor, null, `route interrupted at ${x.toFixed(1)}, ${z.toFixed(1)}`);
    }
    return floor;
  };
  const upper = walk(south, south.length + 2.2, 48.6, 4.0, 0.24);
  assert.ok(upper > 4 && upper < 5, "the ramp reaches the upper terrace from the loading level");
  const hall = walk(east, east.length / 2 + 2, 16.2, -4.0, 0.24);
  assert.ok(hall > upper + 1 && hall < upper + 1.5, "the exterior stair and covered lobby stair meet");
  assert.ok(Math.abs(walk(south, south.length - 4.3, 46, -8.6, 0.24) - 0.4) < 0.05, "the lane stays level under the terrace");
  const terminus = south.at(south.length - 4.3, -9.8);
  assert.equal(world.ground(...terminus, 0.39), null, "the enclosed loading area has a back wall");

  const hit = (id, edgeIndex, along, y) => {
    const outline = pointsOf(index.get(id).volumes[0].r[0]), e = edge(outline[edgeIndex], outline[(edgeIndex + 1) % outline.length]);
    const [x, z] = e.at(along, 3);
    return new THREE.Raycaster(new THREE.Vector3(x, y, z), new THREE.Vector3(-e.nx, 0, -e.nz), 0, 7)
      .intersectObject(scene.buildings.get(id).mesh, false)[0];
  };
  for (const [id, side, along, window] of [[ids[2], 1, 14.5, 3.6], ["VS", 3, 12.48, 4.3]]) {
    assert.ok(Math.abs(hit(id, side, along, 1.6).distance - 3) < 0.02);
    const high = hit(id, side, along, window);
    assert.ok(high.distance > 3.35, "clerestory panes sit behind the masonry face");
    assert.equal(high.face.materialIndex, SHAW_HALL_PARTS.indexOf("glass"));
  }
});

test("the teaching wings facing University Square have supported open bays below the ribbon facade", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { WING_PARTS } = await fixture.load("campus/campusArcades.js");
  const { createWalkWorld } = await fixture.load("campus/campusWalk.js");
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const { edge, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const material = new THREE.MeshBasicMaterial();
  const tile = { tileW: 8, tileH: 4, material };
  const fronts = [
    ["EF", edge([10.1, 133.4], [-30.2, 122.2])],
    ["FJ", edge([-27.4, 122.9], [-17.3, 85.1])]
  ];
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    model, index: new Map(fronts.map(([id]) => [id, index.get(id)])),
    lawn: pointsOf(model.areas.find(area => area.n === "University Square").r[0]),
    facades: { plainBrick: tile, gateBrick: tile, ribbon: tile }, roofs: { campus: material },
    details: { arcade: Object.fromEntries(WING_PARTS.map(key => [key, material])) },
    landmark: { metal: material, concrete: material, podiumPaving: material },
    scene: new THREE.Scene(), disposables: []
  });
  t.after(() => { for (const geometry of scene.disposables) geometry.dispose(); material.dispose(); });
  scene.buildCampus();
  for (const [id, front] of fronts) {
    const mesh = scene.buildings.get(id).mesh;
    const walking = createWalkWorld([mesh], model);
    for (let depth = -1; depth >= -16; depth -= 0.25) {
      const [x, z] = front.at(front.length / 2, depth);
      assert.notEqual(walking.ground(x, z, 0.30), null, `${id} is traversable beneath the building`);
    }
    const [columnX, columnZ] = front.at(2, -1.25);
    assert.equal(walking.ground(columnX + front.nx * 0.4, columnZ + front.nz * 0.4, 0.30), null);
    const inward = new THREE.Vector3(-front.nx, 0, -front.nz);
    const up = new THREE.Vector3(0, 1, 0);
    const down = new THREE.Vector3(0, -1, 0);
    let openBays = 0, supports = 0, throughBays = 0;
    for (let a = 2; a < front.length - 2; a += 0.25) {
      const [x, z] = front.at(a, 2);
      const eye = new THREE.Vector3(x, 1.8, z);
      const ray = new THREE.Raycaster(eye, inward, 0, 4.5);
      if (ray.intersectObject(mesh, false).length) { supports++; continue; }
      openBays++;
      ray.far = 30;
      if (!ray.intersectObject(mesh, false).length) throughBays++;
      eye.addScaledVector(inward, 4);
      const ceiling = new THREE.Raycaster(eye, up, 0, 5).intersectObject(mesh, false)[0];
      assert.ok(ceiling, `${id} has a soffit over the open passage`);
      const floor = new THREE.Raycaster(eye, down, 0, 2).intersectObject(mesh, false)[0];
      assert.ok(floor && Math.abs(floor.point.y - 0.27) < 0.1, `${id} meets the level of the square`);
      const upper = new THREE.Raycaster(new THREE.Vector3(x, 7.3, z), inward, 0, 3);
      assert.ok(upper.intersectObject(mesh, false).length, `${id} keeps its upper facade`);
    }
    assert.ok(openBays > 2 * supports && supports > 0, `${id} has open bays separated by piers at eye level`);
    assert.ok(throughBays > 0, `${id} opens through to the courtyard beyond`);
  }
});

test("the podium corridors connect the teaching wings, both sides of BC, and the covered J–VA–S stair", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const { createWalkWorld } = await fixture.load("campus/campusWalk.js");
  const { LINK_PARTS, WING_PARTS, hasArcade } = await fixture.load("campus/campusArcades.js");
  const { CORE_LOBBY_PARTS } = await fixture.load("campus/campusCoreLobbies.js");
  const { SHAW_AMENITIES_PARTS } = await fixture.load("campus/campusShawAmenities.js");
  const { GATE_PARTS } = await fixture.load("campus/campusGates.js");
  const { Mesher, addCap, edge, inside, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const tile = { tileW: 6, tileH: 3, material };
  const surfaces = keys => Object.fromEntries(keys.map(key => [key, material]));
  const ids = [...index.keys()].filter(id => id === "VA" || hasArcade(id) || id.startsWith("core-"));
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    model, index: new Map(ids.map(id => [id, { ...index.get(id) }])),
    scene: new THREE.Scene(), disposables: [], collectWalkMeshes: true, walkMeshes: [],
    facades: { core: tile, gateBrick: tile, plainBrick: tile, ribbon: tile, zStone: tile, zGlass: tile },
    roofs: { campus: material }, landmark: { metal: material }, gateMaterials: () => surfaces(GATE_PARTS),
    details: { coreLobby: surfaces(CORE_LOBBY_PARTS), arcade: surfaces(WING_PARTS),
      coveredLinks: surfaces(LINK_PARTS), shawAmenities: surfaces(SHAW_AMENITIES_PARTS) }
  });
  t.after(() => { material.dispose(); for (const object of scene.disposables) object.dispose(); });
  const paving = new Mesher();
  for (const ring of model.campus) addCap(paving, [pointsOf(ring)], () => 0.24);
  scene.addMesh(paving.geometry(), material);
  scene.buildCampus();
  scene.buildGrounds();
  const world = createWalkWorld(scene.walkMeshes, model);
  function traverse(path, checkPoint) {
    let y = 0.30, highest = y;
    for (let i = 1; i < path.length; i++) {
      const e = edge(path[i - 1], path[i]), steps = Math.ceil(e.length / 0.10);
      for (let step = 0; step <= steps; step++) {
        const [x, z] = e.at(step / steps * e.length);
        const next = world.ground(x, z, y);
        assert.ok(next !== null && Math.abs(next - y) < 0.25, `broken route at ${x.toFixed(2)}, ${z.toFixed(2)}`);
        highest = Math.max(highest, next);
        y = next;
        if (step % 5 === 0 || step === steps) checkPoint?.(x, y, z);
      }
    }
    assert.ok(Math.abs(y - 0.30) < 0.1, "the path returns to the teaching podium");
    return highest;
  }
  const F = [-38.82, 129.56], C = [-53.17, 179.75], J = [-24.30, 75.38], B = [-101.35, 187.30];
  for (const path of [
    [[-84.49, 116.67], F, [13.24, 144.22], [-0.30, 194.33], C, F],
    [F, [-28.83, 92.33], J, [-30.28, 73.60], [-70.31, 61.70]],
    [B, [-94.12, 189.31], [-78.06, 180.23], [-61.15, 184.93], C],
    [B, [-105.90, 180.90], [-100.72, 177.93], [-98.98, 178.41], [-77.86, 166.64], [-58.59, 171.99], C],
    [[123.37, -5.14], [137.34, -57.81], [92.95, -70.10], [91.29, -70.57], [79.50, -72.29]]
  ]) assert.ok(traverse(path) < 0.41, "a cross-aisle does not climb onto a planter or a bench");

  // U Garden faces north at the short return by Core E and at CD, and west at DE.
  const angle = 15.53 * Math.PI / 180, u = Math.cos(angle), v = Math.sin(angle);
  const grid = (x, z) => [x * u - z * v, x * v + z * u];
  for (const [id, gx, gz] of [["EF", 39.6, 139.1], ["CD", 23.5, 190.8], ["DE", 55.7, 159.73], ["DE", 55.7, 162.77]]) {
    const [x, z] = grid(gx, gz), [dx, dz] = id === "DE" ? grid(1, 0) : grid(0, 1);
    const outside = [x - 2 * dx, z - 2 * dz], dining = [x + 1.5 * dx, z + 1.5 * dz];
    if (id === "EF") traverse([grid(32.25, 129.80), outside]);
    assert.ok(traverse([outside, dining, outside]) < 0.41, `${id} has a level entrance`);
    const inward = new THREE.Vector3(dx, 0, dz);
    const ray = new THREE.Raycaster(new THREE.Vector3(outside[0], 3.16, outside[1]), inward, 0, 2.2);
    const mesh = scene.buildings.get(id).mesh, sign = ray.intersectObject(mesh, false)[0]?.face;
    assert.equal(WING_PARTS[sign?.materialIndex], "gardenName", `${id} has a U Garden sign above the door`);
    assert.ok(sign.normal.dot(inward) < -0.99, `${id} sign faces the corridor`);
    for (const side of [-1, 1]) {
      ray.ray.origin.set(outside[0] + side * dz, 1.6, outside[1] - side * dx);
      const pane = ray.intersectObject(mesh, false)[0];
      assert.equal(WING_PARTS[pane?.face.materialIndex], "clearPane", `${id} keeps a glazed leaf on either side`);
      assert.equal(world.ground(pane.point.x, pane.point.z, 0.30), null, `${id} glass blocks walking`);
    }
  }
  assert.equal(world.ground(...grid(55.7, 161.25), 0.30), null, "a central pier separates the two DE entrances");

  // Covered walkway, OSM way 223305777. Include the turns at both stair landings.
  const link = [J, [-30.28, 73.60], [-28.66, 67], [-25.76, 59.15], [-24.06, 52.66],
    [-20.41, 39.39], [-12.15, 9.70], [-10.75, 4.53], [-9.15, -1.40], [0.71, -36.50],
    [2.75, -44.07], [14.48, -40.86], [29.71, -36.69], [31.43, -42.90], [32.55, -46.91]];
  const up = new THREE.Vector3(0, 1, 0);
  const checkCover = (x, y, z) => {
    const roof = new THREE.Raycaster(new THREE.Vector3(x, y + 1.8, z), up, 0.45, 2.25);
    assert.ok(roof.intersectObjects(scene.walkMeshes, false).length, `uncovered walk at ${x.toFixed(2)}, ${z.toFixed(2)}`);
  };
  assert.ok(Math.abs(traverse(link, checkCover) - 4.68) < 0.1);
  assert.ok(Math.abs(traverse([...link].reverse()) - 4.68) < 0.1);
  const court = [-57.7, 103.9];
  for (const { p } of model.roads) {
    if (p[0] === p.at(-2) && p[1] === p.at(-1))
      assert.ok(!inside(court, pointsOf(p)), "the Bamboo Court perimeter is a plaza, not a road loop");
  }
});

test("elevated roads slope at most about 10% and meet the street at street level", () => {
  const ramps = model.roads.filter((road) => road.ys);
  assert.ok(ramps.length > 10);
  for (const road of ramps) {
    assert.equal(road.ys.length * 2, road.p.length);
    for (let i = 1; i < road.ys.length; i++) {
      const run = Math.hypot(road.p[2 * i] - road.p[2 * i - 2], road.p[2 * i + 1] - road.p[2 * i - 1]);
      assert.ok(Math.abs(road.ys[i] - road.ys[i - 1]) <= run * 0.105 + 0.15, `grade too steep on a ${road.y} m deck`);
    }
    assert.ok(Math.min(...road.ys) >= 0.55);
  }
});

test("University Square is the named lawn by the library, under its two surveyed 15 m trees", () => {
  const pairs = (flat, size = 2) => flat.reduce((out, v, i) => (i % size ? out : [...out, flat.slice(i, i + size)]), []);
  const square = model.areas.find((area) => area.n === "University Square");
  assert.ok(square, "the lawn keeps its name");
  assert.equal(square.t, "grass");
  const ring = pairs(square.r[0]);
  const within = ([x, z]) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, z1] = ring[i], [x2, z2] = ring[j];
      if ((z1 > z) !== (z2 > z) && x < ((x2 - x1) * (z - z1)) / (z2 - z1) + x1) hit = !hit;
    }
    return hit;
  };
  const onLawn = pairs(model.tall || [], 3).filter(([x, z]) => within([x, z]));
  assert.equal(onLawn.length, 2);
  for (const [x, z, height] of onLawn) {
    assert.equal(height, 15);
    assert.ok(!pairs(model.trees).some(([tx, tz]) => Math.hypot(tx - x, tz - z) < 0.5), "a tall tree is not drawn twice");
  }
  const north = Math.min(...ring.map(([, z]) => z)), east = Math.max(...ring.map(([x]) => x));
  assert.ok(index.get("M").maxZ < north + 10, "Li Ka Shing Tower stands at the lawn's north end");
  assert.ok(pairs(index.get("L").volumes[0].r[0]).some(([x, z]) => Math.abs(x - east) < 12 && z > north), "the library's west front faces it");
});

test("the lawn trees have distinct crowns and lightweight picking geometry", async t => {
  const { fixture } = await campusFixture(t);
  const { squareTreeGeometry } = await fixture.load("campus/campusSquareTrees.js");
  const canopySizes = [true, false].map(west => {
    let seed = west ? 137 : 881;
    const { wood, leaves, cores } = squareTreeGeometry(west, () => (seed = seed * 16807 % 2147483647) / 2147483647);
    for (const geometry of [wood, leaves, cores]) {
      t.after(() => geometry.dispose());
      assert.ok(geometry.attributes.position.array.every(Number.isFinite));
      assert.ok(geometry.attributes.normal.array.every(Number.isFinite));
    }
    const visibleIndexCount = wood.index.count + leaves.index.count;
    assert.ok(cores.index.count < visibleIndexCount / 4, "the tree picking proxy stays cheaper than the visible trunk and crown");
    return leaves.index.count;
  });
  assert.ok(canopySizes[0] < canopySizes[1], "the eastern tree has the denser crown");
});

test("shared street trees have valid leaf UVs and stay outside the library and DE walls", async t => {
  const { fixture } = await campusFixture(t);
  const { streetTreeGeometry, palmGeometry } = await fixture.load("campus/campusFoliage.js");
  const { buildBusShelter } = await fixture.load("campus/campusStreet.js");
  const { inside, pointsOf } = await fixture.load("campus/campusGeometry.js");
  let seed = 17;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const check = geometry => {
    t.after(() => geometry.dispose());
    for (const attribute of Object.values(geometry.attributes)) assert.ok(attribute.array.every(Number.isFinite));
    assert.ok(geometry.index.array.every(i => i < geometry.attributes.position.count));
    assert.ok(geometry.attributes.uv.array.every(v => v >= 0 && v <= 1));
  };
  check(palmGeometry(rnd));
  for (const variant of [0, 1, 2, 3]) {
    const { wood, leaves } = streetTreeGeometry(variant, rnd);
    check(wood);
    check(leaves);
    if (variant < 3) assert.ok(wood.index.count + leaves.index.count <= 400 * 3, "common trees stay below 400 triangles");
  }
  const street = buildBusShelter({ tileW: 5, tileH: 3 });
  t.after(() => street.geometry.dispose());
  for (const id of ["DE", "core-D", "core-E", "L"]) {
    const ring = pointsOf(index.get(id).volumes[0].r[0]);
    for (const p of [...street.trees, ...street.palms]) assert.ok(!inside(p, ring), `tree at ${p} overlaps ${id}`);
  }
});

test("room codes map to PolyU blocks without matching course codes or meeting links", () => {
  assert.deepEqual(parseRoom("Y302"), { block: "Y", code: "Y302" });
  assert.deepEqual(parseRoom("Lecture, PQ-703"), { block: "PQ", code: "PQ703" });
  assert.equal(parseRoom("AI101 案例工作坊"), null);
  assert.equal(parseRoom("Zoom 线上"), null);
  assert.equal(parseRoom("COMP5241"), null);
  assert.deepEqual(blockIds("P", index), ["P", "core-P"]);
});

test("the next campus class skips online sessions and classes that already ended", () => {
  const now = new Date("2026-12-02T13:00:00Z"); // 21:00 HKT
  const events = [
    { date: "2026-12-02", time: "09:00", end: "10:00", title: "Earlier", place: "M1603" },
    { date: "2026-12-03", time: "08:00", title: "Online", place: "Zoom" },
    { date: "2026-12-03", time: "09:30", title: "Cloud Computing", place: "Y302" }
  ];
  const next = nextCampusClass(events, index, now);
  assert.equal(next.event.title, "Cloud Computing");
  assert.deepEqual(next.ids, ["Y"]);
  assert.equal(nextCampusClass([], index, now), null);

  const personal = [
    { date: "2026-12-03", time: "14:00", end: "16:00", title: "Done Lab PQ703", done: true },
    { date: "2026-12-03", time: "18:30", end: "21:20", title: "GS503 人工智能导论", note: "教室 PQ703" }
  ];
  const fromSchedule = nextCampusClass(personal, index, now);
  assert.equal(fromSchedule.event.title, "GS503 人工智能导论");
  assert.equal(fromSchedule.room.code, "PQ703");
  assert.deepEqual(fromSchedule.ids, ["PQ"]);
});

test("every named building donor card maps to real campus model volumes and bilingual text", () => {
  assert.ok(DONOR_CARDS.length >= 24);
  for (const card of DONOR_CARDS) {
    assert.ok(card.building[0] && card.building[1], card.id);
    assert.ok(card.donor[0] && card.donor[1], card.id);
    assert.ok(card.story.length >= 1 && card.storyEn.length >= 1, card.id);
    for (const id of card.ids) {
      assert.ok(index.has(id), `${card.id} -> ${id}`);
      assert.equal(donorForBuilding(id), card);
    }
    assert.ok(frame(card.ids, index).radius > 4, card.id);
  }
});

test("the street side of the library has recessed windows, a glazed reading floor and a clear roofline", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { buildLibrary, LIBRARY_PARTS } = await fixture.load("campus/campusSquare.js");
  const { edge, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const lawn = pointsOf(model.areas.find(area => area.n === "University Square").r[0]);
  const tile = { tileW: 8, tileH: 4 };
  const geometry = buildLibrary(index.get("L"), { gateBrick: tile, ribbon: tile, mDrum: tile }, lawn);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, LIBRARY_PARTS.map(() => material));
  t.after(() => { geometry.dispose(); material.dispose(); });
  const facade = edge([24.7, 146.5], [74.6, 118.7]);
  const inward = new THREE.Vector3(-facade.nx, 0, -facade.nz);
  const first = (along, y) => {
    const [x, z] = facade.at(along, 1);
    const hit = new THREE.Raycaster(new THREE.Vector3(x, y, z), inward, 0, 8).intersectObject(mesh)[0];
    assert.ok(hit, `closed elevation at ${along}, ${y}`);
    return { name: LIBRARY_PARTS[hit.face.materialIndex], distance: hit.distance };
  };
  const pier = first(2.05, 10.7), slot = first(3.16, 10.7), sill = first(3.16, 8.82), lobby = first(2.05, 4.47);
  assert.equal(pier.name, "streetBrick");
  assert.equal(slot.name, "slot");
  assert.equal(sill.name, "white");
  assert.ok(pier.distance < sill.distance && sill.distance < slot.distance, "sills project inside each window reveal");
  assert.equal(lobby.name, "glass");
  assert.ok(lobby.distance > pier.distance + 1, "the glass wall is set back behind the planter");
  assert.equal(first(2.05, 3.6).name, "hedge");
  assert.equal(first(2.05, 18.1).name, "readingGlass");

  assert.ok(geometry.groups.some(g => LIBRARY_PARTS[g.materialIndex] === "roofSign" && g.count), "the side sign stays");
  const positions = geometry.attributes.position, roof = index.get("L").height;
  for (let i = 0; i < positions.count; i++) {
    if (positions.getY(i) <= roof + 0.05) continue;
    const along = facade.along([positions.getX(i), positions.getZ(i)]);
    assert.ok(along > facade.length - 2, "no flagpoles, bases or fabric above the street frontage");
  }
});

test("the street facades keep five DE window bands, two at S, and the lettering curved around Core D", async t => {
  const { fixture } = await campusFixture(t);
  const { buildWing } = await fixture.load("campus/campusLandmarks.js");
  const { WING_PARTS } = await fixture.load("campus/campusArcades.js");
  const { CORE_LOBBY_PARTS, buildCoreLobby } = await fixture.load("campus/campusCoreLobbies.js");
  const tile = { tileW: 5, tileH: 3 };
  const tiles = { core: tile, gateBrick: tile, plainBrick: tile, ribbon: tile };
  function vertices(geometry, parts, key) {
    t.after(() => geometry.dispose());
    const group = geometry.groups.find(g => parts[g.materialIndex] === key);
    assert.ok(group?.count, key);
    const p = geometry.attributes.position;
    return Array.from({ length: group.count }, (_, n) => {
      const i = group.start + n;
      return [p.getX(i), p.getY(i), p.getZ(i)];
    });
  }
  for (const [id, bands] of [["DE", 5], ["S", 2]]) {
    const panes = vertices(buildWing(index.get(id), tiles), WING_PARTS, "panes");
    assert.equal(new Set(panes.map(([, y]) => y)).size, bands * 2, id);
  }
  const drum = index.get("core-D");
  const sign = vertices(buildCoreLobby(drum, tiles), CORE_LOBBY_PARTS, "university");
  const cx = (drum.minX + drum.maxX) / 2, cz = (drum.minZ + drum.maxZ) / 2;
  const radii = sign.map(([x, , z]) => Math.hypot(x - cx, z - cz));
  assert.ok(Math.max(...radii) - Math.min(...radii) < 0.25, "lettering follows the drum");
  const angles = sign.map(([x, , z]) => Math.atan2(z - cz, x - cx));
  assert.ok(Math.max(...angles) - Math.min(...angles) > 0.9, "sign wraps over 50 degrees");
});

test("Jockey Club Auditorium steps and Global Student Hub arcades stay walkable around the planted seats", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { CampusScene } = await fixture.load("campus/campusScene.js");
  const { HUB_ID, JCA_ID } = await fixture.load("campus/campusCourtyard.js");
  const { WING_PARTS } = await fixture.load("campus/campusArcades.js");
  const { Mesher, addCap, edge, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const { createWalkWorld } = await fixture.load("campus/campusWalk.js");
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const tile = { tileW: 6, tileH: 3, material };
  const ids = [JCA_ID, HUB_ID, "QT", "QR", "ST"];
  const scene = Object.assign(Object.create(CampusScene.prototype), {
    model, index: new Map(ids.map(id => [id, { ...index.get(id) }])),
    scene: new THREE.Scene(), disposables: [], collectWalkMeshes: true, walkMeshes: [],
    facades: { gateBrick: tile, plainBrick: tile, ribbon: tile }, roofs: { campus: material }, landmark: { metal: material },
    details: { courtyard: material, arcade: Object.fromEntries(WING_PARTS.map(key => [key, material])) }
  });
  t.after(() => { material.dispose(); for (const geometry of scene.disposables) geometry.dispose(); });
  const paving = new Mesher();
  for (const ring of model.campus) addCap(paving, [pointsOf(ring)], () => 0.24);
  scene.addMesh(paving.geometry(), material);
  scene.buildCampus();
  for (const { geometry } of scene.walkMeshes) {
    for (const attribute of Object.values(geometry.attributes)) assert.ok(attribute.array.every(Number.isFinite));
  }

  const angle = 15.53 * Math.PI / 180, u = Math.cos(angle), v = Math.sin(angle);
  const grid = (x, z) => [x * u - z * v, x * v + z * u];
  function frontage(id, x, z, y, towards) {
    const [a, b] = grid(x, z), [dx, dz] = grid(...towards);
    const ray = new THREE.Raycaster(new THREE.Vector3(a, y, b), new THREE.Vector3(dx, 0, dz), 0, 20);
    const hit = ray.intersectObject(scene.buildings.get(id).mesh)[0];
    assert.ok(hit, `missing frontage at ${id} (${x}, ${z})`);
    return hit.distance;
  }
  assert.ok(frontage(JCA_ID, 89.6, -60, 4.4, [0, -1]) + 1 < frontage(JCA_ID, 81, -60, 4.4, [0, -1]),
    "the bronze fascia bows into the court");
  assert.ok(frontage(HUB_ID, 151, -91.6, 8.8, [-1, 0]) + 1 < frontage(HUB_ID, 151, -86.6, 8.8, [-1, 0]),
    "the silver canopy rounds the street corner");

  const world = createWalkWorld(scene.walkMeshes, model);
  function walk(path) {
    let y = 0.30, rises = 0;
    for (let i = 1; i < path.length; i++) {
      const e = edge(grid(...path[i - 1]), grid(...path[i])), steps = Math.ceil(e.length / 0.08);
      for (let j = 0; j <= steps; j++) {
        const [x, z] = e.at(e.length * j / steps), next = world.ground(x, z, y);
        assert.notEqual(next, null, `blocked at ${x.toFixed(2)}, ${z.toFixed(2)}`);
        if (next - y > 0.10) rises++;
        y = next;
      }
    }
    assert.ok(Math.abs(y - 0.30) < 0.1, "back on the podium");
    return rises;
  }
  assert.equal(walk([[54.5, -57.3], [89.6, -60], [89.6, -68.2], [89.6, -57.3], [116, -57.3]]), 3);
  assert.equal(walk([[117, -51], [116.9, -90], [80, -92]]), 0);
  assert.equal(walk([[151, -91], [144, -91], [144, -70], [131, -70]]), 0);
  for (const seat of [[74.7, -69.42], [104.18, -69.12]])
    assert.equal(world.ground(...grid(...seat), 0.34), null, "the planted bench blocks walking");
});

test("the Innovation Tower garden steps join the VA–S link, both terrace paths and the glazed entrance", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { buildInnovationTower } = await fixture.load("campus/campusLandmarks.js");
  const { buildGreenRoof } = await fixture.load("campus/campusGates.js");
  const { buildCoveredLinks } = await fixture.load("campus/campusArcades.js");
  const { Mesher, addCap, edge, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const { createWalkWorld } = await fixture.load("campus/campusWalk.js");
  const tower = index.get("V"), podium = tower.volumes.find(v => v.h < 40 && !v.skillion);
  const tile = { tileW: 5, tileH: 3 };
  const { geometry, trees } = buildGreenRoof(pointsOf(podium.r[0]), podium.h);
  const ground = new Mesher();
  for (const ring of model.campus) addCap(ground, [pointsOf(ring)], () => 0.24);
  const shapes = [ground.geometry(), buildInnovationTower(tower, { plainBrick: tile, vGlass: tile }),
    buildCoveredLinks({ gateBrick: tile }), geometry];
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const meshes = shapes.map(shape => new THREE.Mesh(shape, material));
  t.after(() => { for (const mesh of meshes) mesh.geometry.dispose(); material.dispose(); });
  for (const shape of shapes) for (const attribute of Object.values(shape.attributes)) assert.ok(attribute.array.every(Number.isFinite));
  for (const [x, z, scale, base] of trees) {
    const tree = new THREE.Mesh(new THREE.CylinderGeometry(0.22 * scale, 0.32 * scale, 3, 6), material);
    tree.position.set(x, base + 1.8, z);
    meshes.push(tree);
  }
  const world = createWalkWorld(meshes, model);
  const fork = [-5.3, -55.8], west = [-41, -75.3];
  const door = [-18.5, -80.8], floor = podium.h + 0.16;
  const approach = [[-19, -65.7], [-21, -73.4], [-18.5, -78.5], door];
  const path = [[21, -39], [20.6, -42.3], [16.7, -44], [15.2, -46.9], fork,
    [-12.3, -60.6], ...approach, [-18.5, -87], ...approach.slice().reverse(), [-32.7, -72.8], west,
    [-52.5, -86.9], [-60.2, -94.7], [-52.5, -86.9], [-48.5, -91], [-32.7, -83], [-26.8, -85.1],
    [-32.7, -83], [-48.5, -91], [-52.5, -86.9], west, [-35.8, -70], [-21.6, -60], fork,
    [15.2, -46.9], [16.7, -44], [20.6, -42.3], [21, -39]];
  let y = 0.33, peak = y;
  for (let i = 1; i < path.length; i++) {
    const e = edge(path[i - 1], path[i]), n = Math.ceil(e.length / 0.085);
    for (let j = 0; j <= n; j++) {
      const [x, z] = e.at(e.length * j / n), next = world.ground(x, z, y);
      assert.ok(next !== null && Math.abs(next - y) < 0.23, `broken route at ${x.toFixed(2)}, ${z.toFixed(2)} from ${y}`);
      y = next;
      peak = Math.max(y, peak);
    }
  }
  assert.ok(Math.abs(y - 0.33) < 0.04);
  assert.ok(Math.abs(peak - podium.h) < 0.2);

  // The landing is flush across the opening, with fixed glass on either side.
  for (const dx of [-0.8, 0, 0.8]) {
    const threshold = world.ground(door[0] + dx, door[1], floor);
    assert.ok(threshold !== null && Math.abs(threshold - floor) < 0.04, `blocked threshold at offset ${dx}`);
  }
  for (const dx of [-2, 2]) {
    assert.equal(world.ground(door[0] + dx, door[1], floor), null, `walked through side glazing at offset ${dx}`);
  }

  // Looking up from the last flight, the planting must leave the doorway in sight.
  const eye = new THREE.Vector3(-2.73, 9.28, -52.93);
  const sight = new THREE.Vector3(door[0], floor + 1.45, door[1]).sub(eye);
  const ray = new THREE.Raycaster(eye, sight.clone().normalize(), 0, sight.length());
  const [obstruction] = ray.intersectObjects(meshes, false);
  assert.ok(!obstruction, `entrance hidden from the stairs at ${obstruction?.point.toArray()}`);
});

test("sky cover follows the tallest slab and keeps ground contacts separate from an elevated deck", async (t) => {
  const { fixture } = await campusFixture(t);
  const { Mesher } = await fixture.load("campus/campusGeometry.js");
  const { campusShadeMap } = await fixture.load("campus/campusDaylight.js");
  const shell = new Mesher();
  for (const y of [5, 4]) shell.quad([-2, y, -2], [2, y, -2], [2, y, 2], [-2, y, 2]);
  shell.quad([-1, 0, -1], [1, 0, -1], [1, 2, -1], [-1, 2, -1]);
  shell.quad([-1, 8, 1], [1, 8, 1], [1, 9, 1], [-1, 9, 1]);
  const geometry = shell.geometry(), map = campusShadeMap([{ geometry, castShadow: true }], [0, 0]);
  t.after(() => { map.dispose(); geometry.dispose(); });
  const { width, data } = map.image;
  function sample(x, z) {
    const pixel = (v) => Math.floor((0.5 + v / 512) * width);
    const start = (pixel(z) * width + pixel(x)) * 4;
    return Array.from(data.subarray(start, start + 4));
  }
  assert.deepEqual(sample(0, 0), [20, 255, 0, 0]);
  assert.deepEqual(sample(0, -1), [20, 255, 255, 0]);
  assert.deepEqual(sample(0, 1), [20, 255, 0, 255]);
  assert.deepEqual(sample(0, 3), [0, 0, 0, 0]);
});

test("walk and fast walk preserve analogue input and jump height across frame rates", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { jumpWalk, walkInput, stepWalk, WALK_EYE } = await fixture.load("campus/campusWalk.js");
  const world = { ground: () => 0 };
  const view = { eye: new THREE.Vector3(0, WALK_EYE, 0), yaw: 0, input: walkInput({ forward: 1 }) };
  for (let i = 0; i < 10; i++) stepWalk(view, 0.1, world);
  assert.ok(Math.abs(view.eye.z + 2.5) < 1e-6);
  view.input = walkInput({ right: 1, forward: 1, fast: true });
  const start = view.eye.clone();
  for (let i = 0; i < 10; i++) stepWalk(view, 0.1, world);
  assert.ok(Math.abs(view.eye.distanceTo(start) - 4.5) < 1e-6, "diagonals do not add extra speed");
  view.input = walkInput({ right: 0.5, fast: true });
  const x = view.eye.x;
  stepWalk(view, 0.1, world);
  assert.ok(Math.abs(view.eye.x - x - 0.225) < 1e-6);
  view.input = walkInput();
  const takeoff = view.eye.clone();
  for (const hz of [10, 30, 60, 120]) {
    assert.ok(jumpWalk(view, world));
    let peak = 0, frames = 0;
    while (view.jump && frames < hz) {
      assert.equal(jumpWalk(view, world), false, "holding or tapping jump cannot give an airborne boost");
      assert.ok(stepWalk(view, 1 / hz, world), "a stationary jump keeps rendering");
      peak = Math.max(peak, view.eye.y - WALK_EYE);
      frames++;
    }
    assert.ok(Math.abs(peak - 0.65) < 0.01, `peak at ${hz} Hz`);
    assert.ok(frames / hz >= 0.72 && frames / hz < 0.73 + 1 / hz);
    assert.ok(view.eye.equals(takeoff));
    assert.equal(stepWalk(view, 1 / hz, world), false);
  }
});

test("moving jumps clear a bench, land on a raised surface and respect walls, headroom and campus boundaries", async t => {
  const { fixture, THREE } = await campusFixture(t);
  const { createWalkWorld, jumpWalk, walkInput, stepWalk, WALK_EYE } = await fixture.load("campus/campusWalk.js");
  const material = new THREE.MeshBasicMaterial();
  t.after(() => material.dispose());
  function solid(x, z, width, depth, bottom, top) {
    const geometry = new THREE.BoxGeometry(width, top - bottom, depth);
    t.after(() => geometry.dispose());
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, (bottom + top) / 2, z);
    return mesh;
  }
  const world = createWalkWorld([
    solid(0, 0, 24, 24, -0.2, 0),
    solid(1.6, -6, 0.5, 1, 0, 0.45),
    solid(3, -4, 3, 1, 0, 0.5),
    solid(1.6, -2, 0.02, 1, 0, 3),
    solid(0, 0, 2, 1, 1.99, 2.2),
    solid(0, 2, 2, 1, 1.8, 2)
  ], { campus: [[-8,-8,-8,8,8,8,8,-8]], areas: [{ t: "pool", r: [[1,4,1,5,2,5,2,4]] }] });
  function walker(x, z, right = 1) {
    return { eye: new THREE.Vector3(x, WALK_EYE, z), yaw: 0, input: walkInput({ right, fast: true }) };
  }
  function leap(view) {
    assert.ok(jumpWalk(view, world));
    let peak = 0;
    for (let frame = 0; frame < 10; frame++) {
      stepWalk(view, 0.1, world);
      peak = Math.max(peak, view.eye.y - WALK_EYE);
    }
    assert.equal(view.jump, null);
    return peak;
  }
  const bench = walker(0, -6);
  leap(bench);
  assert.ok(bench.eye.x > 3 && Math.abs(bench.eye.y - WALK_EYE) < 0.001);
  const platform = walker(0, -4);
  leap(platform);
  assert.ok(platform.eye.x > 3 && Math.abs(platform.eye.y - WALK_EYE - 0.5) < 0.001);
  leap(platform);
  assert.ok(platform.eye.x > 5 && Math.abs(platform.eye.y - WALK_EYE) < 0.001, "jumping down lands on the lower paving");
  const edge = walker(0, -6);
  assert.ok(jumpWalk(edge, world));
  for (let i = 0; i < 14; i++) stepWalk(edge, 0.02, world);
  assert.ok(edge.eye.x > 1.12 && edge.eye.x < 1.35, "the walker is over the front edge of the bench");
  edge.input = walkInput();
  for (let i = 0; i < 10; i++) stepWalk(edge, 0.1, world);
  assert.equal(edge.jump, null);
  assert.ok(edge.eye.x > 0.9 && edge.eye.x < 1.12, "a release above the edge lands on the last clear footing");
  const wall = walker(0, -2);
  leap(wall);
  assert.ok(wall.eye.x > 1 && wall.eye.x < 1.37, "even a thin wall blocks the fast walker");
  const ceiling = walker(0, 0, 0);
  assert.ok(leap(ceiling) < 1.99 - 1.78);
  assert.equal(jumpWalk(walker(0, 2), world), false, "no room to jump");
  const pool = walker(0, 4.5), boundary = walker(6, 6);
  leap(pool);
  leap(boundary);
  assert.ok(pool.eye.x < 1 && boundary.eye.x < 8);
});
