// Hand-detailed models placed on their OpenStreetMap footprints: the Jockey Club Innovation
// Tower (Zaha Hadid, 76 m), Block Z and the red-brick teaching wings. Li Ka Shing Tower is in
// campusTower.js, the library and University Square in campusSquare.js.
import { addLuiCheWoo, addCommunalBuilding, addWingReveals } from "./campusStreet.js";
import { WING_PARTS, addArcade, hasArcade } from "./campusArcades.js";
import { addCorePStair } from "./campusCoreLobbies.js";
import { innovationOpening, isApproachJoint, terraceOutline } from "./campusInnovationGarden.js";
import { stationPrint } from "./campusStationDetails.js";
import { Mesher, addCap, addRoof, addWalls, block, ccw, centroid, clipRing, column, edge, edgeRuns, mergeMeshers, nearBoundary, outsideEdges, pointsOf, prism, roofHeight, roundCorners, shelf, smooth, wall } from "./campusGeometry.js";

/**
 * Storey bands around the outside edges of a ring: a solid band (spandrel or louvre) standing
 * proud, glass recessed `depth` behind it up to the next band, and a parapet band under the roof.
 */
export function addBands(out, ring, outside, options) {
  const { from, floorHeight, depth, roofAt, band, bend = () => 0, deform = (x, y, z) => [x, y, z], step = 3, parapet = 1.3, tiles = {} } = options;
  const vertex = (x, y, z, s, tile) => {
    const [X, Y, Z] = deform(x, y, z);
    return [X, Y, Z, tile ? s / tile.tileW : 0, tile ? Y / tile.tileH : 0];
  };
  for (const samples of edgeRuns(ring, outside, step)) {
    for (let j = 0; j < samples.length - 1; j++) {
      const a = samples[j], b = samples[j + 1];
      const roofA = roofAt([a.x, a.z]), roofB = roofAt([b.x, b.z]);
      const capA = roofA - parapet, capB = roofB - parapet;
      const ia = [a.x + a.nx * depth, a.z + a.nz * depth], ib = [b.x + b.nx * depth, b.z + b.nz * depth];
      const outer = (point, y, s, tile) => vertex(point.x, y, point.z, s, tile);
      const inner = (point, y, s, tile) => vertex(point[0], y, point[1], s, tile);
      for (let k = 0; from + k * floorHeight < Math.max(capA, capB); k++) {
        const base = from + k * floorHeight;
        const a0 = Math.min(base + bend(k, a.s), capA), b0 = Math.min(base + bend(k, b.s), capB);
        const a1 = Math.min(a0 + band(k, a.s), capA), b1 = Math.min(b0 + band(k, b.s), capB);
        const a2 = Math.max(a1, Math.min(base + floorHeight + bend(k + 1, a.s), capA));
        const b2 = Math.max(b1, Math.min(base + floorHeight + bend(k + 1, b.s), capB));
        if (a1 - a0 > 0.02 || b1 - b0 > 0.02) {
          const t = tiles.band;
          out.band.quad(outer(a, a0, a.s, t), outer(b, b0, b.s, t), outer(b, b1, b.s, t), outer(a, a1, a.s, t));
          out.band.quad(outer(a, a1, a.s, t), outer(b, b1, b.s, t), inner(ib, b1, b.s, t), inner(ia, a1, a.s, t));
          out.band.quad(inner(ia, a0, a.s, t), inner(ib, b0, b.s, t), outer(b, b0, b.s, t), outer(a, a0, a.s, t));
        }
        if (a2 - a1 > 0.02 || b2 - b1 > 0.02) {
          const t = tiles.glass;
          const corners = [inner(ia, a1, a.s, t), inner(ib, b1, b.s, t), inner(ib, b2, b.s, t), inner(ia, a2, a.s, t)];
          // Pin the entire roller blind to the reveal even where the parapet cuts a row short.
          if (options.paneRows) corners.forEach((p, i) => { p[4] = (k + (i > 1 ? 1 : 0)) / options.paneRows; });
          out.glass.quad(...corners);
        }
      }
      const t = tiles.parapet;
      out.parapet.quad(outer(a, capA, a.s, t), outer(b, capB, b.s, t), outer(b, roofB, b.s, t), outer(a, roofA, a.s, t));
      out.parapet.quad(inner(ia, capA, a.s, t), inner(ib, capB, b.s, t), outer(b, capB, b.s, t), outer(a, capA, a.s, t));
    }
  }
}

/** Vertical walls along the outside edges between two heights (deformed like the bands). */
function addPlainWalls(mesher, ring, outside, bottom, top, deform, tile) {
  for (const samples of edgeRuns(ring, outside, 1e6)) {
    for (let j = 0; j < samples.length - 1; j++) {
      const a = samples[j], b = samples[j + 1];
      const v = (point, y) => { const [x, Y, z] = deform(point.x, y, point.z); return [x, Y, z, point.s / tile.tileW, Y / tile.tileH]; };
      mesher.quad(v(a, bottom), v(b, bottom), v(b, top), v(a, top));
    }
  }
}

