// Roof terrace at the Jockey Club Innovation Tower. Coordinates are local survey
// metres. OSM 1294954759/60 gives two overlapping building parts. Use one level
// podium that ends at the fork of ways 1424958639/40, then descend towards the
// VA–S link (496436718). Heights of the terrace tiers and planting are estimates.
import { addCap, addEmblem, beam, block, ccw, edge, emblemOutlines, lerp, level, offsetPolyline, offsetRing, pane, prism, roundCorners, shelf, upward, wall } from "./campusGeometry.js";
import { leafClump } from "./campusStreet.js";

const fork = [-5.3, -55.8], spine = edge([15.2, -46.9], fork);
const { length: L, at } = spine;
const raised = ([x, z], y) => [x, y, z];
const xyz = (s, d, y) => raised(at(s, d), y);
const offset = ([x, z]) => (x - fork[0]) * spine.nx + (z - fork[1]) * spine.nz;
function side(p, q) {
  const s = spine.along(p), t = spine.along(q);
  return a => lerp(offset(p), offset(q), (a - s) / (t - s));
}
const left = side([17, -42.8], [-19.8, -53.5]), right = side([19.8, -52.2], [-5.9, -73.3]);

// The slab and parapet must use the very same two cuts. Clipping the whole
// building against the stair axis would also cut off the far northern tip.
export function terraceOutline(ring) {
  return ring.map(p => {
    if (p[1] < -55 || spine.along(p) > L) return p;
    return at(L, offset(p) < 0 ? left(L) : right(L));
  });
}

export function isApproachJoint(p, q) {
  return Math.abs(spine.along(p) - L) < 0.01 && Math.abs(spine.along(q) - L) < 0.01;
}

function shade(parts, p, q, y, radius) {
  const e = edge(p, q);
  const uv = (a, b) => [...raised(e.at(a * e.length, (b * 2 - 1) * radius), y), a, b];
  upward(parts.pShade, uv(0, 0), uv(0, 1), uv(1, 1), uv(1, 0));
}

// The aluminium cheek widens towards the tower. A band of shadow below its
// projecting edge separates the folded panel seams from the glazing underneath.
function inclinedWing(parts, low, deck) {
  const near = 2.16, bays = 18, head = low + 3.32;
  const base = s => lerp(head, deck, s / L);
  const point = (s, t, lift) => xyz(s, lerp(near, right(s), t), base(s) + lift);
  for (let i = 0; i < bays; i++) {
    const a = L * i / bays, b = L * (i + 1) / bays;
    for (let j = 0; j < 5; j++) {
      const d = j / 5, e = (j + 1) / 5;
      upward(parts.white, point(a, d, 0), point(b, d, 0), point(b, e, 0), point(a, e, 0));
      if (i) beam(parts.pColumn, point(a, d, 0), point(a, e, 0), 0.021);
      if (j) beam(parts.pColumn, point(a, d, 0), point(b, d, 0), 0.023);
    }
    for (const side of [0, 1]) {
      const p = (s, h) => point(s, side, h);
      const bottom = (t, h) => xyz(t, side ? right(t) : near, h);
      const lo = side ? a : b, hi = side ? b : a;
      parts.white.quad(p(lo, -0.38), p(hi, -0.38), p(hi, 0), p(lo, 0));
      parts.shade.quad(p(lo, -0.5), p(hi, -0.5), p(hi, -0.38), p(lo, -0.38));
      parts.window.quad(bottom(lo, 0.25), bottom(hi, 0.25), p(hi, -0.5), p(lo, -0.5));
      beam(parts.steel, bottom(a, 0.27), p(a, -0.49), 0.076);
      if (side) for (const y of [1.02, 3.8, 4.28]) {
        if (base(a) > y + 0.54) beam(parts.steel, bottom(a, y), bottom(b, y), 0.105);
      }
    }
  }
  block(parts.window, at, 0, 0.06, near, right(0), low - 0.08, head - 0.37);
  block(parts.white, at, -0.72, 0.005, near, right(0), head - 0.38, head);
  block(parts.led, at, -0.59, -0.53, near + 0.1, right(0) - 0.1, head - 0.41, head - 0.38);
  for (let j = 0; j <= 4; j++) {
    const d = lerp(near, right(0), j / 4);
    block(parts.steel, at, -0.06, 0, d - 0.032, d + 0.032, low, head - 0.38);
  }
  block(parts.steel, at, -0.062, 0, near, right(0), low + 2.44, low + 2.49);
}

