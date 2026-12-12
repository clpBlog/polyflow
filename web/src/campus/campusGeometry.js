// Footprint geometry shared by the campus scene and its landmark models:
// rings are [x, z] metres (x east, z south), outer rings counter-clockwise on the map.
import * as THREE from "three";

export const DEG = Math.PI / 180;
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function pointsOf(flat) {
  const points = [];
  for (let i = 0; i < flat.length; i += 2) points.push([flat[i], flat[i + 1]]);
  return points;
}

export function inside([x, z], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, z1] = ring[i], [x2, z2] = ring[j];
    if ((z1 > z) !== (z2 > z) && x < ((x2 - x1) * (z - z1)) / (z2 - z1) + x1) hit = !hit;
  }
  return hit;
}

export function ringArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return Math.abs(sum) / 2;
}

/** Collects flat-shaded triangles with optional per-vertex colour and material groups. */
export class Mesher {
  constructor(colors = false) {
    this.position = []; this.normal = []; this.uv = []; this.color = colors ? [] : null; this.groups = [];
  }
  get count() { return this.position.length / 3; }
  begin(materialIndex) {
    this.close();
    this.groups.push({ start: this.count, count: 0, materialIndex });
  }
  close() {
    const group = this.groups.at(-1);
    if (group) group.count = this.count - group.start;
  }
  /** Two triangles for a quad given counter-clockwise as seen from its front. */
  quad(a, b, c, d, color) {
    this.triangle(a, b, c, color);
    this.triangle(a, c, d, color);
  }
  triangle(a, b, c, color) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    // A sliver with no area has no normal: dropped, since one rasterised fragment of it would shade
    // to NaN and the reflection blur would smear that over every wall.
    if (length < 1e-9) return;
    nx /= length; ny /= length; nz /= length;
    for (const p of [a, b, c]) {
      this.position.push(p[0], p[1], p[2]);
      this.normal.push(nx, ny, nz);
      this.uv.push(p[3] || 0, p[4] || 0);
      if (this.color) this.color.push(color.r, color.g, color.b);
    }
  }
  geometry() {
    this.close();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.color) geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
    for (const group of this.groups) if (group.count) geometry.addGroup(group.start, group.count, group.materialIndex);
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }
}

/** Roof height across a footprint: flat, or a skillion falling towards roof:direction. */
export function roofHeight(volume, outer, top, scale) {
  if (!volume.skillion) return () => top;
  const [direction, drop] = volume.skillion;
  const dx = Math.sin(direction * DEG), dn = Math.cos(direction * DEG);
  const along = ([x, z]) => x * dx - z * dn;
  let min = Infinity, max = -Infinity;
  for (const point of outer) { const v = along(point); min = Math.min(min, v); max = Math.max(max, v); }
  const fall = Math.min(drop * scale, (top - (volume.b || 0)) * 0.9);  // OSM can tag a drop taller than the part
  return (point) => top - fall * clamp((along(point) - min) / (max - min || 1), 0, 1);
}

export function addWalls(mesher, volume, tile, scale = 1, color) {
  const rings = volume.r.map(pointsOf);
  const base = volume.b, top = base + (volume.h - base) * scale;
  const heightAt = roofHeight(volume, rings[0], top, scale);
  for (const ring of rings) {
    let along = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (length < 0.05) continue;
      const u0 = along / tile.tileW, u1 = (along + length) / tile.tileW, tp = heightAt(p), tq = heightAt(q);
      const a = [p[0], base, p[1], u0, base / tile.tileH], b = [q[0], base, q[1], u1, base / tile.tileH];
      const c = [q[0], tq, q[1], u1, tq / tile.tileH], d = [p[0], tp, p[1], u0, tp / tile.tileH];
      mesher.triangle(a, b, c, color);
      mesher.triangle(a, c, d, color);
      along += length;
    }
  }
}

export function addCap(mesher, rings, heightAt, color, tile = 24, down = false) {
  const contour = rings[0].map(([x, z]) => new THREE.Vector2(x, -z));
  const holes = rings.slice(1).map((ring) => ring.map(([x, z]) => new THREE.Vector2(x, -z)));
  let faces;
  try { faces = THREE.ShapeUtils.triangulateShape(contour, holes); } catch { return; }
  const all = rings.flat();
  for (const [i, j, k] of faces) {
    let a = all[i], b = all[j], c = all[k];
    if (!a || !b || !c) continue;
    if (((b[0] - a[0]) * (a[1] - c[1]) - (a[1] - b[1]) * (c[0] - a[0]) < 0) !== down) [b, c] = [c, b];  // face up, or down for a soffit
    const vertex = (p) => [p[0], heightAt(p), p[1], p[0] / tile, -p[1] / tile];
    mesher.triangle(vertex(a), vertex(b), vertex(c), color);
  }
}

