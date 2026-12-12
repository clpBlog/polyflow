// Shaw Amenities Building, looking in from the Sun Yat-sen Memorial Square.
// Dimensions are estimates from the podium entrance photograph and TPB plan A/K1/266.
import { Mesher, addCap, beam, block, ccw, column, edge, face, mergeMeshers, offsetRing, pointsOf, shelf, upward, wall } from "./campusGeometry.js";

export const SHAW_AMENITIES_PARTS = ["brick", "glass", "frame", "metal", "concrete", "soffit", "granite", "paving", "canopy", "rail", "green", "roof", "name", "code", "asphalt", "yellow", "lobby"];
const PAVEMENT = 0.33, SOFFIT = 4.74, ROOF = 9.45;
const PODIUM_RISE = 4.35;
const STAIR = { count: 8, rise: 0.156, tread: 0.39, foot: 0.64, halfWidth: 5.1 };

function elevation(mesh, front, lo, hi, offset, bottom, top, tile) {
  wall(mesh, front.at(lo, offset), front.at(hi, offset), bottom, top,
    [lo / tile.tileW, hi / tile.tileW], [bottom / tile.tileH, top / tile.tileH]);
}

function stripAround(mesh, outer, inner, y, down = false) {
  addCap(mesh, [outer, inner], () => y, undefined, 2, down);
}

function addSteps(parts, front, mid) {
  const { count, rise, tread, foot, halfWidth } = STAIR;
  const lo = mid - halfWidth, hi = mid + halfWidth, landing = PAVEMENT + count * rise;
  for (let i = 0; i < count; i++) {
    const nose = foot - i * tread, y = PAVEMENT + (i + 1) * rise;
    block(parts.granite, front.at, lo, hi, nose - tread, nose, PAVEMENT - 0.01, y);
    shelf(parts.concrete, front, lo, hi, nose - 0.065, nose, y + 0.003);
  }
  const back = foot - count * tread;
  block(parts.granite, front.at, lo, hi, -4.45, back, PAVEMENT - 0.01, landing);
  for (const along of [lo + 0.18, mid, hi - 0.18]) {
    const xyz = (offset, height) => {
      const [x, z] = front.at(along, offset);
      return [x, height, z];
    };
    for (const i of [0, 4, 7]) {
      const nose = foot - (i + 0.5) * tread, y = PAVEMENT + (i + 1) * rise;
      beam(parts.rail, xyz(nose, y), xyz(nose, y + 0.87), 0.06);
    }
    const low = xyz(foot - tread / 2, PAVEMENT + rise + 0.87);
    const high = xyz(back + tread / 2, landing + 0.87);
    beam(parts.rail, xyz(foot + 0.19, low[1]), low, 0.065);
    beam(parts.rail, low, high, 0.065);
    beam(parts.rail, high, xyz(back - 0.26, high[1]), 0.065);
  }
}

// The door wall has transom lights and paired metal stiles. Its outer columns are independent.
function addShopfront(parts, tiles, e, entrance) {
  const mid = e.length / 2;
  elevation(parts.lobby, e, 0, e.length, 0, PAVEMENT, SOFFIT, tiles.ribbon);
  block(parts.frame, e.at, 0, e.length, -0.10, 0.05, SOFFIT - 0.47, SOFFIT);
  const bays = Math.round(e.length / 2.05);
  for (let i = 0; i <= bays; i++) {
    const along = e.length * i / bays;
    block(parts.frame, e.at, along - 0.035, along + 0.035, -0.07, 0.07, PAVEMENT, SOFFIT - 0.46);
  }
  const sill = entrance ? PAVEMENT + STAIR.count * STAIR.rise : PAVEMENT;
  for (const y of [sill + 0.13, sill + 2.22]) {
    block(parts.frame, e.at, 0, e.length, 0, 0.07, y, y + 0.065);
  }
  const bay = e.length / bays;
  for (const along of [mid - 1.5 * bay, mid + 0.5 * bay]) {
    block(parts.metal, e.at, along - 0.025, along + 0.025, 0.03, 0.10, sill, sill + 2.22);
    for (const offset of [-0.13, 0.13]) {
      block(parts.metal, e.at, along + offset - 0.018, along + offset + 0.018, 0.10, 0.17, sill + 0.87, sill + 1.24);
    }
  }
}

