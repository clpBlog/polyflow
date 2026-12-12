// Street elevations near the cross-harbour tunnel, and the Communal Building
// facing the auditorium. Dimensions of the fittings are estimated from the
// approach photographs. Each elevation follows the edges of its mapped footprint.
import { Mesher, addEmblemAt, beam, block, column, edge, face, level, mergeMeshers, wall } from "./campusGeometry.js";

const xyz = ([x, z], y) => [x, y, z];
const serif = '"Times New Roman", "Songti TC", "Noto Serif CJK TC", serif';

export function paintCampusName(kind) {
  const canvas = document.createElement("canvas");
  const tower = kind === "drum", long = kind === "DE" || kind === "TU";
  canvas.width = long ? 2048 : 768;
  canvas.height = long ? 144 : tower ? 1600 : 384;
  const c = canvas.getContext("2d");
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = "#fffaf0";
  const line = (label, y, size, width = canvas.width - 18) => {
    c.font = '600 ' + size + 'px ' + serif;
    c.fillText(label, canvas.width / 2, y, width);
  };
  if (tower) {
    [..."香港理工大學"].forEach((ch, i) => line(ch, 82 + 156 * i, 145));
    ["THE", "HONG KONG", "POLYTECHNIC", "UNIVERSITY"].forEach((label, i) => line(label, 1058 + 151 * i, 126));
  } else if (long) {
    line(kind === "DE" ? "呂 志 和 樓   LUI CHE WOO BUILDING" : "葉 傑 全 樓   YIP KIT CHUEN BUILDING", 76, 119);
  } else {
    c.textAlign = "left";
    c.font = "600 88px " + serif;
    c.fillText("文 康 大 樓", 16, 86);
    c.font = "600 62px " + serif;
    c.fillText("Communal Building", 16, 174);
    c.fillRect(16, 222, 721, 3);
    c.font = "600 43px " + serif;
    c.fillText("廣 安 金 禧 體 育 中 心", 16, 279);
    c.fillText("Kwong On Jubilee Sports Centre", 16, 340, 724);
  }
  return canvas;
}

// Use a shallow arc of strips for the lettering, at the actual radius of each
// facet. This keeps the ends of the English name on the drum at grazing angles.
export function addStreetCore(parts, ring, radial, top, letter) {
  const point = (angle, out, y) => {
    const { at, boundary } = radial(angle);
    return xyz(at(boundary + out), y);
  };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    beam(parts.metal, xyz(a, top), xyz(a, top + 0.93), 0.061);
    for (const h of [0.45, 0.92])
      beam(parts.metal, xyz(a, top + h), xyz(b, top + h), 0.058);
  }
  if (letter !== "D") return;
  // The sign faces the bend between the two street frontages.
  const bearing = 31;
  addEmblemAt(parts.white, (x, y, z) => point(bearing - x * 9.55, 0.14 + z, top - 4.05 + y), 3.12, 0.145);
  const low = top - 17.95, high = top - 6.1;
  for (let i = 0; i < 40; i++) {
    const p = t => {
      const [x, , z] = point(bearing + (0.5 - t) * 61, 0.125, low);
      return [x, z];
    };
    wall(parts.university, p(i / 40), p((i + 1) / 40), low, high, [i / 40, (i + 1) / 40]);
  }
}

function screen(parts, e, top, inset) {
  const length = e.length, panels = Math.round(length / 2.05);
  for (let i = 0; i <= panels; i++) {
    const s = i * length / panels;
    block(parts.trim, e.at, s - 0.052, s + 0.052, inset - 0.065, inset + 0.065, top, top + 2.53);
    if (!(i % 2)) beam(parts.trim, xyz(e.at(s, inset), top + 1.9), xyz(e.at(s, inset - 1.22), top), 0.079);
  }
  for (const h of [0.11, 1.27, 2.49])
    block(parts.trim, e.at, 0, length, inset - 0.082, inset + 0.082, top + h - 0.046, top + h + 0.046);
  wall(parts.grille, e.at(0, inset), e.at(length, inset), top + 0.12, top + 2.49, [0, panels], [0, 2]);
}