export function addRoof(mesher, volume, scale = 1, color) {
  const rings = volume.r.map(pointsOf);
  const top = volume.b + (volume.h - volume.b) * scale;
  addCap(mesher, rings, roofHeight(volume, rings[0], top, scale), color);
}

// Interval where a segment crosses a convex, counter-clockwise map polygon.
// A landing crossing a bridge edge opens both its parapet and the glazing above it.
function crossingLanding(a, b, landing) {
  let enter = 0, leave = 1;
  for (let i = 0; i < landing.length; i++) {
    const p = landing[i], q = landing[(i + 1) % landing.length];
    const signed = v => (q[1] - p[1]) * (v[0] - p[0]) - (q[0] - p[0]) * (v[2] - p[1]);
    const from = signed(a), to = signed(b);
    if (from < 0 && to < 0) return null;
    if ((from < 0) === (to < 0)) continue;
    const t = from / (from - to);
    if (from < 0) enter = Math.max(enter, t);
    else leave = Math.min(leave, t);
  }
  return enter < leave ? [enter, leave] : null;
}

/** A bridge's parapet or side screen, interrupted where a stair landing meets it. */
export function bridgePanel(mesher, a, b, height, color, openings = [], doubleSided = false) {
  const at = (t, h) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t) + h, lerp(a[2], b[2], t)];
  const gaps = openings.map(ring => crossingLanding(a, b, ring)).filter(Boolean);
  for (const [start, end] of solid(0, 1, gaps, 1e-7)) {
    const p = at(start, 0), q = at(end, 0), r = at(end, height), s = at(start, height);
    mesher.quad(p, q, r, s, color);
    if (doubleSided) mesher.quad(s, r, q, p, color);
  }
}

/**
 * A strip of `width` along a polyline at height y: one number, or one height per point for a ramp.
 * With a skirt colour it becomes a viaduct deck: edges 1.4 m deep and a crash barrier each side.
 */
export function addRibbon(mesher, points, width, y, color, skirt, { openings, endNormals } = {}) {
  if (points.length < 2) return;
  const heightAt = Array.isArray(y) ? (i) => y[i] : () => y;
  const left = [], right = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[Math.max(0, i - 1)], next = points[Math.min(points.length - 1, i + 1)];
    let dx = next[0] - prev[0], dz = next[1] - prev[1];
    const length = Math.hypot(dx, dz) || 1;
    dx /= length; dz /= length;
    let nx = dz, nz = -dx;  // left of travel on the map (x east, z south)
    const joined = i === 0 ? endNormals?.[0] : i === points.length - 1 ? endNormals?.[1] : null;
    if (joined) [nx, nz] = joined;
    if (i > 0 && i < points.length - 1) {  // mitre, limited so sharp bends stay tidy
      const ax = points[i][0] - prev[0], az = points[i][1] - prev[1], al = Math.hypot(ax, az) || 1;
      const cos = Math.abs((ax / al) * dx + (az / al) * dz);
      const stretch = 1 / Math.max(0.6, Math.sqrt((1 + cos) / 2));
      nx *= stretch; nz *= stretch;
    }
    left.push([points[i][0] + nx * width / 2, points[i][1] + nz * width / 2]);
    right.push([points[i][0] - nx * width / 2, points[i][1] - nz * width / 2]);
  }
  for (let i = 0; i < points.length - 1; i++) {
    const y0 = heightAt(i), y1 = heightAt(i + 1);
    const l0 = [left[i][0], y0, left[i][1]], r0 = [right[i][0], y0, right[i][1]];
    const l1 = [left[i + 1][0], y1, left[i + 1][1]], r1 = [right[i + 1][0], y1, right[i + 1][1]];
    mesher.triangle(l0, r0, r1, color);
    mesher.triangle(l0, r1, l1, color);
    if (skirt) {  // viaduct deck edges, plus a concrete crash barrier along each side
      const down = (p) => [p[0], p[1] - 1.4, p[2]];
      mesher.triangle(down(r0), down(r1), r1, skirt);
      mesher.triangle(down(r0), r1, r0, skirt);
      mesher.triangle(down(l1), down(l0), l0, skirt);
      mesher.triangle(down(l1), l0, l1, skirt);
      bridgePanel(mesher, r0, r1, 1.1, skirt, openings, true);
      bridgePanel(mesher, l1, l0, 1.1, skirt, openings, true);
    }
  }
}

