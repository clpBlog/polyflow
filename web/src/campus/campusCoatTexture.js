import * as THREE from "three";

/** A seamless patch of layered, tapered underfur. Channels carry pigmentation, relief and pile height. */
// The campus shadow map spans almost a kilometre. Stable, sub-texel taps keep a
// passing building shadow soft across the small face without screen-space stipple.
export function filterCoatShadow(shader) {
  const fragment = THREE.ShaderChunk.shadowmap_pars_fragment
    .replaceAll("interleavedGradientNoise( gl_FragCoord.xy ) * PI2", ".72")
    .replace("vec2 radius = shadowRadius * texelSize;", "vec2 radius = min(.65, shadowRadius) * texelSize;");
  shader.fragmentShader = shader.fragmentShader.replace("#include <shadowmap_pars_fragment>", fragment);
  const vertex = THREE.ShaderChunk.shadowmap_vertex.replace("directionalLightShadows[ i ].shadowNormalBias",
    "min(.022, directionalLightShadows[ i ].shadowNormalBias)");
  shader.vertexShader = shader.vertexShader.replace("#include <shadowmap_vertex>", vertex);
}

export function coatTexture() {
  const size = 512, mask = size - 1, pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 114; pixels[i+1] = 72; pixels[i+2] = 82; pixels[i+3] = 107;
  }
  let seed = 32951;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  // The top hairs gather into short overlapping, tapered locks. The alpha channel
  // describes their ridged surface at a coarser scale than the individual fibres.
  for (let lock = 0; lock < 395; lock++) {
    const x = Math.floor(random()*size), y = random()*size, span = 40 + random()*87;
    const width = 4 + random()*11, curve = (random()-.5)*19, slope = (random()-.5)*22;
    const crown = .48 + random()*.43;
    for (let j = 0; j < span; j++) {
      const t = j/span, shape = Math.sin(Math.PI*t), mid = y + slope*t + curve*shape;
      const half = width * Math.sqrt(shape) * (1-.55*t);
      if (half < .1) continue;
      for (let row = Math.ceil(mid-half); row <= Math.floor(mid+half); row++) {
        const u = (row-mid)/half, shelter = (1-u*u)*shape;
        const i = 4*((row & mask)*size+((x+j) & mask))+3;
        const height = 118 + 94*(1-u*u) - 111*Math.exp(-13*(u-.74)*(u-.74));
        pixels[i] += (height-pixels[i])*Math.min(1, shelter*2.1)*crown;
      }
    }
  }
  for (let strand = 0; strand < 8800; strand++) {
    const x = Math.floor(random()*size), y = random()*size, span = 16 + random()*61;
    const thickness = 0.70 + random()*1.15, bend = (random() - 0.5)*6.3;
    const slope = (random() - 0.5)*6.8, shade = 49 + random()*148, height = 85 + random()*156;
    for (let j = 0; j < span; j++) {
      const t = j/span, mid = y + slope*t + bend*Math.sin(t*Math.PI);
      const halfWidth = thickness*(1 - 0.75*t), xWrapped = (x+j) & mask;
      const tip = Math.min(1,t*12,(1-t)*11);
      for (let row = Math.floor(mid-halfWidth); row <= Math.ceil(mid+halfWidth); row++) {
        const across = (row - mid)/halfWidth;
        const cover = Math.max(0,1-Math.abs(across)) * tip;
        if (cover <= 0) continue;
        const i = 4*((row & mask)*size+xWrapped);
        const light = shade + 23*(1-Math.abs(across)) + 18*t;
        pixels[i] += (light-pixels[i])*cover;
        pixels[i+1] += ((1-Math.abs(across))*height-pixels[i+1])*cover;
        pixels[i+2] += (height-pixels[i+2])*cover;
      }
    }
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

/** Each coat type shares a GPU-ready material map. The offline bake keeps the first stroke responsive. */
export function speciesCoatMaps(fallback, own, disposed, refresh) {
  const maps = new Map();
  // All six coats share one packed atlas and one decode, including when
  // cats and dogs enter the camera's range in the same frame.
  const markings = { value: null }, hasMarkings = { value: 0 };
  const atlas = { name: "resident-coats.webp", target: markings, repeat: false };
  return kind => {
    if (maps.has(kind)) return maps.get(kind);
    const uniform = { value: fallback }, saddle = { value: null }, hasSaddle = { value: 0 };
    const short = kind === "cat";
    const files = [
      { name: short ? "coat-short.webp" : "coat-double.webp", target: uniform, repeat: true },
      { name: short ? "saddle-cat.webp" : "saddle-dog.webp", target: saddle, repeat: false },
      atlas
    ];
    function loadTexture(file) {
      if (file.loaded || file.loading || performance.now() < (file.retryAt || 0)) return;
      file.loading = true;
      const url = new URL("../../assets/pets/" + file.name, import.meta.url).href;
      const image = new Image();
      image.decoding = "async";
      image.onload = () => {
        file.loading = false;
        if (disposed()) return;
        const map = new THREE.Texture(image);
        map.name = url;
        map.flipY = false;
        map.colorSpace = file === atlas ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        if (file.repeat) map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.needsUpdate = true;
        file.target.value = own(map);
        file.loaded = true;
        if (file.target === saddle) hasSaddle.value = 1;
        if (file === atlas) hasMarkings.value = 1;
        refresh();
      };
      image.onerror = () => { file.loading = false; file.retryAt = performance.now() + 60000; };
      image.src = url;
    }
    const coat = { uniform, saddle, hasSaddle, markings, hasMarkings, load() {
      if (typeof Image !== "undefined") files.forEach(loadTexture);
    }};
    maps.set(kind, coat);
    return coat;
  };
}

// Fixed projection frames keep the pattern attached to the skin as the groom changes direction.
// Neighbouring 22.5-degree orientations crossfade on cheeks and whorls. Texture derivatives
// come from rest space, so crossing a frame boundary cannot select a spurious coarse mip level.
export const underfurGLSL = `
uniform sampler2D uCoatMap;
const vec4 coatMid = vec4(.49,.46,.50,.48);
mat2 fibreFrame(float bin) {
  float a = mod(bin, 8.0)*0.39269908, c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}
vec4 patchFur(vec2 at, vec2 flow, vec2 dx, vec2 dy) {
  float sector = atan(flow.y, flow.x + 0.000001)*2.5464791;
  float bin = floor(sector);
  mat2 f = fibreFrame(bin), g = fibreFrame(bin + 1.0);
  // Slightly finer spacing across the nap keeps the overlapping filaments slender.
  vec2 spacing = vec2(.91,1.13);
  vec4 first = textureGrad(uCoatMap, spacing*(f*at), spacing*(f*dx), spacing*(f*dy));
  vec4 next = textureGrad(uCoatMap, spacing*(g*at), spacing*(g*dx), spacing*(g*dy));
  float blend = smoothstep(.10,.90,fract(sector));
  // Independent oriented patches lose their tip/root contrast where they overlap.
  float energy = inversesqrt(blend*blend + (1.-blend)*(1.-blend));
  return coatMid + (mix(first,next,blend)-coatMid)*mix(1.,energy,.58);
}
vec4 underfur(vec3 at, vec3 up, vec3 flow) {
  vec3 dx = dFdx(at), dy = dFdy(at);
  vec3 w = pow(abs(up), vec3(6.0));
  w /= max(0.00001, w.x+w.y+w.z);
  vec4 shade = vec4(0.);
  if (w.x > 0.006) shade += w.x*patchFur(at.zy, flow.zy, dx.zy, dy.zy);
  if (w.y > 0.006) shade += w.y*patchFur(at.xz, flow.xz, dx.xz, dy.xz);
  if (w.z > 0.006) shade += w.z*patchFur(at.xy, flow.xy, dx.xy, dy.xy);
  return clamp(coatMid + (shade-coatMid)*mix(1.,inversesqrt(dot(w,w)),.54),0.,1.);
}`;
