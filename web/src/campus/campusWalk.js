// Walk on the drawn campus surfaces. Each visited patch indexes the local triangles once;
// the camera can go under a slab, between columns, or up real treads without treating the
// surveyed building outline as a solid extrusion.
import * as THREE from "three";
import { clamp, inside, pointsOf } from "./campusGeometry.js";

export const WALK_EYE = 1.65;
const SPEED = 2.5, FAST_SPEED = 4.5, STEP_UP = 0.26, STEP_DOWN = 0.38, RADIUS = 0.23, HEAD = 1.78;
const GRAVITY = 9.81, JUMP_HEIGHT = 0.65, MAX_DROP = 1.65;
const PATCH = 12, LAYER = 4, MAX_PATCHES = 128;

export function walkInput(value = {}) {
  return {
    forward: Number.isFinite(value?.forward) ? clamp(value.forward, -1, 1) : 0,
    right: Number.isFinite(value?.right) ? clamp(value.right, -1, 1) : 0,
    fast: value?.fast === true
  };
}

function projectedHeight(face, x, z) {
  const { a, b, c } = face.tri;
  const u = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / face.area;
  const v = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / face.area;
  const w = 1 - u - v;
  return Math.min(u, v, w) >= -1e-6 ? u * a.y + v * b.y + w * c.y : -Infinity;
}

export function createWalkWorld(meshes, model) {
  const campus = model.campus.map(pointsOf);
  const water = (model.areas || []).filter(area => area.t === "pool" || area.t === "water" || area.t === "rail")
    .map(area => area.r.map(pointsOf));
  const sources = [], patches = new Map(), matrix = new THREE.Matrix4();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), normal = new THREE.Vector3();
  const body = new THREE.Box3();
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    if (!geometry?.attributes.position?.count) continue;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    mesh.updateWorldMatrix(true, false);
    const count = mesh.isInstancedMesh ? mesh.count : 1;
    for (let i = 0; i < count; i++) {
      if (mesh.isInstancedMesh) { mesh.getMatrixAt(i, matrix); matrix.premultiply(mesh.matrixWorld); }
      else matrix.copy(mesh.matrixWorld);
      sources.push({ geometry, matrix: matrix.clone(), bounds: geometry.boundingBox.clone().applyMatrix4(matrix),
        link: !!mesh.userData.walkLink });
    }
  }

  function patch(x, y, z) {
    const col = Math.floor(x / PATCH), row = Math.floor(z / PATCH), layer = Math.floor(y / LAYER);
    const key = col + "/" + row + "/" + layer;
    if (patches.has(key)) return patches.get(key);
    const minX = col * PATCH - RADIUS, maxX = (col + 1) * PATCH + RADIUS;
    const minZ = row * PATCH - RADIUS, maxZ = (row + 1) * PATCH + RADIUS;
    // Keep the whole jump in the takeoff layer, including the head at the apex.
    const bottom = layer * LAYER - MAX_DROP, top = (layer + 1) * LAYER + JUMP_HEIGHT + HEAD;
    const faces = [];
    for (const source of sources) {
      const { min, max } = source.bounds;
      if (max.x < minX || min.x > maxX || max.z < minZ || min.z > maxZ || max.y < bottom || min.y > top) continue;
      const { position } = source.geometry.attributes, indices = source.geometry.index;
      const count = indices?.count ?? position.count;
      for (let i = 0; i < count; i += 3) {
        a.fromBufferAttribute(position, indices ? indices.getX(i) : i).applyMatrix4(source.matrix);
        b.fromBufferAttribute(position, indices ? indices.getX(i + 1) : i + 1).applyMatrix4(source.matrix);
        c.fromBufferAttribute(position, indices ? indices.getX(i + 2) : i + 2).applyMatrix4(source.matrix);
        const x0 = Math.min(a.x, b.x, c.x), x1 = Math.max(a.x, b.x, c.x);
        const z0 = Math.min(a.z, b.z, c.z), z1 = Math.max(a.z, b.z, c.z);
        const y0 = Math.min(a.y, b.y, c.y), y1 = Math.max(a.y, b.y, c.y);
        if (x1 < minX || x0 > maxX || z1 < minZ || z0 > maxZ || y1 < bottom || y0 > top) continue;
        THREE.Triangle.getNormal(a, b, c, normal);
        const area = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
        faces.push({ tri: new THREE.Triangle(a.clone(), b.clone(), c.clone()), area, x0, x1, z0, z1, y0, y1,
          floor: normal.y >= 0.72 && Math.abs(area) > 1e-8, link: source.link });
      }
    }
    if (patches.size >= MAX_PATCHES) patches.delete(patches.keys().next().value);
    patches.set(key, faces);
    return faces;
  }

  // On foot, pick the next tread. In flight, find support below the actual feet,
  // bounded by the takeoff floor so a leap cannot carry us over a high ledge.
  function ground(x, z, previous, feet) {
    const faces = patch(x, previous, z);
    const low = previous - (feet === undefined ? STEP_DOWN : MAX_DROP);
    const high = feet === undefined ? previous + STEP_UP : feet + 0.001;
    let floor = -Infinity, link = false;
    for (const face of faces) {
      if (!face.floor || x < face.x0 || x > face.x1 || z < face.z0 || z > face.z1 ||
        face.y0 > high || face.y1 < low) continue;
      const height = projectedHeight(face, x, z);
      if (height < low || height > high) continue;
      if (height > floor + 0.001) { floor = height; link = face.link; }
      else if (face.link && Math.abs(floor - height) < 0.001) link = true;
    }
    if (!Number.isFinite(floor)) return null;
    const point = [x, z];
    if (!link && !campus.some(ring => inside(point, ring))) return null;
    if (!link && floor < 1 && water.some(rings => inside(point, rings[0]) && !rings.slice(1).some(hole => inside(point, hole)))) return null;
    const base = feet ?? floor;
    body.min.set(x - RADIUS, Math.max(floor + STEP_UP, base) + 0.005, z - RADIUS);
    body.max.set(x + RADIUS, base + HEAD, z + RADIUS);
    for (const f of faces) {
      if (f.x1 < body.min.x || f.x0 > body.max.x || f.z1 < body.min.z || f.z0 > body.max.z ||
        f.y1 < body.min.y || f.y0 > body.max.y) continue;
      if (body.intersectsTriangle(f.tri)) return null;
    }
    return floor;
  }

  return { ground };
}