export function addBox(mesher, x, z, size, height, color) {
  const h = size / 2, corners = [[x - h, z + h], [x + h, z + h], [x + h, z - h], [x - h, z - h]];  // counter-clockwise on the map
  addWalls(mesher, { r: [corners.flat()], b: 0, h: height }, { tileW: 10, tileH: 10 }, 1, color);
}

/** One geometry from several meshers, each becoming the material group of its index. */
export function mergeMeshers(meshers) {
  const position = [], normal = [], uv = [], geometry = new THREE.BufferGeometry();
  meshers.forEach((mesher, materialIndex) => {
    const start = position.length / 3;
    for (const value of mesher.position) position.push(value);
    for (const value of mesher.normal) normal.push(value);
    for (const value of mesher.uv) uv.push(value);
    if (mesher.position.length) geometry.addGroup(start, mesher.position.length / 3, materialIndex);
  });
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

export function centroid(points) {
  return points.reduce((sum, [x, z]) => [sum[0] + x / points.length, sum[1] + z / points.length], [0, 0]);
}

/** Unit inward normal of edge i of a counter-clockwise ring. */
function inwardNormal(ring, i) {
  const p = ring[i], q = ring[(i + 1) % ring.length];
  const length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  return [(q[1] - p[1]) / length, (p[0] - q[0]) / length];
}

/** Move each edge inwards by distance(i) (negative grows the ring) and re-join the corners. */
export function offsetRing(ring, distance) {
  const n = ring.length;
  const lines = ring.map((p, i) => {
    const q = ring[(i + 1) % n], [nx, nz] = inwardNormal(ring, i), d = typeof distance === "function" ? distance(i) : distance;
    return { x: p[0] + nx * d, z: p[1] + nz * d, dx: q[0] - p[0], dz: q[1] - p[1] };
  });
  return ring.map((p, i) => {
    const a = lines[(i - 1 + n) % n], b = lines[i];
    const cross = a.dx * b.dz - a.dz * b.dx;
    if (Math.abs(cross) < 1e-6) return [b.x, b.z];
    const t = ((b.x - a.x) * b.dz - (b.z - a.z) * b.dx) / cross;
    const point = [a.x + a.dx * t, a.z + a.dz * t];
    return Math.hypot(point[0] - p[0], point[1] - p[1]) > 6 ? [b.x, b.z] : point;  // cap sharp mitres
  });
}

/** Part of a ring on the side where x*nx + z*nz >= limit (Sutherland–Hodgman). */
export function clipRing(ring, nx, nz, limit) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const da = a[0] * nx + a[1] * nz - limit, db = b[0] * nx + b[1] * nz - limit;
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

export function nearBoundary(point, ring, tolerance) {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    if (Math.hypot(a[0] + dx * t - point[0], a[1] + dz * t - point[1]) < tolerance) return true;
  }
  return false;
}

/**
 * For rings that touch (parts of one building): false for each edge hidden against a neighbour
 * at least as tall there (roofs[k] gives part k's roof height at a point).
 */
export function outsideEdges(rings, roofs = [], tolerance = 0.8) {
  return rings.map((ring, k) => ring.map((p, i) => {
    const q = ring[(i + 1) % ring.length], middle = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    return !rings.some((other, j) => j !== k && nearBoundary(p, other, tolerance) && nearBoundary(q, other, tolerance)
      && (!roofs[j] || !roofs[k] || roofs[j](middle) >= roofs[k](middle) - 0.5));
  }));
}

/**
 * Sample the outside edges of a ring every `step` metres. Each sample carries its distance
 * along the ring and an inward vector whose corners are mitred, so recessed faces join up.
 */
