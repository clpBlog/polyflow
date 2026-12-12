// The west and east wings meet at brick circulation drums. Approximate portal
// bearings (clockwise from the campus grid's east axis) follow the podium routes,
// including OSM ways 727724963–969, 749320730 and 749320732. The exterior letters,
// doors and side notice cases follow PolyU's W210 photo guide, pp. 2 and 4–5.
import { DEG, Mesher, addCap, addRoof, addWalls, beam, block, ccw, edge, face, mergeMeshers, pointsOf, wall } from "./campusGeometry.js";

import { addStreetCore } from "./campusStreet.js";

export const CORE_LOBBY_PARTS = ["upper", "roof", "brick", "glass", "metal", "frame", "ceiling", "paving", "letters", "notices", "white", "university"];
const DOORS = {
  A: [90, 181, 301], B: [0, 218], C: [0, 133, 227, 269], D: [28, 188, 270],
  E: [90, 174, 236], F: [7, 92, 136, 175, 268], G: [0, 137, 297],
  H: [90, 338], J: [93, 201, 270], P: [156, 270], Q: [88, 167, 271], R: [12, 90, 202],
  S: [9, 157, 270], T: [91, 170, 267], U: [102, 202, 256]
};
const LETTERS = Object.keys(DOORS);
const FLOOR = 0.30, HEAD = 2.62, SOFFIT = 3.72;
const GRID = Math.atan2(0.264, 0.965);

// The station approach and the teaching wings have different vertical datums in
// this model. Fit the transition in the east half of the drum, leaving the
// surveyed north/south axis free at both levels. Stair dimensions are estimated.
function stairFrame(building) {
  const cx = (building.minX + building.maxX) / 2, cz = (building.minZ + building.maxZ) / 2;
  const u = Math.cos(GRID), v = Math.sin(GRID);
  const at = (x, z) => [cx + x * u - z * v, cz + x * v + z * u];
  const well = (x0, x1) => [at(x0, -3.85), at(x1, -3.85), at(x1, 2.75), at(x0, 2.75)];
  return { at, well };
}

export function addCorePStair(building, landing, tread, trim, rail) {
  const { at, well } = stairFrame(building);
  const ring = pointsOf(building.volumes[0].r[0]);
  const count = 19, run = 0.304, rise = (landing - FLOOR) / (count * 2);
  const start = 2.75, turn = start - count * run;
  const mid = FLOOR + count * rise;
  const xyz = (x, z, y) => {
    const [X, Z] = at(x, z);
    return [X, y, Z];
  };
  // The upper floor sits just above the bridge's existing central landing.
  addCap(tread, [ring, well(2.72, 4.18)], () => landing + 0.008, undefined, 3);
  addCap(tread, [ring, well(2.72, 4.18)], () => landing - 0.25, undefined, 3, true);
  block(tread, at, 1.12, 4.11, -4.02, turn, mid - 0.18, mid);
  for (const upper of [false, true]) {
    const x0 = upper ? 2.74 : 1.12, x1 = upper ? 4.11 : 2.55;
    const height = i => upper ? landing - (i + 1) * rise : FLOOR + (i + 1) * rise;
    for (let i = 0; i < count; i++) {
      const z = start - i * run, y = height(i);
      block(tread, at, x0, x1, z - run, z, y - rise - 0.12, y);
      const edgeZ = upper ? z - run : z;
      block(trim, at, x0, x1, edgeZ - 0.024, edgeZ + 0.024, y - 0.014, y + 0.004);
    }
    for (const x of [x0 + 0.035, x1 - 0.035]) {
      const post = (i, h) => xyz(x, start - (i + 0.5) * run, height(i) + h);
      for (const i of [0, 6, 12, 18]) beam(rail, post(i, 0), post(i, 0.90), 0.047);
      beam(rail, post(0, 0.90), post(count - 1, 0.90), 0.065);
    }
  }
  const opening = well(2.72, 4.18);
  for (const i of [0, 1, 3]) {
    const e = edge(opening[i], opening[(i + 1) % opening.length]);
    for (const at of [0, e.length / 2, e.length])
      block(rail, e.at, at - 0.026, at + 0.026, -0.026, 0.026, landing, landing + 1.05);
    for (const h of [0.51, 1.02]) block(rail, e.at, 0, e.length, -0.027, 0.027, landing + h, landing + h + 0.06);
  }
}

