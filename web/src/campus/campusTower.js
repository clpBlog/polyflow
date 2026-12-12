// Li Ka Shing Tower (Block M), from Wong Tung's photographs and a photo taken in University Square.
// The architects describe "3 geometric forms colliding with each other":
//  - the south block, the glass side facing University Square and the EF wing: each storey a
//    broad band of glass over a slim pink facing-brick spandrel and a white ledge, the front split
//    by a concrete pier in a recessed slot and topped by the name band, 李嘉誠樓 | LI KA SHING TOWER;
//  - the taller north block: plum brick and blue glass in bands from the fifth storey up, rising
//    past the south block's roof beside the drum, with the university emblem high on its west face;
//  - the drum: four storeys of glass between plum-brick bands, on round columns over the south
//    block's roof.
// At its foot, the broad stone steps from University Square to the glazed lobby behind round
// columns. The three flagpoles stand on the lawn side of the paved crossing.
import { Mesher, addCap, addEmblem, block, centroid, clipRing, column, edge, face, level, mergeMeshers, offsetRing, pointsOf, shelf, solid, wall } from "./campusGeometry.js";

/** Material slots of the tower geometry, in group order. */
export const TOWER_PARTS = ["brick", "ribbon", "white", "slab", "drum", "roof", "concrete", "plum", "nameZh", "nameEn", "emblem", "flagHK", "flagCN", "flagPolyU", "metal",
  "stairStone", "stairRiser", "lobbyGlass", "doorFrame"];
const [BRICK, RIBBON, WHITE, SLAB, DRUM, ROOF, CONCRETE, PLUM, NAME_ZH, NAME_EN, EMBLEM, FLAG_HK, FLAG_CN, FLAG_POLYU, METAL,
  STAIR_STONE, STAIR_RISER, LOBBY_GLASS, DOOR_FRAME] = TOWER_PARTS.keys();

const COLONNADE = 8.4, STOREY = 4, NAME = 60.4, TOP = 63.4, DRUM_BASE = 67.6, SLAB_BASE = 24.4, SLAB_TOP = 76;
const SPANDREL = 1.3, RECESS = 0.35, LEDGE = 0.55, SLAB_SPANDREL = 1.7, SLAB_RECESS = 0.3;

/** A white ledge projecting `out` metres from the wall, `thick` deep under height y, ends capped. */
function ledge(mesher, e, a0, a1, y, out, thick, back = 0) {
  shelf(mesher, e, a0, a1, 0, out, y);
  shelf(mesher, e, a0, a1, -back, out, y - thick, true);
  wall(mesher, e.at(a0, out), e.at(a1, out), y - thick, y);
  wall(mesher, e.at(a0, 0), e.at(a0, out), y - thick, y);
  wall(mesher, e.at(a1, out), e.at(a1, 0), y - thick, y);
}

/**
 * One stretch [a0, a1] of an outside edge, its recessed glass running [g0, g1] (mitred at corners):
 * storeys from COLONNADE up to `to`, each a slim brick spandrel, a tall recessed glass band with a
 * white sill and a ledge over it that runs on past the corners; up to NAME, the name band and a
 * white coping finish it.
 */
function brickStretch(parts, e, walked, tiles, [a0, a1], [g0, g1], corners, to = NAME) {
  const brick = tiles.mBrick, glass = tiles.mGlass;
  const u = (tile, from, to) => [(walked + from) / tile.tileW, (walked + to) / tile.tileW];
  const x0 = corners[0] ? a0 - LEDGE : a0, x1 = corners[1] ? a1 + LEDGE : a1;
  for (let k = 0; COLONNADE + k * STOREY < to - 0.01; k++) {
    const y0 = COLONNADE + k * STOREY, yb = y0 + SPANDREL, y1 = y0 + STOREY, row = k % 4;
    wall(parts[BRICK], e.at(a0), e.at(a1), y0, yb, u(brick, a0, a1), [y0 / brick.tileH, yb / brick.tileH]);
    wall(parts[RIBBON], e.at(g0, -RECESS), e.at(g1, -RECESS), yb, y1 - 0.18, u(glass, g0, g1), [row / 4, (row + 1) / 4]);
    level(parts[WHITE], [e.at(a0), e.at(a1), e.at(g1, -RECESS), e.at(g0, -RECESS)], yb);
    ledge(parts[WHITE], e, x0, x1, y1, LEDGE, 0.18, RECESS);
  }
  if (to !== NAME) return;
  wall(parts[BRICK], e.at(a0), e.at(a1), NAME, TOP, u(brick, a0, a1), [NAME / brick.tileH, TOP / brick.tileH]);
  ledge(parts[WHITE], e, corners[0] ? a0 - 0.3 : a0, corners[1] ? a1 + 0.3 : a1, TOP + 0.2, 0.3, 0.42, 0.4);
}

