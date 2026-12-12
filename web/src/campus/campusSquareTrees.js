// The two retained trees on University Square, seen from the lawn towards Li Ka Shing Tower.
// West has a high, open crown on crooked spreading limbs. East has a lower, dense crown
// on several leaning, ribbed stems. Coordinates below are metres relative to each trunk.
import * as THREE from "three";
const TAU = Math.PI * 2;
const curve = points => new THREE.CatmullRomCurve3(points, false, "centripetal");
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function surface() {
  return { position: [], uv: [], color: [], index: [] };
}

function geometry(buffers) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(buffers.position, 3));
  if (buffers.uv.length)
    g.setAttribute("uv", new THREE.Float32BufferAttribute(buffers.uv, 2));
  if (buffers.color.length)
    g.setAttribute("color", new THREE.Float32BufferAttribute(buffers.color, 3));
  g.setIndex(buffers.index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// Transport the cross section along the branch so a bend neither twists nor pinches the bark.
function limb(mesh, path, radii, sides, ridges = 0) {
  const line = curve(path), steps = 2 * (path.length - 1), base = mesh.position.length / 3;
  let side = V(1, 0, 0), prev = path[0], walked = 0;
  for (let j = 0; j <= steps; j++) {
    const t = j / steps, point = line.getPoint(t), tangent = line.getTangent(t).normalize();
    side.addScaledVector(tangent, -side.dot(tangent));
    if (side.lengthSq() < 0.0001)
      side.crossVectors(tangent, V(0, 1, 0));
    side.normalize();
    const across = tangent.clone().cross(side).normalize(), k = Math.min(path.length - 2, Math.floor(j / 2));
    const r = THREE.MathUtils.lerp(radii[k], radii[k + 1], j / 2 - k);
    walked += prev.distanceTo(point);
    prev = point;
    for (let i = 0; i <= sides; i++) {
      const a = TAU * i / sides;
      const radius = r * (1 + ridges * (0.6 * Math.cos(5 * a + t) + 0.4 * Math.cos(3 * a - 2 * t)));
      const p = point.clone().addScaledVector(side, radius * Math.cos(a)).addScaledVector(across, radius * Math.sin(a));
      mesh.position.push(p.x, p.y, p.z);
      mesh.uv.push(i / sides * Math.max(0.5, TAU * radii[0] / 1.15), walked / 2.8);
      if (i && j) {
        const d = base + j * (sides + 1) + i, b = d - sides - 1;
        mesh.index.push(b - 1, b, d, b - 1, d, d - 1);
      }
    }
  }
}

// A curved spray carrying a whole twig of leaves, pinned in space rather than facing the camera.
function spray(mesh, p, angle, tilt, width, rise, tint) {
  const right = V(Math.cos(angle), 0, Math.sin(angle)), facing = V(-right.z, 0, right.x);
  const up = V(0, Math.cos(tilt), 0).addScaledVector(facing, Math.sin(tilt));
  const base = mesh.position.length / 3;
  for (const [x, y, bend, u, v] of [[-0.5, -0.5, 0, 0, 0], [0, -0.5, 0.05, 0.5, 0], [0.5, -0.5, 0, 1, 0],
    [-0.5, 0.5, 0, 0, 1], [0, 0.5, 0.18, 0.5, 1], [0.5, 0.5, 0, 1, 1]]) {
    const corner = p.clone().addScaledVector(right, x * width).addScaledVector(up, y * rise).addScaledVector(facing, bend * width);
    mesh.position.push(corner.x, corner.y, corner.z);
    mesh.uv.push(u, v);
    mesh.color.push(tint, tint, tint);
  }
  for (const i of [0, 1, 3, 1, 4, 3, 1, 2, 4, 2, 5, 4])
    mesh.index.push(base + i);
}

// Only the dense interior of each leaf mass blocks lawn picks. Branches are hit-tested separately.
function foliageCore(mesh, p, radius) {
  const base = mesh.position.length / 3;
  for (const [x, y, z] of [[-1, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, -1], [0, 0.65, 0], [0, -0.65, 0]]) {
    mesh.position.push(p.x + radius * x, p.y + radius * y, p.z + radius * z);
  }
  for (let i = 0; i < 4; i++)
    mesh.index.push(base + i, base + (i + 1) % 4, base + 4, base + i, base + 5, base + (i + 1) % 4);
}

export function squareTreeGeometry(west, rnd) {
  const wood = surface(), leaves = surface(), cores = surface();
  const buds = [];
  const trunk = west ? [V(0, 0, 0), V(0.22, 1.8, 0.15), V(-0.22, 3.6, -0.1), V(-1.18, 5.35, 0.38), V(-1.68, 7.2, -0.62)]
    : [V(0, 0, 0), V(-0.32, 1.8, 0.08), V(-0.7, 3.7, -0.05), V(-0.55, 5.4, -0.45), V(0.35, 6.7, -0.62)];
  const trunkRadii = west ? [0.8, 0.59, 0.52, 0.40, 0.26] : [0.74, 0.53, 0.43, 0.34, 0.22];
  const secondStem = west
    ? [trunk[2], V(0.95, 4.95, 0.78), V(2.05, 6.1, 1.26), V(2.58, 7.4, 1.12)]
    : [V(0.48, 0, 0.36), V(0.56, 1.8, 0.44), V(0.54, 3.5, 0.55), V(1.02, 5.2, 0.66), V(1.58, 7.3, 0.72)];
  const secondRadii = west ? [0.47, 0.36, 0.29, 0.18] : [0.46, 0.35, 0.32, 0.30, 0.17];
  for (const [stem, radii, sides] of [[trunk, trunkRadii, 14], [secondStem, secondRadii, 11]]) {
    const tip = stem.at(-1), direction = tip.clone().sub(stem.at(-2)).normalize();
    limb(wood, [...stem, tip.clone().addScaledVector(direction, 0.52)], [...radii, 0.018], sides, 0.15);
    limb(cores, stem, radii, 5);
  }
  if (!west) {
    // The eastern specimen has raised vertical ridges and rope-like roots descending from
    // the forks. Some meet the ground while others hang free beside the leaning trunk.
    for (let i = 0; i < 14; i++) {
      const angle = i * 2.4, x = Math.cos(angle), z = Math.sin(angle);
      const top = trunk[3 + i % 2].clone().add(V(x * (0.7 + rnd()), 0.4 + rnd(), z * 1.05));
      const lower = V(x * (0.56 + rnd() * 0.32), i % 4 === 0 ? 1.3 + rnd() : 0.06, z * (0.53 + rnd() * 0.36));
      const bend = lower.clone().lerp(top, 0.56).add(V(-0.20, 0, 0.16));
      const radius = 0.035 + rnd() * 0.07;
      limb(wood, [lower, bend, top], [radius * 0.54, radius, radius * 1.15], 6);
    }
  }
  for (let n = 0; n < (west ? 6 : 9); n++) {
    const a = n * 2.4 + rnd() * 0.35, dx = Math.cos(a), dz = Math.sin(a);
    const base = V(dx * (0.96 + rnd() * 0.4), 0.04, dz * (0.95 + rnd() * 0.3));
    const reach = west ? 2 : 3, side = 0.32 + rnd() * 0.16;
    limb(wood, [base, V(dx * 0.51, 0.56, dz * 0.51), trunk[1].clone().add(V(dx * side, 0, dz * side)), trunk[reach]], [0.055, west ? 0.24 : 0.14, west ? 0.13 : 0.11, west ? 0.06 : 0.12], 7);
  }
  // Each endpoint defines a separate scaffold. Some run almost horizontally while others
  // keep climbing; the taller western tree has windows of sky between those scaffolds.
  const ends = west ? [[-8.4, 8.3, 2.6], [-6.4, 10.7, -2.7], [-2.5, 13.4, -4.5], [2.4, 11.2, -6.8],
    [7.5, 8.4, -1.4], [5.4, 9.4, 4.7], [0.5, 10.9, 6.0], [-1.0, 13.4, 1.7], [2.8, 12.5, -0.1]]
    : [[-5.6, 8.4, 2.8], [-6.4, 9.4, -1.0], [-3.8, 10.7, -5.2], [0.9, 11.7, -4.7], [6.0, 9.0, -4.2],
      [6.5, 8.2, 1.2], [3.9, 10.1, 5.5], [-1.8, 9.4, 5.3], [1.8, 12.7, 1.5], [-1.3, 11.9, -0.6]];
  ends.forEach(([x, y, z], n) => {
    const bearingStem = x > 1.4 ? secondStem : trunk;
    const forkIndex = bearingStem.length - 3 + n % 3;
    const start = bearingStem[forkIndex].clone().lerp(bearingStem[forkIndex - 1], 0.07);
    const tip = V(x, y, z), radial = V(x, 0, z).normalize(), side = V(-radial.z, 0, radial.x);
    const middle = start.clone().lerp(tip, 0.42).addScaledVector(side, (rnd() - 0.5) * 1.65);
    middle.y -= west ? 0.85 : 0.4;
    const elbow = middle.clone().lerp(tip, 0.61).addScaledVector(side, (rnd() - 0.5) * 1.4);
    const path = [start, middle, elbow, tip];
    const parentRadius = (bearingStem === trunk ? trunkRadii : secondRadii)[forkIndex];
    const section = Math.min(0.23 + rnd() * 0.13, parentRadius * 0.85);
    const sections = [section, section * 0.72, section * 0.38, 0.025];
    limb(wood, path, sections, 9, 0.09);
    limb(cores, path, sections, 4);
    for (let k = 0; k < 4; k++) {
      const sign = k % 2 ? 1 : -1;
      const fork = curve(path).getPoint(0.35 + k * 0.17);
      const joint = fork.clone().addScaledVector(radial, 0.75 + rnd()).addScaledVector(side, sign * (0.6 + rnd() * 0.5));
      joint.y += 0.5 + rnd() * 0.85;
      const end = joint.clone().addScaledVector(radial, 0.45 + rnd() * 0.65).addScaledVector(side, sign * (0.55 + rnd() * 0.85));
      end.y += 0.25 + rnd() * 1.1;
      limb(wood, [fork, joint, end], [0.11, 0.06, 0.022], 6);
      for (let t = 0; t < 3; t++) {
        const a = t * 2.3 + n + rnd() * 0.65, dir = V(Math.cos(a), 0, Math.sin(a));
        const bud = end.clone().addScaledVector(dir, 0.65 + rnd() * 0.75);
        bud.y += 0.06 + rnd() * 0.95;
        if (!west && y < 10 && k >= 2) bud.y -= 1.1 + 0.3 * t;
        limb(wood, [joint, end, bud], [0.045, 0.023, 0.008], 4);
        foliageCore(cores, bud, west ? 0.58 : 0.92);
        buds.push(bud);
        const sprays = west ? 13 : 22;
        for (let j = 0; j < sprays; j++) {
          const bearing = rnd() * TAU, reach = Math.sqrt(rnd()) * (west ? 1.34 : 1.52);
          const p = bud.clone().add(V(Math.cos(bearing) * reach, (rnd() - 0.5) * (west ? 1.45 : 1.7), Math.sin(bearing) * reach));
          const length = (west ? 1.08 : 1.32) * (0.72 + rnd() * 0.67);
          const tint = (west ? 0.85 : 0.65) + rnd() * 0.27 + (p.y - 10) * 0.035;
          spray(leaves, p, bearing + rnd(), (rnd() - 0.38) * 2.24, length * (1.04 + rnd() * 0.28), length, tint);
        }
      }
    }
  });
  if (!west) {
    // A few fine upper shoots reach the surveyed height; the bulk of this crown sits lower
    // and hangs over the square's timber seat. The western crown has a much fuller high outline.
    const top = buds.reduce((a, b) => a.y > b.y ? a : b);
    for (let j = 0; j < 3; j++) {
      const end = top.clone().add(V(-1.2 + j * 0.7, 2.4 + j * 0.25, -1.2 + j * 0.35));
      const middle = top.clone().lerp(end, 0.6).add(V(0.1, 0, -0.25));
      limb(wood, [top, middle, end], [0.036, 0.022, 0.008], 5);
      for (let k = 0; k < 7; k++) {
        const p = middle.clone().lerp(end, rnd()).add(V(rnd() - 0.5, rnd() * 0.45, rnd() - 0.5));
        spray(leaves, p, rnd() * TAU, rnd() * 1.6, 0.85, 0.80, 0.91);
      }
    }
  }
  cores.uv.length = 0;  // woody proxies and the octahedra need only positions for picking
  return { wood: geometry(wood), leaves: geometry(leaves), cores: geometry(cores), buds };
}

function canvas(width, height) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

export function squareBarkTexture(rnd) {
  const image = canvas(192, 384), c = image.getContext("2d");
  c.fillStyle = "#655d50";
  c.fillRect(0, 0, image.width, image.height);
  for (let i = 0; i < 780; i++) {
    const x = rnd() * 192, y = rnd() * 420 - 35, n = 2 + rnd() * 4, h = 4 + rnd() * 66;
    c.strokeStyle = rnd() < 0.53 ? `rgba(48,43,37,${0.12 + rnd() * 0.36})` : `rgba(186,173,146,${0.12 + rnd() * 0.40})`;
    c.lineWidth = 0.45 + rnd() * 1.65;
    c.beginPath();
    c.moveTo(x, y);
    c.bezierCurveTo(x + n, y + h * 0.31, x - n, y + h * 0.66, x + 1, y + h);
    c.stroke();
  }
  return image;
}

// A single cutout contains a branching, two-sided spray. Wide gaps between individual leaves
// survive at the crown edge, and the repeated twig has no opaque rectangular backing.
export function squareLeafTexture(west, rnd) {
  const image = canvas(192, 192), c = image.getContext("2d");
  c.strokeStyle = west ? "#68633c" : "#5f5336";
  c.lineWidth = 1.6;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(90, 188);
  c.bezierCurveTo(103, 140, 88, 74, 96, 8);
  c.stroke();
  const branches = west ? 12 : 7;
  for (let j = 0; j < branches; j++) {
    const t = j / (branches - 1), dir = j % 2 ? 1 : -1;
    const reach = (0.32 + 0.68 * Math.sin(Math.PI * (0.08 + t * 0.88))) * (70 + rnd() * 18);
    const x = 94 + Math.sin(t * 5) * 2, y = 178 - t * 150;
    const tx = x + dir * reach, ty = y - 22 - rnd() * 14;
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + dir * reach * 0.45, y - 8, tx, ty);
    c.stroke();
    const pairs = west ? 6 : 4;
    for (let k = 1; k <= pairs; k++) {
      for (const side of [-1, 1]) {
        // Stagger the paired leaflets; the broad eastern leaves gather near each shoot tip.
        const f = Math.min(1, (k + rnd() * 0.32) / (pairs + 0.4));
        const lx = x + (tx - x) * f, ly = y + (ty - y) * f;
        const angle = Math.atan2(ty - y, tx - x) + side * (0.4 + rnd() * 0.75);
        const dx = Math.cos(angle), dy = Math.sin(angle);
        const length = (west ? 12 : 27) * (0.7 + rnd() * 0.57), width = length * (west ? 0.25 : 0.35);
        const ex = lx + dx * length, ey = ly + dy * length;
        const hue = (west ? 75 : 90) + rnd() * (west ? 24 : 30);
        const light = (west ? 39 : 28) + rnd() * (west ? 18 : 17);
        c.fillStyle = `hsl(${hue} ${west ? 45 : 37}% ${light}%)`;
        c.beginPath();
        c.moveTo(lx, ly);
        c.quadraticCurveTo(lx + dx * length * 0.62 - dy * width, ly + dy * length * 0.62 + dx * width, ex, ey);
        c.quadraticCurveTo(lx + dx * length * 0.48 + dy * width, ly + dy * length * 0.48 - dx * width, lx, ly);
        c.fill();
        if (!west) {
          c.fillStyle = `hsl(${hue} 40% ${light + 6}%)`;
          c.beginPath();
          c.moveTo(lx, ly);
          c.quadraticCurveTo(lx + dx * length * 0.62 - dy * width, ly + dy * length * 0.62 + dx * width, ex, ey);
          c.closePath();
          c.fill();
        }
      }
    }
  }
  return image;
}