// Enclosed podium passage inside Anita Chan Lai Ling Building from the footbridge stairs to Core P.
function addAnitaChanCorridor({ brick, glass, concrete, paving }, passage, frontage, masonry, glassTile) {
  const right = passage.path.slice(1);
  if (right.length < 3) return;
  const first = edge(right[0], right[1]);
  const start = first.at(Math.min(2.38, first.length * 0.6));
  // Stop at the surveyed junction before the circular Core P lobby portal.
  const route = [start, ...right.slice(1, -1)];
  if (route.length < 2) return;
  const w = passage.halfWidth + 0.28;
  const floor = (passage.lobbyFloor ?? passage.floor + 1.085) - 0.02, soffit = passage.soffit + 0.02;
  const leftWall = route.map((pt, i) => {
    const prev = route[Math.max(0, i - 1)], next = route[Math.min(route.length - 1, i + 1)];
    const len = Math.hypot(next[0] - prev[0], next[1] - prev[1]) || 1;
    const dx = (next[0] - prev[0]) / len, dz = (next[1] - prev[1]) / len;
    return [pt[0] + dz * w, pt[1] - dx * w];
  });
  const rightWall = route.map((pt, i) => {
    const prev = route[Math.max(0, i - 1)], next = route[Math.min(route.length - 1, i + 1)];
    const len = Math.hypot(next[0] - prev[0], next[1] - prev[1]) || 1;
    const dx = (next[0] - prev[0]) / len, dz = (next[1] - prev[1]) / len;
    // Flare out at the drum so the full-width notice case clears the right jamb.
    const width = i === route.length - 1 ? 3.79 : w;
    return [pt[0] - dz * width, pt[1] + dx * width];
  });

  const drawCorridorWall = (A, B) => {
    const seg = edge(A, B);
    if (seg.length < 0.2) return;
    const strip = (surface, tile, a, b, off, y0, y1) =>
      wall(surface, seg.at(a, off), seg.at(b, off), y0, y1,
        [a / tile.tileW, b / tile.tileW], [y0 / tile.tileH, y1 / tile.tileH]);
    if (seg.length < 4.2) {
      strip(brick, masonry, 0, seg.length, 0, floor, soffit);
      return;
    }
    const bays = Math.max(1, Math.round(seg.length / 5.2)), pitch = seg.length / bays;
    strip(brick, masonry, 0, seg.length, 0, floor, floor + 1.05);
    strip(brick, masonry, 0, seg.length, 0, soffit - 0.55, soffit);
    let cursor = 0;
    for (let i = 0; i < bays; i++) {
      const winA = i * pitch + 0.85, winB = (i + 1) * pitch - 0.85;
      if (winB <= winA + 0.4) continue;
      strip(brick, masonry, cursor, winA, 0, floor + 1.05, soffit - 0.55);
      wall(brick, seg.at(winA, 0), seg.at(winA, -0.18), floor + 1.05, soffit - 0.55);
      wall(brick, seg.at(winB, -0.18), seg.at(winB, 0), floor + 1.05, soffit - 0.55);
      strip(glass, glassTile, winA, winB, -0.18, floor + 1.05, soffit - 0.55);
      shelf(concrete, seg, winA, winB, -0.18, 0, floor + 1.05);
      cursor = winB;
    }
    if (cursor < seg.length) strip(brick, masonry, cursor, seg.length, 0, floor + 1.05, soffit - 0.55);
  };

  for (let i = 0; i < route.length - 1; i++) {
    drawCorridorWall(leftWall[i], leftWall[i + 1]);
    drawCorridorWall(rightWall[i + 1], rightWall[i]);
    const ring = [leftWall[i], leftWall[i + 1], rightWall[i + 1], rightWall[i]];
    addCap(paving, [ccw(ring)], () => floor, undefined, 4.8);
    addCap(concrete, [ccw(ring)], () => soffit, undefined, 4.8, true);
  }
  // Seal the north jambs into Core P's wider brick lobby portal.
  const endSeg = edge(route.at(-2), route.at(-1));
  const endAt = side => [route.at(-1)[0] + endSeg.uz * side, route.at(-1)[1] - endSeg.ux * side];
  wall(brick, endAt(3.85), leftWall.at(-1), floor, soffit);
  wall(brick, rightWall.at(-1), endAt(-3.85), floor, soffit);

  // Connect the corridor mouth cleanly to the recessed podium wall behind the bridge frontage.
  if (frontage) {
    const back = -2.42;
    const leftMouth = frontage.along(leftWall[0]), rightMouth = frontage.along(rightWall[0]);
    const lo = Math.min(leftMouth, rightMouth), hi = Math.max(leftMouth, rightMouth);
    wall(brick, frontage.at(lo, back), leftWall[0], floor, soffit);
    wall(brick, rightWall[0], frontage.at(hi, back), floor, soffit);
  }
}

/**
 * Anita Chan Lai Ling Building. The elevations meeting the station bridge have full-height
 * vertical red-brick blades with narrow recessed floor windows and a brick parapet, above a
 * covered podium colonnade and enclosed corridor leading inland to the circular Core P.
 * Groups: 0 brick, 1 glazing, 2 roof, 3 metal sills, 4 concrete soffits/spandrels, 5 podium paving.
 */
