// Where people come into the campus.
//  - The Core A main entrance (2022) on Cheong Wan Road, placed on OpenStreetMap's plan of it and
//    built from PolyU's photographs and design renderings: a folded beige portal across the mouth of
//    the Kaifong Welfare Association Square (a plate lit along its front and topped with solar
//    panels, on a brick pier at the end of the street's brick colonnade and on a slab with the emblem
//    over the university's name); inside on the left, a living wall with the red emblem above a
//    reflecting pool with its arcing jets; at the square's far end, the grand stair up to Tang Ping
//    Yuan Square on the podium between stepped planters, under a red steel grid over white slats
//    with the emblem hanging from it.
//  - Core P (2022), from photographs of it: the covered footbridge from Hung Hom station lands on a
//    granite landing under the buildings' overhang, a white slatted canopy and a glass lean-to;
//    facing it a brick wall with the emblem and the name, a great grey column, and a living wall
//    with the red emblem; beside them a stair up under the library to the podium, and off the
//    bridge a covered stair down to the Hong Chong Road pavement (placed on OpenStreetMap).
//  - Innovation Tower: the Block Z footbridge ends on a landing with an escalator and a stair
//    under a steel-framed glass canopy.
import { DEG, Mesher, addCap, addEmblemAt, beam, block, ccw, centroid, column, edge, face, frame, hull, mergeMeshers, offsetPolyline, offsetRing, pane, prism, upward } from "./campusGeometry.js";
import { leafClump } from "./campusStreet.js";
import { buildInnovationGarden } from "./campusInnovationGarden.js";
import { stationPrint } from "./campusStationDetails.js";

/** Material slots of the gate geometry, in group order. */
export const GATE_PARTS = ["brick", "white", "stone", "glass", "red", "sign", "emblem", "solar", "steel", "beige", "tread", "paving", "shrub",
  "bloomWarm", "bloomCool", "led", "name", "living", "water", "screen", "bronze", "window", "jet", "redLeaf", "plaque", "pillar", "shade", "granite",
  "lawn", "pavers", "pTile", "pSoffit", "pTactile", "pNose", "pStuds", "pInlay", "pSteel", "pGreen", "pPrint", "pColumn", "pShade", "leafSpray", "vMark", "vLining"];
const [BRICK, WHITE, STONE, GLASS, RED, SIGN, EMBLEM, SOLAR, STEEL, BEIGE, TREAD, PAVING, SHRUB,
  BLOOM_WARM, BLOOM_COOL, LED, NAME, LIVING, WATER, SCREEN, BRONZE, WINDOW, JET, RED_LEAF, PLAQUE, PILLAR, SHADE, GRANITE,
  LAWN, PAVERS, P_TILE, P_SOFFIT, P_TACTILE, P_NOSE, P_STUDS, P_INLAY, P_STEEL, P_GREEN, P_PRINT, P_COLUMN, P_SHADE, LEAF_SPRAY] = GATE_PARTS.keys();
const UNIT = { tileW: 4, tileH: 4 };

const spread = (a0, a1, step) => {  // a0..a1 in even steps of about `step`
  const n = Math.max(1, Math.round((a1 - a0) / step));
  return Array.from({ length: n + 1 }, (_, k) => a0 + ((a1 - a0) * k) / n);
};
const random = (seed) => {
  let r = seed % 2147483647 || 1;
  return () => (r = (r * 16807) % 2147483647) / 2147483647;
};

/**
 * Axes from `origin`: `a` metres along unit `u` and `s` metres along unit `v`, with helpers for
 * boxes, two-sided quads and textured faces turned towards ±v (across s) or ±u (across a).
 */
function axes(parts, origin, u, v) {
  const S = (a, s) => [origin[0] + u[0] * a + v[0] * s, origin[1] + u[1] * a + v[1] * s];
  const P3 = (a, s, y) => { const [x, z] = S(a, s); return [x, y, z]; };
  const toward = (part, p, q, y0, y1, f) => {  // a face from p to q, its front looking along f
    const ordered = (q[0] - p[0]) * f[1] - (q[1] - p[1]) * f[0] > 0 ? [p, q] : [q, p];
    face(parts[part], ordered[0], ordered[1], y0, y1);
  };
  return {
    S, P3, u, v,
    box: (part, a0, a1, s0, s1, y0, y1, tile = UNIT) => prism(parts[part], [S(a0, s0), S(a1, s0), S(a1, s1), S(a0, s1)], y0, y1, tile),
    both: (part, a, b, c, d) => { parts[part].quad(a, b, c, d); parts[part].quad(a, d, c, b); },
    front: (part, a0, a1, s, y0, y1, sign = 1) => toward(part, S(a0, s), S(a1, s), y0, y1, [v[0] * sign, v[1] * sign]),
    end: (part, a, s0, s1, y0, y1, sign = 1) => toward(part, S(a, s0), S(a, s1), y0, y1, [u[0] * sign, u[1] * sign])
  };
}

/**
 * The ceiling of the 2022 entrances over a0..a1 × s0..s1: a red steel grid braced corner to corner
 * in every bay, a downlight in each bay, white slats beneath running along u, and, given a size,
 * the red emblem hanging under them at [ea, es] on four steel rods. `ys` is the slats' underside.
 */
function slatCeiling(parts, X, a0, a1, s0, s1, ys, { emblem = 0, at = [(a0 + a1) / 2, (s0 + s1) / 2] } = {}) {
  const { box, P3, S, u } = X, along = spread(a0, a1, 3.2), across = spread(s0, s1, 3.2);
  for (const a of along) box(RED, a - 0.14, a + 0.14, s0, s1, ys + 0.2, ys + 0.8);
  for (const s of across) box(RED, a0, a1, s - 0.14, s + 0.14, ys + 0.2, ys + 0.8);
  for (let i = 1; i < along.length; i++) for (let j = 1; j < across.length; j++) {
    beam(parts[RED], P3(along[i - 1], across[j - 1], ys + 0.32), P3(along[i], across[j], ys + 0.32), 0.12);
    beam(parts[RED], P3(along[i - 1], across[j], ys + 0.32), P3(along[i], across[j - 1], ys + 0.32), 0.12);
    const ca = (along[i - 1] + along[i]) / 2, cs = (across[j - 1] + across[j]) / 2;
    box(LED, ca - 0.15, ca + 0.15, cs - 0.15, cs + 0.15, ys - 0.03, ys);
  }
  for (let s = s0 + 0.25; s <= s1 - 0.2; s += 0.32) box(WHITE, a0 + 0.2, a1 - 0.2, s - 0.035, s + 0.035, ys, ys + 0.18);
  if (!emblem) return;
  const hang = ys - 0.75, [hx, hz] = S(at[0], at[1]), w = [-u[1], u[0]];  // u × w points down: the emblem faces the floor
  const point = (x, y) => [hx + u[0] * x + w[0] * y, hz + u[1] * x + w[1] * y];
  addEmblemAt(parts[EMBLEM], (x, y, z) => { const [px, pz] = point(x, y); return [px, hang - z, pz]; }, emblem, 0.22);
  for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const [px, pz] = point((x * emblem) / 4, (y * emblem) / 4);
    beam(parts[STEEL], [px, hang + 0.01, pz], [px, ys, pz], 0.04);
  }
}

/**
 * Planting on a planter top at height y over a0..a1 × s0..s1: mounds of shrubs (some of red-leaved
 * crotons), flowers on them unless `flowers` is false, and if asked, a small lamp at each end.
 */
function plantings(parts, X, a0, a1, s0, s1, y, seed, { lamps = false, crotons = 0, flowers = true } = {}) {
  const { box, S, P3 } = X, rnd = random(seed), width = s1 - s0, count = Math.max(1, Math.round((a1 - a0) / 1.05));
  const sprays = parts[LEAF_SPRAY];
  for (let k = 0; k < count; k++) {
    const a = a0 + ((k + 0.5) * (a1 - a0)) / count, s = (s0 + s1) / 2 + (rnd() - 0.5) * width * 0.15;
    const r = Math.max(0.14, Math.min(width / 2 - 0.04, 0.59));
    const variant = rnd() < crotons ? 3 : rnd() < 0.25 ? 2 : 0;
    leafClump(sprays, S(a, s), y, r * 2.7, 0.68 + rnd() * 0.13, variant, rnd() * 6.28);
    for (let j = 0; j < 4; j++) {
      const angle = j * Math.PI / 2 + 0.68, x = a + Math.cos(angle) * r * 0.71, z = s + Math.sin(angle) * r * 0.75;
      leafClump(sprays, S(x, z), y, r * 1.64, 0.42 + 0.19 * rnd(), j % 2 ? 1 : variant, angle);
      if (!flowers) continue;
      const mid = y + 0.36 + rnd() * 0.14;
      const petals = parts[rnd() < 0.55 ? BLOOM_WARM : BLOOM_COOL];
      for (let p = 0; p < 5; p++) {
        const t = p * Math.PI * 0.4, top = mid + 0.035 + 0.036 * rnd();
        const tip = (a, d) => P3(x + Math.cos(a) * d, z + Math.sin(a) * d, top);
        upward(petals, P3(x, z, mid), tip(t - 0.48, 0.041), tip(t, 0.071), tip(t + 0.48, 0.041));
      }
    }
  }
  if (!lamps) return;
  for (const a of [a0 + 0.25, a1 - 0.25]) {
    const s = s1 - 0.12;
    beam(parts[STEEL], P3(a, s, y), P3(a, s, y + 0.55), 0.07);
    box(LED, a - 0.09, a + 0.09, s - 0.09, s + 0.09, y + 0.55, y + 0.68);
  }
}

