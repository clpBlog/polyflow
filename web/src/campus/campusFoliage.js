// One forked scaffold and a set of leaf sprays per species. All trees of a
// species share the two indexed buffers and a single cutout atlas. Dimensions
// are relative to the crown radius; the tree's instance supplies its height.
import * as THREE from "three";

const TAU = Math.PI * 2;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const polar = (a, r, h) => V(r * Math.cos(a), h, r * Math.sin(a));

function canvas(width, height) {
  const image = document.createElement("canvas");
  image.width = width;
  image.height = height;
  return image;
}

function surface() {
  return { points: [], uv: [], colors: [], normals: [], index: [] };
}

function geometry({ points, uv, colors, normals, index }) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  if (colors.length) geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(index);
  if (normals.length) geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  else geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function branch(out, path, radii, sides) {
  const start = out.points.length / 3;
  const axis = path.at(-1).clone().sub(path[0]).normalize();
  const side = V(0, 1, 0).cross(axis).normalize(), across = axis.clone().cross(side);
  for (let j = 0; j < path.length; j++) {
    for (let i = 0; i <= sides; i++) {
      const a = i * TAU / sides, r = radii[j];
      const p = path[j].clone().addScaledVector(side, Math.cos(a) * r).addScaledVector(across, Math.sin(a) * r);
      out.points.push(p.x, p.y, p.z);
      out.uv.push(i / sides, j * 0.45);
      if (!i || !j) continue;
      const c = start + j * (sides + 1) + i, b = c - sides - 1;
      out.index.push(b - 1, b, c, b - 1, c, c - 1);
    }
  }
}

// A branch tip fans out in three dimensions. Blend the shading normals across
// each fan so it receives light as a volume, without exposing the card edges.
function shoot(out, bud, a, tilt, length, width, cell, tint) {
  const start = out.points.length / 3;
  const up = polar(a, Math.sin(tilt), Math.cos(tilt)), right = polar(a + Math.PI / 2, 1, 0);
  const n = right.clone().cross(up);
  if (n.dot(bud) < 0) { right.negate(); n.negate(); }
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const p = bud.clone().addScaledVector(up, (v - 0.24) * length).addScaledVector(right, (u - 0.5) * width);
    const normal = p.clone().addScaledVector(n, 0.48).normalize();
    out.points.push(p.x, p.y, p.z);
    out.normals.push(normal.x, normal.y, normal.z);
    out.uv.push((cell % 2 + u) * 0.5, ((cell >> 1) + v) * 0.5);
    const shade = tint * (0.62 + v * 0.45 + p.y * 0.25);
    out.colors.push(shade * (0.94 + 0.14 * v), shade, shade * (1.12 - v * 0.24));
  }
  out.index.push(start, start + 1, start + 2, start, start + 2, start + 3);
}

export function streetTreeGeometry(variant, rnd) {
  const wood = surface(), leaves = surface(), dome = variant === 3;
  const count = dome ? 11 : 6, flat = [1, 0.83, 1.08, 0.87][variant];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1), a = i * 2.4 + (rnd() - 0.5) * 0.65;
    const span = (0.53 + 0.13 * rnd()) * Math.sqrt(1 - 0.96 * t ** 3);
    const h = (dome ? -0.08 : -0.28) + flat * (0.91 * t + 0.21 * (rnd() - 0.5));
    const root = V(0, -0.94 + t * 0.31, 0);
    const elbow = polar(a + 0.68 * (rnd() - 0.5), span * 0.49, (h + root.y) * 0.57);
    const tip = polar(a, span, h);
    branch(wood, [root, elbow, tip], [0.052, 0.032, 0.007], 4);
    const buds = [tip, elbow.clone().lerp(tip, 0.56)];
    for (const sign of [-1, 1]) {
      const fork = elbow.clone().lerp(tip, 0.1 + 0.37 * rnd());
      const bud = tip.clone().add(polar(a + sign * 1.64, 0.21 + 0.11 * rnd(), 0.28 * (rnd() - 0.34)));
      branch(wood, [fork, bud], [0.019, 0.005], 3);
      buds.push(bud);
    }
    for (const bud of buds) {
      for (let j = 0; j < (dome ? 8 : 4); j++) {
        const angle = a + j * 1.76 + rnd() * 0.62;
        const length = (dome ? 0.38 : 0.53) + rnd() * 0.25;
        const tilt = j === 0 ? 1.36 + 0.72 * rnd() : 0.18 + 1.27 * rnd();
        shoot(leaves, bud, angle, tilt, length, length * (0.98 + 0.26 * rnd()),
          rnd() < 0.57 ? variant : Math.floor(rnd() * 4), 0.78 + 0.47 * rnd());
      }
    }
  }
  return { wood: geometry(wood), leaves: geometry(leaves) };
}