export function buildAnitaChanBuilding(building, tiles, passage) {
  const brick = new Mesher(), glass = new Mesher(), roof = new Mesher(), metal = new Mesher();
  const concrete = new Mesher(), paving = new Mesher();
  const masonry = tiles.gateBrick || tiles.plainBrick;
  let frontage;
  for (const volume of building.volumes) {
    const rings = volume.r.map(pointsOf), ring = ccw(rings[0]);
    const top = volume.h, roofDeck = top - 0.35, parapetBase = top - 1.18;
    const recess = -0.46, spandrelDepth = -0.22;
    const sides = ring.map((p, i) => edge(p, ring[(i + 1) % ring.length]));
    frontage ??= sides.find(side => side.length > 10 && side.nx > 0.35 && side.nz > 0.8);
    addCap(roof, rings, () => roofDeck);
    for (const side of sides) {
      const isFront = Boolean(passage && side === frontage);
      const isSkylightFlank = Boolean(passage && side.length > 10 && side.nx < -0.7 && side.nz > 0.3);
      const podiumSoffit = isFront ? passage.soffit : 0;
      const sill = isFront
        ? Math.min(podiumSoffit + 0.38, parapetBase - 1.2)
        : Math.min(isSkylightFlank ? passage.floor + 1.15 : volume.b + 3.8, parapetBase - 1.2);
      const strip = (surface, tile, a, b, offset, y0, y1) =>
        wall(surface, side.at(a, offset), side.at(b, offset), y0, y1,
          [a / tile.tileW, b / tile.tileW], [y0 / tile.tileH, y1 / tile.tileH]);
      const pier = (start, end, bottom) => {
        strip(brick, masonry, start, end, 0, bottom, parapetBase);
      };

      // Continuous top brick parapet and concrete coping across every elevation.
      strip(brick, masonry, 0, side.length, 0, parapetBase, top);
      strip(brick, masonry, side.length, 0, -0.34, roofDeck, top);
      shelf(concrete, side, 0, side.length, -0.36, 0.03, top);

      if (isFront) {
        const deckY = passage.floor, lobbyY = passage.lobbyFloor ?? deckY + 1.085, back = -2.42;
        strip(brick, masonry, 0, side.length, 0, volume.b, deckY);
        strip(brick, masonry, 0, side.length, 0, podiumSoffit, sill);
        shelf(concrete, side, 0, side.length, back - 0.18, 0, podiumSoffit, true);
        const stairAt = side.along(passage.path[1] || passage.path[0]);
        const openL = Math.max(0.9, stairAt - passage.halfWidth - 0.28);
        const openR = Math.min(side.length - 0.9, stairAt + passage.halfWidth + 0.28);
        // Colonnade corner piers and recessed podium facade flanking the staircase mouth.
        for (const [p0, p1] of [[0, Math.min(1.05, openL)], [Math.max(openR, 10.1), Math.min(side.length, 10.95)], [side.length - 0.95, side.length]]) {
          if (p1 - p0 > 0.25) block(brick, side.at, p0, p1, -0.78, 0, deckY, podiumSoffit, masonry);
        }
        if (openL > 0.2) {
          strip(brick, masonry, 0, openL, back, deckY, podiumSoffit);
          shelf(paving, side, 0, openL, back, 0, deckY + 0.01);
        }
        if (side.length - openR > 0.6) {
          shelf(paving, side, openR, side.length, back, 0, deckY + 0.01);
          strip(brick, masonry, openR, side.length, back, deckY, lobbyY + 0.95);
          strip(brick, masonry, openR, side.length, back, podiumSoffit - 0.55, podiumSoffit);
          strip(glass, tiles.ribbon, openR + 0.35, side.length - 0.35, back - 0.14, lobbyY + 0.95, podiumSoffit - 0.55);
          strip(brick, masonry, openR, openR + 0.35, back, lobbyY + 0.95, podiumSoffit - 0.55);
          strip(brick, masonry, side.length - 0.35, side.length, back, lobbyY + 0.95, podiumSoffit - 0.55);
          shelf(concrete, side, openR + 0.35, side.length - 0.35, back - 0.14, back, lobbyY + 0.95);
        }
      } else {
        if (side.length < 4.5) {
          pier(0, side.length, volume.b);
          continue;
        }
        strip(brick, masonry, 0, side.length, 0, volume.b, sill);
      }

      const bays = Math.max(1, Math.round(side.length / 2.85)), pitch = side.length / bays;
      const slot = Math.min(0.62, pitch * 0.22);
      let pierStart = 0;
      for (let i = 0; i < bays; i++) {
        const center = (i + 0.5) * pitch, left = center - slot / 2, right = center + slot / 2;
        pier(pierStart, left, sill);
        wall(brick, side.at(left), side.at(left, recess), sill, parapetBase,
          [0, -recess / masonry.tileW], [sill / masonry.tileH, parapetBase / masonry.tileH]);
        wall(brick, side.at(right, recess), side.at(right), sill, parapetBase,
          [0, -recess / masonry.tileW], [sill / masonry.tileH, parapetBase / masonry.tileH]);
        strip(glass, tiles.ribbon, left, right, recess, sill, parapetBase);
        shelf(metal, side, left, right, recess, 0, sill);
        shelf(brick, side, left, right, recess, 0, parapetBase, true);
        for (let y = volume.b + 4; y < parapetBase - 0.8; y += 4) {
          if (y - 0.34 <= sill + 0.45) continue;
          strip(concrete, masonry, left, right, spandrelDepth, y - 0.34, y + 0.34);
          shelf(metal, side, left, right, recess, spandrelDepth, y + 0.34);
          shelf(concrete, side, left, right, recess, spandrelDepth, y - 0.34, true);
        }
        pierStart = right;
      }
      pier(pierStart, side.length, sill);
    }
  }
  let geometry = mergeMeshers([brick, glass, roof, metal, concrete, paving]);
  if (passage) {
    geometry = openWingPassage(geometry, passage);
    const lining = { brick: new Mesher(), glass: new Mesher(), roof: new Mesher(), metal: new Mesher(), concrete: new Mesher(), paving: new Mesher() };
    addAnitaChanCorridor(lining, passage, frontage, masonry, tiles.ribbon);
    const combined = [brick, glass, roof, metal, concrete, paving].map((_, idx) => {
      const out = new Mesher();
      return out;
    });
    const appendGeo = (geo) => {
      const { position, uv } = geo.attributes;
      for (const { start, count, materialIndex } of geo.groups) {
        const target = combined[materialIndex];
        if (!target) continue;
        for (let i = start; i < start + count; i += 3) {
          target.triangle(
            [position.getX(i), position.getY(i), position.getZ(i), uv.getX(i), uv.getY(i)],
            [position.getX(i + 1), position.getY(i + 1), position.getZ(i + 1), uv.getX(i + 1), uv.getY(i + 1)],
            [position.getX(i + 2), position.getY(i + 2), position.getZ(i + 2), uv.getX(i + 2), uv.getY(i + 2)]
          );
        }
      }
      geo.dispose();
    };
    appendGeo(geometry);
    appendGeo(mergeMeshers([lining.brick, lining.glass, lining.roof, lining.metal, lining.concrete, lining.paving]));
    geometry = mergeMeshers(combined);
  }
  return geometry;
}

/**
 * Jockey Club Innovation Tower: white aluminium louvres that thicken, thin and ripple floor by
 * floor around recessed blue glass, a glazed terrace, a base that narrows towards
 * the north so the southern nose cantilevers, and the sloped tops OSM records for each part.
 * Groups: 0 louvres, 1 glass, 2 concrete, 3 roof.
 */