/** A brick flower bed a0..a1 × s0..s1 up to `y`, with a stone coping and planting. */
function flowerBed(parts, X, a0, a1, s0, s1, y, seed, brick, options) {
  X.box(BRICK, a0, a1, s0, s1, 0, y - 0.06, brick);
  X.box(STONE, a0 - 0.03, a1 + 0.03, s0 - 0.03, s1 + 0.03, y - 0.06, y);
  plantings(parts, X, a0 + 0.08, a1 - 0.08, s0 + 0.08, s1 - 0.08, y, seed, options);
}

/** Low planting beside the covered teaching wings, batched into a single mesh. */
export function buildArcadePlanters(beds, brick) {
  const parts = GATE_PARTS.map(() => new Mesher());
  const leaves = parts[LEAF_SPRAY], rnd = random(253);
  for (const { line, wing } of beds) {
    const { length, at } = line;
    const X = axes(parts, at(0), [line.ux, line.uz], [line.nx, line.nz]);
    X.box(BRICK, 0, length, -0.64, 0.64, 0, 0.72, brick);
    X.box(SHADE, 0.09, length - 0.09, -0.55, 0.55, 0.71, 0.735);
    for (const side of [-0.64, 0.52]) X.box(TREAD, 0, length, side, side + 0.12, 0.72, 0.765);
    for (const end of [0, length - 0.12]) X.box(TREAD, end, end + 0.12, -0.52, 0.52, 0.72, 0.767);
    const count = Math.ceil(length / 0.40);
    for (let i = 0; i < count; i++) {
      const a = (i + 0.5) * length / count;
      const variant = rnd() < 0.13 ? 3 : i % 8 < 5 ? 0 : 1;
      leafClump(leaves, at(a, 0), 0.71, 1.13, 0.72 + rnd() * 0.44, variant, rnd() * Math.PI);
      for (const side of [-1, 1])
        leafClump(leaves, at(a, side * 0.388), 0.69, 0.84, 0.35 + rnd() * 0.35, i % 6 < 3 ? 2 : 1, rnd() * Math.PI);
    }
    if (wing === "TU" || wing === "PQ" || wing === "FG") {
      const offset = wing === "PQ" ? 0.32 : -0.32, bays = Math.ceil(length / 1.45);
      for (let i = 0; i <= bays; i++) {
        const a = 0.09 + (length - 0.18) * i / bays;
        beam(parts[BRONZE], X.P3(a, offset, 0.73), X.P3(a, offset, 1.78), 0.044);
      }
      for (const h of [0.96, 1.16, 1.36, 1.56, 1.78])
        beam(parts[BRONZE], X.P3(0.06, offset, h), X.P3(length - 0.06, offset, h), h === 1.78 ? 0.061 : 0.013);
    }
  }
  return mergeMeshers(parts);
}

/**
 * A living wall on a building face (at s = s0, facing +v) over a0..a1 and y0..y1 in a dark bronze
 * frame with a glazed band above, the red emblem standing off its centre, and before it a
 * reflecting pool in a stone basin with a row of jets.
 */
function livingWall(parts, X, a0, a1, s0, y0, y1) {
  const { box, both, front, P3, S, v } = X;
  box(BRONZE, a0 - 0.3, a1 + 0.3, s0, s0 + 0.3, 0.45, y1 + 0.25);
  box(SHRUB, a0, a1, s0 + 0.3, s0 + 0.55, y0, y1);
  front(LIVING, a0, a1, s0 + 0.56, y0, y1);
  box(WINDOW, a0 - 0.3, a1 + 0.3, s0, s0 + 0.22, y1 + 0.25, y1 + 1.5);
  box(BRONZE, a0 - 0.4, a1 + 0.4, s0, s0 + 0.32, y1 + 1.5, y1 + 1.68);
  const right = [v[1], -v[0]], [ex, ez] = S((a0 + a1) / 2, s0 + 0.62), size = Math.min(3.2, (y1 - y0) * 0.72);
  addEmblemAt(parts[EMBLEM], (x, y, z) => [ex + right[0] * x + v[0] * z, (y0 + y1) / 2 + y, ez + right[1] * x + v[1] * z], size, 0.32);
  // The pool: a stone basin, dark water a little below its rim, and a row of jets arcing back from
  // its front lip towards the wall, each a crossed pair of thin ribbons with a splash where it lands.
  const p0 = s0 + 0.6, p1 = s0 + 2.4;
  box(STONE, a0 - 0.4, a1 + 0.4, p0, p1, 0, 0.12);
  box(STONE, a0 - 0.4, a1 + 0.4, p1 - 0.25, p1, 0.12, 0.5);
  box(STONE, a0 - 0.4, a0 - 0.15, p0, p1 - 0.25, 0.12, 0.5);
  box(STONE, a1 + 0.15, a1 + 0.4, p0, p1 - 0.25, 0.12, 0.5);
  box(WATER, a0 - 0.15, a1 + 0.15, p0, p1 - 0.25, 0.12, 0.4);
  const rnd = random(29), from = p1 - 0.32, to = p0 + 0.3, steps = 8;
  for (let a = a0 + 0.45; a <= a1 - 0.35; a += 0.9) {
    const rise = 0.45 + rnd() * 0.2, arc = (t) => [from + (to - from) * t, 0.42 + rise * 4 * t * (1 - t)];
    for (let k = 0; k < steps; k++) {
      const [sa, ya] = arc(k / steps), [sb, yb] = arc((k + 1) / steps), w = 0.045 * (1 - 0.35 * k / steps);
      const ds = sb - sa, dy = yb - ya, n = Math.hypot(ds, dy), ns = (-dy / n) * w, ny = (ds / n) * w;
      both(JET, P3(a - w, sa, ya), P3(a + w, sa, ya), P3(a + w, sb, yb), P3(a - w, sb, yb));
      both(JET, P3(a, sa - ns, ya - ny), P3(a, sa + ns, ya + ny), P3(a, sb + ns, yb + ny), P3(a, sb - ns, yb - ny));
    }
    box(JET, a - 0.13, a + 0.13, to - 0.13, to + 0.13, 0.4, 0.43);  // the splash where it lands
    box(JET, a - 0.06, a + 0.06, from - 0.06, from + 0.06, 0.4, 0.46);  // the nozzle's bubble
  }
}

/** Brick piers about every 3 m with bronze diagonal screens between them, in front of a face at s0 (facing +v) from a0 to a1, under a bronze cornice. */
function colonnade(parts, X, a0, a1, s0, height, brick) {
  const { box, front } = X, piers = spread(a0, a1, 3.1);
  for (const a of piers) {
    box(BRICK, a - 0.45, a + 0.45, s0, s0 + 0.75, 0, height, brick);
    box(LED, a - 0.16, a + 0.16, s0 + 0.76, s0 + 0.8, 0.05, 0.12);  // an uplight at each pier's foot
  }
  for (let k = 1; k < piers.length; k++) {
    front(SCREEN, piers[k - 1] + 0.45, piers[k] - 0.45, s0 + 0.38, 0.3, height - 0.25);
    box(BRONZE, piers[k - 1] + 0.45, piers[k] - 0.45, s0 + 0.3, s0 + 0.36, 0.3, height - 0.25);
  }
  box(BRONZE, a0 - 0.7, a1 + 0.7, s0 - 0.1, s0 + 1.2, height, height + 0.5);
}

/** Polished steel posts with a red rope between them from a0 to a1 at s, the line visitors queue along. */
function stanchions(parts, X, a0, a1, s) {
  const { P3 } = X, posts = spread(a0, a1, 1.7);
  for (const a of posts) {
    beam(parts[STEEL], P3(a, s, 0.05), P3(a, s, 0.95), 0.06);
    X.box(STEEL, a - 0.17, a + 0.17, s - 0.17, s + 0.17, 0.05, 0.09);
  }
  for (let k = 1; k < posts.length; k++) {
    const mid = (posts[k - 1] + posts[k]) / 2;
    beam(parts[RED], P3(posts[k - 1], s, 0.9), P3(mid, s, 0.74), 0.035);
    beam(parts[RED], P3(mid, s, 0.74), P3(posts[k], s, 0.9), 0.035);
  }
}

/**
 * A glass balustrade with a steel top rail round the open edges of a terrace ring, leaving gaps
 * where `open(a, b)` says the edge is a way in (the footbridge, a stair head).
 */
function balustrade(parts, ring, level, open) {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (open(a, b)) continue;
    pane(parts[GLASS], a, b, level, level + 1.1);
    beam(parts[STEEL], [a[0], level + 1.12, a[1]], [b[0], level + 1.12, b[1]], 0.09);
  }
}

/**
 * Where the Hung Hom footbridge lands, as OpenStreetMap maps it (latitude, longitude): the covered
 * stair from the bridge down to the Hong Chong Road pavement, top first (way 85404031), and the foot
 * of the stair that climbs from the landing under the library to the podium (way 1128120475).
 */
export const CORE_P = {
  down: [[22.3034584, 114.1805325], [22.3033465, 114.1804327]],
  up: [22.3034866, 114.1803235],
  // Shared junction on way 365250733, then the separate covered approaches, stairs and halls.
  fork: [22.3035289, 114.1804047],
  leftTurn: [22.3035248, 114.1803853],
  library: [[22.3035148, 114.1802115], [22.3035272, 114.1801629], [22.3036177, 114.179819]],
  right: [[22.3035707, 114.1804150], [22.3036336, 114.1804291], [22.3037172, 114.1804486],
    [22.3039027, 114.1804958]]  // ways 749320731, 1128120476 and 727724967, to the round Core P
};
// Opening onto the raised hall behind the stair, relative to the station bridge deck.
export const CORE_P_HALL = { halfWidth: 3.5, floor: 1.085, soffit: 4.05 };