export function edgeRuns(ring, outside, step) {
  const n = ring.length, normals = ring.map((_, i) => inwardNormal(ring, i));
  const mitre = (i) => {
    const a = normals[(i - 1 + n) % n], b = normals[i], k = 1 + a[0] * b[0] + a[1] * b[1];
    return k < 0.35 ? b : [(a[0] + b[0]) / k, (a[1] + b[1]) / k];
  };
  const runs = [];
  let walked = 0;
  for (let i = 0; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n], length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (outside[i] && length > 0.05) {
      const pieces = Math.max(1, Math.ceil(length / step)), samples = [];
      for (let j = 0; j <= pieces; j++) {
        const t = j / pieces;
        const normal = j === 0 && outside[(i - 1 + n) % n] ? mitre(i) : j === pieces && outside[(i + 1) % n] ? mitre((i + 1) % n) : normals[i];
        samples.push({ x: p[0] + (q[0] - p[0]) * t, z: p[1] + (q[1] - p[1]) * t, s: walked + length * t, nx: normal[0], nz: normal[1] });
      }
      runs.push(samples);
    }
    walked += length;
  }
  return runs;
}

/**
 * Round a ring's corners by repeated corner cutting (Chaikin), never cutting more than `cut`
 * metres from a corner. Corners where keep(point) is true stay exactly where they are.
 */
export function roundCorners(ring, keep, cut = 5, rounds = 3) {
  let points = ring.map((point) => ({ point, fixed: keep(point) }));
  for (let round = 0; round < rounds; round++) {
    const next = [];
    points.forEach((vertex, i) => {
      if (vertex.fixed) {
        next.push(vertex);
        return;
      }
      const before = points[(i - 1 + points.length) % points.length].point, after = points[(i + 1) % points.length].point;
      const [x, z] = vertex.point;
      for (const other of [before, after]) {
        const length = Math.hypot(other[0] - x, other[1] - z) || 1, t = Math.min(0.25, cut / length);
        next.push({ point: [x + (other[0] - x) * t, z + (other[1] - z) * t], fixed: false });
      }
    });
    points = next;
    cut /= 2;
  }
  return points.map((vertex) => vertex.point);
}

/** A polyline moved sideways by `distance` (positive to the left of travel on the map). */
export function offsetPolyline(points, distance, endNormals) {
  return points.map((point, i) => {
    const joined = i === 0 ? endNormals?.[0] : i === points.length - 1 ? endNormals?.[1] : null;
    if (joined) return [point[0] + joined[0] * distance, point[1] + joined[1] * distance];
    const prev = points[Math.max(0, i - 1)], next = points[Math.min(points.length - 1, i + 1)];
    let dx = next[0] - prev[0], dz = next[1] - prev[1];
    const length = Math.hypot(dx, dz) || 1;
    dx /= length; dz /= length;
    return [point[0] + dz * distance, point[1] - dx * distance];
  });
}

/** Painted dashes (`dash` long every `period` metres) along a polyline at height y (or one per point). */
export function addDashes(mesher, points, y, width, dash, period, color) {
  const heightAt = Array.isArray(y) ? (i) => y[i] : () => y;
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1], [bx, bz] = points[i];
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 0.1) continue;
    const ux = (bx - ax) / length, uz = (bz - az) / length, nx = uz * width / 2, nz = -ux * width / 2;
    const ya = heightAt(i - 1), yb = heightAt(i);
    for (let s = (period - (walked % period)) % period; s + dash <= length; s += period) {
      const x0 = ax + ux * s, z0 = az + uz * s, x1 = x0 + ux * dash, z1 = z0 + uz * dash;
      const y0 = lerp(ya, yb, s / length), y1 = lerp(ya, yb, (s + dash) / length);
      mesher.quad([x0 + nx, y0, z0 + nz], [x0 - nx, y0, z0 - nz], [x1 - nx, y1, z1 - nz], [x1 + nx, y1, z1 + nz], color);
    }
    walked += length;
  }
}

// Solids and faces for hand-built details (gates, landings, the tower, the square).
const UNIT = { tileW: 4, tileH: 4 };

/** The same ring wound counter-clockwise on the map (x east, north up), as addWalls expects. */
export function ccw(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, z1] = ring[i], [x2, z2] = ring[(i + 1) % ring.length];
    sum += x2 * z1 - x1 * z2;
  }
  return sum < 0 ? [...ring].reverse() : ring;
}

/** A solid from y0 to y1 over a footprint; `skillion` ([bearing, drop]) slopes its top. */
export function prism(mesher, ring, y0, y1, tile = UNIT, skillion) {
  ring = ccw(ring);
  const volume = { r: [ring.flat()], b: y0, h: y1, skillion };
  addWalls(mesher, volume, tile);
  addCap(mesher, [ring], roofHeight(volume, ring, y1, 1), undefined, tile.tileW);
  addCap(mesher, [ring], () => y0, undefined, tile.tileW, true);
}

