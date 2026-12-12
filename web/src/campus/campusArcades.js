// Podium survey, Hung Hom. Local grid in metres, rotated to the teaching wings.
// OpenStreetMap ways 727724963–69, 749320729–32, 1447164690 and 1424958627–30
// give the covered axes. Room extents and column spacing are estimates from the
// PolyU W210 route photographs (pp. 2–5) and the PAIR 2023 podium plan (p. 22).
import { Mesher, addCap, beam, block, column, edge, inside, mergeMeshers, offsetRing, shelf, wall } from "./campusGeometry.js";
import { GARDEN_PARTS, addUGarden } from "./campusUGarden.js";

export const WING_PARTS = ["brick", "glass", "roof", "metal", "concrete", "paving", "ribs", "soffit", "trim", "lobby", "timber",
  "joint", "tint", "grille", "lui", "communal", "hedge", "lamp", "pillar", "panes", "leafSpray", "yip", ...GARDEN_PARTS];
const FLOOR = 0.30, SLAB = 3.92, angle = 15.53 * Math.PI / 180;
const u = Math.cos(angle), v = Math.sin(angle);
const point = (x, z) => [x * u - z * v, x * v + z * u];
const onGrid = ([x, z]) => [x * u + z * v, z * u - x * v];
const UNIT = { tileW: 1, tileH: 1 };

// Short beds at the court edges. Leave breaks for cross traffic from the lawn,
// the Bamboo Court and the two approaches to the S entrance.
export const arcadeBeds = [
  ["FJ", 7.7, 102, 7.7, 107], ["FJ", 7.7, 114, 7.7, 120.6],
  ["FJ", -13.4, 100.8, -13.4, 107.4], ["FJ", -13.4, 112, -13.4, 117.7],
  ["HJ", -42.4, 91.1, -35.3, 91.1], ["HJ", -26.5, 91.1, -19, 91.1],
  ["FG", -46, 124.8, -39.5, 124.8], ["FG", -31, 124.8, -25.4, 124.8],
  ["PQ", 127.9, -27.2, 127.9, -19], ["PQ", 127.9, -11.2, 127.9, -4.5],
  ["TU", 106.9, -117, 106.9, -109.5], ["TU", 106.9, -135, 106.9, -130],
  ["S", 23.2, -52.7, 31.3, -52.7], ["S", 47.9, -52.7, 52.2, -52.7]
].map(([wing, x, z, a, b]) => ({ wing, line: edge(point(x, z), point(a, b)) }));

// Teaching rooms and service returns occupy only part of the podium. Coordinates
// are [west, north, east, south, glazed side, optional U Garden entrance] on the campus grid. Keep cross-aisles
// clear at the radial lobbies and leave open sight lines across the activity courts.
const rooms = {
  A: [[-135, 164.6, -83, 174.7, "S"]],
  AG: [[-63, 144, -55.3, 156.7, "E"], [-66.6, 165.6, -60, 171.4, "N"]],
  CD: [[5.3, 190.8, 41.7, 197.2, "N", "student"]],
  CF: [[-11.5, 151, -7.2, 161.2, "E"]],
  DE: [[55.7, 148.1, 60.8, 174.4, "W", "staff"]],
  // The short return opposite the E lifts belongs to EF in the game footprint.
  EF: [[4.6, 139.2, 11.1, 143.5, "N"], [36.9, 139.1, 42.3, 143.4, "N", "student"]],
  FG: [[-47.6, 126.6, -38.8, 130.9, "S"]],
  FJ: [[-11.5, 91, -7.5, 98.5, "E"], [-11.5, 116.7, -7.5, 121.3, "E"]],
  GH: [[-64.9, 106.8, -54.3, 126.6, "E"]],
  HJ: [[-46.9, 82, -32, 88, "N"], [-31.8, 82, -14.5, 88, "N"]],
  N: [[39.6, -22.6, 51.1, -13.6, "S"], [77, -22.5, 105.7, -13.7, "S"]],
  PQ: [[109.5, -27, 113.3, -17.2, "E"]],
  QR: [[73.3, -47.8, 100.1, -42.7, "S"]],
  QT: [[121.1, -82.7, 126, -53.6, "W"]],
  R: [[54.5, -31.5, 60.6, -23.9, "E"], [66.6, -28, 71.4, -6.7, "W"]],
  S: [[23, -92.8, 50.1, -81.2, "S"], [23, -76.5, 50.87, -59.9, "S"]],
  ST: [[74, -99.8, 105, -96.6, "S"]],
  TU: [[120.5, -138.9, 125.4, -115.2, "W"]],
  U: [[108.8, -180.8, 111.1, -158.4, "E"], [119.6, -177.7, 129.1, -144, "W"],
    [129.1, -170, 140.6, -144, "S"], [140.6, -160, 146.3, -144, "S"]],
  W: [[71.7, -183.1, 81.2, -142.1, "E"], [94.4, -182.7, 107.3, -154.8, "W"],
    [94.4, -150, 105.4, -142, "S"]],
  "gh-podium-annexe": [[-84.1, 83, -70.5, 99.6, "E"], [-93.1, 101, -71.4, 131.2, "E"]],
  "cheung-on-tak-lecture-theatre": [[129.6, -129.5, 147.5, -112.6, "W"]],
  "campus-47": [[-135.5, 183.1, -88.2, 196.8, "S"]]
};

