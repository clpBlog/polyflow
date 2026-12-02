import { onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "./Icon.js";

// 4 custom 3D polyhedron meshes + surface vector emblems projected in 3D space
function buildMesh(kind) {
  if (kind === "work") {
    // 3D Task Tablet / Clipboard Slab
    const v = [
      [-0.95, -1.22, -0.28], [0.95, -1.22, -0.28], [0.95, 1.22, -0.28], [-0.95, 1.22, -0.28],
      [-0.95, -1.22,  0.28], [0.95, -1.22,  0.28], [0.95, 1.22,  0.28], [-0.95, 1.22,  0.28]
    ];
    const f = [
      { idx: [4, 5, 6, 7], role: "front" },
      { idx: [1, 0, 3, 2], role: "back" },
      { idx: [0, 4, 7, 3], role: "side" },
      { idx: [5, 1, 2, 6], role: "side" },
      { idx: [0, 1, 5, 4], role: "rim" },
      { idx: [3, 7, 6, 2], role: "rim" }
    ];
    const lines = [
      [[-0.52, -0.52, 0.3], [0.52, -0.52, 0.3]],
      [[-0.52,  0.02, 0.3], [0.52,  0.02, 0.3]],
      [[-0.52,  0.56, 0.3], [0.22,  0.56, 0.3]]
    ];
    return { v, f, lines };
  }

  if (kind === "material") {
    // 3D Faceted Octahedron Crystal (Course & Knowledge Gem)
    const v = [
      [0, -1.42, 0],
      [1.18, 0, 0], [0, 0, 1.18], [-1.18, 0, 0], [0, 0, -1.18],
      [0, 1.42, 0]
    ];
    const f = [
      { idx: [0, 1, 2], role: "gem" },
      { idx: [0, 2, 3], role: "gem" },
      { idx: [0, 3, 4], role: "gem" },
      { idx: [0, 4, 1], role: "gem" },
      { idx: [5, 2, 1], role: "gem" },
      { idx: [5, 3, 2], role: "gem" },
      { idx: [5, 4, 3], role: "gem" },
      { idx: [5, 1, 4], role: "gem" }
    ];
    return { v, f, lines: [] };
  }

  if (kind === "tasks") {
    // 3D Hexagonal Check Medallion
    const v = [];
    for (const z of [-0.28, 0.28]) {
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 6;
        v.push([Math.cos(a) * 1.22, Math.sin(a) * 1.22, z]);
      }
    }
    const f = [
      { idx: [6, 7, 8, 9, 10, 11], role: "front" },
      { idx: [5, 4, 3, 2, 1, 0], role: "back" }
    ];
    for (let i = 0; i < 6; i++) {
      const n = (i + 1) % 6;
      f.push({ idx: [i, n, n + 6, i + 6], role: "side" });
    }
    const lines = [
      [[-0.46, 0.04, 0.31], [-0.12, 0.4, 0.31]],
      [[-0.12, 0.4, 0.31], [0.5, -0.34, 0.31]]
    ];
    return { v, f, lines };
  }

  // "mail": 3D Aero Envelope Prism with 3D Flap Crease
  const v = [
    [-1.28, -0.88, -0.26], [1.28, -0.88, -0.26], [1.28, 0.88, -0.26], [-1.28, 0.88, -0.26],
    [-1.28, -0.88,  0.26], [1.28, -0.88,  0.26], [1.28, 0.88,  0.26], [-1.28, 0.88,  0.26]
  ];
  const f = [
    { idx: [4, 5, 6, 7], role: "front" },
    { idx: [1, 0, 3, 2], role: "back" },
    { idx: [0, 4, 7, 3], role: "side" },
    { idx: [5, 1, 2, 6], role: "side" },
    { idx: [0, 1, 5, 4], role: "rim" },
    { idx: [3, 7, 6, 2], role: "rim" }
  ];
  const lines = [
    [[-1.12, -0.72, 0.29], [0, 0.16, 0.29]],
    [[1.12, -0.72, 0.29], [0, 0.16, 0.29]]
  ];
  return { v, f, lines };
}

const MESH_CACHE = {
  work: buildMesh("work"),
  material: buildMesh("material"),
  tasks: buildMesh("tasks"),
  mail: buildMesh("mail")
};

const PALETTES = {
  work: [190, 24, 60],     // Crimson
  material: [124, 58, 237], // Violet
  tasks: [13, 148, 136],   // Emerald-Teal
  mail: [37, 99, 235]      // Sapphire
};

