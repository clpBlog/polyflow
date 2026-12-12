// Fong Shu Chuen Hall and Shaw Sports Complex, from the Planning Department's
// 2022 photographs (A/K1/266, plates A-5 to A-7). The halls stand on the
// service level, below the public terrace of the neighbouring amenities building.
import { Mesher, addCap, block, ccw, column, edge, face, mergeMeshers, offsetRing, pointsOf, shelf, solid, upward, wall } from "./campusGeometry.js";

export const SHAW_HALL_PARTS = ["brick", "glass", "frame", "stone", "paving", "red", "roof", "court", "mesh", "sign"];
const UNIT = { tileW: 1, tileH: 1 };

function canvas2d(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext("2d")];
}

export function paintShawHallSign(id) {
  const [canvas, c] = canvas2d(768, 192);
  const sports = id === "VS";
  c.textAlign = "right";
  c.fillStyle = "#eeece2";
  c.shadowColor = "#37251b";
  c.shadowBlur = 2;
  c.shadowOffsetY = 2;
  c.font = '600 67px "PingFang TC", "Noto Sans TC", sans-serif';
  c.fillText(sports ? "邵逸夫體育館" : "方樹泉堂", 760, 80);
  c.font = '600 62px Georgia, "Times New Roman", serif';
  c.fillText(sports ? "Shaw Sports Complex" : "Fong Shu Chuen Hall", 760, 151);
  return canvas;
}

export function paintShawCourt() {
  const [canvas, c] = canvas2d(1024, 1024);
  c.fillStyle = "#65968b";
  c.fillRect(0, 0, 1024, 1024);
  c.lineWidth = 2.4;
  c.strokeStyle = "#ecf0eb";
  for (const x of [246, 778]) {
    c.fillStyle = "#89aeba";
    c.fillRect(x - 190, 158, 380, 708);
    c.strokeRect(x - 142, 208, 284, 608);
    c.strokeRect(x - 107, 208, 214, 608);
    c.strokeRect(x - 107, 348, 214, 328);
    c.beginPath();
    c.moveTo(x, 348);
    c.lineTo(x, 676);
    c.stroke();
  }
  return canvas;
}

export function paintShawFence() {
  const [canvas, c] = canvas2d(64, 64);
  c.strokeStyle = "#3b6059";
  c.lineWidth = 5;
  c.beginPath();
  for (const x of [-32, 32, 96]) {
    c.moveTo(x, 0);
    c.lineTo(x + 32, 32);
    c.lineTo(x, 64);
    c.moveTo(x, 0);
    c.lineTo(x - 32, 32);
    c.lineTo(x, 64);
  }
  c.stroke();
  return canvas;
}

function brickFace(m, e, a, b, y0, y1, tile) {
  wall(m.brick, e.at(a), e.at(b), y0, y1, [a / tile.tileW, b / tile.tileW], [y0 / tile.tileH, y1 / tile.tileH]);
}

// At intervals where the lower wall opens up, the foyer or service doors form
// the back of the reveal. No solid wall is left across its mouth.
function doorway(m, e, a, b, depth, head, tile) {
  const floor = 0.38;
  for (const [p, q] of [[e.at(a), e.at(a, -depth)], [e.at(b, -depth), e.at(b)]]) {
    wall(m.brick, p, q, 0, head, [0, depth / tile.tileW], [0, head / tile.tileH]);
  }
  shelf(m.stone, e, a, b, -depth, 0, head, true);
  shelf(m.paving, e, a, b, -depth, 0, floor);
  face(m.frame, e.at(a, -depth), e.at(b, -depth), 0, head);
  const leaves = Math.max(2, Math.round((b - a) / 1.15));
  for (let i = 0; i < leaves; i++) {
    const x = a + (b - a) * (i + 0.5) / leaves;
    const half = (b - a) / leaves / 2 - 0.035;
    block(m.frame, e.at, x - half, x + half, -depth, -depth + 0.035, floor + 0.045, head - 0.09);
    face(m.glass, e.at(x - half * 0.47, -depth + 0.042), e.at(x + half * 0.47, -depth + 0.042), floor + 1.14, head - 0.35);
    block(m.stone, e.at, x + half * 0.5, x + half * 0.5 + 0.055, -depth + 0.04, -depth + 0.1, floor + 0.87, floor + 1.16);
  }
}