const faceted = new Set(["X", "Y"]);
export function hasArcade(id) {
  return Object.hasOwn(rooms, id) || id === "BC" || faceted.has(id);
}

export function paintArcadeFloor(granite) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const c = canvas.getContext("2d");
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) c.drawImage(granite, i * 256, j * 256, 256, 256);
  c.fillStyle = "rgba(114,99,85,0.20)";
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 8; i++) {
    c.fillStyle = "rgba(53,49,43,0.16)";
    c.fillRect(i * 64, 0, 1, 512);
    c.fillRect(0, i * 64, 512, 1);
  }
  // Two courses of terracotta with a granite joint between adjacent panels,
  // then a small square of matching tiles in the centre.
  const reds = ["#834b41", "#98594c", "#8a5148", "#905246", "#79423a"];
  for (let row = 0; row < 32; row++) for (let col = 0; col < 32; col++) {
    const margin = Math.min(row, col, 31 - row, 31 - col);
    if (margin < 2 || margin >= 14) {
      c.fillStyle = reds[(row * row + 21 * col + row * col) % reds.length];
      c.fillRect(col * 16 + 0.5, row * 16 + 0.5, 15, 15);
    }
  }
  return canvas;
}

// Paving and downstand ribs share the building grid. Intersect each rib with the
// actual outline so that no ceiling projects into a courtyard or a stair drum.
function slab(parts, ring) {
  const start = parts.paving.count;
  addCap(parts.paving, [ring], () => FLOOR);
  for (let i = start; i < parts.paving.count; i++) {
    const [x, z] = onGrid([parts.paving.position[3 * i], parts.paving.position[3 * i + 2]]);
    parts.paving.uv[2 * i] = (x + 2.5) / 5.4;
    parts.paving.uv[2 * i + 1] = (z + 2.5) / 5.4;
  }
  addCap(parts.soffit, [ring], () => SLAB, undefined, 1.35, true);
  ring.forEach((p, i) => wall(parts.concrete, p, ring[(i + 1) % ring.length], SLAB, 4));
  const grid = ring.map(onGrid);
  // Recessed lens and conduit share the grid of the exposed ceiling. Place the
  // lights in the centres of the coffers, clear of the ribs on all four sides.
  const xs = grid.map(p => p[0]), zs = grid.map(p => p[1]), pitch = 5.4;
  const west = Math.min(...xs), north = Math.min(...zs);
  const east = Math.max(...xs), south = Math.max(...zs);
  for (let x = Math.floor(west / pitch) * pitch + 2.025; x < east; x += pitch) {
    for (let z = Math.floor(north / pitch) * pitch + 2.025; z < south; z += pitch) {
      if (!inside([x, z], grid) || !inside([x + 0.68, z], grid)) continue;
      block(parts.metal, point, x + 0.084, x + 0.67, z - 0.014, z + 0.014, SLAB - 0.029, SLAB);
      column(parts.ribs, point(x, z), 0.11, SLAB - 0.15, SLAB, UNIT, 8);
      const rim = Array.from({ length: 8 }, (_, i) => point(x + 0.11 * Math.cos(i * Math.PI / 4), z + 0.11 * Math.sin(i * Math.PI / 4)));
      addCap(parts.lamp, [rim], () => SLAB - 0.15, undefined, 1, true);
    }
  }
  for (const transpose of [false, true]) {
    const poly = transpose ? grid.map(([x, z]) => [z, x]) : grid;
    const cross = poly.map(p => p[1]), end = Math.max(...cross) - 0.10;
    const at = transpose ? (a, b) => point(b, a) : point;
    for (let offset = Math.ceil((Math.min(...cross) + 0.1) / 1.35) * 1.35; offset < end; offset += 1.35) {
      const cuts = [];
      for (let i = 0; i < poly.length; i++) {
        const [x, y] = poly[i], [x1, y1] = poly[(i + 1) % poly.length];
        if ((y > offset) !== (y1 > offset)) cuts.push(x + (x1 - x) * (offset - y) / (y1 - y));
      }
      cuts.sort((a, b) => a - b);
      for (let i = 1; i < cuts.length; i += 2) {
        const lo = cuts[i - 1] + 0.09, hi = cuts[i] - 0.09;
        if (hi - lo < 0.16) continue;
        const e = edge(at(lo, offset), at(hi, offset));
        const base = transpose ? 3.74 : 3.75;
        shelf(parts.ribs, e, 0, e.length, -0.069, 0.069, base, true);
        for (const side of [-0.069, 0.069])
          wall(parts.ribs, e.at(side > 0 ? 0 : e.length, side), e.at(side > 0 ? e.length : 0, side), base, SLAB);
      }
    }
  }
}

