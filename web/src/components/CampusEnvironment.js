import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "./Icon.js";
import {
  SEASONS, WEATHER, campusSeason, campusTimeMode, campusWeatherNow,
  setCampusSeason, setCampusTimeMode, setCampusWeather
} from "../campus/campusState.js";

const names = {
  spring: ["春季", "Spring"], summer: ["夏季", "Summer"], autumn: ["秋季", "Autumn"], winter: ["冬季", "Winter"],
  clear: ["晴天", "Clear"], rain: ["下雨", "Rain"], snow: ["下雪", "Snow"],
  auto: ["自动", "Auto"], day: ["白天", "Day"], night: ["夜晚", "Night"]
};
const timeOptions = [{ id: "auto" }, { id: "day" }, { id: "night" }];

export default {
  name: "CampusEnvironment",
  components: { Icon },
  props: { english: Boolean },
  emits: ["open-change"],
  setup(props, { emit }) {
    const root = ref(null), toggle = ref(null), panel = ref(null), open = ref(false);
    const groups = computed(() => [
      { id: "season", label: props.english ? "Season" : "季节", options: SEASONS, value: campusSeason.value, select: setCampusSeason },
      { id: "weather", label: props.english ? "Weather" : "天气", options: WEATHER[campusSeason.value], value: campusWeatherNow.value, select: setCampusWeather },
      { id: "time", label: props.english ? "Time of day" : "时段", options: timeOptions, value: campusTimeMode.value, select: setCampusTimeMode }
    ]);

    function close(restoreFocus = false) {
      if (!open.value) return;
      open.value = false;
      emit("open-change", false);
      if (restoreFocus) toggle.value?.focus({ preventScroll: true });
    }

    function togglePanel() {
      if (open.value) return close(true);
      open.value = true;
      emit("open-change", true);
      nextTick(() => panel.value?.querySelector('[data-group="season"] [aria-pressed="true"]')?.focus({ preventScroll: true }));
    }

    function onKey(event) {
      if (!open.value) return;
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const buttons = Array.from(event.target.closest?.("fieldset")?.querySelectorAll("button") || []);
      const index = buttons.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + step + buttons.length) % buttons.length;
      buttons[next].focus({ preventScroll: true });
    }

    function dismissOutside(event) {
      if (open.value && !root.value?.contains(event.target)) close();
    }
    onMounted(() => {
      document.addEventListener("pointerdown", dismissOutside, true);
      document.addEventListener("focusin", dismissOutside);
    });
    onBeforeUnmount(() => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside);
      close();
    });
    return { root, toggle, panel, open, groups, names, togglePanel, close, onKey };
  },
  template: `
    <div ref="root" class="campus-environment" :data-open="String(open)" @keydown="onKey" @pointerdown.stop @click.stop @wheel.stop>
      <button ref="toggle" type="button" class="campus-environment-toggle" :aria-expanded="open"
        :aria-controls="open ? 'campus-environment-panel' : null" @click="togglePanel">
        <Icon name="sun" :size="16" /><span>{{ english ? 'Environment' : '环境' }}</span>
      </button>
      <section v-if="open" ref="panel" id="campus-environment-panel" class="campus-environment-panel" aria-labelledby="campus-environment-title">
        <div class="campus-environment-head">
          <strong id="campus-environment-title">{{ english ? 'Environment settings' : '场景设置' }}</strong>
          <button type="button" class="campus-environment-close" :aria-label="english ? 'Close settings' : '关闭设置'" @click="close(true)"><Icon name="close" :size="16"/></button>
        </div>
        <fieldset v-for="group in groups" :key="group.id" class="campus-environment-group" :data-group="group.id">
          <legend>{{ group.label }}</legend>
          <div class="campus-environment-options">
            <button v-for="option in group.options" :key="option.id" type="button" :data-value="option.id"
              :aria-pressed="option.id === group.value" @click="group.select(option.id)">{{ names[option.id][english ? 1 : 0] }}</button>
          </div>
        </fieldset>
      </section>
    </div>`
};
