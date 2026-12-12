// U Garden, PolyU podium. The CFSO student and staff canteen photographs show
// a single portal and paired portals respectively. Bay sizes, tables and the
// small entrance by Core E are fitted to the game's approximate room footprints.
import * as THREE from "three";
import { addCap, block, column, edge, shelf, wall } from "./campusGeometry.js";
import { leafClump } from "./campusStreet.js";

export const GARDEN_PARTS = ["terrazzo", "jade", "bronze", "oak", "clearPane", "opal", "gardenName",
  "fluted", "gardenWash", "sage", "gardenFloor", "laurel"];
const metre = { tileW: 1, tileH: 1 };
const crown = 2.79, spring = 2.41, radius = crown - spring;

export function gardenMaterials(scene, { drawCanvas, drawEmblem, cutout }) {
  // One transparent sheet for the two marks. Printed dimensions and tracking
  // are independent of the serif font installed on the device.
  const [name, c] = drawCanvas(1280, 288);
  c.fillStyle = "#352b24";
  c.font = '168px "Times New Roman", Georgia, serif';
  c.textAlign = "center";
  for (const [i, ch] of [..."UGARDEN"].entries()) c.fillText(ch, [83, 288, 414, 541, 670, 793, 918][i], 146);
  c.fillRect(25, 168, 962, 5);
  c.font = 'bold 86px "Songti TC", "Noto Serif CJK TC", serif';
  c.fillText("花園", 810, 259);
  c.fillStyle = "#a11d36";
  c.fillText("理", 948, 259);
  drawEmblem(c, 1144, 144, 223);

  const [stone, s] = drawCanvas(512, 512), [tile, t] = drawCanvas(256, 256);
  let seed = 614;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  s.fillStyle = "#e7dac5";
  s.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 15500; i++) {
    s.fillStyle = rand() < 0.42 ? "#93837336" : "#fff8ef89";
    s.fillRect(rand() * 512, rand() * 512, 1 + rand() * 2.7, 1 + rand() * 2.4);
  }
  const [paving, f] = drawCanvas(512, 512), [wood, w] = drawCanvas(256, 128);
  f.drawImage(stone, 0, 0);
  for (let i = 0; i < 512; i += 128) {
    f.fillStyle = "#625c5359";
    f.fillRect(i, 0, 1, 512);
    f.fillRect(0, i, 512, 1);
  }
  w.fillStyle = "#dca976";
  w.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 800; i++) {
    w.fillStyle = rand() < 0.5 ? "#fce1b61c" : "#6846291a";
    w.fillRect(rand() * 256, rand() * 160 - 32, 0.5 + rand(), 15 + rand() * 60);
  }
  const [flutes, pot] = drawCanvas(512, 16);
  for (let x = 0; x < 512; x++) {
    const shade = 69 - 10 * Math.cos(x * Math.PI / 8) - 14 * Math.cos(x * Math.PI / 256);
    pot.fillStyle = `hsl(37 27% ${shade}%)`;
    pot.fillRect(x, 0, 1, 16);
  }
  // Project the sconces and contact shadows locally. Shared across the three
  // entrances and all tables, without adding per-fixture lights or shadow maps.
  const [wash, g] = drawCanvas(512, 512);
  function glow(x, y, rx, ry, color) {
    g.save();
    g.translate(x, y);
    g.scale(rx, ry);
    const gradient = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color.slice(0, 7) + "00");
    g.fillStyle = gradient;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  }
  glow(128, 151, 126, 135, "#ffde8b64");
  glow(128, 122, 79, 72, "#fff4ba89");
  glow(128, 260, 121, 130, "#291b1133");
  glow(128, 480, 120, 46, "#291b1137");
  glow(384, 256, 126, 250, "#2114098d");
  glow(384, 256, 88, 176, "#21140967");
  t.fillStyle = "#e0dcca";
  t.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 16) for (let y = 0; y < 256; y += 64) {
    t.fillStyle = ["#99b6aa", "#87a698", "#a9beb0", "#91ab9b"][Math.floor(4 * rand())];
    t.fillRect(x, y, 15, 63);
    t.fillStyle = "#f5ffef55";
    t.fillRect(x, y, 1, 63);
  }
  // Indirect fill from the lamps under the concrete deck. Use the same maps
  // for diffuse and fill so that even at night the tile joints remain visible.
  function finish(canvas, intensity, roughness) {
    const map = scene.texture(canvas, true);
    return scene.material({ map, emissiveMap: map, emissive: 0xffecd4, emissiveIntensity: intensity, roughness });
  }
  const pool = finish(wash, 1.1, 1);
  Object.assign(pool, { transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const materials = {
    gardenWash: pool,
    terrazzo: finish(stone, 0.26, 0.86),
    gardenFloor: finish(paving, 0.18, 0.61),
    jade: finish(tile, 0.21, 0.36),
    laurel: scene.material({ map: scene.leafSpray.map, emissiveMap: scene.leafSpray.map, emissive: 0xffefcb,
      emissiveIntensity: 0.29, alphaTest: 0.38, side: THREE.DoubleSide, roughness: 0.9 }),
    fluted: finish(flutes, 0.31, 0.72),
    sage: scene.material({ color: 0x658678, emissive: 0x2f4c39, roughness: 0.86 }),
    bronze: scene.material({ color: 0x795634, emissive: 0x412b19, roughness: 0.36, metalness: 0.46 }),
    oak: finish(wood, 0.22, 0.68),
    clearPane: scene.physical({ color: 0xb9dbd3, transparent: true, opacity: 0.29, side: THREE.DoubleSide,
      depthWrite: false, roughness: 0.13, metalness: 0.24, clearcoat: 0.9 }, 0.82),
    opal: scene.material({ color: 0xffecc3, emissive: 0xffc36c, emissiveIntensity: 1.68 }),
    gardenName: cutout(name, { alphaTest: 0.28, side: THREE.FrontSide, roughness: 0.46, emissive: 0x150c08 })
  };
  for (const m of Object.values(materials)) m.userData.snowCover = 0;
  return materials;
}

// Build the outside and inside of each opening from the same quarter circles.
// The pane covers only the transom at a door. The centre is physically open
// so the walker's collision mesh agrees with what is visible.
function arch(p, e, mid, half, bottom, door) {
  const a = mid - half, b = mid + half, inset = 0.065;
  const vertex = (x, y, d) => {
    const [u, v] = e.at(x, d);
    return [u, y, v, x, y];
  };
  const arc = [];
  for (const side of [-1, 1]) for (let i = 0; i <= 7; i++) {
    const angle = (side < 0 ? i - 7 : i) * Math.PI / 14;
    const x = mid + side * (half - radius);
    arc.push((r, d) => vertex(x + r * Math.sin(angle), spring + r * Math.cos(angle), d));
  }
  for (let i = 1; i < arc.length; i++) {
    const left = arc[i - 1], right = arc[i];
    for (const d of [0, -0.22]) {
      const l = left(radius, d), r = right(radius, d);
      const top = ([x, , z, u]) => [x, crown, z, u, crown];
      if (d === 0) p.terrazzo.quad(l, r, top(r), top(l));
      else p.terrazzo.quad(r, l, top(l), top(r));
    }
    const inner = radius - inset;
    p.bronze.quad(left(inner, 0.02), right(inner, 0.02), right(radius + 0.008, 0.02), left(radius + 0.008, 0.02));
    p.bronze.quad(left(inner, -0.22), right(inner, -0.22), right(inner, 0.02), left(inner, 0.02));
    p.bronze.quad(left(radius, -0.22), right(radius, -0.22), right(inner, -0.22), left(inner, -0.22));
    const l = left(inner, -0.1), r = right(inner, -0.1);
    p.clearPane.quad([l[0], spring, l[2]], [r[0], spring, r[2]], r, l);
  }
  for (const x of [a, b - inset]) block(p.bronze, e.at, x, x + inset, -0.22, 0.02, bottom, spring);
  if (!door) {
    wall(p.clearPane, e.at(a + inset, -0.1), e.at(b - inset, -0.1), bottom, spring);
    block(p.bronze, e.at, a, b, -0.22, 0.02, bottom, bottom + 0.045);
    column(p.bronze, e.at(mid, -0.1), 0.019, bottom, crown - inset, metre, 6);
    return;
  }
  block(p.bronze, e.at, a, b, -0.2, 0.01, spring - 0.044, spring + 0.01);
  // A pair of sliding glazed leaves parked behind the jambs, with black pulls.
  for (const side of [-1, 1]) {
    const x = mid + side * 0.81, end = mid + side * (half - inset);
    const lo = Math.min(x, end), hi = Math.max(x, end);
    wall(p.clearPane, e.at(lo, -0.1), e.at(hi, -0.1), bottom, spring);
    block(p.bronze, e.at, lo, hi, -0.13, -0.07, bottom, bottom + 0.09);
    block(p.bronze, e.at, x - 0.026, x + 0.026, -0.13, -0.07, bottom, spring);
    const handle = x + side * 0.105;
    block(p.trim, e.at, handle - 0.028, handle + 0.028, -0.058, 0.028, 1.08, 1.87);
    for (const y of [1.14, 1.79]) block(p.bronze, e.at, handle - 0.028, handle + 0.028, -0.11, 0, y, y + 0.032);
  }
}

function drum(m, center, r, low, high, sides = 12) {
  column(m, center, r, low, high, { tileW: 2 * Math.PI * r, tileH: 1 }, sides);
  const ring = Array.from({ length: sides }, (_, i) => {
    const a = i * Math.PI * 2 / sides;
    return [center[0] + r * Math.cos(a), center[1] + r * Math.sin(a)];
  });
  addCap(m, [ring], () => high);
  addCap(m, [ring], () => low, undefined, 1, true);
}

function contact(p, e, x, z, width, depth, y) {
  const vertex = (u, v) => {
    const [a, b] = e.at(x + (u - 0.5) * width, z + (v - 0.5) * depth);
    return [a, y + 0.005, b, 0.5 + u / 2, v];
  };
  // Wind down so this soft patch never becomes another floor for the walker.
  p.gardenWash.quad(vertex(0, 0), vertex(1, 0), vertex(1, 1), vertex(0, 1));
}

function entrancePlant(p, e, x, floor) {
  const at = e.at(x, 0.54);
  wall(p.gardenWash, e.at(x - 0.625, 0.008), e.at(x + 0.625, 0.008), floor, 3.25, [0, 0.5]);
  contact(p, e, x, 0.54, 1.52, 1.25, floor);
  drum(p.bronze, at, 0.255, floor, floor + 0.045, 20);
  drum(p.fluted, at, 0.273, floor + 0.045, 0.84, 24);
  drum(p.terrazzo, at, 0.277, 0.84, 0.874, 24);
  drum(p.joint, at, 0.253, 0.874, 0.884);
  column(p.joint, at, 0.035, 0.87, 1.83, metre, 8);
  leafClump(p.laurel, at, 0.86, 0.56, 0.22, 2, x);
  for (let i = 0; i < 18; i++) {
    const a = i * 2.4 + x, h = i / 17, r = 0.31 * Math.sin(Math.PI * (0.08 + h * 0.92));
    leafClump(p.laurel, e.at(x + r * Math.cos(a), 0.54 + r * Math.sin(a)), 1.34 + h * 0.62,
      0.66 - 0.19 * h, 0.47 - 0.15 * h, i % 3 === 1 ? 1 : 0, a);
  }
  // Porch light and conduit.
  column(p.trim, e.at(x, 0.06), 0.019, 2.72, 3.77, metre, 8);
  block(p.trim, e.at, x - 0.05, x + 0.05, 0, 0.12, 2.7, 2.86);
  block(p.trim, e.at, x - 0.026, x + 0.026, 0.1, 0.39, 2.76, 2.8);
  const light = e.at(x, 0.37);
  drum(p.trim, light, 0.146, 2.69, 2.76);
  drum(p.opal, light, 0.121, 2.63, 2.69);
}

function table(p, e, x, d, floor) {
  const center = e.at(x, d);
  contact(p, e, x, d, 1.65, 2.6, floor);
  drum(p.bronze, center, 0.24, floor, floor + 0.038);
  column(p.bronze, center, 0.05, floor, 1.04, metre, 8);
  drum(p.oak, center, 0.43, 1.015, 1.076, 16);
  for (const side of [-1, 1]) {
    const z = d + side * 0.59, back = z + side * 0.206;
    for (const leg of [x - 0.175, x + 0.175]) {
      // block() omits walls shorter than 5 cm. Use tubular stock for the legs.
      column(p.bronze, e.at(leg, z - side * 0.17), 0.018, floor, 0.74, metre, 6);
      column(p.bronze, e.at(leg, z + side * 0.19), 0.018, floor, 1.10, metre, 6);
    }
    block(p.sage, e.at, x - 0.22, x + 0.22, z - 0.21, z + 0.21, 0.72, 0.78);
    block(p.oak, e.at, x - 0.22, x + 0.22, back - 0.026, back + 0.026, 0.95, 1.16);
  }
  column(p.trim, center, 0.012, 2.9, 3.67, metre, 5);
  drum(p.bronze, center, 0.19, 2.83, 2.94);
  drum(p.opal, center, 0.17, 2.71, 2.83);
}

function windows(p, e, start, length, floor) {
  if (length < 1) return;
  const count = Math.max(1, Math.round(length / 2.15)), pitch = length / count;
  block(p.jade, e.at, start, start + length, -0.23, 0.025, floor, 1.14, metre);
  block(p.terrazzo, e.at, start, start + length, -0.26, 0.07, 1.14, 1.21);
  for (let i = 0; i < count; i++) {
    const x = start + i * pitch;
    for (const s of [x, x + pitch - 0.135]) block(p.terrazzo, e.at, s, s + 0.135, -0.22, 0, 1.21, crown, metre);
    arch(p, e, x + pitch / 2, pitch / 2 - 0.135, 1.21, false);
  }
}

function diningRoom(p, e, depth, floor, entrance) {
  const { at, length: w } = e, mid = w / 2, rear = -depth + 0.22;
  // Finish the interior without covering the brick outside the arcade.
  shelf(p.gardenFloor, e, 0, w, -depth, -0.04, floor);
  shelf(p.terrazzo, e, 0, w, -depth, -0.2, 3.66, true);
  // A recessed serving area centred on the entrance, with a lit canopy.
  const span = Math.min(3.6, entrance - 0.95);
  block(p.oak, at, mid - span, mid + span, rear + 0.035, rear + 0.105, 1.27, 3.48, metre);
  block(p.bronze, at, mid - span, mid + span, rear + 0.415, rear + 1.035, floor, floor + 0.1);
  block(p.jade, at, mid - span, mid + span, rear + 0.45, rear + 1.02, floor, 1.22, metre);
  block(p.terrazzo, at, mid - span - 0.045, mid + span + 0.045, rear + 0.39, rear + 1.08, 1.22, 1.29);
  block(p.sage, at, mid - span, mid + span, rear, rear + 1.09, 2.84, 3.06);
  block(p.bronze, at, mid - span, mid + span, rear, rear + 1.1, 2.84, 2.865);
  block(p.opal, at, mid - span, mid + span, rear + 0.95, rear + 1.06, 2.799, 2.84);
  for (const sign of [-1, 1]) {
    const x = mid + sign * (span - 0.22);
    column(p.bronze, at(x, rear + 0.75), 0.024, 1.29, 2.84, metre, 8);
    drum(p.terrazzo, at(x, rear + 0.54), 0.14, 1.29, 1.49);
    leafClump(p.laurel, at(x, rear + 0.54), 1.47, 0.62, 0.48, 0, sign);
    for (let s = entrance + 0.75, i = 0; s < mid - 0.68; s += 1.95, i++) {
      table(p, e, mid + sign * s, -1.53, floor);
      if (i % 3 === 0) {
        const a = mid + sign * (s - 0.97);
        block(p.sage, at, a - 0.17, a + 0.17, -2.25, -0.6, floor, 0.94);
        for (let j = 0; j < 5; j++) leafClump(p.laurel, at(a, -2.01 + j * 0.3), 0.94, 0.68, 0.78, j % 3, a + j);
      }
      if (depth > 5.8 && i > 0) table(p, e, mid + sign * s, rear + 1.38, floor);
    }
    if (w < 6) table(p, e, mid + sign * 1.86, -1.49, floor);
  }
  wall(p.gardenName, at(mid - 0.85, rear + 0.12), at(mid + 0.85, rear + 0.12), 1.94, 2.42, [0, 0.8]);
}

export function addUGarden(p, ring, front, kind, floor, slab) {
  const e = edge(ring[front], ring[(front + 1) % 4]);
  const depth = edge(ring[front], ring[(front + 3) % 4]).length;
  const { at, length: w } = e, mid = w / 2, paired = kind === "staff";
  const doors = paired ? [mid - 1.52, mid + 1.52] : [mid];
  const entrance = paired ? 4.08 : 2.7;
  const pier = (a, b) => block(p.terrazzo, at, a, b, -0.22, 0, floor, crown, metre);
  block(p.terrazzo, at, 0, w, -0.22, 0, crown, slab, metre);
  for (const x of doors) {
    arch(p, e, x, 1.28, floor, true);
    if (paired && x < mid) wall(p.gardenName, at(x - 0.30, 0.018), at(x + 0.30, 0.018), 2.82, 3.49, [0.8, 1]);
    else wall(p.gardenName, at(x - 1.19, 0.018), at(x + 1.19, 0.018), 2.82, 3.49, [0, 0.8]);
  }
  if (paired) {
    pier(mid - 0.24, mid + 0.24);
    column(p.terrazzo, at(mid), 0.24, floor, crown, metre, 24);
  }
  const shoulder = paired ? 2.8 : 1.28;
  pier(mid - entrance, mid - shoulder);
  pier(mid + shoulder, mid + entrance);
  for (const side of [-1, 1]) {
    entrancePlant(p, e, mid + side * (shoulder + 0.64), floor);
    windows(p, e, side < 0 ? 0 : mid + entrance, mid - entrance, floor);
  }
  // The outer aisle should be visible through the dining room. Keep a solid
  // panel behind the counter, and turn the windows around both short ends.
  const back = edge(at(w, -depth), at(0, -depth)), panel = Math.min(4.2, mid);
  block(p.terrazzo, back.at, mid - panel, mid + panel, -0.22, 0, floor, slab, metre);
  if (mid > panel) {
    for (const start of [0, mid + panel]) {
      windows(p, back, start, mid - panel, floor);
      block(p.terrazzo, back.at, start, start + mid - panel, -0.22, 0, crown, slab, metre);
    }
  }
  for (const end of [edge(at(0, -depth), at(0)), edge(at(w), at(w, -depth))]) {
    block(p.terrazzo, end.at, 0.22, depth - 0.22, -0.22, 0, crown, slab, metre);
    windows(p, end, 0.22, depth - 0.44, floor);
  }
  diningRoom(p, e, depth, floor + 0.014, entrance);
}
