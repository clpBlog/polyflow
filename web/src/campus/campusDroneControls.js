// Shared by the campus workspace and the self-contained sightseeing film. The scene owns
// walking, flight physics and picking; this overlay combines keyboard and independent touch inputs.
import { createDroneCamera } from "./campusDroneCamera.js";
import { createDroneAudio } from "./campusDroneAudio.js";
import { campusIsRotated, campusPointerFrame, campusPointerPoint } from "./campusViewport.js";
const DRONE = "campus-drone";
const MAPPINGS = {
  w: ["forward", 1], s: ["forward", -1], a: ["right", -1], d: ["right", 1],
  e: ["lift", 1], q: ["lift", -1], ArrowLeft: ["turn", -1], ArrowRight: ["turn", 1]
};

// Match keydown and keyup by physical position even if the input method changes mid-flight.
export function flightKeyName(event) {
  if (/^Key[WASDEQ]$/.test(event.code)) return event.code.slice(3).toLowerCase();
  if (event.code && event.code !== "Unidentified") return event.code;
  return event.key?.length === 1 ? event.key.toLowerCase() : event.key;
}
const DIRECTIONS = [
  [["向前", "Forward"], ["向右", "Strafe right"], ["向后", "Backward"], ["向左", "Strafe left"]],
  [["上升", "Ascend"], ["右转", "Turn right"], ["下降", "Descend"], ["左转", "Turn left"]]
];
const VECTORS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const CLAMP = v => Math.max(-1, Math.min(1, v));
const droneIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7 8 9m0-9-8 9"/><rect x="9" y="9" width="6" height="5" rx="1.6"/><ellipse cx="5.8" cy="5.7" rx="4" ry="2.1"/><ellipse cx="18.2" cy="5.7" rx="4" ry="2.1"/><ellipse cx="5.8" cy="17.3" rx="4" ry="2.1"/><ellipse cx="18.2" cy="17.3" rx="4" ry="2.1"/></svg>';
const arrowIcon = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 12.5v-9m-4 4 4-4 4 4"/></svg>';
const walkIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="14" cy="4" r="1.8"/><path d="m6 12 3-1 2-4 3 1 2 4 3 1m-6-4-2 7 4 5m-4-5-4 6"/></svg>';
const jumpIcon = '<svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="15" cy="5" r="2.3"/><path d="m5 7 4 4 6-1 4-2 3-5M15 10l-2 6 6-1 3 5m-9-4-4 5-5-2M8 25h12"/></svg>';
const fastIcon = '<svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="19" cy="5" r="2.2"/><path d="m8 12 4-4 5 2 3 5h5m-8-5-4 7 6 2 1 6m-7-8-4 5H3m0-6h4M2 8h4"/></svg>';
const soundIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path class="sound-wave" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="sound-mute" d="m16 9 5 6m0-6-5 6"/></svg>';