// Freestanding barrel canopy running along the plaza side, clear of the stair axis.
function addCoveredWalk(parts, front) {
  const start = -1.26, end = front.length + 0.55;
  const profile = [[0.85, 3.03], [1.53, 3.28], [2.33, 3.41], [3.13, 3.28], [3.81, 3.03]];
  const xyz = (a, [o, y]) => { const [x, z] = front.at(a, o); return [x, y, z]; };
  const skin = ([x, y, z], u, v, thickness = 0) => [x, y - thickness, z, u, v];
  for (let j = 0; j < profile.length - 1; j++) {
    const p = profile[j], q = profile[j + 1];
    const a = xyz(start, p), b = xyz(end, p), c = xyz(end, q), d = xyz(start, q);
    parts.canopy.quad(skin(d, 0, 1), skin(c, 1, 1), skin(b, 1, 0), skin(a, 0, 0));
    parts.canopy.quad(skin(a, 0, 0, 0.065), skin(b, 1, 0, 0.065), skin(c, 1, 1, 0.065), skin(d, 0, 1, 0.065));
  }
  for (const p of [profile[0], profile[4]]) beam(parts.metal, xyz(start, p), xyz(end, p), 0.11);
  for (let i = 0; i <= 12; i++) {
    const a = start + (end - start) * i / 12;
    for (let j = 0; j < profile.length - 1; j++)
      beam(parts.metal, xyz(a, profile[j]), xyz(a, profile[j + 1]), 0.065);
    if (i % 2 === 0) {
      for (const p of [profile[0], profile[4]]) column(parts.metal, front.at(a, p[0]), 0.082, PAVEMENT, p[1], { tileW: 1, tileH: 1 }, 8);
    }
  }
}

function addRoof(parts, tiles, front, ring) {
  const deck = ROOF - 0.26;
  addCap(parts.roof, [ring], () => deck, undefined, 6);
  const inner = offsetRing(ring, 0.22);
  stripAround(parts.concrete, ring, inner, ROOF);
  inner.forEach((p, i) => wall(parts.concrete, inner[(i + 1) % inner.length], p, deck, ROOF));
  for (const [a, b] of [[2.2, 11.0], [12.3, 29.7], [31.1, front.length - 2.1]]) {
    for (const [lo, hi] of [[-36, -26], [-12.4, -2.1]])
      block(parts.green, front.at, a, b, lo, hi, deck, deck + 0.13);
  }
  block(parts.concrete, front.at, 11.8, 30.5, -25.6, -12.9, deck, deck + 0.39);
  block(parts.glass, front.at, 12.0, 30.3, -25.4, -13.1, deck + 0.39, deck + 0.53, tiles.zGlass);
  for (let a = 12.0; a <= 30.4; a += 2.03)
    block(parts.metal, front.at, a, a + 0.065, -25.4, -13.1, deck + 0.53, deck + 0.60);
  for (let o = -25.4; o <= -13; o += 2.46)
    block(parts.metal, front.at, 12, 30.3, o, o + 0.065, deck + 0.53, deck + 0.60);
  for (const a of [2.1, 34]) block(parts.brick, front.at, a, a + 5.1, -23.6, -19.4, deck, deck + 1.56, tiles.gateBrick);
}

function addShrub(mesh, [x, z], y, r) {
  const vertex = (i, radius, height) => {
    const t = -Math.PI * i / 4;
    return [x + radius * Math.cos(t), y + height, z + radius * Math.sin(t)];
  };
  for (let i = 0; i < 8; i++) {
    const a = vertex(i, r, r * 0.27), b = vertex(i + 1, r, r * 0.27);
    const c = vertex(i + 1, r * 0.71, r * 0.71), d = vertex(i, r * 0.71, r * 0.71);
    mesh.quad(vertex(i, r * 0.76, 0), vertex(i + 1, r * 0.76, 0), b, a);
    mesh.quad(a, b, c, d);
    mesh.triangle(d, c, [x, y + r * 0.84, z]);
  }
}

