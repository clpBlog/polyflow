import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { helicopterRoute, helicopterWalkWorld, manualFlight } from "../web/src/campus/campusHelicopterRoute.js";
import { indexBuildings } from "../web/src/campus/campusModel.js";
import { vueFixture } from "./vue-fixture.mjs";

const model = JSON.parse(await readFile(new URL("../web/assets/polyu-campus.json", import.meta.url), "utf8"));
const index = indexBuildings(model);
const scene = {
  index, lawnEye: { x: -10.26, y: 1.99, z: 117.312 }, lawnHeight: () => 0.34,
  centerOf(id) {
    const b = index.get(id);
    return [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2];
  }
};
const { start, end, sample, duration } = helicopterRoute(scene);
const idle = {forward:0, right:0, lift:0, turn:0};
const fly = (pilot, seconds, input={})=>pilot.step(seconds,{...idle,...input});

test("free flight responds to independent axes, holds position, and returns from off route",()=>{
  const pilot=manualFlight({model,index},start);
  assert.equal(fly(pilot,1).phase,"spool");
  const hover=fly(pilot,8);
  assert.equal(hover.phase,"manual");
  assert.ok(hover.y>40 && hover.y<43);
  const west=fly(pilot,1,{forward:1});
  assert.ok(west.x<start.x-15 && west.pitch<0 && Math.abs(west.z-start.z)<.01);
  const turn=fly(pilot,1,{turn:1,lift:1});
  assert.ok(turn.yaw<west.yaw-1 && turn.y>west.y+7 && turn.roll<0);
  const right=fly(pilot,1,{right:1});
  assert.ok(right.x>turn.x+10 && right.roll<0);
  const a=fly(pilot,3), b=fly(pilot,1);
  assert.ok(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<.001,"release the sticks to hover");
  pilot.returnHome();
  let frame=b;
  for (let i=0;i<400 && frame.phase!=="parked";i++) {
    const prev=frame;
    frame=fly(pilot,.1,{forward:1,lift:1});
    assert.ok(frame.y>=pilot.floor(frame.x,frame.z)-1e-6);
    assert.ok(Math.hypot(frame.x-prev.x,frame.y-prev.y,frame.z-prev.z)<7.3);
  }
  assert.equal(frame.phase,"parked");
  for (const key of ["x","y","z","yaw","rotorSpeed"]) assert.equal(frame[key],sample(0)[key]);
});

test("assisted climb can be interrupted, with descent to the lawn and buffered roofs",()=>{
  const pilot=manualFlight({model,index},start);
  fly(pilot,4);
  const interrupted=fly(pilot,.5,{lift:1});
  assert.ok(interrupted.y<35 && interrupted.phase==="manual");
  const stopped=fly(pilot,1.5,{forward:1});
  assert.ok(stopped.x>start.x-9 && stopped.limit==="roof","stop before the building west of the lawn");
  const high=fly(pilot,17,{lift:1});
  assert.ok(high.y<=160 && high.limit==="ceiling");
  const edge=fly(pilot,25,{forward:1});
  assert.equal(edge.limit,"edge");
  assert.ok(Math.hypot(edge.x-model.center[0],edge.z-model.center[1])<=model.radius*.86);
  const home=manualFlight({model,index},start);
  fly(home,6);
  const landed=fly(home,10,{lift:-1});
  assert.equal(landed.phase,"parked");
  assert.equal(landed.y,start.y);
});

test("the parked hull, skids, boom and tail block walkers without altering the campus terrain", () => {
  const turf = scene.lawnHeight("grass");
  const terrain = Object.freeze({ ground(x, z, previous, feet) {
    if (x < start.x - 10 || feet < previous) return null;
    return previous;
  } });
  const world = helicopterWalkWorld(terrain, start);
  const ground = (along, side, feet) => world.ground(start.x + along, start.z + side, turf, feet);
  for (const s of [-1, 1]) {
    for (const [along, side] of [[-3.35, .1], [-1.2, 1.31], [.24, 1.1], [3.8, .35], [5, 1.2], [6.3, .18]]) {
      assert.equal(ground(along, s * side), null);
      assert.equal(ground(along, s * side, turf + .65), null, "jumping cannot pass through the fuselage");
    }
    for (const [along, side] of [[-3.7, 0], [-3.24, 1.25], [.24, 1.5], [3.8, .72], [5, 1.63], [7.3, 0]]) {
      assert.equal(ground(along, s * side), turf);
    }
  }
  assert.equal(ground(-11, 0), null);
  assert.equal(ground(.24, 1.95, turf - .2), null, "forward the airborne ground probe");
  assert.equal(world.ground(start.x, start.z, 8), 8, "a separate upper floor is unaffected");
  assert.equal(terrain.ground(start.x, start.z, turf), turf);
});