function storefront(parts, e, tiles) {
  const l = e.length, tile = tiles.ribbon;
  wall(parts.lobby, e.at(0), e.at(l), FLOOR, 3.32, [0, l / tile.tileW], [0, 3 / tile.tileH]);
  const mid = l / 2, bays = Math.max(1, Math.round((mid - 1) / 1.65));
  for (const side of [-1, 1]) {
    const a = side < 0 ? 0 : mid + 1, b = side < 0 ? mid - 1 : l;
    block(parts.brick, e.at, a, b, -0.1, 0.09, FLOOR, 0.86, tiles.gateBrick);
    block(parts.concrete, e.at, a, b, -0.03, 0.135, 0.86, 0.93);
    for (let j = 0; j <= bays; j++) {
      const s = a + (b - a) * j / bays;
      block(parts.trim, e.at, s - 0.034, s + 0.034, -0.05, 0.07, 0.88, 3.34);
    }
    const x = mid + side * 0.12;
    block(parts.metal, e.at, x - 0.022, x + 0.022, 0.06, 0.15, 1.18, 1.61);
  }
  block(parts.trim, e.at, mid - 0.033, mid + 0.033, -0.01, 0.06, FLOOR, 2.65);
  block(parts.trim, e.at, 0, l, -0.03, 0.08, 2.61, 2.69);
  block(parts.brick, e.at, 0, l, -0.11, 0.08, 3.30, SLAB, tiles.gateBrick);
}

function roomBack(parts, e, tiles) {
  const l = e.length, brick = tiles.gateBrick;
  const masonry = (a, b, lo, hi) => wall(parts.brick, e.at(a), e.at(b), lo, hi,
    [a / brick.tileW, b / brick.tileW], [lo / brick.tileH, hi / brick.tileH]);
  const sill = 1.94, head = 3.05;
  masonry(0, l, FLOOR, sill);
  masonry(0, l, head, SLAB);
  block(parts.concrete, e.at, 0, l, -0.02, 0.055, FLOOR, FLOOR + 0.21);
  const bays = Math.max(1, Math.round(l / 6.7)), span = l / bays;
  for (let i = 0; i < bays; i++) {
    const a = span * i + 0.61, b = span * (i + 1) - 0.61;
    masonry(span * i, a, sill, head);
    masonry(b, span * (i + 1), sill, head);
    shelf(parts.concrete, e, a, b, -0.22, 0.06, sill);
    shelf(parts.trim, e, a, b, -0.22, 0, head, true);
    wall(parts.trim, e.at(a), e.at(a, -0.22), sill, head);
    wall(parts.trim, e.at(b, -0.22), e.at(b), sill, head);
    wall(parts.glass, e.at(a, -0.22), e.at(b, -0.22), sill, head,
      [a / tiles.ribbon.tileW, b / tiles.ribbon.tileW], [0.04, 0.15]);
    for (let s = a + 1.25; s < b - 0.2; s += 1.25)
      block(parts.trim, e.at, s - 0.026, s + 0.026, -0.22, -0.14, sill, head);
  }
}