/**
 * The north block's storeys on one stretch, from `from` up to SLAB_TOP: a plum-brick spandrel under
 * a white ledge, recessed blue glass above it, and a deep plum band at the top.
 */
function slabStretch(parts, e, walked, tiles, [a0, a1], [g0, g1], from) {
  const slab = tiles.mSlab, plum = tiles.mPlum;
  const u = (tile, p, q) => [(walked + p) / tile.tileW, (walked + q) / tile.tileW];
  const clip = (y0, y1, draw) => { if (Math.min(y1, SLAB_TOP) - Math.max(y0, from) > 0.02) draw(Math.max(y0, from), Math.min(y1, SLAB_TOP)); };
  const band = SLAB_TOP - 2.6;
  for (let k = 0; COLONNADE + k * STOREY < band - 0.01; k++) {
    const y0 = COLONNADE + k * STOREY, ys = y0 + SLAB_SPANDREL, y1 = Math.min(y0 + STOREY, band), row = k % 4;
    const v = (y) => row / 4 + ((y - ys) / (y0 + STOREY - ys)) / 4;
    clip(y0, ys, (p, q) => wall(parts[PLUM], e.at(a0), e.at(a1), p, q, u(plum, a0, a1), [p / plum.tileH, q / plum.tileH]));
    clip(ys, y1, (p, q) => wall(parts[SLAB], e.at(g0, -SLAB_RECESS), e.at(g1, -SLAB_RECESS), p, q, u(slab, g0, g1), [v(p), v(q)]));
    if (ys > from) {
      level(parts[WHITE], [e.at(a0), e.at(a1), e.at(g1, -SLAB_RECESS), e.at(g0, -SLAB_RECESS)], ys);
      ledge(parts[WHITE], e, a0 - 0.4, a1 + 0.4, ys, 0.4, 0.15);
    }
    if (y1 > from) level(parts[PLUM], [e.at(a0), e.at(a1), e.at(g1, -SLAB_RECESS), e.at(g0, -SLAB_RECESS)], y1, true);
  }
  clip(band, SLAB_TOP, (p, q) => wall(parts[PLUM], e.at(a0), e.at(a1), p, q, u(plum, a0, a1), [p / plum.tileH, q / plum.tileH]));
  ledge(parts[WHITE], e, a0 - 0.25, a1 + 0.25, SLAB_TOP + 0.15, 0.25, 0.35, 0.3);
}

/** A flag `width` × `height` flying from a pole: at(a, o) runs along the fly and out from it. */
function flag(mesher, at, width, height, y, phase) {
  const pieces = 8, wave = (f) => 0.22 * f * Math.sin(f * 5.2 + phase), droop = (f) => 0.12 * f * f;
  for (let i = 0; i < pieces; i++) {
    const f0 = i / pieces, f1 = (i + 1) / pieces, A = at(f0 * width, wave(f0)), B = at(f1 * width, wave(f1));
    mesher.quad([A[0], y - droop(f0), A[1], f0, 0], [B[0], y - droop(f1), B[1], f1, 0],
      [B[0], y + height - droop(f1), B[1], f1, 1], [A[0], y + height - droop(f0), A[1], f0, 1]);
  }
}

