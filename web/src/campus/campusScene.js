// Real-time 3D diorama of the PolyU Hung Hom campus. Footprints and heights come from
// OpenStreetMap (web/assets/polyu-campus.json, © OpenStreetMap contributors, ODbL);
// facades, trees and light are generated here with three.js.
import * as THREE from "three";
import { campusShadeMap, shadeFunctions, shadeFragment, paintClay, surfaceWeathering } from "./campusDaylight.js";
import { PetFocus } from "./campusPetFocus.js";
import { campusIsRotated, campusPointerAxes, campusPointerPoint } from "./campusViewport.js";
import { DEG, Mesher, addBox, addCap, addDashes, addRibbon, addRoof, addWalls, bridgePanel, ccw, centroid, clamp, edge, emblemOutlines, inside, lerp, offsetPolyline, offsetRing, pointsOf, ringArea, smooth } from "./campusGeometry.js";
import { CORE_P_LOBBY_PARTS, buildAnitaChanBuilding, buildBlockZ, buildCorePLobby, buildInnovationTower, buildWing, openWingPassage } from "./campusLandmarks.js";
import { TOWER_PARTS, buildLiKaShingTower } from "./campusTower.js";
import { HOTEL_PARTS, buildHotelIcon } from "./campusHotel.js";
import { SHAW_AMENITIES_PARTS, buildShawAmenities } from "./campusShawAmenities.js";
import { SHAW_HALL_PARTS, buildShawHall, paintShawCourt, paintShawFence, paintShawHallSign } from "./campusShawHalls.js";
import { LINK_PARTS, WING_PARTS, arcadeBeds, buildCoveredLinks, hasArcade, paintArcadeFloor } from "./campusArcades.js";
import { gardenMaterials } from "./campusUGarden.js";
import { paintInnovationLining, paintInnovationMark } from "./campusInnovationGarden.js";
import { CORE_LOBBY_PARTS, buildCoreLobby, paintCoreLetters, paintCoreNotices } from "./campusCoreLobbies.js";
import { JCA_ID, HUB_ID, buildAuditorium, buildGlobalHub, buildCourtyard, courtyardMaterials } from "./campusCourtyard.js";
import { stationMaterials } from "./campusStationDetails.js";
import { STREET_PARTS, buildBusShelter, paintBusStop, paintLeafSprays, paintCampusName, paintRooftopScreen } from "./campusStreet.js";
import { createLibraryStreetMaterials, galleryWink, LIBRARY_PARTS, SQUARE_PARTS, SQUARE_PLACES, buildBoulder, buildLibrary, buildPolyuLetters, buildSquare, signFrame } from "./campusSquare.js";
import { streetTreeGeometry, canopyTexture, palmGeometry, palmTexture, palmBarkTexture } from "./campusFoliage.js";
import { SQUARE_SHADE_SPAN, squareBarkTexture, squareLeafTexture, squareShadeTexture, squareTreeGeometry } from "./campusSquareTrees.js";
import { DRONE_ID, buildDroneGeometry, droneContactShadow, droneInput, flightObstacles, stepFlight } from "./campusDrone.js";
import { WALK_EYE, createWalkWorld, jumpWalk, stepWalk, walkInput } from "./campusWalk.js";
import { CORE_P, CORE_P_HALL, GATE_PARTS, HO_KWOK, MAIN_ENTRANCE, buildArcadePlanters, buildCorePGate, buildEscalatorLanding, buildGreenRoof, buildHoKwokSquare, buildMainEntrance, corePStairHead } from "./campusGates.js";

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function seeded(seed) {
  let value = seed % 2147483647 || 1;
  return () => (value = (value * 16807) % 2147483647) / 2147483647;
}

/** Solar azimuth (from north, clockwise) and elevation for Hung Hom at a given instant. */
export function sunPosition(date) {
  const lat = 22.304 * DEG, lon = 114.18;
  const time = new Date(date);
  const day = (time.getTime() - Date.UTC(time.getUTCFullYear(), 0, 0)) / 86400_000;
  const b = (2 * Math.PI * (day - 81)) / 365;
  const declination = 23.44 * DEG * Math.sin(b);
  const equation = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const utc = time.getUTCHours() + time.getUTCMinutes() / 60 + time.getUTCSeconds() / 3600;
  const hourAngle = ((utc + lon / 15 + equation / 60) - 12) * 15 * DEG;
  const elevation = Math.asin(Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle));
  const azimuth = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat) - Math.tan(declination) * Math.cos(lat)) + Math.PI;
  return { azimuth, elevation };
}

// Facade tiles: `cell` metres per window column, `floor` metres per storey, window box as cell fractions.
const FACADES = {
  // PolyU wings: brick bands with continuous dark ribbon windows; cores are near-blank brick drums.
  brick: { cell: 3.6, floor: 4, cols: 8, rows: 4, wall: [150, 66, 52], grain: 11, win: [0, 1, 0.34, 0.78], glass: ["#7a8da1", "#26303b"], mullion: 1.2, lit: 0.5 },
  core: { masonry: "brick", cell: 0.225, floor: 0.076, cols: 40, rows: 60, resolution: 1024, joint: "#927b73", bump: 0.0055,
    tones: [[107, 62, 60], [120, 73, 67], [119, 67, 66], [112, 69, 65], [126, 79, 74]] },
  tower: { cell: 2.4, floor: 4, cols: 10, rows: 4, wall: [147, 63, 50], grain: 10, win: [0.18, 0.82, 0.24, 0.8], glass: ["#7d92a8", "#27313d"], lit: 0.55 },
  library: { cell: 4, floor: 4, cols: 6, rows: 4, wall: [153, 70, 56], grain: 10, win: [0.04, 0.96, 0.16, 0.86], glass: ["#88a0b8", "#2a3846"], mullion: 1.33, lit: 0.72 },
  hall: { cell: 6, floor: 4, cols: 4, rows: 4, wall: [140, 60, 49], grain: 11, win: [0.08, 0.92, 0.6, 0.82], glass: ["#6a7e92", "#25303a"], skip: 0.45, lit: 0.65 },
  itower: { cell: 1.6, floor: 4.8, cols: 16, rows: 4, wall: [238, 240, 243], grain: 3, band: true, win: [0, 1, 0.02, 0.6], glass: ["#8aa0b6", "#2b3745"], lit: 0.9, cool: true, even: true },
  glass: { curtain: true, cell: 1.5, floor: 4, cols: 16, rows: 4, tint: [66, 98, 108], frame: [198, 205, 210], spandrel: 0.14, spandrelTint: [58, 68, 74], lit: 0.6 },
  city: { cell: 3, floor: 3.2, cols: 8, rows: 8, wall: [246, 244, 240], grain: 5, win: [0.2, 0.8, 0.3, 0.74], glass: ["#a3adb8", "#5d6772"], skip: 0.06, lit: 0.4 },
  // Landmark surfaces (campusLandmarks.js): plain brick, and glass that fills the whole tile.
  plainBrick: { masonry: "brick", cell: 0.23, floor: 0.076, cols: 20, rows: 30, wall: [158, 95, 79], joint: "#a0897c", bump: 0.005 },
  // Block Z's brick piers and stone panels are separate surfaces from its recessed office windows.
  zBrick: { masonry: "brick", cell: 0.24, floor: 0.08, cols: 20, rows: 30, wall: [151, 96, 73], joint: "#867060", bump: 0.006 },
  zStone: { masonry: "stone", cell: 1.6, floor: 0.8, cols: 4, rows: 4, wall: [177, 168, 153], joint: "#938c81", bump: 0.007 },
  // Curtain-wall glass (paintCurtain): pane tint, aluminium frame and an optional spandrel band.
  ribbon: { curtain: true, cell: 1.2, floor: 4, cols: 24, rows: 4, tint: [30, 36, 44], frame: [64, 58, 54], spandrel: 0, lit: 0.5 },
  vGlass: { curtain: true, cell: 1.5, floor: 4.8, cols: 20, rows: 4, tint: [46, 68, 92], frame: [206, 214, 222], spandrel: 0, lit: 0.9, cool: true },
  mCurtain: { curtain: true, cell: 1.5, floor: 4, cols: 16, rows: 4, tint: [36, 54, 74], frame: [176, 186, 198], spandrel: 0.2, spandrelTint: [30, 38, 48], lit: 0.6 },
  // Li Ka Shing Tower: muted pink facing-brick spandrels and plum bands, the south block's broad
  // blue glass bands, the north block's darker glass and the drum's glass (one pane row per band).
  mBrick: { masonry: "brick", cell: 0.23, floor: 0.076, cols: 20, rows: 30, wall: [172, 126, 110], joint: "#a0897c", bump: 0.005 },
  mPlum: { masonry: "brick", cell: 0.23, floor: 0.076, cols: 20, rows: 30, wall: [118, 64, 68], joint: "#a0897c", bump: 0.005 },
  mGlass: { curtain: true, cell: 1.6, floor: 4, cols: 16, rows: 4, tint: [78, 120, 160], frame: [212, 216, 220], spandrel: 0, lit: 0.62 },
  mSlab: { curtain: true, cell: 1.5, floor: 4, cols: 16, rows: 4, tint: [56, 80, 108], frame: [150, 158, 168], spandrel: 0, lit: 0.6 },
  mDrum: { curtain: true, cell: 1.6, floor: 4, cols: 16, rows: 4, tint: [92, 124, 150], frame: [190, 196, 202], spandrel: 0, lit: 0.8 },
  zGlass: { curtain: true, cell: 1.5, floor: 4, cols: 16, rows: 4, tint: [78, 99, 111], frame: [152, 162, 164], spandrel: 0, lit: 0.34, cool: true },
  gateBrick: { masonry: "brick", cell: 0.23, floor: 0.076, cols: 20, rows: 30, resolution: 1024, joint: "#ae9789", bump: 0.0055,
    tones: [[154, 98, 83], [165, 104, 89], [146, 91, 81], [171, 114, 90], [157, 99, 84], [151, 94, 80], [168, 105, 86], [146, 87, 75]] },
  hotelGlass: { curtain: true, cell: 1.45, floor: 3.65, cols: 16, rows: 4, tint: [64, 112, 126], frame: [111, 132, 140],
    spandrel: 0.19, spandrelTint: [50, 78, 90], lit: 0.42 },
  hotelPanel: { masonry: "stone", cell: 1.4, floor: 1.82, cols: 6, rows: 4, wall: [204, 205, 201], joint: "#989fa1", bump: 0.003 },
  teaching: { curtain: true, blinds: true, cell: 1.2, floor: 1.4, cols: 24, rows: 4,
    tint: [57, 49, 46], frame: [53, 42, 39], lit: 0.46 }
};
const CITY_TINTS = ["#e2ddd5", "#d8d1c6", "#cfccc6", "#ddd5c8", "#cbd1d7", "#e4ded3", "#d5cfc5"];
// Hong Kong's year: spring cotton-tree (kapok) red and bauhinia pink, summer flame trees,
// autumn gold, and winter's dull greens with bauhinia in bloom.
const SEASON_TREES = {
  spring: [["#819f5f", 0.22], ["#95ab66", 0.15], ["#658056", 0.24], ["#b77d88", 0.09], ["#d3a8a0", 0.04], ["#bb5e46", 0.07], ["#738d54", 0.19]],
  summer: [["#50724a", 0.25], ["#698d55", 0.24], ["#839d59", 0.19], ["#476d50", 0.22], ["#b95339", 0.06], ["#bc7344", 0.04]],
  autumn: [["#a38f49", 0.14], ["#c7a654", 0.08], ["#b8763c", 0.13], ["#9e5035", 0.1], ["#84914d", 0.21], ["#687e49", 0.24], ["#8f5f40", 0.1]],
  winter: [["#61744f", 0.24], ["#738556", 0.22], ["#768861", 0.17], ["#a6788d", 0.09], ["#85724e", 0.1], ["#778266", 0.18]]
};
const SEASON_GROUND = {
  spring: { grass: "#81965d", park: "#7b965a", wood: "#627f4b", pitch: "#6f975b" },
  summer: { grass: "#697f4d", park: "#5f7f4a", wood: "#466f3e", pitch: "#638951" },
  autumn: { grass: "#9d9e61", park: "#8a9756", wood: "#788245", pitch: "#829354" },
  winter: { grass: "#9aa874", park: "#91a26b", wood: "#728a57", pitch: "#7f9f60" }
};
// Daylight per season: sun colour/strength, sky and ground bounce, shadow softness (haze), the
// reflected sky, ground tone and how full the tree crowns are.
const SEASON_LOOK = {
  spring: { sun: "#ffedda", sunI: 3.05, hemiSky: "#cbddf3", hemiGround: "#aaa09a", hemiI: 0.91, exposure: 0.97, shadow: 3.4, ground: "#cdc8bc", skyTop: "#86a2c5", skyHorizon: "#f5f4f3", skyGround: "#8e877a", trees: 1.0 },
  summer: { sun: "#fff3dc", sunI: 3.5, hemiSky: "#c3daf4", hemiGround: "#9f9f8a", hemiI: 0.94, exposure: 1.0, shadow: 1.5, ground: "#c7c3b6", skyTop: "#6d99c7", skyHorizon: "#f6f7fb", skyGround: "#87816f", trees: 1.06 },
  autumn: { sun: "#ffe3bb", sunI: 3.1, hemiSky: "#d2dff2", hemiGround: "#b2a28b", hemiI: 0.92, exposure: 0.97, shadow: 2.2, ground: "#d1c4ae", skyTop: "#6d98c6", skyHorizon: "#f3ddc0", skyGround: "#8f8270", trees: 0.97 },
  winter: { sun: "#ffe6bd", sunI: 3.2, hemiSky: "#c7d8ef", hemiGround: "#aca099", hemiI: 0.93, exposure: 0.95, shadow: 2.6, ground: "#c6c5c1", skyTop: "#7695b5", skyHorizon: "#c6d0db", skyGround: "#8a877f", trees: 0.86 }
};
const NIGHT_LOOK = { sun: "#b7c8e4", sunI: 0.53, hemiSky: "#8999b8", hemiGround: "#514b4e", hemiI: 0.59, exposure: 1.08, shadow: 3.2, skyTop: "#0c152b", skyHorizon: "#475169", skyGround: "#0b0d12" };
const PARTICLES = {
  petals: { count: 300, size: 3.6, colors: ["#ffc4da", "#ffe3ee", "#f49ac0", "#ffffff"] },
  leaves: { count: 300, size: 4.2, colors: ["#e8902f", "#d65a2c", "#f2c14e", "#b8452a"] },
  motes: { count: 140, size: 2.4, colors: ["#fff6d8", "#fffbe9"], additive: true },
  fireflies: { count: 120, size: 3.4, colors: ["#d9ff8a", "#f4ff9e"], additive: true },
  snow: { count: 700, size: 3.2, colors: ["#ffffff", "#f4f8ff", "#e9f0fb"] }
};
const RAIN = { drops: 3600, splashes: 420, radius: 290, top: 130, wind: 4.5 };

// Keep a portion of the existing precipitation around first-person views, including the
// drone above the rooftops. World-space particles only wrap once they leave this volume.
const NEAR_RAIN = 360, NEAR_SNOW = 140, WEATHER_SPAN = 72, WEATHER_HEIGHT = 56;
function wrapWeather(value, low, span) {
  if (value >= low && value < low + span) return value;
  return value - Math.floor((value - low) / span) * span;
}
const AREA_STYLE = {
  rail: { y: 0.12, color: "#b5ada3" }, platform: { y: 0.5, color: "#d3cdc5" }, grass: { y: 0.34, color: "#8fbd62" },
  park: { y: 0.38, color: "#86b65c" }, wood: { y: 0.36, color: "#6a9c4c" }, pitch: { y: 0.42, color: "#6cac56" },
  track: { y: 0.44, color: "#c35a40" }, pool: { y: 0.48, color: "#5bbbe0" }, water: { y: 0.3, color: "#7cc3e0" }
};
const LAWN_ID = "university-square-lawn";

// The marked patch is near the SW corner of University Square, where the EF and FJ wings meet.
// Use its two adjacent edges so the station stays on the turf if the survey ring is reordered.
function lawnEye(ring) {
  if (!ring || ring.length < 3) return null;
  const i = ring.reduce((west, p, k) => p[0] < ring[west][0] ? k : west, 0), corner = ring[i];
  const neighbours = [ring[(i + ring.length - 1) % ring.length], ring[(i + 1) % ring.length]];
  const [south, west] = neighbours.sort((a, b) => b[1] - a[1]);
  const at = axis => corner[axis] + 0.36 * (south[axis] - corner[axis]) + 0.12 * (west[axis] - corner[axis]);
  return new THREE.Vector3(at(0), AREA_STYLE.grass.y + WALK_EYE, at(1));
}

/** One non-indexed geometry (positions and normals) from several, which are disposed of. */
function joinGeometries(list) {
  const position = [], normal = [];
  for (const geometry of list) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const p = flat.attributes.position.array, n = flat.attributes.normal.array;
    for (let i = 0; i < p.length; i++) { position.push(p[i]); normal.push(n[i]); }
    if (flat !== geometry) flat.dispose();
    geometry.dispose();
  }
  const joined = new THREE.BufferGeometry();
  joined.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  joined.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  joined.computeBoundingSphere();
  joined.computeBoundingBox();
  return joined;
}

function drawCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext("2d")];
}

/** Running-bond brick and larger flush stone panels, tiled in local metres along the wall. */
function paintMasonry(spec, seed) {
  if (spec.masonry === "brick") return paintClay(spec, seeded(seed), drawCanvas);
  const W = spec.cols > 24 ? 1024 : 512, H = W / 2, rnd = seeded(seed);
  const [colorCanvas, c] = drawCanvas(W, H), [roughCanvas, r] = drawCanvas(W, H);
  const cw = W / spec.cols, ch = H / spec.rows;
  c.fillStyle = spec.joint;
  c.fillRect(0, 0, W, H);
  r.fillStyle = "rgb(35, 235, 0)";  // recessed mortar in red (bump), roughness in green
  r.fillRect(0, 0, W, H);
  for (let row = 0; row < spec.rows; row++) {
    const y = row * ch;
    for (let col = 0; col < spec.cols; col++) {
      const x = col * cw, shade = (rnd() - 0.5) * 6;
      const tone = spec.wall;
      c.fillStyle = `rgb(${tone.map(v => Math.round(v + shade)).join(",")})`;
      r.fillStyle = `rgb(210, ${Math.round(161 + rnd() * 16)}, 0)`;
      c.fillRect(x + 0.8, y + 0.8, cw - 0.8, ch - 0.8);
      r.fillRect(x + 0.8, y + 0.8, cw - 0.8, ch - 0.8);
    }
  }
  const pixels = c.getImageData(0, 0, W, H);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const grain = (rnd() - 0.5) * 5;
    for (let channel = 0; channel < 3; channel++) pixels.data[i + channel] += grain;
  }
  c.putImageData(pixels, 0, 0);
  return { colorCanvas, roughCanvas, tileW: spec.cell * spec.cols, tileH: spec.floor * spec.rows };
}

/** Periodic wave slopes for the shallow campus pools, sampled as tangent-space normals. */
function paintWaterNormals() {
  const size = 128, [canvas, context] = drawCanvas(size, size);
  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = 2 * Math.PI * x / size, v = 2 * Math.PI * y / size;
      const swell = Math.cos(3 * u + 6 * v + 0.8 * Math.sin(2 * u - v));
      const cross = Math.cos(9 * u - 4 * v + 0.6 * Math.sin(u + 3 * v));
      const ripple = Math.cos(7 * u + 13 * v);
      const dx = 0.09 * swell + 0.10 * cross + 0.035 * ripple;
      const dy = 0.19 * swell - 0.04 * cross + 0.065 * ripple;
      const length = Math.hypot(dx, dy, 1), index = (y * size + x) * 4;
      image.data[index] = 127.5 * (1 - dx / length);
      image.data[index + 1] = 127.5 * (1 - dy / length);
      image.data[index + 2] = 127.5 * (1 + 1 / length);
      image.data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/** Paint a facade tile into colour, night-glow and roughness maps. */
function paintFacade(spec, seed) {
  const W = 512, H = 256, rnd = seeded(seed);
  const [colorCanvas, c] = drawCanvas(W, H), [glowCanvas, g] = drawCanvas(W, H), [roughCanvas, r] = drawCanvas(W, H);
  const [wr, wg, wb] = spec.wall;
  c.fillStyle = `rgb(${wr},${wg},${wb})`;
  c.fillRect(0, 0, W, H);
  const image = c.getImageData(0, 0, W, H);
  for (let i = 0; i < image.data.length; i += 4) {
    const n = (rnd() - 0.5) * spec.grain * 2;
    image.data[i] += n; image.data[i + 1] += n * 0.82; image.data[i + 2] += n * 0.72;
  }
  c.putImageData(image, 0, 0);
  const cw = W / spec.cols, fh = H / spec.rows;
  if (!spec.band && !spec.cool && wr > wb + 40) {  // brick coursing and darker slab edges
    c.fillStyle = "rgba(255, 228, 214, .07)";
    for (let y = 0; y < H; y += Math.max(2, fh / 7)) c.fillRect(0, Math.round(y), W, 1);
  }
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  r.fillStyle = "rgb(0, 232, 0)";
  r.fillRect(0, 0, W, H);
  if (spec.strips) {  // pale vertical strips running up the facade
    for (let col = 0; col < spec.cols; col++) {
      if (rnd() > spec.strips) continue;
      c.fillStyle = "rgba(226, 218, 206, .9)";
      c.fillRect(Math.round(col * cw + cw * 0.04), 0, Math.max(2, Math.round(cw * 0.1)), H);
    }
  }
  for (let row = 0; row < spec.rows; row++) {
    const floorBottom = H - row * fh;
    c.fillStyle = "rgba(40, 18, 12, .16)";
    if (!spec.band) c.fillRect(0, floorBottom - 2, W, 2);
    if (spec.band) {  // white aluminium fins over a dark glass band (Innovation Tower)
      const finTop = floorBottom - fh, finBottom = floorBottom - spec.win[3] * fh;
      const fin = c.createLinearGradient(0, finTop, 0, finBottom);
      fin.addColorStop(0, "#fbfcfd"); fin.addColorStop(0.7, "#e7eaee"); fin.addColorStop(1, "#c9ced5");
      c.fillStyle = fin;
      c.fillRect(0, finTop, W, finBottom - finTop);
      r.fillStyle = "rgb(0, 120, 0)";
      r.fillRect(0, finTop, W, finBottom - finTop);
    }
    for (let col = 0; col < spec.cols; col++) {
      if (spec.skip && rnd() < spec.skip) continue;
      const [x0, x1, y0, y1] = spec.win;
      const x = col * cw + x0 * cw, w = (x1 - x0) * cw, top = floorBottom - y1 * fh, h = (y1 - y0) * fh;
      const glass = c.createLinearGradient(0, top, 0, top + h);
      glass.addColorStop(0, spec.glass[0]); glass.addColorStop(1, spec.glass[1]);
      c.fillStyle = glass;
      c.fillRect(x, top, w, h);
      c.fillStyle = "rgba(0, 0, 0, .25)";
      c.fillRect(x, top, w, Math.max(1, h * 0.09));
      if (spec.mullion || spec.band || spec.cool) {
        c.fillStyle = spec.band ? "rgba(225, 232, 240, .42)" : "rgba(30, 30, 34, .55)";
        const step = spec.mullion ? (spec.mullion / spec.cell) * cw : cw;
        for (let mx = x + step; mx < x + w - 1; mx += step) c.fillRect(Math.round(mx), top, 1, h);
      }
      r.fillStyle = "rgb(240, 33, 0)";  // red masks the glazing coat; green controls roughness
      r.fillRect(x, top, w, h);
      if (rnd() < spec.lit) {
        const k = spec.even ? 0.8 + rnd() * 0.2 : 0.55 + rnd() * 0.45;
        const warm = spec.cool && rnd() < 0.75 ? [222, 234, 255] : [255, 206 + rnd() * 30, 138 + rnd() * 40];
        const room = g.createLinearGradient(0, top, 0, top + h);
        for (const [stop, level] of [[0, 1], [0.35, 0.82], [1, 0.48]]) {
          room.addColorStop(stop, `rgb(${warm.map((v) => Math.round(v * k * level)).join(",")})`);
        }
        g.fillStyle = room;
        g.fillRect(x, top, w, h);
        if (!spec.even && rnd() < 0.3) {  // half-closed blinds
          g.fillStyle = "rgba(0, 0, 0, .7)";
          g.fillRect(x, top, w, h * (0.3 + rnd() * 0.4));
        }
      }
    }
  }
  return { colorCanvas, glowCanvas, roughCanvas, tileW: spec.cols * spec.cell, tileH: spec.rows * spec.floor };
}

/**
 * Curtain-wall glass: panes of slightly different tint inside aluminium mullions and transoms,
 * an optional opaque spandrel at each slab, and a night map of offices lit from the ceiling.
 * The third canvas carries roughness in green and metalness in blue.
 */
function paintCurtain(spec, seed) {
  const W = 1024, H = 512, rnd = seeded(seed);
  const [colorCanvas, c] = drawCanvas(W, H), [glowCanvas, g] = drawCanvas(W, H), [roughCanvas, r] = drawCanvas(W, H);
  const cw = W / spec.cols, fh = H / spec.rows, frame = Math.max(2, Math.round(cw * 0.055));
  const rgb = (value, k = 1) => `rgb(${value.map((v) => Math.max(0, Math.min(255, Math.round(v * k)))).join(",")})`;
  c.fillStyle = rgb(spec.frame);
  c.fillRect(0, 0, W, H);
  r.fillStyle = "rgb(255, 90, 215)";  // aluminium: roughness .35, metalness .85
  r.fillRect(0, 0, W, H);
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  for (let row = 0; row < spec.rows; row++) {
    const floorTop = row * fh, spandrel = (spec.spandrel || 0) * fh;
    const top = floorTop + frame, bottom = floorTop + fh - spandrel - frame;
    if (spandrel > 0) {
      c.fillStyle = rgb(spec.spandrelTint, 0.95 + rnd() * 0.1);
      c.fillRect(0, floorTop + fh - spandrel, W, spandrel);
      r.fillStyle = "rgb(255, 118, 70)";
      r.fillRect(0, floorTop + fh - spandrel, W, spandrel);
    }
    for (let col = 0; col < spec.cols; col++) {
      const x = col * cw + frame / 2, w = cw - frame, k = 0.9 + rnd() * 0.2;
      const pane = c.createLinearGradient(0, top, 0, bottom);
      // The tinted backing transmits less diffuse light than the metal frames.
      // Leave the bright part of a pane to its reflection of the actual sky.
      pane.addColorStop(0, rgb(spec.tint, k * 0.88));
      pane.addColorStop(1, rgb(spec.tint, k * 0.71));
      c.fillStyle = pane;
      c.fillRect(x, top, w, bottom - top);
      r.fillStyle = `rgb(255, ${Math.round(10 + rnd() * 14)}, 0)`;  // glass: smooth and dielectric
      r.fillRect(x, top, w, bottom - top);
      if (spec.blinds) {
        // Roller blinds behind bronze-tinted panes, often lowered in adjacent offices.
        const blind = (col + row * 5) % 11 < 4 ? 0.6 + rnd() * 0.4 : rnd() < 0.3 ? rnd() * 0.88 : 0.04;
        const height = (bottom - top) * blind;
        const brightness = 0.64 + 0.42 * rnd();
        c.fillStyle = rgb([151, 134, 121], brightness);
        c.fillRect(x, top, w, height);
        c.fillStyle = "rgba(46, 34, 29, .48)";
        c.fillRect(x, top + height - 2, w, 2);
        c.fillRect(x, top, 2, bottom - top);
        const shade = c.createLinearGradient(0, top, 0, bottom);
        shade.addColorStop(0, "rgba(22,17,16,.46)");
        shade.addColorStop(0.32, "rgba(41,29,27,.02)");
        shade.addColorStop(1, "rgba(95,103,106,.12)");
        c.fillStyle = shade;
        c.fillRect(x, top, w, bottom - top);
        if (blind < 0.1 && rnd() < 0.22) {
          c.fillStyle = "#e6dabb";
          c.fillRect(x + 5, top + 31, w - 10, 4);
        }
        r.fillStyle = "rgb(255, 73, 0)";
        r.fillRect(x, top, w, height);
      }
      if (rnd() < spec.lit) {
        const light = spec.cool && rnd() < 0.8 ? [214, 230, 255] : [255, 224, 176], level = 0.6 + rnd() * 0.4;
        const lamp = g.createLinearGradient(0, top, 0, bottom);
        lamp.addColorStop(0, rgb(light, level));
        lamp.addColorStop(0.35, rgb(light, level * 0.82));
        lamp.addColorStop(1, rgb(light, level * 0.45));
        g.fillStyle = lamp;
        g.fillRect(x, top, w, bottom - top);
        if (rnd() < 0.22) {  // lowered blinds
          g.fillStyle = "rgba(0, 0, 0, .75)";
          g.fillRect(x, top, w, (bottom - top) * (0.25 + rnd() * 0.5));
        }
      }
    }
  }
  return { colorCanvas, glowCanvas, roughCanvas, tileW: spec.cols * spec.cell, tileH: spec.rows * spec.floor };
}

/** The PolyU emblem: an interlaced red knot, drawn into a square of `size` centred at (x, y). */
const EMBLEM = emblemOutlines(16);

/** The PolyU emblem, `size` across (ring to ring), centred on x, y. */
function drawEmblem(c, x, y, size, color = "#8f1329") {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  c.fillStyle = color;
  for (const outline of EMBLEM) {
    c.beginPath();
    outline.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py)));
    c.closePath();
    c.fill();
  }
  c.restore();
}

