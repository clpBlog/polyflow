import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "../components/Icon.js";
import DeadlineRail from "../components/DeadlineRail.js";
import MaterialCard from "../components/MaterialCard.js";
import PersonalTasks from "../components/PersonalTasks.js";
import TossedMetricCard from "../components/TossedMetricCard.js";
import MilestoneBoard from "../components/MilestoneBoard.js";
import { LiveClock } from "../components/LiveWidgets.js";
import HeroScene, { SEASONS, campusSeason, campusTimeMode, setCampusSeason, cycleCampusTimeMode } from "../components/HeroScene.js";
import { startFocusForEntry } from "../focusTimer.js";
import { reducedMotion } from "../motion.js";
import { personalTasks } from "../personalTasks.js";
import { scheduleByDay } from "../schedule.js";
import { courseOptions, courseModulesLink, matchesCourse, shortCourseCode } from "../courseFilters.js";
import { state, privateServer, pending, upcoming, undated, priorityMails, isAttendance, isResolved,
  open, openMail, go, toggleComplete, refreshWorkspace } from "../store.js";
import { greeting, fmt, countdown, dateTime, daysUntil, dayKey, courseColor, addDays, hkParts } from "../utils.js";

function assignmentKind(a) {
  if (a.category === "quiz" || /\/quizzes\//.test(a.source || "")) return "测验";
  if (a.category === "discussion" || /\/discussion_topics\//.test(a.source || "")) return "讨论";
  return "作业";
}

const ratio = (part, whole) => whole ? Math.min(1, Math.max(0, part / whole)) : 0;

export default {
  components: { Icon, DeadlineRail, MaterialCard, PersonalTasks, TossedMetricCard, MilestoneBoard, LiveClock, HeroScene },
  setup() {
    const focus = computed(() => upcoming.value[0] || pending.value.at(-1));
    const next = computed(() => upcoming.value.filter(a => a.id !== focus.value?.id).slice(0, 4));
    const weekCount = computed(() => upcoming.value.filter(a => daysUntil(a.due) <= 7).length);
    const actionable = computed(() => state.assignments.filter(a => !isResolved(a) && !isAttendance(a)));
    const tasks = computed(() => personalTasks.value.filter(t => !t.done));
    const today = computed(() => scheduleByDay.value.get(dayKey(new Date())) || []);
    const tasksToday = computed(() => today.value.filter(e => e.kind === "task" && !e.done).length);
    const unread = computed(() => priorityMails.value.filter(m => m.unread).length);
    const recentMail = computed(() => [...priorityMails.value].sort((a, b) => (Date.parse(b.receivedAt) || 0) - (Date.parse(a.receivedAt) || 0)).slice(0, 3));
    const materials = computed(() => [...state.materials].sort((a, b) =>
      Number(state.saved.has(b.id)) - Number(state.saved.has(a.id)) ||
      (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0)).slice(0, 4));
    function seeMail() {
      state.inbox.filter = "priority";
      state.inbox.selected = null;
      state.inbox.readerOpen = false;
      go("inbox");
    }
    function visitAgenda(entry) {
      if (entry.kind === "due" || entry.assignment) open("assignment", entry.kind === "due" ? entry.id : entry.assignment);
      else if (entry.kind === "schedule" || entry.kind === "task") go("calendar", { date: dayKey(new Date()), edit: entry.key });
      else go("calendar", { date: dayKey(new Date()) });
    }
    const courses = computed(() => {
      const roster = courseOptions(state.courses, []);
      return roster.map(course => {
        const belongs = item => matchesCourse(item, course.id, roster);
        const modulesUrl = courseModulesLink(state.integration.canvas.baseUrl, course.id);
        const all = state.assignments.filter(a => !isAttendance(a) && belongs(a));
        const done = all.filter(isResolved).length;
        return { ...course, key: course.id, url: modulesUrl && new URL(".", modulesUrl).href,
          work: actionable.value.filter(belongs).length, files: state.materials.filter(belongs).length,
          done, total: all.length, pct: Math.round(ratio(done, all.length) * 100) };
      });
    });
    const savedCount = computed(() => state.materials.filter(m => state.saved.has(m.id)).length);
    // Each metric card carries a thin meter: share of work finished, resources saved, tasks done, priority mail read.
    const progress = computed(() => {
      const finished = state.assignments.filter(a => !isAttendance(a) && isResolved(a)).length;
      const doneTasks = personalTasks.value.filter(t => t.done).length;
      return {
        work: ratio(finished, finished + actionable.value.length),
        material: ratio(savedCount.value, state.materials.length),
        tasks: ratio(doneTasks, personalTasks.value.length),
        mail: ratio(priorityMails.value.length - unread.value, priorityMails.value.length)
      };
    });
    // Monday-to-Sunday in Hong Kong time, counting deadlines that are already finished or submitted.
    const week = computed(() => {
      const today = dayKey(new Date());
      const start = addDays(today, -((hkParts().wd + 6) % 7));
      const end = addDays(start, 6);
      const items = state.assignments.filter(a => !isAttendance(a) && Number.isFinite(Date.parse(a.due)) &&
        dayKey(a.due) >= start && dayKey(a.due) <= end);
      const done = items.filter(isResolved).length;
      return { total: items.length, done, left: items.length - done, pct: items.length ? Math.round(done / items.length * 100) : 100 };
    });

    // A marker in today's agenda between what has passed and what is still ahead.
    const nowTime = ref(fmt.time.format(new Date()));
    let minuteTimer;
    onMounted(() => { minuteTimer = setInterval(() => { nowTime.value = fmt.time.format(new Date()); }, 30_000); });
    onBeforeUnmount(() => clearInterval(minuteTimer));
    const nowIndex = computed(() => {
      if (!today.value.some(e => e.time && e.time !== "全天")) return -1;
      const index = today.value.findIndex(e => e.time !== "全天" && e.time > nowTime.value);
      return index === -1 ? today.value.length : index;
    });

    // The banner follows Hong Kong day/night automatically, or lets the user preview Day / Night across all 4 seasons.
    const clockNight = computed(() => {
      void nowTime.value;
      const hour = hkParts().h;
      return hour >= 18 || hour < 6;
    });
    const night = computed(() =>
      campusTimeMode.value === "night" ? true : campusTimeMode.value === "day" ? false : clockNight.value
    );
    const timeModeLabel = computed(() =>
      campusTimeMode.value === "day" ? "☀️ 白昼" : campusTimeMode.value === "night" ? "🌙 夜色" : (night.value ? "◐ 自动·夜" : "◐ 自动·昼")
    );

    // The campus layers drift against the pointer at different depths.
    const heroRef = ref(null);
    function heroMove(event) {
      const hero = heroRef.value;
      if (!hero || event.pointerType === "touch" || reducedMotion()) return;
      const rect = hero.getBoundingClientRect();
      hero.style.setProperty("--px", ((event.clientX - rect.left) / rect.width - 0.5).toFixed(3));
      hero.style.setProperty("--py", ((event.clientY - rect.top) / rect.height - 0.5).toFixed(3));
    }
    function heroLeave() {
      heroRef.value?.style.setProperty("--px", "0");
      heroRef.value?.style.setProperty("--py", "0");
    }
    return {
      state, privateServer, pending, focus, next, weekCount, actionable, undated, tasks, tasksToday, today, unread, recentMail, shortCourseCode,
      priorityMails, materials, courses, go, open, openMail, seeMail, visitAgenda, toggleComplete, refreshWorkspace, startFocusForEntry,
      todayKey: () => dayKey(new Date()), dateText: () => fmt.full.format(new Date()), greeting, dateTime, courseColor, assignmentKind,
      savedCount, progress, week, nowTime, nowIndex, heroRef, heroMove, heroLeave, night,
      seasons: SEASONS, campusSeason, campusTimeMode, setCampusSeason, cycleCampusTimeMode, timeModeLabel,
      dayIcon: computed(() => night.value ? "moon" : "sun"),
      nearDeadline: computed(() => {
        const remaining = Date.parse(focus.value?.due) - Date.now();
        return remaining >= 0 && remaining <= 48 * 3600_000;
      }),
      countdown: computed(() => focus.value?.dueAllDay ? { text: "全天截止" } : countdown(focus.value?.due)),
      jumpTasks() { document.getElementById("work-tasks")?.scrollIntoView({ block: "start" }); }
    };
  },
  template: /* html */ `
    <div class="page dash-page">
      <header ref="heroRef" class="dash-hero" :class="['season-' + campusSeason, { 'is-night': night }]" @pointermove="heroMove" @pointerleave="heroLeave">
        <HeroScene :night="night" :season="campusSeason"/>
        <div class="hero-campus-controls" role="group" :aria-label="$t('理大校园四季切换')">
          <span class="hero-campus-badge">📍 {{ $t('香港理工大学') }}</span>
          <div class="hero-season-pills">
            <button v-for="s in seasons" :key="s.id" type="button" class="hero-season-btn" :aria-pressed="campusSeason === s.id" :title="$t(s.title)" @click="setCampusSeason(s.id)">
              <i>{{ s.icon }}</i><span>{{ $t(s.label) }}</span>
            </button>
          </div>
          <button type="button" class="hero-time-btn" :title="$t('切换白昼 / 夜色 / 自动跟随时间')" @click="cycleCampusTimeMode()">{{ $t(timeModeLabel) }}</button>
        </div>
        <div class="dash-hero-content">
          <span class="dash-date"><Icon :name="dayIcon" :size="14"/>{{ $t(dateText()) }}<LiveClock/></span>
          <h1>{{ $t('{0}，{1}', greeting(), state.profile.displayName || '同学') }}</h1>
          <p>{{ $t('未来 7 天有 {0} 项作业截止', weekCount) }}<span v-if="undated.length">{{ $t('，{0} 项待确认日期', undated.length) }}</span>{{ $t('。') }}<br>{{ $t('今天有 {0} 项个人待办，{1} 封重点邮件待查看。', tasksToday, priorityMails.length) }}</p>
          <div class="dash-hero-actions">
            <button type="button" class="hero-action-main" @click="go('assignments',{filter:'all'})">{{ $t('查看全部作业') }}<Icon name="arrow" :size="15"/></button>
            <button type="button" class="hero-action-sub" :disabled="state.canvasSync.busy || state.mailSync.busy || !!state.canvasSync.connecting" @click="refreshWorkspace()"><Icon name="refresh" :size="14" :class="{ spin: state.canvasSync.busy || state.mailSync.busy || state.canvasSync.connecting }"/>{{ $t(state.canvasSync.busy || state.mailSync.busy || state.canvasSync.connecting ? '同步中…' : '同步更新') }}</button>
          </div>
        </div>
      </header>
      <section class="dash-metrics" :aria-label="$t('学习概览')">
        <TossedMetricCard v-reveal="0" variant="work" icon="task" :heading="$t('待办作业')" :value="$t(actionable.length)" :unit="$t('项', actionable.length)" :foot="$t('7 天内 {0} 项截止 · 共 {1} 项', weekCount, state.assignments.length)" :progress="progress.work" :progress-label="$t('完成率 {0}%', Math.round(progress.work * 100))" @select="go('assignments')" />
        <TossedMetricCard v-reveal="1" variant="material" icon="layers" :heading="$t('课程与课件')" :value="$t(state.materials.length)" :unit="$t('份', state.materials.length)" :foot="$t('{0} 门课程 · 收藏 {1} 份', state.courses.length, savedCount)" :progress="progress.material" :progress-label="$t('收藏占比 {0}%', Math.round(progress.material * 100))" @select="go('materials')" />
        <TossedMetricCard v-reveal="2" variant="tasks" icon="check" :heading="$t('我的待办')" :value="$t(tasks.length)" :unit="$t('项', tasks.length)" :foot="$t('今日到期 {0} 项', tasksToday)" :progress="progress.tasks" :progress-label="$t('完成率 {0}%', Math.round(progress.tasks * 100))" @select="jumpTasks" />
        <TossedMetricCard v-reveal="3" variant="mail" icon="mail" :heading="$t('重点邮件')" :value="$t(priorityMails.length)" :unit="$t('封', priorityMails.length)" :foot="$t(privateServer && !state.integration.outlook.configured ? '连接学校 Outlook' : unread + ' 封重点邮件未读')" :progress="progress.mail" :progress-label="$t('已读 {0}%', Math.round(progress.mail * 100))" @select="seeMail" />
      </section>
      <div class="dash-columns">
        <div class="dash-stack" v-reveal="4">
          <section class="dash-panel focus-panel">
            <header class="dash-panel-head"><h2><Icon name="flag"/>{{ $t('先做这一件') }}</h2><span v-if="focus" class="dash-countdown" :class="{ late: state.preferences.deadlineAlerts && countdown?.overdue, soon: state.preferences.deadlineAlerts && nearDeadline }"><Icon name="clock" :size="13"/>{{ $t(focus.dueAllDay ? '按日期截止' : countdown?.overdue ? '已过截止时间' : '截止倒计时 · ' + countdown?.text) }}</span></header>
            <template v-if="focus">
              <div class="dash-feature" :style="{ '--course': courseColor(focus.course) }">
                <div class="focus-tags"><span class="dash-course-tag"><i></i>{{ $t(shortCourseCode(focus.code, focus.course)) }}</span><span class="dash-type">{{ $t(assignmentKind(focus)) }}</span></div>
                <h3>{{ $t(focus.title) }}</h3>
                <p v-if="focus.summary">{{ $t(focus.summary) }}</p>
                <div class="dash-due"><Icon name="calendar" :size="15"/>{{ $t('{0} 截止', dateTime(focus.due,focus.dueAllDay)) }}</div>
                <div class="dash-feature-actions"><button class="btn primary" type="button" @click="open('assignment',focus.id)">{{ $t('查看详情') }} <Icon name="arrow" :size="14"/></button><button class="btn" type="button" @click="toggleComplete(focus.id)"><Icon name="check" :size="15"/>{{ $t('标记完成') }}</button></div>
              </div>
              <section v-if="next.length" class="dash-upcoming">
                <div class="dash-upcoming-head"><h3>{{ $t('近期截止') }}</h3>
                  <button v-if="week.total" type="button" class="dash-week" :title="$t('查看本周作业')" :aria-label="$t('本周进度：已完成 {0}/{1} 项', week.done, week.total)" @click="go('assignments',{filter:'week'})">
                    <svg viewBox="0 0 20 20" aria-hidden="true"><circle class="dash-week-track" cx="10" cy="10" r="7.5"/><circle class="dash-week-value" cx="10" cy="10" r="7.5" pathLength="100" :style="{ strokeDasharray: week.pct + ' 100' }"/></svg>
                    <span>{{ $t('本周已完成 {0}/{1}', week.done, week.total) }}</span>
                  </button>
                </div>
                <button v-for="a in next" :key="a.id" type="button" @click="open('assignment',a.id)"><i :style="{background:courseColor(a.course)}"></i><span>{{ $t(a.title) }}</span><time :datetime="a.due">{{ $t(dateTime(a.due,a.dueAllDay)) }}</time><Icon name="chevron" :size="14"/></button>
              </section>
            </template>
            <div v-else class="dash-empty"><Icon :name="undated.length ? 'calendar' : 'check'" :size="24"/><strong>{{ $t(undated.length ? '还有 ' + undated.length + ' 项作业没有截止日期' : '近期没有待处理的截止作业') }}</strong><button class="link" type="button" @click="go('assignments',{filter:undated.length ? 'undated' : 'all'})">{{ $t(undated.length ? '查看无日期作业' : '查看全部作业') }} <Icon name="arrow" :size="14"/></button></div>
          </section>
          <PersonalTasks/>
        </div>
        <aside class="dash-stack" v-reveal="5">
          <MilestoneBoard/>
          <section class="dash-panel">
            <header class="dash-panel-head"><h2><Icon name="calendar"/>{{ $t('今日安排') }}</h2><button class="dash-text-link" type="button" @click="go('calendar',{date:todayKey()})">{{ $t('完整日历') }} <Icon name="arrow" :size="13"/></button></header>
            <div v-if="today.length" class="dash-agenda">
              <template v-for="(e, i) in today" :key="e.key">
                <p v-if="i === nowIndex" class="dash-now-line"><span>{{ $t('现在 {0}', nowTime) }}</span></p>
                <div class="dash-agenda-row" :class="{done:e.done, past: nowIndex >= 0 && i < nowIndex && e.time !== '全天'}" :style="{'--entry':e.color}">
                  <button type="button" class="dash-agenda-main" :class="{done:e.done}" @click="visitAgenda(e)"><time>{{ $t(e.time) }}<small v-if="e.end">{{ $t('–{0}', e.end) }}</small></time><i></i><span><strong>{{ $t(e.title) }}</strong><small>{{ $t(e.label) }}<template v-if="e.detail"> {{ $t('· {0}', e.detail) }}</template></small></span></button>
                  <button v-if="!e.done" type="button" class="dash-focus-start" :title="$t('开启 25 分钟番茄专注')" @click.stop="startFocusForEntry({ title: e.title, minutes: 25, entryKey: e.key })">▶ {{ $t('专注') }}</button>
                </div>
              </template>
              <p v-if="nowIndex === today.length" class="dash-now-line"><span>{{ $t('现在 {0}', nowTime) }}</span></p>
            </div>
            <div v-else class="dash-small-empty"><Icon name="calendar"/>{{ $t('今日没有安排。') }}<button type="button" class="link" @click="go('calendar')">{{ $t('添加待办') }}</button></div>
          </section>
          <section class="dash-panel">
            <header class="dash-panel-head"><h2><Icon name="mail"/>{{ $t('重点邮件') }}</h2><button type="button" class="dash-text-link" @click="go('mail-reader')">{{ $t('邮件轻读') }} <Icon name="arrow" :size="13"/></button></header>
            <div v-if="recentMail.length" class="dash-mail-list">
              <button type="button" v-for="m in recentMail" :key="m.id" @click="openMail(m.id)"><i :class="{unread:m.unread}"></i><span><small>{{ m.sender }}</small><strong>{{ m.subject }}</strong></span><time>{{ $t(m.time) }}</time></button>
            </div>
            <div v-else class="dash-small-empty"><Icon name="mail"/>{{ $t(state.mailSync.error || (state.integration.outlook.configured ? '暂时没有重点邮件。' : '连接 Outlook，查看已标记的邮件。')) }}<button v-if="!state.integration.outlook.configured" type="button" class="link" @click="go('inbox')">{{ $t('连接邮箱') }}</button></div>
          </section>
        </aside>
      </div>
      <DeadlineRail v-reveal/>
      <section v-if="courses.length" class="dash-section"><header class="dash-panel-head"><h2><Icon name="graduation"/>{{ $t('我的课程') }}</h2><small>{{ $t('{0} 门课程', courses.length) }}</small></header>
        <div class="dash-courses"><article v-for="(c, i) in courses" :key="c.key" v-reveal="i" :style="{'--course':courseColor(c.name)}">
          <div class="dash-course-heading"><span class="dash-course-tag"><i></i>{{ $t(shortCourseCode(c.code, c.name)) }}</span><a v-if="c.url" :href="c.url" target="_blank" rel="noopener noreferrer" class="dash-external" :aria-label="$t('打开 '+c.name+' 的 Canvas 主页')"><Icon name="external" :size="15"/></a></div>
          <h3><button type="button" @click="go('assignments',{course:c.key,filter:'all'})">{{ $t(c.name) }}</button></h3>
          <small v-if="state.preferences.language !== 'en' && $t(c.name) !== c.name" class="dash-course-original" :title="c.name">{{ c.name }}</small>
          <div v-if="c.total" class="dash-course-progress" :title="$t('已完成 {0}/{1} 项', c.done, c.total)"><span><i :style="{ transform: 'scaleX(' + c.pct / 100 + ')' }"></i></span><small>{{ c.pct }}%</small></div>
          <div class="dash-course-actions"><button type="button" @click="go('assignments',{course:c.key,filter:'all'})">{{ $t('{0} 项待处理', c.work) }}</button><button type="button" @click="go('materials',{course:c.key})">{{ $t('{0} 份课件', c.files) }} <Icon name="arrow" :size="12"/></button></div>
        </article></div>
      </section>
      <section v-if="materials.length" class="dash-section"><header class="dash-panel-head"><h2><Icon name="bookmark"/>{{ $t('收藏与近期资料') }}</h2><button class="dash-text-link" type="button" @click="go('materials')">{{ $t('全部资料') }} <Icon name="arrow" :size="13"/></button></header><div class="dash-materials"><MaterialCard v-for="(m, i) in materials" :key="m.id" v-reveal="i" :m="m"/></div></section>
    </div>`
};