test("a visitor can walk straight from the lawn to the door, jump and stop at the skids", async t => {
  const fixture = await vueFixture(t);
  const dir = join(fixture.root, "node_modules", "three");
  await mkdir(dir);
  await writeFile(join(dir, "package.json"), '{"type":"module","main":"index.js"}');
  await copyFile(new URL("../web/vendor/three.module.min.js", import.meta.url), join(dir, "index.js"));
  const THREE = await import(pathToFileURL(join(dir, "index.js")));
  const { Mesher, addCap, pointsOf } = await fixture.load("campus/campusGeometry.js");
  const { createWalkWorld, jumpWalk, stepWalk } = await fixture.load("campus/campusWalk.js");
  const lawn = model.areas.find(area => area.n === "University Square");
  const surface = new Mesher();
  addCap(surface, lawn.r.map(pointsOf), () => scene.lawnHeight("grass"));
  const turf = new THREE.Mesh(surface.geometry());
  t.after(() => { turf.geometry.dispose(); turf.material.dispose(); });
  const world = helicopterWalkWorld(createWalkWorld([turf], model), start);
  const door = { x: start.x + .24, z: start.z + 1.95 };
  const eye = new THREE.Vector3().copy(scene.lawnEye);
  const view = { eye, input: { forward: 1, right: 0 }, yaw: Math.atan2(door.x - eye.x, eye.z - door.z) };
  for (let frame = 0; frame < 480 && Math.hypot(door.x - eye.x, door.z - eye.z) > .03; frame++) {
    stepWalk(view, 1 / 60, world);
  }
  assert.ok(Math.hypot(door.x - eye.x, door.z - eye.z) < .03);
  assert.ok(jumpWalk(view, world));
  view.input.fast = true;
  view.yaw = 0;
  for (let frame = 0; frame < 90; frame++) stepWalk(view, 1 / 60, world);
  assert.equal(view.jump, null);
  assert.ok(Math.abs(eye.y - scene.lawnEye.y) < .001);
  assert.ok(eye.z > start.z + 1.41 && eye.z < start.z + 1.51);
});

test("the sightseeing flight spools on the lawn, hovers over Hotel ICON and lands at its starting pose", () => {
  assert.equal(helicopterRoute({ ...scene, index: new Map() }), null);
  assert.ok(Math.hypot(start.x + 1.886, start.z - 99.15) < 0.01);
  assert.ok(Math.hypot(end.x - 27.508, end.z - 391.038) < 0.01);
  assert.equal(end.y, index.get("hotel-icon").height + 12);
  const ready = sample(0), hover = sample(duration + 1), turning = sample(0, true, 1), parked = sample(duration, true);
  assert.equal(ready.rotorSpeed, 0);
  assert.ok(sample(1).rotorSpeed > 0 && sample(1).y === start.y);
  assert.equal(hover.phase, "hover");
  assert.ok(hover.y > end.y && hover.y < end.y + 0.15);
  assert.equal(parked.phase, "parked");
  for (const key of ["x", "y", "z", "yaw", "pitch", "roll", "rotorSpeed"]) {
    assert.ok(Math.abs(hover[key] - turning[key]) < 1e-7, key);
    assert.ok(Math.abs(ready[key] - parked[key]) < 1e-7, key);
  }
});

test("both legs keep the aircraft above nearby roofs without heading or position jumps", () => {
  const roofs = [...model.buildings, ...model.city].map(({ r, h }) => {
    const xs = r[0].filter((_, i) => i % 2 === 0), zs = r[0].filter((_, i) => i % 2);
    return { h, x0: Math.min(...xs) - 10, x1: Math.max(...xs) + 10, z0: Math.min(...zs) - 10, z1: Math.max(...zs) + 10 };
  });
  for (const returning of [false, true]) {
    let prev = sample(0, returning);
    for (let i = 1; i <= duration * 20; i++) {
      const next = sample(i / 20, returning);
      const { x, y, z, yaw } = next, dx = x - prev.x, dz = z - prev.z;
      assert.ok(Math.hypot(dx, y - prev.y, dz) < 1.6 && Math.abs(yaw - prev.yaw) < 0.09);
      assert.ok(next.progress >= prev.progress && next.progress <= 1);
      if (Math.hypot(dx, dz) > 0.01) {
        assert.ok(-dx * Math.sin(yaw) - dz * Math.cos(yaw) > 0.99 * Math.hypot(dx, dz), "nose follows flight");
      }
      for (const r of roofs) {
        if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) assert.ok(y >= r.h + 10);
      }
      prev = next;
    }
  }
});
