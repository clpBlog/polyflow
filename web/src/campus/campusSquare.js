// University Square (大學廣場), the lawn between Li Ka Shing Tower, the Pao Yue-kong Library and
// the EF wing, as photographed from the square:
//  - the library's west front: tall brick piers with narrow window slots, a glass top floor
//    sloping back, a covered void on round columns at its north end, the entrance under a white
//    fascia (大學圖書館 UNIVERSITY LIBRARY) with the red emblem above, the University Gallery
//    further south, and broad steps along the front;
//  - the POLYU letters: red faces and white returns on a white plinth (emblems and the
//    university's name, a red end), on a two-step stone platform along the lawn's north edge;
//  - the lawn itself: a stone kerb and a border of grey pebbles, two big rain trees each in a ring
//    of timber seating with a timber drum beside it, a curved white bench with a timber seat, and an
//    inscribed boulder;
//  - round it, pale granite paving set with dark grey triangles, the red clock post at the lawn's
//    corner, and white fabric canopies peaked over the covered walk along its west side (the clock
//    and the walk placed on OpenStreetMap).
import * as THREE from "three";
import { Mesher, addCap, addEmblem, beam, block, ccw, centroid, column, edge, face, inside, level, mergeMeshers, offsetRing, pointsOf, prism, shelf, solid, wall } from "./campusGeometry.js";

/** Material slots of the library geometry, in group order. */
export const LIBRARY_PARTS = ["brick", "slot", "glass", "white", "roof", "concrete", "fascia", "gallery", "emblem", "skylight", "stone", "frame", "shade", "riser", "green", "lamp", "inner", "column",
  "streetBrick", "readingGlass", "downlight", "hedge", "roofSign", "metal", "visitor"];
const [BRICK, SLOT, GLASS, WHITE, ROOF, CONCRETE, FASCIA, GALLERY, EMBLEM, SKYLIGHT, STONE, FRAME, SHADE, RISER, GREEN, LAMP, INNER, POST,
  STREET_BRICK, READING_GLASS, DOWNLIGHT, HEDGE, ROOF_SIGN, METAL, VISITOR] = LIBRARY_PARTS.keys();
/** Material slots of the square's furniture, in group order. */
export const SQUARE_PARTS = ["stone", "white", "red", "plinth", "gravel", "timber", "dark", "membrane", "paving"];
const SQ = Object.fromEntries(SQUARE_PARTS.map((part, i) => [part, i]));

const GF = 5.4, PIERS = 16.6, SLOT_W = 0.55, SLOT_D = 0.36, VOID_D = 7, TERRACE = 1.13;
const STREET_BOND = { masonry: "brick", cell: 0.23, floor: 0.076, cols: 40, rows: 60, resolution: 1024, joint: "#a99684",
  tones: [[148, 102, 85], [160, 108, 86], [175, 117, 90], [184, 128, 100], [195, 145, 116], [172, 115, 93]] };
const STREET_TILE = { tileW: STREET_BOND.cell * STREET_BOND.cols, tileH: STREET_BOND.floor * STREET_BOND.rows };
const pointAt = ([x, z], y) => [x, y, z];

/** The burgundy hedge on the balcony. A cutout sprig is repeated at different angles and heights. */
function hedgeSprig(drawCanvas) {
  const [canvas, c] = drawCanvas(256, 192);
  let seed = 234;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const leaves = ["#38282a", "#462c31", "#572e36", "#673741", "#853c45", "#9f5143", "#535035"];
  for (let i = 0; i < 32; i++) {
    const x = 15 + random() * 226, y = 14 + Math.abs(x - 128) * 0.42 + random() * 72;
    c.strokeStyle = "#452c2c";
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(128, 192);
    c.lineTo(x, y);
    c.stroke();
    for (let j = 0; j < 16; j++) {
      const f = j / 15, side = j % 2 ? -1 : 1;
      c.fillStyle = leaves[Math.floor(random() * (f > 0.8 ? 7 : 5))];
      c.beginPath();
      c.ellipse(128 + (x - 128) * f + side * (4 + random() * 9), 188 + (y - 188) * f,
        5 + random() * 4, 9 + random() * 7, side * (0.4 + random()), 0, 2 * Math.PI);
      c.fill();
    }
  }
  return canvas;
}

// A cut vinyl figure on one pane beside University Gallery. Draw its silhouette
// in the proportions of the photographed sticker. The three eye poses share
// one atlas so the wink never needs a canvas upload while walking.
function galleryVisitor(drawCanvas) {
  const w = 324, h = 720, [canvas, c] = drawCanvas(w * 3, h);
  const path = (d, paint, line = 0) => {
    const shape = new Path2D(d);
    if (line) {
      c.lineWidth = line;
      c.strokeStyle = paint;
      c.stroke(shape);
    } else {
      c.fillStyle = paint;
      c.fill(shape);
    }
  };
  const shade = (coords, ...colors) => {
    const g = coords.length === 4 ? c.createLinearGradient(...coords) : c.createRadialGradient(...coords);
    colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col));
    return g;
  };
  const oval = (x, y, rx, ry, paint) => {
    c.fillStyle = paint;
    c.beginPath();
    c.ellipse(x, y, rx, ry, -0.18, 0, Math.PI * 2);
    c.fill();
  };
  c.save();
  c.scale(w / 612, h / 1360);
  c.translate(-330, -196);
  c.lineJoin = c.lineCap = "round";
  const body = "M483 1112 Q402 1040 383 914 Q305 807 425 699 C476 613 578 520 500 405 Q479 374 495 351 Q480 309 506 290 C594 183 703 238 735 320 C782 454 847 546 872 680 C934 860 951 986 835 1116 Q713 1214 483 1112Z";
  const farLeg = "M483 1098 C483 1233 569 1323 585 1363 Q590 1373 578 1376 L452 1416 Q418 1428 431 1462 Q440 1471 468 1466 Q483 1474 654 1438 C679 1431 670 1401 643 1391 Q625 1384 630 1350 Q640 1209 663 1130Z";
  const nearLeg = "M658 1130 Q683 1245 762 1382 Q776 1405 755 1417 L684 1463 Q655 1481 669 1512 L684 1515 Q694 1530 728 1518 Q768 1532 798 1505 L839 1465 Q853 1432 820 1416 Q805 1409 812 1372 Q825 1297 835 1104Z";
  for (const d of [body, farLeg, nearLeg]) path(d, "#fff8ec", 13);
  path(farLeg, shade([608, 1110, 558, 1465], "#8f4028", "#c87742", "#974838", "#36272a"));
  path(nearLeg, shade([770, 1092, 727, 1520], "#df9957", "#d58b51", "#9b5739", "#442d29"));
  path("M684 1510 Q687 1493 699 1480 M727 1514 L736 1485 M464 1465 L472 1442", "#311f20aa", 7);
  path(body, shade([656, 338, 66, 651, 600, 646], "#ffe598", "#f4c576", "#e7ab60", "#c77c41", "#a65335"));
  c.save();
  c.clip(new Path2D(body));
  oval(524, 439, 165, 205, shade([505, 439, 0, 518, 422, 164], "#b65a31a1", "#c16a3800"));
  oval(525, 790, 257, 296, shade([498, 765, 114, 537, 793, 225], "#ffebbf", "#f5cd95", "#e4ad7800"));
  c.restore();
  // A soft underarm shadow, then the forearms and the two small dark hands.
  c.save();
  c.shadowColor = "#69271295";
  c.shadowBlur = 12;
  c.shadowOffsetY = 6;
  path("M686 596 Q676 681 691 724 Q594 736 493 832 L515 907 C737 898 833 811 793 660 Q787 621 745 582Z",
    shade([726, 601, 712, 892], "#ebae6a00", "#efbc76", "#d58a4a"));
  c.restore();
  path("M686 625 Q678 681 691 721", shade([682, 624, 691, 721], "#b16b2900", "#873e23"), 5);
  path("M394 915 C349 895 339 795 392 780 Q417 773 399 809 Q385 823 402 832 Q412 844 401 860 Q410 874 398 895Z",
    shade([350, 809, 402, 826], "#a6663c", "#683e29", "#3d2723"));
  path("M550 811 Q488 768 478 796 Q471 811 505 821 Q494 835 453 841 C431 846 436 875 460 870 C432 882 442 907 468 902 C449 925 477 942 538 907 L596 886Z",
    shade([446, 879, 556, 849], "#462822", "#774128", "#b66c3e", "#e6a76200"));
  path("M455 870 L484 862 M461 903 L490 893 M373 847 L398 858 M377 884 L396 892", "#301f1b80", 5);
  oval(502, 324, 7, 20, "#392a29");
  path("M496 375 Q517 374 556 378", "#5c352a", 5);
  c.restore();
  for (let i = 1; i < 3; i++) c.drawImage(canvas, 0, 0, w, h, i * w, 0, w, h);
  for (let i = 0; i < 3; i++) {
    c.save();
    c.translate(i * w, 0);
    c.scale(w / 612, h / 1360);
    c.translate(-330, -196);
    if (i === 2) {
      path("M561 319 Q587 295 618 318", "#4a3028", 8);
    } else {
      c.translate(590, 311);
      c.scale(1, i ? 0.49 : 1);
      oval(0, 0, 34, 35, shade([9, -12, 2, 0, 0, 36], "#f4f5bc", "#bfcd82", "#718862"));
      oval(9, 5, 17, 20, "#262324");
      oval(15, -3, 4, 4, "#fffbee");
    }
    c.restore();
  }
  return canvas;
}