function lowerWall(m, e, sill, tile, doors = []) {
  for (const [a, b] of solid(0, e.length, doors.map(d => [d.a, d.b]))) brickFace(m, e, a, b, 0, sill, tile);
  for (const { a, b, head, depth } of doors) {
    brickFace(m, e, a, b, head, sill, tile);
    doorway(m, e, a, b, depth, head, tile);
  }
}

// Solid masonry on either side of the opening and metal-framed panes set back
// behind the deep head and sill. The depth is visible from the running track.
function clerestory(m, e, a, b, sill, head, depth, tile) {
  if (a > 0) brickFace(m, e, 0, a, sill, head, tile);
  if (b < e.length) brickFace(m, e, b, e.length, sill, head, tile);
  shelf(m.stone, e, a, b, -depth, 0, sill);
  shelf(m.brick, e, a, b, -depth, 0, head, true);
  for (const [p, q] of [[e.at(a), e.at(a, -depth)], [e.at(b, -depth), e.at(b)]]) {
    wall(m.frame, p, q, sill, head);
  }
  wall(m.glass, e.at(a, -depth), e.at(b, -depth), sill, head, [0, (b - a) / 6]);
  const bays = Math.max(1, Math.round((b - a) / 1.35));
  for (let i = 0; i <= bays; i++) {
    const x = a + (b - a) * i / bays;
    block(m.frame, e.at, x - 0.032, x + 0.032, -depth, -depth + 0.065, sill, head);
  }
  block(m.frame, e.at, a, b, -depth, -depth + 0.052, sill + (head - sill) * 0.63, sill + (head - sill) * 0.63 + 0.04);
}

function loadingPorch(m, e, centre) {
  block(m.paving, e.at, centre - 3.4, centre + 3.4, -0.02, 3.22, 0.02, 0.38);
  block(m.red, e.at, centre - 2.8, centre + 2.8, 0, 2.75, 3.05, 3.31);
  block(m.roof, e.at, centre - 2.65, centre + 2.65, 0.08, 2.61, 3.31, 3.34);
  for (const x of [centre - 2.35, centre + 2.35]) {
    const base = e.at(x, 2.24);
    column(m.stone, base, 0.32, 0.38, 0.64, UNIT);
    column(m.red, base, 0.23, 0.64, 3.05, UNIT);
  }
}

function fongHall(m, ring, top, tile) {
  const east = edge(ring[1], ring[2]);
  const south = edge(ring[0], ring[1]);
  const centre = south.length * 0.34;
  ring.forEach((p, i) => {
    const e = edge(p, ring[(i + 1) % ring.length]);
    const sill = 3.16, head = 4.7;
    const doors = i === 0 ? [{ a: centre - 1.65, b: centre + 1.65, head: 2.86, depth: 0.72 }] : [];
    lowerWall(m, e, sill, tile, doors);
    if (i === 1 || i === 0) {
      clerestory(m, e, i === 1 ? 0.22 : e.length - 2.15, e.length - 0.22, sill, head, 0.48, tile);
    } else brickFace(m, e, 0, e.length, sill, head, tile);
    brickFace(m, e, 0, e.length, head, top, tile);
  });
  loadingPorch(m, south, centre);
  face(m.sign, south.at(south.length - 7.65, 0.035), south.at(south.length - 0.7, 0.035), 4.84, top - 0.25);
  // The east kerb stands 13 cm above the service lane and drops towards
  // the loading yard at its southern end.
  const southFall = [Math.atan2(-east.ux, east.uz) * 180 / Math.PI, 0.14];
  for (const [surface, near, far] of [[m.paving, 0, 1.42], [m.stone, 1.42, 1.6]]) {
    block(surface, east.at, -0.16, 1.44, near, far, 0.02, 0.52, UNIT, southFall);
    block(surface, east.at, 1.44, east.length + 0.16, near, far, 0.02, 0.52);
  }
  addCap(m.roof, [ring], () => top - 0.13);
  const inner = offsetRing(ring, 0.21);
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    wall(m.brick, inner[j], inner[i], top - 0.13, top);
    const e = edge(ring[i], ring[j]);
    shelf(m.brick, e, 0, e.length, -0.22, 0, top);
  }
}

