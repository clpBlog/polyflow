// Static sky exposure and short-range contact shadows for the Hung Hom podium.
// Bake the actual slabs, piers and planter edges once. This also works with the
// sun switched off (mobile economy mode), in reflections and in drone photos.
import * as THREE from "three";

const span = 512, size = 2048, scale = size / span;

// Store height and fractional coverage separately, so a mip level still
// distinguishes open sky from the edge of a tall roof. B/A hold wall contacts
// on the ground and the elevated promenades, independent of the roof above.
export function campusShadeMap(meshes, [cx, cz]) {
  const pixels = new Uint8Array(size * size * 4);
  const projectX = x => (x - cx) * scale + size / 2;
  const projectZ = z => (z - cz) * scale + size / 2;
  function slab(x0, z0, x1, z1, x2, z2, height) {
    const first = Math.max(0, Math.ceil(Math.min(z0, z1, z2) - 0.5));
    const last = Math.min(size, Math.ceil(Math.max(z0, z1, z2) - 0.5));
    for (let row = first; row < last; row++) {
      const z = row + 0.5;
      const a = (z0 > z) !== (z1 > z) ? x0 + (x1 - x0) * (z - z0) / (z1 - z0) : x2 + (x0 - x2) * (z - z2) / (z0 - z2);
      const b = (z1 > z) !== (z2 > z) ? x1 + (x2 - x1) * (z - z1) / (z2 - z1) : x2 + (x0 - x2) * (z - z2) / (z0 - z2);
      const start = Math.max(0, Math.ceil(Math.min(a, b) - 0.5)), end = Math.min(size, Math.ceil(Math.max(a, b) - 0.5));
      for (let i = (row * size + start) * 4, stop = (row * size + end) * 4; i < stop; i += 4) {
        pixels[i] = Math.max(pixels[i], height);
        pixels[i + 1] = 255;
      }
    }
  }
  function contact(x, z, u, v, channel) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(u - x), Math.abs(v - z)) * 1.3));
    for (let k = 0; k <= n; k++) {
      const col = Math.floor(x + (u - x) * k / n), row = Math.floor(z + (v - z) * k / n);
      if (col >= 0 && row >= 0 && row < size && col < size) pixels[(row * size + col) * 4 + channel] = 255;
    }
  }
  for (const mesh of meshes) {
    // Structural meshes emitted by Mesher are unindexed in campus coordinates.
    const g = mesh.geometry, p = g.attributes.position.array, normals = g.attributes.normal?.array;
    if (!mesh.castShadow || !normals || g.index || mesh.isInstancedMesh) continue;
    for (let i = 0; i < p.length; i += 9) {
      const lo = Math.min(p[i + 1], p[i + 4], p[i + 7]), hi = Math.max(p[i + 1], p[i + 4], p[i + 7]);
      const roof = Math.abs(normals[i + 1]) > 0.78 && lo > 2.7;
      const wall = Math.abs(normals[i + 1]) < 0.16 && hi - lo > 0.22;
      const ground = wall && lo < 0.66 && hi > 0.5, upper = wall && lo >= 5.9 && lo < 9.55;
      if (!roof && !ground && !upper) continue;
      const x = projectX(p[i]), z = projectZ(p[i + 2]), a = projectX(p[i + 3]), b = projectZ(p[i + 5]);
      const u = projectX(p[i + 6]), v = projectZ(p[i + 8]);
      if (roof) {
        if (Math.abs((a - x) * (v - z) - (b - z) * (u - x)) > 1)
          slab(x, z, a, b, u, v, Math.min(255, Math.round((lo + hi) * 2)));
      } else {
        contact(x, z, a, b, ground ? 2 : 3);
        contact(a, b, u, v, ground ? 2 : 3);
      }
    }
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// A wide sample measures how much of the sky is blocked by neighbouring
// buildings. The tighter one shades the arcade; a third hugs the column bases.
// Sample towards the surface normal so an exterior wall never shades itself.
export const shadeFunctions = `
  uniform sampler2D campusShade;
  #ifdef CAMPUS_PAVING
    uniform sampler2D campusGrain;
  #endif
  float blockedSky(vec4 field, float height, float reach) {
    float rise = field.r * 63.75 - field.g * (height + 0.5);
    return clamp(rise / reach, 0.0, field.g);
  }
  vec2 campusVisibility(vec3 pos, vec3 n, vec2 center) {
    const float span = ${span}.0;
    vec2 uv = (pos.xz - center) / span + 0.5;
    float edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5));
    float weight = 1.0 - smoothstep(0.44, 0.5, edge);
    vec4 wide = textureLod(campusShade, uv + n.xz * (7.0 / span), 6.1);
    vec4 local = textureLod(campusShade, uv + n.xz * (1.7 / span), 3.8);
    float cover = 0.43 * blockedSky(wide, pos.y, 14.0) + 0.57 * blockedSky(local, pos.y, 3.2);
    // Long return walls and the underside of a deep concrete cantilever
    // receive mainly light bounced off the stone floor.
    float wall = 1.0 - smoothstep(0.48, 0.92, abs(n.y));
    float low = 1.0 - smoothstep(0.3, 8.5, pos.y);
    float bounce = 1.0 - 0.33 * wall * low - 0.24 * max(0.0, -n.y);
    vec4 close = textureLod(campusShade, uv + n.xz * (0.38 / span), 0.95);
    float foot = 1.0 - smoothstep(0.48, 1.7, pos.y);
    float upper = smoothstep(6.45, 6.76, pos.y) * (1.0 - smoothstep(9.4, 10.8, pos.y));
    float contact = dot(vec2(foot, upper), close.ba * 0.85 + local.ba * 1.1);
    contact *= smoothstep(0.35, 0.93, n.y);
    float ao = 1.0 - weight * min(0.67, contact);
    return vec2(bounce * (1.0 - weight * cover * 0.64) * ao, ao);
  }`;

export const shadeFragment = `
  vec3 campusN = transformNormalByInverseViewMatrix(nonPerturbedNormal, viewMatrix);
  vec2 visibility = campusVisibility(vCampusWorld, campusN, uCampusFade.xy);
  reflectedLight.indirectDiffuse *= visibility.x * mix(vec3(1.23, 1.045, 0.81), vec3(1.0), visibility.x);
  reflectedLight.indirectSpecular *= mix(visibility.x, 1.0, 0.22);
  reflectedLight.directDiffuse *= mix(1.0, visibility.y, 0.48);
`;

// One periodic noise field per scale. All octaves wrap over the texture
// boundary, including the half-brick at alternate ends of a course.
function field(w, h, nx, ny, random) {
  const samples = Float32Array.from({ length: nx * ny }, () => random() - 0.5);
  const noise = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = y * ny / h, row = Math.floor(sy), ty = sy - row;
    const a = row * nx, b = (row + 1) % ny * nx;
    for (let x = 0; x < w; x++) {
      const sx = x * nx / w, i = Math.floor(sx), j = (i + 1) % nx, tx = sx - i;
      const top = samples[a + i] * (1 - tx) + samples[a + j] * tx;
      const bottom = samples[b + i] * (1 - tx) + samples[b + j] * tx;
      noise[y * w + x] = top + (bottom - top) * ty;
    }
  }
  return noise;
}

