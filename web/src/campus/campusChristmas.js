// Winter easter eggs for the campus walk and the drone: Santa's sleigh flying a loop over
// University Square and round Li Ka Shing Tower, a Christmas tree and a snowman on the lawn, and
// six gifts hidden around campus. Shown only in winter, and only while walking or flying.
import * as THREE from "three";
import { SANTA_MESH } from "./campusSantaMesh.js";
import { createTreeOrbit } from "./campusChristmasOrbit.js";
import { centroid, clamp, inside, pointsOf } from "./campusGeometry.js";
import { HO_KWOK, MAIN_ENTRANCE } from "./campusGates.js";
import { campusLawns, clearSpot, lawnFrame } from "./campusPets.js";
import { createChristmasTree, LIGHTS, TREE_TOP } from "./campusChristmasTree.js";
import { signFrame } from "./campusSquare.js";
import {
  Burst, ToyMesh, blob, bubbleTexture, campusSoundMuted, createToySound, glowSprite, limb, place, shadowTexture, sparkleTexture
} from "./campusToys.js";

const STORE = "polyflow.campusChristmasGifts";
const TEAM_SCALE = 2.2;   // the sleigh team, larger than life so it reads against the sky
const RED = "#c8102e", DEEP = "#8f1329", WHITE = "#f7f5f0", BLACK = "#1d1a1a", GOLD = "#e9b949", BROWN = "#8a5a36";

/** The hidden gifts: where Santa hints they are and the wish inside each. */
export const GIFTS = [
  { id: "polyu", color: RED, ribbon: "#f6d36b", where: ["包玉刚图书馆门口的 POLYU 红字旁", "by the red POLYU letters outside the library"],
    wish: ["📚 图书馆靠窗座位券：期末周也能抢到！", "📚 A window seat in the library, even in finals week!"] },
  { id: "entrance", color: "#2f7d4f", ribbon: "#ffffff", where: ["理大正门的广场", "on the main entrance square"],
    wish: ["☕ 一杯永远不会凉的咖啡，陪你交完最后一个 due", "☕ A coffee that never goes cold, for your last deadline"] },
  { id: "hokwok", color: "#2b6cb0", ribbon: "#f2c14e", where: ["工业中心前的何耀光郭佩珍伉俪广场", "on Ho & Kwok Square, before the Industrial Centre"],
    wish: ["🍗 饭堂加鸡腿券 ×1", "🍗 One extra drumstick at the canteen"] },
  { id: "garden", color: "#7b3fa0", ribbon: "#ffffff", where: ["邵逸夫楼旁的小花园", "in the garden by the Shaw Amenities Building"],
    wish: ["🎓 考试好运 buff：每道题都会做！", "🎓 An exam luck buff: you know every answer!"] },
  { id: "roof", color: "#d9822b", ribbon: "#c8102e", drone: true, where: ["赛马会创新楼的空中花园，要用无人机才上得去", "in the Innovation Tower's sky garden: take the drone"],
    wish: ["😴 一整晚好觉，闹钟自动静音", "😴 A full night's sleep, alarm on silent"] },
  { id: "sleigh", color: RED, ribbon: GOLD, drone: true, where: ["天上：放飞无人机，追上我的雪橇！", "up in the sky: launch the drone and catch my sleigh!"],
    wish: ["🛷 圣诞老人的亲笔祝福：新年快乐，万事顺利！", "🛷 Santa's own wish: a happy and lucky new year!"] }
];

/** Christmas runs from December into February: gifts found then count for that Christmas. */
export function christmasYear(date = new Date()) {
  return date.getMonth() <= 1 ? date.getFullYear() - 1 : date.getFullYear();
}

export function loadFound(storage, date = new Date()) {
  try {
    const saved = JSON.parse(storage?.getItem(STORE) || "null");
    if (saved?.year === christmasYear(date) && Array.isArray(saved.found)) return new Set(saved.found.filter((id) => GIFTS.some((g) => g.id === id)));
  } catch { /* A damaged record starts a fresh hunt. */ }
  return new Set();
}

export function saveFound(storage, found, date = new Date()) {
  try { storage?.setItem(STORE, JSON.stringify({ year: christmasYear(date), found: [...found] })); } catch { /* Private browsing keeps it for this visit. */ }
}

// ----- models (x ahead, y up, z to the right) -----

/** The Blender asset has one indexed mesh per moving joint. Unpack only on entering winter. */
function santaModel(own, active) {
  // A nonmetallic finish avoids overbright environment reflections on the white fleece.
  const material = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .76 }));
  const bytes = data => Uint8Array.fromBase64?.(data) ?? Uint8Array.from(atob(data), char => char.charCodeAt(0));
  function piece(name) {
    const part = SANTA_MESH[name];
    const geometry = own(new THREE.BufferGeometry());
    const positions = new Int16Array(bytes(part.positions).buffer);
    const rgb = bytes(part.colors), color = new THREE.Color();
    const colors = new Float32Array(rgb.length);
    for (let i = 0; i < rgb.length; i += 3) {
      color.setRGB(rgb[i] / 255, rgb[i + 1] / 255, rgb[i + 2] / 255, THREE.SRGBColorSpace).toArray(colors, i);
    }
    geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions, x => x / 10000), 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(new Uint16Array(bytes(part.uv).buffer), 2, true));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(part.indices).buffer), 1));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = "Santa • " + name;
    mesh.receiveShadow = true;
    mesh.position.fromArray(part.pivot);
    return mesh;
  }
  const root = piece("body"), head = piece("head"), shoulder = piece("shoulder"), elbow = piece("elbow");
  root.add(head, shoulder);
  shoulder.add(elbow);
  // Per-vertex albedo keeps a coloured figure visible offline and while loading.
  // Switch to the fitted portrait and fabric atlas, retaining the baked occlusion.
  if (typeof Image !== "undefined") {
    const atlas = own(new THREE.TextureLoader().load(new URL("../../assets/winter/campus-santa.webp", import.meta.url).href, texture => {
      if (!active()) return;
      for (const [name, mesh] of Object.entries({ body: root, head, shoulder, elbow })) {
        const ao = bytes(SANTA_MESH[name].ao);
        const color = mesh.geometry.attributes.color;
        for (let i = 0; i < ao.length; i++) color.setXYZ(i, ao[i] / 255, ao[i] / 255, ao[i] / 255);
        color.needsUpdate = true;
      }
      material.map = texture;
      material.needsUpdate = true;
    }));
    atlas.colorSpace = THREE.SRGBColorSpace;
    atlas.anisotropy = 4;
  }
  return { root, head, shoulder, elbow, hitC: new THREE.Vector3(0, 1.06, .04), hitR: new THREE.Vector3(.62, .89, .72) };
}

