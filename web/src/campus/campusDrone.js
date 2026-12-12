// A parked sightseeing quadcopter and the motion constraints for its virtual campus camera.
import * as THREE from "three";
import { DEG, Mesher, beam, clamp, inside, mergeMeshers, pointsOf } from "./campusGeometry.js";

export const DRONE_ID = "campus-drone";
const CLEARANCE = 0.62;
const AIRSPEED = 14, CLIMB = 8, TURN = 72 * DEG;
const axes = ["forward", "right", "lift", "turn"];

export function droneInput(value = {}) {
  return Object.fromEntries(axes.map(axis => [axis, Number.isFinite(value?.[axis]) ? clamp(value[axis], -1, 1) : 0]));
}

/** Single grouped mesh: porcelain-white shell, dark gimbal, four open rotors and landing skids. */
export function buildDroneGeometry() {
  const parts = Array.from({ length: 7 }, () => new Mesher());
  const [shell, graphite, silver, rubber, red, green, lens] = parts;
  function add(part, geometry, x, y, z, sx = 1, sy = 1, sz = 1, rotationX = 0) {
    geometry.scale(sx, sy, sz).rotateX(rotationX).translate(x, y, z);
    const { position, normal } = geometry.attributes, indices = geometry.index;
    const count = indices?.count ?? position.count;
    for (let i = 0; i < count; i++) {
      const k = indices ? indices.getX(i) : i;
      part.position.push(position.getX(k), position.getY(k), position.getZ(k));
      part.normal.push(normal.getX(k), normal.getY(k), normal.getZ(k));
      part.uv.push(0, 0);
    }
    geometry.dispose();
  }
  const ellipsoid = (part, x, y, z, sx, sy, sz) =>
    add(part, new THREE.SphereGeometry(1, 24, 14), x, y, z, sx, sy, sz);
  const cylinder = (part, x, y, z, top, bottom, height, pitch = 0) =>
    add(part, new THREE.CylinderGeometry(top, bottom, height, 18), x, y, z, 1, 1, 1, pitch);

  ellipsoid(graphite, 0, 0.27, -0.02, 0.203, 0.10, 0.33);
  ellipsoid(shell, 0, 0.317, -0.02, 0.201, 0.09, 0.33);
  beam(red, [-0.075, 0.397, -0.10], [-0.065, 0.397, 0.06], 0.018);
  beam(red, [-0.043, 0.402, -0.10], [-0.033, 0.402, 0.06], 0.018);
  for (const s of [-1, 1]) {
    beam(silver, [s * 0.105, 0.24, 0.20], [s * 0.105, 0.18, 0.22], 0.035);
    for (const t of [-1, 1]) {
      const x = s * 0.42, z = t * 0.31;
      beam(graphite, [s * 0.135, 0.285, t * 0.15], [x, 0.325, z], 0.067);
      beam(shell, [s * 0.145, 0.316, t * 0.16], [x, 0.355, z], 0.048);
      beam(rubber, [s * 0.145, 0.225, t * 0.15], [s * 0.205, 0.026, t * 0.23], 0.032);
      cylinder(graphite, x, 0.335, z, 0.061, 0.05, 0.088);
      cylinder(silver, x, 0.375, z, 0.059, 0.06, 0.026);
      ellipsoid(s > 0 ? green : red, x + s * 0.047, 0.337, z + t * 0.017, 0.031, 0.023, 0.031);
      const angle = (s === t ? 22 : -26) * DEG;
      const at = (along, side, height) => [x + along * Math.cos(angle) - side * Math.sin(angle), height, z + along * Math.sin(angle) + side * Math.cos(angle)];
      for (const end of [-1, 1]) {
        const strips = [[0.024, 0.011], [0.091, 0.032], [0.19, 0.027], [0.235, 0.014], [0.249, 0.004]];
        const corner = (i, side, dy) => at(end * strips[i][0], end * (side * strips[i][1] + 0.11 * strips[i][0]), 0.404 + side * 0.004 + dy);
        for (let i = 0; i < strips.length - 1; i++) {
          const part = i < 2 ? rubber : silver;
          part.quad(corner(i, -1, 0), corner(i, 1, 0), corner(i + 1, 1, 0), corner(i + 1, -1, 0));
          part.quad(corner(i + 1, -1, -0.009), corner(i + 1, 1, -0.009), corner(i, 1, -0.009), corner(i, -1, -0.009));
        }
      }
      cylinder(graphite, x, 0.407, z, 0.028, 0.035, 0.028);
    }
    beam(graphite, [s * 0.205, 0.021, -0.25], [s * 0.205, 0.021, 0.25], 0.042);
  }
  ellipsoid(graphite, 0, 0.164, 0.227, 0.095, 0.081, 0.075);
  cylinder(silver, 0, 0.165, 0.29, 0.059, 0.064, 0.038, Math.PI / 2);
  cylinder(lens, 0, 0.165, 0.311, 0.047, 0.047, 0.007, Math.PI / 2);
  return mergeMeshers(parts);
}

