// Lam Tai Fai Amphitheatre (OSM 1492140379). Use the same 15.53° teaching grid as
// campusArcades. The podium is our walking datum, not the bottom of the auditorium.
// Heights, the grass margins and the two entrances are estimated from the site views.
import * as THREE from "three";
import { leafClump } from "./campusStreet.js";
import { Mesher, addCap, addEmblemAt, block, column, edge, face, mergeMeshers, pointsOf, prism, roundCorners, wall } from "./campusGeometry.js";

export const JCA_ID = "jockey-club-auditorium";
export const HUB_ID = "wong-man-and-tang-kit-wah-global-student-hub";
const angle = 15.53 * Math.PI / 180, u = Math.cos(angle), v = Math.sin(angle);
const grid = (x, z) => [u * x - v * z, v * x + u * z];
const raised = ([x, z], y) => [x, y, z];
const floor = 0.31, tau = Math.PI * 2, unit = { tileW: 1, tileH: 1 };

const parts = [
  "brick", "roof", "granite", "metal", "trim", "glass", "ribbon", "emblem", "bronze",
  "lamp", "light", "type", "wrap", "pavers", "lawn", "tread", "living", "accent", "blind", "apron", "sprays"
];

function meshers() {
  return Object.fromEntries(parts.map(name => [name, new Mesher(name === "accent")]));
}

function finish(out) {
  const geometry = mergeMeshers(parts.map(name => out[name]));
  // Petals, timber and coloured interiors share one draw call.
  if (out.accent.count) {
    const rgb = new Float32Array(geometry.attributes.position.count * 3);
    const accent = geometry.groups.find(group => group.materialIndex === parts.indexOf("accent"));
    rgb.set(out.accent.color, 3 * accent.start);
    geometry.setAttribute("color", new THREE.BufferAttribute(rgb, 3));
  }
  return geometry;
}