function room(parts, tiles, ring, glazed) {
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], e = edge(p, q);
    if (i === glazed) storefront(parts, e, tiles);
    else if (e.length >= 8) roomBack(parts, e, tiles);
    else wall(parts.brick, p, q, FLOOR, SLAB, [0, e.length / tiles.gateBrick.tileW], [0, (SLAB - FLOOR) / tiles.gateBrick.tileH]);
  });
}

function pier(parts, at) {
  column(parts.pillar, at, 0.37, FLOOR, 3.9, { tileW: 2.325, tileH: 2.5 }, 16);
  column(parts.trim, at, 0.383, FLOOR, 0.42, UNIT, 12);
  const [x, z] = onGrid(at);
  block(parts.ribs, point, x - 0.71, x + 0.71, z - 0.71, z + 0.71, 3.64, 3.81);
}

function bench(parts, e, along) {
  for (const s of [-1.05, 1.05]) block(parts.concrete, e.at, along + s - 0.12, along + s + 0.12, -1.98, -1.47, FLOOR, 0.70);
  for (let i = 0; i < 4; i++) block(parts.timber, e.at, along - 1.49, along + 1.49, -2.03 + 0.16 * i, -1.9 + 0.16 * i, 0.7, 0.79);
}

// The bent BC block contains three podium rooms. The inner edge of the bend is
// the covered way from the B lifts to the space in front of CF.
function bcRooms() {
  const run = edge(point(-47, 200), point(-29, 182));
  const back = point(-28.83, 193.5), front = point(-31.95, 184.6);
  return [
    [run.at(1.65, 8.25), run.at(12.15, 8.25), run.at(12.15, -0.25), run.at(1.65, -0.25)],
    [run.at(12.32, 8.25), back, front, run.at(12.32, -0.25)],
    [back, point(-10.4, 193.5), point(-10.4, 184.6), front]
  ];
}

// Keep the middle of each surveyed corridor open, including east and west
// cross-aisles that meet the long rows of columns near a core.
const crossings = [
  [-47.5, 207.6, -40, 207.6], [-40, 207.6, -26.95, 194.55], [-26.95, 194.55, -9.4, 194.55],
  [-9.4, 194.55, -2.8, 187.8], [-30.4, 181.4, -10.4, 181.4], [-10.4, 181.4, -2.8, 187.8],
  [-3.1, 96.7, 6.2, 96.7], [-2.7, 135.2, -12, 143.6], [-3.1, 187.4, -11.7, 178.1],
  [-3.2, 79.1, -51.2, 78.3], [-9.7, 72.2, -9.5, 79], [116.1, -123.2, 100, -123],
  [115.7, -141.2, 114.4, -194], [90, -140.7, 89.6, -165.6], [18.8, -53.9, 17.6, -93.1],
  [-134.8, 202.6, -87, 202], [-87, 202, -50.5, 165.2], [-50.5, 165.2, -50.8, 160.3],
  [34.9, -54.1, 38.1, -57.3], [38.1, -57.3, 54.6, -57.3], [46.1, -57.3, 43.2, -54.0]
].map(([x, z, a, b]) => edge(point(x, z), point(a, b)));
function clearForWalk(p) {
  return crossings.every(e => {
    const [x, z] = e.at(Math.min(e.length, Math.max(0, e.along(p))));
    return Math.hypot(p[0] - x, p[1] - z) > 1.62;
  });
}