export function buildInnovationTower(building, tiles) {
  const louvre = new Mesher(), glass = new Mesher(), concrete = new Mesher(), roof = new Mesher();
  const towers = building.volumes.filter((volume) => volume.h >= 40);
  const podium = building.volumes.filter((volume) => volume.h < 40);
  // Zaha Hadid's tower flows: round every outside corner, keeping corners the parts share.
  const sharp = towers.map((volume) => pointsOf(volume.r[0]));
  const rings = sharp.map((ring, k) => roundCorners(ring, (point) => sharp.some((other, j) => j !== k && nearBoundary(point, other, 0.8)), 7));
  const roofs = towers.map((volume, i) => roofHeight(volume, rings[i], volume.h, 1));
  const outside = outsideEdges(rings, roofs);
  const north = rings.reduce((best, ring) => (centroid(ring)[1] < centroid(best)[1] ? ring : best));
  const [cx, cz] = centroid(north);
  const deform = (x, y, z) => {
    const f = 0.8 + 0.2 * smooth(8, 36, y);
    return [cx + (x - cx) * f, y, cz + (z - cz) * f];
  };
  rings.forEach((ring, i) => {
    const seed = i * 1.7 + 0.4;
    addBands({ band: louvre, glass, parapet: louvre }, ring, outside[i], {
      from: 9, floorHeight: 4.8, depth: 0.9, roofAt: roofs[i], deform, parapet: 1.4, tiles: { glass: tiles.vGlass },
      band: (k, s) => (k === 0 ? 0.35 : k === 1 ? 3.5 : 1.15 + 0.55 * (0.5 + 0.5 * Math.sin(k * 0.9 + seed)) + 0.22 * Math.sin(s / 9 + k)),
      bend: (k, s) => 0.95 * smooth(1.5, 4, k) * Math.sin((s / 58) * Math.PI * 2 + k * 0.55 + seed)
    });
    addPlainWalls(concrete, ring, outside[i], 0, 9, deform, tiles.plainBrick);
    addCap(roof, [ring], roofs[i]);
  });
  for (const volume of podium) {
    // The inclined part and the broad stair beside it are built in campusInnovationGarden.
    if (volume.skillion) continue;
    const ring = terraceOutline(pointsOf(volume.r[0]));
    addWalls(concrete, { ...volume, r: [ring.flat()] }, tiles.plainBrick);
    addCap(concrete, [ring], () => volume.h);
    // The long retaining wall by the pool has two courses of ribbon windows.
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length], e = edge(p, q);
      if (e.length < 9 || Math.max(p[1], q[1]) < -92 || isApproachJoint(p, q)) return;
      for (const base of [volume.h - 4.16, volume.h - 8.26]) {
        wall(glass, e.at(0.5, 0.04), e.at(e.length - 0.5, 0.04), base + 0.55, base + 3.34,
          [0, (e.length - 1) / tiles.vGlass.tileW], [0, 0.25]);
        for (const h of [0.48, 3.35]) block(louvre, e.at, 0.4, e.length - 0.4, 0.02, 0.29, base + h, base + h + 0.086);
      }
    });
  }
  const shell = mergeMeshers([louvre, glass, concrete, roof]);
  const terrace = podium.find(volume => !volume.skillion);
  // The inclined glazing, its projecting sill and the door recess share one cut.
  return terrace ? openWingPassage(shell, innovationOpening(terrace.h)) : shell;
}

/** Horizontal sun-shade fins projecting `depth` metres at every storey (Shirley Chan Building). */
function addFins(mesher, ring, from, top, floorHeight, depth, thickness) {
  for (const samples of edgeRuns(ring, ring.map(() => true), 1e6)) {
    for (let j = 0; j < samples.length - 1; j++) {
      const a = samples[j], b = samples[j + 1];
      const oa = [a.x - a.nx * depth, a.z - a.nz * depth], ob = [b.x - b.nx * depth, b.z - b.nz * depth];
      for (let y = from + floorHeight - 0.45; y < top - 1.5; y += floorHeight) {
        const lo = y - thickness;
        mesher.quad([oa[0], y, oa[1]], [ob[0], y, ob[1]], [b.x, y, b.z], [a.x, y, a.z]);              // top (seen from above)
        mesher.quad([a.x, lo, a.z], [b.x, lo, b.z], [ob[0], lo, ob[1]], [oa[0], lo, oa[1]]);          // underside
        mesher.quad([oa[0], lo, oa[1]], [ob[0], lo, ob[1]], [ob[0], y, ob[1]], [oa[0], y, oa[1]]);    // leading edge
      }
    }
  }
}

// Split a textured face by a plane, interpolating the UVs on the new edge as well as XYZ.
function splitPassageFace(face, distance) {
  const inside = [], outside = [];
  let a = face.at(-1), da = distance(a);
  for (const b of face) {
    const db = distance(b);
    if ((da < 0) !== (db < 0)) {
      const t = da / (da - db), cut = a.map((v, i) => v + (b[i] - v) * t);
      inside.push(cut); outside.push(cut);
    }
    (db < 0 ? outside : inside).push(b);
    a = b; da = db;
  }
  return [inside, outside];
}

/** Open a covered walk through masonry and recessed glass, including oblique wall crossings.
 * The supplied non-indexed campus geometry is consumed; its material slots and UVs are preserved.
 */