export function paintCoreLetters() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f6f4ed";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "bold 228px Arial, sans-serif";
  for (const [i, letter] of LETTERS.entries()) ctx.fillText(letter, 128 + 256 * (i % 4), 139 + 256 * Math.floor(i / 4));
  return canvas;
}

export function paintCoreNotices() {
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 240;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#494a49";
  ctx.fillRect(0, 0, 384, 240);
  const accents = ["#9e2f3e", "#6f8c94", "#cca871", "#597369"];
  for (let i = 0; i < 8; i++) {
    const x = 12 + 92 * (i % 4), y = 10 + Math.floor(i / 4) * 112;
    ctx.fillStyle = i % 3 ? "#f3eee6" : "#ced9da";
    ctx.fillRect(x, y, 82, 106);
    ctx.fillStyle = accents[(i * 3 + Math.floor(i / 4)) % 4];
    ctx.fillRect(x + 7, y + 8, 68, i % 3 ? 12 : 42);
    ctx.fillStyle = "#838283";
    for (let line = i % 3 ? 26 : 57; line < 92; line += 9)
      ctx.fillRect(x + 7, y + line, line % 5 ? 68 : 39, 3);
  }
  return canvas;
}

function addDoor(parts, front, letter, radius) {
  const jamb = 1.31, top = HEAD - 0.07;
  for (const side of [-1, 1]) {
    const x = side * jamb;
    block(parts.frame, front.at, x - 0.055, x + 0.055, -0.24, 0.06, FLOOR, HEAD);
    // Park the glazed leaves against the jambs so the traversable centre stays clear.
    const inner = x - side * 0.12;
    block(parts.glass, front.at, inner - 0.022, inner + 0.022, -1.07, -0.13, FLOOR + 0.13, top);
    block(parts.frame, front.at, inner - 0.046, inner + 0.046, -1.10, -1.03, FLOOR, top);
    block(parts.metal, front.at, inner - 0.068, inner + 0.068, -0.92, -0.87, FLOOR + 0.87, FLOOR + 1.24);
  }
  block(parts.frame, front.at, -jamb, jamb, -0.25, 0.045, top, HEAD);
  const index = LETTERS.indexOf(letter), u = (index % 4) / 4, v = 0.75 - Math.floor(index / 4) / 4;
  wall(parts.letters, front.at(-0.50, radius), front.at(0.50, radius), 2.67, 3.67, [u, u + 0.25], [v, v + 0.25]);
}

function addLift(parts, front, brick) {
  block(parts.brick, front.at, -1.35, 1.35, -1.56, 0, FLOOR, SOFFIT, brick);
  block(parts.frame, front.at, -0.98, 0.98, 0, 0.07, FLOOR, FLOOR + 2.29);
  for (const left of [-0.87, 0.015])
    block(parts.metal, front.at, left, left + 0.855, 0.07, 0.094, FLOOR, FLOOR + 2.17);
  block(parts.metal, front.at, 1.07, 1.18, 0, 0.045, FLOOR + 0.90, FLOOR + 1.26);
  block(parts.frame, front.at, -0.25, 0.25, 0, 0.04, FLOOR + 2.39, FLOOR + 2.54);
}