/** The stair's upper landing, shared with the opening in the Hung Hom footbridge rail. */
export function corePStairHead([top, foot]) {
  const line = [foot[0] - top[0], foot[1] - top[1]], length = Math.hypot(...line);
  const at = frame(top, line.map(v => v / length)), back = 3.6, front = 0.6, half = 1.7;
  return { at, back, front, half, ring: ccw([at(-back, -half), at(front, -half), at(front, half), at(-back, half)]) };
}

/** The mapped side stair to Hong Chong Road, with a level landing between its two covered flights. */
function corePStreetStair(parts, down, y) {
  const [top, foot] = down, length = Math.hypot(foot[0] - top[0], foot[1] - top[1]);
  if (length < 6) return;
  const { ring, front, half } = corePStairHead(down);
  prism(parts[GRANITE], ring, y - 0.27, y + 0.025, UNIT);

  const axis = [(foot[0] - top[0]) / length, (foot[1] - top[1]) / length];
  const D = axes(parts, top, axis, [axis[1], -axis[0]]);
  const count = Math.max(8, Math.round((y - 0.3) / 0.16)), mid = Math.floor(count / 2);
  const landing = 1.5, run = (length - front - landing) / count, rise = (y - 0.3) / count;
  const turn = front + mid * run, midY = y - mid * rise;
  const stations = [[front, y], [turn, midY], [turn + landing, midY], [length, 0.3]];
  D.box(GRANITE, turn, turn + landing, -half, half, midY - 0.19, midY);
  for (let i = 0; i < count; i++) {
    const x = front + i * run + (i >= mid ? landing : 0), h = y - (i + 1) * rise;
    D.box(GRANITE, x, x + run, -half, half, h - 0.17, h);
    D.box(STONE, x + run - 0.05, x + run, -half, half, h, h + 0.007);
  }
  // Concrete stringers and soffit follow the flights. The structure is open beneath the stair.
  // Each roof pitch and each handrail levels out over the intermediate landing.
  for (let i = 1; i < stations.length; i++) {
    const [x0, h0] = stations[i - 1], [x1, h1] = stations[i];
    const hAt = x => h0 + (h1 - h0) * (x - x0) / (x1 - x0);
    D.both(STONE, D.P3(x0, -half, h0 - 0.38), D.P3(x0, half, h0 - 0.38), D.P3(x1, half, h1 - 0.38), D.P3(x1, -half, h1 - 0.38));
    for (const side of [-half, half]) {
      D.both(STONE, D.P3(x0, side, h0 - 0.38), D.P3(x1, side, h1 - 0.38), D.P3(x1, side, h1), D.P3(x0, side, h0));
      for (const lift of [0.48, 0.98]) beam(parts[STEEL], D.P3(x0, side, h0 + lift), D.P3(x1, side, h1 + lift), 0.055);
      const outer = side * 1.12;
      D.both(WHITE, D.P3(x0, 0, h0 + 2.96), D.P3(x1, 0, h1 + 2.96), D.P3(x1, outer, h1 + 2.74), D.P3(x0, outer, h0 + 2.74));
      beam(parts[STEEL], D.P3(x0, outer, h0 + 2.73), D.P3(x1, outer, h1 + 2.73), 0.11);
      const posts = spread(x0, x1, 2.2);
      for (const x of i === 1 ? posts : posts.slice(1)) beam(parts[STEEL], D.P3(x, side, hAt(x) - 0.04), D.P3(x, side, hAt(x) + 2.75), 0.08);
    }
  }
  for (const side of [-1.23, 1.23]) column(parts[PILLAR], D.S(turn + landing / 2, side), 0.2, 0, midY - 0.24, UNIT, 12);
}

/** Variegated shrubs and red crotons trailing over the Core P name wall. */
function corePPlanter(parts, F, left, right, front, y, shallow = false) {
  const rnd = random(Math.round(1883 + left * 37)), offsets = spread(left + 0.23, right - 0.23, 0.29);
  const sprays = parts[LEAF_SPRAY];
  for (const row of shallow ? [-0.24] : [-0.18, -0.73]) for (const center of offsets) {
    const a = center + (rnd() - 0.5) * 0.14, s = front + row + (rnd() - 0.5) * 0.15;
    const color = rnd() < 0.14 ? 3 : rnd() < 0.35 ? 1 : 0;
    const height = (shallow ? 0.46 : 0.63) * (0.74 + 0.39 * rnd());
    leafClump(sprays, F.S(a, s), y - 0.004, shallow ? 0.59 : 0.87, height, color, rnd() * Math.PI);
    leafClump(sprays, F.S(a + 0.08, s + 0.076), y - 0.002, 0.54, height * 0.67, rnd() > 0.8 ? 2 : 1, rnd() * Math.PI);
  }
}

// Small contact shadows below brushed steel, column heads and planters. The campus-wide
// shadow map cannot resolve the thin posts at pedestrian height.
function corePShade(parts, F, a, s, y, w, r, ceiling = false) {
  const p = (u, v) => [...F.P3(a + w * (2 * u - 1), s + r * (2 * v - 1), y), u, v];
  const corners = [p(0, 0), p(0, 1), p(1, 1), p(1, 0)];
  parts[P_SHADE].quad(...(ceiling ? corners.reverse() : corners));
}

// Treads and warning tiles are aligned to the stair, not to the map texture axes.
function corePStrip(out, F, a, b, half, y, across, along) {
  const p = (x, s, u, v) => [...F.P3(x, s, y), u, v];
  upward(out, p(a, -half, 0, 0), p(a, half, across, 0), p(b, half, across, along), p(b, -half, 0, along));
}

function corePSteps(parts, F, half, deck, head, brick) {
  const n = 8, run = head / n, rise = CORE_P_HALL.floor / n, top = deck + CORE_P_HALL.floor;
  const tiles = Math.round(2 * half / 0.15);
  for (let i = 0; i < n; i++) {
    const x = i * run, y = deck + (i + 1) * rise;
    const riser = (out, low, high, repeats, v) => {
      const p = (s, h, u, v) => [...F.P3(x, s, h), u, v];
      out.quad(p(-half, low, 0, 0), p(half, low, repeats, 0), p(half, high, repeats, v), p(-half, high, 0, v));
    };
    riser(parts[P_TILE], y - rise, y - 0.046, tiles / 8, 1 / 8);
    riser(parts[P_NOSE], y - 0.046, y, tiles, 1);
    corePStrip(parts[P_NOSE], F, x, x + 0.071, half, y, tiles, 1);
    corePStrip(parts[P_TILE], F, x + 0.071, x + run, half, y, tiles / 8, 2 / 8);
  }
  for (const [x, y] of [[-0.68, deck + 0.042], [head + 0.18, top + 0.012]]) {
    corePStrip(parts[P_STUDS], F, x, x + 0.42, half - 0.18, y, Math.round((half - 0.18) * 2 / 0.06), 7);
  }
  // Brick cheeks, sloping coping and stainless handrails with short wall brackets.
  for (const side of [-1, 1]) {
    const inner = side * (half - 0.05), outer = side * (half + 0.21), rail = side * (half - 0.16);
    const h = x => deck + 0.90 + rise / 2 + x / head * CORE_P_HALL.floor;
    const along = (x, s, y) => [...F.P3(x, s, y), x / brick.tileW, y / brick.tileH];
    for (const s of [inner, outer]) {
      const [a, b] = (s === inner ? -side : side) > 0 ? [0, head] : [head, 0];
      parts[BRICK].quad(along(a, s, deck), along(b, s, deck), along(b, s, h(b) + 0.13), along(a, s, h(a) + 0.13));
    }
    F.both(TREAD, F.P3(0, inner, h(0) + 0.13), F.P3(0, outer, h(0) + 0.13),
      F.P3(head, outer, h(head) + 0.13), F.P3(head, inner, h(head) + 0.13));
    for (const x of [0, head]) F.end(TREAD, x, inner, outer, deck, h(x) + 0.13, x ? 1 : -1);
    beam(parts[P_STEEL], F.P3(0.04, rail, h(0.04)), F.P3(head, rail, h(head)), 0.046);
    for (const x of [0.04, head * 0.5, head]) beam(parts[P_STEEL], F.P3(x, rail, h(x)), F.P3(x, inner, h(x)), 0.034);
  }
}

/** Champagne-coloured folded metal return. Each rib turns the corner onto the underside. */
function corePPortal(parts, F, half, side, deck, soffit) {
  const wall = side * (half - 0.12), end = side * (half + 1.46), mid = (wall + end) / 2;
  // The folded section drops below the white slats of the neighbouring canopy.
  const near = -0.53, far = 0.79, top = deck + 3.55;
  F.box(BEIGE, near, far, wall, end, deck, soffit);
  F.box(BEIGE, near, 0, -wall, wall, soffit, soffit + 0.2);
  F.box(BRONZE, near, far, wall - 0.012 * side, wall, deck, soffit);
  F.box(BRONZE, near, far, -wall, wall, top + 0.14, soffit);
  F.end(BEIGE, near - 0.005, -wall, wall, top + 0.14, soffit, -1);
  F.end(BEIGE, far + 0.005, -wall, wall, top + 0.14, soffit, 1);
  for (const x of spread(near + 0.065, far - 0.065, 0.15)) {
    F.box(BRONZE, x - 0.05, x + 0.05, wall - 0.13 * side, wall - 0.012 * side, deck + 0.028, top);
    F.front(BEIGE, x - 0.05, x + 0.05, wall - 0.132 * side, deck + 0.028, top, -side);
    F.box(BRONZE, x - 0.05, x + 0.05, -wall, wall, top, top + 0.14);
    F.both(BEIGE, F.P3(x - 0.05, -wall, top - 0.003), F.P3(x + 0.05, -wall, top - 0.003),
      F.P3(x + 0.05, wall, top - 0.003), F.P3(x - 0.05, wall, top - 0.003));
  }
  for (const h of [1.07, 2.14, 3.21]) F.end(PILLAR, near - 0.004, wall, end, deck + h, deck + h + 0.008, -1);
  addEmblemAt(parts[EMBLEM], (x, y, z) => F.P3(near - 0.022 - z, mid + x, deck + 2.59 + y), 0.79, 0.068);
  F.end(NAME, near - 0.024, mid - 0.61, mid + 0.61, deck + 1.52, deck + 2.16, -1);
}