// Against Fong Hall the service street stays at the lower level and enters the
// loading bay under the terrace. The square approaches the upper level from the east.
function addPodium(parts, tiles, ring, east, south) {
  const tile = tiles.gateBrick, top = PODIUM_RISE + PAVEMENT, street = 0.391;
  const lip = 7.2, laneLeft = south.length - 6.87, laneRight = south.length - 1.48;
  const verge = south.length + 5.4, end = 48;
  const xyz = (a, offset, y) => { const [x, z] = south.at(a, offset); return [x, y, z]; };
  const rect = (e, a, b, lo, hi) => [e.at(a, lo), e.at(b, lo), e.at(b, hi), e.at(a, hi)];

  // Masonry abutments stop at the actual opening. Nothing crosses it at eye height.
  block(parts.brick, south.at, 0, laneLeft, -10, lip, 0.21, top - 0.2, tile);
  block(parts.brick, south.at, laneRight, verge, -10, lip, 0.21, top - 0.2, tile);
  block(parts.brick, south.at, laneLeft, laneRight, -10, -9.8, 0.21, top - 0.2, tile);
  block(parts.frame, south.at, laneLeft + 0.15, laneRight - 0.15, -9.80, -9.68, 0.30, top - 0.62);
  for (let y = 0.68; y < top - 0.7; y += 0.25)
    block(parts.metal, south.at, laneLeft + 0.18, laneRight - 0.18, -9.68, -9.66, y, y + 0.022);
  block(parts.concrete, south.at, 0, verge, -10, lip, top - 0.3, top - 0.05);
  shelf(parts.paving, south, 0, verge, 0, lip, top);
  shelf(parts.paving, south, south.length, verge, -0.3, 0, top);
  for (const e of ring.map((p, i) => edge(p, ring[(i + 1) % ring.length]))) {
    if (e.nx < -0.5 || e.nz < -0.5) elevation(parts.brick, e, 0, e.length, 0, 0.22, top, tile);
  }
  // Stone-capped planters protect the terrace edge over the vehicle entrance.
  for (const [a, b] of [[0.35, laneLeft - 5.2], [laneLeft - 4.1, laneRight - 0.4]]) {
    block(parts.brick, south.at, a, b, lip - 1.04, lip, top, top + 0.77, tile);
    block(parts.concrete, south.at, a - 0.035, b + 0.035, lip - 1.08, lip + 0.035, top + 0.77, top + 0.86);
    block(parts.green, south.at, a + 0.12, b - 0.12, lip - 0.92, lip - 0.10, top + 0.86, top + 1.03);
    for (let p = a + 0.8; p < b - 0.25; p += 1.65) addShrub(parts.green, south.at(p, lip - 0.55), top + 1.03, 0.55);
  }

  const road = rect(south, laneLeft, laneRight, -9.8, end + 2);
  addCap(parts.asphalt, [road], () => street, undefined, 4);
  for (const along of [laneLeft + 0.16, laneRight - 0.16])
    shelf(parts.yellow, south, along - 0.04, along + 0.04, -8.2, end + 2, street + 0.006);
  const middle = (laneLeft + laneRight) * 0.5;
  for (let o = -7; o < end; o += 4.8) shelf(parts.concrete, south, middle - 0.06, middle + 0.06, o, o + 1.55, street + 0.008);
  for (const o of [lip + 1.5, lip + 1.8]) shelf(parts.yellow, south, laneLeft + 0.32, laneRight - 0.32, o, o + 0.10, street + 0.009);

  // A rising walk parallels the service street, meeting the terrace around its south corner.
  const slope = offset => top + (offset - lip) / (end - lip) * (PAVEMENT - top);
  const rampVertex = (a, o) => [...xyz(a, o, slope(o)), a / 8, o / 8];
  upward(parts.paving, rampVertex(laneRight, lip), rampVertex(verge, lip), rampVertex(verge, end), rampVertex(laneRight, end));
  const side = (a, o, y) => [...xyz(a, o, y), o / tile.tileW, y / tile.tileH];
  for (const a of [laneRight, verge]) {
    const corners = [side(a, lip, 0.22), side(a, end, 0.22), side(a, end, slope(end)), side(a, lip, slope(lip))];
    parts.brick.quad(...(a === laneRight ? corners : corners.reverse()));
    const inset = a === laneRight ? 0.13 : -0.13;
    for (let i = 0; i <= 11; i++) {
      const o = lip + i * (end - lip) / 11;
      beam(parts.metal, xyz(a + inset, o, slope(o)), xyz(a + inset, o, slope(o) + 0.98), 0.07);
    }
    for (const h of [0.46, 0.98])
      beam(parts.metal, xyz(a + inset, lip, slope(lip) + h), xyz(a + inset, end, slope(end) + h), 0.065);
  }

  // This stair meets the game's plaza grade and leaves an independent level
  // circulation route across the entrance and under the canopy.
  const count = 25, run = 0.41, edgeOfTerrace = 5.38;
  block(parts.brick, east.at, 0, east.length, -0.1, edgeOfTerrace, 0.21, top - 0.09, tile);
  const stairsStart = east.length / 2 - 6.45, stairsEnd = east.length / 2 + 6.45;
  for (let i = 0; i < count; i++) {
    const off = edgeOfTerrace + i * run, height = top - i * (top - 0.24) / count;
    block(parts.granite, east.at, stairsStart, stairsEnd, off, off + run, 0.20, height);
  }
  for (const [a, b] of [[0.65, stairsStart], [stairsEnd, east.length - 0.65]]) {
    for (let tier = 0; tier < 3; tier++) {
      const inner = edgeOfTerrace + tier * count * run / 3, outer = inner + count * run / 3;
      const coping = top - (tier + 0.45) * (top - 0.24) / 3;
      block(parts.brick, east.at, a, b, inner, outer, 0.2, coping, tile);
      block(parts.concrete, east.at, a, b, inner, outer, coping, coping + 0.11);
      block(parts.green, east.at, a + 0.22, b - 0.22, inner + 0.22, outer - 0.22, coping + 0.11, coping + 0.15);
      for (let p = a + 1.2 + 0.5 * (tier % 2); p < b - 0.65; p += 2.3)
        addShrub(parts.green, east.at(p, (inner + outer) / 2), coping + 0.15, 0.85 + 0.14 * Math.sin(p));
    }
  }
  for (const along of [stairsStart + 0.28, stairsEnd - 0.28]) {
    const rail = (i, dy) => {
      const [x, z] = east.at(along, edgeOfTerrace + (i + 0.5) * run);
      return [x, top - i * (top - 0.24) / count + dy, z];
    };
    for (const i of [0, 6, 12, 18, 24]) beam(parts.metal, rail(i, 0), rail(i, 0.91), 0.07);
    beam(parts.metal, rail(0, 0.91), rail(24, 0.91), 0.065);
  }
  // Clear the narrow pavement beside Fong Hall along with the carriageway.
  return [rect(south, laneLeft - 2.9, verge + 0.3, -0.1, end + 2), rect(south, -0.2, verge, -0.1, lip + 0.2),
    rect(east, -0.2, east.length + 0.2, -1, edgeOfTerrace + count * run)];
}