// The shoulder raises the arm first. A delayed elbow swing carries the mitten through the greeting.
function greet(rider, elapsed, reduced) {
  const time = clamp(elapsed / 2400, 0, 1);
  const lift = reduced ? 0 : THREE.MathUtils.smoothstep(Math.min(time, 1 - time), 0, .185);
  const swing = Math.sin(time * 6 * Math.PI) * lift;
  rider.shoulder.rotation.set(.69 * (1 - lift), 0, -.77 * (1 - lift));
  rider.elbow.rotation.set(-.89 * (1 - lift) + swing * .37, 0, -.38 * (1 - lift));
  rider.head.rotation.set(-.045 * swing, -.18 * lift, -.08 - .08 * lift);
}

function reindeerModel(rudolph) {
  const body = new ToyMesh(), tan = "#d8c39a";
  blob(body, [0, 0.8, 0], [0.42, 0.2, 0.17], BROWN);
  blob(body, [0, 0.69, 0], [0.33, 0.1, 0.13], "#c9a07a");
  limb(body, [0.3, 0.86, 0], [0.48, 1.13, 0], 0.1, BROWN);
  blob(body, [0.56, 1.19, 0], [0.16, 0.1, 0.095], BROWN);
  blob(body, [0.67, 1.15, 0], [0.08, 0.066, 0.07], "#b98a62");
  blob(body, [-0.42, 0.88, 0], [0.06, 0.05, 0.05], WHITE, {}, [8, 6]);
  if (!rudolph) blob(body, [0.75, 1.17, 0], [0.03, 0.028, 0.034], "#2b1d16", {}, [8, 6]);
  body.add(new THREE.TorusGeometry(0.15, 0.035, 6, 18), place(0.36, 0.95, 0, { rz: -0.9, ry: Math.PI / 2 }), RED);
  blob(body, [0.47, 0.88, 0], [0.04, 0.04, 0.04], GOLD, {}, [10, 8]);
  for (const side of [-1, 1]) {
    blob(body, [0.6, 1.24, side * 0.07], [0.016, 0.018, 0.016], BLACK, {}, [8, 6]);
    blob(body, [0.48, 1.28, side * 0.1], [0.07, 0.024, 0.034], BROWN, { rx: side * 0.5 }, [10, 6]);
    const z = side * 0.06;
    limb(body, [0.5, 1.28, z], [0.44, 1.5, side * 0.15], 0.018, tan, 6);
    limb(body, [0.44, 1.5, side * 0.15], [0.32, 1.66, side * 0.22], 0.016, tan, 6);
    limb(body, [0.44, 1.5, side * 0.15], [0.55, 1.62, side * 0.2], 0.013, tan, 6);
    limb(body, [0.38, 1.59, side * 0.19], [0.36, 1.75, side * 0.16], 0.012, tan, 6);
  }
  const leg = new ToyMesh();
  limb(leg, [0, 0, 0], [0, -0.58, 0], 0.045, BROWN, 8);
  blob(leg, [0.01, -0.62, 0], [0.05, 0.035, 0.045], "#2b1d16", {}, [8, 6]);
  return { body, leg, hips: [[0.3, 0.7, 0.1], [0.3, 0.7, -0.1], [-0.3, 0.7, 0.1], [-0.3, 0.7, -0.1]], nose: [0.755, 1.17, 0] };
}

function sleighModel() {
  const sleigh = new ToyMesh(), profile = new THREE.Shape();
  [[-1, 0.35], [-1.02, 1.08], [-0.78, 1.12], [-0.62, 0.78], [0.45, 0.72], [0.82, 0.96], [1.02, 1.22], [1.16, 1.12], [1.02, 0.82], [0.8, 0.4]]
    .forEach(([x, y], i) => (i ? profile.lineTo(x, y) : profile.moveTo(x, y)));
  profile.closePath();
  const shell = new THREE.ExtrudeGeometry(profile, { depth: 1, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2, curveSegments: 8 });
  sleigh.add(shell, place(0, 0, -0.5), (p) => (p.y > 1.05 || (p.y > 0.66 && p.y < 0.72) ? GOLD_C : RED_C));
  sleigh.add(new THREE.BoxGeometry(0.5, 0.12, 0.94), place(-0.35, 0.62, 0), "#6f0d1d");
  for (const side of [-1, 1]) {
    const runner = new THREE.CatmullRomCurve3([[-1.15, 0.06], [0.7, 0.06], [1.15, 0.2], [1.25, 0.45], [1.05, 0.5]].map(([x, y]) => new THREE.Vector3(x, y, side * 0.42)));
    sleigh.add(new THREE.TubeGeometry(runner, 32, 0.035, 6, false), new THREE.Matrix4(), GOLD);
    for (const x of [-0.7, 0.1, 0.7]) limb(sleigh, [x, 0.06, side * 0.42], [x, 0.4, side * 0.4], 0.025, GOLD, 6);
  }
  blob(sleigh, [-0.62, 1.02, 0], [0.32, 0.4, 0.34], "#7b4a26");
  sleigh.add(new THREE.BoxGeometry(0.22, 0.2, 0.22), place(-0.5, 1.38, 0.12, { ry: 0.5 }), "#2b6cb0");
  sleigh.add(new THREE.BoxGeometry(0.18, 0.18, 0.18), place(-0.72, 1.36, -0.14, { ry: -0.3 }), GOLD);
  return sleigh;
}
const RED_C = new THREE.Color(RED), GOLD_C = new THREE.Color(GOLD);