function random(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function paint(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"));
  return canvas;
}

const serif = "Georgia, 'Times New Roman', serif";
const han = "'PingFang TC', 'Noto Sans TC', sans-serif";

function inscription(c, text, font, x, y, w, color = "#fff9e9") {
  c.font = font;
  c.fillStyle = color;
  c.textBaseline = "middle";
  c.textAlign = "center";
  c.save();
  c.translate(x, y);
  c.scale(w / Math.max(1, c.measureText(text).width), 1);
  c.fillText(text, 0, 0);
  c.restore();
}

function names(c) {
  // Three rows are kept apart so the fine letters survive the mip chain.
  for (const [offset, tone] of [[5, "#342a25"], [0, "#fffdf5"]]) {
    inscription(c, "賽馬會綜藝館", "700 83px " + han, 302, 82 + offset, 532, tone);
    inscription(c, "JOCKEY CLUB AUDITORIUM", "bold 90px " + serif, 1320, 85 + offset, 1390, tone);
  }
  const title = "Wong Man and Tang Kit Wah Global Student Hub";
  inscription(c, title, "bold 102px " + serif, 1026, 267, 1970, "#777671");
  inscription(c, title, "bold 102px " + serif, 1024, 261, 1970, "#36353a");
  inscription(c, "黃民鄧潔華伉儷環球學生薈", "600 54px " + han, 1024, 395, 910);
  inscription(c, title, "bold 62px " + serif, 1024, 465, 1954);
}

function graduation(c) {
  const silk = c.createLinearGradient(0, 0, 512, 0);
  for (const [x, color] of [[0,"#78102f"],[0.3,"#941a40"],[0.62,"#6b0a27"],[1,"#78102f"]]) silk.addColorStop(x, color);
  c.fillStyle = silk;
  c.fillRect(0, 0, 512, 512);
  for (const x of [128, 384]) {
    const script = "italic 76px 'Snell Roundhand', 'Apple Chancery', " + serif;
    inscription(c, "32nd", script, x, 145, 154, "#f8d197");
    inscription(c, "CONGREGATION", "16px " + serif, x, 192, 133);
    inscription(c, "Congratulations", "italic 23px " + serif, x, 269, 154);
    inscription(c, "to our Graduates", "19px " + serif, x, 293, 149);
    inscription(c, "恭賀各位畢業生", "19px " + han, x, 329, 144);
    inscription(c, "2026", "italic 45px " + serif, x, 447, 106, "#f8d197");
  }
}

function paving(c) {
  const rnd = random(616), stone = ["#888888","#aaa9a6","#a09f9d","#cbc9c4","#eceae3","#eae8e2"];
  c.fillStyle = "#787671";
  c.fillRect(0, 0, 768, 768);
  // Smaller light stones in a half bond, following the lanes across the court.
  for (let x = 0; x < 32; x++) for (let y = 0; y < 16; y++) {
    const left = x * 24, top = y * 48 + (x % 2) * 24;
    const color = stone[Math.floor(rnd() * stone.length)];
    for (const t of top > 720 ? [top, top - 768] : [top]) {
      c.fillStyle = color;
      c.fillRect(left + 0.45, t + 0.5, 23.1, 47);
      c.fillStyle = "rgba(255,255,242,0.26)";
      c.fillRect(left + 1, t + 1, 22, 1);
    }
  }
  const image = c.getImageData(0, 0, 768, 768), p = image.data;
  for (let i = 0; i < p.length; i += 4) {
    const n = (rnd() - 0.5) * 14;
    p[i] += n; p[i + 1] += n; p[i + 2] += n;
  }
  c.putImageData(image, 0, 0);
}

export function courtyardMaterials(scene) {
  const { landmark, details } = scene;
  const painted = (w, h, draw, options) => scene.material({ map: scene.texture(paint(w, h, draw), true), roughness: 0.8, ...options });
  const lettering = painted(2048, 512, names, { alphaTest: 0.34, roughness: 0.43, emissive: 0xfff4da, emissiveIntensity: 0,
    color: new THREE.Color(1.62,1.53,1.4) });
  lettering.emissiveMap = lettering.map;
  scene.signs.push(lettering);
  const materials = {
    blind: scene.facades.teaching.material, apron: landmark.arcadePaving,
    brick: scene.facades.gateBrick.material, roof: scene.roofs.campus, granite: landmark.granite,
    metal: details.tower.metal, trim: scene.material({ color: 0x443e3d, roughness: 0.59, metalness: 0.16 }),
    glass: scene.physical({ color: 0x5b817f, roughness: 0.21, transparent: true, opacity: 0.49, depthWrite: false }, 0.94),
    ribbon: scene.facades.ribbon.material, emblem: details.square.red,
    bronze: scene.material({ color: 0x9f8073, roughness: 0.51, metalness: 0.19 }),
    lamp: scene.material({ color: 0xfff8dd, emissive: 0xffe3b4, emissiveIntensity: 1.4 }),
    light: landmark.stone, type: lettering, wrap: painted(512, 512, graduation),
    pavers: painted(768, 768, paving), lawn: scene.areaMaterials.park || scene.areaMaterials.grass, sprays: scene.leafSpray,
    tread: scene.material({ map: landmark.granite.map, color: 0x939194, roughness: 0.83 }),
    living: painted(256, 256, c => {
      const rnd = random(958), leaves = ["#30562a", "#224321", "#263c25", "#548043", "#799247"];
      c.fillStyle = leaves[2];
      c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 3600; i++) {
        c.beginPath();
        c.ellipse(256*rnd(), 256*rnd(), 2.1, 4.5, 2*rnd()-1, 0, tau);
        c.fillStyle = leaves[Math.floor(rnd()*leaves.length)];
        c.fill();
      }
    }),
    accent: scene.material({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide })
  };
  return parts.map(key => materials[key]);
}

// Arc-length UVs allow one continuous inscription across the whole curved fascia.
function band(mesh, curve, a, b, count, base, top, range = [0, 1]) {
  for (let i = 0; i < count; i++) {
    const p = i / count, q = (i + 1) / count;
    wall(mesh, curve(a + (b - a) * p), curve(a + (b - a) * q), base, top, [p, q], range);
  }
}

