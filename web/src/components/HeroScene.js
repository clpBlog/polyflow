import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { reducedMotion } from "../motion.js";

const SEASON_KEY = "polyflow.campusSeason";
const TIME_KEY = "polyflow.campusTimeMode";

export const SEASONS = [
  { id: "spring", icon: "🌸", label: "春", title: "春日木棉与紫荆" },
  { id: "summer", icon: "🌿", label: "夏", title: "晴夏碧空与喷泉" },
  { id: "autumn", icon: "🍁", label: "秋", title: "红砖金秋与银杏" },
  { id: "winter", icon: "❄️", label: "冬", title: "暖冬晴雪与星夜" }
];

function detectDefaultSeason() {
  const month = new Date().getMonth() + 1;
  if (month >= 3 && month <= 5) return "spring";
  if (month >= 6 && month <= 8) return "summer";
  if (month >= 9 && month <= 11) return "autumn";
  return "winter";
}

function readStorage(key, allowed, fallback) {
  try {
    if (typeof localStorage !== "undefined") {
      const val = localStorage.getItem(key);
      if (allowed.includes(val)) return val;
    }
  } catch {}
  return fallback;
}

export const campusSeason = ref(
  readStorage(SEASON_KEY, ["spring", "summer", "autumn", "winter"], detectDefaultSeason())
);

export const campusTimeMode = ref(
  readStorage(TIME_KEY, ["auto", "day", "night"], "auto")
);

export function setCampusSeason(id) {
  if (!["spring", "summer", "autumn", "winter"].includes(id)) return;
  campusSeason.value = id;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(SEASON_KEY, id);
  } catch {}
}

export function cycleCampusTimeMode() {
  const order = ["auto", "day", "night"];
  const next = order[(order.indexOf(campusTimeMode.value) + 1) % order.length];
  campusTimeMode.value = next;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(TIME_KEY, next);
  } catch {}
}

function seeded(seed) {
  let value = seed;
  return () => (value = (value * 16807) % 2147483647) / 2147483647;
}
const round = (v, d = 1) => Number(v.toFixed(d));

function buildCampusGeometry() {
  const rnd = seeded(20261202);

  // Twinkling stars across the upper sky
  const stars = Array.from({ length: 34 }, () => ({
    x: round(210 + rnd() * 635),
    y: round(10 + rnd() * 102),
    r: round(0.55 + rnd() * 0.95, 2),
    d: round(rnd() * 4.2, 2),
    twinkle: rnd() < 0.55
  }));

  // Block M (Li Ka Shing Tower) window grid
  const mWindows = [];
  for (let y = 64; y <= 194; y += 8) {
    for (let c = 0; c < 6; c++) {
      mWindows.push({
        x: 525 + c * 8.2,
        y,
        v: rnd(),
        o: round(0.48 + rnd() * 0.48, 2),
        flick: rnd() < 0.05,
        d: round(rnd() * 8, 2)
      });
    }
  }

  // Block L (Pao Yue-kong Library) reading-room windows
  const libWindows = [];
  for (const [rowIdx, y] of [126, 146, 166].entries()) {
    const startX = 352 - rowIdx * 3;
    for (let c = 0; c < 9; c++) {
      libWindows.push({
        x: round(startX + c * 11.4),
        y,
        w: 8.6,
        h: 7.5,
        v: rnd(),
        o: round(0.55 + rnd() * 0.42, 2)
      });
    }
  }

  // Red-brick core podium ribbon windows (Cores A / DE / EF / FJ)
  const coreWindows = [];
  for (const y of [136, 154, 172, 190]) {
    for (let x = 486; x <= 650; x += 12) {
      if ((x >= 542 && x <= 568) || (x >= 620 && x <= 644)) continue;
      coreWindows.push({
        x,
        y,
        v: rnd(),
        o: round(0.5 + rnd() * 0.45, 2)
      });
    }
  }

  // Zaha Hadid Jockey Club Innovation Tower (Block V) sweeping parametric louvres
  const jcitRibbons = Array.from({ length: 11 }, (_, i) => {
    const y0 = 56 + i * 13.5;
    const xLeft = round(694 - Math.sin(i * 0.32) * 11 - i * 0.9);
    const xMid = round(738 + Math.cos(i * 0.25) * 6);
    const xRight = round(786 + i * 1.3);
    return {
      d: `M${xLeft} ${round(y0 + 8)} Q${xMid} ${round(y0 - 7)} ${xRight} ${round(y0 + 3)}`,
      thick: i % 3 === 1 ? 3.2 : 1.7,
      glow: i % 3 === 1
    };
  });

  // Campus trees (2.5D multi-puff canopies around Sun Yat-sen Square, Library & JCIT)
  // kind: "kapok" (spring red-coral flowers), "blossom" (spring pink bauhinia/sakura), "canopy" (banyan/ginkgo)
  const trees = [
    { x: 286, y: 214, s: 0.92, kind: "blossom" },
    { x: 318, y: 217, s: 1.08, kind: "canopy" },
    { x: 348, y: 215, s: 0.86, kind: "kapok" },
    { x: 462, y: 217, s: 0.95, kind: "blossom" },
    { x: 492, y: 219, s: 1.12, kind: "canopy" },
    { x: 598, y: 217, s: 1.04, kind: "kapok" },
    { x: 658, y: 216, s: 1.15, kind: "canopy" },
    { x: 686, y: 220, s: 0.9, kind: "blossom" },
    { x: 804, y: 217, s: 1.1, kind: "canopy" },
    { x: 834, y: 221, s: 0.94, kind: "blossom" }
  ];

  // Walkway & plaza warm bollards / lamp posts
  const lamps = [332, 392, 452, 520, 584, 646, 718, 790].map(x => ({
    x,
    y: 221
  }));

  // Perspective paving lines on the red-brick plaza
  const plazaLines = Array.from({ length: 11 }, (_, i) => {
    const xTop = 290 + i * 54;
    const xBot = 250 + i * 64;
    return { x1: xTop, y1: 218, x2: xBot, y2: 270 };
  });

  return { stars, mWindows, libWindows, coreWindows, jcitRibbons, trees, lamps, plazaLines };
}