function snowmanModel() {
  const snow = new ToyMesh(), flake = "#f4f7fb";
  blob(snow, [0, 0.42, 0], [0.45, 0.42, 0.45], flake, {}, [22, 16]);
  blob(snow, [0, 1.02, 0], [0.32, 0.31, 0.32], flake, {}, [20, 14]);
  blob(snow, [0, 1.47, 0], [0.22, 0.22, 0.22], flake, {}, [18, 12]);
  for (const side of [-1, 1]) {
    blob(snow, [0.19, 1.54, side * 0.07], [0.025, 0.025, 0.025], BLACK, {}, [8, 6]);
    limb(snow, [0, 1.12, side * 0.28], [0.06, 1.42, side * 0.68], 0.018, "#5b3b22", 6);
    limb(snow, [0.04, 1.32, side * 0.52], [0.02, 1.46, side * 0.56], 0.012, "#5b3b22", 6);
  }
  for (const [y, x] of [[1.1, 0.31], [0.96, 0.31], [0.6, 0.43], [0.4, 0.45]]) blob(snow, [x, y, 0], [0.03, 0.03, 0.03], BLACK, {}, [8, 6]);
  snow.add(new THREE.ConeGeometry(0.035, 0.24, 10), place(0.33, 1.48, 0, { rz: -Math.PI / 2 }), "#ef7d22");
  snow.add(new THREE.TorusGeometry(0.21, 0.06, 8, 24), place(0, 1.28, 0, { rx: Math.PI / 2 }), RED);
  snow.add(new THREE.BoxGeometry(0.08, 0.3, 0.12), place(0.14, 1.12, 0.17, { rz: 0.2 }), RED);
  snow.add(new THREE.CylinderGeometry(0.16, 0.17, 0.3, 18), place(0, 1.82, 0), BLACK);
  snow.add(new THREE.CylinderGeometry(0.27, 0.27, 0.03, 22), place(0, 1.67, 0), BLACK);
  snow.add(new THREE.CylinderGeometry(0.171, 0.171, 0.06, 18), place(0, 1.72, 0), DEEP);
  return snow;
}

function giftModel(color, ribbon) {
  const box = new ToyMesh(), lid = new ToyMesh();
  box.add(new THREE.BoxGeometry(0.5, 0.4, 0.5), place(0, 0.2, 0), color);
  box.add(new THREE.BoxGeometry(0.52, 0.41, 0.09), place(0, 0.2, 0), ribbon);
  box.add(new THREE.BoxGeometry(0.09, 0.41, 0.52), place(0, 0.2, 0), ribbon);
  lid.add(new THREE.BoxGeometry(0.55, 0.1, 0.55), place(0, 0.05, 0), color);
  lid.add(new THREE.BoxGeometry(0.57, 0.105, 0.1), place(0, 0.05, 0), ribbon);
  lid.add(new THREE.BoxGeometry(0.1, 0.105, 0.57), place(0, 0.05, 0), ribbon);
  for (const side of [-1, 1]) lid.add(new THREE.TorusGeometry(0.075, 0.025, 6, 14), place(side * 0.07, 0.15, 0, { rz: side * 0.6 }), ribbon);
  blob(lid, [0, 0.12, 0], [0.04, 0.035, 0.04], ribbon, {}, [8, 6]);
  return { box, lid };
}

// ----- placement -----

function surface(scene, x, z, near) {
  const y = scene.walkGround?.(x, z, near);
  return Number.isFinite(y) ? y : near;
}