function entrance(out, run, bottom, top, panes) {
  const { at, length } = run, width = length / panes, transom = bottom + 2.42;
  const strip = (part, a, b, y0, y1) => block(part, at, a, b, -0.065, 0.07, y0, y1);
  face(out.glass, at(0), at(length), bottom, top);
  for (let i = 0; i <= panes; i++) strip(out.trim, i*width - 0.038, i*width + 0.038, bottom, top);
  for (const y of [transom, bottom + 0.045, top - 0.045]) strip(out.trim, 0, length, y - 0.045, y + 0.045);
  for (const i of [2, panes - 2]) {
    for (const sign of [-1, 1]) {
      const s = i*width + sign*0.112;
      block(out.metal, at, s - 0.025, s + 0.025, 0.1, 0.15, bottom + 0.79, bottom + 1.45);
      for (const y of [bottom + 0.88, bottom + 1.37])
        block(out.metal, at, s - 0.025, s + 0.025, 0, 0.115, y, y + 0.035);
    }
  }
  // Warm, recessed inner lobby with a second line of glazing behind the doors.
  block(out.granite, at, 0, length, -4.25, 0.02, bottom - 0.07, bottom);
  block(out.trim, at, 0, length, -4.29, -4.2, bottom, top);
  wall(out.ribbon, at(0, -4.19), at(length, -4.19), bottom, top, [0, 1.6], [0.01, 0.36]);
  for (const s of [0, length]) block(out.light, at, s - 0.045, s + 0.045, -4.2, 0.0, bottom, top);
  for (const y of [-1.1, -3.1]) {
    block(out.lamp, at, 0.23, length - 0.23, y, y + 0.13, top - 0.24, top - 0.16);
    for (const s of [width * 0.65, length - width * 0.65])
      column(out.light, at(s, y), 0.26, bottom, top, unit);
  }
}

const petals = [0xe85846, 0xc7353b, 0xcc4528, 0xec8844].map(value => new THREE.Color(value));
function plant(out, point, y, height, radius, rnd, flowers = false) {
  const [x, z] = point, angle = rnd() * tau;
  const variety = rnd() < 0.3 ? 1 : 0;
  leafClump(out.sprays, point, y, radius * 2.22, height * 1.2, variety, angle);
  if (!flowers) return;
  // Small groups of florets emerge above the tips of the glossy leaves.
  const shade = petals[Math.floor(rnd() * petals.length)];
  for (const side of [-1, 1]) {
    const cx = x + 0.063 * Math.cos(angle) * side, cz = z + 0.063 * Math.sin(angle) * side;
    const base = y + height * (0.77 + rnd() * 0.14);
    for (let i = 0; i < 5; i++) {
      const a = tau * i / 5 + angle, h = base + 0.022 + rnd() * 0.053;
      const petal = (offset, d) => [cx + d * Math.cos(a + offset), h, cz + d * Math.sin(a + offset)];
      out.accent.quad([cx, base, cz], petal(-0.52,0.044), petal(0,0.064), petal(0.52,0.044), shade);
    }
  }
}