// Play once when approaching the pane on foot. Walking away rearms it.
export function galleryWink(geometry, map) {
  const pane = geometry.userData.visitor;
  if (!pane || !map) return null;
  let start = null;
  return (view, now) => {
    if (!view) {
      if (start === null) return false;
      start = null;
    } else {
      const dx = pane.x - view.eye.x, dz = pane.z - view.eye.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 5) start = null;
      else if (start === null && distance < 3.5 && dx * pane.nx + dz * pane.nz < 0
        && dx * Math.sin(view.yaw) - dz * Math.cos(view.yaw) > distance * 0.88) start = now;
    }
    const t = start === null ? Infinity : now - start;
    const frame = t < 160 || t >= 500 ? 0 : t < 225 || t >= 435 ? 1 : 2;
    const changed = map.offset.x !== frame / 3;
    map.offset.x = frame / 3;
    return changed || t < 500;
  };
}

export function createLibraryStreetMaterials(scene, { painted, lit, drawCanvas, drawEmblem, paintMasonry }) {
  const { colorCanvas, roughCanvas } = paintMasonry(STREET_BOND, 379);
  // Uneven firing and weathering remain visible after the fine mortar joints mip away.
  const brick = colorCanvas.getContext("2d");
  for (const [x, y, r, tone] of [[110, 96, 90, "#61414355"], [283, 155, 94, "#e7af7666"], [414, 87, 83, "#c5b0b064"]]) {
    const wash = brick.createRadialGradient(x, y, 0, x, y, r);
    wash.addColorStop(0, tone);
    wash.addColorStop(1, "transparent");
    brick.fillStyle = wash;
    brick.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  const surface = scene.texture(roughCanvas, false);
  const [sign, c] = drawCanvas(1024, 176);
  c.fillStyle = "#e2e4e2";
  c.fillRect(0, 0, 1024, 176);
  drawEmblem(c, 110, 88, 138);
  c.fillStyle = "#272833";
  c.font = "bold 66px 'Helvetica Neue', Arial, sans-serif";
  c.fillText("THE HONG KONG", 212, 81);
  c.fillText("POLYTECHNIC UNIVERSITY", 212, 144, 782);
  const streetBrick = painted(colorCanvas, { roughness: 1, roughnessMap: surface, bumpMap: surface, bumpScale: 0.005 });
  streetBrick.defines.CAMPUS_CLAY = 1;
  const visitor = scene.texture(galleryVisitor(drawCanvas), true);
  visitor.repeat.x = 1 / 3;
  return {
    visitor: scene.material({ map: visitor, alphaTest: 0.45, roughness: 0.42,
      emissive: 0xfff4e1, emissiveMap: visitor, emissiveIntensity: 0.52 }),
    metal: scene.details.tower.metal,
    streetBrick,
    readingGlass: scene.physical({ color: 0x8ccada, transparent: true, opacity: 0.52, depthWrite: false,
      roughness: 0.14, ior: 1.54, side: THREE.DoubleSide, forceSinglePass: true }, 1.15),
    downlight: scene.material({ color: 0xfffdf3, emissive: 0xfff2ce, emissiveIntensity: 3.2 }),
    hedge: painted(hedgeSprig(drawCanvas), { side: THREE.DoubleSide, alphaTest: 0.5, roughness: 0.92 }),
    roofSign: lit(painted(sign))
  };
}

/**
 * The library's west front faces the lawn: the long edges whose outward normals point at it,
 * north first (the void edge, then the gallery edge), with the entrance notch between them.
 */
export function libraryFront(ring, lawn) {
  const n = ring.length, edges = ring.map((p, i) => edge(p, ring[(i + 1) % n]));
  if (!lawn) return null;
  const [lx, lz] = centroid(lawn);
  const fronts = edges.map((e, i) => {
    const [mx, mz] = e.at(e.length / 2), d = Math.hypot(lx - mx, lz - mz) || 1;
    return { i, facing: ((lx - mx) * e.nx + (lz - mz) * e.nz) / d, z: mz };
  }).filter(({ i, facing }) => facing > 0.5 && edges[i].length > 15).sort((a, b) => a.z - b.z);
  if (fronts.length < 2 || (fronts[1].i - fronts[0].i + n) % n > 5) return null;
  const voidEdge = fronts[0].i, galleryEdge = fronts[1].i;
  return { edges, voidEdge, galleryEdge, notch: [(voidEdge + 1) % n, (voidEdge + 2) % n, (voidEdge + 3) % n].slice(0, (galleryEdge - voidEdge - 1 + n) % n) };
}

/** The 57 m street elevation, its short return and the three edges recessed beside the station stair. */
function libraryStreet(edges) {
  const long = edges.findIndex(e => e.length > 35 && e.nx > 0.3 && e.nz > 0.7);
  if (long < 0 || edges.length < 6) return null;
  const [end, left, back, right] = [1, 2, 3, 4].map(k => (long + k) % edges.length);
  if (edges[end].nx < 0.8 || edges[back].nx < 0.8) return null;
  return { long, end, recess: [left, back, right] };
}

/** Join parallel offsets of both facades at the same mitre, including the interior glass and soffits. */
function cornerRuns(front, side) {
  const mitre = (front.ux * side.nx + front.uz * side.nz) / (1 + front.nx * side.nx + front.nz * side.nz);
  return [
    o => edge(front.at(0, o), front.at(front.length + o * mitre, o)),
    o => edge(side.at(-o * mitre, o), side.at(side.length, o))
  ];
}

function room(parts, run, depth, floor, ceiling, soffit, lampRows, isEnd) {
  const front = run(0), back = run(-depth);
  const corners = [front.at(0), front.at(front.length), back.at(back.length), back.at(0)];
  level(parts[SHADE], corners, floor);
  level(parts[soffit], corners, ceiling, true);
  wall(parts[SLOT], corners[3], corners[2], floor, ceiling, [0, back.length / 25.6], [0, 0.25]);
  const [p, q] = isEnd ? [corners[1], corners[2]] : [corners[3], corners[0]];
  wall(parts[SLOT], p, q, floor, ceiling);
  wall(parts[SLOT], q, p, floor, ceiling);
  // A shallow lens on each fixture catches the grazing views from the pavement.
  for (const d of lampRows) {
    const row = run(-d);
    for (let a = 0.9; a < row.length - 0.35; a += 2.05) {
      const centre = pointAt(row.at(a), ceiling - 0.075);
      const rim = Array.from({ length: 8 }, (_, k) => pointAt(row.at(a + Math.cos(k * Math.PI / 4) * 0.13,
        Math.sin(k * Math.PI / 4) * 0.13), ceiling));
      for (let i = 0; i < 8; i++) parts[DOWNLIGHT].triangle(centre, rim[i], rim[(i + 1) % 8]);
    }
  }
}

/** The brick planter wraps around the corner, with two bands of recessed glazing behind it. */
function streetTerrace(parts, front, side) {
  cornerRuns(front, side).forEach((run, i) => {
    const curb = run(0.08), back = run(-1.25), lo = 1.17, hi = 3.06;
    const rim = [curb.at(0), curb.at(curb.length), back.at(back.length), back.at(0)];
    wall(parts[STREET_BRICK], rim[0], rim[1], lo, hi, [0, curb.length / STREET_TILE.tileW], [0, (hi - lo) / STREET_TILE.tileH]);
    level(parts[SHADE], rim, lo, true);
    level(parts[SHADE], rim, hi);
    const [a, b] = i ? [rim[1], rim[2]] : [rim[3], rim[0]];
    wall(parts[STREET_BRICK], a, b, lo, hi, [0, 1.33 / STREET_TILE.tileW], [0, (hi - lo) / STREET_TILE.tileH]);
    const bushes = run(-0.42);
    for (let s = 0.38; s < bushes.length; s += 0.43) {
      const height = 0.76 + 0.1 * Math.sin(7 * s) + 0.06 * Math.sin(2.1 * s);
      for (const turn of [0, Math.PI / 3, -Math.PI / 3]) {
        const angle = turn + 0.18 * Math.sin(s * 3);
        const branch = k => bushes.at(s + Math.cos(angle) * k, Math.sin(angle) * k);
        face(parts[HEDGE], branch(-0.52), branch(0.52), hi - 0.08, hi + height);
      }
    }
    room(parts, run, 3.65, hi - 0.04, GF, SHADE, [1.95, 3.22], i);
    const glass = run(-1.45), lower = run(-0.86);
    face(parts[SLOT], lower.at(0), lower.at(lower.length), 0, lo);
    const end = i ? lower.at(lower.length) : lower.at(0);
    wall(parts[FRAME], i ? rim[1] : end, i ? end : rim[0], 0, lo);
    face(parts[GLASS], glass.at(0), glass.at(glass.length), hi, GF);
    const panes = Math.round(glass.length / 1.28);
    for (let k = 0; k <= panes; k++) {
      for (const [e, y0, y1] of [[lower, 0, lo], [glass, hi, GF]]) {
        const p = e.at(k / panes * e.length, 0.035);
        beam(parts[FRAME], pointAt(p, y0), pointAt(p, y1), 0.065);
      }
    }
    for (const y of [4.24, 5.08]) beam(parts[FRAME], pointAt(glass.at(0, 0.04), y), pointAt(glass.at(glass.length, 0.04), y), 0.065);
    const posts = run(-0.89), count = i ? 1 : 5;
    for (let k = i; k <= count; k++) {
      const foot = posts.at(1 + (posts.length - 2) * k / count);
      column(parts[POST], foot, 0.31, hi, GF, STREET_TILE, 16);
      column(parts[METAL], foot, 0.35, GF - 0.12, GF, STREET_TILE, 16);
    }
  });
}

/** A shallow glazed sunshade fixed to every second aluminium mullion above the top reading room. */
function readingFloor(parts, front, side, top) {
  const runs = cornerRuns(front, side);
  runs.forEach((run, i) => {
    room(parts, run, 5.9, PIERS + 0.04, top - 0.26, WHITE, [2.68, 5.15], i);
    const e = run(0), lip = run(0.82), panes = Math.round(e.length / 1.6);
    const shelfY = top - 0.19;
    wall(parts[SHADE], e.at(0, -0.02), e.at(e.length, -0.02), top - 0.26, top);
    face(parts[READING_GLASS], e.at(0), e.at(e.length), PIERS + 0.1, top - 0.07);
    level(parts[READING_GLASS], [e.at(0), e.at(e.length), lip.at(lip.length), lip.at(0)], shelfY);
    for (const [rail, y, size] of [[e, PIERS + 0.08, 0.16], [e, top - 0.72, 0.066], [e, top - 0.08, 0.16], [lip, shelfY, 0.085]]) {
      beam(parts[METAL], pointAt(rail.at(0, 0.025), y), pointAt(rail.at(rail.length, 0.025), y), size);
    }
    for (let k = 0; k <= panes; k++) {
      if (i && k === 0) continue;
      const foot = e.at(e.length * k / panes, 0.04);
      beam(parts[METAL], pointAt(foot, PIERS), pointAt(foot, top), 0.064);
      if (k % 2 && k !== panes) continue;
      const out = lip.at(lip.length * k / panes);
      beam(parts[METAL], pointAt(foot, shelfY - 0.033), pointAt(out, shelfY - 0.033), 0.066);
      beam(parts[METAL], pointAt(foot, top - 0.72), pointAt(out, shelfY - 0.04), 0.046);
    }
  });
}

function libraryRoofSign(parts, side, top) {
  const start = 2.18, end = Math.min(side.length - 0.2, start + 11.4);
  block(parts[WHITE], side.at, start, end, -1.62, -0.1, top, top + 2.48);
  face(parts[ROOF_SIGN], side.at(start, -0.08), side.at(end, -0.08), top + 0.58, top + 2.46);
}

/** Pao Yue-kong Library. `lawn` is University Square's ring; groups follow LIBRARY_PARTS. */
export function buildLibrary(building, tiles, lawn, hall) {
  const parts = LIBRARY_PARTS.map(() => new Mesher());
  let visitor;
  const volume = building.volumes[0], ring = pointsOf(volume.r[0]), n = ring.length, top = volume.h;
  const front = libraryFront(ring, lawn), edges = front?.edges || ring.map((p, i) => edge(p, ring[(i + 1) % n]));
  const street = libraryStreet(edges);
  const voidEdge = front ? front.voidEdge : -1, northEdge = front ? (voidEdge - 1 + n) % n : -1;
  const notch = front ? front.notch : [], galleryEdge = front ? front.galleryEdge : -1;
  const brick = tiles.gateBrick || tiles.plainBrick, slot = tiles.ribbon;
  // On the station side the public stair passes through the library's brick piers into the
  // covered podium hall. Project its mapped foot onto the facade and use the same floor and
  // ceiling as the gate builder, including when the bridge deck changes elevation.
  const door = hall && edges.map((e, i) => {
    const a = Math.max(0, Math.min(e.length, e.along(hall.point)));
    const [x, z] = e.at(a);
    return { i, from: hall.fullFront ? 0 : a - hall.halfWidth, to: hall.fullFront ? e.length : a + hall.halfWidth,
      distance: Math.hypot(x - hall.point[0], z - hall.point[1]) };
  }).reduce((nearest, candidate) => candidate.distance < nearest.distance ? candidate : nearest);
  // Where the ground floor opens: the void at the north end, the entrance, the gallery doors.
  const galleryEnd = front ? edges[galleryEdge].length - 2.1 : 0;
  const streetSide = i => i === street?.long || i === street?.end;
  const opening = (i, a, length) => streetSide(i) || i === voidEdge || (i === northEdge && a > length - VOID_D)
    || notch.includes(i) || (i === galleryEdge && a < galleryEnd);

  let walked = 0;
  edges.forEach((e, i) => {
    const road = streetSide(i), bond = road ? STREET_TILE : brick;
    const u = (tile, a0, a1) => [(walked + a0) / tile.tileW, (walked + a1) / tile.tileW];
    const v = (tile, y0, y1) => [y0 / tile.tileH, y1 / tile.tileH];
    const count = Math.max(1, Math.round(e.length / 3.1)), period = e.length / count;
    const halfSlot = road ? 0.33 : SLOT_W / 2;
    const slots = e.length < 3.5 || notch.includes(i) || street?.recess.includes(i) ? []
      : Array.from({ length: count - 1 }, (_, k) => [(k + 1) * period - halfSlot, (k + 1) * period + halfSlot]);
    function wallSections(a, b, base, draw) {
      if (door?.i !== i || b <= door.from || a >= door.to) {
        draw(a, b, base, PIERS);
        return;
      }
      for (const [p, q] of solid(a, b, [[door.from, door.to]])) draw(p, q, base, PIERS);
      const from = Math.max(a, door.from), to = Math.min(b, door.to);
      if (base < hall.floor) draw(from, to, base, hall.floor);
      if (hall.soffit < PIERS) {
        draw(from, to, hall.soffit, PIERS);
        level(parts[WHITE], [e.at(from), e.at(to), e.at(to, -0.85), e.at(from, -0.85)], hall.soffit, true);
      }
    }
    // Piers come down to the ground except where the ground floor opens; split them where it does.
    const marks = i === northEdge ? [e.length - VOID_D] : i === galleryEdge ? [galleryEnd] : [];
    for (const [a0, a1] of solid(0, e.length, slots)) {
      const cuts = [a0, ...marks.filter((c) => c > a0 + 0.05 && c < a1 - 0.05), a1];
      for (let c = 0; c < cuts.length - 1; c++) {
        const b0 = cuts[c], b1 = cuts[c + 1], base = opening(i, (b0 + b1) / 2, e.length) ? GF : 0;
        wallSections(b0, b1, base, (a, b, lo, hi) =>
          wall(parts[road ? STREET_BRICK : BRICK], e.at(a), e.at(b), lo, hi, u(bond, a, b), v(bond, lo, hi)));
        if (base > 0 && !road) level(parts[WHITE], [e.at(b0), e.at(b1), e.at(b1, -0.6), e.at(b0, -0.6)], base, true);
      }
    }
    for (const [a0, a1] of slots) {
      const base = opening(i, (a0 + a1) / 2, e.length) ? GF : 0;
      wallSections(a0, a1, base, (a, b, lo, hi) => {
        wall(parts[SLOT], e.at(a, -SLOT_D), e.at(b, -SLOT_D), lo, hi, u(slot, a, b), v(slot, lo, hi));
        const jamb = parts[road ? SHADE : BRICK];
        if (a === a0) wall(jamb, e.at(a, 0), e.at(a, -SLOT_D), lo, hi, [0, SLOT_D / brick.tileW], v(brick, lo, hi));
        if (b === a1) wall(jamb, e.at(b, -SLOT_D), e.at(b, 0), lo, hi, [0, SLOT_D / brick.tileW], v(brick, lo, hi));
        if (road) {
          // Three deep, narrow lights. Pale projecting sills and a deeper head break up each slot.
          for (const [bottom, cap] of [[GF + 0.18, GF + 0.62], [8.62, 9.06], [11.8, 12.24], [15.26, PIERS]]) {
            if (bottom >= hi || cap <= lo) continue;
            wall(parts[WHITE], e.at(a, -0.17), e.at(b, -0.17), Math.max(lo, bottom), Math.min(hi, cap));
            shelf(parts[WHITE], e, a, b, -SLOT_D, -0.17, Math.max(lo, bottom), true);
            shelf(parts[WHITE], e, a, b, -SLOT_D, -0.17, Math.min(hi, cap));
          }
          for (const y of [7.28, 10.45, 13.76]) {
            if (y > lo && y < hi) beam(parts[FRAME], pointAt(e.at(a, -0.33), y), pointAt(e.at(b, -0.33), y), 0.055);
          }
          return;
        }
        for (const y of [GF + 0.32, GF + 3.73, GF + 7.47, PIERS - 0.32]) {
          if (y + 0.3 > lo && y - 0.3 < hi) wall(parts[CONCRETE], e.at(a, -SLOT_D + 0.03), e.at(b, -SLOT_D + 0.03), Math.max(lo, y - 0.3), Math.min(hi, y + 0.3));
        }
      });
      if (base > 0 && !road) level(parts[WHITE], [e.at(a0), e.at(a1), e.at(a1, -SLOT_D), e.at(a0, -SLOT_D)], base, true);
    }
    walked += e.length;
  });
  // The upper reading floor bridges the entrance recess; its glazing and two fine eaves
  // continue in a straight line across both wings and the metal-clad head of the opening.
  const openings = [notch, street?.recess].filter(indices => indices?.length === 3);
  const roofBase = ring.filter((_, i) => !openings.some(indices => i === indices[1] || i === indices[2]));
  const roofLine = offsetRing(roofBase, 0.58);
  if (street) {
    const long = edges[street.long], end = edges[street.end];
    const [left, back, right] = street.recess, far = (right + 1) % n;
    const mouth = edge(ring[left], ring[far]), side = edge(ring[street.end], ring[far]);
    // The white panel bridges the deep opening over the Hung Hom stair. The full-width
    // stair and its covered passage below stay clear of the overhanging reading floor.
    const header = PIERS - 1.95;
    level(parts[SHADE], [ring[left], ring[far], ring[right], ring[back]], header, true);
    block(parts[WHITE], mouth.at, 0, mouth.length, -0.21, 0, header, PIERS);
    for (let k = 1; k < 5; k++) {
      const a = k * mouth.length / 5;
      wall(parts[CONCRETE], mouth.at(a - 0.015, 0.01), mouth.at(a + 0.015, 0.01), header, PIERS);
    }
    for (const i of [street.long, street.end, far]) roofLine[roofBase.indexOf(ring[i])] = ring[i];
    streetTerrace(parts, long, end);
    readingFloor(parts, long, side, top);
    libraryRoofSign(parts, side, top);
  }
  let roofLength = 0;
  roofBase.forEach((p, i) => {
    if (street && (p === ring[street.long] || p === ring[street.end])) return;
    const j = (i + 1) % roofBase.length, q = roofBase[j], e = edge(p, q), upper = edge(roofLine[i], roofLine[j]);
    const bottom = PIERS + 0.17, fascia = top - 0.18;
    const panes = Math.max(1, Math.round(e.length / 1.6));
    const tile = tiles.mDrum, u0 = roofLength / tile.tileW, u1 = (roofLength + panes * 1.6) / tile.tileW;
    parts[SKYLIGHT].quad([...pointAt(p, bottom), u0, 0], [...pointAt(q, bottom), u1, 0],
      [...pointAt(roofLine[j], fascia), u1, 4 / tile.tileH], [...pointAt(roofLine[i], fascia), u0, 4 / tile.tileH]);
    roofLength += panes * 1.6;
    for (const [rail, y] of [[e, PIERS], [upper, fascia]]) {
      block(parts[WHITE], rail.at, 0, rail.length, -0.06, 0.19, y, y + 0.18);
    }
    for (let k = 0; k < panes; k++) {
      const t = k / panes;
      beam(parts[WHITE], pointAt(e.at(e.length * t, 0.04), bottom), pointAt(upper.at(upper.length * t, 0.04), fascia), 0.07);
    }
  });
  addCap(parts[ROOF], [roofLine], () => top);

  if (front && notch.length === 3) {
    const W = edges[voidEdge], G = edges[galleryEdge];
    const mouth = edge(W.at(W.length), G.at(0));
    const back = edges[notch[1]];
    const span = mouth.length;

    // The high opening has solid brick returns, a dark soffit and a panelled aluminium head.
    const header = PIERS - 1.95;
    level(parts[SHADE], [mouth.at(0), mouth.at(span), back.at(back.length), back.at(0)], header, true);
    block(parts[WHITE], mouth.at, 0, span, -0.28, -0.025, header, PIERS);
    for (let a = span / 4; a < span - 0.1; a += span / 4) {
      wall(parts[CONCRETE], mouth.at(a - 0.018), mouth.at(a + 0.018), header, PIERS);
    }

    function glazing(e, a0, a1, o, height, doors = false) {
      const bays = Math.max(2, Math.round((a1 - a0) / 1.4)), lintel = TERRACE + 2.47;
      wall(parts[GLASS], e.at(a0, o), e.at(a1, o), TERRACE, height);
      for (let i = 0; i <= bays; i++) {
        const a = a0 + (a1 - a0) * i / bays;
        block(parts[FRAME], e.at, a - 0.047, a + 0.047, o - 0.08, o + 0.08, TERRACE, height);
        if (doors && i > 0 && i < bays && i % 2 === 1) {
          for (const off of [-0.13, 0.13]) block(parts[CONCRETE], e.at, a + off - 0.025, a + off + 0.025, o + 0.08, o + 0.18, TERRACE + 0.82, TERRACE + 1.35);
        }
      }
      block(parts[FRAME], e.at, a0, a1, o - 0.06, o + 0.1, lintel - 0.06, lintel + 0.06);
      // The walls and opening into the room behind the glass give the reflections some depth.
      const width = a1 - a0;
      for (const [lo, hi] of [[a0, a0 + width * 0.23], [a0 + width * 0.69, a1]]) {
        face(parts[INNER], e.at(lo, o - 2.1), e.at(hi, o - 2.1), TERRACE, height);
      }
      wall(parts[SHADE], e.at(a0, o - 3.8), e.at(a1, o - 3.8), TERRACE, height);
      for (let a = a0 + 1.6; a < a1 - 0.5; a += 4.8) {
        block(parts[LAMP], e.at, a - 0.5, a + 0.5, o - 1.6, o - 1.45, height - 0.23, height - 0.17);
      }
      return width / bays;
    }

    // On the north wing the passage is open at its end. The columns and downstand beams
    // support the first floor above; the glazing and library lobby are set well behind them.
    shelf(parts[CONCRETE], W, 0, W.length, 0, -VOID_D - 4, GF, true);
    glazing(W, 3.9, W.length, -VOID_D + 0.25, GF);
    for (const a of [0.8, 7.1, 13.4, W.length - 0.7]) {
      column(parts[POST], W.at(a, -0.88), 0.34, TERRACE, GF, brick, 16);
      block(parts[POST], W.at, a - 0.17, a + 0.17, -VOID_D, -0.3, GF - 0.24, GF);
    }
    for (const a of [0.8, 7.1]) column(parts[POST], W.at(a, -5.1), 0.31, TERRACE, GF, brick);
    for (const a of [3.9, 10.2, 16.5]) block(parts[LAMP], W.at, a - 1.1, a + 1.1, -4.12, -3.96, GF - 0.12, GF - 0.08);

    // The white bilingual sign stands between the wings above the actual doors. In both
    // oblique plaza photographs the emblem remains aligned with the sign at the lip of the void.
    shelf(parts[SHADE], mouth, 0, span, -6.1, 0, GF, true);
    block(parts[WHITE], mouth.at, -0.035, span + 0.035, -1.05, 0.04, GF - 0.17, GF + 0.86);
    face(parts[FASCIA], mouth.at(0.04, 0.055), mouth.at(span - 0.04, 0.055), GF - 0.15, GF + 0.84);
    block(parts[FRAME], mouth.at, span / 2 - 0.09, span / 2 + 0.09, -0.33, -0.16, GF + 0.86, GF + 1.19);
    addEmblem(parts[EMBLEM], mouth, span / 2, GF + 1.83, 1.95, -0.3, 0.18);
    glazing(mouth, 0.05, span - 0.05, -1.18, GF - 0.16, true);

    // Along the south wing the Gallery opens off the same raised walk. Its entry is framed
    // by pale hollow cement blocks through which the backing bricks remain visible.
    shelf(parts[CONCRETE], G, 0, galleryEnd, 0, -7.6, GF, true);
    for (let a = 0.65; a < galleryEnd; a += 6.3) {
      column(parts[POST], G.at(a, -0.92), 0.32, TERRACE, GF, brick, 16);
      block(parts[POST], G.at, a - 0.15, a + 0.15, -6, -0.3, GF - 0.2, GF);
      if (a + 3.7 < galleryEnd) block(parts[LAMP], G.at, a + 2.45, a + 3.65, -2.04, -1.90, GF - 0.14, GF - 0.08);
    }
    block(parts[CONCRETE], G.at, galleryEnd, galleryEnd + 0.18, -7.6, 0, TERRACE, GF);
    const left = 11, right = 25.2, gateLeft = 15, gateRight = 21.2;
    glazing(G, 0.08, left, -3.3, GF);
    glazing(G, gateLeft, gateRight, -3.55, GF - 0.65, true);
    // Second fixed pane to the right of the gallery screen, just past the planter.
    const depth = -3.3, pitch = glazing(G, right, galleryEnd, depth, GF);
    const centre = right + 1.5 * pitch, surface = depth + 0.012;
    const [x, z] = G.at(centre, surface);
    visitor = { x, z, nx: G.nx, nz: G.nz };
    face(parts[VISITOR], G.at(centre - 0.45, surface), G.at(centre + 0.45, surface), TERRACE + 0.04, TERRACE + 2.04);
    block(parts[FRAME], G.at, left, right, -3.57, -2.82, GF - 0.66, GF - 0.13);
    face(parts[GALLERY], G.at(gateLeft - 0.12, -2.8), G.at(gateRight + 0.12, -2.8), GF - 0.64, GF - 0.15);
    for (const [a0, a1] of [[left, gateLeft], [gateRight, right]]) {
      wall(parts[BRICK], G.at(a0, -3.62), G.at(a1, -3.62), TERRACE, GF - 0.66, [0, (a1 - a0) / brick.tileW], [TERRACE / brick.tileH, (GF - 0.66) / brick.tileH]);
      const rows = 12, pitch = (GF - 0.65 - TERRACE) / rows, width = (a1 - a0) / 7;
      for (let row = 0; row < rows; row++) {
        const lo = TERRACE + row * pitch, hi = lo + pitch - 0.012;
        for (let k = -(row % 2); k < 7; k++) {
          const a = Math.max(a0, a0 + (k + (row % 2) * 0.5) * width);
          const b = Math.min(a1, a0 + (k + 1 + (row % 2) * 0.5) * width) - 0.012;
          if (b <= a + 0.14) continue;
          const o = -3.14 + 0.13 * Math.cos((k + row) * Math.PI / 4);
          const outer = [[a, lo], [b, lo], [b, hi], [a, hi]];
          const inner = [[a + 0.07, lo + 0.065], [b - 0.07, lo + 0.065], [b - 0.07, hi - 0.065], [a + 0.07, hi - 0.065]];
          const corner = ([along, y], depth) => pointAt(G.at(along, depth), y);
          for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4;
            parts[STONE].quad(corner(outer[i], o), corner(outer[j], o), corner(inner[j], o), corner(inner[i], o));
            parts[RISER].quad(corner(inner[i], o), corner(inner[j], o), corner(inner[j], o - 0.22), corner(inner[i], o - 0.22));
          }
        }
      }
    }

    // Six shallow granite rises ascend from the square. Flat landings join at the entrance
    // and lead to both glazed lobbies; low planted beds interrupt the gallery-side steps.
    for (const [e, reach, insideDepth] of [[W, W.length, VOID_D + 4], [mouth, span, 6.1], [G, galleryEnd, 7.6]]) {
      block(parts[STONE], e.at, 0, reach, -insideDepth, 0.72, 0, TERRACE);
      for (let j = 0; j < 6; j++) {
        const o = 0.72 + j * 0.39, high = TERRACE - j * 0.147;
        shelf(parts[STONE], e, 0, reach, o, o + 0.39, high);
        wall(parts[RISER], e.at(0, o + 0.39), e.at(reach, o + 0.39), high - 0.147, high);
        for (const [a, b] of [[e.at(0, o + 0.39), e.at(0, o)], [e.at(reach, o), e.at(reach, o + 0.39)]]) wall(parts[RISER], a, b, 0.25, high);
      }
    }
    for (const [a, b] of [[2.4, 8.7], [10.6, 14.5], [22.1, 28.6]]) {
      block(parts[STONE], G.at, a, b, 0.84, 2.4, 0.26, TERRACE + 0.34);
      block(parts[GREEN], G.at, a + 0.14, b - 0.14, 0.99, 2.25, TERRACE + 0.34, TERRACE + 0.52);
    }
  }
  const geometry = mergeMeshers(parts);
  if (visitor) geometry.userData.visitor = visitor;
  return geometry;
}