const GEO = buildCampusGeometry();

export default {
  name: "HeroScene",
  props: {
    night: Boolean,
    season: { type: String, default: "winter" }
  },
  setup(props) {
    const canvasRef = ref(null);
    let rafId = 0;
    let particles = [];
    let resizeObs = null;

    const litM = computed(() => {
      const share = props.night ? 0.68 : 0.22;
      return GEO.mWindows.filter(w => w.v < share);
    });
    const litLib = computed(() => {
      const share = props.night ? 0.85 : 0.35;
      return GEO.libWindows.filter(w => w.v < share);
    });
    const litCore = computed(() => {
      const share = props.night ? 0.64 : 0.2;
      return GEO.coreWindows.filter(w => w.v < share);
    });

    function createParticle(w, h, randomY = false) {
      const s = props.season;
      if (s === "spring") {
        const coral = Math.random() < 0.28;
        return {
          x: w * 0.22 + Math.random() * w * 0.82,
          y: randomY ? Math.random() * h : -12 - Math.random() * 30,
          vx: -0.45 - Math.random() * 0.65,
          vy: 0.45 + Math.random() * 0.65,
          r: 2.6 + Math.random() * 2.8,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.04,
          phase: Math.random() * Math.PI * 2,
          color: coral ? "rgba(255, 126, 110, 0.86)" : "rgba(255, 196, 218, 0.88)"
        };
      }
      if (s === "summer") {
        return {
          x: w * 0.25 + Math.random() * w * 0.72,
          y: randomY ? h * 0.2 + Math.random() * h * 0.75 : h * (0.35 + Math.random() * 0.6),
          vx: (Math.random() - 0.5) * 0.35,
          vy: -0.18 - Math.random() * 0.28,
          r: 1.4 + Math.random() * 2.1,
          phase: Math.random() * Math.PI * 2,
          color: props.night ? "rgba(186, 255, 198, 0.85)" : "rgba(255, 248, 204, 0.72)"
        };
      }
      if (s === "autumn") {
        const crimson = Math.random() < 0.4;
        return {
          x: w * 0.24 + Math.random() * w * 0.8,
          y: randomY ? Math.random() * h : -14 - Math.random() * 30,
          vx: -0.55 - Math.random() * 0.75,
          vy: 0.55 + Math.random() * 0.75,
          r: 3.1 + Math.random() * 2.8,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.05,
          phase: Math.random() * Math.PI * 2,
          color: crimson ? "rgba(235, 106, 62, 0.88)" : "rgba(248, 190, 68, 0.9)"
        };
      }
      // winter snow
      const near = Math.random() < 0.35;
      return {
        x: w * 0.2 + Math.random() * w * 0.82,
        y: randomY ? Math.random() * h : -10 - Math.random() * 30,
        vx: -0.22 - Math.random() * 0.32,
        vy: near ? 0.65 + Math.random() * 0.55 : 0.32 + Math.random() * 0.4,
        r: near ? 2.2 + Math.random() * 1.8 : 1.1 + Math.random() * 1.2,
        phase: Math.random() * Math.PI * 2,
        color: near ? "rgba(255, 255, 255, 0.9)" : "rgba(226, 240, 255, 0.68)"
      };
    }

    function seedParticles() {
      const canvas = canvasRef.value;
      if (!canvas) return;
      const w = canvas.clientWidth || 720;
      const h = canvas.clientHeight || 240;
      const count = props.season === "winter" ? 42 : props.season === "summer" ? 24 : 28;
      particles = Array.from({ length: count }, () => createParticle(w, h, true));
    }

    function syncSize() {
      const canvas = canvasRef.value;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 720;
      const h = canvas.clientHeight || 240;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seedParticles();
    }

    function tick(now) {
      const canvas = canvasRef.value;
      if (!canvas || reducedMotion()) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const w = canvas.clientWidth || 720;
      const h = canvas.clientHeight || 240;
      ctx.clearRect(0, 0, w, h);

      const s = props.season;
      const t = now * 0.0016;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx + Math.sin(t + p.phase) * 0.28;
        p.y += p.vy;
        if (p.rot !== undefined) p.rot += p.vrot;

        if (s === "summer") {
          const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.7 + p.phase));
          ctx.save();
          ctx.globalAlpha = pulse;
          ctx.fillStyle = p.color;
          ctx.shadowColor = p.color;
          ctx.shadowBlur = props.night ? 8 : 4;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          if (p.y < 14 || p.x < w * 0.16 || p.x > w + 12) {
            particles[i] = createParticle(w, h, false);
          }
        } else if (s === "winter") {
          ctx.save();
          ctx.fillStyle = p.color;
          ctx.shadowColor = "rgba(255,255,255,0.55)";
          ctx.shadowBlur = 4;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          if (p.y > h + 10 || p.x < w * 0.14) {
            particles[i] = createParticle(w, h, false);
          }
        } else {
          // Spring petals & Autumn leaves
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot || 0);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.r, p.r * 0.56, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          if (p.y > h + 12 || p.x < w * 0.14) {
            particles[i] = createParticle(w, h, false);
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    }

    function startLoop() {
      cancelAnimationFrame(rafId);
      if (reducedMotion()) return;
      rafId = requestAnimationFrame(tick);
    }

    watch(() => [props.season, props.night], () => {
      seedParticles();
      startLoop();
    });

    onMounted(() => {
      syncSize();
      startLoop();
      if (typeof ResizeObserver !== "undefined" && canvasRef.value) {
        resizeObs = new ResizeObserver(() => syncSize());
        resizeObs.observe(canvasRef.value);
      }
    });

    onBeforeUnmount(() => {
      cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
    });

    return { geo: GEO, litM, litLib, litCore, canvasRef };
  },
  template: /* html */ `
    <div class="polyu-scene-wrap" :class="['season-' + season, { 'is-night': night }]" aria-hidden="true">
      <svg class="hero-scene polyu-campus-svg" :class="['season-' + season, { 'is-night': night }]" viewBox="0 0 860 270" preserveAspectRatio="xMaxYMid slice" focusable="false">
        <defs>
          <!-- Celestial glows -->
          <radialGradient id="pu-sun-halo">
            <stop offset="0" stop-color="#fff8dc" stop-opacity=".92"/>
            <stop offset=".36" stop-color="#ffd599" stop-opacity=".42"/>
            <stop offset="1" stop-color="#ffb27d" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="pu-moon-halo">
            <stop offset="0" stop-color="#eef4ff" stop-opacity=".58"/>
            <stop offset=".45" stop-color="#b9d0ff" stop-opacity=".2"/>
            <stop offset="1" stop-color="#8aa8ff" stop-opacity="0"/>
          </radialGradient>
          <mask id="pu-crescent" maskUnits="userSpaceOnUse" x="604" y="18" width="60" height="60">
            <circle cx="634" cy="48" r="13.5" fill="#fff"/>
            <circle cx="640" cy="43.5" r="11.6" fill="#000"/>
          </mask>

          <!-- Smooth left fade so left-hand greeting copy stays crisp & legible -->
          <linearGradient id="pu-left-fade" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0.16" stop-color="#000"/>
            <stop offset="0.39" stop-color="#fff"/>
          </linearGradient>
          <mask id="pu-scene-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="860" height="270">
            <rect width="860" height="270" fill="url(#pu-left-fade)"/>
          </mask>

          <!-- Iconic PolyU 3D Red-Brick Cylinder shading -->
          <linearGradient id="pu-brick-cyl" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" class="pu-stop-brick-hi"/>
            <stop offset=".46" class="pu-stop-brick-mid"/>
            <stop offset=".85" class="pu-stop-brick-sh"/>
            <stop offset="1" class="pu-stop-brick-deep"/>
          </linearGradient>
          <linearGradient id="pu-brick-wall" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" class="pu-stop-brick-hi"/>
            <stop offset="1" class="pu-stop-brick-sh"/>
          </linearGradient>

          <!-- Zaha Hadid Jockey Club Innovation Tower (JCIT) 2.5D pearl hull & glass -->
          <linearGradient id="pu-jcit-hull" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" class="pu-stop-jcit-hi"/>
            <stop offset=".62" class="pu-stop-jcit-mid"/>
            <stop offset="1" class="pu-stop-jcit-sh"/>
          </linearGradient>
          <linearGradient id="pu-jcit-side" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" class="pu-stop-jcit-sh"/>
            <stop offset="1" class="pu-stop-jcit-deep"/>
          </linearGradient>
          <linearGradient id="pu-jcit-atrium" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" class="pu-stop-glass-hi"/>
            <stop offset="1" class="pu-stop-glass-lo"/>
          </linearGradient>

          <!-- Plaza ground & fountain water -->
          <linearGradient id="pu-plaza-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" class="pu-stop-plaza-top"/>
            <stop offset="1" class="pu-stop-plaza-bot"/>
          </linearGradient>
          <linearGradient id="pu-water-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" class="pu-stop-water-hi"/>
            <stop offset="1" class="pu-stop-water-lo"/>
          </linearGradient>
        </defs>

        <g mask="url(#pu-scene-mask)">
          <!-- 1. SKY: Stars, Sun/Moon & Drifting Seasonal Clouds -->
          <g class="hs-layer hs-sky">
            <g class="hs-stars">
              <circle v-for="(s, i) in geo.stars" :key="'st' + i" :cx="s.x" :cy="s.y" :r="s.r" :class="{ twinkle: s.twinkle }" :style="{ '--d': s.d + 's' }"/>
            </g>
            <g class="hs-sun">
              <circle cx="628" cy="64" r="118" fill="url(#pu-sun-halo)"/>
              <circle class="pu-sun-core" cx="628" cy="64" r="22"/>
            </g>
            <g class="hs-moon">
              <circle cx="634" cy="48" r="68" fill="url(#pu-moon-halo)"/>
              <rect class="hs-moon-disc" x="616" y="30" width="36" height="36" mask="url(#pu-crescent)"/>
            </g>
            <!-- Soft multi-puff clouds -->
            <g class="pu-clouds">
              <path class="pu-cloud pu-cloud-1" d="M358 56h58a11 11 0 0 0 0-22 15 15 0 0 0-28-6 13 13 0 0 0-30 12 8 8 0 0 0 0 16z"/>
              <path class="pu-cloud pu-cloud-2" d="M726 78h66a12 12 0 0 0 0-24 17 17 0 0 0-32-7 14 14 0 0 0-34 14 8.5 8.5 0 0 0 0 17z"/>
              <path class="pu-cloud pu-cloud-3" d="M482 38h44a9 9 0 0 0 0-18 12 12 0 0 0-23-5 10 10 0 0 0-21 10 6.5 6.5 0 0 0 0 13z"/>
            </g>
          </g>

          <!-- 2. KOWLOON RIDGE & ICONIC LION ROCK SILHOUETTE (狮子山远景) -->
          <g class="hs-layer hs-peaks">
            <path class="hs-peak-far" d="M210 218 L260 176 Q312 146 364 156 Q414 134 458 118 L484 96 L516 93 L532 104 L558 108 Q598 132 648 140 Q704 118 762 126 Q812 134 860 148 V230 H210 Z"/>
            <!-- Subtle snow ridge on Lion Rock in winter -->
            <path v-if="season === 'winter'" class="pu-ridge-snow" d="M458 118 L484 96 L516 93 L532 104 L558 108 L544 114 L515 102 L485 105 Z"/>
            <path class="hs-peak-near" d="M230 220 Q296 184 362 188 Q430 172 496 180 Q568 166 640 176 Q718 164 794 178 L860 184 V232 H230 Z"/>
          </g>

          <!-- 3. ACADEMIC BACKDROP: Block Z Skybridge & Li Ka Shing Tower (M栋 李嘉诚楼) -->
          <g class="hs-layer hs-far">
            <!-- Block Z & Hung Hom Pedestrian Skybridge -->
            <g class="pu-block-z">
              <polygon class="pu-z-front" points="292,216 306,152 356,146 356,216"/>
              <polygon class="pu-z-side" points="356,146 376,154 376,216 356,216"/>
              <!-- Skybridge span -->
              <polygon class="pu-skybridge" points="256,192 362,182 362,191 256,200"/>
              <line class="pu-bridge-truss" x1="264" y1="192" x2="356" y2="183"/>
            </g>

            <!-- Li Ka Shing Tower (Block M · 李嘉诚楼) -->
            <g class="pu-lks-tower">
              <!-- Mast / Spire -->
              <line class="pu-spire" x1="554" y1="28" x2="554" y2="48"/>
              <circle class="hs-beacon" cx="554" cy="28" r="1.6"/>
              <!-- Stepped architectural crown -->
              <rect class="pu-m-crown" x="530" y="46" width="46" height="12" rx="1"/>
              <polygon class="pu-m-crown-side" points="576,46 590,52 590,64 576,58"/>
              <!-- Main sunlit front face -->
              <rect class="pu-m-front" x="520" y="56" width="60" height="160" rx="1.5"/>
              <!-- 2.5D shaded side face -->
              <polygon class="pu-m-side" points="580,56 598,64 598,216 580,216"/>
              <!-- Terracotta spandrel accent bands on Block M -->
              <rect class="pu-m-band" x="520" y="56" width="60" height="5"/>
              <rect class="pu-m-band" x="520" y="106" width="60" height="4"/>
              <rect class="pu-m-band" x="520" y="154" width="60" height="4"/>
              <!-- Lit windows -->
              <rect v-for="(w, i) in litM" :key="'mw' + i" class="hs-win" :class="{ flick: w.flick }" :x="w.x" :y="w.y" width="4.8" height="4.4" rx=".6" :fill-opacity="w.o" :style="w.flick ? { '--d': w.d + 's' } : null"/>
            </g>
          </g>

          <!-- 4. ICONIC POLYU CAMPUS HEART: PYK Library, Red-Brick Cylinders & Zaha Hadid JCIT -->
          <g class="hs-layer hs-mid">
            <!-- Pao Yue-kong Library (L栋 包玉刚图书馆) -->
            <g class="pu-library">
              <!-- Red-brick base colonnade -->
              <rect fill="url(#pu-brick-wall)" x="348" y="180" width="114" height="36"/>
              <g class="pu-colonnade-arches">
                <rect v-for="n in 6" :key="'la' + n" class="pu-arch-void" :x="353 + (n - 1) * 18" y="186" width="11" height="30" rx="5.5"/>
              </g>
              <!-- Cantilevered white modernist reading-room slabs (2.5D stepped) -->
              <polygon class="pu-lib-side" points="462,120 476,127 476,182 462,180"/>
              <rect class="pu-lib-slab" x="346" y="160" width="118" height="21" rx="1.5"/>
              <rect class="pu-lib-slab" x="342" y="140" width="122" height="20" rx="1.5"/>
              <rect class="pu-lib-slab" x="348" y="120" width="114" height="20" rx="1.5"/>
              <!-- Horizontal concrete fascia overhangs -->
              <rect class="pu-lib-fascia" x="340" y="138" width="126" height="3.2" rx="1"/>
              <rect class="pu-lib-fascia" x="340" y="158" width="126" height="3.2" rx="1"/>
              <rect class="pu-lib-fascia" x="345" y="118" width="119" height="3.5" rx="1"/>
              <!-- Warm reading-room windows -->
              <rect v-for="(w, i) in litLib" :key="'lw' + i" class="pu-lib-win" :x="w.x" :y="w.y" :width="w.w" :height="w.h" rx="1" :fill-opacity="w.o"/>
              <!-- Rooftop garden hedge (changes color per season!) -->
              <rect class="pu-hedge" x="354" y="113" width="98" height="5.5" rx="2.7"/>
              <rect v-if="season === 'winter'" class="pu-snow-cap" x="345" y="116.5" width="119" height="3" rx="1.5"/>
            </g>

            <!-- PolyU Iconic Red-Brick Podiums, Cylinders & Sun Yat-sen Square Staircase (红砖主楼群与圆柱塔) -->
            <g class="pu-redbrick-complex">
              <!-- Main stepped red-brick academic wing -->
              <rect fill="url(#pu-brick-wall)" x="476" y="126" width="184" height="90" rx="1.5"/>
              <polygon class="pu-brick-side-face" points="660,126 676,134 676,216 660,216"/>
              <!-- Brutalist horizontal concrete/terracotta cornice bands -->
              <rect class="pu-brick-band" x="474" y="125" width="188" height="4"/>
              <rect class="pu-brick-band" x="476" y="148" width="184" height="3"/>
              <rect class="pu-brick-band" x="476" y="166" width="184" height="3"/>
              <rect class="pu-brick-band" x="476" y="184" width="184" height="3"/>

              <!-- Podium windows -->
              <rect v-for="(w, i) in litCore" :key="'cw' + i" class="hs-win" :x="w.x" :y="w.y" width="6.5" height="6" rx=".8" :fill-opacity="w.o"/>

              <!-- THREE SIGNATURE POLYU 3D RED-BRICK CYLINDRICAL STAIR TOWERS (标志性红砖圆柱步梯塔) -->
              <!-- Cylinder 1 (Core A/DE) -->
              <g class="pu-cylinder">
                <rect fill="url(#pu-brick-cyl)" x="462" y="106" width="26" height="110" rx="2"/>
                <ellipse class="pu-cyl-top" cx="475" cy="106" rx="13" ry="3.6"/>
                <rect v-for="n in 5" :key="'c1s' + n" class="pu-cyl-slot" x="472.5" :y="114 + (n - 1) * 17" width="3.4" height="10" rx="1.2"/>
                <ellipse v-if="season === 'winter'" class="pu-snow-cap" cx="475" cy="105.5" rx="12.5" ry="2.8"/>
              </g>
              <!-- Cylinder 2 (Tallest Core EF Flagship Cylinder + PolyU Emblem) -->
              <g class="pu-cylinder">
                <rect fill="url(#pu-brick-cyl)" x="544" y="94" width="30" height="122" rx="2"/>
                <ellipse class="pu-cyl-top" cx="559" cy="94" rx="15" ry="4"/>
                <!-- Subtle PolyU knot emblem medallion on flagship red-brick cylinder -->
                <circle class="pu-emblem-ring" cx="559" cy="112" r="5.8"/>
                <path class="pu-emblem-knot" d="M556 112h6M559 109v6"/>
                <rect v-for="n in 4" :key="'c2s' + n" class="pu-cyl-slot" x="557" :y="126 + (n - 1) * 18" width="3.8" height="11" rx="1.2"/>
                <ellipse v-if="season === 'winter'" class="pu-snow-cap" cx="559" cy="93.5" rx="14.5" ry="3.2"/>
              </g>
              <!-- Cylinder 3 (Core FJ) -->
              <g class="pu-cylinder">
                <rect fill="url(#pu-brick-cyl)" x="622" y="108" width="26" height="108" rx="2"/>
                <ellipse class="pu-cyl-top" cx="635" cy="108" rx="13" ry="3.6"/>
                <rect v-for="n in 5" :key="'c3s' + n" class="pu-cyl-slot" x="633" :y="116 + (n - 1) * 17" width="3.4" height="10" rx="1.2"/>
                <ellipse v-if="season === 'winter'" class="pu-snow-cap" cx="635" cy="107.5" rx="12.5" ry="2.8"/>
              </g>

              <!-- PolyU Grand Red-Brick Portal & Hundred-Step Staircase (正门拱廊与百步梯) -->
              <polygon class="pu-grand-stairs" points="502,218 514,196 544,196 554,218"/>
              <line v-for="s in 4" :key="'stline' + s" class="pu-stair-tread" :x1="504 + s * 2" :y1="217 - s * 4.5" :x2="552 - s * 2" :y2="217 - s * 4.5"/>
              <rect v-if="season === 'winter'" class="pu-snow-cap" x="475" y="124" width="186" height="2.8" rx="1.4"/>
            </g>

            <!-- ZAHA HADID JOCKEY CLUB INNOVATION TOWER (V栋 赛马会创新楼) -->
            <g class="pu-jcit">
              <!-- Podium base stilts & fluid ramp -->
              <polygon class="pu-jcit-podium" points="676,218 692,192 798,192 812,218"/>
              <!-- 2.5D shaded rear-right fluid wing -->
              <path fill="url(#pu-jcit-side)" d="M770 38 C796 56 818 104 812 196 L784 198 L764 42 Z"/>
              <!-- Iconic cantilevered white parametric prow -->
              <path fill="url(#pu-jcit-hull)" d="M686 196 C684 152 670 112 694 60 C704 42 742 34 772 38 C790 76 794 134 786 196 Z"/>
              <!-- Diagonal glowing Zaha atrium window void -->
              <path fill="url(#pu-jcit-atrium)" d="M704 72 C724 62 752 58 766 64 C774 96 774 138 768 176 C746 178 722 176 704 168 C696 136 696 98 704 72 Z"/>
              <!-- Flowing parallel parametric white/dark ribbon louvres -->
              <path v-for="(r, i) in geo.jcitRibbons" :key="'jr' + i" :d="r.d" :class="r.glow ? 'pu-jcit-glow-strip' : 'pu-jcit-louvre'" :stroke-width="r.thick" fill="none" stroke-linecap="round"/>
              <!-- Subtle snow rest on JCIT prow in winter -->
              <path v-if="season === 'winter'" class="pu-snow-cap-stroke" d="M696 58 C712 42 744 35 772 38" fill="none" stroke-width="3.2" stroke-linecap="round"/>
            </g>
          </g>

          <!-- 5. FOREGROUND: PolyU Logo Square, Fountain, Seasonal Trees, Lamps & Campus Life -->
          <g class="hs-layer hs-near">
            <!-- 2.5D Brick & Sandstone Plaza Deck -->
            <rect y="216" width="860" height="54" fill="url(#pu-plaza-grad)"/>
            <!-- Campus manicured lawns flanking the brick plaza -->
            <polygon class="pu-lawn" points="250,218 386,218 356,246 220,246"/>
            <polygon class="pu-lawn" points="646,218 855,218 860,248 666,248"/>
            <!-- Perspective brick paving lines -->
            <line v-for="(l, i) in geo.plazaLines" :key="'pl' + i" class="pu-plaza-line" :x1="l.x1" :y1="l.y1" :x2="l.x2" :y2="l.y2"/>
            <line class="pu-plaza-curb" x1="220" y1="217.5" x2="860" y2="217.5"/>

            <!-- PolyU Fountain Pool (标志广场喷泉) -->
            <g class="pu-fountain" transform="translate(422 235)">
              <ellipse class="pu-pool-rim" cx="0" cy="0" rx="36" ry="8.5"/>
              <ellipse fill="url(#pu-water-grad)" cx="0" cy="0" rx="32" ry="6.8"/>
              <ellipse class="pu-pool-ripple" cx="0" cy="0" rx="18" ry="3.5"/>
              <!-- Fountain water arcs (active in spring/summer/autumn; gentle mist shimmer in winter) -->
              <g v-if="season !== 'winter'" class="pu-fountain-jets">
                <path d="M0 0 Q-10 -18 -20 -2"/>
                <path d="M0 0 Q-5 -24 -9 -2"/>
                <path d="M0 -1 V-26"/>
                <path d="M0 0 Q5 -24 9 -2"/>
                <path d="M0 0 Q10 -18 20 -2"/>
              </g>
            </g>

            <!-- Four-Season Campus Trees (木棉 / 紫荆樱花 / 绿榕 / 金秋银杏 / 冬雪松柏) -->
            <g v-for="(t, i) in geo.trees" :key="'tr' + i" class="pu-tree" :class="'tree-' + t.kind" :transform="'translate(' + t.x + ' ' + t.y + ') scale(' + t.s + ')'">
              <ellipse class="pu-tree-shadow" cx="0" cy="3" rx="11" ry="2.8"/>
              <path class="pu-trunk" d="M-1.6 3 V-11 M0 -6 L-5 -12 M0 -7 L5 -12" stroke-width="2.2" stroke-linecap="round" fill="none"/>
              <circle class="pu-canopy-back" cx="-6.5" cy="-14" r="8.5"/>
              <circle class="pu-canopy-back" cx="6.8" cy="-13.5" r="8"/>
              <circle class="pu-canopy-main" cx="0" cy="-18" r="10.2"/>
              <circle class="pu-canopy-hi" cx="-2.5" cy="-20" r="6.2"/>
              <!-- Winter snow puff on canopy top -->
              <path v-if="season === 'winter'" class="pu-snow-cap" d="M-8 -21 Q0 -29 8 -21 Q3 -19 -8 -21 Z"/>
              <!-- Spring flower accents on kapok & blossom trees -->
              <g v-if="season === 'spring' && t.kind !== 'canopy'" class="pu-blossom-dots">
                <circle cx="-5" cy="-19" r="1.6"/>
                <circle cx="3" cy="-22" r="1.5"/>
                <circle cx="6" cy="-15" r="1.6"/>
                <circle cx="-2" cy="-13" r="1.4"/>
              </g>
            </g>

            <!-- Strolling PolyU students silhouettes -->
            <g class="pu-students">
              <g transform="translate(486 228)">
                <circle cx="0" cy="-10.5" r="2"/>
                <path d="M-2.2 -8 H2.2 L1.6 -1 H-1.6 Z"/>
              </g>
              <g transform="translate(494 229)">
                <circle cx="0" cy="-9.8" r="1.9"/>
                <path d="M-2 -7.5 H2 L1.5 -1 H-1.5 Z"/>
              </g>
              <g transform="translate(736 229)">
                <circle cx="0" cy="-10.2" r="2"/>
                <path d="M-2.1 -7.8 H2.1 L1.6 -1 H-1.6 Z"/>
              </g>
            </g>

            <!-- Campus Plaza Lamps & Warm Evening Halos -->
            <g v-for="(l, i) in geo.lamps" :key="'lp' + i" class="pu-lamp" :transform="'translate(' + l.x + ' ' + l.y + ')'">
              <line class="pu-lamp-post" x1="0" y1="2" x2="0" y2="-11"/>
              <circle class="pu-lamp-halo" cx="0" cy="-12" r="9"/>
              <circle class="pu-lamp-bulb" cx="0" cy="-12" r="2"/>
            </g>
          </g>
        </g>
      </svg>
      <canvas ref="canvasRef" class="polyu-season-canvas"></canvas>
    </div>`
};