// Bow of the auditorium. Central stage flanked by two glazed lobbies.
export function buildAuditorium(building) {
  const out = meshers(), ring = pointsOf(building.volumes[0].r[0]);
  const rear = edge(ring[0], ring.at(-1)), radius = rear.length / 2;
  const bow = (a, d = 0) => rear.at(radius + (radius + d) * Math.sin(a), (radius - 1.03 + d) * Math.cos(a));
  const arc = Math.PI / 2, crown = 5.16, lintel = 3.62;
  const rim = Array.from({ length: 77 }, (_, i) => bow(arc * (2*i/76 - 1)));
  addCap(out.roof, [rim], () => crown - 0.08);
  addCap(out.bronze, [rim], () => lintel, undefined, 4, true);
  wall(out.trim, rim.at(-1), rim[0], 0.23, crown);
  band(out.bronze, bow, -arc, arc, 76, lintel, crown);
  band(out.trim, a => bow(a, 0.015), -arc, arc, 76, lintel - 0.045, lintel + 0.018);
  band(out.metal, a => bow(a, -0.045), -arc, arc, 76, crown - 0.092, crown);
  for (let i = -18; i <= 18; i++) {
    const a = i*arc/19;
    wall(out.trim, bow(a - 0.00051, 0.009), bow(a + 0.00051, 0.009), lintel, crown);
  }
  addEmblemAt(out.emblem, (x, y, z) => raised(rear.at(radius + x, radius - 1 + z), 4.36 + y), 0.94, 0.082);
  const front = edge(bow(-0.193, -0.41), bow(0.193, -0.41));
  block(out.trim, front.at, 0, front.length, -0.96, 0, floor, lintel);
  const screen = new THREE.Color(0x767375);
  out.accent.quad(raised(front.at(0.15, 0.022), 0.74), raised(front.at(front.length-0.15, 0.022), 0.74),
    raised(front.at(front.length-0.15, 0.022), 3.46), raised(front.at(0.15, 0.022), 3.46), screen);
  for (let i = 0; i < 3; i++) {
    const width = 0.96 - 0.29*i, landing = 1.96 - 0.39*i;
    const y = floor + (i + 1) * 0.148;
    block(out.tread, front.at, -width, front.length + width, 0, landing, y - 0.15, y - 0.03);
    block(out.tread, front.at, -width - 0.024, front.length + width + 0.024, 0, landing + 0.024, y - 0.03, y);
  }
  const rnd = random(528);
  for (const side of [-1, 1]) {
    const a = side * 0.35 - 0.29, b = side * 0.35 + 0.29;
    band(out.type, t => bow(t, 0.052), a, b, 30, 3.99, 4.78, [2/3, 1]);
    const start = bow(side * 0.193, -0.41), end = bow(side * 0.731, -0.42);
    const run = side < 0 ? edge(end, start) : edge(start, end);
    entrance(out, run, floor, lintel, 8);
    const [px, pz] = run.at(run.length / 2, 0.42);
    column(out.emblem, [px,pz], 0.21, floor, 0.63, unit);
    column(out.trim, [px,pz], 0.22, 0.61, 0.65, unit);
    for (let i = 0; i < 5; i++) {
      const stem = [px + rnd()*0.16-0.08, pz + rnd()*0.16-0.08], y = 0.80 + rnd()*0.35;
      column(out.bronze, stem, 0.019, 0.60, y, unit, 5);
      plant(out, stem, y - 0.06, 0.52, 0.51, rnd);
    }
    for (const t of [0.28, 0.53, 0.69]) {
      const at = bow(t*side, -0.26);
      column(out.lamp, at, 0.074, lintel - 0.022, lintel, unit, 8);
    }
    // Dark service returns stop short of the planted flanks.
    const points = [end, bow(side*0.74), bow(side*1.17), bow(side*arc)];
    if (side < 0) points.reverse();
    for (let i = 0; i < 3; i++) {
      const e = edge(points[i], points[i + 1]);
      block(out.trim, e.at, 0, e.length, -0.24, 0.02, 0.22, lintel);
      if (e.length < 4) continue;
      block(out.bronze, e.at, 0.85, e.length - 0.85, 0.021, 0.061, 0.28, 2.89);
      for (let y = 0.51; y < 1.18; y += 0.1)
        wall(out.trim, e.at(1.04, 0.07), e.at(e.length - 1.04, 0.07), y, y + 0.049);
    }
  }
  return finish(out);
}