// Fired clay in running bond. The red channel measures actual relief, green
// is roughness; blue is a separate, more slowly repeated weathering layer.
export function paintClay(spec, random, drawCanvas) {
  const { cols, rows, cell, floor, tones, wall, joint } = spec;
  const w = spec.resolution || 512, h = w / 2;
  const [colorCanvas, c] = drawCanvas(w, h), [roughCanvas, r] = drawCanvas(w, h);
  const image = c.createImageData(w, h), surface = r.createImageData(w, h);
  const albedo = image.data, relief = surface.data;
  const mortar = [1, 3, 5].map(i => parseInt(joint.slice(i, i + 2), 16));
  const clay = field(w, h, 35, 47, random), grit = field(w, h, 134, 103, random);
  const wash = field(w, h, 11, 9, random), rain = field(w, h, 99, 6, random);
  const faces = Array.from({ length: cols * rows }, () => {
    const tone = tones ? tones[Math.floor(random() * tones.length)] : wall;
    const firing = (random() - 0.5) * 11, oxide = random() - 0.5;
    return { r: tone[0] + firing + oxide * 4, g: tone[1] + firing, b: tone[2] + firing - oxide * 5,
      rough: 187 + random() * 33, height: 192 + random() * 24, joint: 0.003 + 0.0015 * random() };
  });
  for (let y = 0; y < h; y++) {
    const sy = (y + 0.5) * rows / h, row = Math.floor(sy);
    const v = (sy - row) * floor;
    for (let x = 0; x < w; x++) {
      const k = y * w + x, p = k * 4;
      const sx = (x + 0.5) * cols / w + (row % 2) * 0.5;
      const col = Math.floor(sx), u = (sx - col) * cell, brick = faces[row * cols + col % cols];
      const grain = random() - 0.5, sand = grit[k] * 13 + grain * 15;
      const d = Math.min(u, cell - u, v, floor - v) - brick.joint + sand * 0.00011;
      const shoulder = Math.min(1, Math.max(0, d * 165 + 0.55));
      const bevel = Math.max(0, 1 - Math.abs(d - 0.003) * 226);
      const pore = grain < -0.46 ? -12 : grain > 0.48 ? 10 : 0;
      const tint = clay[k] * 19 + sand + pore + (v < floor / 2 ? 9 : -15) * bevel;
      const seam = (1 - shoulder) * (sand - 8 - (v > floor / 2 ? 0 : 12));
      albedo[p] = (brick.r + tint) * shoulder + mortar[0] * (1 - shoulder) + seam;
      albedo[p + 1] = (brick.g + tint) * shoulder + mortar[1] * (1 - shoulder) + seam;
      albedo[p + 2] = (brick.b + tint) * shoulder + mortar[2] * (1 - shoulder) + seam;
      relief[p] = 49 + (brick.height - 49) * shoulder + sand + pore;
      relief[p + 1] = 232 + (brick.rough - 232) * shoulder + sand;
      relief[p + 2] = 127 + 163 * wash[k] + 82 * rain[k] + 51 * clay[k];
      albedo[p + 3] = relief[p + 3] = 255;
    }
  }
  c.putImageData(image, 0, 0);
  r.putImageData(surface, 0, 0);
  return { colorCanvas, roughCanvas, tileW: cols * cell, tileH: rows * floor };
}