function rotate3D([x, y, z], rx, ry, rz) {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const y1 = y * cx - z * sx;
  const z1 = y * sx + z * cx;
  const x2 = x * cy + z1 * sy;
  const z2 = -x * sy + z1 * cy;
  const x3 = x2 * cz - y1 * sz;
  const y3 = x2 * sz + y1 * cz;
  return [x3, y3, z2];
}

export default {
  name: "TossedMetricCard",
  components: { Icon },
  props: {
    variant: { type: String, default: "work" },
    icon: { type: String, required: true },
    heading: { type: String, required: true },
    value: { type: [String, Number], required: true },
    unit: { type: String, default: "" },
    foot: { type: String, default: "" },
    progress: { type: Number, default: null },
    progressLabel: { type: String, default: "" }
  },
  emits: ["select"],
  setup(props, { emit }) {
    const cardRef = ref(null);
    const canvasRef = ref(null);
    const active = ref(false);

    let rafId = 0;
    let lastTime = 0;
    let cw = 0;
    let ch = 152;
    let reducedMotion = false;

    const phys = {
      hovered: false,
      px: 0,
      py: 0,
      y: 0, vy: 0,
      z: 0, vz: 0,
      rx: 0, vrx: 0,
      ry: 0, vry: 0,
      rz: 0, vrz: 0,
      targetRy: 0,
      cardRx: 0,
      cardRy: 0,
      blend: 0, // 0 = docked icon, 1 = airborne 3D polyhedron
      phase: Math.random() * Math.PI * 2,
      particles: []
    };

    function syncCanvasSize() {
      const card = cardRef.value;
      const canvas = canvasRef.value;
      if (!card || !canvas || typeof canvas.getContext !== "function") return null;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      const rect = card.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cw = Math.max(140, rect.width || 220);
      ch = 152;
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return ctx;
    }

    function injectTossImpulse(dirX = 0.35, dirY = -0.5, boost = 1) {
      phys.vy = -455 * boost;
      phys.vz = 330 * boost;
      phys.vrx = (250 + dirY * 80) * boost;
      const spinSign = dirX >= 0 ? 1 : -1;
      phys.targetRy += spinSign * 360;
      phys.vry = spinSign * 430 * boost;
      phys.vrz = (-dirX * 185 || -105) * boost;

      for (let i = 0; i < 10; i++) {
        phys.particles.push({
          x: 34 + (Math.random() - 0.5) * 24,
          y: 74 + (Math.random() - 0.5) * 10,
          vx: (Math.random() - 0.5) * 42,
          vy: -48 - Math.random() * 62,
          life: 1,
          r: 1.4 + Math.random() * 2.1
        });
      }
    }

    function drawFrame() {
      const ctx = syncCanvasSize();
      if (!ctx) return;
      ctx.clearRect(0, 0, cw, ch);
      if (phys.blend <= 0.02 && phys.particles.length === 0) return;

      const [r, g, b] = PALETTES[props.variant] || PALETTES.work;
      const mesh = MESH_CACHE[props.variant] || MESH_CACHE.work;

      // Center positioned directly above the 32x32 icon dock (padding-left 19px + 16px = 35px; canvas top is -44px so dock center Y is 44 + 16 + 16 = 76px)
      const cx = 35 + phys.px * 5.5;
      const cy = 74 + phys.y * 0.96;
      const scale = (11.5 + (phys.z / 40) * 4.2) * (0.68 + phys.blend * 0.32);
      const alpha = Math.min(1, phys.blend * 1.15);

      // Rising micro-particles
      for (const p of phys.particles) {
        ctx.beginPath();
        ctx.fillStyle = `rgba(${r},${g},${b},${Math.max(0, p.life * 0.58 * alpha).toFixed(3)})`;
        ctx.arc(p.x, p.y, p.r * p.life, 0, Math.PI * 2);
        ctx.fill();
      }

      // Soft airborne aura behind polyhedron
      const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, scale * 2.1);
      grad.addColorStop(0, `rgba(${r},${g},${b},${(0.22 * alpha).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, scale * 2.1, 0, Math.PI * 2);
      ctx.fill();

      const rx = (phys.rx * Math.PI) / 180;
      const ry = (phys.ry * Math.PI) / 180;
      const rz = (phys.rz * Math.PI) / 180;
      const verts = mesh.v.map(pt => rotate3D(pt, rx, ry, rz));

      const project = ([x, y, z]) => {
        const persp = 4.6 / (4.6 - z * 0.45);
        return [cx + x * scale * persp, cy + y * scale * persp];
      };

      const sortedFaces = mesh.f.map(face => {
        const pts = face.idx.map(idx => verts[idx]);
        const [p0, p1, p2] = pts;
        const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
        const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        const avgZ = pts.reduce((s, p) => s + p[2], 0) / pts.length;
        return { pts, role: face.role, normal: [nx / len, ny / len, nz / len], avgZ };
      }).sort((a, b2) => a.avgZ - b2.avgZ);

      for (const face of sortedFaces) {
        if (face.normal[2] < -0.18) continue;
        // Studio directional + rim lighting
        const diffuse = face.normal[0] * -0.36 + face.normal[1] * -0.48 + face.normal[2] * 0.62;
        const light = Math.max(0.32, Math.min(1.24, 0.64 + diffuse));
        const specBoost = diffuse > 0.42 ? Math.round((diffuse - 0.42) * 115) : 0;
        const fr = Math.min(255, Math.round(r * light + specBoost));
        const fg = Math.min(255, Math.round(g * light + specBoost));
        const fb = Math.min(255, Math.round(b * light + specBoost));

        ctx.beginPath();
        face.pts.forEach((pt, idx) => {
          const [sx, sy] = project(pt);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.fillStyle = `rgba(${fr},${fg},${fb},${(0.94 * alpha).toFixed(3)})`;
        ctx.fill();
        ctx.lineWidth = 1.05;
        ctx.strokeStyle = `rgba(255,255,255,${(0.46 * alpha).toFixed(3)})`;
        ctx.stroke();

        // Project 3D engraved emblem lines when front face is facing viewer
        if (face.role === "front" && face.normal[2] > 0.15 && mesh.lines.length) {
          ctx.save();
          ctx.strokeStyle = `rgba(255,255,255,${(0.88 * alpha * Math.min(1, face.normal[2] * 1.4)).toFixed(3)})`;
          ctx.lineWidth = 1.85;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          for (const [aPt, bPt] of mesh.lines) {
            const [ax, ay] = project(rotate3D(aPt, rx, ry, rz));
            const [bx, by] = project(rotate3D(bPt, rx, ry, rz));
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    function step(now) {
      const dt = Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const k = 185;
      const c = 14.2;
      phys.phase += dt * 2.8;

      const floatWave = phys.hovered ? Math.sin(phys.phase) * 4.5 : 0;
      const floatTilt = phys.hovered ? Math.cos(phys.phase * 0.85) * 6.5 : 0;

      const targetY = phys.hovered ? (-32 + floatWave) : 0;
      const targetZ = phys.hovered ? 38 : 0;
      const targetRx = phys.hovered ? (19 - phys.py * 15 + floatTilt * 0.5) : 0;
      if (phys.hovered) {
        phys.targetRy += dt * 78; // Continuous zero-gravity spin while levitating!
      }
      const desiredRy = phys.targetRy + (phys.hovered ? phys.px * 22 : 0);
      const targetRz = phys.hovered ? (-6 + phys.px * 12 + floatTilt) : 0;

      phys.vy += ((targetY - phys.y) * k - phys.vy * c) * dt;
      phys.y += phys.vy * dt;

      phys.vz += ((targetZ - phys.z) * k - phys.vz * c) * dt;
      phys.z += phys.vz * dt;

      phys.vrx += ((targetRx - phys.rx) * 150 - phys.vrx * 13) * dt;
      phys.rx += phys.vrx * dt;

      phys.vry += ((desiredRy - phys.ry) * 125 - phys.vry * 12) * dt;
      phys.ry += phys.vry * dt;

      phys.vrz += ((targetRz - phys.rz) * 150 - phys.vrz * 13) * dt;
      phys.rz += phys.vrz * dt;

      const targetBlend = phys.hovered || phys.y < -3 ? 1 : 0;
      phys.blend += (targetBlend - phys.blend) * Math.min(1, dt * (targetBlend ? 15 : 9));

      // Subtle recent.design 3D card tilt
      const wantCardRx = phys.hovered ? (-phys.py * 4.8) : 0;
      const wantCardRy = phys.hovered ? (phys.px * 5.6) : 0;
      phys.cardRx += (wantCardRx - phys.cardRx) * Math.min(1, dt * 13);
      phys.cardRy += (wantCardRy - phys.cardRy) * Math.min(1, dt * 13);

      const card = cardRef.value;
      if (card) {
        const lift = phys.hovered ? -3.5 : 0;
        if (Math.abs(phys.cardRx) > 0.04 || Math.abs(phys.cardRy) > 0.04 || lift !== 0) {
          card.style.transform = `perspective(1050px) translateY(${lift}px) rotateX(${phys.cardRx.toFixed(2)}deg) rotateY(${phys.cardRy.toFixed(2)}deg)`;
        } else {
          card.style.transform = "";
        }
        const liftRatio = Math.min(1, Math.max(0, -phys.y / 34));
        card.style.setProperty("--lift", liftRatio.toFixed(3));
        card.style.setProperty("--blend", phys.blend.toFixed(3));
      }

      for (const p of phys.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt * 1.55;
      }
      phys.particles = phys.particles.filter(p => p.life > 0);

      drawFrame();

      const settled =
        !phys.hovered &&
        phys.blend < 0.02 &&
        Math.abs(phys.y) < 0.15 &&
        Math.abs(phys.vy) < 0.8 &&
        Math.abs(phys.cardRx) < 0.05 &&
        Math.abs(phys.cardRy) < 0.05 &&
        phys.particles.length === 0;

      if (settled) {
        rafId = 0;
        active.value = false;
        if (card) {
          card.style.transform = "";
          card.style.setProperty("--lift", "0");
          card.style.setProperty("--blend", "0");
        }
        const ctx = syncCanvasSize();
        ctx?.clearRect(0, 0, cw, ch);
      } else {
        rafId = requestAnimationFrame(step);
      }
    }

    function ensureLoop() {
      if (reducedMotion || typeof requestAnimationFrame !== "function") return;
      if (!rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(step);
      }
    }

    function onPointerEnter(e) {
      if (reducedMotion || e.pointerType === "touch") return;
      const card = cardRef.value;
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const nx = rect.width ? ((e.clientX - rect.left) / rect.width - 0.5) * 2 : 0;
      const ny = rect.height ? ((e.clientY - rect.top) / rect.height - 0.5) * 2 : 0;
      phys.hovered = true;
      phys.px = nx;
      phys.py = ny;
      active.value = true;
      injectTossImpulse(nx, ny, 1);
      ensureLoop();
    }

    function onPointerMove(e) {
      if (reducedMotion || e.pointerType === "touch") return;
      const card = cardRef.value;
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      card.style.setProperty("--mx", `${x.toFixed(1)}px`);
      card.style.setProperty("--my", `${y.toFixed(1)}px`);
      phys.px = rect.width ? (x / rect.width - 0.5) * 2 : 0;
      phys.py = rect.height ? (y / rect.height - 0.5) * 2 : 0;
      if (phys.hovered) ensureLoop();
    }

    function onPointerLeave() {
      phys.hovered = false;
      phys.px = 0;
      phys.py = 0;
      ensureLoop();
    }

    function onResize() {
      if (rafId) syncCanvasSize();
    }

    onMounted(() => {
      reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
      window.addEventListener?.("resize", onResize);
    });

    onBeforeUnmount(() => {
      if (rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
      rafId = 0;
      window.removeEventListener?.("resize", onResize);
    });

    return {
      cardRef,
      canvasRef,
      active,
      emit,
      onPointerEnter,
      onPointerMove,
      onPointerLeave
    };
  },
  template: /* html */ `
    <button
      ref="cardRef"
      type="button"
      class="dash-metric rd-tossed-card"
      :class="['metric-' + variant, { 'is-levitating': active }]"
      @click="emit('select')"
      @pointerenter="onPointerEnter"
      @pointermove="onPointerMove"
      @pointerleave="onPointerLeave"
    >
      <span class="rd-card-surface" aria-hidden="true">
        <span class="rd-card-sheen"></span>
      </span>
      <canvas ref="canvasRef" class="rd-toss-canvas" aria-hidden="true"></canvas>
      <span class="rd-metric-top">
        <span class="metric-heading">
          <span class="rd-dock-wrap">
            <i class="rd-icon-badge"><Icon :name="icon" /></i>
            <span class="rd-dock-shadow" aria-hidden="true"></span>
          </span>
          <span class="rd-heading-text">{{ heading }}</span>
        </span>
        <span class="rd-corner-pill" aria-hidden="true">↗</span>
      </span>
      <strong><span v-count-up="value"></span><small v-if="unit">{{ unit }}</small></strong>
      <span v-if="progress !== null" class="metric-meter" :title="progressLabel || null" aria-hidden="true">
        <i :style="{ transform: 'scaleX(' + Math.max(0, Math.min(1, progress)) + ')' }"></i>
      </span>
      <span class="metric-foot"><i class="rd-foot-dot" aria-hidden="true"></i><span>{{ foot }}</span></span>
    </button>
  `
};
