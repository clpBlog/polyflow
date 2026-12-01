import { computed, ref, watch } from "vue";
import Icon from "../components/Icon.js";
import { PageHead } from "../components/ui.js";
import { go, open, state, toggleComplete } from "../store.js";
import { addPersonalTask, taskBusy } from "../personalTasks.js";
import { addPersonalSchedule, removePersonalSchedule, scheduleBusy } from "../personalSchedule.js";
import { changeScheduleCheck, changeTaskCheck, isDay, scheduleByDay } from "../schedule.js";
import { addDays, dayKey, fmt, fromDayKey, hkParts } from "../utils.js";



export default {
  components: { Icon, PageHead },
  setup() {
    const weekdays = computed(() => Array.from({length: 7}, (_, i) =>
      fmt.weekday.format(new Date(Date.UTC(2024, 0, 1 + i, 4)))));
    const selected = ref(dayKey(new Date()));
    const draft = ref(""), startTime = ref(""), endTime = ref("");
    watch(() => state.routeParams?.date, key => {
      const date = isDay(key) ? key : dayKey(new Date());
      if (selected.value !== date) {
        selected.value = date;
        draft.value = "";
        startTime.value = "";
        endTime.value = "";
      }
    }, { immediate: true });
    const first = computed(() => selected.value.slice(0, 8) + "01");
    const monthTitle = computed(() => fmt.monthTitle.format(fromDayKey(first.value)));
    const dayTitle = computed(() => fmt.full.format(fromDayKey(selected.value)));
    const entries = computed(() => scheduleByDay.value.get(selected.value) || []);
    function choose(key) {
      if (key === selected.value) return;
      selected.value = key;
      draft.value = "";
      startTime.value = "";
      endTime.value = "";
      go("calendar", { date: key });
    }
    function shift(offset) {
      const { y, m, d } = hkParts(fromDayKey(selected.value));
      const last = new Date(Date.UTC(y, m + offset, 0));
      last.setUTCDate(Math.min(d, last.getUTCDate()));
      choose(last.toISOString().slice(0, 10));
    }
    const cells = computed(() => {
      const { y, m, wd } = hkParts(fromDayKey(first.value));
      const padding = (wd + 6) % 7;
      const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const start = addDays(first.value, -padding);
      const today = dayKey(new Date());
      return Array.from({ length: Math.ceil((padding + length) / 7) * 7 }, (_, index) => {
        const key = addDays(start, index);
        const all = scheduleByDay.value.get(key) || [];
        const previews = [...all.filter(e => e.kind !== "event"), ...all.filter(e => e.kind === "event")];
        return { key, number: Number(key.slice(-2)), outside: key.slice(0, 7) !== first.value.slice(0, 7),
          weekend: index % 7 > 4, today: key === today, previews: previews.slice(0, 2), total: all.length };
      });
    });
    async function add() {
      const title = draft.value;
      const date = selected.value;
      const start = startTime.value, end = endTime.value;
      if (start || end) {
        if (await addPersonalSchedule({ title, date, start, end }) && draft.value === title && selected.value === date) {
          draft.value = "";
          startTime.value = "";
          endTime.value = "";
        }
        return;
      }
      if (await addPersonalTask(title, date) && draft.value === title && selected.value === date) draft.value = "";
    }
    return { selected, draft, startTime, endTime, monthTitle, dayTitle, entries, cells, weekdays, choose, shift, add, open, toggleComplete,
      changeTaskCheck, changeScheduleCheck, removePersonalSchedule, taskBusy, scheduleBusy, toToday: () => choose(dayKey(new Date())) };
  },
  template: /* html */ `
    <div class="page planner-page">
      <PageHead :title="$t('日程日历')" :lede="$t('按日期查看课程安排、作业截止、个人日程和待办。')"><span class="planner-zone"><Icon name="globe" :size="15"/>{{ $t('香港时间 GMT+8') }}</span></PageHead>
      <div class="planner-layout">
        <section class="dash-panel planner-month">
          <header class="planner-month-head"><h2>{{ $t(monthTitle) }}</h2><div><button type="button" class="btn planner-today" @click="toToday">{{ $t('今天') }}</button><button type="button" class="work-icon" :aria-label="$t('上个月')" @click="shift(-1)"><Icon name="left" :size="17"/></button><button type="button" class="work-icon" :aria-label="$t('下个月')" @click="shift(1)"><Icon name="chevron" :size="17"/></button></div></header>
          <div class="planner-grid">
            <span class="planner-weekday" v-for="d in weekdays" :key="d">{{ $t(d) }}</span>
            <button type="button" v-for="c in cells" :key="c.key" class="planner-cell" :class="{outside:c.outside,selected:c.key===selected,today:c.today,weekend:c.weekend}" :aria-label="$t(c.key+'，'+c.total+' 项安排')" :aria-pressed="c.key===selected" @click="choose(c.key)">
              <span class="planner-number">{{ $t(c.number) }}</span><span class="planner-previews">
                <span v-for="e in c.previews" :key="e.key" class="planner-preview" :class="{done:e.done}" :style="{'--entry':e.color}"><i></i><span>{{ $t(e.title) }}</span></span>
                <small v-if="c.total>2">{{ $t('+{0}', c.total-2) }}</small>
              </span>
            </button>
          </div>
          <p class="planner-legend"><span class="legend-due">{{ $t('作业截止') }}</span><span class="legend-task">{{ $t('个人待办') }}</span><span class="legend-event">{{ $t('课程与日程') }}</span></p>
        </section>
        <aside class="dash-panel planner-day">
          <header class="planner-day-head"><span><Icon name="calendar" :size="16"/>{{ $t('当日安排') }}</span><h2>{{ $t(dayTitle) }}</h2><small>{{ $t('{0} 项安排', entries.length) }}</small></header>
          <ul v-if="entries.length" class="planner-agenda">
            <li v-for="entry in entries" :key="entry.key" :class="{done:entry.done}" :style="{'--entry':entry.color}">
              <span class="planner-event-icon"><Icon :name="entry.kind==='task' ? 'task' : entry.kind==='due' ? 'flag' : entry.kind==='schedule' ? 'clock' : 'calendar'" :size="16"/></span>
              <div><small>{{ $t(entry.time) }}<template v-if="entry.end">{{ $t('–{0}', entry.end) }}</template> {{ $t('· {0}', entry.label) }}</small>
                <button v-if="entry.kind==='due'" class="planner-entry-link" type="button" @click="open('assignment',entry.id)">{{ $t(entry.title) }}</button>
                <strong v-else>{{ $t(entry.title) }}</strong><span v-if="entry.detail">{{ $t(entry.detail) }}</span></div>
              <label v-if="entry.kind==='task' || entry.kind==='schedule' || (entry.kind==='due' && !entry.submitted)" class="work-check"><input type="checkbox" :checked="entry.done" :disabled="(entry.kind==='task' && taskBusy) || (entry.kind==='schedule' && scheduleBusy)" :aria-label="$t((entry.done ? '重新打开 ' : '完成 ')+entry.title)" @change="entry.kind==='task' ? changeTaskCheck($event.currentTarget,entry.id) : entry.kind==='schedule' ? changeScheduleCheck($event.currentTarget,entry.id) : toggleComplete(entry.id)"><span><Icon name="check" :size="13"/></span></label>
              <button v-if="entry.kind==='schedule'" type="button" class="work-icon planner-remove" :disabled="scheduleBusy" :aria-label="$t('删除 '+entry.title)" @click="removePersonalSchedule(entry.id)"><Icon name="trash" :size="14"/></button>
              <Icon v-else-if="entry.submitted" name="check" :size="15" :aria-label="$t('已提交')"/>
            </li>
          </ul>
          <div v-else class="planner-empty"><Icon name="calendar" :size="23"/><strong>{{ $t('这一天没有安排') }}</strong><span>{{ $t('可以在下方添加具体时间段日程，或让右上角「问问助手」为你定制。') }}</span></div>
          <form class="planner-add" @submit.prevent="add">
            <label for="calendar-task">{{ $t('在这一天添加日程或待办') }}</label>
            <div class="planner-time-row">
              <label><span>{{ $t('开始') }}</span><input type="time" v-model="startTime" :aria-label="$t('开始时间')"></label>
              <label><span>{{ $t('结束') }}</span><input type="time" v-model="endTime" :aria-label="$t('结束时间')"></label>
            </div>
            <div><input id="calendar-task" v-model="draft" required maxlength="240" :placeholder="$t(startTime || endTime ? '日程内容（如：备考 506）' : '待办或日程事项（选填上方时间）')" autocomplete="off"><button type="submit" class="btn primary" :disabled="taskBusy || scheduleBusy || !draft.trim()"><Icon name="plus" :size="15"/>{{ $t('添加') }}</button></div>
          </form>
        </aside>
      </div>
    </div>`
};