export function paintRooftopScreen() {
  const canvas = document.createElement("canvas");
  canvas.width = 256; canvas.height = 128;
  const c = canvas.getContext("2d");
  c.fillStyle = "#595452";
  for (let x = 0; x < 256; x += 8) c.fillRect(x, 0, 2, 128);
  for (let y = 0; y < 128; y += 8) c.fillRect(0, y, 256, 2);
  return canvas;
}

export function addLuiCheWoo(parts, ring, top) {
  const front = edge(ring[15], ring[16]), { length, at } = front;
  const mid = length / 2;
  face(parts.lui, at(mid - 9.65, 0.083), at(mid + 9.65, 0.083), top - 1.97, top - 0.62);
  // A screen on the long facades returns around the two short ends.
  const back = edge(ring[6], ring[7]);
  const p = front.at(1.08, -0.66), q = front.at(length - 1.08, -0.66);
  const r = back.at(0.85, -0.58), s = back.at(back.length - 0.85, -0.58);
  for (const e of [edge(p, q), edge(q, r), edge(r, s), edge(s, p)]) screen(parts, e, top, 0);
  for (let i = 0; i < 4; i++) {
    const a = 6.2 + i * 7.75;
    block(parts.concrete, at, a, a + 4.25, -9, -6.25, top, top + 1.28);
    block(parts.metal, at, a - 0.14, a + 4.39, -9.14, -6.11, top + 1.28, top + 1.42);
  }
}

// Expansion joints in brick only. Keep the metal reveal and frames behind the
// projecting face of the spandrel, including the occasional top-hung casement.
export function addWingReveals(parts, ring, top, pitch, glass, rows, depth) {
  ring.forEach((p, i) => {
    const e = edge(p, ring[(i + 1) % ring.length]);
    if (e.length < 12) return;
    const { at, length } = e, bays = Math.round(length / 8.7);
    for (let j = 0; j <= rows; j++) {
      const bottom = 4 + j * pitch, head = bottom + pitch;
      for (let k = 1; k < bays; k++) {
        const s = length * k / bays;
        wall(parts.joint, at(s - 0.026, 0.012), at(s + 0.026, 0.012), bottom, j === rows ? top : head - glass);
      }
      if (j === rows) continue;
      for (const y of [head - glass, head - 0.065])
        wall(parts.joint, at(0.15, -depth + 0.055), at(length - 0.15, -depth + 0.055), y, y + 0.065);
      for (let a = 2.8 + (j * 7 + i) % 13; a < length - 2; a += 15.6) {
        const b = a + 1.04, low = head - glass + 0.1;
        const l = xyz(at(a, -0.038), low), r = xyz(at(b, -0.038), low);
        const tl = xyz(at(a, -depth + 0.06), head - 0.05), tr = xyz(at(b, -depth + 0.06), head - 0.05);
        parts.tint.quad(l, r, tr, tl);
        beam(parts.trim, l, r, 0.05);
        beam(parts.trim, l, tl, 0.047);
        beam(parts.trim, r, tr, 0.047);
      }
    }
  });
}