export function buildCoreLobby(building, tiles) {
  const parts = Object.fromEntries(CORE_LOBBY_PARTS.map(key => [key, new Mesher()]));
  const volume = building.volumes[0], ring = ccw(pointsOf(volume.r[0]));
  const letter = building.id.slice(5), doors = DOORS[letter];
  const cx = (building.minX + building.maxX) / 2, cz = (building.minZ + building.maxZ) / 2;
  const tile = tiles.gateBrick || tiles.plainBrick;
  // Follow the convex facets of each surveyed drum, including the smaller Core R.
  const edges = ring.map((p, i) => edge(p, ring[(i + 1) % ring.length]));
  const radial = degrees => {
    const angle = degrees * DEG + GRID, dx = Math.cos(angle), dz = Math.sin(angle);
    let boundary = Infinity;
    for (const e of edges) {
      const dot = e.nx * dx + e.nz * dz;
      if (dot < 1e-6) continue;
      const [x, z] = e.at(0);
      boundary = Math.min(boundary, ((x - cx) * e.nx + (z - cz) * e.nz) / dot);
    }
    return { boundary, at: r => [cx + r * dx, cz + r * dz] };
  };
  const lowerScale = letter === "R" || letter === "S" ? 0.87 : 0.975;
  addWalls(parts.upper, { ...volume, b: 4 }, tiles.core);
  addRoof(parts.roof, volume);
  if (letter === "D" || letter === "E") addStreetCore(parts, ring, radial, volume.h, letter);
  addWalls(parts.brick, { ...volume, b: HEAD, h: 4 }, tile);
  const liner = ring.map(([x, z]) => {
    const scale = lowerScale - 0.27 / Math.hypot(x - cx, z - cz);
    return [cx + scale * (x - cx), cz + scale * (z - cz)];
  });
  addWalls(parts.brick, { b: HEAD, h: SOFFIT, r: [[...liner].reverse().flat()] }, tile);
  addCap(parts.ceiling, [ring, liner], () => HEAD, undefined, 1.1, true);
  addCap(parts.paving, [ring], () => FLOOR, undefined, 4);
  const ceiling = [liner];
  if (letter === "P") {
    ceiling.push(stairFrame(building).well(1.04, 2.62));
    addWalls(parts.brick, { b: SOFFIT, h: 11.36, r: [[...ring].reverse().flat()] }, tile);
    addCap(parts.ceiling, [ring], () => 11.36, undefined, 1.1, true);
  }
  addCap(parts.ceiling, ceiling, () => SOFFIT, undefined, 1.1, true);

  // Inside the lintel band the circulation wall faces the lobby. Segmenting the
  // ring at the door jambs preserves the round brick reveals on either side.
  const portals = doors.map(angle => {
    const { at, boundary } = radial(angle);
    const outer = boundary * lowerScale;
    const half = Math.asin(1.31 / outer) / DEG;
    const d = Math.sqrt(outer ** 2 - 1.31 ** 2);
    const [x, z] = at(d), t = angle * DEG + GRID;
    const front = edge([x, z], [x + Math.sin(t), z - Math.cos(t)]);
    addDoor(parts, front, letter, boundary - d + 0.075);
    return { angle, half };
  });
  let widest = 0, liftAngle = 0;
  for (const [i, door] of portals.entries()) {
    const next = portals[(i + 1) % portals.length];
    const start = door.angle + door.half, end = next.angle - next.half + (i === portals.length - 1 ? 360 : 0);
    const span = end - start;
    if (span > widest) { widest = span; liftAngle = start + span / 2; }
    const segments = Math.ceil(span / 12);
    let previous;
    for (let j = 0; j <= segments; j++) {
      const sample = radial(start + span * j / segments), distance = sample.boundary * lowerScale;
      const outer = sample.at(distance), inner = sample.at(distance - 0.27);
      if (previous) {
        const u = distance * DEG * span / segments / tile.tileW;
        wall(parts.brick, outer, previous.outer, FLOOR, HEAD, [0, u], [FLOOR / tile.tileH, HEAD / tile.tileH]);
        wall(parts.brick, previous.inner, inner, FLOOR, HEAD, [0, u], [FLOOR / tile.tileH, HEAD / tile.tileH]);
      }
      if (j === 0) wall(parts.brick, outer, inner, FLOOR, HEAD);
      if (j === segments) wall(parts.brick, inner, outer, FLOOR, HEAD);
      previous = { inner, outer };
    }
    if (span > 38) {
      const t = (start + 15) * DEG + GRID;
      const sample = radial(start + 15), [x, z] = sample.at(sample.boundary * lowerScale + 0.055);
      const board = edge([x, z], [x + Math.sin(t), z - Math.cos(t)]);
      block(parts.metal, board.at, -0.9, 0.9, -0.17, 0.03, 1.04, 2.19);
      face(parts.notices, board.at(-0.85, 0.044), board.at(0.85, 0.044), 1.09, 2.14);
    }
  }
  if (letter === "P") liftAngle = 207;  // the eastern wall is reserved for the return stair
  const lift = radial(liftAngle), [x, z] = lift.at(lift.boundary * lowerScale - 2.06);
  const t = liftAngle * DEG + GRID;
  addLift(parts, edge([x, z], [x - Math.sin(t), z + Math.cos(t)]), tile);
  return mergeMeshers(CORE_LOBBY_PARTS.map(key => parts[key]));
}
