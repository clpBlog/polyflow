import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "./Icon.js";
import { state, open } from "../store.js";
import { studyMemory, loadStudyMemory } from "../studyMemory.js";
import { compareDeadlines, studyReminders } from "../studyReminders.js";
import { dateTime, readStorage, writeStorage } from "../utils.js";

const deadlineKey = "polyflow-study-deadlines-v1";
let lastSnapshot;

export default {
  name: "StudyReminders",
  components: { Icon },
  props: { assignments: { type: Array, required: true } },
  setup(props) {
    const now = ref(Date.now()), deadlines = ref([]);
    const t = (zh, en) => state.preferences.language === "en" ? en : zh;
    const connection = computed(() => {
      const canvas = state.integration.canvas;
      return canvas.connectionId || JSON.stringify([canvas.source, canvas.baseUrl, canvas.account?.id]);
    });
    const alerts = computed(() => state.preferences.deadlineAlerts);
    watch([connection, alerts, () => state.assignments, () => state.integration.loading], () => {
      deadlines.value = [];
      if (state.integration.loading || !state.integration.reachable) return;
      const canvas = state.integration.canvas;
      if (!alerts.value || !canvas.configured) {
        lastSnapshot = null;
        if (readStorage(deadlineKey, null)) writeStorage(deadlineKey, null);
        return;
      }
      if (!state.canvasSync.lastSync) return;
      // Only persist a baseline when the server provided an opaque connection ID.
      const old = canvas.connectionId ? readStorage(deadlineKey, lastSnapshot) : lastSnapshot;
      lastSnapshot = compareDeadlines(old, connection.value, state.assignments, Date.now());
      deadlines.value = lastSnapshot.entries;
      if (canvas.connectionId) writeStorage(deadlineKey, lastSnapshot);
    }, { immediate: true });

    // If a second quiz answer arrives during a read, fetch once more after it settles.
    let queued = false;
    function refresh() {
      now.value = Date.now();
      queued = studyMemory.busy;
      if (queued || !state.materials.length || ["save", "conflict"].includes(studyMemory.error)) return;
      loadStudyMemory();
    }
    watch(() => studyMemory.busy, busy => { if (!busy && queued) nextTick(refresh); });
    watch([connection, () => state.materials, () => state.canvasSync.lastSync, () => state.preferences.language], refresh);
    let timer;
    onMounted(() => {
      refresh();
      window.addEventListener("focus", refresh);
      window.addEventListener("polyflow:learning-changed", refresh);
      timer = setInterval(() => { now.value = Date.now(); }, 60_000);
    });
    onBeforeUnmount(() => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("polyflow:learning-changed", refresh);
    });
    const reminders = computed(() => studyReminders({
      assignments: props.assignments, materials: state.materials, courses: state.courses,
      learning: studyMemory.error ? [] : studyMemory.learning, deadlines: deadlines.value,
      alerts: alerts.value, now: now.value
    }));
    function read(row) {
      open("material", row.link.material.id);
      if (row.wrong) {
        state.overlay.quiz = true;
        state.overlay.quizLanguage = row.language;
      }
    }
    function label(row) {
      if (row.wrong) return t(`重练 ${row.wrong} 道错题`, `Retry ${row.wrong} missed question${row.wrong === 1 ? "" : "s"}`);
      return row.link.reason === "reference" ? t("原文引用", "Referenced material") : t("相近主题", "Related topic");
    }
    return { reminders, t, dateTime, open, read, label };
  },
  template: /* html */ `
    <section v-if="reminders.length" class="dash-panel study-reminders" aria-labelledby="study-reminder-heading">
      <header class="dash-panel-head">
        <h2 id="study-reminder-heading"><Icon name="bell"/>{{ t('学习提醒', 'Study reminders') }}</h2>
      </header>
      <article v-for="row in reminders" :key="row.assignment ? 'a:'+row.assignment.id : 'm:'+row.link.material.id">
        <button v-if="row.assignment" type="button" class="study-due" :class="{ 'study-change': row.change }" @click="open('assignment', row.assignment.id)">
          <span class="study-due-time">
            <template v-if="row.change">{{ t('截止有变', 'Due date changed') }} · {{ dateTime(row.change.from, row.change.fromAllDay) }} → </template>
            <template v-else>{{ t('截止', 'Due') }} · </template>{{ dateTime(row.assignment.due, row.assignment.dueAllDay) }}
          </span>
          <strong :title="$t(row.assignment.title)">{{ $t(row.assignment.title) }}</strong>
          <Icon name="chevron" :size="14"/>
        </button>
        <button v-if="row.link" type="button" class="study-return" @click="read(row)">
          <Icon :name="row.wrong ? 'refresh' : 'book'" :size="14"/>
          <span>{{ label(row) }}</span>
          <strong :title="$t(row.link.material.title)">{{ $t(row.link.material.title) }}</strong>
          <Icon name="chevron" :size="14"/>
        </button>
      </article>
    </section>`
};
