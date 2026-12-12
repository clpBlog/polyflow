import { CampusScene } from "./src/campus/campusScene.js";
import { STOPS, buildingName, buildingTag, campusLighting, frame, indexBuildings } from "./src/campus/campusModel.js";
import { createDroneControls } from "./src/campus/campusDroneControls.js";
import { createCampusLandscape } from "./src/campus/campusLandscape.js";

const byId = id => document.getElementById(id);
const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
// Pixel-ratio caps. "high" matches the workspace hero and is everyone's default; a visitor whose
// phone runs hot can step down, and that choice is remembered on the device.
const RATIOS = { eco: 1, standard: 1.5, high: 2 };
const QUALITY_KEY = "hunghom-campus-quality";
const WALK_START = "点击开始";
const LAWN_INTRO = `滑动环顾草坪，选择「${WALK_START}」出发。`;
const DEG = Math.PI / 180;

// Fit the visible elevations of each volume to the available screen. A tower's
// height constrains its vertical framing even when the phone is held upright.
function landmarkDistance(buildings, target, view, size, layout) {
  const { yaw, pitch, fov } = view;
  const sinY = Math.sin(yaw), cosY = Math.cos(yaw), sinP = Math.sin(pitch), cosP = Math.cos(pitch);
  const halfFov = Math.tan(fov * DEG / 2);
  const horizontal = halfFov * size.width / size.height * layout.fillH * 0.88;
  const vertical = halfFov * layout.fillV * 0.82;
  let distance = 70;
  for (const b of buildings) {
    const scale = b.height / Math.max(...b.volumes.map(v => v.h));
    for (const v of b.volumes) {
      const ring = v.r[0];
      for (let i = 0; i < ring.length; i += 2) {
        const x = ring[i] - target.x, z = ring[i + 1] - target.z;
        const across = x * cosY - z * sinY, along = x * sinY + z * cosY;
        for (const height of [v.b, v.h]) {
          const y = height * scale - view.target.y;
          const up = y * cosP - along * sinP, depth = y * sinP + along * cosP;
          distance = Math.max(distance, depth + Math.abs(across) / horizontal, depth + Math.abs(up) / vertical);
        }
      }
    }
  }
  return distance;
}

function savedQuality() {
  try {
    const value = localStorage.getItem(QUALITY_KEY);
    return Object.prototype.hasOwnProperty.call(RATIOS, value) ? value : "high";
  } catch { return "high"; }
}

// The handle follows the finger, while the content scrolls normally.
function bindPullDown(game, panel, head, dismiss) {
  let start;
  head.addEventListener("pointerdown", event => {
    if (game.dataset.layout !== "portrait" || !event.isPrimary || event.button || event.target.closest("button")) return;
    head.setPointerCapture(event.pointerId);
    start = event.clientY;
    panel.style.transition = "none";
  });
  head.addEventListener("pointermove", event => {
    if (start !== undefined && head.hasPointerCapture(event.pointerId)) {
      panel.style.translate = `0 ${Math.max(0, event.clientY - start)}px`;
    }
  });
  function finish(event) {
    if (start === undefined || !event.isPrimary) return;
    const distance = event.clientY - start;
    start = undefined;
    panel.style.transition = panel.style.translate = "";
    if (event.type === "pointerup" && distance > 60) {
      panel.style.setProperty("--sheet-offset", "0 100%");
      dismiss();
    }
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) head.addEventListener(type, finish);
}