/** Rounded steel ends, wraparound status bands and card readers. The centre lane is wider. */
function corePTurnstiles(parts, F, half, x, y) {
  const width = half - 0.38, row = spread(0.53, width, 0.86), radius = 0.121;
  for (const s of [...row, ...row.map(v => -v)]) {
    F.box(P_STEEL, x, x + 1.08, s - radius, s + radius, y + 0.76, y + 1.035);
    F.box(SHADE, x, x + 1.08, s - radius, s + radius, y + 1.035, y + 1.055);
    for (const end of [-1, 1]) {
      const at = end < 0 ? x : x + 1.08;
      corePShade(parts, F, at, s, y + 0.005, 0.39, 0.36);
      const arc = (i, r) => {
        const t = (i / 10 - 0.5) * Math.PI;
        return F.S(at + end * r * Math.cos(t), s - end * r * Math.sin(t));
      };
      const ring = Array.from({ length: 11 }, (_, i) => arc(i, radius));
      for (let i = 0; i < 10; i++) {
        const p = (j, h) => [ring[j][0], y + h, ring[j][1], j / 10, h];
        parts[P_STEEL].quad(p(i, 0), p(i + 1, 0), p(i + 1, 1.035), p(i, 1.035));
        face(parts[SHADE], ring[i], ring[i + 1], y + 1.035, y + 1.055);
        face(parts[P_GREEN], arc(i, radius + 0.003), arc(i + 1, radius + 0.003), y + 0.894, y + 0.91);
        if (i >= 2 && i < 8) stationPrint(parts[P_PRINT], "arrow", arc(i, radius + 0.004),
          arc(i + 1, radius + 0.004), y + 0.602, y + 0.821, (i - 2) / 6, (i - 1) / 6);
      }
      addCap(parts[SHADE], [ring], () => y + 1.055);
      F.box(P_STEEL, at, at - end * 0.13, s - radius, s + radius, y, y + 0.76);
      F.box(PILLAR, at - 0.055, at + 0.055, s - 0.08, s + 0.08, y + 1.055, y + 1.073);
      F.box(P_GREEN, at - 0.01, at + 0.01, s - 0.034, s + 0.034, y + 1.073, y + 1.077);
    }
    // Folded arm resting along the body leaves each lane passable in both directions.
    const side = s + Math.sign(s) * 0.095;
    F.box(SHADE, x + 0.47, x + 0.60, s, side, y + 0.74, y + 0.80);
    beam(parts[PILLAR], F.P3(x + 0.55, side, y + 0.79), F.P3(x + 0.78, side, y + 0.35), 0.038);
  }
}

function corePDownlight(parts, p, y) {
  const ring = Array.from({ length: 10 }, (_, i) => [p[0] + 0.071 * Math.cos(i * Math.PI / 5), p[1] + 0.071 * Math.sin(i * Math.PI / 5)]);
  column(parts[STONE], p, 0.081, y - 0.115, y, UNIT, 10);
  addCap(parts[LED], [ring], () => y - 0.116, undefined, 1, true);
}

function corePHallFittings(parts, F, floor, soffit, brick, first, last) {
  const print = (key, a, b, s, low, high) =>
    stationPrint(parts[P_PRINT], key, F.S(a, s), F.S(b, s), floor + low, floor + high);
  const pot = (a, b, s, material) => {
    const h = floor + 0.41;
    F.box(material, a, b, s - 0.48, s, floor, h, brick);
    F.box(SHADE, a + 0.03, b - 0.03, s - 0.45, s - 0.03, h, h + 0.01);
    corePPlanter(parts, F, a, b, s, h, true);
    corePShade(parts, F, (a + b) / 2, s - 0.20, floor + 0.011, b - a, 0.68);
  };
  if (first) {
    // The name and dedication plaque on the brick pier beside the readers.
    F.box(BRICK, -0.21, 1.55, -2.87, -1.99, floor, soffit, brick);
    print("anita", -0.10, 1.44, -1.97, 1.94, 2.42);
    print("plaque", 0.29, 1.06, -1.97, 1.12, 1.65);
    pot(-0.1, 1.46, -1.45, P_SOFFIT);
  }
  if (last) {
    const x = F.length - 5.2;
    F.box(P_SOFFIT, x, x + 4.19, -2.06, -1.91, floor + 0.004, floor + 2.24);
    print("hoarding", x, x + 4.19, -1.90, 0.04, 2.23);
    for (const pos of [x + 0.18, x + 3.02]) pot(pos, pos + 0.93, -1.38, SHADE);
  }
  // The low planter at the outside of the colonnade, against the glazed openings.
  const x = last ? 5.9 : 1.98;
  if (!first) pot(x, x + 2.92, 2.64, BRICK);
}

/** Paired tile squares, granite columns with conference wraps, drop panels and downlights. */
function corePColonnade(parts, path, half, floor, soffit, library, brick) {
  const lane = library ? 2.7 : 2.32;
  const left = offsetPolyline(path, lane), right = offsetPolyline(path, -lane);
  let walked = 0, columnAt = 1.2, lampAt = 0.72;
  for (let i = 1; i < path.length; i++) {
    const e = edge(path[i - 1], path[i]), length = e.length;
    const F = axes(parts, path[i - 1], [e.ux, e.uz], [e.nx, e.nz]);
    if (!library) corePHallFittings(parts, { ...F, length }, floor, soffit, brick, i === 1, i === path.length - 1);
    const tile = ([x, z], u, d) => [x, floor + 0.005, z, u, (walked + d) / lane];
    upward(parts[P_INLAY], tile(left[i - 1], 0, 0), tile(left[i], 0, length), tile(right[i], 2, length), tile(right[i - 1], 2, 0));
    for (; lampAt < walked + length; lampAt += 2.63) {
      const d = lampAt - walked;
      for (const s of [-1.04, 1.04]) corePDownlight(parts, e.at(d, s), soffit);
    }
    for (; columnAt < walked + length; columnAt += 5.26) {
      const d = columnAt - walked;
      if (i === path.length - 1 && d > length - 1.5) continue;
      for (const sign of (library ? [1] : [1, -1])) {
        const s = sign * (half - 0.33), p = e.at(d, s);
        column(parts[P_COLUMN], p, 0.27, floor, soffit - 0.10, UNIT, 20);
        F.box(P_SOFFIT, d - 0.79, d + 0.79, s - 0.79, s + 0.79, soffit - 0.11, soffit);
        corePShade(parts, F, d, s, floor + 0.011, 0.96, 0.96);
        corePShade(parts, F, d, s, soffit - 0.115, 0.8, 0.8, true);
        if (sign < 0 || library && columnAt > 13) continue;
        const wrap = k => {
          const a = (k / 20 - 0.5) * Math.PI * 2;
          return e.at(d - sign * 0.275 * Math.sin(a), s - sign * 0.275 * Math.cos(a));
        };
        for (let k = 0; k < 20; k++) stationPrint(parts[P_PRINT], "wrap", wrap(k), wrap(k + 1),
          floor + 0.36, floor + 2.27, k / 20, (k + 1) / 20);
      }
      F.box(PILLAR, d - 0.012, d + 0.012, -half, half, soffit - 0.024, soffit);
    }
    F.box(PILLAR, 0, length, -1.95, -1.924, soffit - 0.022, soffit);
    walked += length;
  }
}

/** The granite steps, landing and colonnade follow each entrance's own surveyed bearing. */
function corePFlight(parts, path, half, deck, soffit, { innerWall = false, brick = UNIT } = {}) {
  const [toe, next] = path, line = edge(toe, next);
  const F = axes(parts, toe, [line.ux, line.uz], [line.nx, line.nz]);
  const upper = deck + CORE_P_HALL.floor, head = 2.38;
  corePSteps(parts, F, half, deck, head, brick);
  corePPortal(parts, F, half, innerWall ? -1 : 1, deck, soffit);
  const ribbon = (points, span) => [...offsetPolyline(points, span), ...offsetPolyline(points, -span).reverse()];
  const landing = [F.S(head, 0), ...path.slice(1)];
  prism(parts[GRANITE], ribbon(landing, half), upper - 0.26, upper, UNIT);
  prism(parts[P_SOFFIT], ribbon(path, half + 0.3), soffit, soffit + 0.26, UNIT);
  // The last leg into the drum is the lobby itself. Keep its door and stairs clear.
  const hall = innerWall ? landing : landing.slice(0, -1);
  corePColonnade(parts, hall, half, upper, soffit, innerWall, brick);
  corePTurnstiles(parts, F, half, head + 2.25, upper + 0.005);
  if (innerWall) {
    // Enclose the Library side (south-west flank) of the covered podium walk so the hollow library shell is not exposed.
    const flank = offsetPolyline(landing, half + 0.12);
    for (let i = 0; i < flank.length - 1; i++) {
      const seg = edge(flank[i], flank[i + 1]);
      if (seg.length < 0.2) continue;
      const put = (part, tile, a, b, y0, y1) => {
        const A = seg.at(a), B = seg.at(b);
        parts[part].quad([A[0], y0, A[1], a / tile.tileW, y0 / tile.tileH], [B[0], y0, B[1], b / tile.tileW, y0 / tile.tileH],
          [B[0], y1, B[1], b / tile.tileW, y1 / tile.tileH], [A[0], y1, A[1], a / tile.tileW, y1 / tile.tileH]);
      };
      put(BRICK, brick, 0, seg.length, upper - 0.05, upper + 1.15);
      put(BRICK, brick, 0, seg.length, soffit - 0.45, soffit + 0.04);
      const bays = Math.max(1, Math.round(seg.length / 4.8)), pitch = seg.length / bays;
      let cur = 0;
      for (let k = 0; k < bays; k++) {
        const w0 = k * pitch + 0.75, w1 = (k + 1) * pitch - 0.75;
        if (w1 <= w0 + 0.4) continue;
        put(BRICK, brick, cur, w0, upper + 1.15, soffit - 0.45);
        put(WINDOW, UNIT, w0, w1, upper + 1.15, soffit - 0.45);
        cur = w1;
      }
      if (cur < seg.length) put(BRICK, brick, cur, seg.length, upper + 1.15, soffit - 0.45);
    }
  }
}