export function addArcade(parts, id, ring, tiles) {
  slab(parts, ring);
  const edges = ring.map((p, i) => edge(p, ring[(i + 1) % ring.length]));
  const closed = id === "BC" ? bcRooms() : [];
  for (const box of closed) room(parts, tiles, box, 2);
  for (const [w, n, e, s, side, garden] of rooms[id] || []) {
    const box = [point(w, s), point(e, s), point(e, n), point(w, n)];
    closed.push(box);
    const front = "SENW".indexOf(side);
    if (garden) addUGarden(parts, box, front, garden, FLOOR, SLAB);
    else room(parts, tiles, box, front);
  }
  if (faceted.has(id)) {
    const inner = offsetRing(ring, 3.2);
    const faces = inner.map((p, i) => edge(p, inner[(i + 1) % inner.length]));
    for (const e of faces) {
      if (e.length > 8) storefront(parts, e, tiles);
      else wall(parts.brick, e.at(0), e.at(e.length), FLOOR, SLAB, [0, e.length / tiles.gateBrick.tileW], [0, 1.6]);
    }
    closed.push(inner);
  }
  for (const e of edges) {
    if (e.length < 13) continue;
    // The Communal Building stair and its lettering fill adjacent bays.
    const entrance = id === "S" && e === edges[1];
    const span = e.length - 5.8, bays = entrance ? 5 : Math.max(1, Math.round(span / 7.0));
    const first = id === "EF" || id === "FJ" ? 2 : 2.8;
    for (let j = 0; j <= bays; j++) {
      const along = first + j * span / bays, at = e.at(along, -1.25);
      if (!inside(at, ring) || !clearForWalk(at) || closed.some(box => inside(at, box))) continue;
      if (id === "N" && inside(at, [point(53, 3), point(73, 3), point(73, -36), point(53, -36)])) continue;
      if (id === "R" && onGrid(at)[1] > -24 && onGrid(at)[1] < -8) continue;
      pier(parts, at);
      if (e.length > 30 && j === 1 && ["PQ","FG","TU","GH","CF","ST","QT"].includes(id)) {
        const centre = along + span / (2 * bays), seat = e.at(centre, -1.75);
        if (clearForWalk(seat) && !closed.some(box => inside(seat, box))) bench(parts, e, centre);
      }
    }
  }
}

// The low metal link from Core J passes the Fong Hall loading lane and follows
// the margin of the Shaw terrace. At the north end it turns towards Block S
// (OSM 223305777). Heights follow the existing ramp and the VA canopy.
function walkwayRoof(parts, a, b, startY, endY, { omitStart = false, omitEnd = false, startTurn = 0, endTurn = 0 } = {}) {
  const line = edge(a, b), span = line.length, bays = Math.ceil(span / 5.1);
  const profile = [[-1.58, 2.98], [-1.13, 3.22], [-0.35, 3.34], [0.35, 3.34], [1.13, 3.22], [1.58, 2.98]];
  const vertex = (s, [d, y], drop = 0) => {
    // Mitre the two flat runs at each elbow. Their profiles share a diagonal
    // rib and a single outer post, leaving the entire inside of the turn clear.
    const shift = s === 0 ? startTurn * d : s === span ? -endTurn * d : 0;
    const [x, z] = line.at(s + shift, d);
    return [x, startY + s / span * (endY - startY) + y - drop, z];
  };
  for (let j = 1; j < profile.length; j++) {
    const p = profile[j - 1], q = profile[j], skin = j === 3 ? parts.skylight : parts.canopy;
    skin.quad(vertex(0, p), vertex(0, q), vertex(span, q), vertex(span, p));
    skin.quad(vertex(0, p, 0.06), vertex(span, p, 0.06), vertex(span, q, 0.06), vertex(0, q, 0.06));
  }
  for (const p of [profile[0], profile[2], profile[3], profile.at(-1)])
    beam(parts.steel, vertex(0, p, 0.053), vertex(span, p, 0.053), 0.115);
  for (let i = 0; i <= bays; i++) {
    if (i === 0 && startTurn) continue;
    const s = i === bays ? span : span * i / bays;
    for (let j = 1; j < profile.length; j++)
      beam(parts.steel, vertex(s, profile[j - 1], 0.037), vertex(s, profile[j], 0.037), 0.094);
    if ((i === 0 && omitStart) || (i === bays && omitEnd)) continue;
    for (const side of [-1, 1]) {
      if (i === bays && side === endTurn) continue;
      const bottom = vertex(s, [1.46 * side, -0.04]);
      beam(parts.steel, bottom, vertex(s, [1.46 * side, 2.97]), 0.118);
      beam(parts.steel, vertex(s, [1.46 * side, 2.39]), vertex(s, [0.88 * side, 3.12]), 0.088);
    }
  }
}