export function openWingPassage(geometry, { path, halfWidth, floor, soffit }, frontage) {
  const segments = path.slice(1).map((end, i) => edge(path[i], end));
  // Extend the two cut volumes to their outer miter at each bend. Square-ended spans would
  // otherwise leave a thin wedge of masonry at the junction between Block P and its round core.
  const miter = (a, b) => a && b ? halfWidth * Math.min(1,
    Math.abs(a.ux * b.uz - a.uz * b.ux) / Math.max(0.001, 1 + a.ux * b.ux + a.uz * b.uz)) : 0;
  const spans = segments.map((e, i) => [e.at(-miter(segments[i - 1], e)),
    e.at(e.length + miter(e, segments[i + 1])), halfWidth]);
  if (frontage) spans.push([frontage.at(-0.7), frontage.at(frontage.length + 0.7), frontage.depth ?? 0.85]);
  const corridors = spans.map(([start, end, width]) => {
    const e = edge(start, end);
    const along = ([x, , z]) => (x - start[0]) * e.ux + (z - start[1]) * e.uz;
    const across = ([x, , z]) => (x - start[0]) * e.nx + (z - start[1]) * e.nz;
    return [point => point[1] - floor, point => soffit - point[1], along, point => e.length - along(point),
      point => width + across(point), point => width - across(point)];
  });
  const { position, uv } = geometry.attributes;
  const parts = [];
  for (const { start, count, materialIndex } of geometry.groups) {
    const part = parts[materialIndex] ??= new Mesher();
    for (let i = start; i < start + count; i += 3) {
      let faces = [[i, i + 1, i + 2].map(k => [position.getX(k), position.getY(k), position.getZ(k), uv.getX(k), uv.getY(k)])];
      for (const planes of corridors) {
        const kept = [];
        for (const face of faces) {
          if (planes.some(test => face.every(point => test(point) < 0))) {
            kept.push(face);
            continue;
          }
          let remaining = face;
          for (const test of planes) {
            const [inside, outside] = splitPassageFace(remaining, test);
            if (outside.length >= 3) kept.push(outside);
            remaining = inside;
            if (remaining.length < 3) break;
          }
        }
        faces = kept;
      }
      for (const face of faces) {
        for (let j = 1; j < face.length - 1; j++) part.triangle(face[0], face[j], face[j + 1]);
      }
    }
  }
  geometry.dispose();
  return mergeMeshers(parts);
}

/**
 * A PolyU teaching wing: each storey is a band of warm brick standing proud of a deep, dark ribbon
 * window (about a third of the storey), finished with a brick parapet. Groups: 0 brick,
 * 1 ribbon glass, 2 roof, 3 metal, 4 concrete, 5 paving, then arcade details.
 */
export function buildWing(building, tiles, { glassShare = 0.36, fins = false, passage } = {}) {
  if (building.id === "P") return buildAnitaChanBuilding(building, tiles, passage);
  const parts = Object.fromEntries(WING_PARTS.map(key => [key, new Mesher()]));
  const { brick, glass, roof, metal } = parts;
  for (const volume of building.volumes) {
    const rings = volume.r.map(pointsOf), id = building.id;
    const arcade = hasArcade(id) && volume.b === 0 && volume.h > 4;
    const brickTile = arcade ? tiles.gateBrick || tiles.plainBrick : tiles.plainBrick;
    if (arcade) addArcade(parts, id, rings[0], { ...tiles, gateBrick: brickTile });
    const from = arcade ? 4 : volume.b;
    const top = id === "S" ? 13.25 : volume.h;
    const parapet = id === "S" ? 1.85 : id === "DE" ? 2.65 : 1.2;
    const rows = id === "S" ? 2 : id === "DE" ? 5 : Math.floor((top - from) / 4);
    const floorHeight = id === "S" || id === "DE" ? (top - from - parapet) / rows : 4;
    const pane = id === "DE" ? 1.29 : id === "S" ? 1.64 : floorHeight * glassShare;
    const depth = arcade ? 0.23 : 0.55;
    // At a 4 m pitch the last parapet already occupies the last window position.
    const complete = Math.floor((top - from - parapet + 1e-6) / floorHeight);
    for (const ring of rings) {
      addBands({ band: brick, glass: arcade ? parts.panes : glass, parapet: brick }, ring, ring.map(() => true), {
        from, floorHeight, depth, roofAt: () => top, parapet, step: 1e6, paneRows: arcade ? 4 : 0,
        band: () => floorHeight - pane, tiles: { band: brickTile, glass: tiles.ribbon, parapet: brickTile }
      });
      if (arcade) addWingReveals(parts, ring, top, floorHeight, pane, complete, depth);
    }
    addRoof(roof, { ...volume, h: top });
    if (fins) addFins(metal, rings[0], from, top, floorHeight, 1.3, 0.16);
    if (id === "TU") {
      const { at, length } = edge(rings[0][13], rings[0][14]), mid = length / 2;
      wall(parts.yip, at(mid - 9.82, 0.083), at(mid + 9.82, 0.083), top - 3.02, top - 1.64);
    }
    if (id === "DE") addLuiCheWoo(parts, rings[0], top);
    if (id === "S") addCommunalBuilding(parts, rings[0], top, brickTile);
  }
  const geometry = mergeMeshers(WING_PARTS.map(key => parts[key]));
  return passage ? openWingPassage(geometry, passage) : geometry;
}

