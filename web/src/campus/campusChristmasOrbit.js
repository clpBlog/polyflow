// A shallow ribbon of lit dust threads through the branches. Faster groups leave
// short tapered trails on the same spiral; the rest of the tree stays still.
import * as THREE from "three";

const vertex = `
attribute vec4 orbit;
attribute vec4 glint;
uniform float uTime, uWave, uNight, uPixels;
varying vec3 vLight;
varying float vAlpha, vStar;
void main() {
  float path = orbit.x, lane = orbit.y, seed = orbit.z, type = orbit.w;
  float flight = type > .5 ? .052 : .017 + .005*lane;
  float u = fract(path + uTime*flight);
  float fade = smoothstep(0.,.042,u) * (1.-smoothstep(.95,1.,u));
  float loose = type < -.5 ? 1. : 0.;
  float angle = 6.2831853 * (2.06*u + .023*uTime + .055*lane) +
    .15*sin(7.*u+lane*.5) + .036*seed + loose*.72*seed;
  float radius = .23 + 2.72*pow(1.-u,.91) + .08*sin(u*14.+.8) +
    lane*.055 + seed*(.065+.40*loose);
  float h = .70+5.94*u + .10*sin(angle*1.5+u*6.)*(1.-u) +
    glint.w*(.078+.29*loose);
  vec3 pos = vec3(radius*cos(angle),h,radius*sin(angle));
  vec4 mv = modelViewMatrix * vec4(pos,1.);
  gl_Position = projectionMatrix * mv;
  float front = 1.-smoothstep(.025,.21,abs(u-uWave));
  float diameter = glint.x * (1.14+.14*uNight+.35*front);
  float size = diameter*uPixels*projectionMatrix[1][1]/max(.01,-mv.z);
  gl_PointSize = clamp(size,1.,56.);
  vAlpha = glint.y * fade * min(size*size,1.) * (1. + .42*front);
  vAlpha *= (1.-smoothstep(48.,100.,-mv.z));
  vStar = glint.z;
  vLight = mix(vec3(.98,.48,.105),vec3(1.,.90,.68),glint.w*.5+.5);
}`;

const fragment = `
varying vec3 vLight;
varying float vAlpha, vStar;
uniform float uNight;
void main() {
  vec2 p = (gl_PointCoord-.5)*2.;
  float r2 = dot(p,p);
  if (r2>1.) discard;
  float core = exp(-r2*18.);
  float halo = exp(-r2*4.8)*(1.-smoothstep(.60,1.,r2));
  vec2 q = abs(p);
  float rays = vStar * (exp(-37.*q.x-3.4*q.y)+exp(-42.*q.y-4.2*q.x))*(1.-smoothstep(.55,1.,r2));
  float alpha = vAlpha * (core + (.30+.13*uNight)*halo + .46*rays);
  if (alpha < .008) discard;
  vec3 radiance = mix(vLight*.69,vec3(1.,.94,.77),min(1.,core+.35*rays));
  gl_FragColor=vec4(radiance,clamp(alpha,0.,1.));
  #include <colorspace_fragment>
}`;

export function createTreeOrbit(own) {
  let seed = 202612;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const tracks = [], glints = [];
  function add(path, lane, kind, size, alpha, star) {
    tracks.push(path, lane, 2 * random() - 1, kind);
    glints.push(size, alpha, star, 2 * random() - 1);
  }
  for (let i = 0; i < 620; i++) {
    const loose = i % 7 === 0, lane = i % 3 === 0 ? 1 : 0;
    const path = (i + random()) / 620;
    const size = .028 + random() * (loose ? .085 : .12);
    const opacity = (loose ? .45 : .72) + .2 * random();
    add(path, lane, loose ? -1 : 0, size, opacity, random() > .956 ? .80 : 0);
  }
  // Each brighter traveller has its own non-uniformly spaced trail, all moving together.
  for (let i = 0; i < 17; i++) {
    const path = (i + .38 * random()) / 17, lane = i % 3 === 0 ? 1 : 0;
    for (let j = 0; j < 10; j++) {
      const fraction = j / 10;
      const size = (.19 - .12 * fraction) * (1 - .15 * lane);
      const opacity = 1.18 * (1 - fraction) ** 1.45;
      add(path - .0045 * fraction, lane, 1, size, opacity, j === 0 ? .94 : 0);
    }
  }
  const count = tracks.length / 4, geometry = own(new THREE.BufferGeometry());
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("orbit", new THREE.Float32BufferAttribute(tracks, 4));
  geometry.setAttribute("glint", new THREE.Float32BufferAttribute(glints, 4));
  // The shader animates tree-local positions, so the bounds must include their complete orbit.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.45, 0), 4.65);
  const uniforms = {
    uTime: { value: 0 }, uWave: { value: -2 }, uNight: { value: 0 }, uPixels: { value: 360 }
  };
  const material = own(new THREE.ShaderMaterial({
    uniforms, vertexShader: vertex, fragmentShader: fragment,
    transparent: true, depthWrite: false, toneMapped: false
  }));
  const dust = new THREE.Points(geometry, material);
  dust.name = "Christmas • orbiting gold dust";
  dust.renderOrder = 2;
  const viewport = new THREE.Vector4();
  dust.onBeforeRender = renderer => {
    uniforms.uPixels.value = renderer.getCurrentViewport(viewport).w * .5;
  };
  // A single warm pool lights the parcel tops and the snow beneath the lowest boughs.
  const warm = new THREE.PointLight(0xffd5a3, 0, 7.6, 2);
  warm.position.set(.18, 2.12, .28);
  const group = new THREE.Group();
  group.add(dust, warm);

  function update(seconds, night, reduced, wave) {
    uniforms.uTime.value = reduced ? 0 : seconds;
    uniforms.uNight.value = night ? 1 : 0;
    uniforms.uWave.value = reduced ? -2 : wave;
    const swell = wave >= 0 && wave <= 1 ? .35 * Math.sin(Math.PI * wave) : 0;
    warm.intensity = (night ? 12 : 1.6) * (1 + swell);
  }
  return { group, update };
}