/** The guidance strips turn on the level bridge paving, before the flower beds. */
function corePGuidance(parts, points, y) {
  for (const lateral of [-0.105, 0, 0.105]) {
    const left = offsetPolyline(points, lateral - 0.024), right = offsetPolyline(points, lateral + 0.024);
    for (let i = 1; i < points.length; i++) {
      addCap(parts[P_TACTILE], [[left[i-1], left[i], right[i], right[i-1]]], () => y, undefined, 3);
    }
  }
}

function corePGreenery(parts, F, left, right, s, y) {
  // Drooping clumps catch the grazing light. Leave the red emblem in front
  // of this foliage and repeat the pale diagonal from the living wall.
  const rnd = random(914), sprays = parts[LEAF_SPRAY];
  for (let i = 0; i < 150; i++) {
    const x = left + rnd() * (right - left), h = 0.36 + rnd() * 1.57;
    const size = 0.27 + rnd() * 0.18, drift = (rnd() - 0.5) * 0.13;
    const reach = s + 0.064 + rnd() * 0.09;
    const pale = Math.abs(x - left - (1.96 + h * 0.38 + Math.cos(h * 6) * 0.14)) < 0.14;
    const u = (pale ? 2 : rnd() < 0.38 ? 1 : 0) / 4 + 0.002;
    const p = (a, depth, lift, tx, ty) => [...F.P3(x + a, depth, y + h + lift), u + tx, ty];
    sprays.quad(p(-size * 0.35, s + 0.02, 0, 0, 0), p(size * 0.35, s + 0.02, 0, 0.246, 0),
      p(size * 0.52 + drift, reach, -size, 0.246, 1), p(-size * 0.52 + drift, reach, -size, 0, 1));
  }
  F.box(SHADE, left, right, s, s + 0.052, y + 0.11, y + 0.17);
  for (const x of spread(left + 0.29, right - 0.29, 1)) {
    F.box(PILLAR, x - 0.057, x + 0.057, s - 0.14, s + 0.13, y + 0.028, y + 0.17);
    corePShade(parts, F, x, s, y + 0.034, 0.63, 0.44);
  }
}

/**
 * Hung Hom footbridge entrance. The 2022 and 2025 PolyU wayfinding photographs show the short
 * podium stair left of a planted brick name wall, with gates recessed below the library soffit.
 */
export function buildCorePGate({ end, dir, deck: y, width, face, up, down, routes, ground, inside, brick }) {
  const parts = GATE_PARTS.map(() => new Mesher());
  const [p, q] = face, length = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const u = [(q[0] - p[0]) / length, (q[1] - p[1]) / length], v = [-u[1], u[0]];
  const F = axes(parts, p, u, v), { S, box } = F;
  const project = (point, axis) => (point[0] - p[0]) * axis[0] + (point[1] - p[1]) * axis[1];
  const rect = (a0, a1, s0, s1) => [S(a0, s0), S(a1, s0), S(a1, s1), S(a0, s1)];
  const { fork, leftTurn, library, right } = routes;
  const left = [up, ...library], soffit = y + 4.65;
  const leftEdge = project(up, u) - CORE_P_HALL.halfWidth;

  // The granite concourse overhangs its recessed abutment. Keep the end of the footbridge flush
  // with the concourse, and carry its louvres through to the change of roof on the station span.
  let l0 = Math.min(leftEdge - 2.6, -14.5);
  while (l0 < leftEdge - 0.6 && [S(l0, 1), S(l0, 8.8)].some(inside)) l0 += 0.4;
  const l1 = Math.max(11, project(end, u) + 8), reach = 12.45;
  const paved = [S(l0, -3.1), S(l1, -3.1), S(l1, 8.7), S(l1 - 3.2, reach), S(l0 + 2.5, reach), S(l0, 9.5)];
  box(BRICK, l0 + 0.45, l1 - 0.6, 0.1, 5.35, 0, y - 0.46, brick);
  prism(parts[P_SOFFIT], paved, y - 0.46, y + 0.025, UNIT);
  box(P_SOFFIT, l0 + 2.6, l1 - 3.3, 9.96, 10.32, y - 0.76, y - 0.44);
  for (const a of spread(l0 + 3.3, l1 - 4, 7.8)) {
    const base = S(a, 10.15);
    if (ground(base)) column(parts[P_SOFFIT], base, 0.35, 0, y - 0.74, UNIT, 18);
  }
  addCap(parts[GRANITE], [paved], () => y + 0.028, undefined, 3);

  // Left and right stairs diverge from a common level forecourt; neither runs into the green wall.
  corePFlight(parts, left, CORE_P_HALL.halfWidth, y, y + CORE_P_HALL.soffit, { innerWall: true, brick });
  corePFlight(parts, right, 2.65, y, soffit, { brick });
  corePGuidance(parts, [end, fork, leftTurn, up], y + 0.038);
  corePGuidance(parts, [fork, right[0]], y + 0.039);

  // Two planted brick returns flank the recessed living wall. Each carries a silver column.
  // Stand proud of both the Library corner (s ≈ 0.12) and Block P (s = 0) while leaving both stair approaches clear.
  const g0 = -3.45, g1 = -0.15, greens = 0.26, wf = 0.92, wb = -0.48, wallH = y + 1.70;
  for (const [w0, w1] of [[g0 - 2.73, g0], [g1, g1 + 2.20]]) {
    box(BRICK, w0, w1, wb, wf, y + 0.02, wallH, brick);
    box(STONE, w0 - 0.025, w1 + 0.025, wb - 0.02, wf + 0.02, wallH, wallH + 0.045);
    corePPlanter(parts, F, w0, w1, wf, wallH + 0.045);
    column(parts[PILLAR], S((w0 + w1) / 2, wf - 0.72), 0.46, wallH, soffit + 0.04, UNIT, 28);
    box(P_SOFFIT, w0 - 0.18, w1 + 0.18, wb - 2.2, 2.43, soffit, soffit + 0.26);
  }
  F.front(PLAQUE, g0 - 2.56, g0 - 0.17, wf + 0.024, wallH - 0.91, wallH - 0.22);
  // Return cheeks from the two planters back to the recessed living wall.
  box(BRICK, g0 - 0.02, g0 + 0.02, greens - 0.02, wf, y + 0.02, wallH, brick);
  box(BRICK, g1 - 0.02, g1 + 0.02, greens - 0.02, wf, y + 0.02, wallH, brick);
  box(SHADE, g0, g1, greens - 0.22, greens - 0.05, y + 0.02, y + 0.12);
  box(PILLAR, g0, g1, greens - 0.20, greens, y + 0.12, y + 1.88);
  F.front(LIVING, g0, g1, greens + 0.015, y + 0.12, y + 1.88);
  corePGreenery(parts, F, g0, g1, greens, y);
  const [ex, ez] = S((g0 + g1) / 2, greens + 0.18);
  addEmblemAt(parts[EMBLEM], (x, h, z) => [ex + u[0] * x + v[0] * z, y + 1.03 + h, ez + u[1] * x + v[1] * z], 1.22, 0.08);
  // Portrait-format display and clear notice holder on the right brick return.
  box(SHADE, g1 + 0.06, g1 + 1.02, wf + 0.015, wf + 0.47, y + 0.03, y + 0.085);
  box(SHADE, g1 + 0.10, g1 + 0.98, wf + 0.07, wf + 0.18, y + 0.085, y + 2.10);
  stationPrint(parts[P_PRINT], "race", S(g1 + 0.133, wf + 0.19), S(g1 + 0.947, wf + 0.19), y + 0.14, y + 2.063);
  corePShade(parts, F, g1 + 0.54, wf + 0.26, y + 0.035, 1.02, 0.69);
  const holder = g1 + 1.55;
  box(STEEL, holder - 0.19, holder + 0.19, wf + 0.038, wf + 0.42, y + 0.03, y + 0.10);
  box(P_STEEL, holder - 0.018, holder + 0.018, wf + 0.20, wf + 0.24, y + 0.10, y + 1.39);
  box(GLASS, holder - 0.23, holder + 0.23, wf + 0.24, wf + 0.32, y + 0.86, y + 1.4);
  for (const level of [0.85, 1.4]) box(P_STEEL, holder - 0.24, holder + 0.24, wf + 0.23, wf + 0.33, y + level, y + level + 0.017);

  // A glazed skylight continues the gap between the wings. The entrance louvres flank it.
  const c0 = l0 + 0.55, c1 = Math.max(project(right[0], u) + 3.2, project(end, u) + 3.5), near = 2.34, far = 7.55;
  const blade = y + 3.88;
  for (const [a0, a1] of [[c0, g0], [g1, c1]]) {
    for (const a of spread(a0 + 0.12, a1 - 0.12, 0.29)) box(WHITE, a - 0.072, a + 0.072, near, far, blade, blade + 0.24);
  }
  for (const a of [g0, g1]) box(STEEL, a - 0.07, a + 0.07, -4.8, far, blade + 0.18, blade + 0.32);
  const skylight = spread(-4.8, far, 1.6);
  for (let i = 1; i < skylight.length; i++) {
    const back = skylight[i - 1], front = skylight[i];
    box(STEEL, g0, g1, back - 0.035, back + 0.035, blade + 0.21, blade + 0.30);
    addCap(parts[GLASS], [rect(g0, g1, back, front)], () => blade + 0.30);
  }
  for (const s of [near, (near + far) / 2, far]) box(STEEL, c0, c1, s - 0.06, s + 0.06, blade + 0.22, blade + 0.33);
  box(WHITE, c0 - 0.12, c1 + 0.12, far, far + 0.13, blade - 0.045, blade + 0.34);
  for (const a of [c0 - 0.10, c1]) box(WHITE, a, a + 0.10, near, far + 0.13, blade - 0.045, blade + 0.34);
  column(parts[PILLAR], S(c0 + 0.14, far - 0.20), 0.095, y, blade + 0.20, UNIT, 12);

  // The glass transition follows the actual bridge axis. A skewed inner edge meets the two
  // squared edges of the slatted canopy, while the outer edge meets the station roof at 7 m.
  const out = [-dir[0], -dir[1]], B = axes(parts, end, out, [-out[1], out[0]]);
  const halfRoof = (width + 0.8) / 2, join = 7, innerH = blade + 0.22, outerH = y + 2.8;
  const limit = (point, axis, edge) => {
    const towardsEdge = out[0] * axis[0] + out[1] * axis[1];
    return towardsEdge > 0.001 ? (edge - project(point, axis)) / towardsEdge : Infinity;
  };
  const innerX = side => Math.max(0, Math.min(join - 0.1, limit(B.S(0, side), u, c1), limit(B.S(0, side), v, far + 0.10)));
  const station = (side, t) => B.P3(innerX(side) * (1 - t) + join * t, side, innerH * (1 - t) + outerH * t);
  // Split at the louvre corner so the flashing follows its L-shaped perimeter exactly.
  const corner = S(c1, far + 0.10), sideOfCorner = (corner[0] - end[0]) * B.v[0] + (corner[1] - end[1]) * B.v[1];
  const ribs = [...spread(-halfRoof, halfRoof, 1.18), sideOfCorner].filter(a => a >= -halfRoof && a <= halfRoof).sort((a, b) => a - b);
  for (const side of ribs) beam(parts[STEEL], station(side, 0), station(side, 1), 0.075);
  for (let i = 1; i < ribs.length; i++) {
    const left = ribs[i - 1], right = ribs[i];
    if (right - left < 0.001) continue;
    upward(parts[GLASS], station(left, 0), station(left, 1), station(right, 1), station(right, 0));
    for (const t of [0, 1]) beam(parts[STEEL], station(left, t), station(right, t), 0.105);
  }
  if (ground(down[1])) corePStreetStair(parts, down, y);

  // The gate tour frames both flights and the central wall from the station side.
  const aimA = (project(up, u) + project(right[0], u)) / 2, aimS = 0.5;
  return {
    passage: { path: [fork, ...right], halfWidth: 2.65, floor: y + 0.025, lobbyFloor: y + CORE_P_HALL.floor, soffit },
    geometry: mergeMeshers(parts), concourse: ccw(paved), frame: rect(aimA - 4.1, aimA + 4.1, aimS - 2.5, aimS + 2.5),
    clear: rect(l0 - 1, l1 + 1, -0.5, reach + 2), view: [Math.atan2(v[0], v[1]) / DEG + 4, -2.5, 16.8, y + 1.72, 70]
  };
}