export function buildShawAmenities(building, tiles) {
  const parts = Object.fromEntries(SHAW_AMENITIES_PARTS.map(name => [name, new Mesher()]));
  const ring = ccw(pointsOf(building.volumes[0].r[0]));
  const edges = ring.map((p, i) => edge(p, ring[(i + 1) % ring.length]));
  const east = edges.reduce((a, b) => a.nx > b.nx ? a : b);
  const south = edges.reduce((a, b) => a.nz > b.nz ? a : b);
  const lobby = offsetRing(ring, i => edges[i] === east ? 4.45 : edges[i] === south ? 3.25 : 0.46);
  const glass = offsetRing(ring, 0.32);
  for (const [i, e] of edges.entries()) {
    const k = (i + 1) % ring.length, wallEdge = edge(lobby[i], lobby[k]);
    if (e === east || e === south) {
      addShopfront(parts, tiles, wallEdge, e === east);
      const bays = Math.round(e.length / 6.5);
      for (let j = 0; j < bays; j++) {
        const along = 1.05 + j * (e.length - 2.1) / bays;
        if (e === east && Math.abs(along - e.length / 2) < STAIR.halfWidth) continue;
        column(parts.concrete, e.at(along, -0.81), 0.29, 0.22, SOFFIT, tiles.zStone, 16);
      }
    } else {
      elevation(parts.brick, wallEdge, 0, wallEdge.length, 0, 0.22, SOFFIT, tiles.gateBrick);
    }
    elevation(parts.brick, e, 0, e.length, 0, SOFFIT, 6.06, tiles.gateBrick);
    const w = edge(glass[i], glass[k]);
    elevation(parts.glass, w, 0, w.length, 0, 6.06, 7.95, tiles.ribbon);
    elevation(parts.brick, e, 0, e.length, 0, 7.95, ROOF, tiles.gateBrick);
  }
  stripAround(parts.concrete, ring, glass, 6.06);
  stripAround(parts.concrete, ring, glass, 7.95, true);
  const apron = offsetRing(ring, i => edges[i] === east ? -5.4 : 0);
  addCap(parts.paving, [apron], () => PAVEMENT, undefined, 8);
  addCap(parts.soffit, [ring], () => SOFFIT, undefined, 1.05, true);
  addSteps(parts, east, east.length / 2);
  addCoveredWalk(parts, east);
  face(parts.name, south.at(south.length - 9.8, 0.025), south.at(south.length - 0.65, 0.025), 8.06, 9.31);
  face(parts.code, east.at(0.58, 0.025), east.at(2.22, 0.025), 4.97, 5.92);
  addRoof(parts, tiles, east, ring);
  for (const mesh of Object.values(parts)) {
    for (let i = 1; i < mesh.position.length; i += 3) mesh.position[i] += PODIUM_RISE;
  }
  const clearings = addPodium(parts, tiles, ring, east, south);
  const geometry = mergeMeshers(SHAW_AMENITIES_PARTS.map(name => parts[name]));
  geometry.userData.clearings = clearings;
  return geometry;
}