function approach(parts, deck, trees) {
  const low = 0.33, half = 2.16, start = 0.9, landing = 1.53;
  const steps = 17, rise = (deck - low) / (steps * 3);
  const run = (L - start - 2 * landing) / (3 * steps);
  // Keep the first landing flush with the covered link. Nothing crosses its steps.
  block(parts.granite, at, -2.25, start, left(start), right(0), 0.18, low);
  inclinedWing(parts, low, deck);
  for (const [a, y] of [[start - 0.76, low], [L + 0.32, deck]]) {
    const dot = (u, v) => [...xyz(a + u * 0.42, (v - 0.5) * 3.5, y + 0.009), u * 6, v * 50];
    upward(parts.pStuds, dot(0, 0), dot(1, 0), dot(1, 1), dot(0, 1));
  }
  for (let f = 0; f < 3; f++) {
    const from = start + f * (run * steps + landing), high = low + rise * steps * (f + 1);
    const finish = from + steps * run;
    for (let i = 0; i < steps; i++) {
      const y = high - rise * (steps - 1 - i), s = from + i * run;
      // An undercut below the light nosing remains visible from the foot of
      // the stair, where the upper flights are seen almost edge-on.
      shelf(parts.granite, spine, s + 0.04, s + run, -half, half, y);
      wall(parts.pillar, at(s, -half), at(s, half), y - rise, y - 0.128);
      wall(parts.pColumn, at(s, -half), at(s, half), y - 0.128, y - 0.071, [0, 2.7], [0, 0.07]);
      wall(parts.shade, at(s, -half), at(s, half), y - 0.071, y - 0.048);
      block(parts.pSoffit, at, s - 0.029, s + 0.04, -half, half, y - 0.048, y);
      shelf(parts.pillar, spine, s + 0.055, s + 0.086, -half, half, y + 0.005);
      for (let j = -2; j <= 2; j++) {
        const d = j * 0.72;
        wall(parts.pillar, at(s - 0.003, d - 0.004), at(s - 0.003, d + 0.004), y - 0.129, y - 0.071);
      }
      if (i % 4) continue;
      // Staggered beds follow the rake of the stair. The retaining wall is
      // tapered in plan so it still meets the angled outer edge of the podium.
      const end = i + 4 <= steps ? s + run * 4 : finish + (f === 2 ? 0 : landing);
      const bed = [at(s, left(s)), at(s, -half), at(end, -half), at(end, left(end))];
      const lip = y + 0.67;
      prism(parts.pSoffit, bed, 0.2, lip);
      const soil = offsetRing(ccw(bed), 0.15);
      addCap(parts.shrub, [soil], () => lip + 0.055, undefined, 2);
      for (let k = 0; k < 7; k++) {
        const a = lerp(s, end, 0.16 + k % 3 * 0.32);
        const d = lerp(left(a), -half, 0.17 + (k * 5 % 7) * 0.11);
        leafClump(parts.leafSpray, at(a, d), lip, 1.29, 0.56 + 0.16 * Math.sin(i + k), k < 2 ? 1 : 0, k + f);
      }
      if (f > 0 && i === 8) trees.push([...at((s + end) / 2, left(s) + 1.25), 0.75, lip - 0.31]);
    }
    if (f !== 2) shelf(parts.granite, spine, finish, finish + landing, -half, half, high);
    for (const d of [-1.94, 1.94]) {
      const post = (i, h) => xyz(from + steps * run * i / 4, d, high - (1 - i / 4) * steps * rise + h);
      for (let i = 0; i <= 4; i++) beam(parts.steel, post(i, -0.046), post(i, 0.93), 0.057);
      for (const h of [0.58, 0.93]) {
        beam(parts.pSteel, post(0, h), post(4, h), 0.06);
        if (f !== 2) beam(parts.pSteel, post(4, h), xyz(finish + landing, d, high + h), 0.06);
      }
    }
  }
}

