// Hotel ICON and the School of Hotel and Tourism Management share one complex.
// The four OSM parts follow the diagonal street grid. The hotel's exterior photos and
// Rocco Design's block plan show the open atrium, pool deck and striped guest-room slab.
import { Mesher, addCap, addEmblem, block, ccw, clipRing, column, edge, face, mergeMeshers, offsetRing, pointsOf, prism, wall } from "./campusGeometry.js";

export const HOTEL_PARTS = ["glass", "panel", "atrium", "metal", "copper", "dark", "roof", "deck", "pool", "green", "gold", "hotelSign", "schoolSign"];

// Along the harbour-facing terrace from the science museum towards the highway.
const NE = [0.747, -0.665], SE = [-NE[1], NE[0]];
const dot = (point, dir) => point[0] * dir[0] + point[1] * dir[1];
const opposite = ([x, z]) => [-x, -z];
const sides = ring => ring.map((p, i) => edge(p, ring[(i + 1) % ring.length]));
const outward = (e, dir) => e.nx * dir[0] + e.nz * dir[1];
const toward = (edges, dir) => edges.reduce((a, b) => outward(b, dir) * b.length > outward(a, dir) * a.length ? b : a);

function skin(m, ring, lo, hi, tile) {
  for (const e of sides(ring)) {
    wall(m, e.at(0), e.at(e.length), lo, hi, [0, e.length / tile.tileW], [lo / tile.tileH, hi / tile.tileH]);
  }
}

function slab(m, ring, y, depth) {
  prism(m, ring, y - depth, y);
}

// The cladding is a series of broad aluminium blades, each with a narrower companion.
// The window tile supplies the finer mullions and the individually illuminated panes.
function stripes(m, e, lo, hi, spacing, tile, full = e) {
  const bays = Math.max(1, Math.round(full.length / spacing)), span = full.length / bays;
  const start = full.along(e.at(0));
  function strip(left, right, depth) {
    const a = Math.max(0, left - start), b = Math.min(e.length, right - start);
    if (b - a > 0.02) block(m, e.at, a, b, -0.04, depth, lo, hi, tile);
  }
  for (let k = 0; k < bays; k++) {
    const a = k * span;
    strip(a, a + span * (k % 3 === 1 ? 0.30 : 0.22), 0.18);
    strip(a + span * 0.61, a + span * 0.66, 0.11);
  }
}

function towerFacade(out, ring, lo, hi, tiles, fullEdges) {
  for (const e of sides(ring)) {
    const splitEnd = outward(e, SE) < -0.88;
    if (splitEnd) {
      // Two grey cheeks flank a dark vertical slot at the sports-ground end.
      wall(out.dark, e.at(0), e.at(e.length), lo, hi);
      if (e.length < 10) block(out.metal, e.at, 0, e.length, -0.08, 0.18, lo, hi);
      continue;
    }
    // Keep the stripe positions and mullions aligned where a setback shortens a facade.
    const p = e.at(0);
    const full = fullEdges.find(side => {
      if (side.ux * e.ux + side.uz * e.uz < 0.9999) return false;
      const start = side.along(p), [x, z] = side.at(start);
      return start >= -0.01 && start + e.length <= side.length + 0.01 && Math.hypot(p[0] - x, p[1] - z) < 0.01;
    }) || e;
    const start = full.along(p);
    wall(out.glass, e.at(0), e.at(e.length), lo, hi,
      [start / tiles.hotelGlass.tileW, (start + e.length) / tiles.hotelGlass.tileW], [lo / tiles.hotelGlass.tileH, hi / tiles.hotelGlass.tileH]);
    if (full.length > 5) stripes(out.panel, e, lo, hi, 4.65, tiles.hotelPanel, full);
  }
}