/** Six shallow, uninterrupted granite steps rise from the cross-campus path to the colonnade. */
function squareSteps(parts, F) {
  const base = 0.27, count = 6, rise = 0.15, run = 0.42, foot = 4.62;
  const left = -0.6, right = F.length + 0.6, landing = base + count * rise;
  for (let i = 0; i < count; i++) {
    const nose = foot - i * run, h = base + (i + 1) * rise, back = i === count - 1 ? -3 : nose - run;
    // A thin projecting stone nosing leaves a continuous shadow line across the darker riser.
    shelf(parts[STAIR_STONE], F, left, right, back, nose + 0.02, h);
    wall(parts[STAIR_STONE], F.at(left, nose + 0.02), F.at(right, nose + 0.02), h - 0.035, h);
    wall(parts[STAIR_RISER], F.at(left, nose), F.at(right, nose), h - rise, h - 0.035);
    wall(parts[STAIR_RISER], F.at(left, back), F.at(left, nose + 0.02), base, h);
    wall(parts[STAIR_RISER], F.at(right, nose + 0.02), F.at(right, back), base, h);
  }
  return landing;
}

/** The square-facing lobby is a recessed, glazed entrance with pairs of doors under the transom. */
function lobbyEntrance(parts, L, floor) {
  const doorTop = floor + 2.53, depth = -0.46, rear = -3.8;
  const centres = [L.length * 0.36, L.length * 0.66], doors = centres.map(a => [a - 1.16, a + 1.16]);
  // A shallow interior beyond the glass catches the light between the darker wall returns.
  shelf(parts[STAIR_STONE], L, 0, L.length, rear, 0, floor);
  shelf(parts[WHITE], L, 0, L.length, rear, 0, COLONNADE, true);
  wall(parts[STAIR_RISER], L.at(0, rear), L.at(L.length, rear), floor, COLONNADE);
  for (const fraction of [0.10, 0.48, 0.88]) {
    const x = L.length * fraction;
    block(parts[CONCRETE], L.at, x - 0.24, x + 0.24, rear, rear + 1.3, floor, COLONNADE);
  }
  for (const [a, b] of doors) wall(parts[DOOR_FRAME], L.at(a - 0.35, rear + 0.03), L.at(b + 0.35, rear + 0.03), floor, floor + 2.65);
  for (const [a, b] of solid(0, L.length, doors)) {
    wall(parts[LOBBY_GLASS], L.at(a), L.at(b), floor, doorTop);
    const panes = Math.max(1, Math.round((b - a) / 1.72));
    for (let i = 1; i < panes; i++) {
      const x = a + (b - a) * i / panes;
      block(parts[DOOR_FRAME], L.at, x - 0.05, x + 0.05, 0, 0.13, floor, doorTop);
    }
  }
  wall(parts[LOBBY_GLASS], L.at(0), L.at(L.length), doorTop, COLONNADE);
  const upperPanes = Math.max(1, Math.round(L.length / 1.78));
  for (let i = 1; i < upperPanes; i++) {
    const x = L.length * i / upperPanes;
    block(parts[DOOR_FRAME], L.at, x - 0.05, x + 0.05, 0, 0.13, doorTop, COLONNADE);
  }
  for (const y of [doorTop, floor + 4.86]) {
    block(parts[DOOR_FRAME], L.at, 0, L.length, 0, 0.155, y - 0.07, y + 0.07);
    wall(parts[METAL], L.at(0, 0.157), L.at(L.length, 0.157), y - 0.07, y - 0.045);
  }
  for (const [a, b] of doors) {
    const mid = (a + b) / 2;
    shelf(parts[STAIR_STONE], L, a, b, depth, 0, floor + 0.006);
    for (const x of [a, b]) block(parts[DOOR_FRAME], L.at, x - 0.058, x + 0.058, depth, 0.14, floor, doorTop);
    shelf(parts[DOOR_FRAME], L, a, b, depth, 0, doorTop, true);
    wall(parts[LOBBY_GLASS], L.at(a, depth), L.at(b, depth), floor, doorTop);
    block(parts[DOOR_FRAME], L.at, mid - 0.047, mid + 0.047, depth, depth + 0.09, floor, doorTop);
    block(parts[DOOR_FRAME], L.at, a, b, depth, depth + 0.09, floor + 0.03, floor + 0.10);
    block(parts[DOOR_FRAME], L.at, a, b, depth, depth + 0.09, doorTop - 0.11, doorTop);
    for (const x of [mid - 0.16, mid + 0.16]) {
      block(parts[METAL], L.at, x - 0.023, x + 0.023, depth + 0.09, depth + 0.16, floor + 0.72, floor + 1.48);
    }
  }
}

