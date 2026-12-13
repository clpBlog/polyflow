import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

test("the sightseeing helicopter fits its landing footprint and animates both shafts independently", async t => {
  const dir = await mkdtemp(join(tmpdir(), "campus-heli-"));
  t.after(() => rm(dir, { recursive:true, force:true }));
  const vendor = join(dir, "node_modules", "three");
  await mkdir(vendor, { recursive:true });
  await writeFile(join(vendor,"package.json"), '{"type":"module","main":"index.js"}');
  await copyFile(new URL("../web/vendor/three.module.min.js", import.meta.url), join(vendor, "index.js"));
  await copyFile(new URL("../web/src/campus/campusHelicopterModel.js", import.meta.url), join(dir,"model.mjs"));
  const THREE = await import(pathToFileURL(join(vendor,"index.js")));
  const { createHelicopterModel, flightDisplayPoint } = await import(pathToFileURL(join(dir,"model.mjs")));
  const model = createHelicopterModel(), root = model.group;
  const main = root.getObjectByName("Main rotor"), tail = root.getObjectByName("Tail rotor");
  const bounds = new THREE.Box3().setFromObject(root, true);
  assert.ok(Math.abs(bounds.min.y) < .001, "the skid pads meet the lawn");
  assert.ok(bounds.max.y < 4 && bounds.min.z >= -5.1 && bounds.max.z <= 7.3);
  assert.ok(bounds.max.x > 4.95 && bounds.max.x < 5.1);
  let draws = 0, triangles = 0, disposed = 0;
  root.traverse(node => {
    if (!node.isMesh) return;
    draws++;
    triangles += node.geometry.index.count / 3;
    for (const a of Object.values(node.geometry.attributes)) assert.ok(a.array.every(Number.isFinite), node.name);
    for (const resource of [node.geometry, node.material]) resource.addEventListener("dispose", () => disposed++);
  });
  assert.ok(draws <= 10 && triangles < 20000, "airframe details share draw calls");
  const canopy = root.getObjectByName("Tinted canopy");
  assert.ok(canopy.material.transparent && !canopy.material.depthWrite);
  // The tail fan turns inside the fixed ring, clear of the lip and the upper fin.
  const fan = new THREE.Box3().setFromObject(tail, true);
  assert.ok(fan.min.z > tail.position.z - .497 && fan.max.z < tail.position.z + .497);
  assert.ok(fan.min.y > tail.position.y - .497 && fan.max.y < tail.position.y + .497);
  const doorPath = new THREE.Raycaster(new THREE.Vector3(-1.95,1.638,.24),new THREE.Vector3(1,0,0),0,1.45);
  const closed = canopy.geometry.attributes.position.array.slice();
  assert.ok(doorPath.intersectObject(canopy).length > 0);
  model.setDoor(1);
  assert.equal(doorPath.intersectObject(root,true).length,0, "open door clears the passenger entrance");
  model.setDoor(0);
  assert.deepEqual(canopy.geometry.attributes.position.array,closed, "the door returns with its glazing");
  const q = main.quaternion.clone(), r = tail.quaternion.clone();
  model.update(.01, 0, .01);
  assert.ok(main.quaternion.equals(q) && tail.quaternion.equals(r));
  model.update(.01, 1, .02);
  assert.ok(Math.abs(main.quaternion.angleTo(q) - .12*Math.PI) < 1e-6);
  assert.ok(Math.abs(tail.quaternion.angleTo(r) - .56*Math.PI) < 1e-6);
  for (const rotor of [main,tail]) assert.ok(rotor.getObjectByName("Blade trails").visible);
  model.update(.01, 0, .03);
  for (const rotor of [main,tail]) assert.ok(!rotor.getObjectByName("Blade trails").visible);
  const shell = root.getObjectByName("Airframe").geometry;
  assert.equal(root.getObjectByName("Cabin interior"),undefined,"close-up detail is lazy");
  model.setCabin(true);
  const cabin = root.getObjectByName("Cabin interior");
  assert.ok(cabin.visible && shell.drawRange.count < shell.index.count,"skip the parked interior");
  const grip = cabin.getObjectByName("Cyclic grip");
  assert.equal(grip.material,cabin.material);
  assert.ok((cabin.geometry.index.count+grip.geometry.index.count)/3 < 28000,"keep the cockpit and moving grip within the seated budget");
  for (const mesh of [cabin,grip]) {
    for (const a of Object.values(mesh.geometry.attributes)) assert.ok(a.array.every(Number.isFinite));
    const surface = mesh.geometry.getAttribute("finish");
    assert.equal(surface.count,mesh.geometry.getAttribute("position").count);
    assert.equal(surface.normalized,true);
    const hasFinish = fn => {
      for (let i=0;i<surface.count;i++) if (fn(surface.getX(i),surface.getY(i))) return true;
      return false;
    };
    assert.ok(hasFinish((rough,metal)=>rough<.4 && metal>.7),"satin metal");
    assert.ok(hasFinish((rough,metal)=>rough>.8 && metal<.05),"moulded rubber");
  }
  const shader = { uniforms:{}, vertexShader:"", fragmentShader:"" };
  cabin.material.onBeforeCompile(shader);
  const {cabinDay,cabinGrain} = shader.uniforms;
  let released = 0;
  cabinGrain.value.addEventListener("dispose",()=>released++);
  model.setCabin(true,true);
  assert.equal(cabinDay.value,0,"night lighting even when stationary");
  model.update(.02,1,.05,0,{night:false});
  assert.equal(cabinDay.value,1,"overcast daylight is independent of the visible sun");
  for (const resource of [cabin.geometry,grip.geometry,cabin.material]) resource.addEventListener("dispose", () => disposed++);
  model.setDoor(1);
  assert.equal(doorPath.intersectObject(root,true).length,0,"the new seat clears the open door");
  model.setDoor(0);
  const ray = new THREE.Raycaster();
  for (const roll of [-.2,0,.2]) {
    model.update(0,1,1,1,{pitch:-.14,roll});
    root.updateMatrixWorld(true);
    assert.equal(grip.rotation.z,roll);
    for (const seat of [-.42,.42]) {
      const eye = new THREE.Vector3(seat,1.813,-1.196);
      for (const x of [-.503,-.202,.202,.503]) {
        for (const u of [.06,.94]) for (const v of [.07,.93]) {
          const point = new THREE.Vector3(...flightDisplayPoint(x,u,v));
          ray.set(eye,point.clone().sub(eye).normalize());
          ray.far = eye.distanceTo(point)-.0001;
          assert.equal(ray.intersectObject(root,true).length,0,"the pilot's controls leave the displays in view");
        }
      }
    }
  }
  model.setCabin(false);
  assert.ok(!cabin.visible && shell.drawRange.count >= shell.index.count);
  model.setCabin(true);
  assert.equal(root.getObjectByName("Cabin interior"),cabin,"reuse the interior on camera changes");
  new THREE.Scene().add(root);
  model.dispose();
  assert.equal(root.parent, null);
  assert.equal(disposed, draws*2 + 3,"release the shared cabin material only once");
  assert.equal(released,1,"release the cabin grain texture with its material");
});