// A two-storey street wall below the Communal Building's planted terrace.
// Keep the higher rooms inland, away from the cantilever over the courtyard.
export function addCommunalBuilding(parts, ring, roof, tile) {
  const { at, length } = edge(ring[1], ring[2]);
  block(parts.brick, at, 3.5, length - 3.5, -33.5, -11, roof, roof + 3.24, tile);
  block(parts.roof, at, 3.4, length - 3.4, -33.6, -10.9, roof + 3.24, roof + 3.41);
  for (let k = 0; k < 3; k++) {
    const a = 7 + k * 8.7;
    block(parts.lobby, at, a, a + 5.7, -11.05, -10.98, roof + 0.62, roof + 1.55);
  }
  for (const [a, b] of [[0.4, 11.5], [20.2, length - 0.15]]) {
    block(parts.brick, at, a, b, -2.3, -0.21, roof, roof + 0.45, tile);
    block(parts.hedge, at, a, b, -2.22, -0.29, roof + 0.45, roof + 0.91);
    for (let i = a + 0.7; i < b - 0.55; i += 1.16) {
      const h = (a > 18 ? 1.58 : 0.62) + 0.25 * Math.cos(i * 5);
      leafClump(parts.leafSpray, at(i, -1.18), roof + 0.55, 2.27, 1.27 * h, 0, i * 0.7);
      leafClump(parts.leafSpray, at(i, -0.58), roof + 0.53, 1.75, 0.9 * h, 1, i * 0.4);
    }
  }
  for (let i = 0; i <= 7; i++)
    block(parts.metal, at, 11.46 + 1.25 * i, 11.52 + 1.25 * i, -0.39, -0.32, roof, roof + 1.12);
  for (const h of [0.26, 0.65, 1.12]) block(parts.metal, at, 11.46, 20.26, -0.39, -0.32, roof + h, roof + h + 0.052);
  // Glazed entrance behind the colonnade. The gap between the two rooms stays open.
  block(parts.brick, at, 14.92, 20.98, -3.56, -2.69, 0.3, 3.91, tile);
  face(parts.communal, at(15.72, -2.62), at(19.66, -2.62), 1.51, 3.48);
  block(parts.lobby, at, 6.0, 14.91, -3.37, -2.86, 0.31, 3.79);
  for (let i = 0; i <= 8; i++) {
    const a = 6.02 + i * 1.11;
    block(parts.trim, at, a - 0.046, a + 0.046, -2.94, -2.76, 0.3, 3.84);
  }
  for (const h of [0.84, 2.91, 3.67]) block(parts.trim, at, 6, 14.94, -2.94, -2.78, h, h + 0.075);
  for (const a of [12.55, 12.81]) block(parts.metal, at, a, a + 0.036, -2.76, -2.64, 1.54, 2.03);
  for (let i = 0; i < 4; i++) {
    const y = 0.44 + i * 0.14, o = -1.50 - i * 0.35;
    block(parts.brick, at, 9.63, 14.73, -2.87, o, y - 0.145, y, tile);
    block(parts.ribs, at, 9.63, 14.73, o - 0.015, o + 0.02, y - 0.022, y + 0.005);
  }
  for (const [a, b] of [[4.23, 8.31], [15.82, 20.89]]) {
    block(parts.brick, at, a, b, -2.59, -1.58, 0.3, 0.82, tile);
    block(parts.hedge, at, a + 0.05, b - 0.05, -2.55, -1.63, 0.82, 0.91);
    for (let x = a + 0.3; x < b; x += 0.42)
      leafClump(parts.leafSpray, at(x, -2.02), 0.82, 1.05, 0.66 + 0.18 * Math.cos(6 * x), x % 2 < 1 ? 1 : 2, x);
  }
}

export const STREET_PARTS = ["blue", "edge", "concrete", "ceiling", "metal", "lamp", "stop", "brick", "hedge", "road", "paint", "stone", "leafSpray"];

export function paintBusStop() {
  const canvas = document.createElement("canvas");
  canvas.width = 192; canvas.height = 512;
  const c = canvas.getContext("2d");
  c.fillStyle = "#27343a"; c.fillRect(0, 0, 192, 512);
  c.fillStyle = "#ba3246"; c.fillRect(0, 0, 192, 100);
  c.textAlign = "center";
  c.fillStyle = "#fffef6";
  c.font = "bold 32px sans-serif";
  c.fillText("紅隧口", 96, 43);
  c.font = "bold 17px sans-serif";
  c.fillText("Cross Harbour Tunnel", 96, 78, 177);
  c.font = "bold 72px Arial, sans-serif";
  // Static route numbers visible on the photographed board.
  ["106", "111", "115", "116"].forEach((route, i) => c.fillText(route, 96, 179 + 99 * i));
  return canvas;
}