// Podium lobby of the circular Core P, photographed in the university's N001–N003 route guide.
// The small green exit sign sits above the open dark-framed doors. The big white P is on brick.
export const CORE_P_LOBBY_PARTS = ["brick", "white", "door", "metal", "exit", "interior", "name", "pPrint", "pSteel", "pLamp"];
export function buildCorePLobby(building, passage, tiles) {
  const parts = CORE_P_LOBBY_PARTS.map(() => new Mesher());
  const [brick, white, door, metal, exit, interior, name, print, steel, lamp] = parts;
  const [mouth, centre] = passage.path.slice(-2), axis = edge(centre, mouth);
  const front = edge(mouth, axis.at(axis.length, -1));
  const floor = passage.lobbyFloor ?? passage.floor + 1.06, ceiling = passage.soffit;
  const ring = pointsOf(building.volumes[0].r[0]);
  // Follow the surveyed facets of the drum, even where the portal crosses a corner.
  const profile = ring.map(p => [front.along(p), (p[0] - mouth[0]) * front.nx + (p[1] - mouth[1]) * front.nz]);
  function outer(s) {
    let closest = -Infinity;
    for (let i = 0; i < profile.length; i++) {
      const [a, d] = profile[i], [b, e] = profile[(i + 1) % profile.length];
      if (s < Math.min(a, b) || s > Math.max(a, b) || Math.abs(a - b) < 1e-8) continue;
      closest = Math.max(closest, d + (e - d) * (s - a) / (b - a));
    }
    return closest;
  }
  const jamb = 0.95, span = Math.min(3.85, passage.halfWidth + 1.05);
  const marks = [-span, -jamb, jamb, span, ...profile.map(([s]) => s).filter(s => s > -span && s < span)]
    .sort((a, b) => a - b);
  const brickTile = tiles.gateBrick || tiles.plainBrick;
  const doorHead = floor + 2.14;
  for (let i = 1; i < marks.length; i++) {
    const a = marks[i - 1], b = marks[i], bottom = (a + b) / 2 < -jamb || (a + b) / 2 > jamb ? floor : doorHead;
    wall(brick, front.at(a, outer(a) + 0.025), front.at(b, outer(b) + 0.025), bottom, ceiling,
      [a / brickTile.tileW, b / brickTile.tileW], [bottom / brickTile.tileH, ceiling / brickTile.tileH]);
  }
  const box = (part, l, r, back, fore, lo, hi) => block(part, front.at, l, r, back, fore, floor + lo, floor + hi);
  const flat = (part, l, r, d, lo, hi) => wall(part, front.at(l, d), front.at(r, d), floor + lo, floor + hi);
  const recess = Math.min(outer(-jamb), outer(jamb)) - 0.14;
  for (const sign of [-1, 1]) {
    const s = sign * jamb;
    box(door, s - 0.055, s + 0.055, recess - 0.16, outer(s) + 0.035, 0, 2.14);
    // The two door leaves stand against the jambs, leaving the middle clear.
    box(door, s - 0.047, s + 0.047, recess - 0.88, recess - 0.08, 0.025, 2.08);
    box(steel, s - 0.064, s + 0.064, recess - 0.55, recess - 0.49, 0.91, 1.21);
    box(steel, s - 0.08, s + 0.08, recess - 0.87, recess - 0.09, 0.88, 0.925);
    box(steel, s - 0.05, s + 0.05, recess - 0.88, recess - 0.08, 0.03, 0.17);
  }
  box(door, -jamb, jamb, recess - 0.09, 0.04, 2.09, 2.16);
  box(exit, -0.84, -0.39, recess - 0.08, recess + 0.055, 1.959, 2.09);
  stationPrint(print, "exit", front.at(-0.84, recess + 0.06), front.at(-0.39, recess + 0.06), floor + 1.963, floor + 2.085);
  box(lamp, -0.47, 0.47, -1.3, -1.08, ceiling - floor - 0.07, ceiling - floor);

  // The white P has a solid stem and a rounded bowl with the wall visible through its counter.
  const d = outer(0) + 0.09;
  box(white, -0.26, -0.13, d - 0.088, d, 2.77, 3.42);
  box(white, -0.13, 0.04, d - 0.088, d, 3.30, 3.42);
  box(white, -0.13, 0.04, d - 0.088, d, 3.04, 3.16);
  const bowl = (angle, r, depth = 0) => {
    const [x, z] = front.at(0.04 + r * Math.cos(angle), d - depth);
    return [x, floor + 3.23 + r * Math.sin(angle), z];
  };
  for (let i = 0; i < 12; i++) {
    const a = Math.PI * (i / 12 - 0.5), b = a + Math.PI / 12;
    white.quad(bowl(a, 0.19), bowl(b, 0.19), bowl(b, 0.07), bowl(a, 0.07));
    white.quad(bowl(a, 0.19, 0.088), bowl(b, 0.19, 0.088), bowl(b, 0.19), bowl(a, 0.19));
    white.quad(bowl(b, 0.07, 0.088), bowl(a, 0.07, 0.088), bowl(a, 0.07), bowl(b, 0.07));
  }
  flat(name, -0.91, 0.91, d - 0.012, 2.19, 2.70);

  // Stand the case tangent to the near facet of the round wall. A chord through the two
  // endpoints clips its middle into the brick where the drum changes direction.
  const board = edge(front.at(1.17, outer(1.17) + 0.09), front.at(1.84, outer(1.84) + 0.09));
  const width = 2.28;
  const frame = (part, l, r, back, fore, low, high) =>
    block(part, board.at, l, r, back, fore, floor + low, floor + high);
  frame(steel, 0, width, -0.08, 0.025, 0.79, 1.86);
  stationPrint(print, "notices", board.at(0.04, 0.031), board.at(width - 0.04, 0.031), floor + 0.83, floor + 1.82);
  for (const x of [0.02, width / 3, 2 * width / 3, width - 0.02])
    frame(steel, x - 0.009, x + 0.009, 0.026, 0.05, 0.825, 1.825);
  frame(steel, -0.02, width + 0.02, -0.09, 0.14, 1.86, 1.897);
  frame(lamp, 0.03, width - 0.03, 0.07, 0.12, 1.844, 1.86);
  stationPrint(print, "events", board.at(0.45), board.at(width - 0.45), floor + 1.95, floor + 2.075);
  const plaque = edge(front.at(-2.38, outer(-2.38) + 0.085), front.at(-1.45, outer(-1.45) + 0.085));
  block(door, plaque.at, 0, plaque.length, -0.07, 0, floor + 1.13, floor + 1.81);
  stationPrint(print, "plaque", plaque.at(0.018, 0.008), plaque.at(plaque.length - 0.018, 0.008), floor + 1.15, floor + 1.79);
  // A lift sits off the walking line inside the warm-coloured lobby.
  box(door, -3.15, -0.95, -4.65, -4.48, 0, ceiling - floor);
  box(metal, -2.96, -1.28, -4.48, -4.40, 0, 2.18);
  flat(door, -2.13, -2.105, -4.39, 0.025, 2.10);
  box(lamp, -2.37, -1.87, -4.49, -4.42, 2.30, 2.42);
  // Glazed pinboard opposite the upper landing, visible through the two open leaves.
  block(brick, front.at, -2.08, 0.98, -12.17, -11.58, floor, ceiling, brickTile);
  box(steel, -1.96, 0.86, -11.58, -11.46, 0.91, 2.13);
  stationPrint(print, "notices", front.at(-1.90, -11.45), front.at(0.80, -11.45), floor + 0.97, floor + 2.07);
  addCorePStair(building, floor, interior, white, metal);
  return mergeMeshers(parts);
}