/**
 * Where the main entrance is, as OpenStreetMap maps it (latitude, longitude): the Tsim Sha Tsui
 * District Kaifong Welfare Association Square inside the gate (way 575344541), the main stair's foot
 * and head (way 210780947), Tang Ping Yuan Square on the podium at its head (way 575344540), and the
 * wall along Cheong Wan Road that ends at the square's corner (way 1447164686).
 */
export const MAIN_ENTRANCE = {
  square: [[22.3029326, 114.1783887], [22.3029001, 114.1783268], [22.3028909, 114.1783075], [22.3027941, 114.1781196], [22.3027525, 114.1781446],
    [22.302684, 114.1781858], [22.3027513, 114.1783194], [22.3027178, 114.1783406], [22.3027852, 114.1784729], [22.3028598, 114.1784303]],
  stair: [[22.3028598, 114.1784303], [22.3029444, 114.1785967]],
  podium: [[22.3030322, 114.178541], [22.3029444, 114.1785967], [22.302868, 114.1786431], [22.3028952, 114.1786924], [22.3028467, 114.1788774],
    [22.3031473, 114.1789658], [22.3032337, 114.1786354], [22.3030571, 114.1785849]],
  street: [[22.3029085, 114.1776452], [22.3027941, 114.1781196]]
};

/** The as-built Core A portal, seen from Cheong Wan Road in PolyU's 2022 unveiling photographs. */
function mainEntrancePortal(parts, P, w0, w1, brick) {
  const lip = 1.3, throat = -1.45, back = -3.45;
  const crown = 7.55, high = 7.25, low = 5.55;
  const left = w0 + 0.28, right = w1 - 0.78;
  const leftIn = left + 2.0, rightIn = right - 3.25;
  // The outer corner wraps back in brick. The front and back edges of the opening are nested
  // rectangles: the brick left jamb, champagne soffit and sign wall all flare towards the street.
  const roundEnd = Array.from({ length: 9 }, (_, i) => {
    const t = Math.PI * i / 16, r = 0.72;
    return P.S(w1 - r + r * Math.cos(t), lip - r + r * Math.sin(t));
  });
  const plan = [P.S(w0, back), P.S(w1, back), ...roundEnd, P.S(w0, lip)];
  prism(parts[BRICK], plan, high, crown, brick);
  prism(parts[BRICK], [P.S(w0, back), P.S(leftIn, back), P.S(leftIn, throat), P.S(left, lip), P.S(w0, lip)], 0, high, brick);
  prism(parts[BRICK], [P.S(rightIn, back), P.S(w1, back), ...roundEnd, P.S(right, lip), P.S(rightIn, throat)], 0, high, brick);
  P.both(BEIGE, P.P3(left, lip, high), P.P3(right, lip, high), P.P3(rightIn, throat, low), P.P3(leftIn, throat, low));
  P.box(BEIGE, leftIn, rightIn, back, throat, low, high);
  for (const t of [0.25, 0.5, 0.75]) {
    beam(parts[STONE], P.P3(left + t * (right - left), lip, high - 0.005),
      P.P3(leftIn + t * (rightIn - leftIn), throat, low - 0.005), 0.012);
  }

  // The full-height right return is the sign face. Place the relief and lettering in its own
  // plane so that they also line up when viewed obliquely along the colonnade.
  const a = P.S(rightIn, throat), b = P.S(right, lip), width = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const dir = [(b[0] - a[0]) / width, (b[1] - a[1]) / width], normal = [-dir[1], dir[0]];
  const sign = axes(parts, a, dir, normal);
  P.both(BEIGE, sign.P3(0, 0.015, 0), sign.P3(width, 0.015, 0),
    sign.P3(width, 0.015, high), sign.P3(0, 0.015, low));
  const mid = width * 0.56;
  addEmblemAt(parts[EMBLEM], (x, y, z) => sign.P3(mid + x, 0.045 + z, 4.75 + y), 1.86, 0.14);
  sign.front(NAME, mid - 1.31, mid + 1.31, 0.044, 2.54, 4.04);
  flowerBed(parts, sign, width * 0.23, width + 1.05, 0.08, 1.44, 0.48, 41, brick, { crotons: 0.3 });
  plantings(parts, sign, width * 0.23 + 0.25, width + 0.85, 0.44, 1.36, 0.52, 11, { crotons: 0.3 });

  // A run of narrow folded fins turns up both sides of the recessed opening and continues
  // across the soffit. Light strips sit in the recess, behind the outer brick edge.
  for (const s of spread(back + 0.05, throat - 0.06, 0.23)) {
    P.box(BRONZE, leftIn - 0.015, leftIn + 0.08, s - 0.035, s + 0.035, 0.25, low);
    P.box(BRONZE, rightIn - 0.08, rightIn + 0.015, s - 0.035, s + 0.035, 0.25, low);
    P.box(BRONZE, leftIn, rightIn, s - 0.035, s + 0.035, low - 0.085, low);
  }
  for (const s of [throat - 0.14, back + 0.19]) {
    P.box(LED, leftIn + 0.12, rightIn - 0.12, s - 0.025, s + 0.025, low - 0.065, low - 0.035);
  }

  // The photovoltaic modules sit inboard of the front course of brick.
  for (let x = w0 + 0.55; x + 1.6 < w1 - 0.55; x += 1.76) {
    const panel = [[x, back + 0.25, 0, 0], [x + 1.6, back + 0.25, 1, 0],
      [x + 1.6, lip - 0.62, 1, 2], [x, lip - 0.62, 0, 2]];
    upward(parts[SOLAR], ...panel.map(([a, s, tx, ty]) => [...P.P3(a, s, crown + 0.04), tx, ty]));
  }
}