/** Local axes at a point: `along` metres in direction `dir`, `side` metres to its left. */
export function frame([x, z], [ux, uz]) {
  return (along, side) => [x + ux * along + uz * side, z + uz * along - ux * side];
}

export function block(mesher, at, a0, a1, b0, b1, y0, y1, tile, skillion) {
  prism(mesher, [at(a0, b0), at(a1, b0), at(a1, b1), at(a0, b1)], y0, y1, tile, skillion);
}

/** A vertical face from p to q (left to right as seen from its front) carrying a whole texture. */
export function face(mesher, p, q, y0, y1) {
  mesher.quad([p[0], y0, p[1], 0, 0], [q[0], y0, q[1], 1, 0], [q[0], y1, q[1], 1, 1], [p[0], y1, p[1], 0, 1]);
}

/** A vertical pane from p to q seen from both sides (glass balustrades and screens). */
export function pane(mesher, p, q, y0, y1) {
  face(mesher, p, q, y0, y1);
  face(mesher, q, p, y0, y1);
}

/** An upward-facing quad (corners [x, y, z, u, v]) whichever way round they were listed. */
export function upward(mesher, a, b, c, d) {
  const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  if (ny >= 0) mesher.quad(a, b, c, d);
  else mesher.quad(a, d, c, b);
}

/** A square-section bar between two points (rails, frames, handrails). */
export function beam(mesher, a, b, size) {
  const t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], length = Math.hypot(...t) || 1;
  const along = t.map((v) => v / length);
  let side = [-along[2], 0, along[0]], sl = Math.hypot(side[0], side[2]);
  if (sl < 1e-6) { side = [1, 0, 0]; sl = 1; }
  side = side.map((v) => (v / sl) * size / 2);
  const up = [along[1] * side[2] - along[2] * side[1], along[2] * side[0] - along[0] * side[2], along[0] * side[1] - along[1] * side[0]];
  const ul = Math.hypot(...up) || 1;
  const lift = up.map((v) => (v / ul) * size / 2);
  const corner = (p, i, j) => [p[0] + side[0] * i + lift[0] * j, p[1] + side[1] * i + lift[1] * j, p[2] + side[2] * i + lift[2] * j];
  const around = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (let k = 0; k < 4; k++) {
    const [i0, j0] = around[k], [i1, j1] = around[(k + 1) % 4];
    mesher.quad(corner(a, i0, j0), corner(a, i1, j1), corner(b, i1, j1), corner(b, i0, j0));
  }
}