export function jumpWalk(view, world) {
  if (!view || view.jump) return false;
  const { x, y, z } = view.eye;
  const floor = world.ground(x, z, y - WALK_EYE);
  if (floor === null || world.ground(x, z, floor, floor + 0.04) === null) return false;
  view.jump = { floor, below: floor, velocity: Math.sqrt(2 * GRAVITY * JUMP_HEIGHT), landing: { x, z, floor } };
  view.blockedSeconds = 0;
  return true;
}

function advanceJump({ eye, jump }, dt, world) {
  const feet = eye.y - WALK_EYE;
  let next = Math.max(jump.below, feet + (jump.velocity - GRAVITY * dt / 2) * dt);
  jump.velocity -= GRAVITY * dt;
  if (world.ground(eye.x, eye.z, jump.floor, next) === null) {
    if (next > feet) {
      // Head contact with a low ceiling ends the upward part of the arc.
      jump.velocity = 0;
      return false;
    }
    // While clearing a bench edge, the body may straddle it without a legal
    // standing position. Settle on the last clear side rather than clipping it.
    eye.x = jump.landing.x;
    eye.z = jump.landing.z;
    jump.below = jump.landing.floor;
    next = Math.max(next, jump.below);
  }
  eye.y = next + WALK_EYE;
  return next <= jump.below;
}

export function stepWalk(view, dt, world) {
  const { eye, input, yaw } = view;
  const length = Math.hypot(input.forward, input.right);
  if (!length && !view.jump) { view.blockedSeconds = 0; return false; }
  if (!(dt > 0)) return false;
  const oldX = eye.x, oldZ = eye.z;
  const elapsed = Math.min(0.1, dt);
  const distance = (input.fast ? FAST_SPEED : SPEED) * elapsed / Math.max(1, length);
  const dx = (Math.sin(yaw) * input.forward + Math.cos(yaw) * input.right) * distance;
  const dz = (-Math.cos(yaw) * input.forward + Math.sin(yaw) * input.right) * distance;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.12), view.jump ? Math.ceil(elapsed * 50) : 0);
  const attempt = (x, z) => {
    const jump = view.jump, feet = eye.y - WALK_EYE;
    const floor = jump ? world.ground(x, z, jump.floor, feet) : world.ground(x, z, feet);
    if (floor === null) return false;
    if (jump) {
      // The standing probe can find a stair just above the airborne feet. Wait
      // for clearance instead of letting the camera descend through that tread.
      const standing = world.ground(x, z, floor);
      if (standing !== null && standing > feet + 0.001) return false;
      jump.below = floor;
      if (standing !== null) Object.assign(jump.landing, { x, z, floor: standing });
    }
    eye.set(x, jump ? eye.y : floor + WALK_EYE, z);
    return true;
  };
  for (let i = 0; i < steps; i++) {
    if (view.jump && advanceJump(view, elapsed / steps, world)) view.jump = null;
    if (!length) continue;
    if (attempt(eye.x + dx / steps, eye.z + dz / steps)) continue;
    // Slide along a wall when a diagonal step runs into it.
    if (dx && dz) {
      attempt(eye.x + dx / steps, eye.z);
      attempt(eye.x, eye.z + dz / steps);
    }
  }
  const stalled = Math.hypot(eye.x - oldX, eye.z - oldZ) < 0.1 * Math.hypot(dx, dz);
  view.blockedSeconds = stalled ? (view.blockedSeconds || 0) + elapsed : 0;
  return true;
}