/** Metre-scale contact shadows are smaller than a texel in the campus-wide shadow map. */
export function droneContactShadow() {
  const positions = [], colors = [], indices = [], count = 24;
  const rings = [[0, 0.25], [0.42, 0.21], [0.78, 0.09], [1, 0]];
  for (const [k, [radius, opacity]] of rings.entries()) {
    for (let i = 0; i < count; i++) {
      const angle = 2 * Math.PI * i / count;
      positions.push(0.71 * radius * Math.cos(angle), 0, 0.49 * radius * Math.sin(angle));
      colors.push(0.035, 0.042, 0.023, opacity);
      if (!k) continue;
      const a = k * count + i, b = k * count + (i + 1) % count;
      indices.push(a - count, b - count, a, a, b - count, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  return geometry;
}

/** Bound each surveyed building volume separately so stepped roofs and courtyards remain flyable. */
export function flightObstacles(volumes, zHeight) {
  return volumes.map(volume => {
    const rings = volume.r.map(pointsOf), ring = rings[0];
    const xs = ring.map(p => p[0]), zs = ring.map(p => p[1]);
    return { rings, bottom: volume.b || 0, top: (volume.id === "Z" && volume.h > 15 ? Math.max(volume.h, zHeight || 0) : volume.h) + 1.2,
      minX: Math.min(...xs) - CLEARANCE, maxX: Math.max(...xs) + CLEARANCE, minZ: Math.min(...zs) - CLEARANCE, maxZ: Math.max(...zs) + CLEARANCE };
  });
}

function touchesRing(x, z, ring) {
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
    const [ax, az] = ring[k], [bx, bz] = ring[i], dx = bx - ax, dz = bz - az;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    if ((x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2 < CLEARANCE ** 2) return true;
  }
  return false;
}

function blocked(x, y, z, world) {
  if ((x - world.cx) ** 2 + (z - world.cz) ** 2 > world.radius ** 2) return true;
  for (const part of world.obstacles) {
    if (x < part.minX || x > part.maxX || z < part.minZ || z > part.maxZ || y > part.top + CLEARANCE || y < part.bottom - CLEARANCE) continue;
    if (part.rings.some(ring => touchesRing(x, z, ring)) ||
      (inside([x, z], part.rings[0]) && !part.rings.slice(1).some(hole => inside([x, z], hole)))) return true;
  }
  // The two big trees stand directly in the launch sightline. Leave space around trunks and crowns.
  for (const [tx, tz, height] of world.trees) {
    if (y > height + CLEARANCE) continue;
    const aboveBranch = (y - height * 0.64) / (height * 0.38);
    const radius = Math.max(height * 0.065, height * 0.41 * Math.sqrt(Math.max(0, 1 - aboveBranch ** 2))) + CLEARANCE;
    if ((x - tx) ** 2 + (z - tz) ** 2 < radius ** 2) return true;
  }
  return false;
}

/** Integrate in seconds. Short spatial substeps stop a fast diagonal move crossing a thin wall. */
export function stepFlight(view, dt, world) {
  if (!(dt > 0)) return false;
  dt = Math.min(dt, 0.1);
  const { eye, input } = view;
  const takeoff = Math.max(0, view.launchTarget - eye.y);
  const turning = input.turn * TURN * dt;
  if (turning) view.yaw = Math.atan2(Math.sin(view.yaw + turning), Math.cos(view.yaw + turning));
  const length = Math.max(1, Math.hypot(input.forward, input.right));
  const forward = input.forward / length, right = input.right / length;
  const dx = (Math.sin(view.yaw) * forward + Math.cos(view.yaw) * right) * AIRSPEED * dt;
  const dz = (-Math.cos(view.yaw) * forward + Math.sin(view.yaw) * right) * AIRSPEED * dt;
  if (input.lift) view.takingOff = false;
  if (takeoff < 0.005) view.takingOff = false;
  const dy = view.takingOff ? Math.min(takeoff, 3.4 * dt) : input.lift * CLIMB * dt;
  if (!dx && !dy && !dz) {
    view.blockedSeconds = 0;
    return !!turning;
  }
  const startX = eye.x, startZ = eye.z;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / 0.34));
  for (let i = 0; i < steps; i++) {
    const y = clamp(eye.y + dy / steps, world.floor, world.ceiling);
    if (dy && !blocked(eye.x, y, eye.z, world)) eye.y = y;
    if (dx && !blocked(eye.x + dx / steps, eye.y, eye.z, world)) eye.x += dx / steps;
    if (dz && !blocked(eye.x, eye.y, eye.z + dz / steps, world)) eye.z += dz / steps;
  }
  const horizontalStep = Math.hypot(dx, dz);
  const stalled = horizontalStep > 0 && Math.hypot(eye.x - startX, eye.z - startZ) < 0.1 * horizontalStep;
  view.blockedSeconds = stalled ? (view.blockedSeconds || 0) + dt : 0;
  return true;
}