// Parallel fins become fluted columns at the edges of each opening. The tips
// follow the plan curve, while the lower inside corners roll into the soffit.
function fins(out, at, along, width, depth, top, base, pitch, pillars) {
  const n = Math.floor(width / pitch), step = width / n;
  for (let i = 0; i < n; i++) {
    const s = along + (i + 0.5) * step, d = depth(s), w = step * 0.16;
    const pillar = pillars.find(([x]) => Math.abs(s - x) < step * 3);
    const profile = [[0, top - 0.24]];
    if (pillar) {
      const r = Math.min(pillar[2] + Math.abs(s - pillar[0]) * 0.61, d - pillar[1] - 0.75);
      const foot = pillar[1], bend = top - 0.24 - r;
      for (let j = 0; j <= 6; j++) {
        const a = j * Math.PI / 12;
        profile.push([foot - r + r * Math.sin(a), bend + r * Math.cos(a)]);
      }
      profile.push([foot, base], [foot + 0.72, base], [foot + 0.72, bend]);
      for (let j = 1; j <= 6; j++) {
        const a = j * Math.PI / 12;
        profile.push([foot + 0.72 + r * (1 - Math.cos(a)), bend + r * Math.sin(a)]);
      }
    }
    profile.push([d, top - 0.24], [d, top], [0, top]);
    const vertex = (offset, [a, y]) => raised(at(s + offset, a), y);
    const faces = THREE.ShapeUtils.triangulateShape(profile.map(([x, y]) => new THREE.Vector2(x, y)), []);
    for (const [a, b, c] of faces) {
      out.light.triangle(vertex(-w, profile[a]), vertex(-w, profile[b]), vertex(-w, profile[c]));
      out.light.triangle(vertex(w, profile[c]), vertex(w, profile[b]), vertex(w, profile[a]));
    }
    for (let j = 0; j < profile.length; j++) {
      const a = profile[j], b = profile[(j+1) % profile.length];
      if (a[1] === top && b[1] === top) continue;
      out.light.quad(vertex(-w, a), vertex(w, a), vertex(w, b), vertex(-w, b));
    }
  }
}

function arcadePortal(out) {
  // West entrance inside QT. Keep the original north–south aisle at grid x=117.
  const at = (s,d) => grid(121.12 - d, -77.08 + s);
  const depth = s => 2.66 + 0.39 * Math.cos(s * 0.58);
  const profile = Array.from({ length: 25 }, (_, i) => at(i * 0.4 - 4.8, depth(i * 0.4 - 4.8)));
  prism(out.trim, [at(-4.8, 0), ...profile, at(4.8, 0)], 3.59, 3.70);
  fins(out, at, -4.8, 9.6, depth, 3.59, 0.3, 0.18, [[-3.97, 0.94, 0.54], [3.97, 0.94, 0.54]]);
  block(out.living, at, -4.58, -0.5, 0, 0.2, 0.3, 3.35, { tileW: 1.23, tileH: 1.23 });
  const rnd = random(651);
  for (let i = 0; i < 65; i++)
    plant(out, at(-4.45 + 3.86*rnd(), 0.115), 0.32 + 2.60*rnd(), 0.45, 0.23, rnd);
  block(out.trim, at, -4.16, -0.57, 0.18, 0.36, 1.52, 2.23);
  wall(out.type, at(-4.11, 0.375), at(-0.62, 0.375), 1.59, 2.16, [0, 1], [0, 1/3]);
  block(out.ribbon, at, -0.5, 3.98, 0.08, 0.205, 0.30, 2.97, {tileW: 28.8, tileH: 16});
  for (let i = 0; i <= 4; i++) {
    const s = -0.50 + i * 1.12;
    block(out.metal, at, s - 0.029, s + 0.029, 0.17, 0.25, 0.3, 3.34);
  }
  for (const s of [1.61, 1.87]) block(out.metal, at, s - 0.026, s + 0.026, 0.24, 0.32, 1.05, 1.72);
  block(out.light, at, -0.50, 3.98, 0.21, 0.22, 1.24, 1.31);
  block(out.light, at, -0.53, 3.98, 0, 0.24, 2.93, 3.34);
}