// Block Z's building grid is rotated towards the north-east. Keep the surveyed podium outline
// and place the upper wings in metres along the two axes visible in the published floor plan.
function blockZGrid(outline) {
  const long = outline.map((p, i) => edge(p, outline[(i + 1) % outline.length]))
    .reduce((best, side) => side.length > best.length ? side : best);
  const sign = long.uz > 0 ? -1 : 1;
  const nx = sign * long.ux, nz = sign * long.uz, ex = -nz, ez = nx;
  const projected = outline.map(([x, z]) => [x * ex + z * ez, x * nx + z * nz]);
  const west = Math.min(...projected.map(([e]) => e)), south = Math.min(...projected.map(([, n]) => n));
  return {
    outline: projected.map(([e, n]) => [e - west, n - south]),
    at: (e, n) => [ex * (west + e) + nx * (south + n), ez * (west + e) + nz * (south + n)]
  };
}

const Z_STOREY = 4.2;

// The large silver-grey window bays interrupt the masonry for several floors at a time.
// Locate them on a physical elevation so the panels continue through changes of footprint.
function zPanelBay(e, n, floor) {
  if (e > 32 && e < 35 && n < 57) {
    return (n < 24 && floor >= 4 && floor < 8) || (n >= 24 && n < 34 && floor >= 6 && floor < 8)
      || (n > 41 && floor >= 9 && floor < 11);
  }
  if (e > 70) return (n < 72 && floor >= 4 && floor < 7) || (n > 83 && floor >= 1 && floor < 3);
  if (e < 1) return (n > 19 && n < 39 && floor >= 4 && floor < 7) || (n > 63 && n < 80 && floor >= 7 && floor < 9);
  return n > 56 && n < 58 && e > 51 && floor >= 4 && floor < 7;
}

// Narrow recessed windows sit between continuous brick piers. In the larger glazed bays,
// the same floor grid carries slimmer metal mullions and dark glass down to the spandrel.
function zElevation(out, tiles, at, start, end, first, last) {
  const line = edge(at(...start), at(...end));
  const base = first * Z_STOREY, top = last * Z_STOREY;
  const midpoint = start.map((v, i) => (v + end[i]) / 2);
  const stone = (midpoint[1] < 8.4 && midpoint[0] < 19) || (midpoint[1] > 108 && last <= 4);
  const body = stone ? out.stone : out.brick, tile = stone ? tiles.zStone : tiles.zBrick;
  const strip = (mesher, tileSize, a, b, offset, bottom, roof) =>
    wall(mesher, line.at(a, offset), line.at(b, offset), bottom, roof,
      [a / tileSize.tileW, b / tileSize.tileW], [bottom / tileSize.tileH, roof / tileSize.tileH]);
  if (line.length < 3.4) {
    strip(body, tile, 0, line.length, 0, base, top);
    return;
  }
  const bays = Math.max(1, Math.round(line.length / 3.6)), pitch = line.length / bays;
  const reveal = -0.45;
  for (let bay = 0; bay < bays; bay++) {
    const a = pitch * bay, b = a + pitch, t = (bay + 0.5) / bays;
    const e = start[0] + (end[0] - start[0]) * t, n = start[1] + (end[1] - start[1]) * t;
    for (let floor = first; floor < last;) {
      const y = floor * Z_STOREY, panel = zPanelBay(e, n, floor);
      let next = floor + 1;
      while (next < last && zPanelBay(e, n, next) === panel) next++;
      const jamb = panel ? 0.18 : 1.26, left = a + jamb, right = b - (bay === bays - 1 ? jamb * 0.55 : 0);
      const pier = panel ? out.silver : body;
      const pierTop = next * Z_STOREY;
      strip(pier, tile, a, left, 0, y, pierTop);
      if (right < b) strip(pier, tile, right, b, 0, y, pierTop);
      wall(pier, line.at(left), line.at(left, reveal), y, pierTop);
      wall(pier, line.at(right, reveal), line.at(right), y, pierTop);
      for (; floor < next; floor++) {
        const bottom = floor * Z_STOREY, ceiling = bottom + Z_STOREY;
        const sill = bottom + (panel ? 0.42 : 1.5), head = ceiling - (panel ? 0.16 : 0.55);
        // The office bays have silver apron panels; the masonry continues above each lintel.
        strip(out.silver, tile, left, right, -0.14, bottom, sill);
        strip(pier, tile, left, right, -0.14, head, ceiling);
        shelf(out.silver, line, left, right, -0.14, reveal, sill);
        shelf(pier, line, left, right, -0.14, reveal, head, true);
        wall(out.glass, line.at(left, reveal), line.at(right, reveal), sill, head,
          [left / tiles.zGlass.tileW, right / tiles.zGlass.tileW],
          [floor * 4 / tiles.zGlass.tileH, (floor + 1) * 4 / tiles.zGlass.tileH]);
      }
    }
  }
}

/**
 * Block Z. The offset 12-storey south wing and 11-storey north wing, recessed bridges and
 * notched rooflines follow the exterior and plan in Zhang et al., Developments in the Built
 * Environment 21 (2025), fig. 1. The podium and incoming level-two walk use the campus map.
 * Groups: brick, stone, glazing, roofing, metal, silver cladding and roof planting.
 */