/**
 * The Core A main entrance (2022) on Cheong Wan Road, laid out on MAIN_ENTRANCE (in local metres):
 * the portal stands across the mouth of the square with its face to the street and the brick
 * colonnade running off along the street from its pier; inside, the living wall and its pool line
 * the square's north-west side, and from the square's far end the grand stair climbs two floors to
 * Tang Ping Yuan Square on the podium, between stepped planters, under the red-and-white slatted
 * ceiling with the emblem hanging from it. `ground(point)` says open ground lies there and
 * `inside(point)` that a building stands there. Returns the gate and the stair (with the podium
 * square) as separate geometries, with the ground each covers, a view of each [yaw, pitch, distance?]
 * and the trees that flank the gate.
 */
export function buildMainEntrance({ square, stair, podium, street, ground, inside, brick }) {
  const gate = GATE_PARTS.map(() => new Mesher()), up = GATE_PARTS.map(() => new Mesher());
  // Axes up the channel between the buildings: from the square's corner on the street, `a` along the
  // stair's line into the campus and `s` across it to the south-east. The portal's axes run across
  // the mouth from the same corner, with `s` out towards the street.
  const [foot, head] = stair, length = Math.hypot(head[0] - foot[0], head[1] - foot[1]);
  const u = [(head[0] - foot[0]) / length, (head[1] - foot[1]) / length], v = [-u[1], u[0]], out = [-u[0], -u[1]];
  const O = street[street.length - 1], C = axes(gate, O, u, v), U = axes(up, O, u, v), P = axes(gate, O, v, out);
  const along = (p) => (p[0] - O[0]) * u[0] + (p[1] - O[1]) * u[1], across = (p) => (p[0] - O[0]) * v[0] + (p[1] - O[1]) * v[1];
  const mouth = Math.max(...square.filter((p) => Math.abs(along(p)) < 3).map(across));
  const aFoot = along(foot), aHead = along(head), sMid = across(foot), deck = 7.6;  // the podium, two floors up

  // The pale granite and brick bands continue through the gate and meet the brick-paved
  // footway to either side. Align the bands with the forecourt and the main stair.
  addCap(gate[PAVING], [square], () => 0.27, undefined, 6);
  const kerb = (a) => { let r = 0.5; while (r < 9 && ground(P.S(a, r + 1.5))) r += 0.5; return r; };
  for (const [a0, a1, surface] of [[-3.1, -0.4, PAVERS], [-0.4, mouth - 1.3, PAVING], [mouth - 1.3, mouth + 3, PAVERS]]) {
    const edge = spread(a0, a1, 2.4), apron = [...edge.map((a) => P.S(a, 0)), ...[...edge].reverse().map((a) => P.S(a, kerb(a)))];
    prism(gate[STONE], apron, 0, 0.24);
    addCap(gate[surface], [apron], (p) => 0.27 + 0.014 * along(p) / kerb(across(p)), undefined, 5);
  }
  const paving = gate[PAVING];
  for (let i = 0; i < paving.count; i++) {
    const p = [paving.position[3 * i], paving.position[3 * i + 2]];
    paving.uv[2 * i] = (across(p) - sMid) / 7.8;
    paving.uv[2 * i + 1] = along(p) / 7.8;
  }

  const w0 = -2.7, w1 = mouth + 1.85;
  mainEntrancePortal(gate, P, w0, w1, brick);

  // The colonnade along the street from the portal's pier: brick piers with bronze screens under a
  // dark cornice, roofed back to the low block's face.
  const [c0, cl] = [street[0], Math.hypot(O[0] - street[0][0], O[1] - street[0][1])], cu = [(O[0] - c0[0]) / cl, (O[1] - c0[1]) / cl];
  const K = axes(gate, c0, cu, [-cu[1], cu[0]]);
  colonnade(gate, K, 1.0, cl - 4.1, 0, 6.6, brick);
  K.box(BRONZE, 0.3, cl - 3.4, -1.3, -0.1, 6.6, 6.9);

  // Inside, on the left, on the low block's face: the living wall over its pool, bronze fins either
  // side; a rope line along the drop-off on the right.
  livingWall(gate, C, 4.1, 14.1, -0.52, 0.75, 4.72);
  for (const [f0, f1] of [[3.5, 3.75], [14.5, 15.6]]) for (const a of spread(f0, f1, 0.3)) C.box(BRONZE, a - 0.04, a + 0.04, -0.52, -0.2, 0.3, 5.35);
  stanchions(gate, C, 3.5, Math.min(mouth, 15) - 0.6, mouth - 0.6);

  // The grand stair, two floors in three flights with a landing between each, a brick planter each
  // side stepping up with it (shrubs, flowers, lamps on the inner edge, a light in its face at each
  // step it starts on) and a steel handrail up the middle.
  const wallAt = (a, dir) => {
    for (let s = sMid; Math.abs(s - sMid) < 25; s += dir * 0.25) if (inside(U.S(a, s))) return s - dir * 0.15;
    return sMid + dir * 10;
  };
  const probes = [aFoot + 1, (aFoot + aHead) / 2, aHead - 1];
  const sLo = Math.max(...probes.map((a) => wallAt(a, -1))), sHi = Math.min(...probes.map((a) => wallAt(a, 1)));
  const half = Math.min(6.5, (sHi - sLo) / 2 - 2), s0 = sMid - half, s1 = sMid + half;
  const N = Math.round(deck / 0.165), rise = deck / N, rest = 2.0, turns = [Math.round(N / 3), Math.round((2 * N) / 3)];
  const tread = (aHead - aFoot - 0.6 - turns.length * rest) / (N - 1 - turns.length), start = [];
  start[N] = aHead;  // step i runs from start[i] to start[i + 1]; step N is the podium
  for (let i = N - 1; i >= 1; i--) start[i] = start[i + 1] - (turns.includes(i) ? rest : tread);
  for (let i = 1; i < N; i++) {
    U.box(TREAD, start[i], start[i + 1], s0, s1, 0, i * rise);
    U.box(STONE, start[i], start[i] + 0.07, s0, s1, i * rise - 0.035, i * rise + 0.006);  // a pale stone nosing
  }
  const lamp = (a, s, y) => {
    beam(up[STEEL], U.P3(a, s, y), U.P3(a, s, y + 0.55), 0.07);
    U.box(LED, a - 0.09, a + 0.09, s - 0.09, s + 0.09, y + 0.55, y + 0.68);
  };
  for (const [p0, p1, inner] of [[sLo, s0, s0 - 0.25], [s1, sHi, s1 + 0.25]]) {
    const rows = Math.max(1, Math.round((p1 - p0) / 1.35)), face = p0 < s0 ? [p1 + 0.005, p1 + 0.035] : [p0 - 0.035, p0 - 0.005];
    for (let i = 1; i < N; i += 4) {
      const j = Math.min(N, i + 4), a0 = start[i] - (i === 1 ? 0.6 : 0), a1 = start[j], y = (j - 1) * rise + 0.9;
      U.box(BRICK, a0, a1, p0, p1, 0, y, brick);
      U.box(STONE, a0, a1, p0 - 0.03, p1 + 0.03, y, y + 0.06);  // coping
      for (let r = 0; r < rows; r++) {
        plantings(up, U, a0 + 0.1, a1 - 0.1, p0 + ((p1 - p0) * r) / rows + 0.08, p0 + ((p1 - p0) * (r + 1)) / rows - 0.08, y + 0.06,
          13 + i * 29 + r * 7 + Math.round(p0 * 11), { crotons: 0.2 });
      }
      if (i % 8 === 1) lamp(a1 - 0.3, inner, y + 0.06);
      U.box(LED, a0 + 0.15, a0 + 0.3, face[0], face[1], i * rise + 0.22, i * rise + 0.32);
    }
  }
  const railAt = (a) => {
    let i = 1;
    while (i < N - 1 && start[i + 1] <= a) i++;
    return i * rise + 0.95;
  };
  const posts = [];
  for (let a = start[1] + 0.3; a < aHead - 0.4; a += 1.5) posts.push(a);
  posts.push(aHead - 0.3);
  for (const a of posts) beam(up[STEEL], U.P3(a, sMid, railAt(a) - 0.95), U.P3(a, sMid, railAt(a)), 0.06);
  for (let k = 1; k < posts.length; k++) beam(up[STEEL], U.P3(posts[k - 1], sMid, railAt(posts[k - 1])), U.P3(posts[k], sMid, railAt(posts[k])), 0.055);

  // Tang Ping Yuan Square at the stair's head, on the podium between the buildings round it.
  const top = offsetRing(ccw(podium), 0.12);
  prism(up[BRICK], top, 0, deck - 0.02, brick);
  addCap(up[PAVING], [top], () => deck, undefined, 6);

  // Over the stair, from building to building, the slatted ceiling with the emblem hanging at its
  // heart, and on its front beam the university's name, facing the gate.
  const ys = deck + 2.75, e0 = aFoot - 1.5, e1 = aHead + 0.6;
  slatCeiling(up, U, e0, e1, sLo, sHi, ys, { emblem: 7.4, at: [(aFoot + aHead) / 2, sMid] });
  // From the forecourt the canopy reads as an open row of red triangles under a dark
  // lettered fascia. The slim bottom chord leaves the stair and its white ceiling visible.
  const front = e0 - 0.48, chords = spread(sLo, sHi, 2.45);
  for (let i = 1; i < chords.length; i++) {
    const s = (chords[i - 1] + chords[i]) / 2;
    beam(up[RED], U.P3(front, chords[i - 1], ys), U.P3(front, s, ys + 1.16), 0.105);
    beam(up[RED], U.P3(front, s, ys + 1.16), U.P3(front, chords[i], ys), 0.105);
  }
  U.box(RED, front - 0.065, front + 0.065, sLo, sHi, ys - 0.08, ys + 0.05);
  U.box(BRONZE, front - 0.12, e0 + 0.12, sLo, sHi, ys + 1.12, ys + 1.81);
  U.end(SIGN, front - 0.13, sMid - 5.05, sMid + 5.05, ys + 1.13, ys + 1.8, -1);

  const rect = (X, a0, a1, b0, b1) => [X.S(a0, b0), X.S(a1, b0), X.S(a1, b1), X.S(a0, b1)];
  const yaw = Math.atan2(out[0], out[1]) / DEG;  // looking in from the street
  return {
    gate: mergeMeshers(gate), stair: mergeMeshers(up), podium: top,
    gateFrame: rect(P, w0 - 0.5, w1 + 1, -8, 3), gateClear: rect(C, -9, aFoot, sLo - 0.2, sHi), gateView: [yaw + 4, -3.7, 24, 3.5],
    stairFrame: rect(U, e0, e1, sLo, sHi), stairClear: rect(U, e0 - 1, e1 + 1, sLo - 1, sHi + 1), stairView: [yaw + 6, -5, 30],
    trees: [[...P.S(-8, -2.6), 1.05], [...P.S(w1 + 2.6, -4.8), 1.2]]
  };
}