export function buildGlobalHub(building, tiles) {
  const out = meshers(), base = pointsOf(building.volumes[0].r[0]);
  const at = (s,d = 0) => grid(126.1 + d, -91.57 - s);
  // The street sees one storey of the red-brick lower podium before the
  // projecting silver roof. The glazed drum sits well back from its nose.
  const outer = s => Math.abs(s) < 5 ? 11 + Math.sqrt(36 - s*s) : 14.3166 - (Math.abs(s) - 5) * 1.75;
  const front = Array.from({ length: 97 }, (_, i) => at(i / 4 - 12, outer(i / 4 - 12)));
  const slab = [at(-12), ...front, at(12)];
  const deck = 4.54, frame = 8.37;
  // Flat lower wall follows the road past the curved upper floor. Retain the
  // surveyed return at Core T on the back of the podium.
  const podium = [...base.slice(0,8), at(-12.58,17.14), at(12.78,17.14), ...base.slice(17)];
  prism(out.brick, podium, 0.18, 1.66, tiles.gateBrick);
  prism(out.brick, podium, 3.04, deck, tiles.gateBrick);
  for (let i = 0; i < podium.length; i++) {
    const a = podium[i], b = podium[(i+1)%podium.length], e = edge(a,b);
    wall(out.blind, a, b, 1.66, 3.04, [0, e.length/tiles.ribbon.tileW], [0, 0.25]);
    if (e.length < 2) continue;
    for (let j = 1; j < e.length; j += 1.12)
      block(out.trim, e.at, j - 0.026, j + 0.026, 0, 0.067, 1.66, 3.04);
    if (e.length > 4) {
      for (let s = 1.65; s < e.length; s += 7.84) {
        block(out.metal, e.at, s - 0.16, s + 0.16, 0, 0.24, 4.21, 4.33);
        block(out.lamp, e.at, s - 0.14, s + 0.14, 0.04, 0.22, 4.16, 4.21);
      }
    }
  }
  block(out.brick, at, -12.58, 12.78, 16.82, 17.14, deck, 5.38, tiles.gateBrick);
  block(out.granite, at, -12.6, 12.8, 16.8, 17.15, 5.38, 5.425);
  for (const s of [-5.45, 2.71, 10.87]) {
    column(out.granite, at(s, 17.08), 0.24, 1.66, 3.04, unit);
    block(out.brick, at, s - 0.29, s + 0.29, 17.1, 17.21, 3.04, 5.38, tiles.gateBrick);
  }
  const drum = s => 9.72 - 0.043 * s*s;
  const lobby = Array.from({ length: 21 }, (_, i) => at(i-10, drum(i-10)));
  const enclosed = [at(-10), ...lobby, at(10)];
  for (let i = 0; i < enclosed.length; i++) {
    const e = edge(enclosed[i], enclosed[(i+1) % enclosed.length]);
    wall(out.ribbon, e.at(0), e.at(e.length), deck, frame, [i / 12, (i + 1) / 12], [0, 0.36]);
    block(out.metal, e.at, 0, 0.044, -0.05, 0.075, deck, frame);
  }
  prism(out.trim, slab, frame, frame + 0.058);
  prism(out.light, slab, frame + 0.058, frame + 0.96);
  addCap(out.roof, [slab], () => frame + 0.972);
  fins(out, at, -12, 24, outer, frame, deck, 0.18, [[-4.8, 11.54, 1], [4.8, 11.54, 1]]);
  band(out.type, s => at(s, outer(s) + 0.051), -5.3, 5.3, 72, frame + 0.14, frame + 0.91, [1/3, 2/3]);
  arcadePortal(out);
  return finish(out);
}