export function buildBlockZ(building, tiles) {
  const names = ["brick", "stone", "glass", "roof", "metal", "silver", "green"];
  const out = Object.fromEntries(names.map(name => [name, new Mesher()]));
  const { outline, at } = blockZGrid(ccw(pointsOf(building.volumes[0].r[0])));
  const rect = (w, e, s, n) => [[w, s], [e, s], [e, n], [w, n]];
  // The footprint, its clipped pieces and the hand-drawn plans all run counter-clockwise.
  const world = plan => plan.map(p => at(...p));
  function tier(plan, first, last, { parapet = false, soffit = false } = {}) {
    if (plan.length < 3) return;
    const ring = world(plan), y = last * Z_STOREY;
    plan.forEach((p, i) => zElevation(out, tiles, at, p, plan[(i + 1) % plan.length], first, last));
    addCap(out.roof, [ring], () => y);
    if (soffit) addCap(out.stone, [ring], () => first * Z_STOREY, undefined, 6.4, true);
    if (parapet) {
      for (let i = 0; i < ring.length; i++) {
        const line = edge(ring[i], ring[(i + 1) % ring.length]);
        block(out.stone, line.at, 0, line.length, -0.32, 0, y, y + 0.7, tiles.zStone);
      }
    }
  }
  // The covered footbridge arrives above this podium. Its landing turns through the east
  // corner at level two; leave its full width and headroom clear beneath the next floor.
  tier(outline, 0, 2);
  const gateWest = 43, gateEast = 66;
  tier(clipRing(outline, -1, 0, -gateWest), 2, 3);
  tier(clipRing(outline, 1, 0, gateEast), 2, 3);
  const landing = clipRing(clipRing(outline, 1, 0, gateWest), -1, 0, -gateEast);
  tier(clipRing(landing, 0, 1, 78), 2, 3);
  for (const e of [44.4, 64.7]) for (const n of [60.1, 75.2]) {
    column(out.stone, at(e, n), 0.58, 2 * Z_STOREY, 3 * Z_STOREY, tiles.zStone);
  }

  const south = rect(0.3, 34.1, 8.5, 56.8);
  const southLower = [[0.3,8.5],[34.1,8.5],[34.1,35.4],[20.2,35.4],[20.2,56.8],[0.3,56.8]];
  const southCrown = [[0.3,8.5],[34.1,8.5],[34.1,29.8],[23.6,29.8],[23.6,45.4],[34.1,45.4],[34.1,56.8],[0.3,56.8]];
  tier(southLower, 3, 7);
  tier(south, 7, 10, { soffit: true });
  tier(southCrown, 10, 12, { parapet: true });
  block(out.stone, at, 33.75, 34.1, 29.8, 45.4, 10 * Z_STOREY, 10 * Z_STOREY + 0.85, tiles.zStone);

  const north = [[34.6,57.1],[71.9,57.1],[71.9,98.8],[63.9,98.8],[63.9,106.7],[34.6,106.7]];
  const northCrown = [[34.6,57.1],[71.9,57.1],[71.9,74.3],[61.4,74.3],[61.4,89.6],[71.9,89.6],
    [71.9,98.8],[63.9,98.8],[63.9,106.7],[34.6,106.7]];
  tier(north, 3, 9, { soffit: true });
  tier(northCrown, 9, 11, { parapet: true });
  block(out.stone, at, 71.55, 71.9, 74.3, 89.6, 9 * Z_STOREY, 9 * Z_STOREY + 0.85, tiles.zStone);

  // The recessed spine ties the offset wings together behind the tall open courtyard.
  const spine = [[0.3,56.8],[15.3,56.8],[15.3,70.5],[34.6,70.5],[34.6,84.8],[0.3,84.8]];
  tier(spine, 6, 10, { soffit: true, parapet: true });
  tier(rect(0.3, 14.7, 57, 84.8), 3, 6);
  tier(clipRing(outline, 0, 1, 106.85), 3, 4, { parapet: true });
  tier(rect(0.2, 17.7, 0.2, 8.5), 3, 7, { parapet: true });

  // Recessed galleries cross the south wing's open bay. The thicker fascia and the raised
  // planters catch the daylight while the glazing behind them stays in the shade.
  for (const floor of [4, 6]) {
    const y = floor * Z_STOREY;
    block(out.stone, at, 20.2, 31.6, 51, 56.8, y - 0.48, y, tiles.zStone);
    block(out.metal, at, 30.9, 31.6, 51, 56.8, y, y + 0.94);
    block(out.metal, at, 20.2, 31.6, 50.9, 51.3, y, y + 0.94);
    block(out.green, at, 23.1, 30.7, 51.4, 52.3, y, y + 1.1);
  }
  function planter(e, n, width, depth, y) {
    block(out.stone, at, e, e + width, n, n + depth, y, y + 0.48, tiles.zStone);
    block(out.green, at, e + 0.22, e + width - 0.22, n + 0.22, n + depth - 0.22, y + 0.48, y + 0.9);
  }
  for (const [e,n,w,d,floor] of [[25.1,31,6.5,1.6,10],[25.1,42.6,6.5,1.6,10],
    [62.8,75.8,7.1,1.8,9],[62.8,86.5,7.1,1.8,9],[2.3,117,4.4,12,4],[8.9,137,4.2,10,4]]) {
    planter(e, n, w, d, floor * Z_STOREY);
  }

  // Low rooftop plant is set behind the parapets, with grouped louvres and roof access cores.
  function plant(e, n, w, d, floor, height) {
    const y = floor * Z_STOREY;
    const box = world(rect(e, e + w, n, n + d));
    prism(out.metal, box, y, y + height);
    for (let i = 0; i < 4; i++) {
      const line = edge(box[i], box[(i + 1) % 4]);
      for (let lift = 0.4; lift < height - 0.1; lift += 0.54) {
        block(out.silver, line.at, 0, line.length, 0, 0.12, y + lift, y + lift + 0.12);
      }
    }
  }
  for (const args of [[4,13,6,10,12,2.6],[4,27,5.4,6.2,12,1.7],[4,36,5.4,6.2,12,1.7],
    [12,46,3.4,5.6,12,1.7],[17,46,3.4,5.6,12,1.7],[24,12,3.5,3,12,1.3],
    [37.4,62,8.2,10.6,11,2.8],[45.6,91.2,5.5,7.4,11,1.9],[38.4,91.2,5.4,7.4,11,1.9],
    [56,60,4.2,5.8,11,1.5],[62,60,4.2,5.8,11,1.5],[3,74,5,5.8,10,1.8]]) plant(...args);
  for (const [w,e,s,n,floor] of [[10,12,17,48,12],[10,25,16,17.5,12],[42,44,72.6,92,11],
    [44,60,66,67.6,11],[48,49.6,66,75,11]]) {
    const y = floor * Z_STOREY;
    block(out.silver, at, w, e, s, n, y + 0.2, y + 0.95);
  }
  return { geometry: mergeMeshers(names.map(name => out[name])), height: 12 * Z_STOREY + 2.6 };
}