/**
 * Where the POLYU letters stand: on the paving along the lawn's north edge, their east end a couple
 * of metres in from the corner by the library entrance, the letters facing the plaza in front of
 * Li Ka Shing Tower and the red end towards the west. `W` runs west along that edge (its normal
 * points north, out of the lawn); `a` and `o` place the sign's centre along and out from it.
 */
export function signFrame(lawn) {
  if (!lawn) return null;
  const ring = ccw(lawn);
  let north = null;
  ring.forEach((p, i) => {
    const e = edge(p, ring[(i + 1) % ring.length]);
    if (e.length > 12 && (!north || e.nz < north.nz)) north = e;
  });
  return north && { W: north, a: 5.6, o: 2.7 };
}

/**
 * Things round the square as OpenStreetMap maps them (latitude, longitude): the clock post "Big Ben"
 * (大笨鐘) and the covered walks along the lawn's west side (ways 749320730, 727724966, 749320729,
 * 749320732).
 */
export const SQUARE_PLACES = {
  clock: [22.3038001, 114.1793923],
  walks: [
    [[22.303535, 114.1791701], [22.3036883, 114.1792141]],
    [[22.3036883, 114.1792141], [22.3037044, 114.179156], [22.303812, 114.1787673]],
    [[22.3037044, 114.179156], [22.3037641, 114.1791717]],
    [[22.3035126, 114.1792568], [22.303535, 114.1791701], [22.3031983, 114.1790731]]
  ]
};

