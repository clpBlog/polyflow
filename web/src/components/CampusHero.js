// Interactive 3D PolyU campus: compact hero banner on HomeView (with optional user-controlled
// floating check-in pins), or full-stage interactive 3D workspace on CampusView with photo
// check-in composer, memory gallery, walk/drone check-in pins, and enlarged stacked card-draw viewer.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import Icon from "./Icon.js";
import CampusEnvironment from "./CampusEnvironment.js";
import { agendaEvents, go as goRoute, state } from "../store.js";
import { personalSchedule } from "../personalSchedule.js";
import { reducedMotion } from "../motion.js";
import { addDays, dayKey, fmt } from "../utils.js";
import { SEASONS, WEATHER, campusSeason, campusTimeMode, campusWeatherNow, cycleCampusTimeMode, setCampusSeason, toggleCampusWeather } from "../campus/campusState.js";
import { CAMPUS_URL, STOPS, blockIds, buildingName, buildingTag, campusLighting, frame, indexBuildings, nextCampusClass, parseRoom } from "../campus/campusModel.js";
import { createDroneControls } from "../campus/campusDroneControls.js";
import { createCampusLandscape } from "../campus/campusLandscape.js";
import { campusPointerPoint } from "../campus/campusViewport.js";
import {
  CHECKIN_MOODS,
  allCampusCheckins,
  checkinBusy,
  compressImageFile,
  groupCheckinSpots,
  homeCampusCheckins,
  isCheckinOnHome,
  loadCampusCheckins,
  removeCampusCheckin,
  setCheckinOnHome,
  setShowCheckinsInCampus,
  showCheckinsInCampus,
  showCheckinsOnHome,
  submitCampusCheckin,
  toggleShowCheckinsOnHome
} from "../campus/campusCheckins.js";

const LAWN_ID = "university-square-lawn";
const LAWN_ROUTE = "tower-lawn";
const WALK_ROUTE = "walk";
const LANDMARKS = { V: ["V 创新楼", "V Innovation Tower"], M: ["M 李嘉诚楼", "M Li Ka Shing Tower"], L: ["L 图书馆", "L Library"],
  Y: ["Y 李兆基楼", "Y Lee Shau Kee"], Z: ["Z 座", "Block Z"], "gate-A": ["理大正门", "Main entrance"], "gate-P": ["红磡站天桥入口", "Hung Hom footbridge"] };

// In CSS pixels, each pin extends up from its projected point. Reserve the
// next-class button and entrances before fanning photos out across the map.
const PIN_PRIORITY = { next: 0, lawn: 1, gate: 2, photo: 4, focus: 5, landmark: 6, ref: 7 };
const priority = pin => pin.active ? 3 : PIN_PRIORITY[pin.kind];
export function arrangeCampusPins(pins, rightLimit, compact) {
  const placed = [];
  for (const pin of pins.sort((a, b) => priority(a) - priority(b))) {
    if (!pin.shown) continue;
    if ((pin.kind === "focus" || pin.kind === "landmark") && placed.some(other =>
      other.kind === "photo" && other.id === pin.id && other.label === pin.label)) {
      pin.shown = false;
      continue;
    }
    const photo = pin.kind === "photo";
    const offsets = photo && !compact ? [0, -68, 68, -96, 96, -124, 124] : [0];
    const offset = offsets.find(dx => {
      const x = pin.x + dx;
      if (photo && (x < pin.width / 2 || x > rightLimit - pin.width / 2)) return false;
      return !placed.some(other => Math.abs(other.x - x) < (pin.width + other.width) / 2 + 4
        && pin.y > other.y - other.height - 3 && other.y > pin.y - pin.height - 3);
    });
    if (offset === undefined) pin.shown = false;
    else {
      pin.x += offset;
      placed.push(pin);
    }
  }
}

// The standalone game is an optional static export on the private server.
const CampusGameLink = {
  props: { english: Boolean },
  emits: ["launch"],
  setup() {
    const href = ref("");
    const { deployment, desktop } = document.documentElement.dataset;
    if (deployment === "private" && desktop !== "true") {
      const url = "./campus-game/index.html";
      const controller = new AbortController();
      onMounted(async () => {
        try {
          const response = await fetch(url, { mode: "same-origin", redirect: "error", signal: controller.signal });
          if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) return;
          // An older deployment may return the workspace shell for an unknown path.
          const page = await response.text();
          if (page.includes('id="game"') && page.includes('/loader.js"')) href.value = url;
        } catch { /* Keep the existing tour available when the game is absent or offline. */ }
      });
      onBeforeUnmount(() => controller.abort());
    }
    return { href };
  },
  template: /* html */ `
    <a v-if="href" :href="href" class="campus-link" aria-haspopup="dialog"
      @click.exact.stop.prevent="$emit('launch', href)" :aria-label="english ? 'Hung Hom Tour' : '红磡漫游'"
      style="margin:0 0 0 auto;display:inline-flex;align-items:center;gap:4px;white-space:nowrap;padding:4px 9px;min-height:26px;border-radius:99px;background:#941b37;color:white;font-size:11px;text-decoration:none">
      {{ english ? 'Hung Hom Tour' : '红磡漫游' }} <span aria-hidden="true">▶</span>
    </a>
  `
};