/** Where everything goes, from the University Square viewpoint and the surveyed landmarks. */
export function christmasLayout(scene) {
  const lawns = campusLawns(scene.model || {}), square = lawns[0], frame = lawnFrame(scene.lawnEye, scene.centerOf?.("M"));
  if (!square || !frame || !scene.lawnEye) return null;
  const keep = [[scene.lawnEye.x, scene.lawnEye.z, 3], ...(scene.drone?.home ? [[scene.drone.home.x, scene.drone.home.z, 3.4]] : [])];
  const spot = (ahead, right, room) => {
    const p = clearSpot(scene, square, frame(ahead, right), keep);
    if (p) keep.push([p[0], p[1], room]);
    return p;
  };
  const height = scene.lawnHeight?.(square.type) ?? 0.34;
  const tree = spot(19, -9, 3.2), snowman = spot(7.5, -6.4, 1.4);
  const eye = [scene.lawnEye.x, scene.lawnEye.z];
  const facing = (p) => p && Math.atan2(-(eye[1] - p[1]), eye[0] - p[0]);
  const gifts = {};
  const sign = signFrame(scene.lawn);
  if (sign) {
    const [x, z] = sign.W.at(sign.a + 4.8, sign.o + 0.2);
    gifts.polyu = [x, surface(scene, x, z, 0.4), z];
  }
  if (scene.model?.origin && scene.localPoint) {
    const [ex, ez] = centroid(MAIN_ENTRANCE.square.map((p) => scene.localPoint(p)));
    gifts.entrance = [ex, surface(scene, ex, ez, 0.3), ez];
    const ring = HO_KWOK.square.map((p) => scene.localPoint(p)), planter = HO_KWOK.planter.map((p) => scene.localPoint(p));
    const trees = [...(scene.treeData || []).map((t) => [t.x, t.z]), ...(scene.extraTrees || []).map(([x, z]) => [x, z])];
    const [hx, hz] = centroid(ring);
    for (let r = 0, found = false; r < 14 && !found; r += 0.8) {
      for (let i = 0, n = r ? Math.ceil(r * 8) : 1; i < n && !found; i++) {
        const p = [hx + Math.cos((i / n) * Math.PI * 2) * r, hz + Math.sin((i / n) * Math.PI * 2) * r];
        if (inside(p, ring) && !inside(p, planter) && trees.every(([tx, tz]) => Math.hypot(tx - p[0], tz - p[1]) > 2.2)) {
          gifts.hokwok = [p[0], surface(scene, p[0], p[1], 0.3), p[1]];
          found = true;
        }
      }
    }
  }
  const garden = lawns[2];
  if (garden) {
    const [gx, gz] = clearSpot(scene, garden, centroid(garden.ring), []) || centroid(garden.ring);
    gifts.garden = [gx, scene.lawnHeight?.(garden.type) ?? 0.38, gz];
  }
  const tower = scene.index?.get?.("V");
  if (tower) {
    const towers = tower.volumes.filter((v) => v.h >= 40).map((v) => pointsOf(v.r[0]));
    const podiums = tower.volumes.filter((v) => v.h < 40).map((v) => ({ ring: pointsOf(v.r[0]), h: v.h }));
    podiums.sort((a, b) => Math.abs(b.ring.length) - Math.abs(a.ring.length));
    for (const podium of podiums) {
      const [cx, cz] = centroid(podium.ring);
      let best = null;
      for (let r = 0; r < 40 && !best; r += 1) {
        for (let i = 0, n = r ? Math.ceil(r * 6) : 1; i < n && !best; i++) {
          const p = [cx + Math.cos((i / n) * Math.PI * 2) * r, cz + Math.sin((i / n) * Math.PI * 2) * r];
          const edgeClear = podium.ring.every((a, k) => {
            const b = podium.ring[(k + 1) % podium.ring.length], dx = b[0] - a[0], dz = b[1] - a[1];
            const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
            return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t) > 2;
          });
          const clearOfTower = towers.every((ring) => !inside(p, ring) && ring.every(([x, z]) => Math.hypot(x - p[0], z - p[1]) > 3));
          if (inside(p, podium.ring) && edgeClear && clearOfTower) best = p;
        }
      }
      if (best) { gifts.roof = [best[0], surface(scene, best[0], best[1], podium.h + 0.1), best[1]]; break; }
    }
  }
  return {
    height,
    tree: tree && [tree[0], height, tree[1]],
    snowman: snowman && [snowman[0], height, snowman[1], facing(snowman)],
    gifts, path: flightPath(scene, frame)
  };
}

/** Tops of every mapped building and city block, as bounding boxes. */
function roofBoxes(model) {
  return [...(model?.buildings || []), ...(model?.city || [])].map((volume) => {
    const ring = pointsOf(volume.r?.[0] || []);
    if (!ring.length) return null;
    const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), h: volume.h || 0 };
  }).filter(Boolean);
}

/**
 * Santa's round, evenly spaced and closed: north up the length of University Square, out and round
 * Li Ka Shing Tower and back over the south end. Waypoints are (ahead, right) from the lawn viewpoint;
 * the height keeps 12 m over any roof within 14 m, so he swoops low over open lawn and climbs past towers.
 */
export function flightPath(scene, frame, count = 420) {
  const way = [[-40, 10], [20, 8], [60, 6], [95, 45], [130, 10], [110, -40], [60, -60], [0, -55], [-45, -25]]
    .map(([ahead, right]) => { const [x, z] = frame(ahead, right); return new THREE.Vector3(x, 0, z); });
  const points = new THREE.CatmullRomCurve3(way, true, "centripetal").getSpacedPoints(count).slice(0, count);
  const roofs = roofBoxes(scene.model), clearance = 14;
  const raw = points.map((p) => roofs.reduce((top, r) => (p.x > r.minX - clearance && p.x < r.maxX + clearance &&
    p.z > r.minZ - clearance && p.z < r.maxZ + clearance ? Math.max(top, r.h) : top), 0));
  const n = raw.length, at = (list, i) => list[((i % n) + n) % n];
  // Look ahead and behind so a climb starts early, then ease it. The look-ahead spans the easing
  // window, so the eased height never drops below a roof the sleigh is directly over.
  const peak = raw.map((_, i) => { let m = 0; for (let k = -20; k <= 20; k++) m = Math.max(m, at(raw, i + k)); return m; });
  points.forEach((p, i) => {
    let sum = 0;
    for (let k = -18; k <= 18; k++) sum += at(peak, i + k);
    p.y = Math.max(28, sum / 37 + 12);
  });
  return points;
}