// Keep the guide inside the game so it follows the simulated rotation on locked phones.
function bindTour(game, onChoose, clearInput) {
  const trigger = byId("tour-button"), panel = byId("tour-panel"), backdrop = byId("tour-backdrop");
  const list = byId("stops"), close = byId("tour-close"), head = panel.querySelector(".tour-head");
  const background = game.querySelectorAll("#stage, .hud-top, .field-guide, .credits");
  const cards = STOPS.map((stop, number) => {
    const card = byId("tour-card").content.firstElementChild.cloneNode(true);
    const [name, department] = stop.zh.split(" · ");
    card.dataset.stop = stop.id;
    card.querySelector(".tour-number").textContent = String(number).padStart(2, "0");
    const label = card.querySelector(".tour-label");
    label.textContent = name;
    if (department) {
      const subtitle = document.createElement("small");
      subtitle.textContent = department;
      label.append(subtitle);
    }
    card.addEventListener("click", () => {
      show(false);
      onChoose(stop);
    });
    list.append(card);
    return card;
  });
  let current = null;

  function reveal(card) {
    card.focus({ preventScroll: true });
    const top = card.offsetTop, bottom = top + card.offsetHeight;
    if (top < list.scrollTop + 4) list.scrollTop = top - 4;
    else if (bottom > list.scrollTop + list.clientHeight - 4) list.scrollTop = bottom - list.clientHeight + 4;
  }

  function show(open) {
    panel.hidden = backdrop.hidden = panel.inert = !open;
    trigger.setAttribute("aria-expanded", String(open));
    for (const element of background) element.inert = open;
    if (open) {
      panel.style.removeProperty("--sheet-offset");
      clearInput();
      reveal(current || cards[0]);
    } else trigger.focus({ preventScroll: true });
  }

  trigger.addEventListener("click", () => show(true));
  close.addEventListener("click", () => show(false));
  backdrop.addEventListener("click", () => show(false));
  panel.addEventListener("keydown", event => {
    const index = cards.indexOf(event.target);
    if (event.key === "Escape") {
      event.preventDefault();
      show(false);
      return;
    }
    if (event.key === "Tab") {
      if (event.shiftKey && event.target === close) { event.preventDefault(); reveal(cards.at(-1)); }
      else if (!event.shiftKey && index === cards.length - 1) { event.preventDefault(); close.focus(); }
      return;
    }
    // The panorama spans both columns above the pairs of landmarks.
    const target = {
      Home: 0, End: cards.length - 1,
      ArrowLeft: index - 1, ArrowRight: index + 1,
      ArrowUp: index - 2, ArrowDown: index <= 0 ? 1 : index + 2
    }[event.key];
    if (typeof target === "number") {
      event.preventDefault();
      reveal(cards[Math.max(0, Math.min(target, cards.length - 1))]);
    }
  });

  bindPullDown(game, panel, head, () => show(false));
  return stop => {
    current?.removeAttribute("aria-current");
    current = stop ? cards[STOPS.indexOf(stop)] : null;
    current?.setAttribute("aria-current", "location");
  };
}