// Eight interlocking gold loops form the small hotel crest on the tower crown.
function rosette(m, front, along, y) {
  for (let k = 0; k < 8; k++) {
    const angle = k * Math.PI / 4;
    function point(t, width) {
      const r = 0.69 + (0.67 + width) * Math.cos(t), s = (0.38 + width) * Math.sin(t);
      const [x, z] = front.at(along + r * Math.cos(angle) - s * Math.sin(angle), 0.4);
      return [x, y + r * Math.sin(angle) + s * Math.cos(angle), z];
    }
    for (let j = 0; j < 16; j++) {
      const a = j * Math.PI / 8, b = (j + 1) * Math.PI / 8;
      m.quad(point(a, 0.09), point(b, 0.09), point(b, -0.06), point(a, -0.06));
    }
  }
}

function guestTower(out, ring, base, top, terrace, tiles) {
  const depths = ring.map(p => dot(p, SE)), north = Math.min(...depths), south = Math.max(...depths);
  const depth = south - north, cut = south - depth * 0.34;
  const fullEdges = sides(ring);
  const northOf = (r, line) => clipRing(r, -SE[0], -SE[1], -line);
  const southOf = (r, line) => clipRing(r, SE[0], SE[1], line);

  // The school and residence flank a tall cross-building opening. Narrow return
  // walls carry the bridge. Do not extrude the whole hotel footprint to the street.
  const stem = offsetRing(ring, 0.85);
  for (const pier of [northOf(stem, north + depth * 0.12), southOf(stem, north + depth * 0.56)]) {
    skin(out.atrium, pier, 0.3, base, tiles.zGlass);
    addCap(out.roof, [pier], () => base);
  }
  skin(out.glass, stem, base, terrace, tiles.hotelGlass);
  for (const e of sides(stem)) if (e.length > 9) stripes(out.panel, e, base, terrace, 3.6, tiles.hotelPanel);
  addCap(out.dark, [stem], () => base, undefined, 8, true);
  addCap(out.deck, [stem], () => terrace);

  // At pool level the southeast end steps back behind a two-storey glass lounge.
  const loungeTop = terrace + 8.0, lounge = southOf(offsetRing(ring, 2.7), cut - 0.2);
  skin(out.atrium, lounge, terrace, loungeTop, tiles.zGlass);
  towerFacade(out, northOf(ring, cut), terrace, loungeTop, tiles, fullEdges);
  addCap(out.dark, [southOf(ring, cut)], () => loungeTop, undefined, 8, true);
  towerFacade(out, ring, loungeTop, top - 2.4, tiles, fullEdges);

  // Flat, stepped crown with screened plant set behind the top edge.
  const crown = southOf(ring, north + 2.0);
  towerFacade(out, crown, top - 2.4, top, tiles, fullEdges);
  addCap(out.roof, [northOf(ring, north + 2.0)], () => top - 2.4);
  const parapet = offsetRing(crown, 0.23).reverse();
  addCap(out.roof, [crown], () => top - 1.55);
  skin(out.metal, parapet, top - 1.55, top, tiles.hotelPanel);
  addCap(out.panel, [crown, parapet], () => top);
  const front = toward(fullEdges, NE);
  for (const a of [11, 18]) {
    block(out.metal, front.at, a, a + 5.6, -13, -9.5, top - 1.56, top - 0.55);
    for (let l = a + 0.3; l < a + 5.4; l += 0.58) {
      block(out.dark, front.at, l, l + 0.27, -12.7, -9.8, top - 0.55, top - 0.50);
    }
  }
  // The gold rosette sits on a pale panel at the southeast corner of the main elevation.
  const along = 2.6;
  block(out.panel, front.at, 0, 4.3, 0.18, 0.32, loungeTop, top - 7.9, tiles.hotelPanel);
  block(out.panel, front.at, along - 2.6, along + 2.6, 0.18, 0.36, top - 6.1, top, tiles.hotelPanel);
  rosette(out.gold, front, along, top - 3.1);
}