// Trace the planted perimeter in long sweeps. Keep the centre of the turf open
// and the densest understorey near the kerb, below the glass balustrade.
function bed(parts, path, width, base, variant) {
  for (let i = 1; i < path.length; i++) {
    const e = edge(path[i - 1], path[i]);
    const n = Math.ceil(e.length / 0.53);
    const at = s => e.at(s * e.length);
    shade(parts, at(-0.15), at(1.15), base + 0.013, width * 0.95);
    for (let j = 0; j < n; j++) {
      const k = (j + i * 13) * 1.37, t = (j + 0.5) / n;
      const h = 0.63 + Math.cos(k * 0.34) * 0.17 + Math.sin(k) * 0.15;
      leafClump(parts.leafSpray, e.at(t * e.length, width * 0.19 * Math.cos(k)), base, width, h, variant, k);
      leafClump(parts.leafSpray, e.at(t * e.length, width * 0.27 * Math.sin(k)), base, width * 0.76, h * 0.74, j % 11 < 4 ? 2 : 1, -k);
    }
  }
}

function walk(parts, points, width, y) {
  const path = roundCorners(points, p => p === points[0] || p === points.at(-1), 2.5);
  const rims = path.map((p, i) => {
    const { nx, nz } = edge(path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]);
    return d => [p[0] + nx * d, p[1] + nz * d];
  });
  for (let j = 1; j < rims.length; j++) {
    const a = rims[j - 1], b = rims[j], w = width / 2;
    addCap(parts.granite, [[a(-w), a(w), b(w), b(-w)]], () => y, undefined, 3);
    for (const side of [-1, 1]) {
      const l = side * w, r = side * (w + 0.12);
      addCap(parts.pColumn, [[a(l), a(r), b(r), b(l)]], () => y, undefined, 3);
      wall(parts.pColumn, a(r), b(r), y - 0.075, y);
    }
  }
}

function parapet(parts, ring, deck) {
  const curb = offsetRing(ring, 0.33);
  ring.forEach((p, i) => {
    const j = (i + 1) % ring.length, q = ring[j], e = edge(p, q);
    if (isApproachJoint(p, q)) return;
    prism(parts.pSoffit, [p, q, curb[j], curb[i]], deck - 0.15, deck + 0.16);
    pane(parts.glass, p, q, deck + 0.17, deck + 1.1);
    beam(parts.steel, raised(p, deck + 1.1), raised(q, deck + 1.1), 0.071);
    const n = Math.ceil(e.length / 2.14);
    for (let k = 0; k < n; k++) {
      const post = e.at(e.length * k / n);
      beam(parts.steel, raised(post, deck + 0.14), raised(post, deck + 1.12), 0.054);
    }
  });
}

// The short garden path ends at a glazed portal under the southern overhang.
// Local coordinates are across the doorway and out towards the stair. The
// shell leans out over 2 m here, so cut the entire reveal back into the tower.
const entry = edge([-18.5, -80.8], [-17.5, -80.8]);
const jamb = 3.46;
export function innovationOpening(height) {
  return { path: [entry.at(0, 0.3), entry.at(0, -6.4)], halfWidth: jamb + 0.38,
    floor: height + 0.06, soffit: height + 4.74 };
}

export function paintInnovationMark() {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 144;
  const c = canvas.getContext("2d");
  c.fillStyle = "#fffdf8";
  for (const outline of emblemOutlines(8)) {
    c.beginPath();
    for (const [x, y] of outline) c.lineTo(76 + 130 * x, 72 + 130 * y);
    c.fill();
  }
  c.font = "600 54px Arial, sans-serif";
  c.fillText("PolyU School of Design", 162, 62, 592);
  c.font = "500 46px Arial, sans-serif";
  c.fillText("Jockey Club Innovation Tower", 162, 121, 592);
  return canvas;
}