function tennisRoof(m, ring, top, tile) {
  const court = offsetRing(ring, 0.24);
  const corners = [court[1], court[2], court[3], court[0]];
  upward(m.court, ...corners.map(([x,z], i) => [x, top, z, [0,1,1,0][i], [0,0,1,1][i]]));
  for (let i = 0; i < ring.length; i++) {
    const next = (i + 1) % ring.length;
    const e = edge(ring[i], ring[next]);
    block(m.brick, e.at, 0, e.length, -0.25, 0, top - 0.1, top + 0.44, tile);
    const f = edge(court[i], court[next]), bays = Math.round(f.length / 3.4);
    wall(m.mesh, court[i], court[next], top + 0.44, top + 3.05, [0, f.length / 0.18], [0, 2.61 / 0.18]);
    for (let j = 0; j < bays; j++) {
      const x = f.length * j / bays;
      block(m.frame, f.at, x - 0.045, x + 0.045, -0.045, 0.045, top + 0.44, top + 3.08);
    }
    block(m.frame, f.at, 0, f.length, -0.04, 0.04, top + 3.02, top + 3.1);
  }
  const near = edge(corners[0], corners[1]), far = edge(corners[3], corners[2]);
  const middle = t => {
    const a = near.at(t * near.length), b = far.at(t * far.length);
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  };
  for (const centre of [246/1024, 778/1024]) {
    const a = middle(centre - 0.15), b = middle(centre + 0.15);
    const net = edge(a, b);
    wall(m.mesh, a, b, top + 0.04, top + 0.94, [0, net.length / 0.12], [0, 7.5]);
    block(m.stone, net.at, 0, net.length, -0.025, 0.025, top + 0.92, top + 0.97);
    for (const end of [a, b]) column(m.frame, end, 0.045, top, top + 1.06, UNIT, 6);
  }
}

function sportsHall(m, ring, top, tile) {
  ring.forEach((p, i) => {
    const e = edge(p, ring[(i + 1) % ring.length]);
    const north = i === 2, east = i === 1;
    const sill = north ? 3.28 : 3.85, head = sill + (north ? 1.02 : 1.65);
    const centres = north ? [0.24, 0.66] : east ? [0.36, 0.60] : [];
    const doors = centres.map(t => ({ a: e.length * t - 1.36, b: e.length * t + 1.36,
      head: east ? 3.2 : 2.64, depth: east ? 1.32 : 0.48 }));
    lowerWall(m, e, sill, tile, doors);
    if (north || i === 3) clerestory(m, e, 0.58, e.length - 0.58, sill, head, north ? 0.43 : 0.92, tile);
    else brickFace(m, e, 0, e.length, sill, head, tile);
    brickFace(m, e, 0, e.length, head, top, tile);
    if (east) {
      block(m.paving, e.at, e.length * 0.26, e.length * 0.70, 0, 1.55, 0.02, 0.38);
      face(m.sign, e.at(e.length - 9.25, 0.035), e.at(e.length - 1.35, 0.035), top - 4, top - 2.05);
    }
  });
  tennisRoof(m, ring, top, tile);
}

export function buildShawHall(building, tiles) {
  const parts = SHAW_HALL_PARTS.map(() => new Mesher());
  const m = Object.fromEntries(SHAW_HALL_PARTS.map((name, i) => [name, parts[i]]));
  const volume = building.volumes[0], ring = ccw(pointsOf(volume.r[0]));
  const tile = tiles.gateBrick || tiles.plainBrick;
  if (building.id === "VS") sportsHall(m, ring, 14, tile);
  else fongHall(m, ring, 6.8, tile);
  return mergeMeshers(parts);
}