function flowerSeat(out, centre, axis, seed) {
  const rnd = random(seed), at = edge(centre, axis).at;
  const oval = (a, inset, h) => raised(at((3.08-inset)*Math.sin(a), (1.56-inset)*Math.cos(a)), h);
  const base = Array.from({length: 66}, (_, i) => at(2.97*Math.sin(i*tau/66), 1.45*Math.cos(i*tau/66)));
  prism(out.trim, base, 0.32, 0.76);
  // Individual boards turn around the ends, following the rake of the seat back.
  const profile = [[0.09,0.36],[0.09,0.73],[0,0.73],[0,0.80],[0.39,0.80],[0.60,1.18],[0.64,1.18]];
  const wood = new THREE.Color(0x975743);
  for (let i = 0; i < 172; i++) {
    const a = i*tau/172, b = (i + 0.925)*tau/172;
    const tone = wood.clone().multiplyScalar(0.81 + 0.30*rnd());
    for (let j = 1; j < profile.length; j++) {
      const l = profile[j-1], r = profile[j];
      out.accent.quad(oval(a,...l), oval(b,...l), oval(b,...r), oval(a,...r), tone);
    }
  }
  const bed = Array.from({length: 54}, (_, i) => at(2.5*Math.sin(i*tau/54), 0.98*Math.cos(i*tau/54)));
  prism(out.trim, bed, 0.74, 1.13);
  for (let i = 0; i < 92; i++) {
    const a = i*tau/92;
    plant(out, at(2.24*Math.sin(a),0.78*Math.cos(a)), 1.10, 0.24 + rnd()*0.18, 0.33, rnd, true);
  }
  for (let i = 0; i < 31; i++) {
    const s = -1.82 + rnd()*3.64;
    plant(out, at(s, rnd()*0.57 - 0.29), 1.11, 0.54 + rnd()*0.36, 0.50, rnd, i%4 === 0);
  }
}

// Match the pier spacing of the two existing arcades, with the lettering
// repeated on the opposed faces of each cylindrical wrap.
function dressColumns(out, wing, side) {
  if (!wing) return;
  const ring = pointsOf(wing.volumes[0].r[0]), line = edge(ring[side], ring[(side + 1) % ring.length]);
  const span = line.length - 5.8, bays = Math.max(1, Math.round(span / 7));
  for (let j = 0; j <= bays; j++) {
    const s = 2.8 + j * span / bays;
    const wrap = a => line.at(s + 0.388*Math.sin(a), -1.25 + 0.388*Math.cos(a));
    band(out.wrap, wrap, -Math.PI/2, 3*Math.PI/2, 32, 0.55, 2.73);
  }
}

export function buildCourtyard(tiles, index) {
  const out = meshers();
  const lane = [[54.4,-54.2],[69.0,-48.65],[107.62,-47.82],[108.4,-84.0],[69,-84.0],[54.12,-84.0]];
  const paved = lane.map(p => grid(...p));
  addCap(out.pavers, [paved], () => floor - 0.018);
  for (let i = 0; i < out.pavers.count; i++) {
    const x = out.pavers.position[3*i], z = out.pavers.position[3*i + 2];
    out.pavers.uv[2*i] = (x*u + z*v) / 6.72;
    out.pavers.uv[2*i+1] = (x*v - z*u) / 6.72;
  }
  // Broad warm paving in front of Communal Building changes to the finer
  // grey bond at a continuous rounded line, with a grass island on each side.
  const apron = roundCorners([[54.1,-83.97],[63,-83.97],[68,-75],[65,-65],[67,-60],[72,-54],
    [69,-48.63],[54.4,-54.2]].map(p => grid(...p)), ([x,z]) => x*u + z*v < 55);
  addCap(out.apron, [apron], () => floor);
  for (let i = 0; i < out.apron.count; i++) {
    const x = out.apron.position[3*i], z = out.apron.position[3*i + 2];
    out.apron.uv[2*i] = (x*u + z*v + 2.5) / 5.4;
    out.apron.uv[2*i+1] = (z*u - x*v + 2.5) / 5.4;
  }
  const lawns = [
    [[60,-73],[69,-80],[78,-77],[82,-70],[81,-64],[75,-65],[68,-66]],
    [[97,-74],[104,-81],[109.8,-77],[110,-70],[108,-64],[103,-63.8],[100,-66]]
  ];
  for (const lawn of lawns) {
    const grass = roundCorners(lawn.map(p => grid(...p)), () => false, 3.39, 4);
    addCap(out.lawn, [grass], () => 0.34, undefined, 12);
  }
  flowerSeat(out, grid(74.7,-69.42), grid(75.48,-70.42), 432);
  flowerSeat(out, grid(104.18,-69.12), grid(104.85,-68.12), 129);
  dressColumns(out, index.get("QT"), 15);
  dressColumns(out, index.get("QR"), 5);
  return finish(out);
}