export async function prepareGame(report, audio) {
  const response = await fetch(new URL("./assets/polyu-campus.json", import.meta.url), { cache: "force-cache" });
  if (!response.ok) throw new Error("Campus model unavailable");
  const model = await response.json();
  const index = indexBuildings(model);
  const game = byId("game"), stage = byId("stage"), canvas = byId("campus"), settings = byId("settings");
  const header = game.querySelector(".hud-top"), actions = game.querySelector(".hud-actions");
  const place = byId("place"), rotate = byId("rotate");
  const field = name => settings.elements[name];
  const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
  const phone = Math.min(innerWidth, innerHeight) <= 700 &&
    (navigator.maxTouchPoints > 0 || matchMedia("(pointer: coarse)").matches);
  const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  let scene, controls, landscape, markStop, started = false, lawn = false, toastTimer, stopIndex = 0;
  let turned = false, suggestedLandscape = false;
  let focusFrame = null, focusBuildings = [];
  let airTour, loadingAir, selection = 0, lastHeading;
  const compass = byId("compass").querySelector("span");
  const aircraft = byId("aircraft"), airPath = byId("air-path"), airHud = byId("air-hud");
  const airButton = byId("air-tour"), takeoff = byId("takeoff");

  function note(message, duration = 4500) {
    clearTimeout(toastTimer);
    byId("toast").textContent = message;
    byId("toast").hidden = false;
    toastTimer = setTimeout(() => { byId("toast").hidden = true; }, duration);
  }

  // Layout follows the game's own box rather than the window, so a rotated portrait phone
  // gets the same landscape HUD as one that is really held sideways.
  function measureLayout() {
    const width = stage.clientWidth, height = stage.clientHeight;
    const layout = height < 560 && width > height ? "landscape" : width < 700 ? "portrait" : "desktop";
    if (game.dataset.layout !== layout) game.dataset.layout = layout;
    // The shared drone overlay reads this class for its compact touch labels and capture tray.
    stage.classList.toggle("campus-landscape-active", layout === "landscape");
    game.style.setProperty("--actions-w", `${actions.offsetWidth}px`);
  }

  // Layout offsets stay in game coordinates even on a portrait-locked, rotated phone.
  function offsetInGame(element, axis) {
    let offset = 0;
    for (let el = element; el && el !== game; el = el.offsetParent) offset += el[axis];
    return offset;
  }

  function frameCampus() {
    const width = stage.clientWidth, height = stage.clientHeight;
    if (!scene || lawn || !width || !height) return;
    const top = offsetInGame(header, "offsetTop") + header.offsetHeight;
    if (game.dataset.section === "air") { airTour.frameRoute(true); return; }
    const bottom = offsetInGame(place, "offsetTop");
    const band = Math.max(height * .3, bottom - top);
    scene.setLayout({ cx: .5, cy: (top + band / 2) / height,
      fillV: Math.min(.96, band / height), fillH: .94, focus: 1 });
  }

  function resize() {
    if (!scene) return;
    const width = stage.clientWidth, height = stage.clientHeight;
    const view = scene.tween?.to || scene.view;
    const refit = !lawn && focusFrame && !focusFrame.close && scene.size &&
      (width !== scene.size.width || height !== scene.size.height);
    const zoom = refit ? view.dist / landmarkDistance(focusBuildings, focusFrame, view, scene.size, scene.layout) : 1;
    measureLayout();
    const quality = field("quality").value || "high";
    game.dataset.quality = quality;
    scene.renderer.shadowMap.enabled = quality !== "eco";
    scene.renderer.shadowMap.needsUpdate = true;
    scene.resize(width, height, Math.min(devicePixelRatio || 1, RATIOS[quality]));
    frameCampus();
    if (refit) scene.focus(focusFrame, { instant: true, yaw: view.yaw / DEG, pitch: view.pitch / DEG,
      dist: Math.max(70, Math.min(scene.limits.max, zoom * landmarkDistance(focusBuildings, focusFrame, view, scene.size, scene.layout))),
      lift: view.target.y, fov: view.fov });
  }

  let clock;
  function atmosphere() {
    clearTimeout(clock);
    const season = field("season").value;
    const snow = settings.querySelector('input[name="weather"][value="snow"]');
    snow.disabled = season !== "winter";
    if (snow.disabled && field("weather").value === "snow") field("weather").value = "clear";
    const mode = field("time").value;
    const now = new Date();
    scene.setAtmosphere({ season, weather: field("weather").value, ...campusLighting(season, mode, now) });
    if (mode === "auto" && !document.hidden) clock = setTimeout(atmosphere, 60_000 - now.getTime() % 60_000);
    game.dataset.night = String(scene.night);
    game.dataset.weather = scene.weather;
    const weatherNames = scene.night
      ? { clear: "晴夜", rain: "雨夜", snow: "雪夜" }
      : { clear: "晴日", rain: "落雨", snow: "落雪" };
    byId("weather-label").textContent = weatherNames[scene.weather] || weatherNames.clear;
  }

  function showSettings(open) {
    if (open) settings.style.removeProperty("--sheet-offset");
    settings.hidden = !open;
    settings.inert = !open;
    byId("settings-backdrop").hidden = !open;
    byId("settings-button").setAttribute("aria-expanded", String(open));
    stage.toggleAttribute("data-environment-open", open);
    for (const element of [stage, header, place.parentElement, airHud, byId("air-board"), byId("close-pet"), game.querySelector(".credits")]) {
      element.inert = open;
    }
    if (open) {
      controls.clearInput();
      settings.scrollTop = 0;
      settings.focus({ preventScroll: true });
    } else {
      // Walking and drone controls only handle keys while the scene has focus.
      const exploring = game.dataset.mode === "walk" || game.dataset.mode === "flight";
      (exploring ? canvas : byId("settings-button")).focus({ preventScroll: true });
    }
  }

  function leaveGround() {
    scene.closePetFocus();
    controls?.reset();
    scene.exitLawnView();
    lawn = false;
    game.dataset.lawn = "false";
    game.dataset.mode = "overview";
  }

  function showSection(section) {
    selection++;
    game.dataset.section = section;
    byId("overview").setAttribute("aria-pressed", String(section === "overview"));
    byId("lawn").setAttribute("aria-pressed", String(section === "lawn"));
    const air = section === "air";
    airButton.setAttribute("aria-pressed", String(air));
    aircraft.hidden = takeoff.hidden = !air;
    byId("tour-button").hidden = air;
    airPath.toggleAttribute("hidden", !air);
  }

  function loadAircraft() {
    if (!loadingAir) {
      loadingAir = import("./helicopter.js").then(({createAirTour}) => {
        airTour = createAirTour(scene, audio, {
          controls, note,
          boarding() {
            byId("toast").hidden = true;
            controls.reset();
            showSection("helicopter");
            game.dataset.mode = "helicopter";
          },
          disembarked() {
            showSection("lawn");
            controls.walk();
          }
        });
        scene.disposables.push(airTour);
        scene.requestRender();
        return airTour;
      }).catch(error => {
        loadingAir = null;
        throw error;
      });
    }
    return loadingAir;
  }

  async function showAirTour() {
    const token = ++selection;
    airButton.setAttribute("aria-busy", "true");
    try {
      await loadAircraft();
      if (selection !== token) return;
      leaveGround();
      byId("toast").hidden = true;
      showSection("air");
      byId("place-kicker").textContent = "空中漫游　/　03";
      airTour.showTitle(byId("place-title"));
      byId("place-note").textContent = "校园草坪　→　唯港荟";
      markStop(null);
      focusFrame = null;
      scene.select([], null);
      scene.setInteraction({ zoom: true, autoRotate: false });
      airTour.frameRoute();
    } catch (error) {
      console.error(error);
      note("直升机暂时没准备好，请再试一次。");
    } finally { airButton.removeAttribute("aria-busy"); }
  }

  function onFrame() {
    controls?.update();
    airTour?.groundFrame();
    if (game.dataset.mode !== "overview") return;
    const heading = Math.round(-scene.view.yaw / DEG / 45);
    if (heading !== lastHeading) {
      compass.textContent = ["N","NE","E","SE","S","SW","W","NW"][(heading % 8 + 8) % 8];
      lastHeading = heading;
    }
    if (game.dataset.section === "air") airTour.drawRoute();
  }

  function focus(stop = STOPS[0], picked = null) {
    const previousTitle = byId("place-title").textContent;
    const fromLawn = lawn;
    leaveGround();
    if (fromLawn && byId("toast").textContent === LAWN_INTRO) byId("toast").hidden = true;
    stopIndex = Math.max(0, STOPS.indexOf(stop));
    const ids = picked ? [picked] : stop.ids;
    focusBuildings = ids.map(id => index.get(id)).filter(Boolean);
    focusFrame = frame(ids, index);
    const building = ids.length === 1 ? focusBuildings[0] : null;
    const [name, department] = (buildingName(building, false) || stop.zh).split(" · ");
    const detail = buildingTag(building, false, name);
    const stopNumber = stopIndex ? `地标 ${stopIndex} / ${STOPS.length - 1}` : "";
    const overview = !ids.length;
    const individualPick = picked && (stop.ids.length !== 1 || stop.ids[0] !== picked);
    showSection(overview ? "overview" : "landmarks");
    byId("place-kicker").textContent = [stopNumber, detail].filter(Boolean).join(" · ") || (overview ? "香港理工大学　/　01" : "校园地标");
    byId("place-title").textContent = name;
    byId("place-note").textContent = overview ? "拖动环顾红磡，轻点楼宇细看。" :
      department || building?.note?.[0] || (individualPick ? building?.en : stop.note[0]) || "";
    markStop(individualPick ? null : stop);
    if (started && (name !== previousTitle || fromLawn) && !motionPreference.matches) {
      for (const line of place.querySelectorAll(".place-text > *")) {
        for (const animation of line.getAnimations()) animation.cancel();
        line.animate([
          { opacity: 0, transform: "translateY(6px)" },
          { opacity: 1, transform: "translateY(0)" }
        ], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" });
      }
    }
    frameCampus();
    const [yaw, pitch, presetDistance, lift, fov] = building?.view || stop.view || [];
    const view = { yaw: yaw === undefined ? scene.view.yaw : yaw * DEG, pitch: (pitch ?? 24) * DEG,
      fov: fov ?? 30, target: { y: lift ?? (focusFrame?.height || 0) * 0.45 } };
    const dist = focusFrame && !focusFrame.close
      ? landmarkDistance(focusBuildings, focusFrame, view, scene.size, scene.layout) : presetDistance;
    scene.select(ids, focusFrame);
    scene.focus(focusFrame, { instant: !started, yaw, pitch, dist, lift, fov });
    scene.setInteraction({ zoom: true, autoRotate: !ids.length && !motionPreference.matches, reduced: motionPreference.matches });
    controls?.update();
  }

  function step(delta) {
    focus(STOPS[(stopIndex + delta + STOPS.length) % STOPS.length]);
  }

  function enterLawn() {
    scene.closePetFocus();
    controls.reset();
    if (!scene.enterLawnView()) return note("草坪视角暂不可用，请返回全景后重试。");
    lawn = true;
    game.dataset.lawn = "true";
    game.dataset.mode = "lawn";
    showSection("lawn");
    markStop(null);
    controls.update();
    if (!airTour) loadAircraft().catch(error => console.warn("草坪直升机暂时无法载入", error));
    note(LAWN_INTRO, 4000);
    return true;
  }

  function modeChanged(mode) {
    if (mode) selection++;
    game.dataset.mode = mode || (lawn ? "lawn" : "overview");
    // The lawn tips are stale once the visitor is walking or flying.
    if (mode && byId("toast").textContent === LAWN_INTRO) byId("toast").hidden = true;
    if (mode && phone && !turned && !suggestedLandscape && game.dataset.layout === "portrait") {
      suggestedLandscape = true;
      note("点右上角横屏键，视野更宽。", 3200);
    }
  }

  field("season").value = "spring";
  field("quality").value = savedQuality();
  report(90, "正在种树、点亮窗户…");
  await paint();
  try {
    scene = new CampusScene(canvas, model, index, {
      deferToys: true,
      clearSky: { skyTop: "#237bce", skyHorizon: "#84c2ef", skyGround: "#81aaca" },
      onToyError: slot => {
        if ((slot === "christmas") !== (scene.season === "winter")) return;
        const subject = slot === "pets" ? "小动物" : "圣诞彩蛋";
        note(`${subject}暂时没加载好，可以继续逛，稍后点底部的「漫步」重试。`);
      },
      onFrame,
      petBlocked: (x,z) => airTour?.occupies(x,z),
      onLawnTap: point => airTour?.tap(point),
      onPick: id => {
        if (id === "campus-drone") { controls?.launch(); return; }
        if (id && index.has(id) && !lawn) focus(STOPS.find(stop => stop.ids.includes(id)) || STOPS[0], id);
      },
      onHover: id => scene?.setHover(id),
      onNote: line => {
        const board = byId("air-board");
        if (!scene?.helicopterView && !scene?.walkView?.guide && (board.hidden || board.dataset.state !== "near"))
          note(`${line.icon || ""} ${line.zh}`);
      },
      onPetFocus: pet => {
        byId("close-pet").hidden = !pet;
        game.dataset.pet = String(Boolean(pet));
        if (pet) note(`认识一下${pet.zh}：${phone ? "用手指来回抚摸它" : "拖动抚摸，或按空格键互动"}。`);
      }
    });
    scene.setActive(false);
    controls = createDroneControls(stage, { audio, walkStartLabel: WALK_START, getScene: () => scene,
      isLawn: () => lawn && !scene.helicopterView, onModeChange: modeChanged });
    markStop = bindTour(game, focus, controls.clearInput);
    game.hidden = false;
    atmosphere();
    resize();
    // The same place ID as the workspace can open a landmark for comparison.
    const initialPlace = new URLSearchParams(window.location.search).get("place");
    focus(STOPS.find(stop => stop.id === initialPlace));
    report(96, "正在绘制第一眼风景…");
    await paint();
    scene.render();
    await paint();
  } catch (error) {
    controls?.dispose();
    scene?.dispose();
    game.hidden = true;
    throw error;
  }

  byId("overview").addEventListener("click", () => focus());
  byId("lawn").addEventListener("click", enterLawn);
  byId("free-drone").addEventListener("click", () => { if (enterLawn()) controls.launch(); });
  airButton.addEventListener("click", showAirTour);
  takeoff.addEventListener("click", () => {
    if (airTour && enterLawn()) airTour.approach();
  });
  window.addEventListener("keydown", event => {
    if (!airTour || !settings.hidden || !byId("tour-panel").hidden || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape" && scene.helicopterView) airTour.exit();
    if (event.code === "KeyF" && airTour.interact()) event.preventDefault();
  });
  byId("prev-stop").addEventListener("click", () => step(-1));
  byId("next-stop").addEventListener("click", () => step(1));
  byId("close-pet").addEventListener("click", () => scene.closePetFocus());

  byId("settings-button").addEventListener("click", () => showSettings(settings.hidden));
  bindPullDown(game, settings, settings.querySelector(".sheet-head"), () => showSettings(false));
  byId("settings-close").addEventListener("click", () => showSettings(false));
  byId("settings-backdrop").addEventListener("click", () => showSettings(false));
  settings.addEventListener("submit", event => event.preventDefault());
  settings.addEventListener("keydown", event => {
    event.stopPropagation();
    if (event.key === "Escape") showSettings(false);
    if (event.key === "Tab") {
      const first = byId("settings-close"), last = settings.querySelector("a");
      if (event.shiftKey && (event.target === settings || event.target === first)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && event.target === last) { event.preventDefault(); first.focus(); }
    }
  });
  settings.addEventListener("change", event => {
    if (event.target.name !== "quality") { atmosphere(); return; }
    try { localStorage.setItem(QUALITY_KEY, event.target.value); } catch { /* Private browsing may refuse storage. */ }
    resize();
  });

  // Phones: one button keeps the game sideways. Android goes fullscreen and locks the screen;
  // iPhone (and any phone that refuses) turns the game itself while the phone stays upright.
  landscape = createCampusLandscape(window, document, ({ active, rotated }) => {
    turned = active;
    game.classList.toggle("campus-landscape-rotated", rotated);
    rotate.setAttribute("aria-pressed", String(active));
    rotate.setAttribute("aria-label", active ? "退出横屏" : "横屏游玩");
    rotate.title = active ? "退出横屏" : "横屏游玩";
    controls.clearInput();
  });
  rotate.hidden = !phone;
  rotate.addEventListener("click", () => {
    if (turned) landscape.exit();
    else landscape.enter();
  });

  const fullscreen = byId("fullscreen");
  fullscreen.hidden = phone || !(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  fullscreen.addEventListener("click", async () => {
    const root = document.documentElement;
    try {
      if (fullscreenElement()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else await (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
    } catch { note("暂时无法全屏。"); }
  });
  for (const type of ["fullscreenchange", "webkitfullscreenchange"]) {
    document.addEventListener(type, () => fullscreen.setAttribute("aria-pressed", String(Boolean(fullscreenElement()))));
  }

  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    scene.setActive(false);
    note("图形连接暂时中断，正在等待恢复…");
  });
  canvas.addEventListener("webglcontextrestored", () => {
    scene.setActive(started && !document.hidden);
    resize();
    note("图形连接已恢复。若画面异常，请刷新页面。");
  });
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  document.addEventListener("visibilitychange", () => {
    scene.setActive(started && !document.hidden);
    if (document.hidden) clearTimeout(clock);
    else atmosphere();
  });
  addEventListener("pagehide", () => { clearTimeout(clock); controls.clearInput(); scene.setActive(false); });
  addEventListener("pageshow", event => {
    if (event.persisted && !document.hidden) atmosphere();
    scene.setActive(started && !document.hidden);
  });
  return {
    phone,
    // Called from the welcome button's click; { landscape: true } turns a phone sideways first,
    // while the click still counts as a user gesture for fullscreen and orientation lock.
    start({ landscape: sideways = false } = {}) {
      if (sideways && phone && !turned) landscape.enter();
      started = true;
      game.classList.add("is-entering");
      setTimeout(() => game.classList.remove("is-entering"), 1000);
      scene.setActive(!document.hidden);
      resize();
      canvas.focus({ preventScroll: true });
    }
  };
}
