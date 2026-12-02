// Small motion layer shared by every page: a burst when something is finished,
// numbers that count up, sections that ease in on scroll, a pointer spotlight on
// cards and a press ripple on buttons. Everything is skipped when the visitor asks
// for reduced motion, and each helper is a no-op outside a real browser.

const SPOTLIGHT = ".dash-panel, .dash-courses article, .cw-material, .cw-assignment, .cw-module-panel, .svc, .milestone-item";
const RIPPLE = ".btn, .hero-action-main, .hero-action-sub, .copilot-fab";
const CONFETTI = ["#9e1b32", "#f43f5e", "#f59e0b", "#10b981", "#3b82f6", "#8b5cf6"];

const motionQuery = typeof window !== "undefined" && typeof window.matchMedia === "function"
  ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
export const reducedMotion = () => Boolean(motionQuery?.matches);
// A hidden tab paints no frames, so effects there would stall; show the final state instead.
const animated = () => typeof requestAnimationFrame === "function" && typeof document !== "undefined" &&
  typeof document.createElement === "function" && document.visibilityState !== "hidden" && !reducedMotion();
const stopFrame = id => { if (id && typeof cancelAnimationFrame === "function") cancelAnimationFrame(id); };

let lastPointer = null;

function burstOrigin() {
  if (lastPointer && performance.now() - lastPointer.at < 1500) return lastPointer;
  const rect = document.activeElement?.getBoundingClientRect?.();
  if (rect?.width) return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  return { x: innerWidth / 2, y: innerHeight / 3 };
}

/** Confetti from the last click (or the focused control) when a task is finished. */
export function celebrate(point) {
  if (!animated() || !document.body) return;
  try {
    const { x, y } = point || burstOrigin();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext?.("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.className = "celebrate-canvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    ctx.scale(dpr, dpr);
    document.body.append(canvas);
    const pieces = Array.from({ length: 54 }, (_, i) => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
      const speed = 240 + Math.random() * 380;
      return {
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: 5 + Math.random() * 5, turn: Math.random() * Math.PI, spin: (Math.random() - 0.5) * 16,
        wobble: Math.random() * Math.PI * 2, color: CONFETTI[i % CONFETTI.length], shape: i % 3
      };
    });
    const start = performance.now();
    let last = start;
    const life = 1.35;
    const frame = now => {
      const dt = Math.min(0.034, (now - last) / 1000);
      const age = (now - start) / 1000;
      last = now;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      ctx.globalAlpha = Math.max(0, 1 - Math.max(0, age - 0.55) / (life - 0.55));
      for (const p of pieces) {
        p.vy += 980 * dt;
        p.vx *= 0.986;
        p.vy *= 0.986;
        p.x += p.vx * dt + Math.sin(p.wobble + age * 9) * 0.6;
        p.y += p.vy * dt;
        p.turn += p.spin * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.turn);
        ctx.fillStyle = p.color;
        if (p.shape === 0) ctx.fillRect(-p.size / 2, -p.size * 0.7, p.size, p.size * 1.4);
        else if (p.shape === 1) {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
          ctx.fill();
        } else ctx.fillRect(-p.size, -p.size * 0.22, p.size * 2, p.size * 0.44);
        ctx.restore();
      }
      if (age < life) requestAnimationFrame(frame);
      else canvas.remove();
    };
    requestAnimationFrame(frame);
  } catch {
    // Decoration only: never let an animation failure interrupt the action.
  }
}

// ---------- v-count-up ----------
function showNumber(el, value) {
  const target = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  const box = el._countUp;
  stopFrame(box.raf);
  if (!Number.isFinite(target)) {
    el.textContent = value ?? "";
    box.shown = null;
    return;
  }
  const from = box.shown ?? 0;
  if (!animated() || from === target) {
    el.textContent = String(value);
    box.shown = target;
    return;
  }
  const decimals = (String(value).split(".")[1] || "").length;
  const duration = box.shown === null ? 900 : 520;
  const start = performance.now();
  el.textContent = from.toFixed(decimals);
  const step = now => {
    const t = Math.min(1, (now - start) / duration);
    const current = from + (target - from) * (1 - Math.pow(1 - t, 3));
    box.shown = current;
    el.textContent = t < 1 ? current.toFixed(decimals) : String(value);
    if (t < 1) box.raf = requestAnimationFrame(step);
    else box.shown = target;
  };
  box.raf = requestAnimationFrame(step);
}