// Four forms of leaf clusters, each with a visible midrib and bright upper
// leaflet. The neutral tones take the seasonal colour on the instance.
export function canopyTexture(rnd) {
  const image = canvas(512, 512), c = image.getContext("2d");
  // Low mip levels must retain leaf colour even where coverage is partial.
  c.fillStyle = "rgba(205,215,190,0.004)";
  c.fillRect(0, 0, 512, 512);
  for (let k = 0; k < 4; k++) {
    c.save();
    c.translate(k % 2 * 256, k < 2 ? 256 : 0);
    c.strokeStyle = "#898268";
    c.lineCap = "round";
    const sprigs = [18, 22, 16, 23][k];
    for (let i = 0; i < sprigs; i++) {
      const a = i * 2.4, r = Math.sqrt((i + 1) / sprigs);
      const x = 127 + Math.cos(a) * (83 + rnd() * 12) * r;
      const y = 119 + Math.sin(a) * (77 + rnd() * 16) * r;
      const bx = 127 + (x - 127) * 0.24, by = 197 + (y - 119) * 0.17;
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(127, 248); c.lineTo(bx, by); c.lineTo(x, y); c.stroke();
      const count = 13 + (i % 6);
      for (let j = 0; j < count; j++) {
        const t = 0.16 + 0.84 * (j + rnd() * 0.45) / count;
        const lx = bx + (x - bx) * t, ly = by + (y - by) * t;
        const angle = Math.atan2(y - by, x - bx) + (j % 2 ? 1 : -1) * (0.47 + rnd() * 1.25);
        const l = Math.min(0.97 * Math.min(lx, 256 - lx, ly, 256 - ly), 12 + rnd() * 14);
        const dx = Math.cos(angle) * l, dy = Math.sin(angle) * l;
        const w = [0.39, 0.27, 0.52, 0.31][k], tone = Math.round(119 + t * 52 + rnd() * 75);
        c.fillStyle = `rgb(${tone - 8} ${tone} ${tone - 8})`;
        c.beginPath();
        c.moveTo(lx, ly);
        c.quadraticCurveTo(lx + dx * 0.6 - w * dy, ly + dy * 0.6 + w * dx, lx + dx, ly + dy);
        c.quadraticCurveTo(lx + dx * 0.5 + w * dy, ly + dy * 0.5 - w * dx, lx, ly);
        c.fill();
        c.fillStyle = "rgba(255,255,230,0.26)";
        c.beginPath();
        c.moveTo(lx, ly);
        c.quadraticCurveTo(lx + dx * 0.6 - w * dy, ly + dy * 0.6 + w * dx, lx + dx, ly + dy);
        c.fill();
      }
    }
    c.restore();
  }
  return image;
}

// Fold each arch at the rib. The texture supplies the gaps between the long
// pinnae, including on the silhouette and in the shadows under the tree.
export function palmGeometry(rnd) {
  const out = surface();
  for (let j = 0; j < 18; j++) {
    const a = j * 2.4 + rnd() * 0.45, h = j / 18, reach = 2.35 + rnd() * 0.85 - h ** 5 * 1.26;
    const start = out.points.length / 3, lift = 1.08 + 2.16 * h, droop = 2.7 - 1.12 * h;
    for (let i = 0; i <= 7; i++) {
      const t = i / 7, w = 0.18 + 0.47 * Math.sin(Math.PI * t ** 0.8);
      const center = polar(a, reach * t, lift * (2 * t - t * t) - droop * t * t);
      for (let k = -1; k <= 1; k++) {
        const p = center.clone().add(polar(a + Math.PI / 2, k * w + 0.23 * t * t, -0.53 * w * Math.abs(k)));
        out.points.push(p.x, p.y, p.z);
        out.uv.push((k + 1) / 2, t);
        const v = 0.76 + 0.32 * h + rnd() * 0.31;
        out.colors.push(v * (1.2 - 0.2 * h), v, v * 0.86);
        if (!i || k < 0) continue;
        const b = start + i * 3 + k + 1;
        out.index.push(b - 4, b, b - 1, b - 4, b - 3, b);
      }
    }
  }
  return geometry(out);
}

export function palmTexture(rnd) {
  const image = canvas(192, 512), c = image.getContext("2d");
  c.fillStyle = "rgba(195,216,190,0.004)"; c.fillRect(0, 0, 192, 512);
  c.fillStyle = "#dfdd9a"; c.beginPath();
  c.moveTo(89, 512); c.lineTo(96, 4); c.lineTo(103, 512); c.fill();
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 32; i++) {
      const t = i / 32, y = 470 - t * 434;
      const x = 96 + sign * (0.75 + 0.25 * rnd()) * (1 - t ** 6) * 93;
      const tip = Math.max(3, y - 38 - 44 * rnd());
      const g = Math.floor(159 + 85 * rnd());
      c.fillStyle = `rgb(${g - 10} ${g} ${g - 18})`;
      c.beginPath();
      c.moveTo(96, y);
      c.quadraticCurveTo((96 + x) / 2, (y + tip) / 2 - 3, x, tip);
      c.quadraticCurveTo((96 + x) / 2, (y + tip) / 2 + 13, 96, y + 9);
      c.fill();
    }
  }
  return image;
}

export function palmBarkTexture(rnd) {
  const image = canvas(128, 512), c = image.getContext("2d");
  c.fillStyle = "#817968"; c.fillRect(0, 0, 128, 512);
  for (let i = 0; i < 620; i++) {
    c.fillStyle = rnd() > 0.45 ? "#4d413534" : "#efe6bb42";
    c.fillRect(rnd() * 128, rnd() * 512, 0.6 + rnd() * 2, 2 + rnd() * 12);
  }
  for (let i = 0; i < 47; i++) {
    const y = (i + rnd() * 0.44) * 512 / 47;
    for (const [offset, color] of [[0, "#48362c88"], [1.6, "#e6dfc591"]]) {
      c.strokeStyle = color;
      c.beginPath(); c.moveTo(0, y + offset);
      c.quadraticCurveTo(64, y + offset + (rnd() - 0.5) * 7, 128, y + offset);
      c.stroke();
    }
  }
  return image;
}