const tmp = { v: new THREE.Vector3(), w: new THREE.Vector3(), o: new THREE.Vector3(), d: new THREE.Vector3(), m: new THREE.Matrix4(), c: new THREE.Color() };
export function createChristmas(scene) {
  const group = new THREE.Group();
  group.name = "campus-christmas";
  group.visible = false;
  const owned = [], own = (item) => { owned.push(item); return item; };
  const win = scene.canvas?.ownerDocument?.defaultView || globalThis;
  const storage = (() => { try { return win.localStorage; } catch { return null; } })();
  const sound = createToySound(win, () => campusSoundMuted(win, scene));
  let built = false, layout = null, parts = null, found = loadFound(storage), welcomed = false, celebrated = found.size === GIFTS.length, disposed = false;
  let hint = 0, flash = -Infinity;

  const english = () => (scene.canvas?.ownerDocument?.documentElement?.lang || "").startsWith("en");
  const say = (icon, zh, en) => scene.hooks?.onNote?.({ icon, zh, en });
  const refreshTreeShadow = () => { if (scene.renderer?.shadowMap) scene.renderer.shadowMap.needsUpdate = true; };

  function build() {
    built = true;
    layout = christmasLayout(scene);
    if (!layout) return;
    const paint = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.02 }));
    const satin = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.08 }));
    const shade = own(new THREE.MeshBasicMaterial({ map: own(shadowTexture()), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    const plane = own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
    const sparkle = own(sparkleTexture());
    const mesh = (toy, material = paint) => { const m = new THREE.Mesh(own(toy.geometry()), material); m.receiveShadow = true; return m; };
    const blobShadow = (parent, sx, sz, x = 0) => { const s = new THREE.Mesh(plane, shade); s.scale.set(sx, 1, sz); s.position.set(x, 0.008, 0); s.renderOrder = -1; parent.add(s); return s; };
    parts = { sparkle };

    if (layout.tree) {
      const { group:tree, lights, star } = createChristmasTree(own, () => { if (!disposed && group.visible) refreshTreeShadow(); });
      tree.position.set(...layout.tree);
      blobShadow(tree, 5.2, 5.2);
      const halo = glowSprite(sparkle, 0xffdb9c, 1.6, .72);
      halo.position.copy(star.position);
      tree.add(halo);
      group.add(tree);
      parts.tree = { group: tree, lights, star, halo, hitC: new THREE.Vector3(0, 3.2, 0), hitR: new THREE.Vector3(2.1, 3.3, 2.1) };
    }

    if (parts.tree) {
      parts.tree.orbit = createTreeOrbit(own);
      parts.tree.group.add(parts.tree.orbit.group);
    }

    if (layout.snowman) {
      const snowman = new THREE.Group();
      snowman.add(mesh(snowmanModel(), satin));
      snowman.position.set(layout.snowman[0], layout.snowman[1], layout.snowman[2]);
      snowman.rotation.y = layout.snowman[3];
      blobShadow(snowman, 1.3, 1.3);
      group.add(snowman);
      parts.snowman = { root: snowman, tilt: 0, hitC: new THREE.Vector3(0, 0.95, 0), hitR: new THREE.Vector3(0.5, 0.95, 0.5) };
    }

    // The team: sleigh with Santa aboard, two pairs of reindeer and Rudolph out in front,
    // drawn larger than life so they read against the sky from the lawn.
    const team = new THREE.Group(), rider = santaModel(own, () => !disposed);
    team.scale.setScalar(TEAM_SCALE);
    team.add(mesh(sleighModel(), satin));
    rider.root.position.set(-0.2, 0.62, 0);
    team.add(rider.root);
    const lantern = glowSprite(sparkle, 0xffe3a0, 2.2, 0.75);
    lantern.position.set(1.15, 1.3, 0);
    team.add(lantern);
    const deer = [], noseMaterial = own(new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff1a1a, emissiveIntensity: 1.6, roughness: 0.3 }));
    const reins = [];
    [[2.45, 0.48], [2.45, -0.48], [3.75, 0.48], [3.75, -0.48], [5.05, 0]].forEach(([x, z], i) => {
      const rudolph = i === 4, model = reindeerModel(rudolph), root = new THREE.Group(), body = mesh(model.body);
      root.position.set(x, 0, z);
      root.add(body);
      const legs = model.hips.map((hip) => {
        const pivot = new THREE.Group();
        pivot.position.set(...hip);
        pivot.add(mesh(model.leg));
        root.add(pivot);
        return pivot;
      });
      if (rudolph) {
        const nose = new THREE.Mesh(own(new THREE.SphereGeometry(0.045, 12, 8)), noseMaterial);
        nose.position.set(...model.nose);
        const glow = glowSprite(sparkle, 0xff4a3a, 0.7, 0.9);
        glow.position.set(...model.nose);
        root.add(nose, glow);
      }
      team.add(root);
      deer.push({ root, body, legs, phase: i * 0.8 });
      reins.push(new THREE.Vector3(1.05, 0.95, z * 0.6), new THREE.Vector3(x + 0.3, 0.92, z));
    });
    team.add(new THREE.LineSegments(own(new THREE.BufferGeometry().setFromPoints(reins)), own(new THREE.LineBasicMaterial({ color: 0x5b2a17 }))));
    group.add(team);
    const trail = new Burst(group, sparkle, 520, { size: 0.9, additive: true });
    const confetti = new Burst(group, sparkle, 700, { size: 0.32, additive: true });
    const path = layout.path, step = path.length > 1 ? path[0].distanceTo(path[1]) : 1;
    parts.team = { root: team, rider, deer, lantern, trail, path, step, travelled: Math.random() * step * path.length, greeted: 0, wave: 0, waveAt: 0 };
    parts.confetti = confetti;

    parts.gifts = [];
    for (const def of GIFTS) {
      const at = layout.gifts[def.id];
      if (!at) continue;
      const model = giftModel(def.color, def.ribbon), root = new THREE.Group(), lid = new THREE.Group();
      root.position.set(...at);
      root.rotation.y = Math.random() * Math.PI;
      const box = mesh(model.box, satin);
      lid.position.y = 0.4;
      lid.add(mesh(model.lid, satin));
      const twinkle = glowSprite(sparkle, 0xfff0b8, 0.9, 0.85);
      twinkle.position.y = 0.95;
      root.add(box, lid, twinkle);
      blobShadow(root, 0.9, 0.9);
      root.visible = !found.has(def.id);
      group.add(root);
      parts.gifts.push({ def, root, box, lid, twinkle, opening: 0, baseY: at[1], spin: Math.random() * 6 });
    }

    // Speech bubble, reused for every line Santa (or the snowman) says.
    const bubble = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, toneMapped: false }));
    bubble.visible = false;
    bubble.renderOrder = 10;
    group.add(bubble);
    parts.bubble = { sprite: bubble, until: 0, anchor: null, height: 0.55, map: null };
    scene.scene?.add(group);
  }

  function speak(anchor, lines, { height = 0.3 + 0.2 * lines.length, ms = 5200, sky = false } = {}) {
    const b = parts?.bubble;
    if (!b) return;
    b.map?.dispose();
    const { map, aspect } = bubbleTexture(lines);
    b.map = map;
    b.sprite.material.map = map;
    b.sprite.material.needsUpdate = true;
    b.sprite.scale.set(height * aspect, height, 1);
    b.anchor = anchor;
    b.height = height;
    b.aspect = aspect;
    b.sky = sky;
    b.lines = lines.length;
    b.until = performance.now() + ms;
    b.sprite.visible = true;
  }

  function wish(def) { return english() ? def.wish[1] : def.wish[0]; }

  function find(def) {
    if (found.has(def.id)) return;
    found.add(def.id);
    saveFound(storage, found);
    sound.chime();
    say("🎁", `找到礼物 ${found.size}/${GIFTS.length}：${def.wish[0]}`, `Gift ${found.size}/${GIFTS.length}: ${def.wish[1]}`);
    if (found.size === GIFTS.length && !celebrated) {
      celebrated = true;
      setTimeout(celebrate, 1400);
    }
  }

  function celebrate() {
    if (!parts || disposed) return;
    const [x, z] = scene.centerOf("M"), top = (scene.index?.get?.("M")?.height || 84) + 18;
    for (let i = 0; i < 4; i++) {
      setTimeout(() => {
        if (disposed || !group.visible) return;
        parts.confetti.emit(tmp.v.set(x + (Math.random() - 0.5) * 50, top + Math.random() * 20, z + (Math.random() - 0.5) * 50), 160,
          { speed: 16, up: 2, gravity: 3, life: 2.4, colors: ["#ffd27a", "#ff6b6b", "#7bd3ff", "#b5ff8a", "#ffffff"] });
        sound.boom();
        scene.requestRender?.();
      }, i * 650);
    }
    sound.jingle();
    say("🎄", `你找齐了全部 ${GIFTS.length} 份圣诞礼物！理大祝你圣诞快乐、期末顺利！`, `You found all ${GIFTS.length} gifts! Merry Christmas and good luck with finals!`);
  }

  function nextHint() {
    const missing = GIFTS.filter((g) => !found.has(g.id));
    if (!missing.length) return english() ? ["Ho ho ho! You found every gift.", "Merry Christmas!"] : ["Ho ho ho！礼物全被你找到啦", "圣诞快乐！"];
    const g = missing[hint++ % missing.length];
    return english() ? [`Ho ho ho! ${missing.length} gifts left.`, `Try ${g.where[1]}.`] : [`Ho ho ho！还有 ${missing.length} 份礼物`, `去${g.where[0]}找找？`];
  }

  /** Nearest tappable festive thing under the ray. */
  function hit(ray) {
    if (!parts || !group.visible) return null;
    const flying = !!scene.droneView, far = flying ? 70 : 32;
    let best = null;
    const test = (object, c, r, kind, extra = {}) => {
      if (!object?.visible) return;
      object.updateWorldMatrix(true, false);
      tmp.m.copy(object.matrixWorld).invert();
      const o = tmp.o.copy(ray.origin).applyMatrix4(tmp.m), d = tmp.d.copy(ray.direction).transformDirection(tmp.m);
      const ox = (o.x - c.x) / r.x, oy = (o.y - c.y) / r.y, oz = (o.z - c.z) / r.z, dx = d.x / r.x, dy = d.y / r.y, dz = d.z / r.z;
      const a = dx * dx + dy * dy + dz * dz, b = 2 * (ox * dx + oy * dy + oz * dz), k = ox * ox + oy * oy + oz * oz - 1, disc = b * b - 4 * a * k;
      if (disc < 0) return;
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t < 0) return;
      const point = object.localToWorld(o.clone().addScaledVector(d, t)), distance = point.distanceTo(ray.origin);
      if (distance > (extra.range || far)) return;
      if (!best || distance < best.distance) best = { owner: api, kind, point, distance, cursor: "pointer", stroke: false, ...extra };
    };
    if (parts.tree) test(parts.tree.group, parts.tree.hitC, parts.tree.hitR, "tree");
    if (parts.snowman) test(parts.snowman.root, parts.snowman.hitC, parts.snowman.hitR, "snowman");
    const { rider } = parts.team;
    test(rider.root, rider.hitC, rider.hitR, "team", { range: 320 });
    test(parts.team.root, tmp.w.set(2.3, 1, 0).clone(), new THREE.Vector3(3.8, 1.3, 1.3), "team", { range: 320 });
    for (const gift of parts.gifts) {
      if (!gift.root.visible || gift.opening) continue;
      test(gift.root, tmp.w.set(0, 0.3, 0).clone(), new THREE.Vector3(0.45, 0.45, 0.45), "gift", { gift, range: 200, reach: flying ? 15 : 7.5 });
    }
    return best;
  }

  function tap(target, now = performance.now()) {
    if (!parts) return false;
    sound.prime();
    const en = english();
    if (target.kind === "gift") {
      const gift = target.gift;
      if (target.distance > target.reach) {
        say("🎁", gift.def.drone && !scene.droneView ? "这份礼物要用无人机才拿得到" : "再走近一点就能打开这份礼物", gift.def.drone && !scene.droneView ? "This gift needs the drone" : "Get a little closer to open this gift");
        return true;
      }
      gift.opening = now;
      parts.confetti.emit(tmp.v.copy(gift.root.position).setY(gift.root.position.y + 0.5), 90,
        { speed: 3.2, up: 2.6, gravity: 5, life: 1.6, colors: [gift.def.color, gift.def.ribbon, "#ffffff", "#ffd27a"] });
      find(gift.def);
      return true;
    }
    if (target.kind === "tree") {
      flash = now;
      sound.chime();
      speak(parts.tree.group, en ? ["Merry Christmas from PolyU!"] : ["理大祝你圣诞快乐！"], { height: 1.1 });
      return true;
    }
    if (target.kind === "snowman") {
      parts.snowman.tilt = now;
      speak(parts.snowman.root, en ? ["Snow in Hong Kong?", "Quick, take a photo with me!"] : ["香港难得下雪！", "快和我合个影～"]);
      return true;
    }
    if (target.kind === "team") {
      parts.team.wave = now;
      const lines = welcomedLines() || nextHint();
      speak(parts.team.root, scene.droneView && !found.has("sleigh") ? [...lines, en ? "Catch me with the drone!" : "用无人机追上我还有礼物！"] : lines, { sky: true });
      sound.jingle();
      return true;
    }
    return false;
  }

  let firstGreeting = true;
  function welcomedLines() {
    if (!firstGreeting) return null;
    firstGreeting = false;
    return english() ? ["Ho ho ho! Merry Christmas!", `${GIFTS.length - found.size} gifts are hidden on campus.`, "Tap me again for a hint."]
      : ["Ho ho ho！圣诞快乐！", `校园里还藏着 ${GIFTS.length - found.size} 份礼物`, "再点我一下给你提示"];
  }

  function collide(view) {
    if (!parts || !group.visible || !view?.eye || scene.droneView) return;
    const push = (x, z, r) => {
      const dx = view.eye.x - x, dz = view.eye.z - z, d = Math.hypot(dx, dz);
      if (d < r && d > 1e-6) { view.eye.x = x + (dx / d) * r; view.eye.z = z + (dz / d) * r; }
    };
    if (parts.tree) push(parts.tree.group.position.x, parts.tree.group.position.z, 1.9);
    if (parts.snowman) push(parts.snowman.root.position.x, parts.snowman.root.position.z, 0.75);
  }

  /** Point `distance` metres round the loop. */
  function along(team, distance, out) {
    const { path, step } = team, n = path.length, k = distance / step, i = Math.floor(k);
    return out.copy(path[((i % n) + n) % n]).lerp(path[(((i + 1) % n) + n) % n], k - i);
  }

  function step(dt, now) {
    const active = scene.season === "winter" && !!(scene.walkView || scene.droneView);
    if (active && !built) build();
    if (!parts) return { alive: false, busy: false };
    if (group.visible !== active) {
      group.visible = active;
      if (parts.tree) refreshTreeShadow();
      if (!active) { sound.level("sleigh", 0); parts.bubble.sprite.visible = false; }
    }
    if (!active) return { alive: false, busy: false };
    if (!welcomed) {
      welcomed = true;
      say("🎄", found.size === GIFTS.length ? "圣诞快乐！抬头看看，圣诞老人正在天上飞" : `抬头看！圣诞老人在天上飞。点他拿提示，校园里藏着 ${GIFTS.length} 份礼物`,
        found.size === GIFTS.length ? "Merry Christmas! Look up: Santa is flying overhead" : `Look up! Santa is flying overhead. Tap him for hints to ${GIFTS.length} hidden gifts`);
    }
    const t = now / 1000, flying = !!scene.droneView, reduced = !!scene.reduced, camera = scene.camera;
    let busy = false;

    // A touch sends a single swell from the lower boughs to the crown.
    if (parts.tree) {
      const { lights, star, halo, orbit } = parts.tree;
      const age = now - flash;
      const wave = age >= 0 && age < 2350 ? age / 2350 : -2;
      orbit.update(t,scene.night,reduced,wave);
      for (let i=0;i<lights.count;i++) {
        const u=i/Math.max(1,lights.count-1);
        const shimmer = reduced ? 1 : .91+.09*Math.sin(t*1.37+i*2.17);
        const pulse = wave >= 0 ? reduced ? .14 : .6*Math.exp(-65*(u-wave)**2) : 0;
        lights.setColorAt(i,tmp.c.copy(LIGHTS[i % LIGHTS.length]).multiplyScalar(shimmer+pulse));
      }
      lights.instanceColor.needsUpdate = true;
      star.rotation.y = reduced ? .23 : .23+.16*Math.sin(t*.23);
      star.material.emissiveIntensity = (scene.night ? .76 : .34) + (wave > .72 ? .36*Math.sin(Math.PI*(wave-.72)/.28) : 0);
      halo.material.opacity = (scene.night ? .53 : .24) + (wave > .72 ? .12*Math.sin(Math.PI*(wave-.72)/.28) : 0);
      halo.scale.setScalar(scene.night ? 1.58 : 1.09);
      if (wave >= 0) busy = true;
    }

    if (parts.snowman) {
      const k = now - parts.snowman.tilt < 1600 ? Math.sin(((now - parts.snowman.tilt) / 1600) * Math.PI * 3) * 0.12 : 0;
      parts.snowman.root.rotation.z = k;
    }

    // The team flies its round: low along the square, up and round the tower.
    const team = parts.team;
    team.travelled += dt * (reduced ? 4 : 9);
    const here = along(team, team.travelled, tmp.v), ahead = along(team, team.travelled + 4, tmp.w);
    const heading = Math.atan2(-(ahead.z - here.z), ahead.x - here.x);
    const climb = Math.atan2(ahead.y - here.y, Math.hypot(ahead.x - here.x, ahead.z - here.z));
    const later = along(team, team.travelled + 14, tmp.o);
    const turn = Math.atan2(-(later.z - ahead.z), later.x - ahead.x) - heading;
    const bank = clamp(-Math.atan2(Math.sin(turn), Math.cos(turn)) * 1.4, -0.4, 0.4);
    team.root.position.copy(here);
    if (!reduced) team.root.position.y += Math.sin(t * 1.6) * 0.5;
    team.root.rotation.set(bank, heading, clamp(climb, -0.35, 0.35), "YZX");
    if (!reduced) team.trail.emit(team.root.localToWorld(tmp.w.set(-1.2, 0.15, 0)), 3, { speed: 0.5, up: -0.2, gravity: 0.35, life: 2.2, colors: ["#ffe9b0", "#ffffff", "#ffd27a"] });
    team.lantern.material.opacity = scene.night ? 0.95 : 0.45;
    // Lift the rider in moonlight without a dynamic light over the whole campus.
    if (scene.night) team.rider.root.material.color.setRGB(2.45, 2.28, 2.12);
    else team.rider.root.material.color.setScalar(1);
    // Santa waves now and then, and whenever he is greeted.
    if (!reduced && now > team.waveAt) { team.waveAt = now + 6500 + Math.random() * 4000; team.wave = now; }
    greet(team.rider, now - team.wave, reduced);
    const d = camera ? camera.position.distanceTo(team.root.localToWorld(tmp.w.set(2.3, 1, 0))) : Infinity;
    // Ambient bells only aloft, where the drone's speaker switch is on screen.
    sound.level("sleigh", flying ? clamp(1 - d / 120, 0, 1) ** 1.5 : 0);
    if (flying && d < 30 && now - team.greeted > 25000) {
      team.greeted = now;
      team.wave = now;
      if (!found.has("sleigh")) {
        speak(team.root, english() ? ["Ho ho ho! You caught me!", "Here's a gift for you."] : ["Ho ho ho！被你追上啦", "这份礼物送给你"], { sky: true });
        parts.confetti.emit(team.root.localToWorld(tmp.w.set(0, 2, 0)), 120, { speed: 5, up: 2, gravity: 3, life: 2, colors: [RED, GOLD, "#ffffff"] });
        find(GIFTS.find((g) => g.id === "sleigh"));
      } else speak(team.root, english() ? ["Ho ho ho! Merry Christmas!"] : ["Ho ho ho！圣诞快乐！"], { sky: true });
      sound.jingle();
    }
    for (const deer of team.deer) {
      const gallop = reduced ? 0 : Math.sin(t * 9 + deer.phase);
      deer.legs.forEach((leg, i) => { leg.rotation.z = (i < 2 ? 1 : -1) * gallop * 0.55; });
      deer.body.position.y = Math.abs(gallop) * 0.08;
    }
    if (team.trail.step(dt)) busy = true;

    // Gifts bob and twinkle; an opened one pops its lid and is gone.
    for (const gift of parts.gifts) {
      if (!gift.root.visible) continue;
      if (gift.opening) {
        const k = (now - gift.opening) / 1300;
        busy = true;
        gift.lid.position.set(0, 0.4 + k * 1.6 - k * k * 0.9, 0);
        gift.lid.rotation.set(k * 4, 0, k * 6);
        gift.box.scale.setScalar(Math.max(0.01, 1 - Math.max(0, k - 0.55) * 2.2));
        gift.twinkle.material.opacity = Math.max(0, 1 - k * 1.5);
        if (k >= 1) gift.root.visible = false;
        continue;
      }
      if (!reduced) {
        gift.root.position.y = gift.baseY + Math.sin(t * 2 + gift.spin) * 0.03;
        gift.root.rotation.y += dt * 0.35;
      }
      gift.twinkle.material.opacity = (scene.night ? 1 : 0.7) * (0.55 + 0.45 * Math.sin(t * 3.2 + gift.spin));
    }
    if (parts.confetti.step(dt)) busy = true;

    // The bubble floats over whoever is speaking.
    const b = parts.bubble;
    if (b.sprite.visible) {
      const left = b.until - now;
      if (left <= 0) b.sprite.visible = false;
      else {
        const anchor = b.anchor, top = anchor === team.root ? 2.4 : anchor === parts.tree?.group ? TREE_TOP + 1.4 : 2.45;
        b.sprite.position.copy(anchor.localToWorld(tmp.v.set(0, top, 0)));
        // In the sky the bubble keeps a readable size however far off the sleigh is.
        const height = b.sky && camera ? clamp(camera.position.distanceTo(b.sprite.position) * 0.05 * b.lines, 1.2, 30) : b.height;
        b.sprite.scale.set(height * b.aspect, height, 1);
        b.sprite.position.y += height * 0.5;
        b.sprite.material.opacity = Math.min(1, left / 400);
      }
    }
    return { alive: true, busy };
  }

  const api = {
    group,
    hit, tap, step, collide,
    get found() { return new Set(found); },
    status() {
      const active = !!parts && group.visible;
      return { active, found: found.size, total: GIFTS.length };
    },
    setActive(value) { sound.setActive(value); },
    dispose() {
      disposed = true;
      sound.dispose();
      group.removeFromParent();
      if (parts?.tree && group.visible) refreshTreeShadow();
      parts?.bubble.map?.dispose();
      parts?.bubble.sprite.material.dispose();
      for (const item of owned) item.dispose?.();
      group.traverse((object) => { if (object.isSprite || object.isPoints || object.isLineSegments) object.material?.dispose?.(); });
    }
  };
  return api;
}