/**
 * The square's furniture: the sign's platform and plinth, the lawn's kerb and pebble border, the
 * timber seating round the big trees and the curved bench, the paving round the lawn, the clock
 * post at `clock` and fabric canopies along `walks` (polylines) wherever `occupied(point)` says no
 * building stands. Groups follow SQUARE_PARTS.
 */
export function buildSquare({ lawn, trees, sign, library, clock, walks = [], occupied = () => false }) {
  const parts = SQUARE_PARTS.map(() => new Mesher());
  if (sign) {
    const { W, a, o } = sign, box = (a0, a1, o0, o1) => [W.at(a0, o0), W.at(a1, o0), W.at(a1, o1), W.at(a0, o1)];
    prism(parts[SQ.stone], box(a - 3.3, a + 3.3, o - 1.5, o + 1.5), 0, 0.17);
    prism(parts[SQ.stone], box(a - 2.95, a + 2.95, o - 1.5, o + 1.15), 0.17, 0.34);
    prism(parts[SQ.white], box(a - 2.3, a + 1.85, o - 0.35, o + 0.35), 0.34, 0.9);
    prism(parts[SQ.red], box(a + 1.85, a + 2.3, o - 0.35, o + 0.35), 0.34, 0.9);
    face(parts[SQ.plinth], W.at(a - 2.28, o + 0.36), W.at(a + 1.83, o + 0.36), 0.36, 0.88);
  }
  if (lawn) {
    const kerb = offsetRing(lawn, -0.28), border = offsetRing(lawn, 0.9), planted = trees.filter((p) => inside(p, lawn));
    lawn.forEach((p, i) => wall(parts[SQ.stone], kerb[i], kerb[(i + 1) % lawn.length], 0.2, 0.44));
    addCap(parts[SQ.stone], [kerb, [...lawn].reverse()], () => 0.44);
    addCap(parts[SQ.gravel], [lawn, [...border].reverse()], () => 0.37, undefined, 3);
    // Paving round the lawn, out from its pebble border.
    addCap(parts[SQ.paving], [offsetRing(lawn, -11), [...kerb].reverse()], () => 0.27, undefined, 4.8);
    // Round each big tree a ring of timber seating, gravel within it at the trunk, and a timber
    // drum to sit on beside it, off to one side of the line to the lawn's middle (clear of the
    // curved bench).
    const [mx, mz] = centroid(lawn), circle = (x, z, r, n = 28) => Array.from({ length: n }, (_, j) => [x + Math.cos((-j * Math.PI * 2) / n) * r, z + Math.sin((-j * Math.PI * 2) / n) * r]);
    for (const [x, z] of planted) {
      const outer = circle(x, z, 3.1), inner = circle(x, z, 1.7);
      outer.forEach((a, j) => {
        wall(parts[SQ.timber], a, outer[(j + 1) % outer.length], 0.3, 0.78);
        wall(parts[SQ.timber], inner[(j + 1) % inner.length], inner[j], 0.3, 0.78);
      });
      addCap(parts[SQ.timber], [outer, [...inner].reverse()], () => 0.78, undefined, 1.2);
      addCap(parts[SQ.gravel], [inner], () => 0.5, undefined, 3);
      const towards = Math.atan2(mz - z, mx - x), spot = [-1, 1].map((turn) => [x + Math.cos(towards + turn * 1.75) * 5.8, z + Math.sin(towards + turn * 1.75) * 5.8]).find((point) => inside(point, lawn));
      if (!spot) continue;
      const drum = circle(spot[0], spot[1], 1.5, 24);
      drum.forEach((a, j) => wall(parts[SQ.timber], a, drum[(j + 1) % drum.length], 0.3, 0.72));
      addCap(parts[SQ.timber], [drum], () => 0.72, undefined, 1.2);
    }
    // The curved bench round the tree nearest the library, seats facing the lawn.
    const [lx, lz] = centroid(lawn), [bx, bz] = library ? centroid(library) : [lx, lz];
    const host = [...planted].sort((p, q) => Math.hypot(p[0] - bx, p[1] - bz) - Math.hypot(q[0] - bx, q[1] - bz))[0];
    if (host) {
      const towards = Math.atan2(lz - host[1], lx - host[0]), radius = 4.6, steps = 22, sweep = 2.4;
      const at = (r, k) => { const angle = towards + sweep / 2 - (k / steps) * sweep; return [host[0] + Math.cos(angle) * r, host[1] + Math.sin(angle) * r]; };
      for (let k = 0; k < steps; k++) {
        wall(parts[SQ.white], at(radius + 0.45, k), at(radius + 0.45, k + 1), 0.3, 0.68);
        wall(parts[SQ.white], at(radius - 0.45, k + 1), at(radius - 0.45, k), 0.3, 0.68);
        level(parts[SQ.timber], [at(radius + 0.5, k), at(radius + 0.5, k + 1), at(radius - 0.5, k + 1), at(radius - 0.5, k)], 0.76);
        wall(parts[SQ.timber], at(radius + 0.5, k), at(radius + 0.5, k + 1), 0.68, 0.76);
        wall(parts[SQ.timber], at(radius - 0.5, k + 1), at(radius - 0.5, k), 0.68, 0.76);
      }
      for (const [k, sign] of [[0, -1], [steps, 1]]) {
        const p = at(radius + 0.5, k), q = at(radius - 0.5, k);
        wall(parts[SQ.white], ...(sign < 0 ? [q, p] : [p, q]), 0.3, 0.76);
      }
    }
  }
  // The clock post: a red shaft with a four-faced clock head under a small cap.
  if (clock) {
    const [x, z] = clock, sq = (h) => [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]];
    prism(parts[SQ.dark], sq(0.42), 0.25, 0.55);
    prism(parts[SQ.red], sq(0.2), 0.55, 4.1);
    prism(parts[SQ.red], sq(0.5), 4.1, 5.15);
    prism(parts[SQ.dark], sq(0.56), 5.15, 5.25);
    prism(parts[SQ.red], sq(0.3), 5.25, 5.6);
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {  // a white dial and two hands on each side
      const cx = x + nx * 0.51, cz = z + nz * 0.51, sx = -nz, sz = nx, at = (s, y) => [cx + sx * s, y, cz + sz * s];
      parts[SQ.white].quad(at(-0.38, 4.25), at(0.38, 4.25), at(0.38, 5.01), at(-0.38, 5.01));
      const hx = x + nx * 0.53, hz = z + nz * 0.53, hand = (s0, s1, y0, y1) => parts[SQ.dark].quad([hx + sx * s0, y0, hz + sz * s0], [hx + sx * s1, y0, hz + sz * s1], [hx + sx * s1, y1, hz + sz * s1], [hx + sx * s0, y1, hz + sz * s0]);
      hand(-0.02, 0.02, 4.63, 4.95);
      hand(-0.02, 0.24, 4.61, 4.65);
    }
  }
  // Fabric canopies over the covered walks: a row of white tents peaked over 4.5 m bays on slim
  // white posts. OpenStreetMap's walks run under buildings that stand solid here, so the row also
  // follows the lawn's west edge from its north end, where the photographs show it.
  const lines = [...walks];
  if (lawn) {
    let west = null;
    lawn.forEach((p, i) => {
      const q = lawn[(i + 1) % lawn.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ox = -(q[1] - p[1]) / l, oz = (q[0] - p[0]) / l;
      if (!west || ox < west.ox) west = { p, q, l, ox, oz };
    });
    const [n0, n1] = west.p[1] < west.q[1] ? [west.p, west.q] : [west.q, west.p], u = [(n1[0] - n0[0]) / west.l, (n1[1] - n0[1]) / west.l];
    const at = (t) => [n0[0] + u[0] * t + west.ox * 4.6, n0[1] + u[1] * t + west.oz * 4.6];
    lines.push([at(-2), at(Math.min(west.l, 27))]);
  }
  for (const line of lines) {
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1], b = line[k], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 2) continue;
      const u = [(b[0] - a[0]) / length, (b[1] - a[1]) / length], v = [-u[1], u[0]], bays = Math.max(1, Math.round(length / 4.5)), step = length / bays;
      for (let j = 0; j < bays; j++) {
        const at = (s, w) => [a[0] + u[0] * s + v[0] * w, a[1] + u[1] * s + v[1] * w];
        const middle = at((j + 0.5) * step, 0);
        if (occupied(middle)) continue;
        const corners = [at(j * step, -2.1), at((j + 1) * step, -2.1), at((j + 1) * step, 2.1), at(j * step, 2.1)];
        const peak = [middle[0], 4.4, middle[1]], rim = corners.map(([cx, cz]) => [cx, 3.2, cz]);
        for (let c = 0; c < 4; c++) {
          const p = rim[c], q = rim[(c + 1) % 4];
          parts[SQ.membrane].triangle(p, q, peak);
          parts[SQ.membrane].triangle(q, p, peak);
        }
        for (const [cx, cz] of corners) column(parts[SQ.white], [cx, cz], 0.07, 0.25, 3.25, { tileW: 4, tileH: 4 }, 8);
      }
    }
  }
  return mergeMeshers(parts);
}