// Canopy follows the kink in the mapped kerb. It stops short of the library
// return so the footbridge approach remains clear. All distances are metres.
export function buildBusShelter(tile) {
  const parts = Object.fromEntries(STREET_PARTS.map(key => [key, new Mesher()]));
  const path = [[6.8, 198.1], [19.7, 190.1], [27.8, 183.2], [36.3, 172.2], [69.6, 126.2]];
  const clearings = [];
  for (let j = 1; j < path.length; j++) {
    const e = edge(path[j - 1], path[j]), { at, length } = e;
    const bays = Math.round(length / 5.4);
    clearings.push([at(-2, -3.8), at(length + 2, -3.8), at(length + 2, 7), at(-2, 7)]);
    block(parts.stone, at, -0.36, length + 0.36, -2.55, 1.78, 0, 0.67);
    block(parts.ceiling, at, -0.19, length + 0.19, -1.8, 1.62, 3.32, 3.49);
    for (const s of [-1.78, 1.64]) {
      block(parts.blue, at, -0.20, length + 0.2, s - 0.047, s + 0.047, 3.2, 3.66);
      block(parts.edge, at, -0.19, length + 0.2, s - 0.067, s + 0.067, 3.64, 3.69);
      for (let i = 0; i < 2 * bays; i++) {
        const a = i * length / (2 * bays);
        block(parts.edge, at, a, a + 0.052, s - 0.054, s + 0.054, 3.21, 3.64);
      }
    }
    for (let i = 0; i < bays; i++) {
      const a = (i + 0.14) * length / bays;
      column(parts.concrete, at(a, -0.93), 0.155, 0.67, 3.27, tile);
      block(parts.concrete, at, a - 0.12, a + 0.12, -1.72, 1.6, 3.16, 3.32);
      block(parts.lamp, at, a + 1.26, a + 2.69, 0.15, 0.32, 3.28, 3.32);
      if (i % 2 === 1) {
        block(parts.metal, at, a + 0.44, a + 3.3, -1.33, -0.85, 1.08, 1.15);
        for (const s of [0.64, 3.07]) block(parts.metal, at, a + s, a + s + 0.07, -1.26, -0.9, 0.66, 1.08);
      }
      if (i === 0 || (j === 4 && i === 6)) {
        const post = a + 1;
        column(parts.metal, at(post, 1.55), 0.047, 0.67, 3.34, tile, 8);
        block(parts.edge, at, post - 0.31, post + 0.31, 1.52, 1.69, 1.49, 3.12);
        face(parts.stop, at(post - 0.29, 1.7), at(post + 0.29, 1.7), 1.52, 3.09);
      }
    }
    // Vertical railings at the street edge of the planted embankment.
    if (j > 1) {
      const end = length - (j === 4 ? 3.5 : 0);
      for (let a = 0; a < end; a += 0.28)
        wall(parts.metal, at(a, -2.22), at(a + 0.033, -2.22), 0.67, 2.35);
      for (const h of [0.79, 2.32]) block(parts.metal, at, 0, end, -2.25, -2.18, h, h + 0.053);
    }
  }
  // Palms cluster around Core D, giving way to broadleaf trees towards
  // the library. Keep each stem rooted in the bed and away from the glass.
  const front = edge([13.8, 187.4], [27.1, 154.6]);
  const bed = (line, w) => {
    const { length, at } = line;
    block(parts.brick, at, 0, length, -w, w, 0.2, 1.09, tile);
    block(parts.hedge, at, 0.10, length - 0.10, 0.12 - w, w - 0.12, 1.05, 1.16);
    for (let a = 0.26; a < length; a += 0.47) {
      const h = 0.9 + 0.16 * Math.sin(a * 4.2);
      leafClump(parts.leafSpray, at(a, 0), 1.09, 1.75, h + 0.52, 0, a);
      for (const side of [-1, 1]) {
        leafClump(parts.leafSpray, at(a, side * w * 0.74), 1.09, 1.08, h, Math.sin(a) > 0.8 ? 2 : 1, 5 * a);
      }
    }
  };
  bed(front, 1.05);
  bed(edge([29.5, 151.7], [39.3, 145.3]), 1.22);
  // The broad paved lay-by on the far side of the road in front of DE.
  const bay = edge([7.9, 228.1], [92.2, 112.0]);
  level(parts.road, [bay.at(0, 0), bay.at(bay.length, 0), bay.at(bay.length, 32), bay.at(0, 32)], 0.07);
  for (let a = 1; a < bay.length - 2; a += 4.2)
    block(parts.paint, bay.at, a, a + 2.1, 8.5, 8.65, 0.07, 0.093);
  const geometry = mergeMeshers(STREET_PARTS.map(key => parts[key]));
  return { geometry, clearings, palms: [[8.5, 193.2, 0.93], [12.8, 189.6, 0.82], [15.2, 183.4, 0.99],
    [17.2, 179.6, 0.86], [22.9, 165.5, 0.79], [27.1, 155.4, 0.95], [36.7, 146.5, 1.01]],
    trees: [[18.1, 177.7, 1.24], [19.5, 174.3, 1.15], [21.4, 169.3, 1.58], [23.5, 164.1, 1.27],
      [24.7, 160.3, 1.67], [26.3, 156.5, 1.49], [31.9, 149.4, 1.64], [37.4, 146.9, 1.31]] };
}