export const LINK_PARTS = ["paving", "canopy", "steel", "skylight", "concrete", "brick"];
export function buildCoveredLinks(tiles) {
  const parts = Object.fromEntries(LINK_PARTS.map(k => [k, new Mesher()]));
  const low = 0.33, high = 4.68;
  const southRun = point(-9.1, 60.1), northRun = point(-9.1, 19.35);
  const j = point(-9.65, 72.4);
  const approach = edge(j, southRun);
  shelf(parts.paving, approach, 0, approach.length, -1.88, 1.88, low);
  walkwayRoof(parts, j, southRun, low, low, { omitStart: true });
  walkwayRoof(parts, southRun, northRun, low, high, { omitStart: true });
  walkwayRoof(parts, northRun, point(-9.48, 13.29), high, high, { omitStart: true, omitEnd: true });

  const corner = point(-9.1, -43.2), north = point(-9.1, -30.03), s = point(18.8, -43.2);
  const cross = edge(corner, s), landing = 3.9;
  block(parts.brick, point, -11.14, -7.09, -45.08, -30.12, 0.21, high - 0.22, tiles.gateBrick);
  block(parts.paving, point, -11.14, -7.09, -45.08, -30.12, high - 0.22, high);
  walkwayRoof(parts, north, corner, high, high, { omitStart: true, endTurn: 1 });
  for (const [a, b] of [[[-11.01, -30.18], [-11.01, -44.97]], [[-11.01, -44.97], [-5.19, -44.97]],
    [[-7.19, -30.18], [-7.19, -41.44]], [[-7.19, -41.44], [-5.19, -41.44]]]) {
    const side = edge(point(...a), point(...b)), count = Math.ceil(side.length / 2.3);
    const post = (i, height) => { const [x, z] = side.at(i * side.length / count); return [x, high + height, z]; };
    for (let i = 0; i <= count; i++) beam(parts.steel, post(i, 0), post(i, 1), 0.064);
    for (const height of [0.46, 1]) beam(parts.steel, post(0, height), post(count, height), 0.065);
  }
  const steps = 26, run = 0.42, finish = landing + steps * run;
  block(parts.brick, cross.at, 2.01, landing, -1.89, 1.89, 0.2, high - 0.22, tiles.gateBrick);
  block(parts.paving, cross.at, 2.01, landing, -1.89, 1.89, high - 0.22, high);
  for (let i = 0; i < steps; i++) {
    const off = landing + i * run, y = high - (i + 1) / steps * (high - low);
    block(parts.concrete, cross.at, off, off + run, -1.89, 1.89, 0.2, y);
    shelf(parts.paving, cross, off, off + run, -1.89, 1.89, y + 0.006);
  }
  for (const side of [-1, 1]) {
    const railPoint = (a, h) => {
      const [x, z] = cross.at(a, side * 1.67);
      return [x, high - (high - low) * (a - landing) / (finish - landing) + h, z];
    };
    for (let i = 0; i <= 5; i++) {
      const a = landing + (finish - landing) * i / 5;
      beam(parts.steel, railPoint(a, -0.19), railPoint(a, 0.88), 0.062);
    }
    beam(parts.steel, railPoint(landing, 0.88), railPoint(finish, 0.88), 0.067);
  }
  shelf(parts.paving, cross, finish, cross.length + 1.89, -1.89, 1.89, low);
  walkwayRoof(parts, corner, cross.at(landing), high, high, { startTurn: 1 });
  walkwayRoof(parts, cross.at(landing), cross.at(finish), high, low, { omitStart: true });
  walkwayRoof(parts, cross.at(finish), s, low, low, { omitStart: true, endTurn: -1 });
  block(parts.paving, point, 16.91, 20.69, -54, -45.09, 0.20, low);
  walkwayRoof(parts, s, point(18.8, -54.2), low, low, { startTurn: -1, omitEnd: true });
  return mergeMeshers(LINK_PARTS.map(k => parts[k]));
}