// The portable film embeds this module, including these styles, for file:// playback.
const styles = `
.campus-drone-ui { --drone-ink:#182f2b; --drone-paper:#f8fcf6; position:absolute; inset:0; z-index:5; pointer-events:none; font-family:inherit; line-height:1.25; color:var(--drone-paper); }
.campus-drone-ui [hidden],.campus-drone-ui[hidden] { display:none !important; }
.campus-drone-ui button { margin:0; font:inherit; cursor:pointer; touch-action:manipulation; }
.campus-drone-ui button:focus-visible { outline:3px solid #ffcc74; outline-offset:3px; }
.campus-drone-launch,.campus-drone-land,.campus-drone-badge { display:inline-flex; align-items:center; gap:7px; min-height:38px; box-sizing:border-box; border-radius:24px; white-space:nowrap; }
.campus-drone-launch,.campus-drone-land { pointer-events:auto; }
.campus-drone-ui .campus-drone-launch { position:absolute; right:12px; top:12px; color:#173d31; background:#f5fff1; border:1px solid #a7beac; padding:6px 12px; font-size:12px; font-weight:700; box-shadow:0 2px 9px #112a2440; }
.campus-drone-ui .campus-walk-start { position:absolute; left:12px; top:12px; color:#fff; background:#234c3d; border:1px solid #c1d7c6; padding:6px 12px; pointer-events:auto; font-size:12px; font-weight:650; }
.campus-drone-ui .campus-walk-start,.campus-walk-label { display:inline-flex; align-items:center; gap:6px; min-height:38px; border-radius:22px; box-sizing:border-box; }
.campus-walk-start svg,.campus-walk-label svg { width:18px; height:18px; }
.campus-walk-label { background:#122924dd; border:1px solid #dbeede6b; padding:5px 10px; font-size:12px; }
.campus-drone-ui { --jump-size:74px; --fast-size:58px; --walk-width:calc(var(--jump-size) + var(--fast-size) + 9px); }
.campus-walk-actions { position:absolute; right:var(--play-right,16px); bottom:var(--play-bottom,16px); display:flex; align-items:flex-end; gap:9px; }
.campus-walk-actions button {
  box-sizing:border-box; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2px;
  width:var(--fast-size); height:var(--fast-size); padding:0; border-radius:50%; border:1.5px solid #e5f1e1aa;
  pointer-events:auto; touch-action:none; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none;
  color:#fff; background:#132e27ce; box-shadow:0 3px 12px #101e2338,inset 0 0 0 3px #ffffff12;
  font-size:12px; font-weight:650; line-height:1.1; transition:transform .12s,background-color .15s;
}
.campus-walk-actions svg { width:24px; height:24px; fill:none; stroke:currentColor; stroke-width:2.15; stroke-linecap:round; stroke-linejoin:round; }
.campus-walk-actions .campus-walk-fast { margin-bottom:42px; }
.campus-walk-actions .campus-walk-fast[aria-pressed="true"] { background:#a53d2d; border-color:#fff3d7; }
.campus-walk-actions .campus-walk-jump {
  width:var(--jump-size); height:var(--jump-size); font-size:13px; color:#213d32; background:#f5fff1ef; border-color:#fff;
  box-shadow:0 3px 12px #101e2338,inset 0 0 0 3px #122b221c;
}
.campus-walk-jump svg { width:30px; height:30px; }
.campus-walk-actions button:active,.campus-walk-actions .is-airborne { transform:scale(.93); }
.campus-walk-actions .is-airborne svg { transform:translateY(-3px); }
.campus-drone-ui.is-narrow { --jump-size:68px; --fast-size:56px; --walk-width:var(--jump-size); }
.is-narrow .campus-walk-actions { flex-direction:column; align-items:center; right:12px; bottom:12px; }
.is-narrow .campus-walk-actions .campus-walk-fast { margin-bottom:0; }
@media (prefers-reduced-motion:reduce) {
  .campus-walk-actions button { transition:none; }
}
.campus-drone-launch.is-anchored { left:0; top:0; right:auto; }
.campus-drone-launch.is-anchored::after { position:absolute; content:""; left:50%; top:100%; width:2px; height:10px; background:#eff8e9; box-shadow:0 0 2px #224d33; }
.campus-drone-launch svg,.campus-drone-badge svg { width:20px; height:20px; flex:none; }
.campus-drone-head { position:absolute; left:12px; top:12px; right:12px; display:flex; justify-content:space-between; align-items:flex-start; gap:7px; }
.campus-drone-badge,.campus-drone-help,.campus-drone-pad-label { background:#122924dd; color:#f2f7ec; border:1px solid #dbeede6b; }
.campus-drone-ui .campus-drone-badge { pointer-events:auto; padding:5px 12px; font-size:12px; font-weight:650; }
.campus-drone-badge[aria-pressed="true"] .sound-mute,.campus-drone-badge[aria-pressed="false"] .sound-wave { display:none; }
.campus-drone-ui .campus-drone-land { color:#24392a; background:var(--drone-paper); border:1px solid #ccdec8; padding:5px 12px; font-size:12px; font-weight:700; }
.campus-drone-land svg { width:15px; height:15px; }
.campus-drone-help { position:absolute; left:50%; bottom:15px; transform:translateX(-50%); margin:0; border-radius:16px; padding:6px 10px; max-width:calc(100% - 245px); text-align:center; font-size:11px; }
.campus-drone-stick { position:absolute; bottom:15px; width:92px; height:92px; box-sizing:border-box; pointer-events:auto; touch-action:none; user-select:none; -webkit-user-select:none; border-radius:50%; border:1.5px solid #e5f1e1b8; background:#112923a8; box-shadow:0 2px 10px #12251f33,inset 0 0 0 5px #eef8e416; }
.campus-drone-stick[data-stick="move"] { left:15px; }
.campus-drone-stick[data-stick="flight"] { right:15px; }
.campus-drone-pad-label { position:absolute; bottom:calc(100% + 5px); left:50%; transform:translateX(-50%); font-size:10px; line-height:16px; padding:0 7px; letter-spacing:.03em; border-radius:9px; white-space:nowrap; }
.campus-drone-thumb { display:block; pointer-events:none; position:absolute; z-index:2; top:50%; left:50%; width:25%; height:25%; box-sizing:border-box; border-radius:50%; background:#e5efdeb8; border:1px solid #f4faecbf; transform:translate(calc(-50% + var(--stick-x,0px)),calc(-50% + var(--stick-y,0px))); }
.campus-drone-stick.is-held .campus-drone-thumb { background:#f1ffca; }
.campus-drone-ui .campus-drone-direction { position:absolute; display:grid; place-items:center; width:38%; height:35%; margin:0; padding:0; border:0; border-radius:50%; color:#f2f7ef; background:none; touch-action:none; }
.campus-drone-direction svg { width:15px; height:15px; pointer-events:none; }
.campus-drone-direction:nth-of-type(1) { top:0; left:31%; }
.campus-drone-direction:nth-of-type(2) { top:32.5%; right:0; }
.campus-drone-direction:nth-of-type(3) { bottom:0; left:31%; }
.campus-drone-direction:nth-of-type(4) { top:32.5%; left:0; }
.campus-drone-direction:nth-of-type(2) svg { transform:rotate(90deg); }
.campus-drone-direction:nth-of-type(3) svg { transform:rotate(180deg); }
.campus-drone-direction:nth-of-type(4) svg { transform:rotate(270deg); }
.campus-drone-ui.is-compact .campus-drone-stick { width:80px; height:80px; bottom:10px; }
.campus-drone-ui.is-compact .campus-drone-stick[data-stick="move"] { left:10px; }
.campus-drone-ui.is-compact .campus-drone-stick[data-stick="flight"] { right:10px; }
.campus-drone-ui.is-compact .campus-drone-help { bottom:10px; max-width:calc(100% - 188px); font-size:10px; }
.campus-drone-ui.is-walking .campus-drone-help { width:max-content; box-sizing:border-box; text-wrap:balance; max-width:calc(100% - 2 * var(--walk-width) - 46px); }
.campus-drone-ui.is-walking.is-narrow .campus-drone-help { max-width:calc(100% - 196px); }
.campus-drone-ui.is-compact .campus-drone-head { left:8px; top:8px; right:8px; }
.campus-drone-ui .campus-lawn-sound { position:absolute; left:12px; top:58px; }
.campus-drone-ui.is-compact .campus-lawn-sound { left:8px; top:52px; }
`;