export default {
  name: "CampusHero",
  components: { Icon, CampusEnvironment, CampusGameLink },
  props: {
    night: Boolean,
    workspace: Boolean,
    mode: { type: String, default: "tour" },
    focusCheckinId: { type: String, default: "" }
  },
  setup(props) {
    const stage = ref(null), canvas = ref(null), expandButton = ref(null), closeButton = ref(null), fileInput = ref(null);
    const status = ref("loading");
    const expanded = ref(false);
    const landscapeActive = ref(false), landscapeRotated = ref(false), landscapeButton = ref(null);
    let landscape, inertApp, previousScroll;
    const lawnMode = ref(false), lawnPin = ref(null), leaveLawnButton = ref(null), lawnCardButton = ref(null);
    const exploreMode = ref(null);
    const environmentOpen = ref(false);
    const petResident = shallowRef(null), nearbyPet = shallowRef(null), coatClose = ref(false);
    let droneControls;
    let enteredFromCard = false;
    const stopIndex = ref(0);
    const picked = ref(null);
    const hover = reactive({ id: null, x: 0, y: 0, active: false });
    const index = shallowRef(null);
    const pinElements = new Map();
    const photoElements = new Map();
    const seasonNote = ref(null);
    // Lines from the lawn cats and dogs and the winter easter eggs, and the gift-hunt tally.
    const toyNote = ref(null), festive = reactive({ active: false, found: 0, total: 0 });
    let toyNoteTimer = 0, toyNoteId = 0;
    function showToyNote(line) {
      clearTimeout(toyNoteTimer);
      toyNote.value = { ...line, id: ++toyNoteId };
      toyNoteTimer = setTimeout(() => { toyNote.value = null; }, 3600);
    }
    const roomQuery = ref("");
    const roomFeedback = ref("");
    let noteTimer = 0, outgoingTimer = 0;
    const english = computed(() => state.preferences.language === "en");
    let scene = null, currentFrame = null, visible = true, observer, resizer, clock, unmounted = false, lastSize = "";

    const fullStage = computed(() => props.workspace || expanded.value);
    const groundRoute = computed(() => {
      const view = state.routeParams?.view;
      return props.workspace && props.mode === "tour" && (view === LAWN_ROUTE || view === WALK_ROUTE) ? view : null;
    });
    const showPhotos = computed(() => props.workspace ? showCheckinsInCampus.value : showCheckinsOnHome.value);
    const displayedCheckins = computed(() => {
      if (!showPhotos.value) return [];
      return props.workspace ? allCampusCheckins.value : homeCampusCheckins.value;
    });
    const displayedClusters = computed(() => groupCheckinSpots(displayedCheckins.value));
    const allClusters = computed(() => groupCheckinSpots(allCampusCheckins.value));

    // Campus Photo Check-in state
    const checkinOpen = computed(() => props.workspace && showCheckinsInCampus.value && props.mode === "checkin");
    const routeCheckin = computed(() => checkinOpen.value && props.focusCheckinId
      ? allCampusCheckins.value.find(item => item.id === props.focusCheckinId) : null);
    const activeCheckin = ref(null);
    const checkinError = ref("");
    const autoNamedSpot = ref(true);
    const checkinDraft = reactive({
      buildingId: "",
      placeName: "",
      x: 26.7,
      y: 12,
      z: 37.1,
      mood: "scenery",
      caption: "",
      takenAt: dayKey(),
      previewUrl: "",
      showOnHome: false
    });

    // Enlarged Polaroid Lightbox & Multi-Photo Stacked Card-Draw ("抽卡") Deck state
    const deckAnchorId = ref("");
    const deckIndex = ref(0);
    const deckDir = ref("open");
    const deckSeq = ref(0);
    const outgoingCard = ref(null);
    const deckDrag = reactive({ active: false, pointerId: -1, startX: 0, dx: 0 });

    const deckSourceClusters = computed(() => (props.workspace ? allClusters.value : displayedClusters.value));
    const activeDeckCluster = computed(() => {
      if (!deckAnchorId.value) return null;
      return deckSourceClusters.value.find((g) => g.id === deckAnchorId.value || g.items.some((i) => i.id === deckAnchorId.value)) || null;
    });
    const deckItems = computed(() => activeDeckCluster.value?.items || []);
    const deckOpen = computed(() => deckItems.value.length > 0);
    const deckActiveItem = computed(() => {
      const list = deckItems.value;
      if (!list.length) return null;
      const idx = ((deckIndex.value % list.length) + list.length) % list.length;
      return list[idx];
    });
    const deckBack1 = computed(() => {
      const list = deckItems.value;
      if (list.length < 2) return null;
      const idx = (((deckIndex.value + 1) % list.length) + list.length) % list.length;
      return list[idx];
    });
    const deckBack2 = computed(() => {
      const list = deckItems.value;
      if (list.length < 3) return null;
      const idx = (((deckIndex.value + 2) % list.length) + list.length) % list.length;
      return list[idx];
    });
    const deckDisplayIndex = computed(() => {
      const len = deckItems.value.length;
      return len ? (((deckIndex.value % len) + len) % len) + 1 : 0;
    });

    function spotCount(item) {
      if (!item) return 1;
      const found = allClusters.value.find((g) => g.items.some((x) => x.id === item.id));
      return found ? found.items.length : 1;
    }

    function openCheckinDeck(itemOrCluster) {
      if (!itemOrCluster) return;
      const targetItem = itemOrCluster.lead || itemOrCluster;
      const cluster = deckSourceClusters.value.find((g) => g.items.some((i) => i.id === targetItem.id))
        || allClusters.value.find((g) => g.items.some((i) => i.id === targetItem.id));
      clearTimeout(outgoingTimer);
      outgoingCard.value = null;
      deckDrag.active = false;
      deckDrag.dx = 0;
      deckAnchorId.value = cluster ? cluster.id : targetItem.id;
      const idx = cluster ? Math.max(0, cluster.items.findIndex((i) => i.id === targetItem.id)) : 0;
      deckIndex.value = idx;
      deckDir.value = "open";
      deckSeq.value++;
      activeCheckin.value = targetItem;
    }

    function closeCheckinDeck() {
      clearTimeout(outgoingTimer);
      outgoingCard.value = null;
      deckDrag.active = false;
      deckDrag.dx = 0;
      deckAnchorId.value = "";
    }

    function drawCard(delta = 1) {
      const list = deckItems.value;
      if (list.length <= 1) return;
      const current = deckActiveItem.value;
      const dir = delta >= 0 ? "next" : "prev";
      clearTimeout(outgoingTimer);
      outgoingCard.value = current ? { item: current, dir, seq: deckSeq.value } : null;
      deckDir.value = dir;
      deckIndex.value = (((deckIndex.value + delta) % list.length) + list.length) % list.length;
      deckSeq.value++;
      if (deckActiveItem.value) activeCheckin.value = deckActiveItem.value;
      outgoingTimer = setTimeout(() => { outgoingCard.value = null; }, 440);
    }

    function jumpToDeckCard(targetIdx) {
      const list = deckItems.value;
      if (!list.length) return;
      const curIdx = ((deckIndex.value % list.length) + list.length) % list.length;
      if (targetIdx === curIdx) return;
      const current = deckActiveItem.value;
      const dir = targetIdx > curIdx ? "next" : "prev";
      clearTimeout(outgoingTimer);
      outgoingCard.value = current ? { item: current, dir, seq: deckSeq.value } : null;
      deckDir.value = dir;
      deckIndex.value = targetIdx;
      deckSeq.value++;
      if (deckActiveItem.value) activeCheckin.value = deckActiveItem.value;
      outgoingTimer = setTimeout(() => { outgoingCard.value = null; }, 440);
    }

    function onDeckPointerDown(event) {
      if (deckItems.value.length <= 1 || (event.pointerType === "mouse" && event.button !== 0)) return;
      if (event.target.closest?.("button, input, label, a")) return;
      deckDrag.active = true;
      deckDrag.pointerId = event.pointerId;
      deckDrag.startX = landscapeRotated.value ? campusPointerPoint(stage.value, event).x : event.clientX;
      deckDrag.dx = 0;
      event.currentTarget?.setPointerCapture?.(event.pointerId);
    }

    function onDeckPointerMove(event) {
      if (!deckDrag.active || event.pointerId !== deckDrag.pointerId) return;
      const x = landscapeRotated.value ? campusPointerPoint(stage.value, event).x : event.clientX;
      deckDrag.dx = Math.max(-160, Math.min(160, x - deckDrag.startX));
    }

    function onDeckPointerUp(event) {
      if (!deckDrag.active || event.pointerId !== deckDrag.pointerId) return;
      const dx = deckDrag.dx;
      deckDrag.active = false;
      deckDrag.dx = 0;
      if (Math.abs(dx) > 38) {
        drawCard(dx < 0 ? 1 : -1);
      } else if (Math.abs(dx) < 5 && event.type === "pointerup" && !event.target.closest?.("button, input, label, a")) {
        drawCard(1);
      }
    }

    function addPhotoAtSpot(item = deckActiveItem.value) {
      if (!item) return;
      closeCheckinDeck();
      if (!props.workspace) {
        goRoute("campus", { tab: "checkin", checkin: item.id });
        return;
      }
      if (!showCheckinsInCampus.value) setShowCheckinsInCampus(true);
      if (lawnMode.value || props.mode !== "checkin") {
        goRoute("campus", { tab: "checkin" });
      }
      nextTick(() => {
        checkinDraft.buildingId = item.buildingId || "";
        checkinDraft.placeName = item.placeName || "";
        checkinDraft.x = Number(item.x) || 0;
        checkinDraft.y = Number(item.y) || 1.5;
        checkinDraft.z = Number(item.z) || 0;
        autoNamedSpot.value = false;
        scene?.setSpot({ x: checkinDraft.x, y: checkinDraft.y, z: checkinDraft.z });
        fileInput.value?.click();
      });
    }

    function flyToDeckSpot(item = deckActiveItem.value) {
      if (!item) return;
      closeCheckinDeck();
      if (!props.workspace) {
        goRoute("campus", { tab: "checkin", checkin: item.id });
        return;
      }
      if (lawnMode.value) {
        goRoute("campus", { tab: "checkin", checkin: item.id });
        return;
      }
      focusCheckin(item, { openDeck: false });
    }

    const stop = computed(() => STOPS[stopIndex.value]);
    const focusIds = computed(() => (picked.value ? [picked.value] : stop.value.ids));
    const lawnCardLabel = computed(() => {
      const id = picked.value || stop.value.id;
      if (id === "M") return english.value ? "View from the lawn" : "草坪第一视角";
      if (id === "stair-A") return english.value ? "See Li Ka Shing Tower from the lawn" : "从草坪看李嘉诚楼";
      return "";
    });
    const campusEntries = computed(() => [
      ...agendaEvents.value,
      ...personalSchedule.value.filter((item) => !item.done).map((item) => ({
        date: item.date,
        time: item.start,
        end: item.end,
        title: item.title,
        note: item.note || "",
        done: item.done
      }))
    ]);
    const nextClass = computed(() => (index.value ? nextCampusClass(campusEntries.value, index.value) : null));
    const building = (id) => index.value?.get(id) || null;

    function moodMeta(moodId) {
      return CHECKIN_MOODS.find((m) => m.id === moodId) || CHECKIN_MOODS[0];
    }

    function when(event) {
      const today = dayKey(new Date());
      const day = event.date === today ? (english.value ? "Today" : "今天")
        : event.date === addDays(today, 1) ? (english.value ? "Tomorrow" : "明天")
          : fmt.weekday.format(new Date(event.date + "T12:00:00+08:00"));
      return event.time && event.time !== "全天" ? day + " " + event.time : day;
    }

    const card = computed(() => {
      const en = english.value;
      const lead = building(picked.value || (stop.value.ids.length === 1 ? stop.value.ids[0] : ""));
      const own = picked.value ? STOPS.find((s) => s.ids.length > 1 && s.ids.includes(picked.value)) : null;
      const title = picked.value ? buildingName(lead, en) : en ? stop.value.en : stop.value.zh;
      const tag = lead ? buildingTag(lead, en, title) : stop.value.tag || "";
      const refCode = lead?.ref && !lead.id.startsWith("core-") ? lead.ref : "";
      const note = picked.value
        ? (lead?.note ? lead.note[en ? 1 : 0] : refCode ? (en ? `Rooms here start with ${refCode}, e.g. ${refCode}301` : `这里的课室编号以 ${refCode} 开头，如 ${refCode}301`) : own ? own.note[en ? 1 : 0] : "")
        : stop.value.note[en ? 1 : 0];
      const next = nextClass.value;
      const here = next && next.ids.some((id) => focusIds.value.includes(id));
      const link = picked.value && lead?.link && building(lead.link.id) ? { id: lead.link.id, label: lead.link.label[en ? 1 : 0] } : null;
      return {
        title, tag, note, link,
        next: here ? (en ? "Your next class is here: " : "你的下节课在这里：") + `${next.event.title} · ${when(next.event)} · ${next.room.code}` : ""
      };
    });

    const pins = computed(() => {
      if (!index.value || status.value !== "ready") return [];
      const list = [], en = english.value;
      if (!picked.value && stop.value.id === "overview") {
        if (fullStage.value) {
          for (const [id, label] of Object.entries(LANDMARKS)) {
            if (index.value.has(id)) list.push({ key: "l-" + id, id, label: label[en ? 1 : 0], kind: id.startsWith("gate-") ? "gate" : "landmark" });
          }
        }
      } else if (!picked.value && stop.value.ids.length > 1) {
        for (const id of stop.value.ids) {
          const b = building(id);
          if (b?.ref && !id.startsWith("core-")) list.push({ key: "r-" + id, id, label: b.ref, kind: "ref" });
        }
      }
      const next = nextClass.value;
      if (focusIds.value.length === 1 && !next?.ids.includes(focusIds.value[0])) {
        const b = building(focusIds.value[0]);
        if (b) list.push({ key: "f-" + b.id, id: b.id, label: buildingName(b, en), kind: "focus" });
      }
      if (next) list.push({ key: "next", id: next.ids[0], label: (en ? "Next class " : "下节课 ") + next.room.code, kind: "next" });
      return list;
    });

    const hoverLabel = computed(() => {
      if (!hover.active) return "";
      if (checkinOpen.value) {
        const b = building(hover.id);
        return b
          ? (english.value ? `Click to check in at ${buildingName(b, true)}` : `点击选点打卡：${buildingName(b, false)}`)
          : (english.value ? "Click here to place photo pin" : "点击此处放置照片打卡点");
      }
      if (hover.id === LAWN_ID) return english.value ? "View Li Ka Shing Tower from the lawn" : "在草坪上看李嘉诚楼";
      const b = building(hover.id);
      const name = buildingName(b, english.value);
      return [name, buildingTag(b, english.value, name)].filter(Boolean).join(" · ");
    });

    const weatherOption = computed(() => WEATHER[campusSeason.value]?.find((option) => option.id === campusWeatherNow.value) || null);
    const timeLabel = computed(() => campusTimeMode.value === "day" ? "☀️ 白昼" : campusTimeMode.value === "night" ? "🌙 夜色"
      : props.night ? "◐ 自动·夜" : "◐ 自动·昼");

    function setPin(key, element) {
      if (element) pinElements.set(key, element);
      else pinElements.delete(key);
    }

    function setPhotoPin(id, element) {
      if (element) photoElements.set(id, element);
      else photoElements.delete(id);
    }

    function placePins(current) {
      const inFirstPerson = lawnMode.value;
      nearbyPet.value = inFirstPerson && !exploreMode.value && !petResident.value ? current.pets?.nearby?.() : null;
      if (inFirstPerson) droneControls?.update();
      const hunt = current.christmas?.status?.();
      if (hunt && (hunt.active !== festive.active || hunt.found !== festive.found || hunt.total !== festive.total)) Object.assign(festive, hunt);
      const { width = 0, height = 0 } = current.size || {};
      const phoneMap = landscapeActive.value && !inFirstPerson;
      const top = inFirstPerson || phoneMap ? 56 : (fullStage.value ? (width <= 820 ? 86 : 56) : (width <= 760 ? 16 : 50));
      const rightLimit = phoneMap ? width - Math.min(width * .38, 310) - 16 :
        (!inFirstPerson && fullStage.value && width > 820 ? width - 412 : width - 16);
      const bottomLimit = inFirstPerson ? height - 24 : phoneMap ? height - 52 : (fullStage.value && width <= 820 ? height * 0.5 : height - 14);
      // Collect sizes before writing transforms, including when the map itself
      // is rotated on a portrait phone. offsetWidth remains in local coordinates.
      const projected = [];
      if (!inFirstPerson) {
        if (lawnPin.value) {
          const anchor = current.anchor(LAWN_ID);
          const point = anchor && current.project(anchor.x, anchor.y, anchor.z);
          const shown = point?.visible && point.x > 54 && point.x < rightLimit - 54 && point.y > top + 24 && point.y < bottomLimit
            && current.isAnchorVisible(LAWN_ID);
          projected.push({ element: lawnPin.value, kind: "lawn", shown, x: point?.x, y: point?.y, width: 110, height: 32 });
        }
        for (const pin of pins.value) {
          const element = pinElements.get(pin.key);
          if (!element) continue;
          const anchor = current.anchor(pin.id);
          const point = anchor && current.project(anchor.x, anchor.y, anchor.z);
          const shown = point?.visible && point.x > 16 && point.x < rightLimit && point.y > top && point.y < bottomLimit;
          projected.push({ element, kind: pin.kind, id: pin.id, label: pin.label, shown, x: point?.x, y: point?.y,
            width: shown ? element.firstElementChild.offsetWidth : 0, height: 30 });
        }
      }
      const hideDistantOnCloseUp = Boolean(!inFirstPerson && currentFrame?.close && !checkinOpen.value);
      const eye = current.camera?.position;
      for (const cluster of displayedClusters.value) {
        const element = photoElements.get(cluster.id);
        if (!element) continue;
        const px = cluster.x, baseY = cluster.y, pz = cluster.z;
        let liftY = baseY + 8;
        if (inFirstPerson && eye) {
          const horiz = Math.hypot(px - eye.x, pz - eye.z);
          const groundY = Math.min(baseY + 3.4, eye.y + 1.85 + Math.min(11, horiz * 0.065));
          const aerialMix = Math.max(0, Math.min(1, (eye.y - 6) / 18));
          liftY = groundY * (1 - aerialMix) + (baseY + 8) * aerialMix;
        }
        const point = current.project(px, liftY, pz);
        const drawX = point?.x || 0, drawY = point?.y || 0;
        const inJoystickZone = inFirstPerson && point && drawY > height - 132 && (drawX < 132 || drawX > width - 132);
        const isClusterActive = Boolean(activeCheckin.value && cluster.items.some((i) => i.id === activeCheckin.value.id));
        const shown = !hideDistantOnCloseUp && !inJoystickZone
          && Boolean(point?.visible && drawX > 28 && drawX < rightLimit && drawY > top + 16 && drawY < bottomLimit)
          && ((!inFirstPerson && isClusterActive) || current.isPointVisible("chk-" + cluster.id, px, liftY, pz, cluster.buildingId));
        projected.push({ element, kind: "photo", id: cluster.buildingId, label: cluster.placeName, shown,
          active: isClusterActive, x: drawX, y: drawY, width: shown ? Math.max(60, element.lastElementChild.offsetWidth) : 0, height: 76 });
      }
      arrangeCampusPins(projected, rightLimit, !fullStage.value);
      for (const { element, kind, shown, x, y } of projected) {
        if (kind === "lawn") element.hidden = !shown;
        else {
          element.classList.toggle("off", !shown);
          element.toggleAttribute("inert", !shown);
        }
        if (shown) element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)` +
          (kind === "lawn" ? " translate(-50%, -100%)" : "");
      }
    }

    function atmosphere() {
      if (!scene) return;
      clearTimeout(clock);
      const season = campusSeason.value, mode = campusTimeMode.value, now = new Date();
      scene.setAtmosphere({ season, weather: campusWeatherNow.value, ...campusLighting(season, mode, now) });
      if (mode === "auto" && !document.hidden) clock = setTimeout(atmosphere, 60_000 - now.getTime() % 60_000);
    }

    function show(instant = false) {
      if (!scene || !index.value || lawnMode.value) return;
      currentFrame = focusIds.value.length ? frame(focusIds.value, index.value) : null;
      const [yaw, pitch, dist, lift, fov] = (!picked.value && stop.value.view) || (picked.value && building(picked.value)?.view) || [];
      scene.focus(currentFrame, { instant, yaw, pitch, dist, lift, fov });
      scene.select(focusIds.value, currentFrame);
      nextTick(() => scene?.render());
    }

    function go(delta) {
      picked.value = null;
      stopIndex.value = (stopIndex.value + delta + STOPS.length) % STOPS.length;
      show();
    }

    function goStop(i) {
      picked.value = null;
      stopIndex.value = i;
      show();
    }

    function searchRoom() {
      roomFeedback.value = "";
      if (!index.value) return;
      const q = roomQuery.value.trim();
      if (!q) return;
      const room = parseRoom(q);
      const ids = room ? blockIds(room.block, index.value) : (index.value.has(q.toUpperCase()) ? [q.toUpperCase()] : []);
      if (ids.length) {
        pick(ids[0]);
        roomFeedback.value = english.value ? `Located ${room ? room.code : ids[0]}` : `已定位至 ${room ? room.code : ids[0]} 所在教学楼`;
        return;
      }
      const lower = q.toLowerCase();
      for (const [id, b] of index.value) {
        if ((b.zh && b.zh.toLowerCase().includes(lower)) || (b.en && b.en.toLowerCase().includes(lower))) {
          pick(id);
          roomFeedback.value = english.value ? `Located ${b.en}` : `已定位：${b.zh || b.en}`;
          return;
        }
      }
      roomFeedback.value = english.value ? "No matching room or block (try PQ703, Y302, BC201, V)" : "未找到对应课室或楼座（试试输入 PQ703、Y302、BC201 或创新楼）";
    }

    function applySpotToDraft(spot, bId) {
      const b = bId ? building(bId) : null;
      checkinDraft.buildingId = b ? b.id : "";
      checkinDraft.x = spot.x;
      checkinDraft.y = spot.y;
      checkinDraft.z = spot.z;
      if (!checkinDraft.placeName || autoNamedSpot.value) {
        checkinDraft.placeName = b
          ? buildingName(b, english.value)
          : (english.value ? "PolyU Campus Plaza" : "理大红磡校园广场");
        autoNamedSpot.value = true;
      }
      scene?.setSpot({ x: spot.x, y: spot.y, z: spot.z });
    }

    function onCanvasPick(id, spot) {
      if (lawnMode.value) {
        if (id === "campus-drone") droneControls?.launch();
        return;
      }
      if (checkinOpen.value && spot) {
        activeCheckin.value = null;
        applySpotToDraft(spot, id || spot.buildingId);
        return;
      }
      if (id === LAWN_ID) openLawn();
      else pick(id);
    }

    function openLawn(event) {
      enteredFromCard = !!lawnCardButton.value && event?.currentTarget === lawnCardButton.value;
      goRoute("campus", { tab: "tour", view: LAWN_ROUTE });
    }

    function leaveLawn() {
      goRoute("campus", { tab: "tour" });
    }

    function onExploreMode(mode) {
      const previous = exploreMode.value;
      exploreMode.value = mode;
      if (unmounted || !groundRoute.value) return;
      if (mode === WALK_ROUTE && groundRoute.value !== WALK_ROUTE) goRoute("campus", { tab: "tour", view: WALK_ROUTE });
      if (!mode && previous === WALK_ROUTE && groundRoute.value === WALK_ROUTE) openLawn();
    }

    function onEnvironmentOpen(open) {
      environmentOpen.value = open;
      if (open) {
        droneControls?.clearInput();
        seasonNote.value = null;
      }
    }

    function syncLawnView() {
      if (!scene) return;
      if (groundRoute.value && !lawnMode.value) {
        if (!scene.enterLawnView()) return;
        lawnMode.value = true;
        droneControls?.update();
        hover.active = false;
        activeCheckin.value = null;
        scene.setSpot(null);
        canvas.value.style.cursor = "";
        nextTick(() => {
          scene?.render();
          if (!expanded.value && !landscapeActive.value) stage.value?.scrollIntoView({ block: "center", behavior: "instant" });
          if (!exploreMode.value) leaveLawnButton.value?.focus({ preventScroll: true });
        });
      } else if (!groundRoute.value && lawnMode.value) {
        droneControls?.reset();
        scene.exitLawnView();
        lawnMode.value = false;
        droneControls?.update();
        nextTick(() => {
          scene?.render();
          const pin = lawnPin.value?.hidden ? null : lawnPin.value;
          const target = (enteredFromCard && lawnCardButton.value) || pin || lawnCardButton.value || closeButton.value || expandButton.value;
          if (!expanded.value && !landscapeActive.value && props.mode === "tour") stage.value?.scrollIntoView({ block: "center", behavior: "instant" });
          target?.focus({ preventScroll: true });
        });
      }
      if (groundRoute.value === WALK_ROUTE && !scene.walkView && !scene.droneView) {
        droneControls?.walk();
      } else if (groundRoute.value === LAWN_ROUTE && scene.walkView) droneControls?.land();
    }

    function pick(id) {
      if (!id || !building(id)?.en) return;
      activeCheckin.value = null;
      const own = STOPS.findIndex((s) => s.ids.length === 1 && s.ids[0] === id);
      if (own >= 0) {
        picked.value = null;
        stopIndex.value = own;
        show();
        return;
      }
      picked.value = id;
      const cluster = STOPS.findIndex((s) => s.ids.includes(id));
      if (cluster >= 0) stopIndex.value = cluster;
      show();
    }

    function showNextClass() {
      const next = nextClass.value;
      if (next) pick(next.ids[0]);
    }

    function seedDefaultCheckinSpot() {
      const targetId = picked.value || (stop.value.ids.length === 1 ? stop.value.ids[0] : "L");
      const b = building(targetId);
      if (b) {
        applySpotToDraft({
          x: Math.round(((b.minX + b.maxX) / 2) * 10) / 10,
          y: Math.round(Math.min(b.height, 26) * 10) / 10,
          z: Math.round(((b.minZ + b.maxZ) / 2) * 10) / 10
        }, b.id);
      } else {
        applySpotToDraft({ x: 53.9, y: 14, z: 106.3 }, "L");
      }
    }

    async function onPhotoPicked(event) {
      const file = event.target?.files?.[0];
      if (!file) return;
      checkinError.value = "";
      try {
        checkinDraft.previewUrl = await compressImageFile(file);
      } catch (err) {
        checkinError.value = err?.message || "照片处理失败，请换一张试试。";
      } finally {
        if (event.target) event.target.value = "";
      }
    }

    async function saveCheckin() {
      checkinError.value = "";
      if (!checkinDraft.previewUrl) {
        checkinError.value = english.value ? "Please choose a photo first." : "请先点击左侧框选择一张校园照片。";
        fileInput.value?.click();
        return;
      }
      try {
        const saved = await submitCampusCheckin({
          buildingId: checkinDraft.buildingId,
          placeName: checkinDraft.placeName,
          x: checkinDraft.x,
          y: checkinDraft.y,
          z: checkinDraft.z,
          caption: checkinDraft.caption,
          mood: checkinDraft.mood,
          takenAt: checkinDraft.takenAt,
          imageDataUrl: checkinDraft.previewUrl
        });
        setCheckinOnHome(saved.id, checkinDraft.showOnHome);
        checkinDraft.showOnHome = false;
        checkinDraft.previewUrl = "";
        checkinDraft.caption = "";
        focusCheckin(saved, { openDeck: false });
      } catch (err) {
        checkinError.value = err?.message || "保存打卡失败，请重试。";
      }
    }

    function onPhotoPinClick(clusterOrItem) {
      const item = clusterOrItem?.lead || clusterOrItem;
      if (!item) return;
      openCheckinDeck(item);
      if (fullStage.value && !lawnMode.value) {
        focusCheckin(item, { openDeck: false });
      }
    }

    function focusCheckin(item, { openDeck = true } = {}) {
      if (!item || !showPhotos.value) return;
      activeCheckin.value = item;
      if (openDeck) openCheckinDeck(item);
      if (!scene || lawnMode.value) return;
      const spot = { x: Number(item.x) || 0, y: Number(item.y) || 1.5, z: Number(item.z) || 0 };
      scene.setSpot(spot);
      currentFrame = { x: spot.x, z: spot.z, radius: 42, height: Math.max(16, spot.y + 8), close: false };
      scene.focus(currentFrame, { pitch: 28 });
      if (item.buildingId && index.value?.has(item.buildingId)) {
        scene.select([item.buildingId], currentFrame);
      } else {
        scene.select([], null);
      }
      nextTick(() => scene?.render());
    }

    function closeActiveCheckin() {
      activeCheckin.value = null;
      closeCheckinDeck();
      if (!checkinOpen.value) scene?.setSpot(null);
    }

    async function deleteActiveCheckin(item = activeCheckin.value) {
      if (!item) return;
      try {
        await removeCampusCheckin(item.id);
        if (deckItems.value.length === 0) closeCheckinDeck();
        else if (deckIndex.value >= deckItems.value.length) deckIndex.value = 0;
        if (activeCheckin.value?.id === item.id) {
          activeCheckin.value = deckActiveItem.value || null;
          if (!activeCheckin.value && !checkinOpen.value) scene?.setSpot(null);
        }
        nextTick(() => scene?.render());
      } catch (err) {
        checkinError.value = err?.message || "删除失败，请稍后重试。";
      }
    }

    function layout() {
      if (!scene || !stage.value) return;
      const width = stage.value.clientWidth, height = stage.value.clientHeight;
      const hasRightDock = fullStage.value && (checkinOpen.value || props.workspace);
      const key = `${width}x${height}x${fullStage.value}x${hasRightDock}x${landscapeActive.value}`;
      if (key === lastSize) return;
      lastSize = key;
      scene.resize(width, height, Math.min(globalThis.devicePixelRatio || 1, 2));
      if (fullStage.value) {
        if (landscapeActive.value && hasRightDock && width) {
          const mapWidth = width - Math.min(width * .38, 310);
          scene.setLayout({ cx: mapWidth / (2 * width), cy: .49, fillV: .76, fillH: (mapWidth / width) * .9, focus: 1.08 });
        } else if (width > 820 && hasRightDock) {
          scene.setLayout({ cx: 0.32, cy: 0.52, fillV: 0.88, fillH: 0.52, focus: 1.08 });
        } else if (hasRightDock) {
          scene.setLayout({ cx: 0.5, cy: 0.28, fillV: 0.52, fillH: 0.88, focus: 1.15 });
        } else {
          scene.setLayout({ cx: 0.5, cy: 0.46, fillV: 0.84, fillH: 0.88, focus: 1.1 });
        }
      } else if (width <= 760) {
        scene.setLayout({ cx: 0.5, cy: 0.42, fillV: 1.05, fillH: 0.95, focus: 1.35 });
      } else {
        scene.setLayout({ cx: 0.69, cy: 0.52, fillV: 1.12, fillH: 0.56, focus: 1.45 });
      }
      if (lawnMode.value) return;
      if (currentFrame?.close) show(true);
      else scene.focus(currentFrame, { instant: true });
    }

    const gameDialog = ref(null), gameUrl = ref("");
    function activate() {
      scene?.setActive(!gameUrl.value && status.value === "ready" && (visible || expanded.value || landscapeActive.value) && document.visibilityState !== "hidden");
    }

    function launchGame(url) {
      if (!gameDialog.value?.showModal) {
        window.location.assign(url);
        return;
      }
      gameUrl.value = url;
      activate();
      gameDialog.value.showModal();
    }

    function leaveGame() {
      gameUrl.value = "";
      activate();
    }

    function displayLandscape({ active, rotated, restore }) {
      const entering = active && !landscapeActive.value;
      if (entering) previousScroll = { left: window.scrollX, top: window.scrollY, behavior: "instant" };
      landscapeActive.value = active;
      landscapeRotated.value = rotated;
      document.documentElement.classList.toggle("campus-landscape-open", active);
      if (!active && inertApp) {
        inertApp.inert = false;
        inertApp = null;
      }
      nextTick(() => {
        if (unmounted || landscapeActive.value !== active) return;
        if (entering) {
          const app = document.getElementById("app");
          if (!stage.value?.contains(document.activeElement)) landscapeButton.value?.focus({ preventScroll: true });
          if (app && !app.inert && !app.contains(stage.value)) {
            app.inert = true;
            inertApp = app;
          }
        } else if (!active && restore) {
          landscapeButton.value?.focus({ preventScroll: true });
          if (previousScroll) window.scrollTo(previousScroll);
        }
        layout();
        activate();
      });
    }

    function toggleLandscape() {
      if (landscapeActive.value) landscape?.exit();
      else landscape?.enter();
    }

    async function setExpanded(value) {
      expanded.value = value;
      document.documentElement.classList.toggle("campus-open", value);
      scene?.setInteraction({ zoom: value || props.workspace });
      if (!value && !props.workspace) {
        activeCheckin.value = null;
        scene?.setSpot(null);
      }
      await nextTick();
      lastSize = "";
      layout();
      activate();
      (value ? closeButton : expandButton).value?.focus({ preventScroll: true });
    }

    function onKey(event) {
      if (gameUrl.value || environmentOpen.value) return;
      if (petResident.value) {
        if (event.key === "Escape") {
          event.preventDefault();
          scene?.closePetFocus();
        }
        return;
      }
      if (deckOpen.value) {
        if (event.target.closest?.("input, textarea, select")) return;
        if (event.key === "Escape") closeCheckinDeck();
        else if (event.key === "ArrowRight" || event.key === " ") drawCard(1);
        else if (event.key === "ArrowLeft") drawCard(-1);
        else return;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (landscapeActive.value && event.key === "Escape" && !exploreMode.value) {
        landscape?.exit();
        event.preventDefault();
        return;
      }
      if (exploreMode.value) return;
      if (!fullStage.value && !stage.value?.contains(document.activeElement)) return;
      if (event.target.closest?.("input, textarea, select")) return;
      if (lawnMode.value) {
        if (event.key === "Escape") leaveLawn();
        else if (event.key === "ArrowRight") scene.turnLawnView(6, 0);
        else if (event.key === "ArrowLeft") scene.turnLawnView(-6, 0);
        else if (event.key === "ArrowUp") scene.turnLawnView(0, 5);
        else if (event.key === "ArrowDown") scene.turnLawnView(0, -5);
        else return;
      } else if (event.key === "Escape" && expanded.value) setExpanded(false);
      else if (event.key === "ArrowRight") go(1);
      else if (event.key === "ArrowLeft") go(-1);
      else return;
      event.preventDefault();
    }

    function onHover(id, point) {
      if (lawnMode.value) return;
      if (!point) {
        hover.id = null;
        hover.active = false;
        if (canvas.value) canvas.value.style.cursor = checkinOpen.value ? "crosshair" : "";
        return;
      }
      hover.id = id || null;
      hover.x = point.x;
      hover.y = point.y;
      hover.active = true;
      if (canvas.value) canvas.value.style.cursor = checkinOpen.value ? "crosshair" : (id ? "pointer" : "");
    }

    function syncWorkspaceMode() {
      if (!props.workspace || status.value !== "ready") return;
      if (!showPhotos.value) closeCheckinDeck();
      syncLawnView();
      if (lawnMode.value) return;
      if (canvas.value) canvas.value.style.cursor = checkinOpen.value ? "crosshair" : "";
      if (routeCheckin.value) return focusCheckin(routeCheckin.value, { openDeck: true });
      activeCheckin.value = null;
      if (checkinOpen.value) seedDefaultCheckinSpot();
      else {
        scene?.setSpot(null);
        if (state.routeParams?.place) pick(state.routeParams.place);
      }
      nextTick(() => { if (!lawnMode.value) { lastSize = ""; layout(); show(); } });
    }

    watch([checkinOpen, showPhotos, () => routeCheckin.value?.id, () => state.routeParams?.place], syncWorkspaceMode);
    watch(groundRoute, syncLawnView);
    watch(lawnMode, playing => landscape?.setPlaying(playing));
    watch(english, () => droneControls?.update());

    const onVisibility = () => {
      if (document.hidden) clearTimeout(clock);
      else if (campusTimeMode.value === "auto") atmosphere();
      activate();
    };

    watch(showPhotos, (needed) => {
      if (needed) loadCampusCheckins().catch(() => {});
      else closeCheckinDeck();
    }, { immediate: true });

    onMounted(async () => {
      if (props.workspace) landscape = createCampusLandscape(window, document, displayLandscape);
      window.addEventListener("keydown", onKey);
      document.addEventListener("visibilitychange", onVisibility);
      try {
        const [module, model] = await Promise.all([
          import("../campus/campusScene.js"),
          fetch(CAMPUS_URL).then((response) => (response.ok ? response.json() : Promise.reject(new Error("campus " + response.status))))
        ]);
        if (unmounted) return;
        index.value = indexBuildings(model);
        scene = new module.CampusScene(canvas.value, model, index.value, {
          onFrame: placePins, onHover, onPick: onCanvasPick, onNote: showToyNote,
          onPetFocus: (resident) => { petResident.value = resident; coatClose.value = false; }
        });
        if (props.workspace) droneControls = createDroneControls(stage.value, {
          getScene: () => scene, isLawn: () => lawnMode.value, isEnglish: () => english.value,
          onModeChange: onExploreMode
        });
        scene.setInteraction({ zoom: props.workspace, autoRotate: true, reduced: reducedMotion() });
        atmosphere();
        status.value = "ready";
        await nextTick();
        layout();
        if (props.workspace) syncWorkspaceMode();
        else show(true);
        resizer = new ResizeObserver(() => layout());
        resizer.observe(stage.value);
        observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; activate(); }, { threshold: 0.02 });
        observer.observe(stage.value);
      } catch (error) {
        console.warn("3D campus unavailable:", error);
        status.value = "unavailable";
      }
    });

    onBeforeUnmount(() => {
      unmounted = true;
      landscape?.dispose();
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisibility);
      document.documentElement.classList.remove("campus-open");
      clearTimeout(clock);
      clearTimeout(noteTimer);
      clearTimeout(outgoingTimer);
      clearTimeout(toyNoteTimer);
      resizer?.disconnect();
      observer?.disconnect();
      droneControls?.dispose();
      scene?.dispose();
      scene = null;
    });

    watch([campusSeason, campusTimeMode, campusWeatherNow, () => props.night], atmosphere);
    watch([campusSeason, campusWeatherNow], ([id, weather]) => {
      const season = SEASONS.find((item) => item.id === id);
      const option = WEATHER[id]?.find((item) => item.id === weather);
      clearTimeout(noteTimer);
      seasonNote.value = season && !environmentOpen.value ? { id: id + weather, icon: option && weather !== "clear" ? option.icon : season.icon, title: season.weather?.[weather] || season.title } : null;
      noteTimer = setTimeout(() => { seasonNote.value = null; }, 2600);
    });
    watch([pins, displayedClusters], () => nextTick(() => scene?.render()));

    return {
      gameDialog, gameUrl, launchGame, leaveGame,
      lawnMode, lawnPin, lawnCardButton, leaveLawnButton, lawnCardLabel, openLawn, leaveLawn, exploreMode, environmentOpen, onEnvironmentOpen,
      petResident, nearbyPet, coatClose, toggleCoatClose() {
        if (!scene?.petFocus) return;
        coatClose.value = !coatClose.value;
        scene.petFocus.zoomTarget = coatClose.value ? 1.72 : 1;
        scene.requestRender();
      }, petNearby: () => scene?.openPetFocus(nearbyPet.value), leavePet: () => scene?.closePetFocus(),
      stage, canvas, expandButton, closeButton, landscapeActive, landscapeRotated, landscapeButton, toggleLandscape, fileInput, status, expanded, fullStage, seasonNote, toyNote, festive, stopIndex, stops: STOPS, stop, card, pins, hover, hoverLabel,
      seasons: SEASONS, campusSeason, campusWeatherNow, weatherOption, toggleCampusWeather, timeLabel, english, setPin, setPhotoPin, go, goStop, showNextClass, pick, setExpanded,
      setCampusSeason, cycleCampusTimeMode, goRoute, roomQuery, roomFeedback, searchRoom,
      // Check-in & Home Visibility exports
      checkinMoods: CHECKIN_MOODS, allCampusCheckins, displayedCheckins, displayedClusters,
      showCheckinsInCampus, setShowCheckinsInCampus,
      showCheckinsOnHome, toggleShowCheckinsOnHome, isCheckinOnHome, setCheckinOnHome,
      checkinBusy, checkinOpen, activeCheckin, checkinError, checkinDraft, autoNamedSpot,
      moodMeta, spotCount, onPhotoPicked, saveCheckin, onPhotoPinClick, focusCheckin, closeActiveCheckin, deleteActiveCheckin,
      onPlaceInput() { autoNamedSpot.value = false; },
      // Enlarged Card-Draw ("抽卡") Deck exports
      deckOpen, deckItems, deckIndex, deckDisplayIndex, deckDir, deckSeq, outgoingCard, deckDrag,
      deckActiveItem, deckBack1, deckBack2,
      openCheckinDeck, closeCheckinDeck, drawCard, jumpToDeckCard,
      onDeckPointerDown, onDeckPointerMove, onDeckPointerUp, addPhotoAtSpot, flyToDeckSpot
    };
  },
  template: /* html */ `
    <div class="campus-host" :class="{ 'is-workspace': workspace }">
      <Teleport to="body" :disabled="!expanded && !landscapeActive">
        <div ref="stage" class="campus-stage" :data-petting="petResident ? petResident.id : null" :data-checkin-deck="deckOpen ? '1' : null" :data-environment-open="environmentOpen ? '1' : null"
          :data-mode="lawnMode ? 'lawn' : 'overview'" :data-weather="campusWeatherNow" :data-night="night"
          :class="['season-' + campusSeason, 'weather-' + campusWeatherNow, { 'campus-sky': workspace || expanded, expanded, workspace, night, 'campus-landscape-active': landscapeActive, 'campus-landscape-rotated': landscapeRotated, 'is-picking-spot': checkinOpen, ready: status === 'ready', failed: status === 'unavailable' }]"
          :role="expanded || landscapeActive ? 'dialog' : null" :aria-modal="expanded || landscapeActive ? 'true' : null" :aria-label="$t('3D 理大校园')">
          <canvas ref="canvas" class="campus-canvas" aria-hidden="true"></canvas>
          <CampusEnvironment v-if="workspace && lawnMode && status === 'ready' && !petResident && !deckOpen"
            :key="exploreMode || 'lawn'" :english="english" @open-change="onEnvironmentOpen"/>
          <button v-if="workspace && status === 'ready'" ref="landscapeButton" type="button" class="campus-landscape-toggle"
            :aria-pressed="landscapeActive" @click="toggleLandscape">
            <Icon :name="landscapeActive ? 'close' : 'expand'" :size="15"/>
            <span>{{ landscapeActive ? (english ? 'Exit landscape' : '退出横屏') : (english ? 'Play in landscape' : '横屏游玩') }}</span>
          </button>

          <!-- 3D Projected Building Pins & Floating Polaroid Check-in Cards (Active in Orbit, Walk & Drone!) -->
          <button v-if="fullStage && !checkinOpen && !lawnMode && status === 'ready'" ref="lawnPin" type="button" class="campus-lawn-pin" hidden
            :aria-label="english ? 'View Li Ka Shing Tower from the lawn' : '从草坪以第一视角看李嘉诚楼'" @click="openLawn">
            <Icon name="eye" :size="14"/>{{ english ? 'Lawn view' : '草坪视角' }}
          </button>
          <div class="campus-pins" :class="{ 'in-lawn': lawnMode }" aria-hidden="true">
            <template v-if="!lawnMode">
              <span v-for="pin in pins" :key="pin.key" :ref="el => setPin(pin.key, el)" class="campus-pin off" :class="pin.kind"><b @click="pin.kind === 'next' ? showNextClass() : pin.kind === 'gate' && pick(pin.id)">{{ pin.label }}</b></span>
            </template>
            <button v-for="cluster in displayedClusters" :key="'chk-' + cluster.id" :ref="el => setPhotoPin(cluster.id, el)" type="button"
              class="campus-photo-pin off"
              :class="{
                active: activeCheckin && cluster.items.some(i => i.id === activeCheckin.id),
                'is-compact': !fullStage && !lawnMode,
                'is-stack': cluster.items.length > 1
              }"
              :title="cluster.placeName + (cluster.items.length > 1 ? ' (' + cluster.items.length + ')' : '')"
              @click.stop="onPhotoPinClick(cluster)">
              <span v-if="cluster.items.length > 2" class="campus-photo-back back-2" aria-hidden="true">
                <img :src="cluster.items[2].photoUrl" alt="" loading="lazy"/>
              </span>
              <span v-if="cluster.items.length > 1" class="campus-photo-back back-1" aria-hidden="true">
                <img :src="cluster.items[1].photoUrl" alt="" loading="lazy"/>
              </span>
              <span class="campus-photo-polaroid">
                <img :src="cluster.lead.photoUrl" alt="" loading="lazy"/>
                <em>{{ moodMeta(cluster.lead.mood).icon }}</em>
                <b v-if="cluster.items.length > 1" class="campus-photo-count">{{ cluster.items.length }}</b>
              </span>
              <strong>{{ cluster.placeName }}</strong>
            </button>
          </div>

          <div v-if="hover.active && hoverLabel" class="campus-tip" :style="{ transform: 'translate(' + hover.x + 'px,' + hover.y + 'px)' }" aria-hidden="true">{{ hoverLabel }}</div>
          <p v-if="status === 'loading'" class="campus-loading"><i></i>{{ $t('3D 校园加载中…') }}</p>
          <p v-if="seasonNote && status === 'ready'" :key="seasonNote.id" class="campus-season-note" aria-live="polite"><i>{{ seasonNote.icon }}</i>{{ $t(seasonNote.title) }}</p>
          <p v-if="toyNote && status === 'ready'" :key="'toy-' + toyNote.id" class="campus-toy-note" role="status"><i aria-hidden="true">{{ toyNote.icon }}</i>{{ english ? toyNote.en : toyNote.zh }}</p>
          <p v-if="lawnMode && festive.active" class="campus-gift-count" :aria-label="english ? 'Christmas gifts found: ' + festive.found + ' of ' + festive.total : '已找到圣诞礼物 ' + festive.found + ' / ' + festive.total">
            <i aria-hidden="true">🎁</i>{{ festive.found }} / {{ festive.total }}
          </p>

          <!-- Top Atmosphere & Check-in Control Bar -->
          <div v-if="!lawnMode" class="campus-controls" role="group" :aria-label="$t('理大校园四季切换')">
            <span class="campus-badge"><Icon name="pin" :size="12"/>{{ $t('香港理工大学') }}</span>
            <div class="campus-seasons">
              <button v-for="s in seasons" :key="s.id" type="button" class="campus-season" :aria-pressed="campusSeason === s.id" :title="$t(s.title)" @click="setCampusSeason(s.id)">
                <i>{{ s.icon }}</i><span>{{ $t(s.label) }}</span>
              </button>
            </div>
            <button v-if="weatherOption" type="button" class="campus-time campus-weather" :title="$t('切换天气')" @click="toggleCampusWeather()"><i>{{ weatherOption.icon }}</i>{{ $t(weatherOption.label) }}</button>
            <button type="button" class="campus-time" :title="$t('切换白昼 / 夜色 / 自动跟随时间')" @click="cycleCampusTimeMode()">{{ $t(timeLabel) }}</button>
            <button v-if="workspace && expanded" type="button" class="campus-time" role="switch" :aria-checked="showCheckinsInCampus" :aria-label="$t('校园页显示实景打卡')" @click="setShowCheckinsInCampus(!showCheckinsInCampus)">
              {{ $t(showCheckinsInCampus ? '实景打卡已开' : '实景打卡已关') }}
            </button>
            <button v-if="!workspace && showCheckinsOnHome && status === 'ready'" type="button" class="campus-time campus-feature-btn" :aria-label="$t('进入 3D 校园选点打卡')" :title="$t('进入 3D 校园选点打卡')" @click="goRoute('campus', { tab: 'checkin' })">
              <Icon name="camera" :size="12"/><span>{{ $t('打卡') }}</span><em>{{ displayedCheckins.length }}</em>
            </button>
            <button v-if="!expanded && !workspace && status === 'ready'" ref="expandButton" type="button" class="campus-icon-btn" :title="$t('打开理大 3D 校园主页')" :aria-label="$t('全屏探索 3D 校园')" @click="goRoute('campus')"><Icon name="expand" :size="14"/></button>
            <button v-if="!expanded && !landscapeActive && workspace && status === 'ready'" ref="expandButton" type="button" class="campus-icon-btn" :title="$t('全屏探索 3D 校园')" :aria-label="$t('全屏探索 3D 校园')" @click="setExpanded(true)"><Icon name="expand" :size="14"/></button>
            <button v-if="expanded && !landscapeActive" ref="closeButton" type="button" class="campus-icon-btn" :title="$t('关闭')" :aria-label="$t('关闭')" @click="setExpanded(false)"><Icon name="close" :size="15"/></button>
          </div>

          <!-- Top-Left Room Finder in Full-Stage Workspace -->
          <div v-if="fullStage && !lawnMode && status === 'ready'" class="campus-room-bar">
            <form class="campus-room-search" @submit.prevent="searchRoom">
              <Icon name="search" :size="14"/>
              <input v-model="roomQuery" type="text" :placeholder="english ? 'Find room or block (e.g. PQ703, Y302, V)…' : '搜课室编号或楼名（如 PQ703、Y302、创新楼）…'"/>
              <button v-if="roomQuery" type="submit">{{ english ? 'Locate' : '定位' }}</button>
            </form>
            <p v-if="roomFeedback" class="campus-room-msg">{{ roomFeedback }}</p>
          </div>

          <!-- FULL-STAGE RIGHT SIDE DOCK -->
          <aside v-if="fullStage && !lawnMode && status === 'ready' && (checkinOpen || workspace)" class="campus-side-dock" @click.stop>
            <!-- Mode A: Campus Check-in & Floating Photo Memory Gallery -->
            <template v-if="checkinOpen">
              <div class="dock-card dock-composer">
                <div class="campus-checkin-head">
                  <div>
                    <strong><Icon name="camera" :size="15"/>{{ $t('校园实景打卡') }}</strong>
                    <small>{{ $t('点击左侧 3D 校园任意建筑或草坪放置金色打卡锚点') }}</small>
                  </div>
                </div>
                <div class="campus-checkin-body">
                  <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="onPhotoPicked"/>
                  <button type="button" class="campus-photo-drop" :class="{ filled: !!checkinDraft.previewUrl }" @click="fileInput && fileInput.click()">
                    <img v-if="checkinDraft.previewUrl" :src="checkinDraft.previewUrl" alt=""/>
                    <template v-else>
                      <Icon name="plus" :size="18"/>
                      <span>{{ $t('上传照片') }}</span>
                      <small>JPG / PNG / WebP</small>
                    </template>
                  </button>
                  <div class="campus-checkin-fields">
                    <div class="campus-checkin-row">
                      <input v-model="checkinDraft.placeName" type="text" maxlength="80" :placeholder="$t('打卡地点名称')" @input="onPlaceInput"/>
                      <input v-model="checkinDraft.takenAt" type="date" :aria-label="$t('日期')"/>
                    </div>
                    <div class="campus-mood-pills">
                      <button v-for="m in checkinMoods" :key="m.id" type="button" :aria-pressed="checkinDraft.mood === m.id" @click="checkinDraft.mood = m.id">
                        {{ m.icon }} {{ english ? m.en : m.zh }}
                      </button>
                    </div>
                    <input v-model="checkinDraft.caption" type="text" maxlength="200" :placeholder="$t('写一句此刻的校园记忆（选填）…')" @keydown.enter.prevent="saveCheckin"/>
                  </div>
                </div>
                <p v-if="checkinError" class="campus-checkin-err">{{ checkinError }}</p>
                <div class="campus-checkin-foot">
                  <label class="campus-home-opt">
                    <input v-model="checkinDraft.showOnHome" type="checkbox"/>
                    <span>{{ $t('加入首页照片') }}</span>
                  </label>
                  <button type="button" class="campus-submit-btn" :disabled="checkinBusy" @click="saveCheckin()">
                    {{ checkinBusy ? $t('上传中…') : '✨ ' + $t('悬浮到该地点') }}
                  </button>
                </div>
              </div>

              <!-- Active / Gallery Photo Feed with Homepage Display Switch -->
              <div class="dock-card dock-gallery">
                <div class="dock-gallery-head">
                  <strong>📌 {{ english ? 'Campus Photo Memories' : '校园悬浮相册' }} ({{ allCampusCheckins.length }})</strong>
                  <button v-if="expanded" type="button" class="dock-step-btn" :aria-label="$t('首页显示校园打卡')" :aria-pressed="showCheckinsOnHome" @click="toggleShowCheckinsOnHome()">
                    {{ showCheckinsOnHome ? (english ? 'Home display on' : '首页显示已开') : (english ? 'Home display off' : '首页显示已关') }}
                  </button>
                </div>
                <div class="dock-gallery-list">
                  <div v-for="item in allCampusCheckins" :key="item.id" class="dock-photo-item" :class="{ active: activeCheckin && activeCheckin.id === item.id }" @click="focusCheckin(item, { openDeck: true })">
                    <div class="dock-photo-thumb">
                      <img :src="item.photoUrl" :alt="item.placeName" loading="lazy"/>
                      <b v-if="spotCount(item) > 1">{{ spotCount(item) }}</b>
                    </div>
                    <div class="dock-photo-copy">
                      <div class="dock-photo-top">
                        <span>{{ moodMeta(item.mood).icon }} {{ item.placeName }}</span>
                        <div class="dock-photo-actions">
                          <label class="campus-home-opt" @click.stop>
                            <input type="checkbox" :checked="isCheckinOnHome(item.id)" :aria-label="$t('将「{0}」加入首页照片', item.placeName)"
                              @change="setCheckinOnHome(item.id, $event.target.checked)" />
                            {{ $t('首页照片') }}
                          </label>
                          <button type="button" class="dock-del-btn" :title="$t('删除打卡')" @click.stop="deleteActiveCheckin(item)"><Icon name="trash" :size="12"/></button>
                        </div>
                      </div>
                      <p v-if="item.caption">{{ item.caption }}</p>
                      <time>{{ item.takenAt }}<em v-if="item.sample"> · {{ english ? 'Game screenshot' : '游戏截图' }}</em></time>
                    </div>
                  </div>
                </div>
              </div>
            </template>

            <!-- Mode B: Block-by-Block 10-Stop Guided Tour -->
            <template v-else>
              <div class="dock-card dock-tour-list">
                <div class="dock-gallery-head">
                  <strong>🗺️ {{ $t('一块一块看理大') }}</strong>
                  <small>{{ stopIndex + 1 }} / {{ stops.length }}</small>
                </div>
                <div class="dock-stops">
                  <button v-for="(s, i) in stops" :key="s.id" type="button" :aria-current="stopIndex === i ? 'true' : null" @click="goStop(i)">
                    <b>{{ s.tag || s.id }}</b><span>{{ english ? s.en : s.zh }}</span>
                  </button>
                </div>
              </div>
            </template>
          </aside>

          <!-- Compact Bottom Guided Tour Card (Home Banner & Tour Mode) -->
          <div v-if="petResident" class="campus-lawn-hud campus-pet-hud">
            <div><strong>{{ english ? petResident.en : petResident.zh }}</strong>
              <span>{{ english ? 'Brush across the coat. Press to stroke more firmly.' : '划过毛面轻抚，按住拖动可加深力度' }}</span></div>
            <button type="button" class="campus-lawn-exit campus-coat-zoom" :aria-pressed="coatClose" @click="toggleCoatClose">{{ coatClose ? (english ? 'Full view' : '看全身') : (english ? 'Fur detail' : '看毛发') }}</button>
            <button type="button" class="campus-lawn-exit" @click="leavePet"><Icon name="left" :size="14"/>{{ english ? 'Back to lawn' : '返回草坪' }}</button>
          </div>
          <div v-else-if="lawnMode && !exploreMode" class="campus-lawn-hud">
            <div><strong>{{ english ? 'Li Ka Shing Tower' : '李嘉诚楼' }}</strong>
              <span>{{ campusSeason === 'winter' ? (english ? 'Drag or use arrow keys to look around' : '拖动或用方向键环顾') : (english ? 'Drag to look around. Tap a cat or dog to pet them up close.' : '拖动环顾，轻点猫狗可近距离抚摸') }}</span></div>
            <button v-if="nearbyPet" type="button" class="campus-lawn-exit campus-pet-near" @click="petNearby">
              {{ english ? 'Pet ' + nearbyPet.def.en : '摸摸' + nearbyPet.def.zh }}
            </button>
            <button ref="leaveLawnButton" type="button" class="campus-lawn-exit" @click="leaveLawn">
              <Icon name="left" :size="14"/>{{ english ? 'Back to tour' : '返回导览' }}
            </button>
          </div>
          <div v-else-if="!lawnMode && status === 'ready' && (!fullStage || !checkinOpen)" class="campus-card" :class="{ 'in-workspace': fullStage }">
            <button type="button" class="campus-nav" :aria-label="$t('上一处')" :title="$t('上一处')" @click="go(-1)"><Icon name="left" :size="16"/></button>
            <div class="campus-card-body" aria-live="polite">
              <small>
                <span>{{ stopIndex + 1 }} / {{ stops.length }}</span><em v-if="card.tag">{{ card.tag }}</em>
                <CampusGameLink :english="english" @launch="launchGame"/>
              </small>
              <strong>{{ card.title }}</strong>
              <span v-if="card.note" class="campus-note">{{ card.note }}</span>
              <div v-if="workspace || card.link || lawnCardLabel" class="campus-card-pills">
                <button v-if="workspace" type="button" class="campus-link" @click="goRoute('campus', { tab: 'tour', view: 'walk' })">
                  {{ english ? 'Campus walk' : '校园漫步' }}
                </button>
                <button v-if="lawnCardLabel" ref="lawnCardButton" type="button" class="campus-link" @click="openLawn">
                  <Icon name="eye" :size="13"/>{{ lawnCardLabel }}
                </button>
                <button v-if="card.link" type="button" class="campus-link" @click="pick(card.link.id)">{{ card.link.label }}<Icon name="chevron" :size="12"/></button>
              </div>
              <span v-if="card.next" class="campus-here"><Icon name="pin" :size="12"/>{{ card.next }}</span>
            </div>
            <button type="button" class="campus-nav" :aria-label="$t('下一处')" :title="$t('下一处')" @click="go(1)"><Icon name="chevron" :size="16"/></button>
          </div>

          <a v-if="status === 'ready' && !fullStage" class="campus-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">{{ $t('地图数据') }} © OpenStreetMap</a>
        </div>
      </Teleport>
      <Teleport to="body">
        <dialog ref="gameDialog" @close="leaveGame" :aria-label="english ? 'Hung Hom Tour' : '红磡漫游'"
          style="position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#181a1d;color:#fff;overflow:hidden;overscroll-behavior:contain">
          <div style="height:100%;display:flex;flex-direction:column">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:env(safe-area-inset-top) max(14px,env(safe-area-inset-right)) 0 max(8px,env(safe-area-inset-left));color:#eee;font-size:12px">
              <button type="button" @click="gameDialog.close()" style="display:flex;align-items:center;gap:4px;min-height:40px;padding:0 8px;color:white">
                <Icon name="left" :size="15"/>{{ english ? 'Back to workspace' : '返回工作台' }}
              </button>
              <span>{{ english ? 'Hung Hom Tour' : '红磡漫游' }}</span>
            </div>
            <iframe v-if="gameUrl" :src="gameUrl" :title="english ? 'Hung Hom Tour' : '红磡漫游'"
              allow="fullscreen" allowfullscreen style="flex:1;width:100%;min-height:0;border:0"></iframe>
          </div>
        </dialog>
      </Teleport>

      <!-- Enlarged Polaroid Lightbox & Multi-Photo Card-Draw ("抽卡") Showcase -->
      <Teleport :to="landscapeActive && stage ? stage : 'body'">
        <div v-if="deckOpen && deckActiveItem" class="campus-deck-backdrop" data-checkin-deck="1"
          role="dialog" aria-modal="true" :aria-label="deckActiveItem.placeName"
          @click.self="closeCheckinDeck">
          <div class="campus-deck-wrap">
            <div class="campus-deck-topbar">
              <span class="campus-deck-loc">📍 {{ deckActiveItem.placeName }}<em v-if="deckItems.length > 1"> · {{ deckDisplayIndex }} / {{ deckItems.length }} {{ english ? 'cards' : '张打卡' }}</em></span>
              <button type="button" class="campus-deck-close" :aria-label="$t('关闭')" @click="closeCheckinDeck"><Icon name="close" :size="16"/></button>
            </div>

            <div class="campus-deck-stage" :class="{ 'has-stack': deckItems.length > 1 }">
              <button v-if="deckItems.length > 1" type="button" class="campus-deck-arrow is-prev"
                :aria-label="english ? 'Previous card' : '抽上一张'" @click="drawCard(-1)">
                <Icon name="left" :size="20"/>
              </button>

              <div class="campus-deck-pile">
                <!-- Back Card 2 -->
                <div v-if="deckBack2" class="campus-polaroid-card is-back-2" aria-hidden="true" @click="drawCard(1)">
                  <div class="campus-polaroid-frame"><img :src="deckBack2.photoUrl" alt=""/></div>
                </div>
                <!-- Back Card 1 -->
                <div v-if="deckBack1" class="campus-polaroid-card is-back-1" aria-hidden="true" @click="drawCard(1)">
                  <div class="campus-polaroid-frame"><img :src="deckBack1.photoUrl" alt=""/></div>
                  <span class="campus-polaroid-peek">{{ moodMeta(deckBack1.mood).icon }} {{ deckBack1.takenAt }}</span>
                </div>

                <!-- Outgoing Drawn Card flying off the top of the deck -->
                <div v-if="outgoingCard" :key="'out-' + outgoingCard.seq"
                  class="campus-polaroid-card is-outgoing" :class="'out-' + outgoingCard.dir" aria-hidden="true">
                  <div class="campus-polaroid-frame"><img :src="outgoingCard.item.photoUrl" alt=""/></div>
                </div>

                <!-- Active Front Polaroid Card -->
                <article :key="deckActiveItem.id + '-' + deckSeq"
                  class="campus-polaroid-card is-front"
                  :class="['draw-' + deckDir, { 'is-dragging': deckDrag.active, 'is-clickable': deckItems.length > 1 }]"
                  :style="deckDrag.active ? { transform: 'translate3d(' + deckDrag.dx + 'px, ' + (-Math.abs(deckDrag.dx) * 0.08).toFixed(1) + 'px, 0) rotate(' + (deckDrag.dx * 0.065).toFixed(2) + 'deg)' } : null"
                  @pointerdown="onDeckPointerDown"
                  @pointermove="onDeckPointerMove"
                  @pointerup="onDeckPointerUp"
                  @pointercancel="onDeckPointerUp"
                  @lostpointercapture="onDeckPointerUp">
                  <i class="campus-polaroid-sheen" aria-hidden="true"></i>
                  <div class="campus-polaroid-frame">
                    <img :src="deckActiveItem.photoUrl" :alt="deckActiveItem.placeName" draggable="false"/>
                    <span class="campus-polaroid-mood">{{ moodMeta(deckActiveItem.mood).icon }} {{ english ? moodMeta(deckActiveItem.mood).en : moodMeta(deckActiveItem.mood).zh }}</span>
                    <button v-if="deckItems.length > 1" type="button" class="campus-polaroid-draw-pill" @click.stop="drawCard(1)">
                      🃏 {{ english ? 'Draw next' : '点击抽下一张' }} ({{ deckDisplayIndex }}/{{ deckItems.length }})
                    </button>
                  </div>
                  <div class="campus-polaroid-meta">
                    <div class="campus-polaroid-title-row">
                      <strong>{{ deckActiveItem.placeName }}</strong>
                      <time>{{ deckActiveItem.takenAt }}<em v-if="deckActiveItem.sample"> · {{ english ? 'Game screenshot' : '游戏截图' }}</em></time>
                    </div>
                    <p v-if="deckActiveItem.caption" class="campus-polaroid-caption">{{ deckActiveItem.caption }}</p>
                    <div class="campus-polaroid-actions">
                      <button type="button" class="campus-deck-btn is-add" @click.stop="addPhotoAtSpot(deckActiveItem)">
                        <Icon name="plus" :size="13"/>{{ english ? 'Add photo here' : '在此地点再加一张' }}
                      </button>
                      <button v-if="!workspace || lawnMode" type="button" class="campus-deck-btn" @click.stop="flyToDeckSpot(deckActiveItem)">
                        <Icon name="pin" :size="13"/>{{ english ? 'Locate in 3D' : '3D 定位查看' }}
                      </button>
                      <label class="campus-deck-home" @click.stop>
                        <input type="checkbox" :checked="isCheckinOnHome(deckActiveItem.id)"
                          @change="setCheckinOnHome(deckActiveItem.id, $event.target.checked)"/>
                        <span>{{ $t('首页照片') }}</span>
                      </label>
                      <button type="button" class="campus-deck-del" :title="$t('删除打卡')" @click.stop="deleteActiveCheckin(deckActiveItem)">
                        <Icon name="trash" :size="14"/>
                      </button>
                    </div>
                  </div>
                </article>
              </div>

              <button v-if="deckItems.length > 1" type="button" class="campus-deck-arrow is-next"
                :aria-label="english ? 'Next card' : '抽下一张'" @click="drawCard(1)">
                <Icon name="chevron" :size="20"/>
              </button>
            </div>

            <!-- Multi-Photo Deck Strip & Draw Button -->
            <div v-if="deckItems.length > 1" class="campus-deck-strip" role="tablist">
              <button v-for="(cardItem, ci) in deckItems" :key="cardItem.id" type="button" role="tab"
                class="campus-deck-thumb" :aria-selected="deckActiveItem.id === cardItem.id ? 'true' : 'false'"
                @click="jumpToDeckCard(ci)">
                <img :src="cardItem.photoUrl" alt=""/>
                <span>{{ ci + 1 }}</span>
              </button>
              <button type="button" class="campus-deck-draw-btn" @click="drawCard(1)">
                🃏 {{ english ? 'Draw Card' : '抽下一张卡' }}
              </button>
            </div>
          </div>
        </div>
      </Teleport>
    </div>
  `
};