/** The five letters in a 1-unit-tall em, laid out left to right with 0.06 spacing. */
function letterShapes() {
  const shapes = [];
  let x = 0;
  const add = (width, build) => { const shape = new THREE.Shape(); build(shape, x); shapes.push(shape); x += width + 0.07; };
  add(0.62, (s, o) => {  // P
    s.moveTo(o, 0).lineTo(o + 0.21, 0).lineTo(o + 0.21, 0.4).lineTo(o + 0.33, 0.4).absarc(o + 0.33, 0.7, 0.3, -Math.PI / 2, Math.PI / 2, false).lineTo(o, 1).closePath();
    const hole = new THREE.Path();
    hole.moveTo(o + 0.21, 0.58).lineTo(o + 0.33, 0.58).absarc(o + 0.33, 0.7, 0.12, -Math.PI / 2, Math.PI / 2, false).lineTo(o + 0.21, 0.82).closePath();
    s.holes.push(hole);
  });
  add(0.82, (s, o) => {  // O
    s.absellipse(o + 0.41, 0.5, 0.41, 0.5, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absellipse(o + 0.41, 0.5, 0.2, 0.3, 0, Math.PI * 2, true);
    s.holes.push(hole);
  });
  add(0.56, (s, o) => { s.moveTo(o, 0).lineTo(o + 0.56, 0).lineTo(o + 0.56, 0.2).lineTo(o + 0.21, 0.2).lineTo(o + 0.21, 1).lineTo(o, 1).closePath(); });  // L
  add(0.74, (s, o) => {  // Y
    s.moveTo(o + 0.27, 0).lineTo(o + 0.47, 0).lineTo(o + 0.47, 0.44).lineTo(o + 0.74, 1).lineTo(o + 0.51, 1).lineTo(o + 0.37, 0.66)
      .lineTo(o + 0.23, 1).lineTo(o, 1).lineTo(o + 0.27, 0.44).closePath();
  });
  add(0.7, (s, o) => {  // U
    s.moveTo(o, 1).lineTo(o, 0.35).absarc(o + 0.35, 0.35, 0.35, Math.PI, 0, false).lineTo(o + 0.7, 1).lineTo(o + 0.49, 1).lineTo(o + 0.49, 0.36)
      .absarc(o + 0.35, 0.36, 0.14, 0, Math.PI, true).lineTo(o + 0.21, 1).closePath();
  });
  return { shapes, width: x - 0.07 };
}

/** The POLYU letters standing on the plinth, red faces (group 0) and white returns (group 1). */
export function buildPolyuLetters(sign, height = 1.12, depth = 0.26) {
  const { shapes, width } = letterShapes();
  const geometry = new THREE.ExtrudeGeometry(shapes, { depth: depth / height, bevelEnabled: false, curveSegments: 12 });
  const { W, a, o } = sign, origin = W.at(a - (width * height) / 2, o - 0.3);
  const right = new THREE.Vector3(W.ux, 0, W.uz), up = new THREE.Vector3(0, 1, 0), out = new THREE.Vector3(W.nx, 0, W.nz);
  geometry.applyMatrix4(new THREE.Matrix4().makeScale(height, height, height));
  geometry.applyMatrix4(new THREE.Matrix4().makeBasis(right, up, out).setPosition(origin[0], 0.9, origin[1]));
  geometry.computeBoundingSphere();
  return geometry;
}

/** A weathered boulder about 2.2 m tall; its inscription (texture centre) looks along `facing`. */
export function buildBoulder([x, z], facing) {
  const geometry = new THREE.IcosahedronGeometry(1, 3), p = geometry.attributes.position;
  const bump = (v) => 1 + 0.09 * Math.sin(v.x * 3.1 + v.y * 1.7) + 0.07 * Math.sin(v.z * 4.3 - v.y * 2.2) + 0.05 * Math.sin((v.x + v.z) * 6.1);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = bump(v);
    p.setXYZ(i, v.x * 0.85 * k, (v.y * 1.08 + (v.y < 0 ? v.y * 0.25 : 0)) * k, v.z * 0.62 * k);
  }
  geometry.computeVertexNormals();
  // The inscription is painted where the texture's u is 0.25: local -z. Turn that towards `facing`.
  const turn = Math.atan2(-facing[0], -facing[1]);
  geometry.applyMatrix4(new THREE.Matrix4().makeRotationY(turn).setPosition(x, 1.15, z));
  return geometry;
}