export const surfaceWeathering = `
  #ifdef CAMPUS_CLAY
    // A different tile period for the rain tracks avoids visible patches of
    // identical brickwork, including when the mortar recedes in a wide view.
    vec2 tile = vRoughnessMapUv;
    float oxide = texture2D(roughnessMap, tile * vec2(0.328, 0.181)).b - 0.5;
    float seep = texture2D(roughnessMap, tile * vec2(1.32, 0.113) + 0.36).b - 0.5;
    float damp = 1.0 - smoothstep(0.25, 0.84 + seep * 0.4, vCampusWorld.y);
    diffuseColor.rgb *= vec3(1.0) + vec3(0.53, 0.61, 0.68) * oxide + 0.20 * seep - damp * 0.24;
  #endif
  #ifdef CAMPUS_PAVING
    // Reuse the clay map's independent weathering channel. World coordinates
    // keep wear continuous where separate sections of the pavement meet.
    vec2 groundPos = vCampusWorld.xz + vCampusWorld.y * vec2(0.43, 0.86);
    float wash = texture2D(campusGrain, groundPos * vec2(0.047, 0.082)).b - 0.5;
    float fleck = texture2D(campusGrain, vec2(groundPos.x + groundPos.y, groundPos.y - groundPos.x) * vec2(0.73, 1.64)).b - 0.5;
    diffuseColor.rgb *= 0.96 + 0.41 * wash + 0.39 * fleck;
  #endif
  #ifdef CAMPUS_TURF
    // A tight second pass brings individual blades into focus at walking height.
    vec3 tips = texture2D(map, vMapUv.yx * vec2(6.9, 9.4)).rgb;
    diffuseColor.rgb *= 1.0 + (tips - vec3(0.69, 0.76, 0.61)) * 0.85;
  #endif
`;