// Bake the wash from the ceiling slots into the lining, avoiding extra lights
// in the rest of the campus. One repeat spans four aluminium panels.
export function paintInnovationLining() {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 384;
  const c = canvas.getContext("2d");
  const base = c.createLinearGradient(0, 0, 0, 384);
  for (const [y, colour] of [[0, "#8b8073"], [0.04, "#dbd0bf"], [0.45, "#eee9df"], [0.89, "#ccc6bc"], [1, "#68645e"]])
    base.addColorStop(y, colour);
  c.fillStyle = base;
  c.fillRect(0, 0, 768, 384);
  for (let x = 0; x < 768; x += 192) {
    const pool = c.createRadialGradient(x + 96, 48, 0, x + 96, 48, 118);
    pool.addColorStop(0, "#fffde9");
    pool.addColorStop(1, "rgba(255, 238, 202, 0)");
    c.fillStyle = pool;
    c.fillRect(x - 22, 0, 236, 168);
    c.fillStyle = "rgba(73, 68, 62, 0.27)";
    c.fillRect(x, 0, 1.4, 384);
  }
  c.fillRect(0, 371, 768, 13);
  return canvas;
}

function buildInnovationEntry(parts, deck) {
  const { at } = entry, floor = deck + 0.026, head = floor + 3.46;
  const p = (u, v, h) => raised(at(u, v), h);
  const { white, pSteel, steel, shade: dark, glass, led, pillar } = parts;
  const box = (m, l, r, back, front, lo, hi) => block(m, at, l, r, back, front, lo, hi);
  // The path fans out to meet the full width of the level threshold.
  const apron = [[-5.4, -1], [-4.96, 2.7], [-3.54, 4.4], [-1.38, 5.28],
    [1.34, 4.36], [4.42, 1.94], [4.28, -1]].map(([u, v]) => at(u, v));
  addCap(parts.granite, [apron], () => floor, undefined, 3);
  for (let i = 1; i < apron.length; i++) wall(parts.pColumn, apron[i - 1], apron[i], deck - 0.064, floor);
  addCap(parts.granite, [[at(-jamb, -9.15), at(jamb, -9.15), at(jamb, -3.5), at(3.54, -0.88), at(-4.48, -0.88), at(-jamb, -3.5)]],
    () => floor - 0.004, undefined, 3);
  box(steel, -3.7, 3.44, -0.13, 0.09, floor, floor + 0.014);
  box(dark, -1.65, 1.65, -1.72, -0.19, floor - 0.01, floor + 0.009);

  // Fold the two side cheeks into an asymmetric white hood. The portal leans
  // right as seen from the terrace, while its inner walls straighten at the cut.
  const side = (sign, t, v) => {
    const flare = Math.max(0, Math.min(1, (v + 3.5) / 3.5));
    return sign * jamb + flare * (sign < 0 ? -1.1 + 1.52 * t : -0.13 + 0.61 * t);
  };
  for (const sign of [-1, 1]) {
    const point = (v, t, outer) => p(side(sign, t, v) + sign * outer, v, lerp(floor - 0.04, head, t));
    for (const [a, b] of [[-9.1, -3.5], [-3.5, 0], [0, 0.66]]) {
      const [l, r] = sign < 0 ? [a, b] : [b, a];
      white.quad(point(l, 0, 0.46), point(r, 0, 0.46), point(r, 1, 0.46), point(l, 1, 0.46));
      const panel = (v, t) => [...point(v, t, 0), (v + 9.1) / 9.1, t];
      const inner = b <= 0 ? parts.vLining : white;
      inner.quad(panel(r, 0), panel(l, 0), panel(l, 1), panel(r, 1));
      if (b > -3.5) for (let i = 1; i < 5; i++)
        beam(steel, point(a, i / 5, 0.46), point(b, i / 5, 0.46), 0.013);
    }
    const [l, r] = sign < 0 ? [0.46, 0] : [0, 0.46];
    white.quad(point(0.66, 0, l), point(0.66, 0, r), point(0.66, 1, r), point(0.66, 1, l));
    // Glazed sidelights with a narrow dark neoprene edge and a stainless base.
    const a = sign * 1.29;
    const rim = h => p(side(sign, (h - floor) / (head - floor), 0), 0, h);
    glass.quad(p(a, 0, floor), rim(floor), rim(head), p(a, 0, head));
    beam(dark, rim(floor), rim(head), 0.081);
    beam(pSteel, p(a, 0, floor + 0.065), rim(floor + 0.065), 0.13);
    if (sign > 0) wall(parts.vMark, at(1.57, 0.015), at(3.24, 0.015), floor + 1.33, floor + 1.65);
    // Two open glass leaves stand inside the jambs. The centre is a real
    // clear span, including the pull handles and the recessed floor track.
    const leaf = edge(at(a, 0), at(sign * 1.46, -1.18));
    wall(glass, leaf.at(0), leaf.at(leaf.length), floor + 0.09, floor + 2.83);
    for (const s of [0, leaf.length]) block(pSteel, leaf.at, s - 0.031, s + 0.031, -0.034, 0.034, floor, floor + 2.89);
    for (const h of [0.06, 2.83]) block(steel, leaf.at, 0, leaf.length, -0.034, 0.034, floor + h - 0.03, floor + h + 0.03);
    const grip = leaf.at(0.98, 0.093 * sign);
    beam(pSteel, raised(grip, floor + 0.74), raised(grip, floor + 1.64), 0.04);
    for (const h of [0.81, 1.57]) beam(pSteel, raised(grip, floor + h), raised(leaf.at(0.98), floor + h), 0.036);
  }
  wall(glass, at(-1.29, 0), at(1.29, 0), floor + 2.89, head);
  for (const x of [-1.29, 1.29]) box(steel, x - 0.04, x + 0.04, -0.07, 0.07, floor, head);
  box(pSteel, -1.34, 1.34, -0.07, 0.07, floor + 2.85, floor + 2.94);
  box(dark, -3.08, 3.98, -0.06, 0.04, head - 0.085, head);

  // Radiused leading corners, fine panel joints and a recessed U-shaped light.
  const outline = [[-4, -6.3], [-4, -2], [-3.62, 0.72], [-3.46, 3.33], [-3.29, 3.7],
    [-2.96, 3.85], [3.86, 3.48], [4.27, 3.32], [4.52, 2.87], [4.54, 0.4], [3.96, -3.5], [3.96, -6.3]];
  const hood = outline.map(([u, v]) => at(u, v));
  // The roof rises back into the sloping shell, above the top of the cut.
  const frontZ = at(0, 3.85)[1];
  const top = ([, z]) => head + 0.48 + (frontZ - z) * 0.19;
  addCap(white, [hood], top);
  addCap(white, [hood], () => head, undefined, 3, true);
  outline.forEach((uv, i) => {
    const a = hood[i], b = hood[(i + 1) % hood.length];
    white.quad(raised(a, head), raised(b, head), raised(b, top(b)), raised(a, top(a)));
    if (uv[1] < -3) return;
    const e = edge(a, b), n = Math.ceil(e.length / 1.25);
    for (let k = 0; k < n; k++) {
      const joint = e.at(k * e.length / n);
      beam(steel, raised(joint, head), raised(joint, top(joint)), 0.012);
    }
  });
  for (const v of [0.72, 1.63, 2.54]) beam(parts.pColumn, p(-3.47, v, head), p(4.44, v, head), 0.012);
  const strip = roundCorners([at(-1.6, 0.16), at(-1.6, 2.85), at(1.98, 2.85), at(1.98, 0.16)],
    point => point[1] < frontZ - 2, 0.33);
  const inner = offsetPolyline(strip, 0.055), outer = offsetPolyline(strip, -0.055);
  for (let i = 1; i < strip.length; i++)
    level(led, [inner[i - 1], inner[i], outer[i], outer[i - 1]], head - 0.014, true);

  // A shallow, enclosed foyer keeps the view through the open doors inside
  // the building. Warm ceiling slots lead the eye to the gallery wall.
  box(white, -3.92, 3.92, -9.15, -6.3, head, head + 0.41);
  box(parts.pSoffit, -3.86, 3.86, -9.22, -9, floor - 0.05, head + 0.1);
  wall(parts.vLining, at(-jamb, -8.99), at(jamb, -8.99), floor - 0.04, head);
  for (const x of [-1.66, 1.66]) box(led, x - 0.05, x + 0.05, -8.76, -0.25, head - 0.022, head);
  addEmblem(parts.emblem, entry, 0, floor + 1.75, 1.25, -8.98, 0.065);
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const x = sign * (2.2 + 0.15 * i);
      box(pillar, x - 0.026, x + 0.026, -9, -8.86, floor, head);
    }
    const x = sign * 2.94;
    box(dark, x - 0.2, x + 0.2, -7.76, -4.1, floor - 0.04, floor + 0.37);
    box(white, x - 0.31, x + 0.31, -7.9, -3.96, floor + 0.37, floor + 0.45);
  }
}