// Ambient shade under the actual canopy outline. Spots from neighbouring twigs overlap
// in dense foliage; the open forks still admit patches of light. Directional shadows are
// cast separately by the wood and the alpha-tested leaves.
export const SQUARE_SHADE_SPAN = 26;

export function squareShadeTexture(buds, rnd) {
  const image = canvas(384, 384), c = image.getContext("2d"), px = image.width / SQUARE_SHADE_SPAN;
  c.fillStyle = "black";
  c.fillRect(0, 0, image.width, image.height);
  for (const bud of buds) {
    for (let i = 0; i < 29; i++) {
      const a = rnd() * TAU, r = Math.sqrt(rnd()) * 1.8;
      const x = image.width / 2 + (bud.x + Math.cos(a) * r) * px;
      const y = image.height / 2 + (bud.z + Math.sin(a) * r) * px;
      c.fillStyle = `rgba(255,255,255,${0.14 + rnd() * 0.22})`;
      c.beginPath();
      c.ellipse(x, y, (0.17 + rnd() * 0.42) * px, (0.11 + rnd() * 0.24) * px, a, 0, TAU);
      c.fill();
    }
  }
  const soft = canvas(image.width, image.height), context = soft.getContext("2d");
  context.filter = "blur(1.3px)";
  context.drawImage(image, 0, 0);
  return soft;
}