export function createDroneControls(stage, {
  getScene, isLawn, isEnglish = () => false, onModeChange = () => {}, onFlightChange = () => {},
  audio = createDroneAudio(stage.ownerDocument.defaultView), walkStartLabel
}) {
  const doc = stage.ownerDocument, win = doc.defaultView;
  if (!doc.getElementById("campus-drone-ui-style")) {
    const sheet = doc.createElement("style");
    sheet.id = "campus-drone-ui-style";
    sheet.textContent = styles;
    doc.head.appendChild(sheet);
  }
  const root = doc.createElement("div");
  root.className = "campus-drone-ui";
  root.hidden = true;
  const makeStick = name => `<div class="campus-drone-stick" data-stick="${name}" role="group">
    <span class="campus-drone-pad-label"></span>
    ${VECTORS.map((_, i) => `<button type="button" class="campus-drone-direction" data-direction="${i}">${arrowIcon}</button>`).join("")}
    <i class="campus-drone-thumb" aria-hidden="true"></i></div>`;
  root.innerHTML = `
    <button type="button" class="campus-drone-launch">${droneIcon}<span></span></button>
    <button type="button" class="campus-walk-start">${walkIcon}<span></span></button>
    <button type="button" class="campus-drone-badge campus-lawn-sound">${soundIcon}<strong></strong></button>
    <div class="campus-drone-flight" hidden>
      <div class="campus-drone-head"><button type="button" class="campus-drone-badge campus-drone-sound">${soundIcon}<strong></strong></button>
        <div class="campus-walk-label" hidden>${walkIcon}<strong></strong></div>
        <button type="button" class="campus-drone-land"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M14.5 14a5 5 0 0 0-4-8H4m4-4L4 6l4 4"/></svg><span></span></button></div>
      <p class="campus-drone-help"></p>${makeStick("move")}${makeStick("flight")}
      <div class="campus-walk-actions" hidden>
        <button type="button" class="campus-walk-fast" aria-pressed="false" aria-keyshortcuts="Shift">${fastIcon}<span></span></button>
        <button type="button" class="campus-walk-jump" aria-keyshortcuts="Space">${jumpIcon}<span></span></button>
      </div>
    </div>`;
  stage.appendChild(root);
  const launchButton = root.querySelector(".campus-drone-launch"), landButton = root.querySelector(".campus-drone-land");
  const walkButton = root.querySelector(".campus-walk-start"), walkLabel = root.querySelector(".campus-walk-label");
  const actions = root.querySelector(".campus-walk-actions");
  const fastButton = actions.querySelector(".campus-walk-fast"), jumpButton = actions.querySelector(".campus-walk-jump");
  const panel = root.querySelector(".campus-drone-flight"), pads = [...root.querySelectorAll(".campus-drone-stick")];
  const soundButton = root.querySelector(".campus-drone-sound");
  // One speaker switch for every campus sound (rotors, the lawn cats and dogs, sleigh bells), on the
  // lawn page and while walking or flying.
  const lawnSound = root.querySelector(".campus-lawn-sound");
  const camera = createDroneCamera(stage, panel, { getScene, isEnglish });
  panel.tabIndex = -1;
  const contacts = new Map(), keys = new Set(), pulses = new Map();
  const thumbs = pads.map(() => ({ x: 0, y: 0 }));
  let stickFrame = 0, lastLaunchPosition = "";
  const events = new win.AbortController(), listen = (node, type, fn, capture = false) =>
    node.addEventListener(type, fn, { capture, signal: events.signal });
  let mode = null, locale = null, compact = null, ready = false, escapeHeld = false, blocked = false;
  let audioScene = null, soundState = "";
  let fastLocked = false, fast = false;

  function labels(en, small) {
    const t = (zh, english) => en ? english : zh;
    const touchHints = small || win.matchMedia?.("(pointer: coarse)").matches;
    const returningToWalk = Boolean(getScene()?.droneView?.resumeWalk);
    launchButton.querySelector("span").textContent = t("无人机起飞", "Launch drone");
    const walkName = t("校园漫步", "Campus walk");
    walkButton.querySelector("span").textContent = walkStartLabel ?? walkName;
    walkLabel.querySelector("strong").textContent = walkName;
    fastButton.querySelector("span").textContent = t("快走", "Fast");
    fastButton.title = t("切换快走，按住 Shift 可临时加速", "Toggle fast walk or hold Shift");
    jumpButton.querySelector("span").textContent = t("跳跃", "Jump");
    jumpButton.title = t("跳跃（空格）", "Jump (Space)");
    landButton.querySelector("span").textContent = returningToWalk ? t("返回漫步", "Return to walk") : t("返回草坪", "Return to lawn");
    const soundOn = soundState === "on";
    for (const button of [soundButton, lawnSound]) {
      button.disabled = soundState === "unavailable";
      button.querySelector("strong").textContent = button.disabled ? t("音效不可用", "No audio")
        : soundOn ? t("音效开", "Sound on") : t("音效关", "Sound off");
      button.setAttribute("aria-label", t("校园音效", "Campus sound"));
      button.setAttribute("aria-pressed", String(soundOn));
      button.title = button.disabled ? button.textContent : soundOn
        ? t("关闭校园音效（猫狗叫声、铃声和桨声）", "Mute campus sound (animals, bells and rotors)") : t("开启校园音效", "Turn campus sound on");
    }
    root.querySelector(".campus-drone-help").textContent = blocked ? t("前方受阻，试试绕行", "Path blocked · Try another direction")
      : mode === "walk" ? (touchHints ? t("摇杆行走 · 滑动环顾", "Move with the stick · Swipe to look") : t("WASD 行走 · Shift 快走 · 空格跳跃 · 拖动环顾", "WASD to walk · Shift to speed up · Space to jump · Drag to look"))
      : touchHints ? t("滑动屏幕环顾", "Swipe to look")
      : t("WASD 移动 · E 上升 · Q 下降 · 方向键或拖动环顾", "WASD to move · E up · Q down · Arrow keys or drag to look");
    pads.forEach((pad, i) => {
      const name = i ? t("升降 / 转向", "Lift / turn") : mode === "walk" ? (fast ? t("快走", "Fast walk") : t("行走", "Walk")) : t("平移", "Move");
      pad.setAttribute("aria-label", name);
      pad.querySelector(".campus-drone-pad-label").textContent = name;
      pad.querySelectorAll("button").forEach((button, j) => {
        button.title = DIRECTIONS[i][j][en ? 1 : 0];
        button.setAttribute("aria-label", button.title);
      });
    });
  }

  function publish() {
    if (stickFrame) { win.cancelAnimationFrame(stickFrame); stickFrame = 0; }
    const scene = getScene();
    if (!scene?.droneView && !scene?.walkView) return;
    const axis = { forward: 0, right: 0, lift: 0, turn: 0 };
    for (const key of keys) {
      const mapped = MAPPINGS[key];
      if (mapped) axis[mapped[0]] += mapped[1];
    }
    for (const { pad, x, y } of [...contacts.values(), ...pulses.values()]) {
      if (pad === pads[0]) { axis.forward -= y; axis.right += x; }
      else { axis.lift -= y; axis.turn += x; }
    }
    for (const name of Object.keys(axis)) axis[name] = CLAMP(axis[name]);
    if (scene.walkView) {
      const active = fastLocked || keys.has("ShiftLeft") || keys.has("ShiftRight") || keys.has("Shift");
      if (fast !== active) {
        fast = active;
        fastButton.setAttribute("aria-pressed", String(fast));
        labels(locale, compact);
      }
      scene.setWalkInput({ forward: axis.forward, right: axis.right, fast });
    } else scene.setDroneInput(axis);
    pads.forEach((pad, i) => {
      const x = i ? axis.turn : axis.right, y = i ? -axis.lift : -axis.forward;
      if (thumbs[i].x === x && thumbs[i].y === y) return;
      thumbs[i] = { x, y };
      pad.style.setProperty("--stick-x", (x * 20).toFixed(1) + "px");
      pad.style.setProperty("--stick-y", (y * 20).toFixed(1) + "px");
      pad.classList.toggle("is-held", Boolean(x || y));
    });
  }

  let stickWidth = 0, stickHeight = 0, stickRotated = false;

  function releaseSticks() {
    const held = [...contacts];
    contacts.clear();
    for (const [id, { pad }] of held) {
      if (pad.hasPointerCapture?.(id)) pad.releasePointerCapture(id);
    }
    publish();
  }

  function checkStickLayout() {
    if (contacts.size && (stickRotated !== campusIsRotated(stage) ||
      stickWidth !== stage.clientWidth || stickHeight !== stage.clientHeight)) releaseSticks();
  }

  function clear() {
    keys.clear();
    for (const { timer } of pulses.values()) win.clearTimeout(timer);
    pulses.clear();
    releaseSticks();
  }

  function update() {
    checkStickLayout();
    const scene = getScene();
    if (scene !== audioScene) {
      if (audioScene?.droneAudio === audio) delete audioScene.droneAudio;
      audio.endFlight();
      audioScene = scene;
      if (scene) { scene.droneAudio = audio; audio.setSceneActive(scene.active !== false); }
    }
    audio.update(scene?.helicopterView || scene?.droneView);
    const nextMode = scene?.droneView ? "flight" : scene?.walkView ? "walk" : null;
    const changed = nextMode !== mode, walking = nextMode === "walk", flying = nextMode === "flight";
    if (changed) {
      const wasFlying = mode === "flight";
      fastLocked = fast = false;
      fastButton.setAttribute("aria-pressed", "false");
      clear();
      mode = nextMode;
      root.classList.toggle("is-walking", walking);
      walkLabel.hidden = !walking;
      pads[1].hidden = walking;
      if (wasFlying !== flying) onFlightChange(flying);
      onModeChange(mode);
    }
    const hideActions = !walking || !!scene.petFocus || !!scene.helicopterView;
    if (actions.hidden !== hideActions) actions.hidden = hideActions;
    jumpButton.classList.toggle("is-airborne", !!scene?.walkView?.jump);
    camera.update(flying);
    const anchor = mode !== "flight" && isLawn() && scene?.anchor(DRONE);
    ready = !!scene?.lawnView && isLawn();
    const hidden = !ready && !mode;
    if (root.hidden !== hidden) root.hidden = hidden;
    if (lawnSound.hidden !== !!mode) lawnSound.hidden = !!mode;
    if (root.hidden) return;
    const width = scene.size?.width || stage.clientWidth;
    root.classList.toggle("is-narrow", width < 480);
    const small = width < 570 ||
      (stage.classList.contains("campus-landscape-active") && (scene.size?.height || stage.clientHeight) < 500);
    const en = Boolean(isEnglish());
    const pathBlocked = ((scene.droneView || scene.walkView)?.blockedSeconds || 0) >= 0.25;
    const sound = !audio.available ? "unavailable" : audio.muted ? "off" : "on";
    if (changed || small !== compact || en !== locale || blocked !== pathBlocked || sound !== soundState) {
      soundState = sound;
      compact = small;
      locale = en;
      blocked = pathBlocked;
      root.classList.toggle("is-compact", small);
      labels(en, small);
    }
    let anchored = false, position = "";
    if (anchor) {
      const point = scene.project(anchor.x, anchor.y, anchor.z);
      const { width = stage.clientWidth, height = stage.clientHeight } = scene.size || {};
      anchored = Boolean(point?.visible && point.x > 70 && point.x < width - 70 && point.y > 66 && point.y < height - 62
        && (!scene.isAnchorVisible || scene.isAnchorVisible(DRONE)));
      position = anchored ? `translate(${point.x.toFixed(1)}px,${(point.y - 12).toFixed(1)}px) translate(-50%,-100%)` : "";
    }
    const hideLaunch = !anchor || (walking && !anchored);
    if (launchButton.hidden !== hideLaunch) launchButton.hidden = hideLaunch;
    if (walkButton.hidden !== !!mode) walkButton.hidden = !!mode;
    if (panel.hidden === !!mode) panel.hidden = !mode;
    if (hideLaunch) return;
    if (launchButton.classList.contains("is-anchored") !== anchored) launchButton.classList.toggle("is-anchored", anchored);
    if (lastLaunchPosition !== position) {
      lastLaunchPosition = position;
      launchButton.style.transform = position;
    }
  }

  function launch() {
    const scene = getScene();
    if (!isLawn() || mode === "flight" || !scene?.enterDroneView()) return false;
    update();
    landButton.focus({ preventScroll: true });
    return true;
  }

  function walk() {
    if (!isLawn() || mode || !getScene()?.enterWalkView()) return false;
    update();
    panel.focus({ preventScroll: true });
    return true;
  }

  function reset() {
    clear();
    camera.stop();
    if (getScene()?.droneView) getScene().exitDroneView({ restoreWalk: false });
    if (getScene()?.walkView) getScene().exitWalkView();
    update();
  }

  function land() {
    if (!mode) return false;
    const scene = getScene();
    if (mode === "flight" && scene?.droneView?.resumeWalk) {
      clear();
      camera.stop();
      scene.exitDroneView({ restoreWalk: true });
      update();
      panel.focus({ preventScroll: true });
      return true;
    }
    const returnTo = mode === "walk" ? walkButton : launchButton;
    reset();
    if (ready) returnTo.focus({ preventScroll: true });
    return true;
  }

  function onKeyDown(event) {
    if (getScene()?.petFocus) return;
    if (stage.hasAttribute?.("data-checkin-deck") || doc.querySelector?.("[data-checkin-deck]")) return;
    const key = flightKeyName(event);
    if (stage.hasAttribute?.("data-environment-open")) {
      if (key === "Escape") escapeHeld = true;
      return;
    }
    if (escapeHeld && key === "Escape" && event.repeat) {
      event.preventDefault(); event.stopImmediatePropagation(); return;
    }
    const focused = doc.activeElement;
    if (!mode || event.ctrlKey || event.metaKey || event.altKey ||
      (event.isComposing && !MAPPINGS[key]) ||
      (focused && !stage.contains(focused) && !focused.contains(stage) && !focused.closest(".campus-drone-output")) ||
      event.target?.isContentEditable || event.target?.closest?.("input, textarea, select, [role=textbox]")) return;
    if (mode === "walk" && (key === "q" || key === "e")) return;
    if (mode === "walk" && (key === "Space" || key === " ")) {
      // Let Space activate a keyboard-focused button or link as usual.
      if (event.target?.closest?.("button, a, [role=button]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) getScene()?.jump();
      return;
    }
    if (mode === "walk" && (key === "ShiftLeft" || key === "ShiftRight" || key === "Shift")) {
      keys.add(key);
      publish();
      return;
    }
    if (key !== "Escape" && key !== "ArrowUp" && key !== "ArrowDown" && !MAPPINGS[key]) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (key === "Escape") {
      escapeHeld = true;
      land();
    } else if (mode === "walk" && (key === "ArrowLeft" || key === "ArrowRight")) {
      getScene()?.turnLawnView(key === "ArrowRight" ? 5 : -5, 0);
    } else if (key === "ArrowUp" || key === "ArrowDown") {
      getScene()?.turnLawnView(0, key === "ArrowUp" ? 4 : -4);
    } else {
      keys.add(key);
      // A paused render loop clears the scene input. A subsequent key repeat re-arms it.
      publish();
    }
  }

  function onKeyUp(event) {
    const key = flightKeyName(event);
    if (key === "Escape") escapeHeld = false;
    if (!keys.delete(key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    publish();
  }

  function sample(pad, event, frame) {
    const point = campusPointerPoint(pad, event, frame);
    const x = (point.x / frame.width - .5) / .37;
    const y = (point.y / frame.height - .5) / .37;
    const length = Math.hypot(x, y);
    const strength = Math.min(1, Math.max(0, (length - 0.12) / 0.88));
    return strength > 0 ? [x / length * strength, y / length * strength] : [0, 0];
  }

  function release(event) {
    if (!contacts.delete(event.pointerId)) return;
    publish();
  }

  for (const pad of pads) {
    listen(pad, "pointerdown", event => {
      checkStickLayout();
      if (!mode || pad.hidden || event.button !== 0 || [...contacts.values()].some(c => c.pad === pad)) return;
      event.preventDefault();
      pad.setPointerCapture(event.pointerId);
      const direction = event.target.closest("button")?.dataset.direction;
      const frame = campusPointerFrame(pad);
      if (!contacts.size) {
        stickWidth = stage.clientWidth;
        stickHeight = stage.clientHeight;
        stickRotated = frame.rotated;
      }
      const [x, y] = VECTORS[direction] || sample(pad, event, frame);
      contacts.set(event.pointerId, { pad, frame, x, y });
      publish();
    });
    listen(pad, "pointermove", event => {
      checkStickLayout();
      const contact = contacts.get(event.pointerId);
      if (!contact) return;
      if (event.pointerType === "mouse" && event.buttons === 0) { release(event); return; }
      const [x, y] = sample(pad, event, contact.frame);
      if (x === contact.x && y === contact.y) return;
      const wasIdle = !contact.x && !contact.y;
      contact.x = x;
      contact.y = y;
      // A tap or release acts immediately. While sweeping an analogue stick, integrate the
      // latest axes once per frame, even if the browser dispatches hundreds of pointer events.
      if (wasIdle || (!x && !y)) publish();
      else if (!stickFrame) stickFrame = win.requestAnimationFrame(() => { stickFrame = 0; publish(); });
    });
    listen(pad, "lostpointercapture", release);
    // Assistive technology and keyboard activation may send a click without pointer events.
    listen(pad, "click", event => {
      const direction = event.target.closest("button")?.dataset.direction;
      if (!mode || pad.hidden || event.detail !== 0 || direction === undefined) return;
      const [x, y] = VECTORS[direction];
      win.clearTimeout(pulses.get(pad)?.timer);
      const timer = win.setTimeout(() => { pulses.delete(pad); publish(); }, 170);
      pulses.set(pad, { pad, x, y, timer });
      publish();
    });
  }
  function walkAction(button, run) {
    // A second finger while holding the stick may never produce a click.
    listen(button, "pointerdown", event => {
      if (event.button !== 0 || actions.hidden) return;
      event.preventDefault();
      panel.focus({ preventScroll: true });
      run();
    });
    listen(button, "click", event => {
      if (event.detail === 0 && !actions.hidden) run();
    });
  }
  walkAction(jumpButton, () => getScene()?.jump());
  walkAction(fastButton, () => { fastLocked = !fastLocked; publish(); });
  listen(launchButton, "click", launch);
  listen(walkButton, "click", walk);
  listen(soundButton, "click", () => { audio.toggle(); update(); });
  listen(lawnSound, "click", () => { audio.toggle(); update(); });
  listen(stage, "pointerdown", () => { if (mode === "flight") audio.unlock(); }, true);
  listen(landButton, "click", land);
  listen(win, "keydown", onKeyDown, true);
  listen(win, "keyup", onKeyUp, true);
  listen(win, "pointerup", release, true);
  listen(win, "pointercancel", release, true);
  const orientation = win.screen?.orientation;
  listen(orientation?.addEventListener ? orientation : win, orientation?.addEventListener ? "change" : "orientationchange",
    () => { if (contacts.size) releaseSticks(); });
  listen(win, "blur", () => { clear(); escapeHeld = false; });
  listen(win, "pagehide", clear);
  listen(doc, "visibilitychange", () => { if (doc.hidden) clear(); });
  listen(stage, "pointerdown", event => {
    if (mode && event.target === getScene()?.canvas && event.button === 0) {
      event.preventDefault();
      panel.focus({ preventScroll: true });
    }
  });
  listen(doc, "focusin", event => {
    if (mode && !stage.contains(event.target)) clear();
  });
  update();
  return { update, launch, walk, land, reset, clearInput: clear, dispose() {
    events.abort(); reset(); camera.dispose(); audio.dispose();
    if (audioScene?.droneAudio === audio) delete audioScene.droneAudio;
    root.remove();
  } };
}