const BEIGE = "#d9cbb1";  // the anodised aluminium of the Core A and Core P entrances

/** The bronze fascia above the main stair, seen beyond the Core A forecourt. */
function paintGateSign() {
  const [canvas, c] = drawCanvas(2048, 136);
  c.fillStyle = "#51413a";
  c.fillRect(0, 0, 2048, 136);
  c.fillStyle = "#f2eae0";
  c.textBaseline = "middle";
  c.textAlign = "center";
  c.font = "500 58px Georgia, 'Times New Roman', serif";
  c.fillText("THE HONG KONG POLYTECHNIC UNIVERSITY", 960, 68, 1340);
  c.font = "500 54px 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
  c.fillText("香港理工大學", 1800, 68, 370);
  return canvas;
}

/** Mounted lettering on the Core A portal, with the folded metal visible between letters. */
function paintPortalName() {
  const [canvas, c] = drawCanvas(512, 292);
  c.fillStyle = "#3b3631";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = "600 46px Georgia, 'Times New Roman', serif";
  c.fillText("THE HONG KONG", 256, 72);
  c.fillText("POLYTECHNIC UNIVERSITY", 256, 127, 480);
  c.font = "600 56px 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
  c.fillText("香港理工大學", 256, 190);
  return canvas;
}

function paintHotelSign(school) {
  const [canvas, c] = drawCanvas(school ? 1536 : 512, 128);
  const cx = canvas.width / 2;
  c.textAlign = "center";
  c.textBaseline = "middle";
  if (school) {
    c.fillStyle = "#242d33";
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = "#f3f0e7";
    c.font = "500 57px 'PingFang TC', 'Microsoft JhengHei', sans-serif";
    c.fillText("香港理工大學　酒店及旅遊業管理學院", cx, 40);
    c.font = "500 31px Arial, sans-serif";
    c.fillText("SCHOOL OF HOTEL AND TOURISM MANAGEMENT", cx, 98);
  } else {
    c.fillStyle = "#d7d4ca";
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = "#323537";
    c.font = "500 87px Arial, sans-serif";
    c.fillText("hotel ICON", cx, 66);
  }
  return canvas;
}

/** University Square's paving: pale granite setts, 60 cm, with dark grey triangles scattered among them. */
function paintTrianglePaving() {
  const S = 512, n = 8, cell = S / n, [canvas, c] = drawCanvas(S, S), rnd = seeded(73);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const g = 214 + Math.floor(rnd() * 16);
    c.fillStyle = `rgb(${g}, ${g}, ${g - 4})`;
    c.fillRect(i * cell, j * cell, cell, cell);
    if (rnd() < 0.3) {  // a dark half-tile, cut on the diagonal
      const x = i * cell, y = j * cell, flip = rnd() < 0.5;
      c.fillStyle = `rgb(${88 + Math.floor(rnd() * 24)}, ${92 + Math.floor(rnd() * 20)}, ${96 + Math.floor(rnd() * 20)})`;
      c.beginPath();
      if (flip) { c.moveTo(x, y); c.lineTo(x + cell, y); c.lineTo(x, y + cell); }
      else { c.moveTo(x + cell, y + cell); c.lineTo(x + cell, y); c.lineTo(x, y + cell); }
      c.closePath();
      c.fill();
    }
  }
  c.strokeStyle = "rgba(150, 150, 146, 0.6)";
  c.lineWidth = 1.5;
  for (let k = 0; k <= n; k++) {
    c.beginPath(); c.moveTo(k * cell, 0); c.lineTo(k * cell, S); c.stroke();
    c.beginPath(); c.moveTo(0, k * cell); c.lineTo(S, k * cell); c.stroke();
  }
  return canvas;
}

/** Brick paving in a zig-zag of warm reds, oranges and the odd buff brick (the Core A forecourt, Ho & Kwok Square). */
function paintBrickPaving() {
  const S = 512, u = 16, [canvas, c] = drawCanvas(S, S), rnd = seeded(29);
  c.fillStyle = "#6a3a2c";
  c.fillRect(0, 0, S, S);
  const tones = ["#b4523a", "#c4643f", "#a8472f", "#cf7a4e", "#9a4430", "#d68a5a", "#8d3c2b", "#c99a72"];
  for (let row = 0; row < S / u; row++) {
    const lean = row % 2 ? u : -u, y0 = row * u + 1, y1 = (row + 1) * u - 1;
    for (let x = -3 * u; x < S + 2 * u; x += 2 * u) {
      c.fillStyle = tones[Math.floor(rnd() * tones.length)];
      c.beginPath();
      c.moveTo(x + 1, y0); c.lineTo(x + 2 * u - 1, y0); c.lineTo(x + 2 * u - 1 + lean, y1); c.lineTo(x + 1 + lean, y1);
      c.closePath();
      c.fill();
    }
  }
  return canvas;
}

/** The lettering on the Core P brick wall: the emblem in maroon and the name in white beside it, on clear ground. */
function paintBrickPlaque() {
  const [canvas, c] = drawCanvas(1024, 256);
  drawEmblem(c, 104, 128, 172, "#7d1f3a");
  c.fillStyle = "#f6f3ee";
  c.textBaseline = "middle";
  c.font = "600 58px Georgia, 'Times New Roman', serif";
  c.fillText("THE HONG KONG", 222, 54, 790);
  c.fillText("POLYTECHNIC UNIVERSITY", 222, 126, 790);
  c.font = "600 60px 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
  c.fillText("香港理工大學", 222, 202, 790);
  return canvas;
}

/** Grey granite floor tiles, five to the repeat, each a shade apart and speckled. */
function paintGranite() {
  const S = 256, n = 5, cell = S / n, [canvas, c] = drawCanvas(S, S), rnd = seeded(61);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const g = 194 + Math.floor(rnd() * 14);
    c.fillStyle = `rgb(${g}, ${g + 2}, ${g + 5})`;
    c.fillRect(i * cell, j * cell, cell, cell);
    for (let k = 0; k < 60; k++) {
      const t = 140 + Math.floor(rnd() * 80);
      c.fillStyle = `rgba(${t}, ${t}, ${t + 4}, 0.45)`;
      c.fillRect(i * cell + rnd() * cell, j * cell + rnd() * cell, 1.6, 1.6);
    }
  }
  c.strokeStyle = "rgba(104, 108, 114, 0.55)";
  c.lineWidth = 1.2;
  for (let k = 0; k <= n; k++) {
    c.beginPath(); c.moveTo(k * cell, 0); c.lineTo(k * cell, S); c.stroke();
    c.beginPath(); c.moveTo(0, k * cell); c.lineTo(S, k * cell); c.stroke();
  }
  return canvas;
}

// A full tile covers 5.76 m, eight 72 × 36 cm slabs across and sixteen courses deep.
// Low-contrast seams and mineral flecks give a walking-scale cue, and average out in mipmaps.
const CAMPUS_PAVING_REPEAT = 5.76;
function paintCampusPaving() {
  const size = 1024, w = size / 8, h = size / 16, [canvas, c] = drawCanvas(size, size), rnd = seeded(157);
  c.fillStyle = "#96948e";
  c.fillRect(0, 0, size, size);
  for (let row = 0; row < 16; row++) {
    const offset = row % 2 ? w / 2 : 0, y = row * h;
    for (let col = 0; col < 8; col++) {
      const x = col * w + offset, stone = 178 + Math.round(rnd() * 19), warmth = Math.round(rnd() * 7) - 2;
      for (const left of x + w > size ? [x, x - size] : [x]) {
        c.fillStyle = `rgb(${stone + warmth},${stone + 1},${stone - 3 - warmth})`;
        c.fillRect(left + 0.8, y + 0.8, w - 1.6, h - 1.6);
        c.fillStyle = "rgba(247,243,230,.14)";
        c.fillRect(left + 1, y + 1, w - 2, 1.1);
        c.fillRect(left + 1, y + 2, 0.8, h - 3);
      }
    }
  }
  const image = c.getImageData(0, 0, size, size), pixels = image.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const sample = rnd(), grain = (sample - 0.5) * 9 + (sample < 0.035 ? -13 : sample > 0.975 ? 12 : 0);
    pixels[i] += grain; pixels[i + 1] += grain; pixels[i + 2] += grain;
  }
  c.putImageData(image, 0, 0);
  return canvas;
}

/** Broad, soft ambient shading under the mapped building footprints. A separate UV set
 * keeps this metre-scale shading independent of the repeating stone and the sun direction. */
function paintCampusGroundOcclusion(geometry, buildings) {
  const { min, max } = geometry.boundingBox, size = 512;
  const side = Math.max(max.x - min.x, max.z - min.z) + 16, mx = (min.x + max.x) / 2, mz = (min.z + max.z) / 2;
  const u = x => (x - mx) / side + 0.5, v = z => (mz - z) / side + 0.5;
  const position = geometry.attributes.position, uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    uv[2 * i] = u(position.getX(i));
    uv[2 * i + 1] = v(position.getZ(i));
  }
  geometry.setAttribute("uv1", new THREE.BufferAttribute(uv, 2));
  const [canvas, c] = drawCanvas(size, size);
  c.fillStyle = "#fff";
  c.fillRect(0, 0, size, size);
  c.beginPath();
  for (const volume of buildings) {
    if (volume.b > 0.35) continue;
    for (const flat of volume.r) {
      const ring = pointsOf(flat);
      ring.forEach(([x, z], i) => {
        const px = u(x) * size, py = (1 - v(z)) * size;
        if (i) c.lineTo(px, py); else c.moveTo(px, py);
      });
      c.closePath();
    }
  }
  c.shadowColor = "rgba(28,28,28,.48)";
  c.shadowBlur = 3.5 * size / side;
  c.fillStyle = "#b5b5b5";
  c.fill();
  return canvas;
}

/** The main entrance's living wall: drifts of different plants in long swathes rising across it, leaf by leaf. */
function paintLivingWall() {
  const W = 512, H = 224, [canvas, c] = drawCanvas(W, H), rnd = seeded(97);
  c.fillStyle = "#2c4628";
  c.fillRect(0, 0, W, H);
  const greens = ["#4f7d3a", "#6f9a3f", "#93b14a", "#3d6b3a", "#7e8f5a", "#5d8a52", "#a8b86a", "#6d5a78", "#4a7f5e", "#b5a84e"];
  for (let k = 0; k < 18; k++) {
    const color = greens[Math.floor(rnd() * greens.length)], y0 = rnd() * H * 1.7 - H * 0.35, slope = -0.18 - rnd() * 0.35, thick = 16 + rnd() * 30;
    c.fillStyle = color;
    for (let i = 0; i < 560; i++) {
      const x = rnd() * W, y = y0 + slope * x + (rnd() - 0.5) * thick + Math.sin(x / 38 + k) * 7;
      c.globalAlpha = 0.55 + rnd() * 0.45;
      c.beginPath();
      c.ellipse(x, y, 2.4 + rnd() * 3, 1.4 + rnd() * 2, rnd() * Math.PI, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.globalAlpha = 1;
  for (let i = 0; i < 900; i++) {
    c.fillStyle = `rgba(226, 244, 190, ${0.08 + rnd() * 0.16})`;
    c.fillRect(rnd() * W, rnd() * H, 1.5, 1.5);
  }
  return canvas;
}

/** One bay of the main entrance colonnade's bronze screen: bold diagonal bars across a dark panel. */
function paintScreen() {
  const W = 128, H = 320, [canvas, c] = drawCanvas(W, H);
  c.fillStyle = "#2a221c";
  c.fillRect(0, 0, W, H);
  c.strokeStyle = "#8c6c4d";
  c.lineWidth = 9;
  c.lineCap = "square";
  for (const [x0, y0, x1, y1] of [[8, 40, 120, 190], [120, 100, 10, 262], [10, 172, 118, 312], [70, 0, 4, 122], [62, 320, 124, 206], [124, 28, 58, 142]]) {
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();
  }
  c.strokeStyle = "#57432f";
  c.lineWidth = 5;
  c.strokeRect(2.5, 2.5, W - 5, H - 5);
  return canvas;
}

/** Paving beneath the EF/FJ arcade, lit from its two open sides. */
function paintPodiumPaving(granite) {
  const size = 256, height = size * 4, [canvas, c] = drawCanvas(size, height);
  for (let row = 0; row < 4; row++) c.drawImage(granite, 0, size * row, size, size);
  const shade = c.createLinearGradient(0, 0, 0, height);
  for (const [stop, opacity] of [[0, 0.12], [0.2, 0.40], [0.5, 0.55], [0.8, 0.40], [1, 0.12]]) {
    shade.addColorStop(stop, `rgba(44, 40, 37, ${opacity})`);
  }
  c.fillStyle = shade;
  c.fillRect(0, 0, size, height);
  return canvas;
}

/** Entrance paving: large beige tiles in a grid of red-brown brick bands, tiled every 6 m. */
function paintPaving() {
  const S = 512, [canvas, c] = drawCanvas(S, S), rnd = seeded(83), cell = S / 10, band = S / 2;
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) {
    const v = 214 + Math.floor(rnd() * 16);
    c.fillStyle = `rgb(${v}, ${v - 10}, ${v - 26})`;
    c.fillRect(i * cell, j * cell, cell, cell);
  }
  c.strokeStyle = "rgba(120, 104, 84, 0.35)";
  c.lineWidth = 1.5;
  for (let k = 0; k <= 10; k++) {
    c.beginPath(); c.moveTo(k * cell, 0); c.lineTo(k * cell, S); c.stroke();
    c.beginPath(); c.moveTo(0, k * cell); c.lineTo(S, k * cell); c.stroke();
  }
  for (const k of [0, 1]) {  // a band of brick pavers every 3 m both ways
    for (let t = 0; t < S; t += 11) {
      const shade = 140 + Math.floor(rnd() * 40);
      c.fillStyle = `rgb(${shade + 40}, ${shade - 50}, ${shade - 70})`;
      c.fillRect(k * band + 1, t + 1, 20, 9);
      c.fillRect(t + 1, k * band + 1, 9, 20);
    }
  }
  return canvas;
}

/** One photovoltaic panel: dark blue cells on a silver frame. */
function paintSolar() {
  const [canvas, c] = drawCanvas(128, 128);
  c.fillStyle = "#c7ccd2";
  c.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      c.fillStyle = (i + j) % 2 ? "#1f2e4a" : "#23365a";
      c.fillRect(4 + i * 20.2, 4 + j * 20.2, 19, 19);
    }
  }
  return canvas;
}

/** A five-pointed star of outer radius r, one point along `rotation` (radians from straight up). */
function star(c, x, y, r, rotation = 0) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 ? r * 0.382 : r, angle = rotation + (i * Math.PI) / 5;
    c.lineTo(x + Math.sin(angle) * radius, y - Math.cos(angle) * radius);
  }
  c.closePath();
  c.fill();
}

/** 李嘉誠樓 | LI KA SHING TOWER in silver letters on a transparent band (cut out with alphaTest). */
function paintTowerName(lang) {
  const [canvas, c] = drawCanvas(1152, 160);
  c.textBaseline = "middle";
  c.lineJoin = "round";
  const letter = (text, x, size, [weight, family]) => {
    c.font = `${weight} ${size}px ${family}`;
    c.lineWidth = 7;
    c.strokeStyle = "#6f665f";
    c.strokeText(text, x, 84);
    c.fillStyle = "#f1efea";
    c.fillText(text, x, 84);
  };
  c.textAlign = "center";
  if (lang === "zh") {
    [..."李嘉誠樓"].forEach((ch, i) => letter(ch, 1152 * (0.15 + i * 0.235), 116, ["600", "'Songti TC', 'STSong', 'Noto Serif TC', 'PMingLiU', serif"]));
  } else {
    const text = "LI KA SHING TOWER", font = ["500", "'Times New Roman', Georgia, serif"];
    c.font = `${font[0]} 104px ${font[1]}`;
    const widths = [...text].map((ch) => c.measureText(ch).width), gap = (1152 * 0.9 - widths.reduce((a, b) => a + b, 0)) / (text.length - 1);
    let x = 1152 * 0.05;
    [...text].forEach((ch, i) => { letter(ch, x + widths[i] / 2, 104, font); x += widths[i] + gap; });
  }
  return canvas;
}

function paintShawName(code = false) {
  const [canvas, c] = drawCanvas(code ? 200 : 960, 144);
  c.fillStyle = "#f3efdd";
  if (code) {
    c.font = "bold 130px Arial, sans-serif";
    c.fillText("VA", 2, 124);
  } else {
    c.textAlign = "right";
    c.font = "600 56px 'Songti TC', 'Noto Serif TC', serif";
    c.fillText("邵 逸 夫 樓", 948, 55);
    c.font = "bold 64px Georgia, serif";
    c.fillText("SHAW AMENITIES BUILDING", 948, 130);
  }
  return canvas;
}

function paintShawCeiling() {
  const [canvas, c] = drawCanvas(128, 128);
  c.fillStyle = "#c6c1b3";
  c.fillRect(0, 0, 128, 128);
  c.fillStyle = "#6a685f";
  c.fillRect(6, 6, 116, 116);
  c.fillStyle = "#ada99e";
  c.fillRect(11, 12, 110, 109);
  return canvas;
}

/** The university emblem alone on a transparent square, for cut-out signs. */
/** Flags at Li Ka Shing Tower: Hong Kong, China and the university. */
function paintFlag(kind) {
  const [canvas, c] = drawCanvas(300, 200);
  if (kind === "polyu") {
    c.fillStyle = "#fbfbfa";
    c.fillRect(0, 0, 300, 200);
    drawEmblem(c, 70, 100, 100);
    c.fillStyle = "#4a4d52";
    c.font = "600 25px 'PingFang TC', 'Noto Sans TC', sans-serif";
    c.textBaseline = "middle";
    c.fillText("香港理工大學", 128, 101, 160);
    return canvas;
  }
  c.fillStyle = "#de2910";
  c.fillRect(0, 0, 300, 200);
  if (kind === "cn") {  // the large star and four small ones, each pointing at it
    c.fillStyle = "#ffde00";
    star(c, 50, 50, 30);
    for (const [x, y] of [[100, 20], [120, 40], [120, 70], [100, 90]]) star(c, x, y, 10, Math.atan2(50 - x, -(50 - y)));
    return canvas;
  }
  c.save();  // Hong Kong: a white bauhinia of five swirling petals, each with a red star and stroke
  c.translate(150, 100);
  for (let k = 0; k < 5; k++) {
    c.save();
    c.rotate((k * 2 * Math.PI) / 5);
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(-26, -14, -24, -56, 4, -64);
    c.bezierCurveTo(22, -46, 18, -16, 0, 0);
    c.fill();
    c.fillStyle = "#de2910";
    star(c, 2, -40, 5);
    c.strokeStyle = "#de2910";
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(1, -6);
    c.quadraticCurveTo(-8, -20, -4, -32);
    c.stroke();
    c.restore();
  }
  c.restore();
  return canvas;
}

/** The library's white fascia: 大學圖書館 over UNIVERSITY LIBRARY. */
function paintLibraryFascia() {
  const [canvas, c] = drawCanvas(1136, 160);
  c.fillStyle = "#dadbd8";
  c.fillRect(0, 0, 1136, 160);
  c.fillStyle = "#bdbfbd";
  c.fillRect(0, 155, 1136, 5);
  c.fillStyle = "#2f3237";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = "650 64px 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
  c.fillText("大學圖書館", 568, 54);
  c.font = "600 32px 'Helvetica Neue', Arial, sans-serif";
  c.fillText("UNIVERSITY LIBRARY", 568, 116);
  return canvas;
}

/** The bilingual lintel over the University Gallery entrance. */
function paintLibraryGallerySign() {
  const [canvas, c] = drawCanvas(512, 64);
  c.fillStyle = "#5c5146";
  c.fillRect(0, 0, 512, 64);
  c.fillStyle = "#f2ede6";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = "600 26px 'Helvetica Neue', Arial, 'PingFang TC', sans-serif";
  c.fillText("UNIVERSITY GALLERY  大學展覽館", 256, 34);
  return canvas;
}

/** Raised bilingual lettering on the brick lintel of the round Core P lobby. */
function paintCorePName() {
  const [canvas, c] = drawCanvas(760, 212);
  c.textAlign = "center";
  c.fillStyle = "#eee9e1";
  c.font = "600 85px 'PingFang TC', 'Microsoft JhengHei', sans-serif";
  c.fillText("陳麗玲樓", 380, 97);
  c.font = "600 47px Arial, sans-serif";
  c.fillText("Anita Chan Lai Ling Building", 380, 176);
  return canvas;
}

/** Pools of light on the walls behind the library doors, fading away from the ceiling. */
function paintLibraryRoomLight() {
  const [canvas, c] = drawCanvas(256, 128);
  c.fillStyle = "#282828";
  c.fillRect(0, 0, 256, 128);
  for (const x of [64, 225]) {
    const wash = c.createRadialGradient(x, 8, 1, x, 8, 126);
    wash.addColorStop(0, "#efefef");
    wash.addColorStop(0.3, "#bcbcbc");
    wash.addColorStop(1, "rgba(128, 128, 128, 0)");
    c.fillStyle = wash;
    c.fillRect(0, 0, 256, 128);
  }
  return canvas;
}

/** The POLYU plinth's face: grey emblem knots and the university's name beside a small red emblem. */
function paintPlinth() {
  const [canvas, c] = drawCanvas(1024, 130);
  c.fillStyle = "#f5f5f3";
  c.fillRect(0, 0, 1024, 130);
  for (const [x, size] of [[92, 104], [612, 104], [800, 82]]) drawEmblem(c, x, 66, size, "#34373b");
  drawEmblem(c, 262, 66, 44);
  c.fillStyle = "#34373b";
  c.font = "600 21px Georgia, 'Times New Roman', serif";
  c.fillText("The Hong Kong", 296, 52);
  c.fillText("Polytechnic University", 296, 74);
  c.font = "600 18px 'PingFang TC', 'Noto Sans TC', sans-serif";
  c.fillText("香港理工大學", 296, 96);
  return canvas;
}

/**
 * Mown turf for every lawn, park and pitch, tiled every 20 m by the ground's UVs: near white so the
 * area's own (seasonal) colour shows through, in broad patches a shade lighter, darker or drier,
 * with a fine grain of blades. `stripes` mows bands across sports pitches.
 */