export function buildInnovationGarden(parts, podium, height) {
  const ring = terraceOutline(ccw(podium)), deck = height + 0.14, turf = deck - 0.055;
  const trees = [];
  addCap(parts.lawn, [ring], () => turf, undefined, 20);
  parapet(parts, ring, deck);
  approach(parts, deck, trees);
  // The two branches converge again at the concrete walk to the western terrace.
  const west = [-41, -75.3];
  walk(parts, [fork, [-12.3, -60.6], [-19, -65.7], [-32.7, -72.8], west, [-52.5, -86.9], [-60.2, -94.7]], 2.7, deck);
  walk(parts, [fork, [-21.6, -60], [-35.8, -70], west], 2.16, deck + 0.006);
  walk(parts, [[-19, -65.7], [-21, -73.4], [-18.5, -78.5]], 3, deck + 0.011);
  walk(parts, [[-52.5, -86.9], [-48.5, -91], [-32.7, -83], [-24, -85.5]], 2, deck + 0.015);
  addCap(parts.granite, [[at(L, -2.16), at(L, 2.16), [-11.2, -60.9], [-10, -55.3]]], () => deck + 0.02, undefined, 3);
  const beds = [
    [[-4.7,-50.7], [-12,-53], [-19,-55], [-34.5,-66.7]],
    [[-6.9,-64.4], [-8.1,-69.4], [-5.9,-71.4]],
    [[-39.5,-63.9], [-44.5,-70.4], [-54.8,-82.6]],
    [[-62.7,-92.1], [-66.3,-87.6], [-59.5,-86.3]],
    [[-56,-97.5], [-50,-94], [-45.2,-91.3]],
    [[-38.1,-95.1], [-34,-101.5], [-24,-115.8]],
    [[-17.8,-61.9], [-21.7,-62.5], [-26.4,-65.9]],
    [[-22.5,-75.1], [-28,-76.8], [-34.3,-80.4]],
    [[-11.6,-78], [-10,-75.5], [-9,-71.9]]
  ];
  beds.forEach((path, i) => bed(parts, path, i === 6 || i === 4 ? 1.34 : 2.05, turf, i % 2));
  bed(parts, [[-24.39,-81.3], [-24,-78.1], [-22.72,-76.45]], 1.08, turf, 0);
  for (const [x, z, scale] of [[-12,-53.2,0.85], [-19.9,-55.8,0.92], [-7.4,-68,1.02], [-10.2,-74.5,0.84],
    [-30.2,-77.8,1.02], [-37.4,-80,1.15], [-41.9,-69.6,0.77], [-47.6,-75.7,0.84], [-62.2,-88.6,0.93],
    [-50.5,-94.1,0.9], [-37,-90.4,0.92], [-33.6,-99.8,1.05], [-30.8,-105,0.93], [-23.7,-114.5,0.8]]) {
    trees.push([x, z, scale, turf - 0.35]);
    shade(parts, [x - 0.86, z], [x + 0.86, z], turf + 0.01, 0.86);
  }
  buildInnovationEntry(parts, deck);
  // Backed concrete bench beside the short spur to node 13097959991.
  const seat = edge([-56.7, -87.8], [-51.1, -82.2]);
  block(parts.pColumn, seat.at, 0, seat.length, -0.27, 0.27, turf, turf + 0.39);
  block(parts.pSoffit, seat.at, -0.04, seat.length + 0.04, -0.34, 0.33, turf + 0.39, turf + 0.48);
  block(parts.pSoffit, seat.at, 0, seat.length, 0.23, 0.33, turf + 0.48, turf + 0.89);
  shade(parts, seat.at(-0.8), seat.at(seat.length + 0.8), turf + 0.014, 1.13);
  return trees;
}