export function hull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of sorted) {
    while (lower.length > 1 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  for (const p of sorted.reverse()) {
    while (upper.length > 1 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Edge p→q of a counter-clockwise ring: at(a, o) is `a` metres along it and `o` metres out from it. */
export function edge(p, q) {
  const length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ux = (q[0] - p[0]) / length, uz = (q[1] - p[1]) / length;
  return {
    length, ux, uz, nx: -uz, nz: ux,
    at: (a, o = 0) => [p[0] + ux * a - uz * o, p[1] + uz * a + ux * o],
    along: (r) => (r[0] - p[0]) * ux + (r[1] - p[1]) * uz
  };
}

/** A vertical quad from A to B (left to right seen from its front) with explicit texture ranges. */
export function wall(mesher, A, B, y0, y1, [u0, u1] = [0, 1], [v0, v1] = [0, 1]) {
  mesher.quad([A[0], y0, A[1], u0, v0], [B[0], y0, B[1], u1, v0], [B[0], y1, B[1], u1, v1], [A[0], y1, A[1], u0, v1]);
}

/** A horizontal quad at height y facing up (or down). */
export function level(mesher, corners, y, down = false) {
  const [a, b, c, d] = corners.map(([x, z]) => [x, y, z, x / 4, z / 4]);
  const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  if ((ny >= 0) !== down) mesher.quad(a, b, c, d);
  else mesher.quad(a, d, c, b);
}

/** A strip along an edge between offsets o0 and o1 (out from the wall), from a0 to a1, at height y. */
export function shelf(mesher, e, a0, a1, o0, o1, y, down) {
  level(mesher, [e.at(a0, o0), e.at(a1, o0), e.at(a1, o1), e.at(a0, o1)], y, down);
}

/** A round column (its sides only) of `radius` around [x, z]. */
export function column(mesher, [x, z], radius, y0, y1, tile, sides = 12) {
  for (let i = 0; i < sides; i++) {
    const a0 = -(i / sides) * Math.PI * 2, a1 = -((i + 1) / sides) * Math.PI * 2;  // counter-clockwise on the map
    const A = [x + Math.cos(a0) * radius, z + Math.sin(a0) * radius], B = [x + Math.cos(a1) * radius, z + Math.sin(a1) * radius];
    const u = (i * Math.PI * 2 * radius) / sides / tile.tileW, du = (Math.PI * 2 * radius) / sides / tile.tileW;
    wall(mesher, A, B, y0, y1, [u, u + du], [y0 / tile.tileH, y1 / tile.tileH]);
  }
}

/** [a0, a1] with the `gaps` intervals taken out. */
export function solid(a0, a1, gaps, minLength = 0.05) {
  let pieces = [[a0, a1]];
  for (const [g0, g1] of gaps) {
    pieces = pieces.flatMap(([p0, p1]) => [[p0, Math.min(p1, g0)], [Math.max(p0, g1), p1]]).filter(([p0, p1]) => p1 - p0 > minLength);
  }
  return pieces;
}

/**
 * The PolyU emblem as four outlines, one per "P", turning about the centre of a square set on its
 * corner: each P is a half-ring at a corner of the square, its outer leg running on as a stem along
 * the edge until it tucks under the next P's ring, and its inner leg closing in a bar that stops
 * just short of its own stem and of the next P's bar. Points are [x, y], y down, centred on 0 and
 * 1 across.
 */
export function emblemOutlines(steps = 12) {
  const arc = (cx, cy, r, a0, a1) => Array.from({ length: steps + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / steps;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });
  // One P on a 100-unit square with its ring at the top-left corner: bands 11 wide, gaps 4.
  const [tx, ty] = [20.5, 79.5], reach = 24.5;  // the next P's ring, and how near the stem comes to it
  const v1 = ty - Math.sqrt(reach ** 2 - (tx - 11) ** 2), v0 = ty - Math.sqrt(reach ** 2 - tx ** 2);
  const P = [
    ...arc(20.5, 20.5, 20.5, Math.PI, 2 * Math.PI),  // up the stem's outer side and over the ring
    [41, 30], [55, 30], [55, 41], [15.5, 41], [15.5, 30], [30, 30],  // the inner leg, then the bar
    ...arc(20.5, 20.5, 9.5, 2 * Math.PI, Math.PI),  // back under the ring to the stem
    ...arc(tx, ty, reach, Math.atan2(v1 - ty, 11 - tx), Math.atan2(v0 - ty, -tx))  // the stem's end, cut round the next ring
  ];
  const across = 124.44, c = Math.SQRT1_2;  // the square set on its corner: ring to ring
  return [0, 1, 2, 3].map((turns) => P.map(([u, v]) => {
    for (let i = 0; i < turns; i++) [u, v] = [100 - v, u];  // a quarter turn about the centre
    const x = u - 50, y = v - 50;
    return [((x - y) * c) / across, ((x + y) * c) / across];
  }));
}

/**
 * The emblem as a solid `size` across and `depth` thick, placed by `place(x, y, z)`: x to the right
 * and y up as you face it, z out towards you (a right-handed frame, so its faces turn outwards).
 */
export function addEmblemAt(mesher, place, size, depth) {
  const shapes = emblemOutlines(10).map((outline) => new THREE.Shape(outline.map(([x, v]) => new THREE.Vector2(x * size, -v * size))));
  const extruded = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false });
  const solid = extruded.index ? extruded.toNonIndexed() : extruded, p = solid.attributes.position;
  const corner = (j) => [...place(p.getX(j), p.getY(j), p.getZ(j)), 0, 0];
  for (let i = 0; i < p.count; i += 3) mesher.triangle(corner(i), corner(i + 1), corner(i + 2));
  solid.dispose();
  extruded.dispose();
}

/** The emblem as a solid sign `depth` thick standing `out` metres proud of edge `e`, `size` across, centred at `along` and height `y`. */
export function addEmblem(mesher, e, along, y, size, out, depth) {
  addEmblemAt(mesher, (x, v, z) => {
    const [X, Z] = e.at(along + x, out + z);
    return [X, y + v, Z];
  }, size, depth);
}