/**
 * Where the Block Z footbridge comes down beside the Innovation Tower: a landing at the bridge's
 * level reaching across to the tower's podium, then an escalator beside a stair running `down`
 * to the ground under a sloped glass canopy on a steel frame.
 */
export function buildEscalatorLanding({ end, dir, deck, width, down, podium, inside }) {
  const parts = GATE_PARTS.map(() => new Mesher());
  const at = frame(end, dir), half = width / 2 + 0.4;
  const span = 1.732 * deck, lane = 3.8;  // 30° escalator
  const foot = frame([end[0] + down[0] * 2.4, end[1] + down[1] * 2.4], down);  // escalator axes, from the landing's edge
  const landing = hull([at(-0.6, half), at(-0.6, -half), at(4.2, half), at(4.2, -half), ...(podium ? [podium] : []),
    foot(0, lane / 2 + 0.3), foot(0, -lane / 2 - 0.3), foot(-2.2, lane / 2 + 0.3), foot(-2.2, -lane / 2 - 0.3)]);
  prism(parts[STONE], landing, deck - 0.9, deck);
  const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.2;
  const opening = [[at(-0.6, half), at(-0.6, -half)], [foot(0, lane / 2 + 0.3), foot(0, -lane / 2 - 0.3)]];
  balustrade(parts, landing, deck, (a, b) => opening.some(([p, q]) => (near(a, p) && near(b, q)) || (near(a, q) && near(b, p)))
    || inside([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]));

  // Escalator truss (white cladding) on the left, stair on the right, rising from the ground.
  const y = (a) => deck * (1 - a / span);
  const point = (a, s, lift = 0) => { const [x, z] = foot(a, s); return [x, y(a) + lift, z]; };
  const slope = (mesher, s0, s1, lift, flip) => {
    const quad = [point(0, s0, lift), point(span, s0, lift), point(span, s1, lift), point(0, s1, lift)];
    if (flip) mesher.quad(quad[0], quad[3], quad[2], quad[1]);
    else mesher.quad(...quad);
  };
  slope(parts[STEEL], 0.1, lane / 2 - 0.1, 0.05, false);      // escalator treads
  slope(parts[STEEL], 0.1, lane / 2 - 0.1, 0.05, true);
  slope(parts[WHITE], 0, lane / 2, -1.0, false);              // truss underside
  slope(parts[WHITE], 0, lane / 2, -1.0, true);
  for (const s of [0, lane / 2]) {                            // truss sides and glass balustrades
    const side = (a, lift) => point(a, s, lift);
    parts[WHITE].quad(side(0, -1.0), side(span, -1.0), side(span, 0.05), side(0, 0.05));
    parts[WHITE].quad(side(0, 0.05), side(span, 0.05), side(span, -1.0), side(0, -1.0));
    parts[GLASS].quad(side(0, 0.05), side(span, 0.05), side(span, 1.05), side(0, 1.05));
    parts[GLASS].quad(side(0, 1.05), side(span, 1.05), side(span, 0.05), side(0, 0.05));
    beam(parts[STEEL], side(0, 1.05), side(span, 1.05), 0.12);
  }
  const steps = Math.round(deck / 0.17), tread = span / steps;
  for (let i = 0; i < steps - 1; i++) {                       // stair beside it
    block(parts[STONE], foot, i * tread, (i + 1) * tread, -lane / 2, -0.1, 0, deck - (i + 1) * (deck / steps));
  }
  beam(parts[STEEL], point(0, -lane / 2 - 0.05, 1.0), point(span, -lane / 2 - 0.05, 1.0), 0.07);

  // Glass canopy: flat over the landing's edge, then down the slope, on steel posts and frames.
  const roof = (a) => (a <= 0 ? deck : y(a)) + 3.2;
  const cover = [-2.4, 0, span * 0.5, span + 0.8];
  for (let i = 1; i < cover.length; i++) {
    const p = cover[i - 1], q = cover[i];
    const corner = (a, s) => { const [x, z] = foot(a, s); return [x, roof(Math.min(a, span)), z]; };
    const pts = [corner(p, lane / 2 + 0.6), corner(q, lane / 2 + 0.6), corner(q, -lane / 2 - 0.6), corner(p, -lane / 2 - 0.6)];
    parts[GLASS].quad(...pts);
    parts[GLASS].quad(pts[0], pts[3], pts[2], pts[1]);
    beam(parts[STEEL], pts[0], pts[1], 0.16);
    beam(parts[STEEL], pts[3], pts[2], 0.16);
    beam(parts[STEEL], pts[0], pts[3], 0.12);
  }
  for (let a = -2.2; a <= span + 0.6; a += 4.2) {             // cross frames, and posts down to the landing or the ground
    const top = roof(Math.min(a, span)), l = foot(a, lane / 2 + 0.6), r = foot(a, -lane / 2 - 0.6);
    beam(parts[STEEL], [l[0], top, l[1]], [r[0], top, r[1]], 0.12);
    for (const p of [l, r]) beam(parts[STEEL], [p[0], a <= 0 ? deck : 0, p[1]], [p[0], top, p[1]], 0.16);
  }
  return mergeMeshers(parts);
}

/**
 * Ho & Kwok Square (何耀光郭佩珍伉儷廣場), before the Industrial Centre where the Block Z footbridge
 * comes down, as OpenStreetMap maps it (latitude, longitude): the square (way 575357201) and the
 * round stone planter in it (way 1424958624).
 */
export const HO_KWOK = {
  square: [[22.3054263, 114.1804652], [22.3054236, 114.1804809], [22.3053871, 114.1806216], [22.3053785, 114.1806573], [22.3053371, 114.1808283],
    [22.3051811, 114.1807806], [22.3049989, 114.1807248], [22.3050779, 114.1804169], [22.3050924, 114.1803603], [22.3050657, 114.1803509],
    [22.3050585, 114.1803296], [22.3050778, 114.1803128], [22.305085, 114.1802934], [22.3050856, 114.1802725], [22.3050797, 114.1802527],
    [22.3050736, 114.1802442], [22.3050678, 114.1802363], [22.3050515, 114.1802251], [22.3050474, 114.1802241], [22.3050528, 114.1801978],
    [22.3051054, 114.1799896], [22.3051285, 114.1799959], [22.305167, 114.1800063], [22.3051174, 114.1802162], [22.3052111, 114.1802437],
    [22.3051664, 114.1804133], [22.3051971, 114.1804221], [22.3052927, 114.1804494], [22.3053208, 114.1804574], [22.3053477, 114.1804635],
    [22.3053695, 114.180464]],
  planter: [[22.305238, 114.1806629], [22.3052587, 114.1806404], [22.3052626, 114.1806089], [22.3052481, 114.1805813], [22.3052198, 114.1805687],
    [22.3051905, 114.1805781], [22.305173, 114.1806052], [22.3051752, 114.1806382], [22.3051949, 114.1806618], [22.3052238, 114.1806677]]
};

/**
 * Ho & Kwok Square: warm brick paving, and the round stone planter planted thick with shrubs and
 * red-leaved crotons round a tree. Returns the geometry and the tree [x, z, scale, base].
 */
export function buildHoKwokSquare({ square, planter }) {
  const parts = GATE_PARTS.map(() => new Mesher()), rnd = random(53);
  addCap(parts[PAVERS], [square], () => 0.28, undefined, 5);
  const [cx, cz] = centroid(planter), r = planter.reduce((sum, [x, z]) => sum + Math.hypot(x - cx, z - cz), 0) / planter.length;
  const ring = (radius, n = 24) => Array.from({ length: n }, (_, j) => [cx + Math.cos((-j * Math.PI * 2) / n) * radius, cz + Math.sin((-j * Math.PI * 2) / n) * radius]);
  prism(parts[STONE], ring(r), 0, 0.62);
  addCap(parts[SHRUB], [ring(r - 0.3)], () => 0.66, undefined, 2);
  const sprays = parts[LEAF_SPRAY];
  for (let k = 0; k < 64; k++) {
    const angle = k * 2.4, d = (r - 0.42) * Math.sqrt((k + 1) / 64);
    const center = [cx + Math.cos(angle) * d, cz + Math.sin(angle) * d];
    leafClump(sprays, center, 0.64, 1.31, 1.18 - 0.54 * d / r + rnd() * 0.22, rnd() < 0.32 ? 3 : k % 2, angle);
  }
  return { geometry: mergeMeshers(parts), trees: [[cx, cz, 1.15, 0.62]] };
}

/** Same material slots as the other entrances, with the deck built only once. */
export function buildGreenRoof(podium, height) {
  const parts = Object.fromEntries(GATE_PARTS.map(key => [key, new Mesher()]));
  const trees = buildInnovationGarden(parts, podium, height);
  return { geometry: mergeMeshers(GATE_PARTS.map(key => parts[key])), trees };
}