function academicTerrace(out, ring, top, tiles) {
  skin(out.glass, ring, 0.3, top - 0.45, tiles.hotelGlass);
  const edges = sides(ring);
  for (const e of edges) {
    stripes(out.panel, e, 5.8, top - 0.45, 3.35, tiles.hotelPanel);
    block(out.metal, e.at, 0, e.length, -0.06, 0.2, 13.4, 13.72);
  }
  slab(out.deck, ring, top, 0.45);
  const e = toward(edges, SE), end = e.length;
  // A long lap pool sits on the harbour side of the school roof, clear of the tower.
  block(out.panel, e.at, 2.8, end - 2.8, -6.0, -1.6, top, top + 0.15);
  block(out.pool, e.at, 3.12, end - 3.12, -5.68, -1.92, top + 0.15, top + 0.18);
  block(out.metal, e.at, 0.4, end - 0.4, -0.27, -0.15, top + 1.04, top + 1.12);
  for (let a = 0.6; a < end; a += 2.4) block(out.metal, e.at, a, a + 0.08, -0.25, -0.17, top, top + 1.05);
  for (let a = 4; a < end - 4; a += 3.6) {
    block(out.deck, e.at, a, a + 0.79, -8.4, -6.65, top + 0.12, top + 0.33);
    block(out.panel, e.at, a, a + 0.79, -8.4, -7.87, top + 0.33, top + 0.66);
  }
  const school = toward(edges, NE);
  block(out.dark, school.at, 0.6, 10.6, -0.06, 0.28, 4.35, 5.8);
  face(out.schoolSign, school.at(0.8, 0.30), school.at(10.4, 0.30), 4.4, 5.75);
  addEmblem(out.gold, school, school.length * 0.78, top - 3.6, 1.85, 0.27, 0.12);
}

function residence(out, ring, top, tiles) {
  skin(out.dark, ring, 0.28, top, tiles.hotelPanel);
  const edges = sides(ring);
  for (const e of edges) {
    if (e.length < 4) continue;
    wall(out.atrium, e.at(0.25, 0.04), e.at(e.length - 0.25, 0.04), 3.8, top - 1.0,
      [0, e.length / tiles.zGlass.tileW], [0, (top - 4.8) / tiles.zGlass.tileH]);
    const bays = Math.max(1, Math.round(e.length / 1.7));
    for (let i = 0; i < bays; i++) {
      const a = i * e.length / bays;
      block(out.copper, e.at, a, a + 0.48, -0.05, 0.55, 1.0, top);
    }
  }
  slab(out.roof, ring, top + 0.02, 0.35);
  const green = offsetRing(ring, 1.12);
  addCap(out.green, [green], () => top + 0.06);
}

function streetPodium(out, ring, top, tiles) {
  const inset = offsetRing(ring, 0.8);
  skin(out.atrium, inset, 0.27, top - 0.6, tiles.zGlass);
  slab(out.deck, ring, top, 0.65);
  const entrance = toward(sides(ring), opposite(NE));
  const end = entrance.length;
  block(out.panel, entrance.at, 1, end - 1, -0.9, 0.48, 5.8, 7.6, tiles.hotelPanel);
  block(out.metal, entrance.at, 1, end - 1, -0.7, 2.8, 5.52, 5.85);
  for (const a of [2.0, end - 2.0]) column(out.dark, entrance.at(a, 1.65), 0.36, 0.27, 5.55, tiles.hotelPanel);
  const middle = end / 2;
  face(out.hotelSign, entrance.at(middle - 3.45, 0.50), entrance.at(middle + 3.45, 0.50), 5.9, 7.5);
}

export function buildHotelIcon(building, tiles) {
  const out = Object.fromEntries(HOTEL_PARTS.map(key => [key, new Mesher()]));
  const terrace = building.volumes.find(v => v.part === "terrace");
  for (const volume of building.volumes) {
    const ring = ccw(pointsOf(volume.r[0]));
    switch (volume.part) {
      case "tower": guestTower(out, ring, volume.b, volume.h, terrace?.h ?? volume.b + 12, tiles); break;
      case "terrace": academicTerrace(out, ring, volume.h, tiles); break;
      case "residence": residence(out, ring, volume.h, tiles); break;
      case "podium": streetPodium(out, ring, volume.h, tiles); break;
    }
  }
  return mergeMeshers(HOTEL_PARTS.map(key => out[key]));
}