/**
 * `front` is a point the main (south) facade looks towards: the EF wing, across University Square.
 * Returns the geometry, its groups in TOWER_PARTS order.
 */
export function buildLiKaShingTower(building, tiles, front) {
  const parts = TOWER_PARTS.map(() => new Mesher());
  const slab = building.volumes.find((volume) => !volume.b) || building.volumes[0];
  const crown = building.volumes.find((volume) => volume.b > 0);
  const ring = pointsOf(slab.r[0]);
  const concrete = tiles.plainBrick;

  // The front: the edge whose outward normal points most nearly at `front`, weighted by length.
  const [mx, mz] = centroid(ring), [fx, fz] = front || [mx, mz + 1];
  let side = 0, best = -Infinity;
  ring.forEach((p, i) => {
    const e = edge(p, ring[(i + 1) % ring.length]), score = (e.nx * (fx - mx) + e.nz * (fz - mz)) * Math.sqrt(e.length);
    if (score > best) { best = score; side = i; }
  });
  const F = edge(ring[side], ring[(side + 1) % ring.length]), { ux, uz, nx, nz } = F;
  const s = ([x, z]) => x * ux + z * uz, t = ([x, z]) => x * nx + z * nz;

  // Split the footprint where it steps: the south block towards the front, and the wider north
  // block behind it that rises past the south block's roof.
  const tFront = t(ring[side]), ts = ring.map(t), tBack = Math.min(...ts);
  const steps = ts.filter((v) => v > tBack + 3 && v < tFront - 3);
  const tStep = steps.length ? steps.reduce((sum, v) => sum + v, 0) / steps.length : tFront - 12;
  const north = clipRing(ring, -nx, -nz, -tStep);
  const pieces = [clipRing(ring, nx, nz, tStep), north].filter((piece) => piece.length >= 3);
  const topOf = (piece) => (piece === north ? SLAB_TOP : TOP);

  // Stretches of an edge walled in by a neighbouring piece (and how high that piece goes).
  const covered = (piece, e) => pieces.filter((other) => other !== piece).flatMap((other) => other.flatMap((a, m) => {
    const b = other[(m + 1) % other.length], off = (r) => Math.abs((r[0] - e.at(0)[0]) * e.nx + (r[1] - e.at(0)[1]) * e.nz);
    if (off(a) > 0.3 || off(b) > 0.3) return [];
    const c0 = Math.max(0, Math.min(e.along(a), e.along(b))), c1 = Math.min(e.length, Math.max(e.along(a), e.along(b)));
    return c1 - c0 > 0.05 ? [{ span: [c0, c1], top: topOf(other) }] : [];
  }));

  const aMid = F.length / 2, slot = [aMid - 1.2, aMid + 1.2];
  for (const piece of pieces) {
    const isNorth = piece === north, inset = offsetRing(piece, RECESS), slabInset = offsetRing(piece, SLAB_RECESS);
    let walked = 0;
    piece.forEach((p, i) => {
      const q = piece[(i + 1) % piece.length], e = edge(p, q);
      if (e.length > 0.3) {
        const cover = covered(piece, e), isFront = Math.abs(t(p) - tFront) < 0.3 && Math.abs(t(q) - tFront) < 0.3;
        const shift = isFront ? s(p) - s(F.at(0)) : 0;
        const gaps = [...cover.map((c) => c.span), ...(isFront ? [[slot[0] - shift, slot[1] - shift]] : [])];
        const run = (rim, a0, a1, ends) => [ends[0] ? e.along(rim[i]) : a0, ends[1] ? e.along(rim[(i + 1) % piece.length]) : a1];
        for (const [a0, a1] of solid(0, e.length, gaps)) {
          const ends = [a0 < 0.05, a1 > e.length - 0.05];
          if (isNorth) {  // the south block's banding for four storeys, then the north block's
            brickStretch(parts, e, walked, tiles, [a0, a1], run(inset, a0, a1, ends), ends, SLAB_BASE);
            slabStretch(parts, e, walked, tiles, [a0, a1], run(slabInset, a0, a1, ends), SLAB_BASE);
          } else brickStretch(parts, e, walked, tiles, [a0, a1], run(inset, a0, a1, ends), ends);
        }
        if (isNorth) {  // where the north block rises past the south block's roof
          for (const { span: [a0, a1] } of cover.filter((c) => c.top < SLAB_TOP - 0.5)) slabStretch(parts, e, walked, tiles, [a0, a1], [a0, a1], TOP);
        }
        if (isFront) {  // the name, in silver letters standing just proud of the band either side of the slot
          const [[l0, l1], [r0, r1]] = solid(0, e.length, gaps);
          face(parts[NAME_ZH], e.at(l0 + 0.6, 0.04), e.at(l1 - 0.4, 0.04), NAME + 0.55, TOP - 0.45);
          face(parts[NAME_EN], e.at(r0 + 0.4, 0.04), e.at(r1 - 0.6, 0.04), NAME + 0.55, TOP - 0.45);
        }
      }
      walked += e.length;
    });
    addCap(parts[ROOF], [piece], () => topOf(piece));
  }

  // The slot down the front: a concrete back wall and sides, and the pier standing in it.
  wall(parts[CONCRETE], F.at(slot[0], -1.2), F.at(slot[1], -1.2), COLONNADE, TOP, [0, 0.6], [COLONNADE / 4, TOP / 4]);
  wall(parts[CONCRETE], F.at(slot[0], 0), F.at(slot[0], -1.2), COLONNADE, TOP);
  wall(parts[CONCRETE], F.at(slot[1], -1.2), F.at(slot[1], 0), COLONNADE, TOP);
  const pier = [aMid - 0.55, aMid + 0.55];
  wall(parts[CONCRETE], F.at(pier[0], -0.1), F.at(pier[1], -0.1), COLONNADE, TOP + 0.3, [0, 0.3], [COLONNADE / 4, (TOP + 0.3) / 4]);
  wall(parts[CONCRETE], F.at(pier[0], -1.2), F.at(pier[0], -0.1), COLONNADE, TOP + 0.3);
  wall(parts[CONCRETE], F.at(pier[1], -0.1), F.at(pier[1], -1.2), COLONNADE, TOP + 0.3);
  shelf(parts[CONCRETE], F, pier[0], pier[1], -1.2, -0.1, TOP + 0.3);

  // Colonnade: the ground floor glazed three metres back behind round columns, under a white soffit.
  const short = (i) => Math.hypot(ring[(i + 1) % ring.length][0] - ring[i][0], ring[(i + 1) % ring.length][1] - ring[i][1]) < 4;
  const lobby = offsetRing(ring, (i) => (short(i) ? 0 : 3));
  const landing = squareSteps(parts, F);
  let around = 0;
  lobby.forEach((p, i) => {
    const e = edge(p, lobby[(i + 1) % lobby.length]), glass = tiles.mGlass;
    if (i === side) lobbyEntrance(parts, e, landing);
    else wall(parts[RIBBON], e.at(0), e.at(e.length), 0, COLONNADE, [around / glass.tileW, (around + e.length) / glass.tileW], [0, COLONNADE / glass.tileH]);
    around += e.length;
  });
  addCap(parts[WHITE], [ring, [...lobby].reverse()], () => COLONNADE, undefined, 24, true);
  ring.forEach((p, i) => {
    const e = edge(p, ring[(i + 1) % ring.length]);
    if (e.length < 5) return;
    if (i === side) {
      for (const f of [0.035, 0.25, 0.5, 0.75, 0.965]) column(parts[CONCRETE], e.at(f * e.length, -0.86), 0.72, landing, COLONNADE, concrete, 24);
      return;
    }
    const count = Math.max(1, Math.round(e.length / 7.6));
    for (let j = 0; j < count; j++) {
      const a = ((j + 0.5) * e.length) / count;
      column(parts[CONCRETE], e.at(a, -0.8), 0.65, 0, COLONNADE, concrete);
    }
  });

  // The drum: plum-brick bands with recessed glass between, a white soffit and a flat roof. Its
  // back half stands in the north block; the front half overhangs the south block's roof.
  const crownRing = crown ? pointsOf(crown.r[0]) : null;
  const [cx, cz] = centroid(crownRing || ring);
  const radius = crownRing ? crownRing.reduce((sum, [x, z]) => sum + Math.hypot(x - cx, z - cz), 0) / crownRing.length : 14;
  const top = Math.max(crown?.h || 0, DRUM_BASE + 12), k = (top - DRUM_BASE) / 16.4;
  const facing = Math.atan2(nz, nx), sides = 48;
  const circle = (r) => Array.from({ length: sides }, (_, j) => {
    const a = facing - (j / sides) * Math.PI * 2;
    return [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
  });
  const outer = circle(radius), recessed = circle(radius - 0.45), plum = tiles.mPlum, drum = tiles.mDrum;
  const bands = [[0, 2.4], [4.8, 5.9], [8.3, 9.4], [11.8, 12.9], [15.3, 16.4]].map(([a, b]) => [DRUM_BASE + a * k, DRUM_BASE + b * k]);
  const arc = (tile, j) => (2 * Math.PI * radius * j) / sides / tile.tileW;
  for (let j = 0; j < sides; j++) {
    const j1 = (j + 1) % sides;
    for (const [y0, y1] of bands) wall(parts[PLUM], outer[j], outer[j1], y0, y1, [arc(plum, j), arc(plum, j + 1)], [y0 / plum.tileH, y1 / plum.tileH]);
    for (let b = 0; b < bands.length - 1; b++) {
      const y0 = bands[b][1], y1 = bands[b + 1][0], row = b % 4;
      wall(parts[DRUM], recessed[j], recessed[j1], y0, y1, [arc(drum, j), arc(drum, j + 1)], [row / 4, (row + 1) / 4]);
      level(parts[PLUM], [outer[j], outer[j1], recessed[j1], recessed[j]], y0);
      level(parts[PLUM], [outer[j], outer[j1], recessed[j1], recessed[j]], y1, true);
    }
  }
  addCap(parts[WHITE], [outer], () => DRUM_BASE, undefined, 24, true);
  addCap(parts[ROOF], [outer], () => top);
  for (let j = 0; j < 8; j++) {  // round columns carrying the drum, one in line with the pier
    const a = facing + (j / 8) * Math.PI * 2;
    column(parts[CONCRETE], [cx + Math.cos(a) * (radius - 1.4), cz + Math.sin(a) * (radius - 1.4)], 0.6, TOP, DRUM_BASE, concrete);
  }
  // The university emblem high on the north block's west face, towards its south end by the drum.
  if (north.length >= 3) {
    let west = null;
    north.forEach((p, i) => {
      const q = north[(i + 1) % north.length], e = edge(p, q), score = -(e.nx * ux + e.nz * uz) * e.length;
      if (!west || score > west.score) west = { e, p, q, score };
    });
    if (west.e.length > 8) {
      const { e } = west, centre = t(west.q) > t(west.p) ? e.length - 4.4 : 4.4;
      addEmblem(parts[EMBLEM], e, centre, SLAB_TOP - 6, 5.4, 0.45, 0.22);
    }
  }

  // Across the lower path, the flags occupy a shallow deck at the lawn's north edge, beside the POLYU sign.
  const flagsAt = aMid - 8.7, apronLeft = flagsAt - 13, apronRight = flagsAt + 8.45;
  block(parts[STAIR_STONE], F.at, apronLeft, apronRight, 10.85, 14.03, 0.27, 0.38);
  block(parts[STAIR_STONE], F.at, apronLeft, apronRight, 11.23, 14.03, 0.38, 0.49);
  [[FLAG_HK, -3.75], [FLAG_CN, 0], [FLAG_POLYU, 3.75]].forEach(([part, along], i) => {
    const foot = F.at(flagsAt + along, 12.35);
    column(parts[METAL], foot, 0.08, 0.49, 12, concrete, 8);
    column(parts[METAL], foot, 0.16, 12, 12.3, concrete, 8);
    flag(parts[part], edge(foot, [foot[0] + ux, foot[1] + uz]).at, 2.4, 1.6, 10.1, i * 1.3);
  });
  return mergeMeshers(parts);
}