/** Renders a number into an empty element and eases between values. */
export const countUp = {
  mounted(el, { value }) {
    el._countUp = { shown: null, raf: 0 };
    showNumber(el, value);
  },
  updated(el, { value, oldValue }) {
    if (value !== oldValue) showNumber(el, value);
  },
  beforeUnmount(el) {
    stopFrame(el._countUp?.raf);
  }
};

// ---------- v-reveal ----------
let revealObserver;
function observer() {
  if (revealObserver || typeof IntersectionObserver === "undefined") return revealObserver;
  revealObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      revealObserver.unobserve(entry.target);
      entry.target.classList.add("is-revealed");
    }
  }, { rootMargin: "0px 0px -5% 0px", threshold: 0 });
  return revealObserver;
}

/** Fades a block up the first time it scrolls into view; the value staggers siblings. */
export const reveal = {
  mounted(el, { value }) {
    const io = observer();
    if (!io || !animated()) return;
    if (Number.isFinite(value)) el.style.setProperty("--reveal-delay", Math.min(value, 8) * 70 + "ms");
    el.classList.add("reveal");
    el.addEventListener("animationend", function done(event) {
      if (event.target !== el) return;
      el.classList.remove("reveal", "is-revealed");
      el.removeEventListener("animationend", done);
    });
    io.observe(el);
  },
  beforeUnmount(el) {
    revealObserver?.unobserve(el);
  }
};

// ---------- document-level effects ----------
let spotlightEvent = null;
function paintSpotlight() {
  const event = spotlightEvent;
  spotlightEvent = null;
  let el = event?.target?.closest?.(SPOTLIGHT);
  for (let depth = 0; el && depth < 2; depth++) {
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--spot-x", (event.clientX - rect.left).toFixed(1) + "px");
    el.style.setProperty("--spot-y", (event.clientY - rect.top).toFixed(1) + "px");
    el = el.parentElement?.closest(SPOTLIGHT);
  }
}

function ripple(event) {
  const button = event.target?.closest?.(RIPPLE);
  if (!button || button.disabled || event.button > 0) return;
  const rect = button.getBoundingClientRect();
  const size = Math.hypot(rect.width, rect.height) * 2;
  const host = document.createElement("span");
  const wave = document.createElement("span");
  host.className = "ripple-host";
  host.setAttribute("aria-hidden", "true");
  wave.className = "ripple";
  wave.style.cssText = `width:${size}px;height:${size}px;left:${event.clientX - rect.left - size / 2}px;top:${event.clientY - rect.top - size / 2}px`;
  host.append(wave);
  button.append(host);
  wave.addEventListener("animationend", () => host.remove(), { once: true });
  setTimeout(() => host.remove(), 900);
}

/** Registers the directives and the shared pointer listeners once per app. */
export function installMotion(app) {
  app.directive("count-up", countUp);
  app.directive("reveal", reveal);
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  document.addEventListener("pointerdown", event => {
    lastPointer = { x: event.clientX, y: event.clientY, at: performance.now() };
    if (animated()) ripple(event);
  }, { capture: true, passive: true });
  document.addEventListener("pointermove", event => {
    if (event.pointerType === "touch" || !animated()) return;
    if (!spotlightEvent) requestAnimationFrame(paintSpotlight);
    spotlightEvent = event;
  }, { passive: true });
}

/** Switches the theme with a circular reveal that starts at the toggle button. */
export async function revealTheme(trigger, apply) {
  if (!animated() || typeof document.startViewTransition !== "function") return apply();
  const rect = trigger?.getBoundingClientRect?.();
  const x = rect ? rect.left + rect.width / 2 : innerWidth - 40;
  const y = rect ? rect.top + rect.height / 2 : 32;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const transition = document.startViewTransition(apply);
  try {
    await transition.ready;
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 560, easing: "cubic-bezier(.22,1,.36,1)", pseudoElement: "::view-transition-new(root)" }
    );
  } catch {
    // The theme has already changed; only the decoration was skipped.
  }
}