function paintGrass(seed, stripes = 0) {
  const S = 1024, [canvas, c] = drawCanvas(S, S), rnd = seeded(seed);
  c.fillStyle = "rgb(224, 232, 216)";
  c.fillRect(0, 0, S, S);
  const tiled = (x, y, reach, draw) => {  // draw again across each edge so the tile repeats seamlessly
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      if (x + dx > -reach && x + dx < S + reach && y + dy > -reach && y + dy < S + reach) draw(x + dx, y + dy);
    }
  };
  for (let k = 0; k < stripes; k++) {
    c.fillStyle = k % 2 ? "rgba(255, 255, 245, 0.16)" : "rgba(40, 70, 30, 0.1)";
    c.fillRect((k * S) / stripes, 0, S / stripes, S);
  }
  for (let i = 0; i < 530; i++) {  // patches: lusher, sun-bleached or trodden, then small dense tufts
    const tuft = i >= 110, x = rnd() * S, y = rnd() * S, r = tuft ? 8 + rnd() * 22 : 40 + rnd() * 190, tone = tuft ? 0.6 : rnd(), alpha = tuft ? 0.12 + rnd() * 0.12 : 0.09 + rnd() * 0.15;
    const rgb = tone < 0.4 ? "255, 255, 236" : tone < 0.78 ? "62, 96, 44" : "214, 196, 120";
    tiled(x, y, r, (px, py) => {
      const g = c.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(${rgb}, ${alpha})`);
      g.addColorStop(1, `rgba(${rgb}, 0)`);
      c.fillStyle = g;
      c.fillRect(px - r, py - r, r * 2, r * 2);
    });
  }
  for (let i = 0; i < 70000; i++) {  // blades: dark stems and bright tips a pixel or two long
    const x = Math.floor(rnd() * S), y = Math.floor(rnd() * S), v = rnd();
    c.fillStyle = v < 0.5 ? `rgba(46, 74, 34, ${0.1 + v * 0.3})` : `rgba(255, 255, 238, ${0.08 + (v - 0.5) * 0.4})`;
    c.fillRect(x, y, 1, 1 + Math.floor(rnd() * 3));
  }
  return canvas;
}

/** Foliage seen close: overlapping leaves in light and shade, tileable, grey so the crown's colour shows through. */
function paintLeaves() {
  const S = 256, [canvas, c] = drawCanvas(S, S), rnd = seeded(31);
  c.fillStyle = "rgb(112, 116, 108)";  // the shade between leaves
  c.fillRect(0, 0, S, S);
  for (let i = 0; i < 1500; i++) {
    const x = rnd() * S, y = rnd() * S, angle = rnd() * Math.PI, length = 4 + rnd() * 7, width = length * (0.36 + rnd() * 0.2);
    const v = Math.round(150 + rnd() * 105), fill = `rgb(${v - 6}, ${v}, ${v - 14})`;
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      const px = x + dx, py = y + dy;
      if (px < -length || px > S + length || py < -length || py > S + length) continue;
      c.fillStyle = fill;
      c.beginPath();
      c.ellipse(px, py, length, width, angle, 0, Math.PI * 2);
      c.fill();
    }
  }
  return canvas;
}

/** The soft shade a crown casts straight down, as an alpha map: dark at the trunk, fading out at the drip line. */
function paintTreeShade() {
  const [canvas, c] = drawCanvas(128, 128);
  c.fillStyle = "#000";
  c.fillRect(0, 0, 128, 128);
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "#fff");
  g.addColorStop(0.5, "#b0b0b0");
  g.addColorStop(1, "#000");
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  return canvas;
}

/** Grey and white pebbles for the lawn's border and the tree pits. */
function paintGravel() {
  const [canvas, c] = drawCanvas(128, 128), rnd = seeded(23);
  c.fillStyle = "#8f8d88";
  c.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 420; i++) {
    const shade = 120 + Math.floor(rnd() * 110);
    c.fillStyle = `rgb(${shade}, ${shade - 2}, ${shade - 6})`;
    c.beginPath();
    c.ellipse(rnd() * 128, rnd() * 128, 1.5 + rnd() * 2.5, 1.2 + rnd() * 1.8, rnd() * Math.PI, 0, Math.PI * 2);
    c.fill();
  }
  return canvas;
}

/** Sandstone for the boulder, with a red brushed inscription where u = 0.25 (its broad face). */
function paintBoulder() {
  const [canvas, c] = drawCanvas(512, 256), rnd = seeded(61);
  c.fillStyle = "#c6a274";
  c.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 900; i++) {
    const shade = rnd() < 0.5 ? "rgba(120, 84, 48, .10)" : "rgba(238, 214, 176, .12)";
    c.fillStyle = shade;
    c.fillRect(rnd() * 512, rnd() * 256, 2 + rnd() * 18, 1 + rnd() * 4);
  }
  c.strokeStyle = "#a8262c";
  c.lineCap = "round";
  for (let g = 0; g < 3; g++) {  // three brushed characters down the face
    const cy = 92 + g * 24;
    for (let s = 0; s < 4; s++) {
      c.lineWidth = 2 + rnd() * 2;
      c.beginPath();
      const x = 120 + (rnd() - 0.5) * 14, y = cy - 9 + rnd() * 6;
      c.moveTo(x, y);
      c.bezierCurveTo(x + (rnd() - 0.5) * 16, y + rnd() * 8, x + (rnd() - 0.5) * 16, y + 6 + rnd() * 8, x + (rnd() - 0.5) * 12, y + 10 + rnd() * 6);
      c.stroke();
    }
  }
  return canvas;
}

function paintRoof(seed, base) {
  const W = 256, rnd = seeded(seed);
  const [canvas, c] = drawCanvas(W, W);
  c.fillStyle = base;
  c.fillRect(0, 0, W, W);
  const image = c.getImageData(0, 0, W, W);
  for (let i = 0; i < image.data.length; i += 4) {
    const n = (rnd() - 0.5) * 16;
    image.data[i] += n; image.data[i + 1] += n; image.data[i + 2] += n;
  }
  c.putImageData(image, 0, 0);
  c.fillStyle = "rgba(0, 0, 0, .06)";
  for (let i = 0; i < 14; i++) c.fillRect(rnd() * W, rnd() * W, 10 + rnd() * 26, 8 + rnd() * 18);  // plant and skylights
  return canvas;
}

/** Fade every surface to transparent towards the diorama's rim (premultiplied output). */
function fadeAtRim(material, campus) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.campusShade = campus.shade;
    shader.uniforms.uCampusFade = campus.fade;
    shader.uniforms.uHotelFade = campus.hotelFade;
    shader.uniforms.uCampusSnow = campus.snow;
    if (material.defines.CAMPUS_PAVING) shader.uniforms.campusGrain = { value: campus.facades.gateBrick.material.roughnessMap };
    shader.uniforms.uSnowCover = { value: material.userData.snowCover ?? 1 };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCampusWorld;\nvarying float vCampusUp;")
      .replace("#include <project_vertex>", `#include <project_vertex>
        vec4 campusWorld = vec4( transformed, 1.0 );
        vec3 campusNormal = objectNormal;
        #ifdef USE_INSTANCING
          campusWorld = instanceMatrix * campusWorld;
          campusNormal = mat3( instanceMatrix ) * campusNormal;
        #endif
        vCampusWorld = ( modelMatrix * campusWorld ).xyz;
        vCampusUp = normalize( mat3( modelMatrix ) * campusNormal ).y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + shadeFunctions + "\nuniform vec3 uCampusFade;\nuniform vec4 uHotelFade;\nuniform float uCampusSnow;\nuniform float uSnowCover;\nvarying vec3 vCampusWorld;\nvarying float vCampusUp;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        ${surfaceWeathering}
        // Snow lies on roofs, ground and tree tops, never on walls.
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.92, 0.94, 0.97 ), uCampusSnow * uSnowCover * smoothstep( 0.45, 0.85, vCampusUp ) );`)
      .replace("#include <aomap_fragment>", "#include <aomap_fragment>\n" + shadeFragment)
      .replace("#include <dithering_fragment>", `#include <dithering_fragment>
        float campusAlpha = 1.0 - smoothstep( uCampusFade.z * 0.7, uCampusFade.z, distance( vCampusWorld.xz, uCampusFade.xy ) );
        float hotelAlpha = 1.0 - smoothstep( uHotelFade.z, uHotelFade.w, distance( vCampusWorld.xz, uHotelFade.xy ) );
        gl_FragColor *= max( campusAlpha, hotelAlpha );`);
  };
  material.customProgramCacheKey = () => "campus-rim-fade-ao-snow";
  return material;
}

const TILE = { tileW: 10, tileH: 10 };

/** A low wall around a roof edge: outside face, inside face and coping. */
function addParapet(mesher, ring, top, height, thickness, color) {
  const inner = offsetRing(ring, thickness);
  if (ringArea(inner) < 4) return;
  const hole = [...inner].reverse();
  addWalls(mesher, { r: [ring.flat()], b: top, h: top + height }, TILE, 1, color);
  addWalls(mesher, { r: [hole.flat()], b: top, h: top + height }, TILE, 1, color);
  addCap(mesher, [ring, hole], () => top + height, color);
}

/** Corners of a w×d rectangle centred on (x, z), long side along `angle`, counter-clockwise on the map. */
function rectangle(x, z, w, d, angle) {
  const ca = Math.cos(angle), sa = Math.sin(angle);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) => [x + u * ca + v * sa, z - (-u * sa + v * ca)]);
}

/** Lift rooms, chillers and tanks scattered over a flat roof (plus an optional green roof). */
function addRoofPlant(mesher, ring, top, rnd, colors, green) {
  let angle = 0, longest = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (length > longest) { longest = length; angle = Math.atan2(q[1] - p[1], q[0] - p[0]); }
  });
  const safe = offsetRing(ring, 1.8);
  if (green && ringArea(safe) > 60) addCap(mesher, [safe], () => top + 0.12, green);
  const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
  const want = Math.min(7, 1 + Math.floor(ringArea(ring) / 360));
  for (let placed = 0, tries = 0; placed < want && tries < want * 10; tries++) {
    const x = lerp(Math.min(...xs), Math.max(...xs), rnd()), z = lerp(Math.min(...zs), Math.max(...zs), rnd());
    const w = 2.4 + rnd() * 5.5, d = 1.8 + rnd() * 3.6, height = 1.1 + rnd() * 2.6;
    const corners = rectangle(x, z, w, d, angle);
    if (!corners.every((corner) => inside(corner, safe))) continue;
    const color = colors[Math.floor(rnd() * colors.length)];
    addWalls(mesher, { r: [corners.flat()], b: top, h: top + height }, TILE, 1, color);
    addCap(mesher, [corners], () => top + height, color);
    placed++;
  }
}

export class CampusScene {
  constructor(canvas, model, index, hooks = {}) {
    this.canvas = canvas;
    this.model = model;
    this.index = index;
    this.hooks = hooks;
    this.layout = { cx: 0.5, cy: 0.5, fillV: 0.8, fillH: 0.8, focus: 1 };
    this.view = { target: new THREE.Vector3(0, 18, -60), yaw: 32 * DEG, pitch: 36 * DEG, dist: 900, fov: 30 };
    this.limits = { min: 70, max: 1700 };
    this.velocity = 0;
    this.autoRotate = true;
    this.zoom = false;
    this.active = true;
    this.pointers = new Map();
    this.selected = [];
    this.hovered = null;
    this.idleSince = 0;
    this.disposables = [];
    this.clock = performance.now();
    this.frame = this.frame.bind(this);

    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, premultipliedAlpha: true });
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x9aa6b2, 0);  // always present so weather changes never recompile shaders
    this.camera = new THREE.PerspectiveCamera(30, 2, 4, 6000);
    this.fade = { value: new THREE.Vector3(model.center[0], model.center[1], model.radius * 0.93) };
    // Extend the vignette locally over the hotel and its street. The outer circle
    // is internally tangent to the ground disc, so the diorama still fades out at its edge.
    const hotel = index.get("hotel-icon");
    this.hotelFade = { value: new THREE.Vector4(0, 0, -2, -1) };
    if (hotel) {
      const x = (hotel.minX + hotel.maxX) / 2, z = (hotel.minZ + hotel.maxZ) / 2;
      const outer = model.radius - Math.hypot(x - model.center[0], z - model.center[1]);
      if (outer > 0) {
        const siteRadius = Math.hypot(hotel.maxX - hotel.minX, hotel.maxZ - hotel.minZ) / 2;
        this.hotelFade.value.set(x, z, Math.min(siteRadius + 4, outer * 0.9), outer);
      }
    }
    this.snow = { value: 0 };
    this.shade = { value: null };
    this.raycaster = new THREE.Raycaster();
    this.visibilityRay = new THREE.Raycaster();
    const square = (model.areas || []).find((area) => area.n === "University Square");
    this.lawn = square ? pointsOf(square.r[0]) : null;  // University Square, the lawn by the library
    this.lawnEye = lawnEye(this.lawn);
    this.lawnView = null;
    this.droneView = null;
    this.walkView = null;
    this.walkMeshes = [];
    this.lawnOccluders = [];

    this.buildLights();
    this.buildEnvironment();
    this.buildMaterials();
    this.collectWalkMeshes = true;
    this.buildGround();
    const { concrete, granite, podiumPaving, arcadePaving } = this.landmark;
    for (const material of [this.groundMaterial, this.roadMaterial, this.podiumPaving, this.details.street.road,
      this.roofs.campus, concrete, granite, podiumPaving, arcadePaving, this.station.gate.pSoffit]) {
      if (material) material.defines.CAMPUS_PAVING = 1;
    }
    this.details.courtyard = courtyardMaterials(this); // Shares the park's seasonal turf.
    this.buildCity();
    const bridges = this.buildFootbridges();
    const coreP = bridges?.landings.find(landing => landing.kind === "gate");
    this.buildCampus(coreP);
    if (bridges) this.buildLandings(bridges.landings, bridges);
    this.buildMainEntrance();
    this.buildStreetLights();
    this.buildSquare();
    this.buildDrone();
    this.buildGrounds();
    this.collectWalkMeshes = false;
    this.buildRooftops();
    this.shade.value = this.track(campusShadeMap(this.walkMeshes, model.center));
    this.buildTrees();
    this.buildMarkers();
    this.buildSky();
    this.buildParticles();
    this.buildRain();
    this.listen();
    if (!hooks.deferToys) this.loadToys();
  }

  /**
   * The lawn cats and dogs (spring to autumn) and the winter easter eggs (walk and drone views)
   * load after the campus itself; a page that does not ship them simply goes without.
   */
  loadToys() {
    // The standalone tour can skip both large model downloads until the first lawn visit.
    // Keep the workspace's eager loading and avoid duplicate groups on rapid season changes.
    const defer = this.hooks?.deferToys;
    this.toysLoading ||= new Set();
    const ensure = async (slot, factory) => {
      if (this[slot] || this.toysLoading.has(slot)) return;
      this.toysLoading.add(slot);
      try {
        const create = await factory();
        if (this.disposed) return;
        const toys = create(this);
        if (this.season) toys.setSeason?.(this.season);
        if (this.active === false) toys.setActive(false);
        this[slot] = toys;
        this.requestRender();
      } catch {
        if (!this.disposed && this.lawnView) this.hooks?.onToyError?.(slot);
      } finally {
        this.toysLoading.delete(slot);
      }
    };
    if (!defer || this.season !== "winter") {
      ensure("pets", async () => {
        const pets = await import("./campusPets.js");
        const data = defer ? await pets.loadPets() : null;
        return scene => pets.createPets(scene, { data });
      });
    }
    if (!defer || this.season === "winter") {
      ensure("christmas", async () => (await import("./campusChristmas.js")).createChristmas);
    }
  }

  /** Turf height of a mapped area type (grass, park…). */
  lawnHeight(type) { return (AREA_STYLE[type] || AREA_STYLE.grass).y; }

  /** Walkable surface at (x, z) within a step of `near`, or null. */
  walkGround(x, z, near) {
    if (!this.walkMeshes?.length || !this.model) return null;
    this.walkWorld ||= createWalkWorld(this.walkMeshes, this.model);
    return this.walkWorld.ground(x, z, near);
  }

  track(item) { this.disposables.push(item); return item; }

  texture(canvas, color) {
    const texture = this.track(new THREE.CanvasTexture(canvas));
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.anisotropy = this.anisotropy;
    return texture;
  }

  material(options) {
    return fadeAtRim(this.track(new THREE.MeshStandardMaterial(options)), this);
  }

  /** Physically based glass or coated metal; keeps its own reflection strength (`reflect`). */
  physical(options, reflect) {
    const material = fadeAtRim(this.track(new THREE.MeshPhysicalMaterial(options)), this);
    material.userData.reflect = reflect;
    (this.reflective ||= []).push(material);
    return material;
  }

  buildLights() {
    this.hemi = new THREE.HemisphereLight(0xdbe8ff, 0xb5a48d, 1.05);
    this.sun = new THREE.DirectionalLight(0xfff2e0, 3);
    this.sun.castShadow = true;
    const size = Math.min(this.renderer.capabilities.maxTextureSize, globalThis.innerWidth <= 820 ? 2048 : 3072);
    this.sun.shadow.mapSize.set(size, size);
    Object.assign(this.sun.shadow.camera, { left: -354, right: 354, top: 354, bottom: -354, near: 340, far: 1460 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.bias = -0.000055;
    this.sun.shadow.normalBias = 0.155;
    this.sun.shadow.radius = 2.4;
    this.sun.target.position.set(this.model.center[0], 0, this.model.center[1]);
    this.scene.add(this.hemi, this.sun, this.sun.target);
  }

  buildEnvironment() {  // a soft sky dome so glass and aluminium pick up reflections
    const sky = new THREE.Scene();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { top: { value: new THREE.Color("#7fb1ea") }, horizon: { value: new THREE.Color("#eef3f7") }, ground: { value: new THREE.Color("#8d8476") } },
      vertexShader: "varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 ground; varying vec3 vDir;
        void main() { float h = vDir.y; vec3 c = h > 0.0 ? mix(horizon, top, pow(h, 0.6)) : mix(horizon, ground, pow(-h, 0.4)); gl_FragColor = vec4(c, 1.0); }`
    }));
    sky.add(dome);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTarget = this.track(pmrem.fromScene(sky, 0.03));
    pmrem.dispose();
    dome.geometry.dispose();
    dome.material.dispose();
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.6;
  }

  buildMaterials() {
    this.facades = {};
    let seed = 11;
    for (const [kind, spec] of Object.entries(FACADES)) {
      const paint = spec.masonry ? paintMasonry : spec.curtain ? paintCurtain : paintFacade;
      const painted = paint(spec, seed += 97);
      this.facades[kind] = { tileW: painted.tileW, tileH: painted.tileH };
      const surface = this.texture(painted.roughCanvas, false);
      const maps = {
        map: this.texture(painted.colorCanvas, true), roughnessMap: surface, roughness: 1
      };
      if (spec.masonry) {
        this.facades[kind].material = this.material({ ...maps, bumpMap: surface, bumpScale: spec.bump });
        if (spec.masonry === "brick") this.facades[kind].material.defines.CAMPUS_CLAY = 1;
        continue;
      }
      maps.emissiveMap = this.texture(painted.glowCanvas, true);
      maps.emissive = 0xffffff;
      maps.emissiveIntensity = 0;
      if (spec.curtain) {
        this.facades[kind].material = this.physical({ ...maps, metalnessMap: surface, metalness: 1, ior: 1.85,
          specularIntensity: 1, clearcoat: 0.55, clearcoatRoughness: 0.075 }, spec.blinds ? 0.71 : 2.2);
      } else if (spec.skip === 1) {
        this.facades[kind].material = this.material(maps);
      } else {
        this.facades[kind].material = this.physical({ ...maps, clearcoatMap: surface, clearcoat: 0.8, clearcoatRoughness: 0.12,
          metalness: kind === "itower" ? 0.18 : 0, vertexColors: kind === "city" }, 1.06);
      }
    }
    const roof = this.texture(paintRoof(5, "#a39b91"), true);
    this.roofs = {
      campus: this.material({ map: roof, roughness: 0.96, color: 0xffffff }),
      white: this.material({ color: 0xf1f3f5, roughness: 0.6, metalness: 0.1 }),
      city: this.material({ map: this.texture(paintRoof(9, "#cbc6bf"), true), vertexColors: true, roughness: 0.95 })
    };
    const granite = paintGranite();
    this.landmark = {
      louvre: this.physical({ color: 0xf4f6f8, roughness: 0.26, metalness: 0.12, clearcoat: 0.6, clearcoatRoughness: 0.12 }, 1.1),
      concrete: this.material({ color: 0xb3b0a9, roughness: 0.93 }),
      stone: this.material({ color: 0xe6dfd2, roughness: 0.75 }),
      granite: this.material({ map: this.texture(granite, true), roughness: 0.7 }),
      podiumPaving: this.material({ map: this.texture(paintPodiumPaving(granite), true), roughness: 0.82 }),
      arcadePaving: this.material({ map: this.texture(paintArcadeFloor(granite), true), roughness: 0.86 }),
      metal: this.material({ color: 0x8d939b, roughness: 0.35, metalness: 0.75 }),
      zSpandrel: this.material({ color: 0xa4acac, roughness: 0.68, metalness: 0.22 }),
      zFoliage: this.material({ color: 0x546447, roughness: 0.96 })
    };
    this.overlay = this.track(new THREE.MeshBasicMaterial({
      color: 0xff7a59, transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    }));
    this.hoverOverlay = this.track(this.overlay.clone());
    this.hoverOverlay.color.set(0xffffff);
    this.hoverOverlay.opacity = 0.14;
    this.waterNormals = this.texture(paintWaterNormals(), false);
    this.buildDetailMaterials();
  }

  /** Materials for Li Ka Shing Tower, the library and University Square, keyed by their part names. */
  buildDetailMaterials() {
    const f = this.facades, l = this.landmark;
    const painted = (canvas, options = {}) => this.material({ map: this.texture(canvas, true), roughness: 0.6, ...options });
    const cutout = (canvas, options = {}) => painted(canvas, { alphaTest: 0.5, side: THREE.DoubleSide, ...options });
    const lit = (material, tint = 0xfff4e0, map = material.map) => {  // lights and signs switched on after dark (see applyLook)
      Object.assign(material, { emissive: new THREE.Color(tint), emissiveMap: map, emissiveIntensity: 0 });
      (this.signs ||= []).push(material);
      return material;
    };
    const flag = (kind) => painted(paintFlag(kind), { side: THREE.DoubleSide, roughness: 0.85 });
    const emblem = this.material({ color: 0xa11a33, roughness: 0.4, metalness: 0.05 }), red = this.material({ color: 0xbb2038, roughness: 0.42, metalness: 0.05 });
    this.station = stationMaterials(this, lit);
    this.leafSpray = cutout(paintLeafSprays(), { alphaTest: 0.38, roughness: 0.91 });
    this.details = {
      hotel: {
        glass: f.hotelGlass.material, panel: f.hotelPanel.material, atrium: f.zGlass.material, metal: l.metal,
        copper: this.material({ color: 0x895e4b, roughness: 0.56, metalness: 0.38 }),
        dark: this.material({ color: 0x394750, roughness: 0.62 }), roof: this.roofs.campus, deck: l.stone,
        pool: this.physical({ color: 0x257e87, roughness: 0.17, clearcoat: 0.9, ior: 1.333,
          normalMap: this.waterNormals, normalScale: new THREE.Vector2(0.31, 0.31) }, 1.1),
        green: l.zFoliage, gold: lit(this.material({ color: 0xc6a36a, roughness: 0.37, metalness: 0.48 }), 0xffcf80),
        hotelSign: painted(paintHotelSign(false)), schoolSign: lit(painted(paintHotelSign(true)))
      },
      tower: {
        brick: f.mBrick.material, ribbon: f.mGlass.material, white: this.roofs.white, slab: f.mSlab.material, drum: f.mDrum.material,
        roof: this.roofs.campus, concrete: l.concrete, plum: f.mPlum.material, emblem,
        stairStone: l.granite, stairRiser: this.material({ color: 0xb4aca3, roughness: 0.88 }),
        lobbyGlass: this.physical({ color: 0x65777b, roughness: 0.16, ior: 1.5, transparent: true, opacity: 0.61, depthWrite: false }, 0.95),
        doorFrame: this.material({ color: 0x818988, roughness: 0.4, metalness: 0.36 }),
        nameZh: lit(cutout(paintTowerName("zh"), { roughness: 0.3, metalness: 0.65 })), nameEn: lit(cutout(paintTowerName("en"), { roughness: 0.3, metalness: 0.65 })),
        flagHK: flag("hk"), flagCN: flag("cn"), flagPolyU: flag("polyu"), metal: this.material({ color: 0xdfe2e5, roughness: 0.35, metalness: 0.6 })
      },
      library: {
        brick: f.gateBrick.material, slot: lit(this.physical({ color: 0x33393b, roughness: 0.26, metalness: 0.15 }, 0.8), 0x796a55, f.mDrum.material.emissiveMap),
        glass: this.physical({ color: 0x78817d, roughness: 0.17, transparent: true, opacity: 0.56, depthWrite: false }, 0.95),
        white: this.roofs.white, roof: this.roofs.campus, concrete: l.concrete, emblem,
        fascia: lit(painted(paintLibraryFascia(), { roughness: 0.55 })), gallery: lit(painted(paintLibraryGallerySign())),
        skylight: lit(this.physical({ color: 0x7794a4, roughness: 0.2, metalness: 0.24, clearcoat: 0.3 }, 1.05), 0xa9a59b, f.mDrum.material.emissiveMap),
        stone: l.stone, frame: lit(this.material({ color: 0x4e514f, roughness: 0.42, metalness: 0.25 }), 0x665843),
        shade: this.material({ color: 0x676664, roughness: 0.89 }), riser: this.material({ color: 0xb6aca0, roughness: 0.87 }),
        green: l.zFoliage, lamp: lit(this.material({ color: 0xecede7, roughness: 0.6 }), 0xffdfa8),
        inner: lit(this.material({ color: 0xb3b0a9, roughness: 0.93 }), 0xffcf95, this.texture(paintLibraryRoomLight(), false)),
        column: lit(this.material({ color: 0xb3b0a9, roughness: 0.93 }), 0x85745a)
      },
      square: {
        stone: l.stone, white: this.roofs.white, red, plinth: painted(paintPlinth(), { roughness: 0.5 }),
        gravel: this.material({ map: this.texture(paintGravel(), true), roughness: 1 }), timber: this.material({ color: 0x9a6a44, roughness: 0.8 }),
        dark: this.material({ color: 0x2c2c30, roughness: 0.5, metalness: 0.3 }),
        membrane: this.material({ color: 0xf7f7f4, emissive: 0xffffff, emissiveIntensity: 0.06, roughness: 0.7, side: THREE.DoubleSide, transparent: true, opacity: 0.94 }),
        paving: this.material({ map: this.texture(paintTrianglePaving(), true), roughness: 0.78 })
      },
      corePLobby: {
        brick: f.gateBrick.material, white: this.roofs.white, metal: l.metal, interior: l.concrete,
        door: this.material({ color: 0x473930, roughness: 0.48, metalness: 0.18 }),
        exit: this.material({ color: 0x166e4e, emissive: 0x19412b, roughness: 0.58 }),
        name: lit(cutout(paintCorePName(), { roughness: 0.54 })), ...this.station.lobby
      },
      boulder: this.material({ map: this.texture(paintBoulder(), true), roughness: 0.85 })
    };
    Object.assign(this.details.library, createLibraryStreetMaterials(this, { painted, lit, drawCanvas, drawEmblem, paintMasonry }));
    const shawFrame = this.details.library.frame;
    this.details.shawAmenities = {
      brick: f.gateBrick.material, glass: f.ribbon.material, frame: shawFrame, metal: l.metal,
      concrete: l.concrete, soffit: painted(paintShawCeiling(), { roughness: 0.94 }),
      granite: l.granite, paving: painted(paintPaving(), { roughness: 0.88 }),
      canopy: this.material({ color: 0xb5c0c3, roughness: 0.45, metalness: 0.22 }),
      rail: this.material({ color: 0x985533, roughness: 0.55, metalness: 0.21 }),
      green: l.zFoliage, roof: this.roofs.campus, name: cutout(paintShawName()), code: cutout(paintShawName(true)),
      asphalt: this.material({ color: 0x696967, roughness: 0.97 }), yellow: this.material({ color: 0xd8a543, roughness: 0.88 }),
      lobby: lit(this.physical({ map: f.ribbon.material.map, color: 0x9da3a0, roughness: 0.31, metalness: 0.08, clearcoat: 0.42 },
        0.82), 0xf1c68d, f.ribbon.material.emissiveMap)
    };
    const hallSurfaces = {
      brick: f.gateBrick.material, glass: this.details.library.slot, frame: shawFrame, stone: l.concrete,
      paving: l.granite, red: this.material({ color: 0x893b3c, roughness: 0.65 }),
      roof: this.material({ map: this.texture(paintRoof(54, "#83a5a0"), true), roughness: 0.9 }),
      court: painted(paintShawCourt(), { roughness: 0.86 }), mesh: cutout(paintShawFence())
    };
    this.details.shawHalls = Object.fromEntries(["fong-shu-chuen-hall", "VS"].map(id =>
      [id, { ...hallSurfaces, sign: cutout(paintShawHallSign(id)) }]));
    this.details.arcade = {
      brick: f.gateBrick.material, glass: f.ribbon.material, roof: this.roofs.campus, metal: l.metal,
      concrete: l.concrete, paving: l.arcadePaving, ribs: l.stone, soffit: l.concrete,
      trim: shawFrame, lobby: this.details.shawAmenities.lobby, timber: this.details.square.timber,
      leafSpray: this.leafSpray, panes: f.teaching.material, joint: this.material({ color: 0x50362e, roughness: 0.79 }), tint: this.details.library.slot,
      grille: painted(paintRooftopScreen(), { side: THREE.DoubleSide, transparent: true, depthWrite: false, metalness: 0.34 }),
      lui: lit(cutout(paintCampusName("DE"), { alphaTest: 0.29 })),
      yip: lit(cutout(paintCampusName("TU"), { alphaTest: 0.29 })),
      communal: lit(cutout(paintCampusName("S"), { alphaTest: 0.32 })),
      hedge: painted(paintLeaves(), { color: 0x528249, roughness: 0.9 }), lamp: this.details.library.lamp,
      pillar: this.station.gate.pColumn,
      ...gardenMaterials(this, { drawCanvas, drawEmblem, cutout })
    };
    this.details.coreLobby = {
      upper: f.core.material, roof: this.roofs.campus, brick: f.gateBrick.material, glass: f.ribbon.material,
      metal: l.metal, frame: shawFrame, ceiling: this.details.shawAmenities.soffit, paving: l.granite,
      letters: lit(cutout(paintCoreLetters())), notices: painted(paintCoreNotices()),
      white: this.roofs.white, university: lit(cutout(paintCampusName("drum"), { alphaTest: 0.26 }))
    };
    this.details.coveredLinks = {
      paving: this.details.shawAmenities.paving, canopy: this.details.shawAmenities.canopy, steel: l.metal,
      skylight: this.details.library.skylight, concrete: l.concrete, brick: f.gateBrick.material
    };
    this.details.street = {
      blue: this.material({ color: 0x73b3d5, roughness: 0.55 }), edge: this.material({ color: 0x476c84, roughness: 0.48 }),
      concrete: l.concrete, ceiling: this.roofs.white, metal: l.metal, lamp: this.details.library.lamp,
      stop: painted(paintBusStop()), brick: f.gateBrick.material, hedge: this.details.arcade.hedge, leafSpray: this.leafSpray,
      road: this.material({ color: 0x747577, roughness: 0.93 }), paint: this.roofs.white, stone: l.granite
    };
  }

  buildGround() {
    const [cx, cz] = this.model.center;
    const ground = new THREE.Mesh(this.track(new THREE.CircleGeometry(this.model.radius, 160)),
      this.groundMaterial = this.material({ color: 0xcbc5ba, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, 0, cz);
    ground.receiveShadow = true;
    this.scene.add(ground);

    const podium = new Mesher();
    for (const flat of this.model.campus) addCap(podium, [pointsOf(flat)], () => 0.24, null, CAMPUS_PAVING_REPEAT);
    if (podium.count) {
      const geometry = podium.geometry();
      const stone = this.texture(paintCampusPaving(), true), front = signFrame(this.lawn)?.W;
      if (front) stone.rotation = Math.atan2(-front.uz, front.ux);
      const occlusion = this.texture(paintCampusGroundOcclusion(geometry, this.model.buildings), false);
      occlusion.channel = 1;
      occlusion.wrapS = occlusion.wrapT = THREE.ClampToEdgeWrapping;
      const paving = this.podiumPaving = this.material({ map: stone, aoMap: occlusion, aoMapIntensity: 0.78, roughness: 0.88 });
      paving.userData.snowCover = 0.42;
      this.addMesh(geometry, paving, { receive: true });
    }

    this.areaMaterials = {};
    const meshers = {};
    for (const area of this.model.areas) {
      const style = AREA_STYLE[area.t];
      if (!style) continue;
      const mesher = meshers[area.t] ||= new Mesher();
      addCap(mesher, area.r.map(pointsOf), () => style.y, null, 20);
      if (area.t === "track") {  // the green infield of a running track
        const rings = area.r.map(pointsOf);
        const outer = rings[0];
        const [mx, mz] = outer.reduce((s, p) => [s[0] + p[0] / outer.length, s[1] + p[1] / outer.length], [0, 0]);
        const infield = (meshers.pitch ||= new Mesher());
        addCap(infield, [outer.map(([x, z]) => [mx + (x - mx) * 0.8, mz + (z - mz) * 0.74])], () => 0.46, null, 20);
      }
    }
    const turf = { grass: 0, park: 0, wood: 0, pitch: 8 };  // mown turf (pitches in stripes), tinted by the area's colour
    const turfMaps = {};
    for (const [type, mesher] of Object.entries(meshers)) {
      const style = AREA_STYLE[type];
      const map = type in turf ? (turfMaps[turf[type]] ||= this.texture(paintGrass(61 + turf[type], turf[type]), true)) : null;
      const material = type === "pool" || type === "water"
        ? this.physical({ color: type === "pool" ? 0x487f82 : 0x447173, normalMap: this.waterNormals, normalScale: new THREE.Vector2(0.56, 0.56), ior: 1.333, roughness: 0.14 }, 1.6)
        : this.material({ color: new THREE.Color(style.color), map, roughness: map ? 1 : 0.95 });
      this.areaMaterials[type] = material;
      if (map && type !== "pitch") material.defines.CAMPUS_TURF = 1;
      this.addMesh(mesher.geometry(), material, { receive: true });
    }

    const roads = new Mesher(true);
    const asphalt = new THREE.Color("#6b6e74"), deck = new THREE.Color("#a7a39c"), ballast = new THREE.Color("#8c837a");
    const pillars = new Mesher(true);
    for (const road of this.model.roads) {  // slip roads and ramps carry a height per point (ys)
      const points = pointsOf(road.p);
      addRibbon(roads, points, road.w, road.ys || road.y || 0.55, asphalt, road.y ? deck : null);
      if (road.y) {
        let walked = 0;
        for (let i = 1; i < points.length; i++) {
          const length = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
          for (let s = 38 - walked % 38; s < length; s += 38) {
            const t = s / length, y = road.ys ? lerp(road.ys[i - 1], road.ys[i], t) : road.y;
            if (y > 3.5) addBox(pillars, lerp(points[i - 1][0], points[i][0], t), lerp(points[i - 1][1], points[i][1], t), 1.8, y - 1.4, deck);
          }
          walked += length;
        }
      }
    }
    const paint = new THREE.Color("#f1f0ea");
    for (const road of this.model.roads) {  // lane markings on the main roads
      if (road.w < 8) continue;
      const points = pointsOf(road.p), y = road.ys ? road.ys.map((h) => h + 0.05) : (road.y || 0.55) + 0.05;
      addDashes(roads, points, y, 0.22, 3, 9, paint);
      for (const side of [-1, 1]) addRibbon(roads, offsetPolyline(points, side * (road.w / 2 - 0.7)), 0.16, y, paint);
    }
    for (const rail of this.model.rails) addRibbon(roads, pointsOf(rail), 3.4, 0.62, ballast);
    const roadMaterial = this.roadMaterial = this.material({ vertexColors: true, roughness: 0.92, emissive: 0x6b4a24, emissiveIntensity: 0 });
    roadMaterial.userData.snowCover = 0.5;  // traffic keeps the roads half clear
    this.addMesh(roads.geometry(), roadMaterial, { receive: true });
    this.addMesh(pillars.geometry(), roadMaterial, { cast: true, receive: true });
  }

  /**
   * Footbridges (天桥) from OpenStreetMap that cross a road: a concrete deck on piers with
   * parapets; covered ones get a white canopy and light glass sides. OSM layers decide which roads
   * pass beneath (the Hung Hom footbridge runs under the bypass), bridges joined end to end share
   * one level, and a bridge tagged with the floor it serves sits at that floor (the Main Campus–
   * Block Z footbridge is level 2, about 8.6 m, running into Block Z's glazed gateway bridge). Where
   * a bridge lands, the Hung Hom one comes in under the Core P entrance canopy and the Block Z one
   * ends on a landing by the Innovation Tower with an escalator down; other free ends reach a little
   * further so they tuck into what they meet.
   */
  buildFootbridges() {
    const roads = this.model.roads.map((road) => ({ points: pointsOf(road.p), lift: road.y || 0, y: road.y || 0.55, ys: road.ys, w: road.w }));
    const crossing = (a, b, c, d) => {  // how far along c→d the segment a→b crosses it, or -1
      const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      const ca = cross(c, d, a), cb = cross(c, d, b), ac = cross(a, b, c), ad = cross(a, b, d);
      return ca * cb < 0 && ac * ad < 0 ? ac / (ac - ad) : -1;
    };
    const gap = (p, a, b) => {
      const dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
    };
    const near = (p, q, tolerance = 1.5) => Math.hypot(p[0] - q[0], p[1] - q[1]) < tolerance;
    const onRoad = (p) => roads.some((road) => road.points.some((q, j) => j > 0 && gap(p, road.points[j - 1], q) < road.w / 2 + 0.6));
    const ground = (p) => !this.occupied(p) && !onRoad(p);

    const bridges = [];
    for (const walk of this.model.walks || []) {
      const points = pointsOf(walk.p);
      let spans = false, over = 0.55;
      for (let i = 1; i < points.length; i++) {
        for (const road of roads) {
          for (let j = 1; j < road.points.length; j++) {
            const t = crossing(points[i - 1], points[i], road.points[j - 1], road.points[j]);
            if (t < 0) continue;
            spans = true;
            if (road.lift < walk.layer * 6.5 - 0.1) over = Math.max(over, road.ys ? lerp(road.ys[j - 1], road.ys[j], t) : road.y);
          }
        }
      }
      if (!spans) continue;  // only bridges that actually span a road
      bridges.push({ walk, points, width: walk.covered ? 4.2 : 3.2,
        y: walk.level != null ? walk.level * 4.3 : Math.max(4.3 * walk.layer, over + 6.2) });
    }
    const root = bridges.map((_, i) => i), find = (i) => (root[i] === i ? i : (root[i] = find(root[i])));
    const ends = (bridge) => [bridge.points[0], bridge.points.at(-1)];
    bridges.forEach((a, i) => bridges.forEach((b, j) => {
      if (i < j && ends(a).some((p) => ends(b).some((q) => near(p, q)))) root[find(i)] = find(j);
    }));
    const level = new Map();
    bridges.forEach((bridge, i) => level.set(find(i), Math.max(level.get(find(i)) ?? 0, bridge.y)));

    const rings = (id) => (this.index.get(id)?.volumes || []).map((volume) => pointsOf(volume.r[0]));
    const closest = (point, list) => {  // nearest point on any of the rings' edges
      let best = null;
      for (const ring of list) {
        ring.forEach((a, k) => {
          const b = ring[(k + 1) % ring.length], dx = b[0] - a[0], dz = b[1] - a[1];
          const t = clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
          const q = [a[0] + dx * t, a[1] + dz * t], d = Math.hypot(q[0] - point[0], q[1] - point[1]);
          if (!best || d < best.d) best = { d, point: q, ring, k };
        });
      }
      return best;
    };
    const landings = [];
    const stair = this.model.origin && this.index.has("P") ? CORE_P.down.map(p => this.localPoint(p)) : null;
    const stairHead = stair && ground(stair[1]) ? corePStairHead(stair).ring : null;
    const deck = new Mesher(true), canopy = new Mesher(true), sides = new Mesher(), piers = new Mesher(true);
    const concrete = new THREE.Color("#bdb9b2"), white = new THREE.Color("#eef0f2"), railSteel = new THREE.Color("#899198");
    const arches = [];
    for (const [i, bridge] of bridges.entries()) {
      const y = level.get(find(i)), points = bridge.points.map((p) => [...p]), width = bridge.width, cut = [0, 0];
      const endNormals = [null, null];
      const openings = [];
      let arched = false;
      for (const [end, next] of [[0, 1], [points.length - 1, points.length - 2]]) {
        const p = points[end], q = points[next];
        const neighbors = bridges.filter((other, j) => j !== i && ends(other).some(r => near(p, r)));
        if (neighbors.length) {
          // Both ways share this mitred edge at a bend. Square-ended roofs used to leave a
          // triangular notch above the Core P stair landing, with a matching gap in the deck.
          const [other] = neighbors;
          if (neighbors.length === 1 && other.width === width) {
            const onward = near(p, other.points[0]) ? other.points[1] : other.points.at(-2);
            const a = edge(q, p), b = edge(p, onward), divisor = 1 + a.ux * b.ux + a.uz * b.uz;
            if (divisor > 0.5) {
              const scale = (end ? 1 : -1) / divisor;
              endNormals[end ? 1 : 0] = [(a.uz + b.uz) * scale, -(a.ux + b.ux) * scale];
            }
          }
          continue;
        }
        const length = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1, dir = [(p[0] - q[0]) / length, (p[1] - q[1]) / length];
        const atP = closest(p, rings("P")), atV = closest(p, rings("V"));
        if (bridge.walk.level == null && stair && atP && atP.d < 8 && rings("L").length) {
          const a = atP.ring[atP.k], b = atP.ring[(atP.k + 1) % atP.ring.length];
          const ahead = (p[0] - a[0]) * (a[1] - b[1]) + (p[1] - a[1]) * (b[0] - a[0]) > 0;
          const local = point => this.localPoint(point);
          const right = CORE_P.right.map(local);
          const roundCore = this.index.get("core-P");
          if (roundCore) right.push(centroid(pointsOf(roundCore.volumes[0].r[0])));
          const gate = buildCorePGate({ end: p, dir, deck: y, width, face: ahead ? [a, b] : [b, a],
            up: local(CORE_P.up), down: stair, routes: { fork: local(CORE_P.fork), leftTurn: local(CORE_P.leftTurn),
              library: CORE_P.library.map(local), right }, ground, inside: point => this.occupied(point), brick: this.facades.gateBrick });
          landings.push({ kind: "gate", gate, deck: y, width });
          openings.push(gate.concourse);
          cut[end ? 1 : 0] = 7;  // its own roof stops where the entrance's glass takes over
          continue;
        }
        if (bridge.walk.level != null && atV && atV.d < 8) {
          const into = [atV.point[0] - p[0], atV.point[1] - p[1]], d = Math.hypot(...into) || 1;
          landings.push({ kind: "escalator", end: [...p], dir, deck: y, width, podium: [atV.point[0] + into[0] / d * 1.5, atV.point[1] + into[1] / d * 1.5] });
          arched = true;  // the Block Z footbridge, which leaps the roads on a pair of white arches
          continue;
        }
        points[end] = [p[0] + dir[0] * 2.5, p[1] + dir[1] * 2.5];
      }
      let span = null;
      if (arched) {  // from a little before the first road it crosses to a little past the last
        const at = [];
        let run = 0;
        for (let k = 1; k < points.length; k++) {
          const a = points[k - 1], b = points[k], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
          for (const road of roads) for (let j = 1; j < road.points.length; j++) {
            const t = crossing(road.points[j - 1], road.points[j], a, b);
            if (t >= 0) at.push(run + t * length);
          }
          run += length;
        }
        if (at.length) span = [Math.max(4, Math.min(...at) - 9), Math.min(run - 4, Math.max(...at) + 9)];
      }
      // The top landing straddles the junction of two mapped bridge segments. Use its actual
      // outline on both so the concrete parapet and the screen leave the same opening.
      if (stairHead && bridge.walk.level == null && ends(bridge).some(p => near(p, stair[0], 6))) openings.push(stairHead);
      addRibbon(deck, points, width, y, concrete, concrete, { openings, endNormals });
      let walked = 0;
      for (let k = 1; k < points.length; k++) {
        const length = Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]);
        for (let s = 22 - walked % 22; s < length; s += 22) {
          if (span && walked + s > span[0] - 4 && walked + s < span[1] + 4) continue;  // the arches carry it here
          const foot = [lerp(points[k - 1][0], points[k][0], s / length), lerp(points[k - 1][1], points[k][1], s / length)];
          if (!onRoad(foot)) addBox(piers, foot[0], foot[1], 0.9, y - 1.4, concrete);
        }
        walked += length;
      }
      if (span) arches.push({ points, y, width, span });
      if (bridge.walk.covered) {
        const cutEnd = (line, metres) => {  // the polyline less `metres` off its end
          const out = line.map((point) => [...point]);
          for (let left = metres; left > 0 && out.length > 1;) {
            const a = out[out.length - 2], b = out[out.length - 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (l > left) { out[out.length - 1] = [b[0] + ((a[0] - b[0]) * left) / l, b[1] + ((a[1] - b[1]) * left) / l]; left = 0; }
            else { out.pop(); left -= l; }
          }
          return out;
        };
        const roofed = cutEnd(cutEnd(points, cut[1]).reverse(), cut[0]).reverse();
        const roofNormals = endNormals.map((normal, i) => cut[i] ? null : normal);
        addRibbon(canopy, roofed, width + 0.8, y + 2.8, white, undefined, { endNormals: roofNormals });
        for (const side of [-1, 1]) {
          const edge = offsetPolyline(roofed, side * width / 2, roofNormals);
          for (let k = 1; k < edge.length; k++) {
            const a = edge[k - 1], b = edge[k];
            bridgePanel(sides, [a[0], y + 1.1, a[1]], [b[0], y + 1.1, b[1]], 1.7, undefined, openings);
            if (openings.length) {
              // Uprights carry the station-side roof up to the campus canopy. Leave the two
              // pedestrian openings clear, including where the side stair meets the bend.
              const length = Math.hypot(b[0] - a[0], b[1] - a[1]), bays = Math.max(1, Math.round(length / 3.6));
              for (let post = 0; post < bays; post++) {
                const t = (post + 0.5) / bays, x = lerp(a[0], b[0], t), z = lerp(a[1], b[1], t);
                if (openings.some(ring => inside([x, z], ring))) continue;
                const radius = 0.09, square = [x - radius, z + radius, x + radius, z + radius, x + radius, z - radius, x - radius, z - radius];
                addWalls(piers, { r: [square], b: y + 1.1, h: y + 2.8 }, { tileW: 1, tileH: 1 }, 1, railSteel);
              }
            }
          }
        }
      }
    }
    if (!deck.count) return;
    const solid = this.material({ vertexColors: true, roughness: 0.85 });
    this.addMesh(deck.geometry(), solid, { cast: true, receive: true, walkLink: true });
    this.addMesh(piers.geometry(), solid, { cast: true, receive: true });
    const glass = this.physical({
      color: 0xc4dbe6, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false
    }, 1.2);
    if (canopy.count) {
      this.addMesh(canopy.geometry(), this.material({ vertexColors: true, roughness: 0.45, metalness: 0.2, side: THREE.DoubleSide }), { cast: true, receive: true });
      this.addMesh(sides.geometry(), glass);
    }
    for (const arch of arches) this.buildArches(arch, onRoad);
    return { landings, ground, glass };
  }

  /** Materials for the entrances, in GATE_PARTS order of names; made once and shared. */
  gateMaterials() {
    if (this.entranceMaterials) return this.entranceMaterials;
    const f = this.facades;
    // Light lines, downlights, lamps, the emblems and the lettering come on after dark (see applyLook).
    const glow = (material) => ((this.signs ||= []).push(material), material);
    const led = glow(this.material({ color: 0xfffaf0, emissive: 0xfff0d2, emissiveIntensity: 0, roughness: 0.3 }));
    const lettered = (canvas) => { const map = this.texture(canvas, true); return glow(this.material({ map, emissive: 0xfff4e0, emissiveMap: map, emissiveIntensity: 0, roughness: 0.5 })); };
    const leaves = this.texture(paintLeaves(), true);
    const lining = this.texture(paintInnovationLining(), true);
    this.entranceMaterials = {
      brick: f.gateBrick.material, white: this.roofs.white, stone: this.landmark.stone,
      glass: this.bridgeGlass || this.physical({ color: 0xc4dbe6, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }, 1.2),
      red: this.material({ color: 0xb3202f, roughness: 0.42, metalness: 0.15 }),
      sign: lettered(paintGateSign()), emblem: glow(this.material({ color: 0xa11a33, emissive: 0xff1f3d, emissiveIntensity: 0, roughness: 0.4, metalness: 0.05 })),
      solar: this.material({ map: this.texture(paintSolar(), true), roughness: 0.3, metalness: 0.45 }),
      steel: this.material({ color: 0x9aa1a9, roughness: 0.35, metalness: 0.7, side: THREE.DoubleSide }),
      beige: this.material({ color: new THREE.Color(BEIGE), roughness: 0.42, metalness: 0.25 }),
      tread: this.material({ color: 0x95493a, roughness: 0.85 }),
      paving: this.material({ map: this.texture(paintPaving(), true), roughness: 0.82 }),
      shrub: this.material({ map: leaves, color: 0x5b9445, roughness: 0.9 }),
      bloomWarm: this.material({ color: 0xf0a92e, roughness: 0.7 }),
      bloomCool: this.material({ color: 0xb36ccf, roughness: 0.7 }),
      led, name: this.material({ map: this.texture(paintPortalName(), true), alphaTest: 0.24, roughness: 0.46, metalness: 0.2 }),
      living: this.material({ map: this.texture(paintLivingWall(), true), roughness: 0.95 }),
      water: this.physical({ color: 0x254d51, normalMap: this.waterNormals, normalScale: new THREE.Vector2(0.32, 0.32), roughness: 0.105, ior: 1.333 }, 1.6),
      screen: this.material({ map: this.texture(paintScreen(), true), roughness: 0.5, metalness: 0.55 }),
      bronze: this.material({ color: 0x4a3a2e, roughness: 0.42, metalness: 0.6 }),
      window: this.physical({ color: 0x1a2731, roughness: 0.08, metalness: 0.65 }, 1.3),
      jet: this.material({ color: 0xf2f9ff, emissive: 0xcfe7f4, emissiveIntensity: 0.45, transparent: true, opacity: 0.62, roughness: 0.1, depthWrite: false }),
      redLeaf: this.material({ map: leaves, color: 0xc0542e, roughness: 0.88 }),
      plaque: (() => { const map = this.texture(paintBrickPlaque(), true); return glow(this.material({ map, alphaTest: 0.4, emissive: 0xfff4e0, emissiveMap: map, emissiveIntensity: 0, roughness: 0.4 })); })(),
      pillar: this.material({ color: 0x737980, roughness: 0.34, metalness: 0.5 }),
      shade: this.material({ color: 0x24262a, roughness: 0.95 }),
      granite: this.landmark.granite,
      ...this.station.gate, leafSpray: this.leafSpray,
      vMark: this.material({ map: this.texture(paintInnovationMark(), true), alphaTest: 0.35, roughness: 0.46,
        emissive: 0xfff9e8, emissiveIntensity: 0.64 }),
      vLining: this.material({ map: lining, roughness: 0.8, emissiveMap: lining,
        emissive: 0xffe5cd, emissiveIntensity: 0.59 }),
      lawn: this.areaMaterials?.grass || this.material({ color: 0x8fbd62, roughness: 1 }),
      pavers: this.material({ map: this.texture(paintBrickPaving(), true), roughness: 0.85 })
    };
    return this.entranceMaterials;
  }

  /** A [latitude, longitude] in the model's local metres, projected as tools/build_campus_model.py does. */
  localPoint([lat, lon]) {
    const [lat0, lon0] = this.model.origin;
    return [(lon - lon0) * 111320 * Math.cos(lat0 * DEG), (lat0 - lat) * 110574];
  }

  /** Within a road's half width (and a 0.6 m verge) of a mapped road's centre line. */
  onRoad(p) {
    this.roadLines ||= this.model.roads.map((road) => ({ points: pointsOf(road.p), w: road.w }));
    return this.roadLines.some(({ points, w }) => points.some((q, j) => {
      if (!j) return false;
      const a = points[j - 1], dx = q[0] - a[0], dz = q[1] - a[1];
      const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t) < w / 2 + 0.6;
    }));
  }

  /**
   * Make a detail clickable like a building (the entrances): an index entry, a hover outline, and a
   * close framing of `bounds` [minX, maxX, minZ, maxZ] (else the whole mesh) from `view` [yaw, pitch,
   * distance if not the fit]. No trees are planted in `clear` (a ring; else the bounds and 2 m round
   * them), nor along the way the close-up camera looks in. `link` {id, label} offers another feature.
   */
  addFeature(id, mesh, { en, zh, note, view, bounds, clear, link }) {
    mesh.geometry.computeBoundingBox();
    const { min, max } = mesh.geometry.boundingBox, [minX, maxX, minZ, maxZ] = bounds || [min.x, max.x, min.z, max.z];
    const entry = { id, en, zh, ref: "", kind: "entrance", levels: 0, estimated: false, height: max.y, minX, maxX, minZ, maxZ, volumes: [], close: true, view, note, link };
    this.index.set(id, entry);
    mesh.userData.buildingId = id;
    this.buildings.set(id, { mesh, building: entry });
    this.pickables.push(mesh);
    const clearings = (this.clearings ||= []);
    clearings.push(clear || [[minX - 2, minZ - 2], [maxX + 2, minZ - 2], [maxX + 2, maxZ + 2], [minX - 2, maxZ + 2]]);
    if (view) {
      const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2, r = Math.hypot(maxX - minX, maxZ - minZ) / 2;
      const d = [Math.sin(view[0] * DEG), Math.cos(view[0] * DEG)], w = r * 0.5 + 3, reach = r + 26;
      clearings.push([[cx + d[1] * w, cz - d[0] * w], [cx - d[1] * w, cz + d[0] * w],
        [cx - d[1] * w + d[0] * reach, cz + d[0] * w + d[1] * reach], [cx + d[1] * w + d[0] * reach, cz - d[0] * w + d[1] * reach]]);
    }
  }

  /** Inside an entrance's clearing, where no trees are planted. */
  cleared(point) {
    return (this.clearings || []).some((ring) => inside(point, ring));
  }

  /**
   * The Core A main entrance (see campusGates.js) where OpenStreetMap maps it: the portal on Cheong
   * Wan Road and the square behind it (one clickable feature), the grand stair up to the podium
   * (another), each card offering the other.
   */
  buildMainEntrance() {
    if (!this.model.origin || !this.index.get("core-A")) return;
    const plan = Object.fromEntries(Object.entries(MAIN_ENTRANCE).map(([key, points]) => [key, points.map((point) => this.localPoint(point))]));
    const ground = (p) => !this.occupied(p) && !this.onRoad(p), inside = (p) => this.occupied(p);
    const brick = this.facades.gateBrick, materials = this.gateMaterials();
    const built = buildMainEntrance({ ...plan, ground, inside, brick });
    const mesh = (geometry) => this.addMesh(geometry, GATE_PARTS.map((part) => materials[part]), { cast: true, receive: true, walkLink: true });
    const bounds = (ring) => {
      const xs = ring.map((q) => q[0]), zs = ring.map((q) => q[1]);
      return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    };
    this.addFeature("gate-A", mesh(built.gate), {
      en: "PolyU Main Entrance", zh: "理大正门", view: built.gateView, bounds: bounds(built.gateFrame), clear: built.gateClear,
      note: ["从畅运道穿过向内收窄的折板门廊。右侧墙上是校徽和校名，左侧绿墙前是水池，广场尽头是大楼梯。",
        "Enter from Cheong Wan Road through the recessed portal. The crest and university name are on the right, the planted wall and pool on the left, and the main stair across the square."],
      link: { id: "stair-A", label: ["进门看大楼梯", "Step inside to the grand stair"] }
    });
    this.index.get("core-A").link = { id: "gate-A", label: ["查看畅运道正门", "View the Cheong Wan Road entrance"] };
    this.addFeature("stair-A", mesh(built.stair), {
      en: "Main Staircase", zh: "正门大楼梯", view: built.stairView, bounds: bounds(built.stairFrame), clear: built.stairClear,
      note: ["从街坊福利会广场登上平台的唐炳源广场：两侧阶梯花槽，红白垂片天花悬着校徽",
        "From the Kaifong Welfare Association Square up to Tang Ping Yuan Square on the podium, between stepped planters, under the slatted ceiling with the emblem"],
      link: { id: "gate-A", label: ["回到正门", "Back to the gate"] }
    });
    this.clearings.push(built.podium);
    (this.extraTrees ||= []).push(...built.trees);
  }

  /**
   * The Block Z footbridge's arches (2019): two white tubes leaping the roads either side of the
   * glazed walkway, leaning in a little at the crown, the walkway's roof hung from them on thin rods,
   * each end of the pair carried on a forked white leg.
   */
  buildArches({ points, y, width, span: [s0, s1] }, onRoad) {
    const at = (s) => {  // the point `s` metres along the bridge, and its heading
      let walked = 0;
      for (let k = 1; k < points.length; k++) {
        const a = points[k - 1], b = points[k], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        if (walked + l >= s || k === points.length - 1) {
          const t = clamp((s - walked) / l, 0, 1);
          return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
        }
        walked += l;
      }
      return { p: points[0], d: [1, 0] };
    };
    const rise = Math.min(16, (s1 - s0) * 0.24), out = width / 2 + 0.8, pieces = [];
    const v3 = ([x, z], h) => new THREE.Vector3(x, h, z);
    const rod = (a, b, radius, sides = 8) => pieces.push(new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 1, radius, sides));
    for (const side of [-1, 1]) {
      const path = [];
      for (let k = 0; k <= 32; k++) {
        const u = k / 32, { p, d } = at(lerp(s0, s1, u)), bulge = 4 * u * (1 - u), lateral = side * out * (1 - 0.2 * bulge);
        path.push(v3([p[0] - d[1] * lateral, p[1] + d[0] * lateral], y + rise * bulge));
      }
      pieces.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path), 72, 0.55, 14));
      for (let k = 3; k <= 29; k += 2) {  // hangers down to the edge of the walkway's roof
        const { p, d } = at(lerp(s0, s1, k / 32)), edge = side * (width / 2 + 0.3);
        if (path[k].y - y > 3.6) rod(v3([p[0] - d[1] * edge, p[1] + d[0] * edge], y + 2.85), path[k], 0.06);
      }
    }
    for (const [s, back] of [[s0, -1], [s1, 1]]) {  // forked legs at each end of the span
      const { p, d } = at(s), foot = [p[0] + d[0] * back * 3, p[1] + d[1] * back * 3];
      if (onRoad(foot)) continue;
      const knee = v3(foot, y * 0.42);
      rod(v3(foot, 0), knee, 0.75, 14);
      for (const side of [-1, 1]) rod(knee, v3([p[0] - d[1] * side * out, p[1] + d[0] * side * out], y + 0.2), 0.5, 12);
    }
    this.addMesh(joinGeometries(pieces), this.material({ color: 0xf1f3f5, roughness: 0.3, metalness: 0.35 }), { cast: true, receive: true });
  }

  /** The Core P entrance and the Innovation Tower escalator (see campusGates.js). */
  buildLandings(landings, { ground, glass }) {
    this.bridgeGlass = glass;
    const materials = this.gateMaterials();
    const inside = (p) => this.occupied(p);
    for (const landing of landings) {
      const gate = landing.gate;
      let geometry = gate?.geometry;
      if (!gate) {
        // Escalator down whichever way has open ground, turning as little as possible from the bridge.
        const run = 1.732 * landing.deck + 3, [ux, uz] = landing.dir;
        const clear = (d) => {
          for (let s = 2.4; s <= run; s += 1.5) {
            for (const w of [-2.4, 0, 2.4]) if (!ground([landing.end[0] + d[0] * s + d[1] * w, landing.end[1] + d[1] * s - d[0] * w])) return false;
          }
          return true;
        };
        const turns = [0, 30, -30, 45, -45, 60, -60, 75, -75, 90, -90, 120, -120, 135, -135];
        const down = turns.map((t) => [ux * Math.cos(t * DEG) - uz * Math.sin(t * DEG), ux * Math.sin(t * DEG) + uz * Math.cos(t * DEG)]).find(clear);
        if (down) geometry = buildEscalatorLanding({ ...landing, down, inside });
      }
      if (!geometry) continue;
      const mesh = this.addMesh(geometry, GATE_PARTS.map((part) => materials[part]), { cast: true, receive: true, walkLink: true });
      if (gate) {
        const xs = gate.frame.map((point) => point[0]), zs = gate.frame.map((point) => point[1]);
        this.addFeature("gate-P", mesh, {
          en: "Hung Hom Footbridge Entrance", zh: "红磡站天桥入口", view: gate.view, clear: gate.clear,
          bounds: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)],
          note: ["从红磡站 A1 抵达桥头，左行上阶通往图书馆一侧的平台。往 P 座请在校名花槽前右转，沿平路走到另一组台阶，进入陈丽玲楼柱廊。P 圆栋在楼内侧。",
            "At the end of the Hung Hom A1 footbridge, the left steps lead to the library side of the podium. For Block P, turn right before the planted name wall, follow the level paving and take the second flight into Anita Chan Lai Ling Building. The round Core P is further inside."]
        });
        this.index.get("P").link = { id: "gate-P", label: ["查看天桥入口", "View the footbridge entrance"] };
        this.index.get("P").note = ["陈丽玲楼靠近红磡站天桥。沿右侧柱廊往校园内走，可抵达连接蒙民伟楼的 P 圆栋。",
          "Anita Chan Lai Ling Building stands by the Hung Hom footbridge. Its podium passage leads inland to the round Core P beside Mong Man Wai Building."];
      }
    }
  }

  /** Lamp posts along the main roads, an arm reaching out over the road from each (none before an entrance); their lamps glow only at night. */
  buildStreetLights() {
    const spots = [];
    for (const road of this.model.roads) {
      if (road.w < 8) continue;
      const points = pointsOf(road.p);
      let walked = 0, side = 1;
      for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1], [bx, bz] = points[i], length = Math.hypot(bx - ax, bz - az);
        if (length < 0.1) continue;
        const ux = (bx - ax) / length, uz = (bz - az) / length, reach = road.w / 2 + 0.7;
        for (let s = (36 - (walked % 36)) % 36; s < length; s += 36) {
          const y = road.ys ? lerp(road.ys[i - 1], road.ys[i], s / length) : road.y || 0.4;
          spots.push([ax + ux * s + uz * reach * side, y, az + uz * s - ux * reach * side, -uz * side, ux * side]);
          side = -side;
        }
        walked += length;
      }
    }
    const [cx, cz] = this.model.center;
    const lamps = spots.filter(([x, , z]) => Math.hypot(x - cx, z - cz) < this.model.radius * 0.8 && !this.cleared([x, z]));
    const steel = this.material({ color: 0x7c828a, roughness: 0.5, metalness: 0.6 });
    const pieces = [  // post, arm, lamp housing; the arm points along +x
      new THREE.BoxGeometry(0.18, 7.5, 0.18).translate(0, 3.75, 0),
      new THREE.BoxGeometry(1.7, 0.09, 0.09).translate(0.85, 7.38, 0),
      new THREE.BoxGeometry(0.72, 0.13, 0.3).translate(1.55, 7.32, 0)
    ];
    const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), size = new THREE.Vector3(1, 1, 1), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (const piece of pieces) {
      const mesh = new THREE.InstancedMesh(this.track(piece), steel, lamps.length);
      lamps.forEach(([x, y, z, dx, dz], i) => mesh.setMatrixAt(i, matrix.compose(position.set(x, y, z), turn.setFromAxisAngle(up, Math.atan2(-dz, dx)), size)));
      mesh.castShadow = true;
      this.scene.add(mesh);
    }
    const glow = this.track(new THREE.BufferGeometry());
    glow.setAttribute("position", new THREE.Float32BufferAttribute(lamps.flatMap(([x, y, z, dx, dz]) => [x + dx * 1.6, y + 7.2, z + dz * 1.6]), 3));
    const [canvas, c] = drawCanvas(64, 64);
    const halo = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    halo.addColorStop(0, "rgba(255,236,190,1)");
    halo.addColorStop(0.25, "rgba(255,206,130,.75)");
    halo.addColorStop(1, "rgba(255,180,90,0)");
    c.fillStyle = halo;
    c.fillRect(0, 0, 64, 64);
    this.lampLights = new THREE.Points(glow, this.track(new THREE.PointsMaterial({
      size: 7, sizeAttenuation: false, map: this.texture(canvas, true), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false
    })));
    this.lampLights.visible = false;
    this.scene.add(this.lampLights);
  }

  addMesh(geometry, material, { cast = false, receive = false, walkLink = false } = {}) {
    this.track(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    if (walkLink) mesh.userData.walkLink = true;
    if (this.collectWalkMeshes) this.walkMeshes.push(mesh);
    this.scene.add(mesh);
    return mesh;
  }

  buildCity() {
    const [cx, cz] = this.model.center, radius = this.model.radius;
    const mesher = new Mesher(true);
    const rnd = seeded(31);
    const city = this.model.city.map((volume) => {
      const ring = pointsOf(volume.r[0]);
      const [mx, mz] = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]);
      const scale = 0.3 + 0.7 * smooth(radius, radius * 0.66, Math.hypot(mx - cx, mz - cz));
      return { volume, scale, tint: new THREE.Color(CITY_TINTS[Math.floor(rnd() * CITY_TINTS.length)]) };
    });
    mesher.begin(0);
    for (const item of city) addWalls(mesher, item.volume, this.facades.city, item.scale, item.tint);
    mesher.begin(1);
    for (const item of city) addRoof(mesher, item.volume, item.scale, item.tint);
    this.addMesh(mesher.geometry(), [this.facades.city.material, this.roofs.city], { cast: true, receive: true });
    this.footprints = [...this.model.city, ...this.model.buildings].map((volume) => {
      const ring = pointsOf(volume.r[0]);
      const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
      return { ring, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    });
  }

  buildCampus(coreP) {
    this.buildings = new Map();
    const f = this.facades, l = this.landmark;
    const hall = coreP && this.model.origin ? { point: this.localPoint(CORE_P.up), fullFront: true, halfWidth: CORE_P_HALL.halfWidth,
      floor: coreP.deck + CORE_P_HALL.floor, soffit: coreP.deck + CORE_P_HALL.soffit } : null;
    const landmarks = {  // detailed models; materials follow each builder's group order
      [JCA_ID]: () => [buildAuditorium(this.index.get(JCA_ID), f), this.details.courtyard],
      [HUB_ID]: () => [buildGlobalHub(this.index.get(HUB_ID), f), this.details.courtyard],
      "hotel-icon": () => [buildHotelIcon(this.index.get("hotel-icon"), f), HOTEL_PARTS.map(part => this.details.hotel[part])],
      VA: () => [buildShawAmenities(this.index.get("VA"), f), SHAW_AMENITIES_PARTS.map(part => this.details.shawAmenities[part])],
      V: () => [buildInnovationTower(this.index.get("V"), f), [l.louvre, f.vGlass.material, l.concrete, this.roofs.white]],
      M: () => [buildLiKaShingTower(this.index.get("M"), f, this.centerOf("EF")), TOWER_PARTS.map((part) => this.details.tower[part])],
      L: () => [buildLibrary(this.index.get("L"), f, this.lawn, hall), LIBRARY_PARTS.map((part) => this.details.library[part])],
      P: () => [buildAnitaChanBuilding(this.index.get("P"), f, coreP?.gate.passage),
        [f.gateBrick.material, f.ribbon.material, this.roofs.campus, l.metal, l.concrete, l.podiumPaving]],
      Z: () => {
        const z = buildBlockZ(this.index.get("Z"), f);
        this.index.get("Z").height = z.height;  // labels and framing follow the real, taller massing
        return [z.geometry, [f.zBrick.material, f.zStone.material, f.zGlass.material, this.roofs.campus, l.metal, l.zSpandrel, l.zFoliage]];
      }
    };
    const wing = [f.plainBrick.material, f.ribbon.material, this.roofs.campus, l.metal];
    for (const [id, building] of this.index) {
      let geometry, materials;
      if (id === "fong-shu-chuen-hall" || id === "VS") {
        geometry = buildShawHall(building, f);
        materials = SHAW_HALL_PARTS.map(part => this.details.shawHalls[id][part]);
      } else if (landmarks[id]) {
        [geometry, materials] = landmarks[id]();
      } else if (building.kind === "core") {
        geometry = buildCoreLobby(building, f);
        materials = CORE_LOBBY_PARTS.map(part => this.details.coreLobby[part]);
        if (id === "core-P" && coreP) {
          const passage = coreP.gate.passage;
          geometry = openWingPassage(geometry, passage);
          this.addMesh(buildCorePLobby(building, passage, f), CORE_P_LOBBY_PARTS.map(part => this.details.corePLobby[part]),
            { cast: true, receive: true });
        }
      } else if (building.kind === "brick" || building.kind === "library") {
        // Real storeys: proud brick bands over recessed ribbon glass (sun fins on Shirley Chan Building).
        geometry = buildWing(building, f, { glassShare: building.kind === "library" ? 0.55 : 0.36, fins: id === "R" });
        materials = hasArcade(id) ? WING_PARTS.map(part => this.details.arcade[part]) : wing;
      } else {
        const facade = this.facades[building.kind] || this.facades.brick;
        const mesher = new Mesher();
        mesher.begin(0);
        for (const volume of building.volumes) addWalls(mesher, volume, facade);
        mesher.begin(1);
        for (const volume of building.volumes) addRoof(mesher, volume);
        geometry = mesher.geometry();
        materials = [facade.material, building.kind === "itower" || building.kind === "glass" ? this.roofs.white : this.roofs.campus];
      }
      if (["VA", "VS", "S", "DE", "core-D", "core-E", JCA_ID, HUB_ID, "fong-shu-chuen-hall"].includes(id)) {
        building.height = geometry.boundingBox.max.y;
        if (geometry.userData.clearings) (this.clearings ||= []).push(...geometry.userData.clearings);
      }
      const mesh = this.addMesh(geometry, materials, { cast: true, receive: true });
      if (id === "L") this.galleryWink = galleryWink(geometry, this.details.library.visitor?.map);
      mesh.userData.buildingId = id;
      this.buildings.set(id, { mesh, building });
    }
    if (this.index.has("DE") && this.index.has("L")) {
      const street = buildBusShelter(f.gateBrick);
      this.addMesh(street.geometry, STREET_PARTS.map(key => this.details.street[key]), { cast: true, receive: true });
      (this.clearings ||= []).push(...street.clearings);
      (this.extraTrees ||= []).push(...street.trees);
      this.streetPalms = street.palms;
      this.streetTrees = new Set(street.trees);
    }
    if (this.index.has(JCA_ID) && this.index.has(HUB_ID))
      this.addMesh(buildCourtyard(f, this.index), this.details.courtyard, { cast: true, receive: true });
    this.pickables = [...this.buildings.values()].filter((b) => b.building.en).map((b) => b.mesh);
  }

  /**
   * University Square (see campusSquare.js): the POLYU letters on their plinth before the library,
   * the lawn's kerb and pebble border, gravel round its two big trees, the curved bench and the
   * inscribed boulder by the western tree.
   */
  buildSquare() {
    const library = this.index.get("L"), lawn = this.lawn;
    if (!library || !lawn) return;
    const d = this.details.square, sign = signFrame(lawn), trees = this.tallTrees().filter((p) => inside(p, lawn));
    const footprint = pointsOf(library.volumes[0].r[0]);
    const places = this.model.origin ? { clock: this.localPoint(SQUARE_PLACES.clock), walks: SQUARE_PLACES.walks.map((line) => line.map((point) => this.localPoint(point))) } : {};
    this.lawnOccluders.push(this.addMesh(buildSquare({ lawn, trees, sign, library: footprint, ...places, occupied: (point) => this.occupied(point) }), SQUARE_PARTS.map((part) => d[part]), { cast: true, receive: true }));
    if (sign) this.lawnOccluders.push(this.addMesh(buildPolyuLetters(sign), [d.red, this.roofs.white], { cast: true, receive: true }));
    const west = [...trees].sort((p, q) => p[0] - q[0])[0], tower = this.centerOf("M");
    if (west && tower) {
      const [lx, lz] = centroid(lawn), d0 = Math.hypot(lx - west[0], lz - west[1]) || 1;
      const spot = [west[0] + ((lx - west[0]) / d0) * 2.6, west[1] + ((lz - west[1]) / d0) * 2.6];
      this.lawnOccluders.push(this.addMesh(buildBoulder(spot, [tower[0] - spot[0], tower[1] - spot[1]]), this.details.boulder, { cast: true, receive: true }));
    }
  }

  buildDrone() {
    const eye = this.lawnEye, tower = this.centerOf("M");
    if (!eye || !tower) return;
    const yaw = Math.atan2(tower[0] - eye.x, eye.z - tower[1]);
    const home = new THREE.Vector3(eye.x + 6.8 * Math.sin(yaw) + 0.35 * Math.cos(yaw), AREA_STYLE.grass.y + 0.012,
      eye.z - 6.8 * Math.cos(yaw) + 0.35 * Math.sin(yaw));
    const geometry = this.track(buildDroneGeometry());
    const surfaces = [
      { color: 0xf4f2e8, roughness: 0.36 }, { color: 0x41494e, roughness: 0.43 },
      { color: 0xb7c2c6, metalness: 0.52, roughness: 0.32 }, { color: 0x25292c, roughness: 0.7 },
      { color: 0xcf4d40, emissive: 0xc32e20, emissiveIntensity: 0.66 },
      { color: 0x8fdfbb, emissive: 0x61d29d, emissiveIntensity: 0.68 },
      { color: 0x203845, metalness: 0.6, roughness: 0.12 }
    ];
    const mesh = new THREE.Mesh(geometry, surfaces.map(options => this.material(options)));
    mesh.position.copy(home);
    mesh.scale.setScalar(1.2);
    mesh.rotation.y = 0.40 - yaw;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.droneId = DRONE_ID;
    const shadow = new THREE.Mesh(this.track(droneContactShadow()), this.track(new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1
    })));
    shadow.position.y = -0.005;
    mesh.add(shadow);
    this.scene.add(mesh);
    mesh.updateMatrixWorld();
    // A continuous target between the arms makes the little craft tappable on a phone.
    const bounds = geometry.boundingBox.clone().expandByScalar(0.075).applyMatrix4(mesh.matrixWorld);
    this.drone = { home, yaw, mesh, bounds, height: geometry.boundingBox.max.y * mesh.scale.y };
  }

  /** Covered podium walks, planted courtyard edges, the green roof and Ho & Kwok Square. */
  buildGrounds() {
    const materials = this.gateMaterials(), add = (geometry) => this.addMesh(geometry, GATE_PARTS.map((part) => materials[part]), { cast: true, receive: true });
    const beds = arcadeBeds.filter(({ wing }) => this.index.has(wing));
    if (beds.length) add(buildArcadePlanters(beds, this.facades.gateBrick));
    if (this.index.has("VA") && this.index.has("S") && this.index.has("core-J")) {
      this.addMesh(buildCoveredLinks(this.facades), LINK_PARTS.map(part => this.details.coveredLinks[part]), { cast: true, receive: true });
    }
    const podium = this.index.get("V")?.volumes.find(volume => volume.h < 40 && !volume.skillion);
    if (podium) {
      const roof = buildGreenRoof(pointsOf(podium.r[0]), podium.h);
      // The door and stair are built with the terrace, outside the tower shell.
      const terrace = add(roof.geometry);
      terrace.userData.buildingId = "V";
      this.pickables.push(terrace);
      (this.extraTrees ||= []).push(...roof.trees);
      for (const tree of roof.trees) (this.streetTrees ||= new Set()).add(tree);
    }
    if (this.model.origin) {
      const plaza = buildHoKwokSquare({ square: HO_KWOK.square.map((point) => this.localPoint(point)), planter: HO_KWOK.planter.map((point) => this.localPoint(point)) });
      add(plaza.geometry);
      (this.extraTrees ||= []).push(...plaza.trees);
    }
  }

  /** Surveyed specimen trees as [x, z, height]. */
  tallTrees() {
    const tall = this.model.tall || [], out = [];
    for (let i = 0; i < tall.length; i += 3) out.push([tall[i], tall[i + 1], tall[i + 2]]);
    return out;
  }

  /** Parapets, rooftop plant and the odd green roof, as one shadow-casting layer. */
  buildRooftops() {
    const mesher = new Mesher(true), rnd = seeded(404);
    const tones = { brick: new THREE.Color("#8d4436"), stone: new THREE.Color("#d9d2c5"), white: new THREE.Color("#e8ebee"), city: new THREE.Color("#cfccc6") };
    const plant = ["#c9ccd0", "#b8bcc1", "#dfe2e5", "#a8acb2", "#e9eaeb", "#9ea4aa"].map((hex) => new THREE.Color(hex));
    const green = new THREE.Color("#7c9a57");
    for (const [id, building] of this.index) {
      if (["V", "M", "Z", "L", "P", "hotel-icon", "VA", "VS", "DE", "S", "core-D", "core-E", JCA_ID, HUB_ID, "fong-shu-chuen-hall"].includes(id)) continue;  // the landmark models carry their own tops
      const core = building.kind === "core";
      const rim = core ? tones.stone : building.kind === "glass" || building.kind === "itower" ? tones.white : tones.brick;
      for (const volume of building.volumes) {
        if (volume.skillion) continue;
        const ring = pointsOf(volume.r[0]);
        addParapet(mesher, ring, volume.h, core ? 0.7 : 1.05, 0.45, rim);
        if (!core && ringArea(ring) > 220) addRoofPlant(mesher, ring, volume.h, rnd, plant, building.kind === "brick" && rnd() < 0.2 ? green : null);
      }
    }
    const [cx, cz] = this.model.center;
    for (const volume of this.model.city) {
      const ring = pointsOf(volume.r[0]), [mx, mz] = centroid(ring);
      if (volume.b > 0 || Math.hypot(mx - cx, mz - cz) > this.model.radius * 0.62 || ringArea(ring) < 120) continue;
      addParapet(mesher, ring, volume.h, 0.8, 0.35, tones.city);
      if (ringArea(ring) > 300) addRoofPlant(mesher, ring, volume.h, rnd, plant, null);
    }
    this.addMesh(mesher.geometry(), this.material({ vertexColors: true, roughness: 0.82 }), { cast: true, receive: true });
  }

  centerOf(id) {
    const building = this.index.get(id);
    return building ? [(building.minX + building.maxX) / 2, (building.minZ + building.maxZ) / 2] : null;
  }

  occupied(point) {
    return this.footprints.some((f) => point[0] >= f.minX - 1.5 && point[0] <= f.maxX + 1.5 && point[1] >= f.minZ - 1.5 &&
      point[1] <= f.maxZ + 1.5 && inside(point, f.ring));
  }

  buildTrees() {
    const rnd = seeded(77);
    const [cx, cz] = this.model.center;
    const spots = [];
    for (let i = 0; i < this.model.trees.length; i += 2) spots.push([this.model.trees[i], this.model.trees[i + 1], 1.1]);
    const density = { wood: 1 / 75, park: 1 / 140, grass: 1 / 260 };
    for (const area of this.model.areas) {
      if (!density[area.t]) continue;
      const open = area.n === "University Square";  // an open lawn under its two surveyed trees (the draws still run, so other trees stay put)
      const rings = area.r.map(pointsOf);
      const xs = rings[0].map((p) => p[0]), zs = rings[0].map((p) => p[1]);
      const want = Math.min(260, Math.round(ringArea(rings[0]) * density[area.t]));
      for (let placed = 0, tries = 0; placed < want && tries < want * 5; tries++) {
        const point = [lerp(Math.min(...xs), Math.max(...xs), rnd()), lerp(Math.min(...zs), Math.max(...zs), rnd())];
        if (!inside(point, rings[0]) || rings.slice(1).some((hole) => inside(point, hole)) || this.occupied(point) || this.cleared(point)) continue;
        const scale = 0.75 + rnd() * 0.55;
        if (!open) spots.push([point[0], point[1], scale]);
        placed++;
      }
    }
    const palms = [];
    for (const flat of this.model.campus) {  // a planted edge along the campus boundary, a third of it palms
      const ring = pointsOf(flat);
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        for (let s = 6; s < length; s += 13 + rnd() * 6) {
          const point = [lerp(p[0], q[0], s / length), lerp(p[1], q[1], s / length)];
          if (this.occupied(point) || this.cleared(point)) continue;
          if (rnd() < 0.34) palms.push([point[0], point[1], 0.85 + rnd() * 0.3]);
          else spots.push([point[0], point[1], 0.8 + rnd() * 0.35]);
        }
      }
    }
    this.buildPalms(palms.concat(this.streetPalms || []), rnd);
    const trees = [...spots.filter(([x, z]) => Math.hypot(x - cx, z - cz) < this.model.radius * 0.97 && !this.cleared([x, z])), ...(this.extraTrees || [])];
    const tall = this.tallTrees().filter(([x, z]) => Math.hypot(x - cx, z - cz) < this.model.radius * 0.97);
    const specimens = tall.filter(point => this.lawn && inside(point, this.lawn)).sort((a, b) => a[0] - b[0]);
    const species = [0, 1, 2, 3].map(v => streetTreeGeometry(v, seeded(5 + v * 13)));
    const trunkGeometry = this.track(new THREE.CylinderGeometry(0.16, 0.265, 1, 8, 2, true).translate(0, 0.5, 0));
    const map = this.texture(canopyTexture(seeded(1391)), true);
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    map.anisotropy = Math.min(2, map.anisotropy);
    this.canopyMaterial = this.material({ map, alphaTest: 0.34, roughness: 0.95, vertexColors: true, side: THREE.DoubleSide });
    const bark = this.material({ map: this.texture(squareBarkTexture(seeded(109)), true), color: 0xecdfce, roughness: 1 });
    const trunks = this.track(new THREE.InstancedMesh(trunkGeometry, bark, trees.length + tall.length));
    const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), size = new THREE.Vector3(), white = new THREE.Color(1, 1, 1);
    const data = trees.map(([x, z, scale, base = 0], i) => {  // base: the height a tree stands at (a planter, a roof)
      const radius = (2.1 + rnd() * 1.3) * scale, trunk = (2.2 + rnd() * 1.4) * scale;
      const quaternion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI);
      matrix.compose(position.set(x, 0.3 + base, z), quaternion, size.set(scale, trunk + radius * 0.3, scale));
      trunks.setMatrixAt(i, matrix);
      const seed = rnd();
      return { x, z, base, radius, trunk, quaternion, seed, flat: 0.69 + (seed * 87 % 1) * 0.35, variant: i % 3, evergreen: this.streetTrees?.has(trees[i]) };
    });
    tall.forEach(([x, z, height], k) => {  // rain trees and the like: a broad, flat crown on a thick trunk
      const radius = height * 0.55, trunk = height * 0.33, girth = 1.6 + height * 0.07;
      const quaternion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI);
      const seed = rnd() * 0.6;  // consume both random draws even for the custom square models
      if (specimens.includes(tall[k])) return;
      trunks.setMatrixAt(data.length, matrix.compose(position.set(x, 0.3, z), quaternion, size.set(girth, trunk + radius * 0.25, girth)));
      data.push({ x, z, radius, trunk, quaternion, flat: 0.6, seed, variant: 3 });
    });
    trunks.count = data.length;
    data.sort((a, b) => a.variant - b.variant);  // each crown mesh then holds one run of trees, so colours copy straight across
    this.treeData = data;
    this.treeSeeds = data.map((tree) => tree.seed);
    const run = variant => {
      const members = data.filter(tree => tree.variant === variant);
      return { start: members.length ? data.indexOf(members[0]) : 0, count: members.length };
    };
    const instanced = (geometry, material, { start, count }) => {
      const mesh = new THREE.InstancedMesh(this.track(geometry), material, Math.max(1, count));
      mesh.count = count;
      mesh.userData.start = start;
      return mesh;
    };
    this.canopies = species.map(({ leaves }, v) => instanced(leaves, this.canopyMaterial, run(v)));
    for (const crown of this.canopies) for (let i = 0; i < crown.count; i++) crown.setColorAt(i, white);
    this.limbs = species.map(({ wood }, v) => instanced(wood, bark, run(v)));
    const shade = this.material({ color: 0x0d1a0a, alphaMap: this.texture(paintTreeShade(), false), transparent: true, opacity: 0.42, depthWrite: false, roughness: 1 });
    this.treeShade = instanced(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), shade, { start: 0, count: data.length });
    for (const mesh of [...this.canopies, ...this.limbs]) mesh.castShadow = mesh.receiveShadow = true;
    trunks.castShadow = trunks.receiveShadow = true;
    this.layoutCanopies(1);
    this.scene.add(...this.canopies, ...this.limbs, this.treeShade, trunks);
    this.lawnOccluders.push(this.canopies[3], this.limbs[3], trunks);
    this.walkMeshes.push(trunks);
    if (specimens.length) this.buildSquareTrees(specimens);
  }

  buildSquareTrees(specimens) {
    const barkMap = this.texture(squareBarkTexture(seeded(193)), true);
    this.squareLeafMaterials = [];
    specimens.forEach(([x, z, height], i) => {
      const west = i === 0, tree = squareTreeGeometry(west, seeded(west ? 137 : 881));
      const bark = this.material({ map: barkMap, bumpMap: barkMap, bumpScale: 0.035, color: west ? 0xf1e4cc : 0xbfb5a0, roughness: 0.98 });
      const map = this.texture(squareLeafTexture(west, seeded(west ? 71 : 41)), true);
      map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
      const foliage = this.material({ map, alphaTest: 0.25, roughness: 0.94, vertexColors: true, side: THREE.DoubleSide });
      this.squareLeafMaterials.push(foliage);
      const trunk = this.addMesh(tree.wood, bark, { cast: true, receive: true });
      const crown = this.addMesh(tree.leaves, foliage, { cast: true, receive: true });
      // Pick the simplified trunks, main branches and inner foliage. Fine branches and
      // thousands of alpha-tested leaflets are used only for rendering.
      const core = new THREE.Mesh(this.track(tree.cores), bark);
      tree.leaves.computeBoundingBox();
      for (const mesh of [trunk, crown, core]) {
        mesh.position.set(x, AREA_STYLE.grass.y, z);
        mesh.scale.set(1, height / tree.leaves.boundingBox.max.y, 1);
        mesh.updateMatrixWorld(true);
      }
      this.lawnOccluders.push(core);
      this.walkMeshes.push(core);
      const shadeMap = this.texture(squareShadeTexture(tree.buds, seeded(west ? 151 : 321)), false);
      const shade = this.material({ alphaMap: shadeMap, color: 0x22301b, transparent: true, opacity: 0.23, depthWrite: false });
      const plane = new THREE.PlaneGeometry(SQUARE_SHADE_SPAN, SQUARE_SHADE_SPAN).rotateX(-Math.PI / 2);
      this.addMesh(plane, shade).position.set(x, AREA_STYLE.grass.y + 0.025, z);
    });
  }

  /** Evergreen palms: a slender ringed trunk and a crown of drooping fronds. */
  buildPalms(spots, rnd) {
    if (!spots.length) return;
    const map = this.texture(palmTexture(seeded(1093)), true);
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    const leaves = this.material({ map, vertexColors: true, alphaTest: 0.37, roughness: 0.88, side: THREE.DoubleSide });
    const crown = this.track(palmGeometry(seeded(502)));
    const fronds = this.track(new THREE.InstancedMesh(crown, leaves, spots.length));
    const bark = this.material({ map: this.texture(palmBarkTexture(seeded(155)), true), roughness: 1 });
    const stem = this.track(new THREE.CylinderGeometry(0.13, 0.22, 1, 8).translate(0, 0.5, 0));
    const trunks = this.track(new THREE.InstancedMesh(stem, bark, spots.length));
    const matrix = new THREE.Matrix4(), place = new THREE.Vector3(), size = new THREE.Vector3(), turn = new THREE.Quaternion(), leaf = new THREE.Color();
    spots.forEach(([x, z, scale], i) => {
      const height = (8 + rnd() * 3.5) * scale;
      turn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI * 2);
      trunks.setMatrixAt(i, matrix.compose(place.set(x, 0.3, z), turn, size.set(scale, height, scale)));
      fronds.setMatrixAt(i, matrix.compose(place.set(x, height + 0.2, z), turn, size.set(scale * 1.15, scale, scale * 1.15)));
      fronds.setColorAt(i, leaf.set(rnd() < 0.5 ? "#62824e" : "#75864b").offsetHSL(0, 0, (rnd() - 0.5) * 0.05));
    });
    fronds.castShadow = fronds.receiveShadow = trunks.castShadow = trunks.receiveShadow = true;
    this.scene.add(fronds, trunks);
    this.walkMeshes.push(trunks);
  }

  /** Place the crowns, their limbs and the shade beneath; `scale` thins them in winter and fills them out in summer. */
  layoutCanopies(scale) {
    this.treeScale = scale;
    const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), size = new THREE.Vector3();
    this.treeData.forEach((tree, i) => {
      const radius = tree.radius * scale, flat = tree.flat ?? 0.86, crown = this.canopies[tree.variant], limbs = this.limbs[tree.variant];
      matrix.compose(position.set(tree.x, (tree.base || 0) + tree.trunk + radius * flat * 0.84, tree.z), tree.quaternion, size.set(radius, radius * flat, radius));
      crown.setMatrixAt(i - crown.userData.start, matrix);
      limbs.setMatrixAt(i - limbs.userData.start, matrix);
      matrix.compose(position.set(tree.x, (tree.base || 0) + 0.44, tree.z), tree.quaternion, size.set(radius * 2.5, 1, radius * 2.5));
      this.treeShade.setMatrixAt(i, matrix);
    });
    for (const mesh of [...this.canopies, ...this.limbs, this.treeShade]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  treeColors(season) {
    this.treeColorCache ||= new Map();
    if (!this.treeColorCache.has(season)) {
      const palette = SEASON_TREES[season] || SEASON_TREES.summer, color = new THREE.Color();
      const out = new Float32Array(this.treeSeeds.length * 3);
      this.treeSeeds.forEach((seed, i) => {
        let pick = seed, entry = palette[0];
        for (const item of palette) { entry = item; pick -= item[1]; if (pick <= 0) break; }
        color.set(this.treeData[i].evergreen ? (seed < 0.5 ? "#597c4c" : "#739053") : entry[0]).offsetHSL(0, 0, (((seed * 7919) % 1) - 0.5) * 0.08);
        out.set([color.r, color.g, color.b], i * 3);
      });
      this.treeColorCache.set(season, out);
    }
    return this.treeColorCache.get(season);
  }

  /** Shared sky for reflections and the ground-level view. */
  buildSky() {
    this.skyUniforms = {
      top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, ground: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() }, sunSize: { value: 1 }, cloudCover: { value: 0.3 }
    };
    this.skyDome = new THREE.Mesh(this.track(new THREE.SphereGeometry(2400, 48, 24)), this.track(new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: this.skyUniforms,
      vertexShader: `varying vec3 vDir;
        void main() {
          vDir = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `uniform vec3 top, horizon, ground, sunDir, sunColor;
        uniform float sunSize, cloudCover;
        varying vec3 vDir;
        float hashSky(vec2 p) {
          vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1137, 0.0973));
          q += dot(q, q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }
        float skyNoise(vec2 p) {
          vec2 cell = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hashSky(cell), hashSky(cell + vec2(1,0)), f.x),
                     mix(hashSky(cell + vec2(0,1)), hashSky(cell + vec2(1,1)), f.x), f.y);
        }
        void main() {
          vec3 dir = normalize(vDir);
          float h = dir.y, d = clamp(dot(dir, sunDir), 0.0, 1.0);
          vec3 sky = h > 0.0 ? mix(horizon, top, 1.0 - exp(-2.8 * h)) : mix(horizon, ground, 1.0 - exp(5.0 * h));
          // Thin streaks on a high cloud deck taper into the aerosol layer at the skyline.
          vec2 plane = dir.xz / (0.19 + max(h, 0.0));
          vec2 uv = vec2(plane.x + 0.48 * plane.y, plane.y - 0.48 * plane.x) * vec2(3.2, 4.1);
          uv.y += 0.52 * skyNoise(uv * 0.63 + 2.4);
          float banks = 0.42 * skyNoise(uv) + 0.26 * skyNoise(uv * 2.12 + 9.0)
            + 0.17 * skyNoise(uv * 4.1 - 6.0) + 0.10 * skyNoise(uv * 8.5) + 0.05 * skyNoise(uv * 17.1);
          float clouds = smoothstep(0.46 - cloudCover * 0.23, 0.77, banks) * smoothstep(0.015, 0.11, h);
          sky = mix(sky, horizon * 1.16 + sunColor * sunSize * (0.11 + 0.25 * d), clouds * (0.14 + 0.57 * cloudCover));
          float disc = smoothstep(0.99990, 0.99997, d);
          float halo = 0.29 * pow(d, 12.0) + 0.64 * pow(d, 190.0) + 1.12 * pow(d, 950.0);
          sky += vec3(0.25, 0.12, 0.035) * pow(d, 3.0) * exp(-3.0 * max(h, 0.0)) * sunSize;
          sky += sunColor * (15.0 * disc + halo) * sunSize * (1.0 - 0.52 * clouds);
          gl_FragColor = vec4(sky, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    })));
    this.skyDome.visible = false;
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);
  }

  /** Render the real campus and sky into the reflection map that glass and windows use. */
  captureReflections() {
    if (this.disposed) return;
    const [cx, cz] = this.model.center;
    this.pmrem ||= new THREE.PMREMGenerator(this.renderer);
    const hidden = [this.ring, this.spotBeacon, this.hoverMesh, this.particles, this.rain, this.splashes, this.lampLights, this.pets?.group, this.christmas?.group, ...this.overlays].filter((object) => object?.visible);
    for (const object of hidden) object.visible = false;
    const rimRadius = this.fade.value.z;
    this.fade.value.z = this.model.radius * 4;
    this.skyDome.position.set(cx, 0, cz);
    this.skyDome.visible = true;
    const target = this.pmrem.fromScene(this.scene, 0, 2, 4200, { size: 256, position: new THREE.Vector3(cx, 70, cz) });
    this.fade.value.z = rimRadius;
    this.skyDome.visible = !!this.lawnView;
    for (const object of hidden) object.visible = true;
    this.reflection?.dispose();
    this.reflection = target;
    this.scene.environment = target.texture;
    for (const material of this.reflective || []) {
      if (!material.envMap) material.needsUpdate = true;
      material.envMap = target.texture;
    }
  }

  /** Petals in spring, falling leaves in autumn, light motes on summer days and fireflies on summer nights. */
  buildParticles() {
    const max = Math.max(...Object.values(PARTICLES).map((kind) => kind.count));
    const geometry = this.track(new THREE.BufferGeometry());
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.particleSeeds = Float32Array.from({ length: max }, (_, i) => seeded(i * 131 + 7)());
    const [canvas, c] = drawCanvas(64, 64);
    const dot = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    dot.addColorStop(0, "rgba(255,255,255,1)");
    dot.addColorStop(0.45, "rgba(255,255,255,.85)");
    dot.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = dot;
    c.fillRect(0, 0, 64, 64);
    this.particleMaterial = this.track(new THREE.PointsMaterial({
      size: 4, sizeAttenuation: false, map: this.texture(canvas, true), vertexColors: true, transparent: true, depthWrite: false, toneMapped: false
    }));
    this.particles = new THREE.Points(geometry, this.particleMaterial);
    this.particles.frustumCulled = false;
    this.particles.visible = false;
    this.particles.renderOrder = 4;
    this.scene.add(this.particles);
  }

  /**
   * Rain as thousands of 1-px streaks in world space: each fades from its head to its tail like
   * motion blur, slants with the wind and shortens with distance. Splashes flicker where drops land.
   */
  buildRain() {
    const lines = this.track(new THREE.BufferGeometry());
    lines.setAttribute("position", new THREE.BufferAttribute(new Float32Array(RAIN.drops * 6), 3).setUsage(THREE.DynamicDrawUsage));
    lines.setAttribute("color", new THREE.BufferAttribute(new Float32Array(RAIN.drops * 8), 4).setUsage(THREE.DynamicDrawUsage));
    this.rain = new THREE.LineSegments(lines, this.track(new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false })));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.rain.renderOrder = 5;
    this.drops = Array.from({ length: RAIN.drops }, () => ({ x: 0, y: 0, z: 0, speed: 0, length: 0, alpha: 0 }));
    const splashes = this.track(new THREE.BufferGeometry());
    splashes.setAttribute("position", new THREE.BufferAttribute(new Float32Array(RAIN.splashes * 3), 3).setUsage(THREE.DynamicDrawUsage));
    splashes.setAttribute("color", new THREE.BufferAttribute(new Float32Array(RAIN.splashes * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const [canvas, c] = drawCanvas(32, 32);
    c.strokeStyle = "rgba(255,255,255,.9)";
    c.lineWidth = 3;
    c.beginPath();
    c.ellipse(16, 16, 12, 7, 0, 0, Math.PI * 2);
    c.stroke();
    this.splashes = new THREE.Points(splashes, this.track(new THREE.PointsMaterial({
      size: 5, sizeAttenuation: false, map: this.texture(canvas, true), vertexColors: true, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false
    })));
    this.splashes.frustumCulled = false;
    this.splashes.visible = false;
    this.splashLife = new Float32Array(RAIN.splashes);
    this.splashNext = 0;
    this.scene.add(this.rain, this.splashes);
  }

  spawnDrop(drop, anywhere) {
    const [cx, cz] = this.model.center, angle = Math.random() * Math.PI * 2, radius = Math.sqrt(Math.random()) * RAIN.radius;
    drop.x = cx + Math.cos(angle) * radius;
    drop.z = cz + Math.sin(angle) * radius;
    drop.y = anywhere ? Math.random() * RAIN.top : RAIN.top - Math.random() * 18;
    drop.speed = 26 + Math.random() * 12;
    drop.length = 6 + Math.random() * 7;
    drop.alpha = 0.45 + Math.random() * 0.55;
  }

  setRain(on, night) {
    this.rain.visible = this.splashes.visible = on;
    this.flash = 0;
    if (this.currentLook) this.hemi.intensity = this.currentLook.hemiIntensity;
    if (!on) return;
    this.rainTint = night ? [0.62, 0.68, 0.78, 0.28] : [0.86, 0.9, 0.95, 0.42];
    for (const drop of this.drops) this.spawnDrop(drop, true);
    this.splashLife.fill(0);
    this.nextFlash = performance.now() + 4000 + Math.random() * 6000;
  }

  updateRain(dt, now) {
    const positions = this.rain.geometry.attributes.position.array, colors = this.rain.geometry.attributes.color.array;
    const [r, g, b, a] = this.rainTint, wind = RAIN.wind;
    const splashPositions = this.splashes.geometry.attributes.position.array, splashColors = this.splashes.geometry.attributes.color.array;
    const eye = (this.helicopterView || this.droneView || this.walkView || this.lawnView)?.eye;
    const bottom = Math.max(0, (eye?.y || 0) - WEATHER_HEIGHT / 2);
    this.drops.forEach((drop, i) => {
      const near = eye && i < NEAR_RAIN;
      drop.y -= drop.speed * dt;
      drop.x += wind * dt;
      if (drop.y < 0.5) {
        if (Math.random() < 0.35) {  // a few splashes are enough to make the ground shimmer
          const k = this.splashNext;
          this.splashNext = (k + 1) % RAIN.splashes;
          splashPositions[k * 3] = drop.x; splashPositions[k * 3 + 1] = 0.7; splashPositions[k * 3 + 2] = drop.z;
          this.splashLife[k] = 1;
        }
        this.spawnDrop(drop, false);
        if (near) drop.y = bottom + WEATHER_HEIGHT - Math.random() * 3;
      }
      if (near) {
        drop.x = wrapWeather(drop.x, eye.x - WEATHER_SPAN / 2, WEATHER_SPAN);
        drop.z = wrapWeather(drop.z, eye.z - WEATHER_SPAN / 2, WEATHER_SPAN);
        drop.y = wrapWeather(drop.y, bottom, WEATHER_HEIGHT);
      }
      const reach = drop.length * (near ? 0.12 : 1) / Math.hypot(wind, drop.speed), p = i * 6, c = i * 8;
      positions[p] = drop.x; positions[p + 1] = drop.y; positions[p + 2] = drop.z;
      positions[p + 3] = drop.x - wind * reach; positions[p + 4] = drop.y + drop.speed * reach; positions[p + 5] = drop.z;
      colors[c] = colors[c + 4] = r; colors[c + 1] = colors[c + 5] = g; colors[c + 2] = colors[c + 6] = b;
      colors[c + 3] = a * drop.alpha; colors[c + 7] = 0;  // bright head, transparent tail
    });
    for (let k = 0; k < RAIN.splashes; k++) {
      const life = this.splashLife[k] = Math.max(0, this.splashLife[k] - dt * 3.2);
      splashColors[k * 3] = 0.7 * life; splashColors[k * 3 + 1] = 0.75 * life; splashColors[k * 3 + 2] = 0.82 * life;
    }
    this.rain.geometry.attributes.position.needsUpdate = this.rain.geometry.attributes.color.needsUpdate = true;
    this.splashes.geometry.attributes.position.needsUpdate = this.splashes.geometry.attributes.color.needsUpdate = true;
    if (this.night && now > this.nextFlash) {  // distant lightning: a double flicker every 8-20 s
      this.flashStart = now;
      this.nextFlash = now + 8000 + Math.random() * 12000;
    }
    const since = now - (this.flashStart || -1e9);
    this.flash = since < 420 ? (since < 90 ? 1 : since < 180 ? 0.2 : since < 260 ? 0.75 : Math.max(0, 1 - (since - 260) / 160) * 0.5) : 0;
  }

  setParticles(season, night, weather) {
    const mode = this.reduced ? null : season === "spring" ? "petals" : season === "autumn" ? "leaves"
      : season === "winter" ? (weather === "snow" ? "snow" : null)
        : weather === "rain" ? null : night ? "fireflies" : "motes";
    this.setRain(!this.reduced && weather === "rain", night);
    this.particleMode = mode;
    this.particles.visible = !!mode;
    if (!mode) return;
    const kind = PARTICLES[mode], [cx, cz] = this.model.center, color = new THREE.Color();
    const position = this.particles.geometry.attributes.position, tint = this.particles.geometry.attributes.color;
    this.particleMaterial.size = kind.size;
    this.particleMaterial.blending = kind.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    this.particleMaterial.opacity = mode === "snow" ? (night ? 0.75 : 0.95)
      : night && mode !== "fireflies" ? 0.45 : mode === "motes" ? 0.7 : 0.95;
    this.particleMaterial.needsUpdate = true;
    this.particles.geometry.setDrawRange(0, kind.count);
    for (let i = 0; i < kind.count; i++) {
      const angle = Math.random() * Math.PI * 2, radius = Math.sqrt(Math.random()) * 280;
      position.setXYZ(i, cx + Math.cos(angle) * radius, mode === "fireflies" ? 1 + Math.random() * 10 : Math.random() * (mode === "snow" ? 115 : 95), cz + Math.sin(angle) * radius);
      color.set(kind.colors[i % kind.colors.length]);
      tint.setXYZ(i, color.r, color.g, color.b);
    }
    this.particleTint = Float32Array.from(tint.array);
    position.needsUpdate = tint.needsUpdate = true;
  }

  updateParticles(dt, now) {
    const mode = this.particleMode, [cx, cz] = this.model.center;
    const eye = mode === "snow" && (this.helicopterView || this.droneView || this.walkView || this.lawnView)?.eye;
    const bottom = Math.max(0, (eye?.y || 0) - WEATHER_HEIGHT / 2);
    const position = this.particles.geometry.attributes.position, tint = this.particles.geometry.attributes.color;
    const p = position.array, seeds = this.particleSeeds, count = PARTICLES[mode].count;
    for (let i = 0; i < count; i++) {
      const seed = seeds[i], k = i * 3;
      let x = p[k], y = p[k + 1], z = p[k + 2];
      if (mode === "snow") {
        y -= (1.1 + seed * 1.3) * dt;
        x += (0.8 + Math.sin(now * 0.0008 + seed * 37) * 1.4) * dt;
        z += Math.cos(now * 0.0007 + seed * 19) * 1.1 * dt;
      } else if (mode === "petals" || mode === "leaves") {
        y -= (mode === "leaves" ? 3.4 + seed * 2.2 : 2 + seed * 1.4) * dt;
        x += (2.4 + Math.sin(now * 0.0007 + seed * 40) * 2.6) * dt;
        z += Math.cos(now * 0.0006 + seed * 23) * 1.6 * dt;
      } else if (mode === "motes") {
        x += (0.6 + Math.sin(now * 0.0003 + seed * 50) * 0.5) * dt;
        y += Math.sin(now * 0.0005 + seed * 31) * 0.4 * dt;
        z += Math.cos(now * 0.0004 + seed * 17) * 0.5 * dt;
      } else {
        x += Math.sin(now * 0.0011 + seed * 53) * 1.4 * dt;
        z += Math.cos(now * 0.0013 + seed * 71) * 1.4 * dt;
        y = clamp(y + Math.sin(now * 0.0017 + seed * 29) * 0.6 * dt, 0.6, 14);
        const glow = Math.pow(Math.max(0, Math.sin(now * 0.0035 + seed * 47)), 3);
        tint.array[k] = this.particleTint[k] * glow;
        tint.array[k + 1] = this.particleTint[k + 1] * glow;
        tint.array[k + 2] = this.particleTint[k + 2] * glow;
      }
      if (eye && i < NEAR_SNOW) {
        x = wrapWeather(x, eye.x - WEATHER_SPAN / 2, WEATHER_SPAN);
        z = wrapWeather(z, eye.z - WEATHER_SPAN / 2, WEATHER_SPAN);
        y = wrapWeather(y, bottom, WEATHER_HEIGHT);
      } else {
        if (y < 0.4 && mode !== "motes" && mode !== "fireflies") {  // landed: fall again from the sky
          const angle = Math.random() * Math.PI * 2, radius = Math.sqrt(Math.random()) * 280;
          x = cx + Math.cos(angle) * radius; z = cz + Math.sin(angle) * radius; y = 70 + Math.random() * 35;
        }
        const dx = x - cx, dz = z - cz;
        if (Math.hypot(dx, dz) > 290) { x = cx - dx * 0.92; z = cz - dz * 0.92; }
      }
      p[k] = x; p[k + 1] = y; p[k + 2] = z;
    }
    position.needsUpdate = true;
    if (mode === "fireflies") tint.needsUpdate = true;
  }

  buildMarkers() {
    this.ring = new THREE.Mesh(this.track(new THREE.RingGeometry(0.93, 1, 96)), this.track(new THREE.MeshBasicMaterial({
      color: 0xff6a4d, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
    })));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.renderOrder = 6;  // drawn over buildings so the selection stays visible from any side
    this.ring.visible = false;
    this.scene.add(this.ring);
    this.overlays = [];
    this.hoverMesh = new THREE.Mesh(undefined, this.hoverOverlay);
    this.hoverMesh.visible = false;
    this.hoverMesh.renderOrder = 3;
    this.spotBeacon = new THREE.Mesh(this.track(new THREE.RingGeometry(1.8, 3.6, 48)), this.track(new THREE.MeshBasicMaterial({
      color: 0xffb347, transparent: true, opacity: 0.92, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
    })));
    this.spotBeacon.rotation.x = -Math.PI / 2;
    this.spotBeacon.renderOrder = 7;
    this.spotBeacon.visible = false;
    this.scene.add(this.hoverMesh, this.spotBeacon);
  }

  /** Light, sky, foliage and particles for a season and either daylight at `date` or night. */
  setAtmosphere({ season = "winter", night = false, date = new Date(), weather = "clear" } = {}) {
    const changed = season !== this.season || night !== this.night || weather !== this.weather;
    this.season = season;
    this.night = night;
    this.weather = weather;
    if (season === "winter") this.closePetFocus();
    this.pets?.setSeason(season);
    if (this.hooks?.deferToys && this.lawnView) this.loadToys();
    const target = this.computeLook(season, night, date, weather);
    if (!this.currentLook || this.reduced) {
      this.applyLook(target);
      this.captureReflections();
    } else if (changed) {
      this.lookTween = { from: this.currentLook, to: target, start: performance.now(), ms: 1100 };
    } else {
      this.applyLook(target);  // the sun creeping on in auto mode
    }
    if (changed || this.particleMode === undefined) this.setParticles(season, night, weather);
    this.requestRender();
  }

  computeLook(season, night, date, weather = "clear") {
    const base = SEASON_LOOK[season] || SEASON_LOOK.summer, light = night ? NIGHT_LOOK : base;
    const sun = sunPosition(date);
    const elevation = night ? 38 * DEG : Math.max(sun.elevation, 10 * DEG);
    const azimuth = night ? 140 * DEG : sun.azimuth;
    const golden = night ? 0 : 1 - smooth(10 * DEG, 32 * DEG, elevation);
    const sky = (!night && this.hooks?.clearSky) || light;
    const color = (hex) => new THREE.Color(hex);
    const look = {
      sunDir: new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)),
      sunColor: color(light.sun).lerp(color("#ffcb92"), golden * 0.78), sunIntensity: lerp(light.sunI, light.sunI * 0.84, golden),
      hemiSky: color(light.hemiSky), hemiGround: color(light.hemiGround), hemiIntensity: light.hemiI * (night ? 1 : 0.90),
      exposure: light.exposure, envIntensity: night ? 0.47 : 0.59, shadowRadius: light.shadow, glow: night ? 1.5 : 0, roadGlow: night ? 0.32 : 0,
      ground: color(base.ground), areas: Object.fromEntries(Object.entries(SEASON_GROUND[season] || {}).map(([type, hex]) => [type, color(hex)])),
      trees: this.treeColors(season), treeScale: base.trees,
      skyTop: color(sky.skyTop), skyHorizon: color(sky.skyHorizon).lerp(color("#e7d1bc"), golden * 0.52), skyGround: color(sky.skyGround),
      sunSize: night ? 0 : 1, cloudCover: night ? 0.20 : 0.54, snow: weather === "snow" ? 1 : 0, wet: weather === "rain" ? 1 : 0,
      fogColor: color(night ? "#3c475a" : "#b5c1d0").lerp(color("#cfbfaf"), golden * 0.52),
      fogDensity: night ? 0.00142 : 0.00162 + golden * 0.00035
    };
    if (weather === "snow" || weather === "rain") {  // overcast: soft, grey-white light and a low cloud sky
      const snow = weather === "snow";
      const sky = night ? (snow ? ["#4a5778", "#3a4055", "#0d1424", "#2a3550", "#161b26"] : ["#2c3650", "#15171c", "#04070d", "#151c28", "#0a0c10"])
        : snow ? ["#e7ecf3", "#dfe3ea", "#aab7c7", "#e6ebf0", "#c9ced6"] : ["#b4bfcb", "#6f7674", "#66727f", "#a9b3bd", "#5d625f"];
      Object.assign(look, {
        hemiSky: color(sky[0]), hemiGround: color(sky[1]), skyTop: color(sky[2]), skyHorizon: color(sky[3]), skyGround: color(sky[4]),
        hemiIntensity: night ? (snow ? 1.05 : 0.85) : snow ? 1.4 : 1.25,
        shadowRadius: snow ? 5 : 7, sunSize: night ? 0 : snow ? 0.06 : 0, cloudCover: snow ? 0.72 : 0.92
      });
      look.fogColor = color(night ? (snow ? "#1a2232" : "#0e131a") : snow ? "#dfe5ec" : "#8e9aa6");
      look.fogDensity = snow ? 0.00215 : 0.00255;
      if (!night) {
        look.sunColor.lerp(color(snow ? "#e6ebf5" : "#d5dbe2"), 0.7);
        look.sunIntensity *= snow ? 0.55 : 0.35;
        look.exposure = snow ? 0.96 : 1.04;
        look.envIntensity = snow ? 0.8 : 0.9;
      }
    }
    return look;
  }

  mixLook(a, b, t) {
    const color = (x, y) => x.clone().lerp(y, t), number = (key) => lerp(a[key], b[key], t);
    const trees = new Float32Array(b.trees.length);
    for (let i = 0; i < trees.length; i++) trees[i] = lerp(a.trees[i], b.trees[i], t);
    return {
      sunDir: a.sunDir.clone().lerp(b.sunDir, t).normalize(), sunColor: color(a.sunColor, b.sunColor), sunIntensity: number("sunIntensity"),
      hemiSky: color(a.hemiSky, b.hemiSky), hemiGround: color(a.hemiGround, b.hemiGround), hemiIntensity: number("hemiIntensity"),
      exposure: number("exposure"), envIntensity: number("envIntensity"), shadowRadius: number("shadowRadius"), glow: number("glow"), roadGlow: number("roadGlow"),
      ground: color(a.ground, b.ground), areas: Object.fromEntries(Object.keys(b.areas).map((type) => [type, color(a.areas[type] || b.areas[type], b.areas[type])])),
      trees, treeScale: number("treeScale"),
      skyTop: color(a.skyTop, b.skyTop), skyHorizon: color(a.skyHorizon, b.skyHorizon), skyGround: color(a.skyGround, b.skyGround), sunSize: number("sunSize"), cloudCover: number("cloudCover"),
      snow: number("snow"), wet: number("wet"), fogColor: color(a.fogColor, b.fogColor), fogDensity: number("fogDensity")
    };
  }

  applyLook(look) {
    this.currentLook = look;
    const [cx, cz] = this.model.center;
    this.sun.position.set(cx, 0, cz).addScaledVector(look.sunDir, 900);
    this.sun.color.copy(look.sunColor);
    this.sun.intensity = look.sunIntensity;
    this.sun.shadow.radius = look.shadowRadius;
    this.hemi.color.copy(look.hemiSky);
    this.hemi.groundColor.copy(look.hemiGround);
    this.hemi.intensity = look.hemiIntensity;
    this.renderer.toneMappingExposure = look.exposure;
    this.scene.environmentIntensity = look.envIntensity;
    for (const material of this.reflective || []) material.envMapIntensity = look.envIntensity * material.userData.reflect;
    this.roadMaterial.emissiveIntensity = look.roadGlow;
    if (this.lampLights) {
      this.lampLights.visible = look.glow > 0.2;
      this.lampLights.material.opacity = Math.min(1, look.glow);
    }
    for (const facade of Object.values(this.facades)) facade.material.emissiveIntensity = look.glow * (facade === this.facades.city ? 0.75 : 1);
    for (const sign of this.signs || []) sign.emissiveIntensity = look.glow * 0.45;
    // The recessed lamps under the canopy stay warm even in the daytime.
    for (const lamp of [this.entranceMaterials?.led, this.station?.lobby.pLamp, this.details?.library.lamp]) {
      if (lamp) lamp.emissiveIntensity = Math.max(0.44, look.glow * 0.72);
    }
    for (const sign of [this.details?.corePLobby.name, this.station?.lobby.pPrint]) {
      if (sign) sign.emissiveIntensity = Math.max(0.042, sign.emissiveIntensity);
    }
    // Rain darkens and glosses everything that faces the sky; snow settles in the shader.
    this.snow.value = look.snow;
    this.scene.fog.color.copy(look.fogColor);
    this.scene.fog.density = look.fogDensity;
    this.groundMaterial.color.copy(look.ground).multiplyScalar(1 - 0.22 * look.wet);
    this.groundMaterial.roughness = lerp(1, 0.4, look.wet);
    if (this.podiumPaving) {
      this.podiumPaving.color.setScalar(1 - look.wet * 0.15);
      this.podiumPaving.roughness = lerp(0.88, 0.52, look.wet);
    }
    this.roadMaterial.color.setScalar(1 - 0.3 * look.wet);
    this.roadMaterial.roughness = lerp(0.92, 0.28, look.wet);
    this.roofs.campus.roughness = lerp(0.96, 0.55, look.wet);
    for (const [type, color] of Object.entries(look.areas)) this.areaMaterials[type]?.color.copy(color).multiplyScalar(1 - 0.15 * look.wet);
    for (const crown of this.canopies) {
      if (!crown.count) continue;
      const { start } = crown.userData;
      crown.instanceColor.array.set(look.trees.subarray(start * 3, (start + crown.count) * 3));
      crown.instanceColor.needsUpdate = true;
    }
    if (Math.abs(look.treeScale - this.treeScale) > 1e-3) this.layoutCanopies(look.treeScale);
    if (this.canopyMaterial) this.canopyMaterial.alphaTest = 0.34 + (1 - look.treeScale) * 0.66;
    for (const leaves of this.squareLeafMaterials || []) {
      leaves.color.setRGB(0.78 + look.areas.park.r * 0.22, 0.78 + look.areas.park.g * 0.22, 0.78 + look.areas.park.b * 0.22);
      leaves.alphaTest = 0.25 + (1 - look.treeScale) * 0.8;
    }
    this.skyUniforms.top.value.copy(look.skyTop);
    this.skyUniforms.horizon.value.copy(look.skyHorizon);
    this.skyUniforms.ground.value.copy(look.skyGround);
    this.skyUniforms.sunDir.value.copy(look.sunDir);
    this.skyUniforms.sunColor.value.copy(look.sunColor);
    this.skyUniforms.sunSize.value = look.sunSize;
    this.skyUniforms.cloudCover.value = look.cloudCover;
    this.renderer.shadowMap.needsUpdate = true;
  }

  setLayout(layout) {
    Object.assign(this.layout, layout);
    this.applyCamera();
    this.requestRender();
  }

  setInteraction({ zoom = this.zoom, autoRotate = this.autoRotate, reduced = this.reduced } = {}) {
    this.zoom = zoom;
    this.autoRotate = autoRotate;
    this.reduced = reduced;
    this.requestRender();
  }

  resize(width, height, pixelRatio) {
    if (!width || !height) return;
    this.checkPointerLayout(this.size && (width !== this.size.width || height !== this.size.height));
    this.size = { width, height };
    this.previewRatio = pixelRatio;
    this.updateDrawingBuffer();
    this.applyCamera();
    this.render();
  }

  updateDrawingBuffer() {
    if (!this.size) return;
    const { width, height } = this.size, target = this.droneVideoSize;
    let scale = this.previewRatio || 1;
    if (target) {
      // Keep the surrounding live view while rendering the recorded crop at native resolution.
      // Very wide views share a 3.5 MP budget, rather than multiplying a whole panorama by 6×.
      const required = Math.max((target.width + 1) / width, (target.height + 1) / height);
      const edge = Math.min(4096, this.renderer.capabilities.maxTextureSize);
      scale = Math.max(scale, Math.min(required, Math.sqrt(3_500_000 / (width * height)), edge / Math.max(width, height)));
    }
    this.renderer.setDrawingBufferSize(width, height, scale);
  }

  setDroneVideoSize(target) {
    this.droneVideoSize = target;
    this.updateDrawingBuffer();
    this.requestRender();
  }

  /** A shutter render uses precisely the selected part of the current camera frustum. The
   * default framebuffer keeps the same tone mapping and antialiasing as the live preview. */
  renderDronePhoto(target, crop, copy) {
    const { width, height } = this.size;
    this.applyCamera();
    const camera = this.camera.clone();
    camera.setViewOffset(width, height, crop.x, crop.y, crop.width, crop.height);
    this.renderer.setDrawingBufferSize(target.width, target.height, 1);
    try {
      this.renderer.render(this.scene, camera);
      copy();
    } finally {
      this.updateDrawingBuffer();
      this.render();
    }
  }

  /** Distance that fits a sphere of `radius` into the usable part of the frame. */
  fitDistance(radius, fov = this.view.fov) {
    const half = Math.tan((fov / 2) * DEG);
    const aspect = this.size ? this.size.width / this.size.height : 2;
    return clamp(Math.max(radius / (half * this.layout.fillV), radius / (half * aspect * this.layout.fillH)), this.limits.min, this.limits.max);
  }

  /** Fly to a footprint frame {x, z, radius, height} (or the whole campus when null), from `dist` if given, looking at height `lift` if given. */
  focus(frame, { instant = false, pitch, yaw, dist, lift, fov = frame?.close ? 40 : 30 } = {}) {
    if (this.lawnView) return;
    const overview = !frame, close = !!frame?.close;
    const area = frame || { x: 0, z: -62, radius: 300, height: 60 };
    this.limits.min = close ? Math.min(12, dist ?? 12) : 70;
    // Single buildings get extra room (layout.focus) so tall towers keep their tops in a short banner;
    // an entrance fills the view.
    const sphere = overview ? Math.hypot(area.radius, area.height * 0.5)
      : close ? Math.hypot(area.radius, area.height * 0.5) * this.layout.focus * 0.62
        : (Math.hypot(area.radius, area.height * 0.6) + 28) * this.layout.focus;
    const to = {
      target: new THREE.Vector3(area.x, lift ?? (overview ? 16 : area.height * (close ? 0.32 : 0.45)), area.z),
      yaw: yaw === undefined ? this.view.yaw : yaw * DEG,
      pitch: (pitch ?? (overview ? 36 : close ? 16 : area.radius > 90 ? 32 : 24)) * DEG,
      dist: dist ?? this.fitDistance(sphere, fov),
      fov
    };
    this.overviewMode = overview;
    this.closeMode = close;
    const from = { target: this.view.target.clone(), yaw: this.view.yaw, pitch: this.view.pitch, dist: this.view.dist, fov: this.view.fov };
    if (instant || this.reduced) {
      Object.assign(this.view, to);
      this.tween = null;
    } else {
      this.tween = { from, to, start: performance.now(), ms: 1500, hop: Math.min(420, from.target.distanceTo(to.target) * 0.45) };
    }
    this.velocity = 0;
    this.idleSince = performance.now();
    this.requestRender();
  }

  /** Highlight buildings and ring them on the ground. */
  select(ids, frame) {
    for (const mesh of this.overlays) this.scene.remove(mesh);
    // Groups get a warm tint so their members read together; a single building keeps its true
    // colours (the ring and its label mark it).
    this.overlays = (ids?.length > 1 ? ids : []).map((id) => this.buildings.get(id)).filter(Boolean).map(({ mesh }) => {
      const overlay = new THREE.Mesh(mesh.geometry, this.overlay);
      overlay.renderOrder = 2;
      this.scene.add(overlay);
      return overlay;
    });
    this.selected = ids || [];
    if (frame && this.overlays.length) {
      const radius = Math.max(26, frame.radius * 1.1);
      this.ring.scale.set(radius, radius, 1);
      this.ring.position.set(frame.x, 0.9, frame.z);
      this.ring.visible = true;
    } else {
      this.ring.visible = false;
    }
    this.requestRender();
  }

  setHover(id) {
    if (id === this.hovered) return;
    this.hovered = id;
    const target = id && this.buildings.get(id);
    this.hoverMesh.visible = !!target && !this.selected.includes(id);
    if (target) this.hoverMesh.geometry = target.mesh.geometry;
    this.requestRender();
  }

  /** A fixed eye on the grass. Orbit state remains intact while the visitor looks around. */
  enterLawnView() {
    if (this.lawnView) {
      if (this.hooks?.deferToys) this.loadToys();
      return true;
    }
    const eye = this.lawnEye, tower = this.index.get("M");
    if (!eye || !tower) return false;
    const [x, z] = this.centerOf("M"), dx = x - eye.x, dz = z - eye.z;
    const elevation = Math.atan2(tower.height - eye.y, Math.hypot(dx, dz));
    this.setHover(null);
    this.tween = null;
    this.cancelCanvasGesture();
    const hidden = [...this.overlays, this.ring].filter(object => object.visible);
    for (const object of hidden) object.visible = false;
    // Leave room for the near edge of the tower's drum above and the parked aircraft below.
    this.lawnView = { eye, yaw: Math.atan2(dx, -dz), pitch: elevation * (this.drone ? 0.32 : 0.48), hidden };
    if (this.hooks?.deferToys) this.loadToys();
    this.skyDome.visible = true;
    this.applyCamera();
    this.requestRender();
    return true;
  }

  /** Turn right and up by the supplied degrees, keeping the same standing position. */
  turnLawnView(yawDegrees, pitchDegrees, immediate = true) {
    if (this.petFocus) return false;
    const view = this.helicopterView || this.droneView || this.walkView || this.lawnView;
    if (!view || !Number.isFinite(yawDegrees) || !Number.isFinite(pitchDegrees)) return false;
    if (view.guide) view.guide = null;
    view.yaw = wrapAngle(view.yaw + yawDegrees * DEG);
    view.pitch = clamp(view.pitch + pitchDegrees * DEG, -85 * DEG, 85 * DEG);
    if (immediate) this.applyCamera();
    this.requestRender();
    return true;
  }

  exitLawnView() {
    if (!this.lawnView) return false;
    this.helicopterView?.stop();
    if (this.droneView) this.exitDroneView();
    if (this.walkView) this.exitWalkView();
    for (const object of this.lawnView.hidden) object.visible = true;
    this.lawnView = null;
    this.skyDome.visible = false;
    this.cancelCanvasGesture();
    this.idleSince = performance.now();
    this.applyCamera();
    this.requestRender();
    return true;
  }

  enterWalkView() {
    if (this.helicopterView) return false;
    if (this.walkView) return true;
    if (!this.lawnView || this.droneView) return false;
    this.walkWorld ||= createWalkWorld(this.walkMeshes, this.model);
    const { yaw, pitch } = this.lawnView, eye = this.lawnView.eye.clone();
    const floor = this.walkWorld.ground(eye.x, eye.z, eye.y - WALK_EYE);
    if (floor === null) return false;
    eye.y = floor + WALK_EYE;
    this.walkView = { eye, yaw, pitch, cameraY: eye.y, input: walkInput(), blockedSeconds: 0 };
    this.lastWalkStep = performance.now();
    this.cancelCanvasGesture();
    this.applyCamera();
    this.requestRender();
    return true;
  }

  setWalkInput(value) {
    if (this.petFocus) return false;
    if (!this.walkView) return false;
    const next = walkInput(value), previous = this.walkView.input;
    if (next.forward === previous.forward && next.right === previous.right && next.fast === previous.fast) return true;
    this.advanceWalkTo(performance.now());
    this.walkView.input = next;
    if (!next.forward && !next.right) this.walkView.blockedSeconds = 0;
    this.requestRender();
    return true;
  }

  jump() {
    if (!this.walkView || this.petFocus || this.helicopterView || this.active === false) return false;
    this.advanceWalkTo(performance.now());
    if (!jumpWalk(this.walkView, this.walkWorld)) return false;
    this.requestRender();
    return true;
  }

  advanceWalkTo(now) {
    const view = this.walkView;
    if (!view) return false;
    if (now <= this.lastWalkStep) return Boolean(view.jump || view.input.forward || view.input.right || view.cameraY !== view.eye.y);
    const dt = (now - this.lastWalkStep) / 1000;
    this.lastWalkStep = now;
    const wasAirborne = !!view.jump, previousY = view.eye.y;
    // A walking destination uses the same collision, speed and stair rules
    // as the joystick. Manual input always takes priority.
    const manual = view.input;
    if (view.guide && (manual.forward || manual.right || view.jump || this.petFocus)) view.guide = null;
    const guided = view.guide?.(view, dt);
    if (guided) view.input = guided;
    const moving = stepWalk(view, dt, this.walkWorld) || !!guided;
    view.input = manual;
    // Track the jump directly. Only smooth out any remaining stair height offset.
    if (wasAirborne) view.cameraY += view.eye.y - previousY;
    const dy = view.eye.y - view.cameraY;
    if (!dy) return moving;
    // Feet rise onto the surveyed tread immediately. Let the camera ease up to
    // eye height, including for the last step after the visitor stops moving.
    view.cameraY += dy * (1 - Math.exp(-dt / 0.08));
    if (this.reduced || Math.abs(view.eye.y - view.cameraY) < 0.001) view.cameraY = view.eye.y;
    return true;
  }

  exitWalkView() {
    if (!this.walkView) return false;
    this.walkView = null;
    this.cancelCanvasGesture();
    this.applyCamera();
    this.requestRender();
    return true;
  }

  /** Take the camera aboard. Keep the visitor's standing or walking position and last look direction. */
  enterDroneView() {
    if (this.helicopterView) return false;
    if (this.droneView) return true;
    if (!this.lawnView || !this.drone) return false;
    const resumeWalk = this.walkView
      ? { eye: this.walkView.eye.clone(), yaw: this.walkView.yaw, pitch: this.walkView.pitch }
      : null;
    // Launching mid-jump must not leave the returning walker suspended in mid-air.
    if (this.walkView?.jump) {
      const { x, z, floor } = this.walkView.jump.landing;
      resumeWalk.eye.set(x, floor + WALK_EYE, z);
    }
    if (this.walkView) this.walkView = null;
    const { home, yaw, mesh } = this.drone;
    if (!this.flightWorld) {
      const [cx, cz] = this.model.center;
      this.flightWorld = { cx, cz, radius: this.model.radius * 0.85, floor: AREA_STYLE.grass.y + 0.24, ceiling: 160,
        obstacles: flightObstacles([...(this.model.city || []), ...this.model.buildings], this.index.get("Z")?.height),
        trees: this.tallTrees() };
    }
    const eye = home.clone();
    eye.y = this.flightWorld.floor;
    this.droneView = { eye, yaw, pitch: -3 * DEG, input: droneInput(), takingOff: true, launchTarget: home.y + 3.8, resumeWalk };
    this.lastFlightStep = performance.now();
    mesh.visible = false;
    if (this.renderer?.shadowMap) this.renderer.shadowMap.needsUpdate = true;
    this.cancelCanvasGesture();
    this.clock = performance.now();
    this.applyCamera();
    this.requestRender();
    return true;
  }

  setDroneInput(input) {
    if (!this.droneView) return false;
    const next = droneInput(input), previous = this.droneView.input;
    if (next.forward === previous.forward && next.right === previous.right &&
      next.lift === previous.lift && next.turn === previous.turn) return true;
    // A press and release may both arrive between rendered frames, particularly while encoding video.
    this.advanceDroneTo(performance.now());
    this.droneView.input = next;
    this.requestRender();
    return true;
  }

  stepDrone(dt) {
    return !!this.droneView && stepFlight(this.droneView, dt, this.flightWorld);
  }

  advanceDroneTo(now) {
    if (!this.droneView) return false;
    // RAF timestamps refer to the start of a frame. A pointer event dispatched just before
    // the callback can have advanced the simulation past it. Keep a held stick ticking.
    if (now <= this.lastFlightStep) {
      const { input, takingOff } = this.droneView;
      return Boolean(takingOff || input.forward || input.right || input.lift || input.turn);
    }
    const elapsed = (now - this.lastFlightStep) / 1000;
    this.lastFlightStep = now;
    return this.stepDrone(elapsed);
  }

  exitDroneView({ restoreWalk = true } = {}) {
    if (!this.droneView) return false;
    const resumeWalk = restoreWalk ? this.droneView.resumeWalk : null;
    this.droneMedia?.stop();
    this.droneAudio?.endFlight();
    this.droneView = null;
    this.drone.mesh.visible = true;
    if (resumeWalk && this.lawnView) {
      this.walkView = {
        eye: resumeWalk.eye.clone(),
        yaw: resumeWalk.yaw,
        pitch: resumeWalk.pitch,
        cameraY: resumeWalk.eye.y,
        input: walkInput(),
        blockedSeconds: 0
      };
      this.lastWalkStep = performance.now();
    }
    if (this.renderer?.shadowMap) this.renderer.shadowMap.needsUpdate = true;
    this.cancelCanvasGesture();
    this.applyCamera();
    this.requestRender();
    return true;
  }

  /** Stop the ray at the anchor so the tower or a tree behind the lawn cannot hide it. */
  blockedAlong(ray, distance, meshes) {
    this.visibilityRay.ray.copy(ray);
    this.visibilityRay.far = Math.max(0, distance - 0.015);
    return meshes.some(mesh => this.visibilityRay.intersectObject(mesh, false).length > 0);
  }

  /** Building or lawn under a canvas point (CSS pixels), or null. */
  pick(x, y) {
    if (!this.size) return null;
    const pointer = new THREE.Vector2((x / this.size.width) * 2 - 1, -(y / this.size.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickables, false)[0];
    const ray = this.raycaster.ray;
    if (this.lawnView && !this.droneView && this.drone) {
      const at = ray.intersectBox(this.drone.bounds, new THREE.Vector3());
      if (at && at.distanceTo(ray.origin) < (hit?.distance ?? Infinity) && !this.blockedAlong(ray, at.distanceTo(ray.origin), this.lawnOccluders)) return DRONE_ID;
    }
    if (this.lawnEye && ray.direction.y < -0.001) {
      const distance = (AREA_STYLE.grass.y - ray.origin.y) / ray.direction.y;
      if (distance > 0 && distance < (hit?.distance ?? Infinity)) {
        const point = ray.at(distance, new THREE.Vector3());
        if (inside([point.x, point.z], this.lawn) && !this.blockedAlong(ray, distance, this.lawnOccluders)) return LAWN_ID;
      }
    }
    return hit?.object.userData.buildingId || null;
  }

  /** World point { buildingId, x, y, z } on a building surface or the campus ground plane, or null. */
  pickSpot(x, y) {
    if (!this.size) return null;
    const round1 = (v) => Math.round(v * 10) / 10;
    const pointer = new THREE.Vector2((x / this.size.width) * 2 - 1, -(y / this.size.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickables, false)[0];
    if (hit) {
      return {
        buildingId: hit.object.userData.buildingId || "",
        x: round1(hit.point.x),
        y: round1(clamp(hit.point.y, 0.8, 250)),
        z: round1(hit.point.z)
      };
    }
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8);
    const pt = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(groundPlane, pt)) return null;
    const [cx, cz] = this.model.center;
    if (Math.hypot(pt.x - cx, pt.z - cz) > this.model.radius * 0.86) return null;
    return { buildingId: "", x: round1(pt.x), y: 1.2, z: round1(pt.z) };
  }

  setSpot(spot) {
    if (!spot) {
      this.spotBeacon.visible = false;
      this.requestRender();
      return;
    }
    this.spotBeacon.position.set(spot.x, spot.y + 0.5, spot.z);
    this.spotBeacon.visible = true;
    this.requestRender();
  }

  /** Screen position (CSS pixels) of a world point, with a flag for points behind the camera. */
  project(x, y, z) {
    const point = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (point.x + 1) / 2 * (this.size?.width || 0), y: (1 - point.y) / 2 * (this.size?.height || 0), visible: point.z < 1 && point.z > -1 };
  }

  anchor(id) {
    if (id === DRONE_ID && this.drone) {
      const { x, y, z } = this.droneView?.eye || this.drone.home;
      return { x, y: y + this.drone.height, z };
    }
    if (id === LAWN_ID && this.lawnEye) return { x: this.lawnEye.x, y: AREA_STYLE.grass.y + 0.16, z: this.lawnEye.z };
    const building = this.index.get(id);
    if (!building) return null;
    return { x: (building.minX + building.maxX) / 2, y: building.height + 4, z: (building.minZ + building.maxZ) / 2 };
  }

  isPointVisible(key, x, y, z, ignoreBuildingId = "") {
    if (!this.size) return false;
    const p = this.project(x, y, z);
    if (!p.visible || p.x < 0 || p.y < 0 || p.x > this.size.width || p.y > this.size.height) return false;
    const eye = this.camera.position, now = performance.now();
    const cache = (this.pointVisibilityCache ||= new Map());
    const cached = cache.get(key);
    if (cached && Math.abs(cached.y - y) < 0.25 && cached.ignore === ignoreBuildingId) {
      const d2 = cached.eye.distanceToSquared(eye);
      if ((d2 < 0.01 && !this.lookTween) || (d2 < 9 && now - cached.time < 90)) return cached.visible;
    }
    const target = new THREE.Vector3(x, y, z), direction = target.sub(eye), distance = direction.length();
    const ray = new THREE.Ray(eye, direction.normalize());
    const meshes = ignoreBuildingId
      ? this.pickables.filter(mesh => mesh.userData?.buildingId !== ignoreBuildingId)
      : this.pickables;
    const visible = distance <= 2.5 || !this.blockedAlong(ray, distance - 2.0, meshes);
    cache.set(key, { eye: eye.clone(), y, ignore: ignoreBuildingId, time: now, visible });
    return visible;
  }

  isAnchorVisible(id) {
    const anchor = this.anchor(id);
    if (!anchor || !this.size) return false;
    const p = this.project(anchor.x, anchor.y, anchor.z);
    if (!p.visible || p.x < 0 || p.y < 0 || p.x > this.size.width || p.y > this.size.height) return false;
    // Projection can change during a pan, but the line of sight depends only on eye position.
    // Recheck during orbit at most ten times per second unless a cut moved the camera by metres.
    const eye = this.camera.position, cached = this.visibilityCache, now = performance.now();
    if (cached?.id === id) {
      const d2 = cached.eye.distanceToSquared(eye);
      if ((d2 < 0.01 && !this.lookTween) || (d2 < 25 && now - cached.time < 100)) return cached.visible;
    }
    const target = new THREE.Vector3(anchor.x, anchor.y, anchor.z), direction = target.sub(eye), distance = direction.length();
    const ray = new THREE.Ray(eye, direction.normalize());
    const visible = !this.blockedAlong(ray, distance, this.pickables)
      && ((id !== LAWN_ID && id !== DRONE_ID) || !this.blockedAlong(ray, distance, this.lawnOccluders));
    this.visibilityCache = { id, eye: eye.clone(), time: now, visible };
    return visible;
  }

  applyCamera() {
    if (this.currentLook && this.scene?.fog) {
      // Looking across the lawn includes the full sky. Its distant buildings
      // should disappear into air. Only the miniature map fades into the page.
      this.fade.value.z = this.model.radius * (this.lawnView ? 4 : 0.93);
      this.scene.fog.density = this.currentLook.fogDensity * (this.lawnView ? 1 : Math.min(1, 260 / Math.max(260, this.view.dist)));
    }
    if (this.helicopterView && this.size) {
      this.helicopterView.compose(this.camera, this.size);
      return;
    }
    if (this.petFocus && this.size) {
      this.petFocus.compose(this);
      return;
    }
    if (this.lawnView) {
      const { eye, yaw, pitch } = this.droneView || this.walkView || this.lawnView, camera = this.camera;
      camera.position.copy(eye);
      if (this.walkView) camera.position.y = this.walkView.cameraY;
      camera.rotation.set(pitch, -yaw, 0, "YXZ");
      if (this.size) {
        const aspect = this.size.width / this.size.height, fov = this.drone && !this.droneView ? 76 : 68;
        if (camera.aspect !== aspect || camera.fov !== fov || camera.near !== 0.08 || camera.far !== 3500 || camera.view?.enabled) {
          camera.aspect = aspect;
          camera.fov = fov;
          camera.near = 0.08;
          camera.far = 3500;
          if (camera.view?.enabled) camera.clearViewOffset();
          else camera.updateProjectionMatrix();
        }
      }
      camera.updateMatrixWorld();
      return;
    }
    const { target, yaw, dist } = this.view;
    const pitch = Math.max(this.view.pitch, -Math.asin(Math.min(1, Math.max(0, target.y - 1.2) / dist)));  // looking up, never from underground
    const camera = this.camera;
    camera.position.set(
      target.x + dist * Math.cos(pitch) * Math.sin(yaw),
      target.y + dist * Math.sin(pitch),
      target.z + dist * Math.cos(pitch) * Math.cos(yaw)
    );
    camera.lookAt(target);
    if (this.size) {
      const { width, height } = this.size;
      camera.aspect = width / height;
      camera.setViewOffset(width, height, -(this.layout.cx - 0.5) * width, -(this.layout.cy - 0.5) * height, width, height);
      // An entrance photo is composed across the portal. Keep its horizontal coverage on
      // portrait screens without backing the camera into the station canopy or the street.
      camera.fov = this.closeMode && camera.aspect < 1.25
        ? Math.min(115, 2 * Math.atan(Math.tan(this.view.fov * DEG / 2) * 1.25 / camera.aspect) / DEG)
        : this.view.fov;
      camera.near = Math.max(dist < 40 ? 1.5 : 4, dist * 0.08);
      camera.far = dist + 2400;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  step(now) {
    const elapsed = Math.max(0, (now - this.clock) / 1000);
    const dt = Math.min(0.05, elapsed);
    this.clock = now;
    let moving = !!this.petFocus && (this.petFocus.entering || this.petFocus.zoom !== this.petFocus.zoomTarget || this.pettingHand?.releasingAt != null), busy = moving || !!(this.tween || (!this.lawnView && this.drag) || this.pinch);
    if (this.helicopterView?.step(Math.min(elapsed, .25))) moving = busy = true;
    if (this.advanceDroneTo(now)) moving = busy = true;
    if (this.advanceWalkTo(now)) moving = busy = true;
    if (this.galleryWink?.(this.reduced ? null : this.walkView, now)) moving = busy = true;
    if (this.walkView) {
      this.pets?.collide(this.walkView);
      this.christmas?.collide(this.walkView);
    }
    let lively = false;
    for (const toys of [this.pets, this.christmas]) {
      const state = toys?.step(dt, now);
      if (state?.busy) busy = true;
      if (state?.alive) lively = true;
    }
    if (this.tween) {
      const { from, to, start, ms, hop } = this.tween;
      const t = clamp((now - start) / ms, 0, 1), k = easeInOut(t);
      this.view.target.lerpVectors(from.target, to.target, k);
      this.view.yaw = from.yaw + wrapAngle(to.yaw - from.yaw) * k;
      this.view.pitch = lerp(from.pitch, to.pitch, k);
      this.view.dist = lerp(from.dist, to.dist, k) + hop * Math.sin(Math.PI * k);
      this.view.fov = lerp(from.fov, to.fov, k);
      if (t >= 1) this.tween = null;
      moving = true;
    } else if (!this.drag && !this.lawnView) {
      if (Math.abs(this.velocity) > 1e-5) {
        this.view.yaw += this.velocity;
        this.velocity *= Math.pow(0.9, dt * 60);
        moving = busy = true;
      }
      if (this.autoRotate && !this.reduced && now - this.idleSince > 3500) {
        if (this.closeMode) {  // an entrance backs onto its building: sway in front of it rather than swing round behind
          if (this.swayFrom !== this.idleSince) [this.swayFrom, this.swayYaw] = [this.idleSince, this.view.yaw];
          this.view.yaw = this.swayYaw + 8 * DEG * Math.sin((now - this.idleSince - 3500) * 0.00032);
        } else this.view.yaw += dt * (this.overviewMode === false ? 0.07 : 0.045);
        moving = true;
      }
    }
    if (this.lookTween) {  // seasons and day/night blend instead of jumping
      const { from, to, start, ms } = this.lookTween, t = clamp((now - start) / ms, 0, 1);
      this.applyLook(this.mixLook(from, to, easeInOut(t)));
      if (t >= 1) {
        this.lookTween = null;
        this.captureReflections();
      }
      moving = busy = true;
    }
    if (this.particles?.visible) this.updateParticles(dt, now);
    if (this.rain?.visible) {
      this.updateRain(dt, now);
      if (this.currentLook) this.hemi.intensity = this.currentLook.hemiIntensity + (this.flash || 0) * 2.6;
    }
    const pulsing = !this.reduced && (lively || this.overlays.length > 0 || this.ring.visible || this.spotBeacon?.visible || !!this.particles?.visible || !!this.rain?.visible);
    if (pulsing) {
      const wave = 0.5 + 0.5 * Math.sin(now / 420);
      this.overlay.opacity = 0.16 + 0.16 * wave;
      this.ring.material.opacity = 0.45 + 0.4 * wave;
      if (this.spotBeacon?.visible) {
        const s = 0.85 + 0.35 * wave;
        this.spotBeacon.scale.set(s, s, 1);
        this.spotBeacon.material.opacity = 0.55 + 0.4 * wave;
      }
    }
    return { moving: moving || busy, busy, pulsing };
  }

  frame(now) {
    this.raf = 0;
    if (!this.active || this.disposed) return;
    const { moving, busy, pulsing } = this.step(now);
    // Interaction runs at full rate; idle drift and pulsing settle for ~30 fps.
    if (busy || this.dirty || now - (this.lastRender || 0) > 32) this.render();
    if ((moving || pulsing || this.droneMedia?.needsFrames) && !this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  render() {
    this.dirty = false;
    this.lastRender = performance.now();
    this.applyCamera();
    this.renderer.render(this.scene, this.camera);
    this.droneMedia?.frame(this.lastRender);
    this.hooks.onFrame?.(this);
  }

  requestRender() {
    this.dirty = true;
    if (!this.raf && this.active && !this.disposed) this.raf = requestAnimationFrame(this.frame);
  }

  setActive(active) {
    if (this.active === active) return;
    this.pets?.setActive(active);
    this.christmas?.setActive(active);
    if (!active) this.droneMedia?.stop();
    this.droneAudio?.setSceneActive(active);
    if (!active && this.droneView) this.droneView.input = droneInput();
    if (!active && this.walkView) { this.walkView.input = walkInput(); this.walkView.blockedSeconds = 0; }
    if (!active) this.cancelCanvasGesture();
    this.active = active;
    if (active) {
      this.clock = performance.now();
      if (this.droneView) this.lastFlightStep = this.clock;
      if (this.walkView) this.lastWalkStep = this.clock;
      this.requestRender();
    } else if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  cancelCanvasGesture() {
    this.closePetFocus();
    this.releaseCanvasPointers();
  }

  checkPointerLayout(sizeChanged = false) {
    const rotated = campusIsRotated(this.canvas);
    const changed = rotated !== this.pointerRotated || sizeChanged;
    this.pointerRotated = rotated;
    if (changed && (this.pointers?.size || this.stroke)) this.releaseCanvasPointers();
  }

  releaseCanvasPointers() {
    this.endStroke(true);
    this.petFocus?.hand(this, null);
    const ids = [...this.pointers.keys()];
    this.pointers.clear();
    this.drag = this.pinch = null;
    this.velocity = 0;
    for (const id of ids) if (this.canvas?.hasPointerCapture?.(id)) this.canvas.releasePointerCapture(id);
  }

  /** Pet, gift or festive figure under a canvas point (CSS pixels) that no building or prop hides. */
  touchAt(x, y) {
    if (this.helicopterView) return null;
    if ((!this.pets && !this.christmas) || !this.lawnView || !this.size || !this.camera || !this.raycaster) return null;
    this.raycaster.setFromCamera(new THREE.Vector2((x / this.size.width) * 2 - 1, -(y / this.size.height) * 2 + 1), this.camera);
    const ray = this.raycaster.ray;
    let best = null;
    for (const toys of [this.pets, this.christmas]) {
      const target = toys?.hit(ray);
      if (target && (!best || target.distance < best.distance)) best = target;
    }
    if (!best || this.blockedAlong(ray, best.distance, [...(this.pickables || []), ...(this.lawnOccluders || [])])) return null;
    return best;
  }

  /** Let go of the animal being stroked. */
  endStroke(cancel = false) {
    const stroke = this.stroke;
    if (!stroke) return;
    this.stroke = null;
    stroke.owner.end(performance.now(), { cancel: cancel || stroke.hover });
    if (this.canvas?.hasPointerCapture?.(stroke.id)) this.canvas.releasePointerCapture(stroke.id);
    if (this.canvas?.style) this.canvas.style.cursor = "";
    this.requestRender();
  }

  openPetFocus(pet) {
    if (!pet || this.petFocus || !this.lawnView || this.droneView || this.helicopterView) return false;
    this.pets?.primeSound?.();
    if (this.walkView) this.walkView.input = walkInput();
    this.petFocus = new PetFocus(this, pet);
    this.hooks.onPetFocus?.(pet.def);
    this.requestRender();
    return true;
  }

  closePetFocus() {
    if (!this.petFocus) return;
    this.endStroke(true);
    this.pets?.finishPetting?.(this.petFocus.pet);
    this.pettingHand?.hide();
    this.petFocus.restoreShadow(this);
    this.petFocus = null;
    this.hooks.onPetFocus?.(null);
    this.applyCamera();
    this.requestRender();
  }

  listen() {
    const canvas = this.canvas, win = canvas.ownerDocument.defaultView;
    const local = event => campusPointerPoint(canvas, event);
    // Orbit and pinch only need relative motion; avoid reading layout on every move.
    this.pointerRotated = campusIsRotated(canvas);
    const axes = event => campusPointerAxes(event, this.pointerRotated);
    const pressureOf = (event, hover) => {
      if (hover) return .64;
      const sensed = event.pointerType === "pen" || (event.pointerType === "touch" && event.pressure !== .5);
      return sensed && event.pressure > 0
        ? clamp(.23 + event.pressure * .77, .23, 1) : .9;
    };
    const beginPet = (event, hover = false) => {
      if (this.petFocus?.entering) return false;
      const at = local(event), focus = this.petFocus;
      if (!this.size || at.x < 0 || at.x > this.size.width || at.y < 0 || at.y > this.size.height) return false;
      const target = this.touchAt(at.x, at.y);
      if (!target?.stroke || (focus && target.pet !== focus.pet)) return false;
      const pressure = pressureOf(event, hover);
      if (!target.owner.begin(target, this.raycaster.ray, performance.now(), { hover, pressure })) return false;
      this.stroke = { id: event.pointerId, owner: target.owner, pet: target.pet, last: at, travel: 0, started: performance.now(), hover };
      if (focus) focus.hand(this, target, pressure);
      else if (canvas.style) canvas.style.cursor = target.owner.pettingCursor || "grabbing";
      if (!hover) {
        try { canvas.setPointerCapture?.(event.pointerId); } catch { /* window listeners also handle release */ }
      }
      this.idleSince = performance.now();
      this.requestRender();
      return true;
    };
    this.handlers = {
      pointerdown: (event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        this.checkPointerLayout();
        if (this.stroke?.hover) this.endStroke(true);
        if (this.lawnView && (this.pointers.size || this.stroke)) return;
        if (this.lawnView && !this.droneView && this.pets && beginPet(event)) return;
        if (this.petFocus) return;
        const point = axes(event);
        this.pointers.set(event.pointerId, point);
        if (this.pointers.size === 1) this.drag = { ...point, start: point, yaw: this.view.yaw, pitch: this.view.pitch, moved: false, last: point, time: performance.now() };
        else if (this.pointers.size === 2 && this.zoom) {
          const [a, b] = [...this.pointers.values()];
          this.pinch = { span: Math.hypot(a.x - b.x, a.y - b.y), dist: this.view.dist };
        }
        canvas.setPointerCapture?.(event.pointerId);
        this.tween = null;
        this.velocity = 0;
        this.idleSince = performance.now();
      },
      pointermove: (event) => {
        if (this.pointers.size || this.stroke) this.checkPointerLayout();
        if (this.stroke?.id === event.pointerId) {
          const stroke = this.stroke;
          if (!stroke.hover && event.pointerType === "mouse" && event.buttons === 0) { this.endStroke(true); return; }
          const at = local(event), pixels = Math.hypot(at.x - stroke.last.x, at.y - stroke.last.y);
          stroke.last = at;
          stroke.travel += pixels;
          this.raycaster.setFromCamera(new THREE.Vector2((at.x / this.size.width) * 2 - 1, -(at.y / this.size.height) * 2 + 1), this.camera);
          const pressure = pressureOf(event, stroke.hover);
          const contact = stroke.owner.move(this.raycaster.ray, { pixels, pressure });
          this.petFocus?.hand(this, contact ? stroke.owner.handContact : null, pressure);
          if (stroke.hover && !contact) this.endStroke(true);
          this.requestRender();
          return;
        }
        if (this.petFocus) {
          if (event.pointerType === "mouse" && !event.buttons && !this.stroke && !beginPet(event, true)) this.petFocus.hand(this, null);
          return;
        }
        if (!this.pointers.has(event.pointerId)) {
          if (!this.helicopterView && event.pointerType === "mouse" && (!this.lawnView || this.pets || this.christmas)) this.queueHover(local(event));
          return;
        }
        if (event.pointerType === "mouse" && event.buttons === 0) {
          this.cancelCanvasGesture();
          return;
        }
        const point = axes(event);
        this.pointers.set(event.pointerId, point);
        if (this.pinch && this.pointers.size === 2) {
          const [a, b] = [...this.pointers.values()];
          this.view.dist = clamp(this.pinch.dist * this.pinch.span / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), this.limits.min, this.limits.max);
          this.requestRender();
          return;
        }
        const drag = this.drag;
        if (!drag) return;
        const dx = point.x - drag.start.x, dy = point.y - drag.start.y;
        if (!drag.moved && Math.hypot(dx, dy) > 5) drag.moved = true;
        if (!drag.moved) return;
        if (this.lawnView) {
          // Touch steers the view toward the swipe. Mouse and pen drag the scenery.
          const degreesPerPixel = (event.pointerType === "touch" ? 100 : -100) / Math.max(320, this.size?.height || 600);
          this.turnLawnView((point.x - drag.last.x) * degreesPerPixel, (drag.last.y - point.y) * degreesPerPixel, false);
          drag.last = point;
          return;
        }
        const now = performance.now();
        this.view.yaw = drag.yaw - dx * 0.0058;
        this.view.pitch = clamp(drag.pitch + dy * 0.004, (this.closeMode ? -8 : 14) * DEG, 74 * DEG);
        this.velocity = -(point.x - drag.last.x) * 0.0058 * Math.min(1, 16 / Math.max(1, now - drag.time));
        drag.last = point;
        drag.time = now;
        this.idleSince = now;
        this.hooks.onHover?.(null);
        this.requestRender();
      },
      pointerup: (event) => {
        if (this.pointers.size || this.stroke) this.checkPointerLayout();
        if (this.stroke?.id === event.pointerId) {
          const { travel, started, pet, hover } = this.stroke;
          if (hover && event.type !== "pointercancel") return;
          const tap = !hover && event.type === "pointerup" && travel <= 6 && performance.now() - started < 450;
          this.endStroke(event.type !== "pointerup");
          this.petFocus?.hand(this, null);
          if (tap && !this.petFocus) this.openPetFocus(pet);
          else if (this.petFocus && event.type === "pointerup" && event.pointerType === "mouse" && !hover) beginPet(event, true);
          return;
        }
        if (!this.pointers.has(event.pointerId)) return;
        const drag = this.drag;
        this.pointers.delete(event.pointerId);
        if (this.pinch && this.pointers.size === 1) {
          const point = this.pointers.values().next().value;
          this.drag = { start: point, last: point, yaw: this.view.yaw, pitch: this.view.pitch, moved: true, time: performance.now() };
        }
        if (this.pointers.size < 2) this.pinch = null;
        if (this.pointers.size) return;
        this.drag = null;
        this.idleSince = performance.now();
        const release = axes(event);
        if (!this.helicopterView && drag && !drag.moved && event.type === "pointerup" && event.target === canvas &&
          Math.hypot(release.x - drag.start.x, release.y - drag.start.y) <= 5) {
          const point = local(event);
          if (point.x >= 0 && point.x <= this.size.width && point.y >= 0 && point.y <= this.size.height) {
            if (!this.lawnView) this.hooks.onPick?.(this.pick(point.x, point.y), this.pickSpot(point.x, point.y));
            else {
              const target = this.touchAt(point.x, point.y);
              if (target && !target.stroke) target.owner.tap(target);
              else if (!this.droneView && this.pick(point.x, point.y) === DRONE_ID) this.hooks.onPick?.(DRONE_ID, null);
              else if (!this.droneView) this.hooks.onLawnTap?.(point);
            }
          }
          this.velocity = 0;
        }
        if (event.type !== "pointerup") this.velocity = 0;
        this.requestRender();
      },
      pointerleave: () => {
        if (this.stroke?.hover) this.endStroke(true);
        this.petFocus?.hand(this, null);
        if (!this.drag) {
          this.setHover(null);
          this.hooks.onHover?.(null);
        }
      },
      wheel: (event) => {
        if (!this.zoom || this.lawnView) return;
        event.preventDefault();
        this.tween = null;
        this.view.dist = clamp(this.view.dist * Math.exp(event.deltaY * 0.0011), this.limits.min, this.limits.max);
        this.idleSince = performance.now();
        this.requestRender();
      }
    };
    this.handlers.pointercancel = this.handlers.pointerup;
    this.handlers.lostpointercapture = this.handlers.pointerup;
    for (const [type, handler] of Object.entries(this.handlers)) canvas.addEventListener(type, handler, type === "wheel" ? { passive: false } : undefined);
    this.onCanvasBlur = () => this.cancelCanvasGesture();
    this.onInputOrientation = () => this.checkPointerLayout(true);
    if (win.screen?.orientation?.addEventListener) win.screen.orientation.addEventListener("change", this.onInputOrientation);
    else win.addEventListener("orientationchange", this.onInputOrientation);
    win.addEventListener("pointerup", this.handlers.pointerup, true);
    win.addEventListener("pointercancel", this.handlers.pointerup, true);
    win.addEventListener("blur", this.onCanvasBlur);
  }

  queueHover(point) {
    this.hoverPoint = point;
    if (this.hoverQueued) return;
    this.hoverQueued = true;
    requestAnimationFrame(() => {
      this.hoverQueued = false;
      if (this.disposed || this.drag || this.petFocus) return;
      if (this.lawnView) {
        if (this.canvas?.style && !this.stroke) {
          const target = this.touchAt(this.hoverPoint.x, this.hoverPoint.y);
          this.canvas.style.cursor = target ? target.cursor
            : !this.droneView && this.pick(this.hoverPoint.x, this.hoverPoint.y) === DRONE_ID ? "pointer" : "";
        }
        return;
      }
      const id = this.pick(this.hoverPoint.x, this.hoverPoint.y);
      this.setHover(id);
      this.hooks.onHover?.(id, this.hoverPoint);
    });
  }

  dispose() {
    this.disposed = true;
    this.pettingHand?.dispose();
    this.pets?.dispose();
    this.christmas?.dispose();
    this.droneMedia?.dispose();
    this.droneAudio?.setSceneActive(false);
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.handlers) {
      const win = this.canvas.ownerDocument.defaultView;
      this.cancelCanvasGesture();
      win.removeEventListener("pointerup", this.handlers.pointerup, true);
      win.removeEventListener("pointercancel", this.handlers.pointerup, true);
      win.removeEventListener("blur", this.onCanvasBlur);
      if (win.screen?.orientation?.removeEventListener) win.screen.orientation.removeEventListener("change", this.onInputOrientation);
      else win.removeEventListener("orientationchange", this.onInputOrientation);
    }
    for (const [type, handler] of Object.entries(this.handlers || {})) this.canvas.removeEventListener(type, handler);
    for (const item of this.disposables) item.dispose?.();
    this.reflection?.dispose();
    this.pmrem?.dispose();
    for (const mesh of [...(this.canopies || []), ...(this.limbs || []), this.treeShade]) mesh?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
