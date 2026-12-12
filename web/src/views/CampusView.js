import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import CampusHero from "../components/CampusHero.js";
import { Toggle } from "../components/ui.js";
import { campusTimeMode } from "../campus/campusState.js";
import { allCampusCheckins, setShowCheckinsInCampus, setShowCheckinsOnHome, showCheckinsInCampus, showCheckinsOnHome } from "../campus/campusCheckins.js";
import { STOPS } from "../campus/campusModel.js";
import { go, state } from "../store.js";
import { fmt, hkParts } from "../utils.js";

const VALID_TABS = ["checkin", "tour"];

export default {
  name: "CampusView",
  components: { CampusHero, Toggle },
  setup() {
    const nowTime = ref(fmt.time.format(new Date()));
    let minuteTimer = 0;

    onMounted(() => {
      minuteTimer = setInterval(() => {
        nowTime.value = fmt.time.format(new Date());
      }, 30_000);
    });
    onBeforeUnmount(() => clearInterval(minuteTimer));

    const english = computed(() => state.preferences.language === "en");
    const clockNight = computed(() => {
      void nowTime.value;
      const hour = hkParts().h;
      return hour >= 18 || hour < 6;
    });
    const night = computed(() =>
      campusTimeMode.value === "night" ? true : campusTimeMode.value === "day" ? false : clockNight.value
    );

    const tab = computed(() => {
      if (!showCheckinsInCampus.value) return "tour";
      const t = state.routeParams?.tab;
      return VALID_TABS.includes(t) ? t : "checkin";
    });

    const tabs = computed(() => [
      {
        id: "checkin",
        icon: "📸",
        zh: "校园实景打卡",
        en: "3D Photo Check-ins",
        badge: allCampusCheckins.value.length
      },
      {
        id: "tour",
        icon: "🗺️",
        zh: "教学楼寻路导览",
        en: "Campus Block Tour",
        badge: STOPS.length
      }
    ]);

    function setTab(nextTab) {
      if (!VALID_TABS.includes(nextTab)) return;
      const params = { tab: nextTab };
      if (nextTab === "checkin" && state.routeParams?.checkin) params.checkin = state.routeParams.checkin;
      go("campus", params);
    }

    return {
      state,
      english,
      night,
      tab,
      tabs,
      showCheckinsInCampus,
      setShowCheckinsInCampus,
      showCheckinsOnHome,
      setShowCheckinsOnHome,
      setTab
    };
  },
  template: /* html */ `
    <div class="page campus-page">
      <header class="campus-hub-bar">
        <div class="campus-hub-title">
          <h1>{{ $t('理大 3D 校园') }}</h1>
          <p>{{ $t(showCheckinsInCampus ? '按课室编号找路，或在地图上选点上传打卡照片。' : '按课室编号或楼名定位教学楼。') }}</p>
        </div>
        <div class="campus-hub-right">
          <div class="campus-display-settings">
            <div class="campus-home-setting">
              <span>{{ $t('校园页显示实景打卡') }}</span>
              <Toggle :model-value="showCheckinsInCampus" @update:model-value="setShowCheckinsInCampus" :label="$t('校园页显示实景打卡')" />
            </div>
            <div class="campus-home-setting">
              <span>{{ $t('首页显示校园打卡') }}</span>
              <Toggle :model-value="showCheckinsOnHome" @update:model-value="setShowCheckinsOnHome" :label="$t('首页显示校园打卡')" />
            </div>
          </div>
          <div v-if="showCheckinsInCampus" class="campus-mode-tabs" role="tablist" :aria-label="$t('理大校园功能切换')">
            <button v-for="item in tabs" :key="item.id" type="button" role="tab" class="campus-mode-tab"
              :aria-selected="tab === item.id ? 'true' : 'false'" @click="setTab(item.id)">
              <span>{{ item.icon }} {{ english ? item.en : item.zh }}</span>
              <em v-if="item.badge">{{ item.badge }}</em>
            </button>
          </div>
        </div>
      </header>

      <CampusHero
        :night="night"
        workspace
        :mode="tab"
        :focus-checkin-id="state.routeParams?.checkin || ''" />
    </div>
  `
};