// Overlapping leafy sprays along the beds. Each quarter is a different clump;
// bending both edges of each blade gives the cream margins a taper at the tips.
export function paintLeafSprays() {
  const canvas = document.createElement("canvas");
  canvas.width = 2048; canvas.height = 384;
  const c = canvas.getContext("2d");
  let seed = 2923;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const paints = [
    ["#102e22", "#367343", "#839f50"], ["#283b1d", "#699447", "#c3cf80"],
    ["#1d3822", "#51723e", "#dce6ac"], ["#422629", "#954434", "#c5683f"]
  ];
  for (let k = 0; k < 4; k++) {
    const [base, middle, tip] = paints[k];
    c.save();
    c.translate(k * 512 + 256, 379);
    for (let i = 0; i < 170; i++) {
      const side = 2 * rnd() - 1, length = (0.55 + 0.45 * rnd()) * (1 - i / 440);
      const x = side * 232 * (0.78 + 0.2 * rnd()), y = (328 - 208 * side * side) * length;
      const width = k === 2 ? 5 + rnd() * 7 : 12 + rnd() * 18;
      const start = (rnd() - 0.5) * 246, mid = x * 0.48 + start * 0.52;
      const leaf = c.createLinearGradient(start, 0, x, -y);
      leaf.addColorStop(0, "#16251b"); leaf.addColorStop(0.44, base);
      leaf.addColorStop(0.84, middle); leaf.addColorStop(1, rnd() < 0.24 ? middle : tip);
      c.fillStyle = leaf;
      const bend = y * 0.86 + side * side * (80 + rnd() * 70);
      c.beginPath();
      c.moveTo(start, 0);
      c.quadraticCurveTo(mid - width, -bend, x, -y);
      c.quadraticCurveTo(mid + width, -bend - 13, start, 0);
      c.fill();
      c.strokeStyle = k === 2 ? "#d0d69e" : "#121c154d";
      c.lineWidth = k === 2 ? 1.5 : 1;
      c.stroke();
    }
    c.restore();
  }
  return canvas;
}

export function leafClump(out, [x, z], y, w, h, variant, angle) {
  for (let i = 0; i < 3; i++) {
    const a = angle + i * 2.0944, dx = Math.cos(a) * w * 0.5, dz = Math.sin(a) * w * 0.5;
    const u = variant / 4 + 0.002, lift = h * (0.93 + 0.11 * Math.sin(a * 4));
    const bend = 0.51 + 0.19 * Math.sin(a * 7);
    out.quad([x - dx * 0.75, y, z - dz * 0.75, u, 0], [x + dx * 0.75, y, z + dz * 0.75, u + 0.246, 0],
      [x + dx + dz * bend, y + lift, z + dz - dx * bend, u + 0.246, 1], [x - dx + dz * bend, y + lift, z - dz - dx * bend, u, 1]);
  }
}
