import { computed, nextTick, onMounted, onBeforeUnmount, reactive, ref, watch } from "vue";
import DesktopConnections from "./components/DesktopConnections.js";
import Icon from "./components/Icon.js";
import WorkspaceCopilot from "./components/WorkspaceCopilot.js";
import FocusTimerCapsule from "./components/FocusTimerCapsule.js";
import Overlays from "./components/Overlays.js";
import HomeView from "./views/HomeView.js";
import CampusView from "./views/CampusView.js";
import AssignmentsView from "./views/AssignmentsView.js";
import MaterialsView from "./views/MaterialsView.js";
import CalendarView from "./views/CalendarView.js";
import GradesView from "./views/GradesView.js";
import MailReaderView from "./views/MailReaderView.js";
import { logoutOwner } from "./components/OwnerAccount.js";
import SettingsView from "./views/SettingsView.js";
import { state, privateServer, desktop, go, open, close, toast, isAttendance, isResolved, priorityUnreadCount, showPriorityMail, isLive, needsLogin,
  browserCanvasNeedsLogin, dismissDemo, refreshWorkspace, applyTheme, runToastAction } from "./store.js";
import { loadSchoolLoginStatus, schoolLoginState } from "./schoolLogin.js";
import { revealTheme } from "./motion.js";
import { fmt, readStorage, writeStorage } from "./utils.js";

const views = { home: HomeView, campus: CampusView, assignments: AssignmentsView, materials: MaterialsView, calendar: CalendarView, grades: GradesView, "mail-reader": MailReaderView, settings: SettingsView };

export default {
  components: { Icon, Overlays, WorkspaceCopilot, FocusTimerCapsule, DesktopConnections },
  setup() {
    const showWelcome = ref(desktop && !readStorage("polyflow-desktop-ready", false));
    function finishWelcome(route = "home") {
      showWelcome.value = false;
      writeStorage("polyflow-desktop-ready", true);
      go(route);
    }
    watch(isLive, connected => {
      if (connected && showWelcome.value) finishWelcome();
    });
    const shortcut = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || "") ? "⌘" : "Ctrl";
    const nav = computed(() => [
      { route: "home", label: "今日概览", short: "今日", icon: "grid", group: "学习核心" },
      { route: "assignments", label: "作业与测验", short: "作业", icon: "task", count: state.assignments.filter(a => !isAttendance(a) && !isResolved(a)).length },
      { route: "materials", label: "课程资料", short: "资料", icon: "folder", count: state.materials.length },
      { route: "calendar", label: "日程日历", short: "日历", icon: "calendar", group: "规划与算分" },
      { route: "grades", label: "成绩与算分", short: "算分", icon: "graduation", count: state.courses.length || undefined },
      { route: "mail-reader", label: "邮件轻读", short: "邮件轻读", icon: "mail", group: "邮件与连接",
        count: priorityUnreadCount.value, countLabel: priorityUnreadCount.value ? priorityUnreadCount.value + " 封重点邮件未读" : "", accent: true },
      { route: "settings", label: "连接与设置", short: "设置", icon: "sliders" },
      { route: "campus", label: "理大校园", short: "校园", icon: "pin" }
    ]);
    const mobileNav = computed(() => ["home", "campus", "assignments", "materials", "mail-reader"]
      .map(route => nav.value.find(item => item.route === route)));
    const view = computed(() => views[state.route] || HomeView);
    const current = computed(() => nav.value.find(n => n.route === state.route) || nav.value[0]);
    const copilotOpen = ref(false);
    let copilotTrigger;
    function closeCopilot({ restoreFocus = true } = {}) {
      copilotOpen.value = false;
      nextTick(() => {
        if (!restoreFocus || state.overlay || copilotOpen.value) return;
        const target = copilotTrigger?.isConnected ? copilotTrigger
          : document.querySelector(copilotTrigger?.matches?.(".copilot-fab") ? ".copilot-fab" : ".copilot-trigger");
        target?.focus({ preventScroll: true });
      });
    }
    function toggleCopilot(event) {
      if (copilotOpen.value) return closeCopilot();
      copilotTrigger = event?.currentTarget || document.activeElement;
      close();
      state.menuOpen = false;
      state.profileMenu = false;
      copilotOpen.value = true;
    }
    const initial = computed(() => [...(state.profile.displayName || "同")][0]);
    const refreshing = ref(false);
    const busy = computed(() => refreshing.value || state.canvasSync.busy || state.mailSync.busy);
    const syncLine = computed(() => {
      if (busy.value) return { tone: "busy", text: "正在同步", sub: "正在更新工作台数据" };
      if (state.integration.loading) return { tone: "busy", text: "正在连接", sub: "检查同步状态" };
      if (!state.integration.reachable) return { tone: "warn", text: "服务暂时离线", sub: "查看连接与设置" };
      if ((browserCanvasNeedsLogin.value && !schoolLoginState.configured) || needsLogin.value) return { tone: "warn", text: "需要登录验证", sub: "前往设置查看 Canvas" };
      if (state.canvasSync.error && !schoolLoginState.configured) return { tone: "warn", text: "Canvas 同步失败", sub: "查看最近同步记录" };
      if (schoolLoginState.configured && browserCanvasNeedsLogin.value) {
        return { tone: "ok", text: "Python 自动登录就绪", sub: state.courses.length + " 门课 · 直连读取中" };
      }
      const stamp = state.canvasSync.lastSync;
      if (stamp) return { tone: state.canvasSync.warning ? "warn" : "ok", text: state.canvasSync.warning ? "Canvas 部分同步" : "Canvas 已同步",
        sub: fmt.time.format(new Date(stamp)) + " 同步 · " + state.courses.length + " 门课" };
      return privateServer ? { tone: "ok", text: desktop ? "本机工作台" : "个人服务器在线", sub: "查看连接与设置" }
        : { tone: "", text: isLive.value ? "Canvas 已连接" : "演示工作台", sub: isLive.value ? "等待首次同步" : "连接账号以同步" };
    });
    const systemTheme = window.matchMedia?.("(prefers-color-scheme: dark)");
    const systemDark = ref(systemTheme?.matches);
    const isDark = computed(() => state.theme === "dark" || (state.theme === "system" && systemDark.value));
    const onTheme = e => { systemDark.value = e.matches; };
    function toggleTheme(event) {
      const next = isDark.value ? "light" : "dark";
      revealTheme(event?.currentTarget, async () => { state.theme = next; applyTheme(); await nextTick(); });
    }

    // Sidebar: a highlight that glides to the current page, and a compact icon rail on desktop.
    const navRef = ref(null);
    const indicator = reactive({ y: 0, h: 0, ready: false });
    function placeIndicator() {
      const item = navRef.value?.querySelector(".nav-item.on");
      if (!item?.offsetHeight) { indicator.ready = false; return; }
      indicator.y = item.offsetTop;
      indicator.h = item.offsetHeight;
      // Paint the first position before enabling the glide, so it never slides in from the top.
      if (!indicator.ready) setTimeout(() => { indicator.ready = true; }, 60);
    }
    const collapsed = ref(Boolean(readStorage("polyflow-side-collapsed", false)));
    const expanding = ref(false);
    let expandTimer;
    watch(collapsed, value => {
      writeStorage("polyflow-side-collapsed", value);
      nextTick(placeIndicator);
      clearTimeout(expandTimer);
      // Labels fade back in only while the rail widens, never on an ordinary page load.
      expanding.value = !value;
      if (!value) expandTimer = setTimeout(() => { expanding.value = false; }, 600);
    });
    watch(() => [state.route, state.preferences.language], () => nextTick(placeIndicator));
    let navObserver;

    const scrolled = ref(false);
    const onScroll = () => { scrolled.value = window.scrollY > 6; };
    async function sync() {
      if (busy.value) return;
      refreshing.value = true;
      try { await refreshWorkspace(); } finally { refreshing.value = false; }
    }
    function onKey(e) {
      if (showWelcome.value || e.defaultPrevented || e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        if (!e.repeat) toggleCopilot();
        return;
      }
      if (e.key === "Escape" && copilotOpen.value) {
        e.preventDefault(); closeCopilot(); return;
      }
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !typing && state.toast?.action) {
        e.preventDefault(); runToastAction(); return;
      }
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !typing && !state.overlay)) {
        e.preventDefault(); copilotOpen.value = false; open("search");
      } else if (e.key === "Escape") {
        if (state.overlay) close();
        state.profileMenu = false; state.menuOpen = false;
      }
    }
    let installPrompt;
    const beforeInstall = e => { e.preventDefault(); installPrompt = e; };
    onMounted(() => {
      document.addEventListener("keydown", onKey);
      systemTheme?.addEventListener("change", onTheme);
      window.addEventListener("beforeinstallprompt", beforeInstall);
      window.addEventListener("scroll", onScroll, { passive: true });
      if (!desktop) loadSchoolLoginStatus();
    });
    watch(navRef, element => {
      navObserver?.disconnect();
      placeIndicator();
      if (typeof ResizeObserver === "function" && element) {
        navObserver = new ResizeObserver(() => placeIndicator());
        navObserver.observe(element);
      }
    }, { flush: "post" });
    onBeforeUnmount(() => {
      document.removeEventListener("keydown", onKey);
      systemTheme?.removeEventListener("change", onTheme);
      window.removeEventListener("beforeinstallprompt", beforeInstall);
      window.removeEventListener("scroll", onScroll);
      navObserver?.disconnect();
    });
    watch(() => state.overlay, o => {
      if (o) copilotOpen.value = false;
      document.body.classList.toggle("locked", Boolean(o));
    });
    async function install() {
      state.profileMenu = false;
      if (installPrompt) { await installPrompt.prompt(); installPrompt = null; }
      else toast(/iPhone|iPad/i.test(navigator.userAgent) ? "在 Safari 点分享，再选“添加到主屏幕”" : "在浏览器菜单里选择“安装应用”");
    }
    async function signOut() {
      try { await logoutOwner(); } catch (error) { toast(error.message); }
    }
    return { state, desktop, showWelcome, finishWelcome, browserCanvasNeedsLogin, shortcut, signOut, privateServer, current, nav, mobileNav, view, initial, syncLine, isDark, isLive, go, open, install, priorityUnreadCount, showPriorityMail, dismissDemo, busy, sync,
      copilotOpen, closeCopilot, toggleCopilot, toggleTheme, navRef, indicator, collapsed, expanding, scrolled, runToastAction };
  },
  template: `
    <DesktopConnections v-if="showWelcome" welcome @finish="finishWelcome" />
    <template v-else>
    <a class="skip" href="#main" @click.prevent="$el.ownerDocument.getElementById('main')?.focus()">{{ $t('跳到主要内容') }}</a>
    <div class="shell" :class="{ 'menu-open': state.menuOpen, 'side-collapsed': collapsed, 'side-expanding': expanding }">
      <aside class="side" :aria-label="$t('工作台侧栏')">
        <a class="brand" href="#home" :title="collapsed ? state.app.name : null" @click.prevent="go('home')"><img src="./assets/app-icon.svg" alt="" width="39" height="39" />
          <span class="side-label"><strong>{{ state.app.name }}</strong><small>{{ state.app.institution && state.app.institution !== 'Your University' ? state.app.institution : $t('智能学习与个人工作台') }}</small></span>
        </a>
        <button class="side-toggle" type="button" :aria-label="$t(collapsed ? '展开侧栏' : '收起侧栏')" :title="$t(collapsed ? '展开侧栏' : '收起侧栏')"
          @click="collapsed = !collapsed"><Icon name="left" :size="14" /></button>
        <nav ref="navRef" class="side-nav" :class="{ 'has-indicator': indicator.ready }" :aria-label="$t('主导航')">
          <template v-for="n in nav" :key="n.route">
            <span v-if="n.group" class="rd-side-group">{{ $t(n.group) }}</span>
            <a :href="'#' + n.route" class="nav-item" :class="{ on: state.route === n.route, 'nav-settings': n.route === 'settings' }"
              :aria-current="state.route === n.route ? 'page' : null" :aria-label="n.countLabel ? $t(n.label) + ' · ' + $t(n.countLabel) : null"
              :title="n.countLabel ? $t(n.label) + ' · ' + $t(n.countLabel) : collapsed ? $t(n.label) : null" @click.prevent="go(n.route)">
              <Icon :name="n.icon" :size="18" /><span class="side-label">{{ $t(n.label) }}</span>
              <em v-if="n.count" class="nav-count" :class="{ accent: n.accent }">{{ $t(n.count) }}</em>
              <i class="rd-nav-dot" aria-hidden="true"></i>
            </a>
          </template>
          <span class="nav-indicator" aria-hidden="true" :style="{ transform: 'translateY(' + indicator.y + 'px)', height: indicator.h + 'px' }"></span>
        </nav>
        <div class="side-foot">
          <div class="sync-card">
            <div class="sync-card-main"><button class="sync-line" type="button" :class="syncLine.tone" :title="collapsed ? $t(syncLine.text) : null" @click="go('settings')">
              <i></i><span class="side-label"><strong>{{ $t(syncLine.text) }}</strong><small>{{ $t(syncLine.sub) }}</small></span></button>
              <button class="icon-btn" type="button" :aria-label="$t('立即同步')" :title="$t('立即同步')" :disabled="busy" @click="sync"><Icon name="refresh" :size="15" :class="{ spin: busy }" /></button>
            </div>
            <a v-if="state.app.browserEnabled" class="browser-shortcut" href="/api/browser/ticket" target="_blank" rel="noopener noreferrer" :title="collapsed ? $t('打开服务器 Chrome') : null"><Icon name="globe" :size="14" /><span class="side-label">{{ $t('打开服务器 Chrome') }}</span><Icon name="external" :size="12" /></a>
          </div>
        </div>
      </aside>
      <button class="side-scrim" type="button" :aria-label="$t('关闭菜单')" @click="state.menuOpen = false"></button>
      <div class="main">
        <header class="top" :class="{ scrolled }">
          <button class="icon-btn only-mobile" type="button" :aria-label="$t('打开菜单')" @click="state.menuOpen = true"><Icon name="menu" /></button>
          <a class="brand only-mobile" href="#home" @click.prevent="go('home')"><img src="./assets/app-icon.svg" alt="" width="27" height="27" /><strong>{{ state.app.name }}</strong></a>
          <div class="breadcrumbs"><span>{{ $t('个人工作台') }}</span><Icon name="chevron" :size="12"/><strong>{{ $t(current.label) }}</strong></div>
          <button class="search-btn" type="button" :aria-label="$t('全局搜索')" @click="open('search')"><Icon name="search" :size="16" /><span>{{ $t('搜索工作台…') }}</span><kbd>{{ shortcut }} K</kbd></button>
          <div class="top-actions">
            <FocusTimerCapsule />
            <button class="copilot-trigger" type="button" aria-controls="workspace-copilot" :aria-expanded="copilotOpen"
              :aria-label="$t('问问助手')" aria-keyshortcuts="Control+J Meta+J" @click="toggleCopilot"><Icon name="sparkles" :size="16" /><span>{{ $t('问问助手') }}</span></button>
            <div class="locale-switch" role="group" :aria-label="$t('界面语言')"><button v-for="l in ['zh','en']" :key="l" type="button" :lang="l" :aria-pressed="state.preferences.language === l" @click="state.preferences.language = l">{{ l === 'zh' ? '中' : 'EN' }}</button></div>
            <button class="icon-btn top-sync" type="button" :aria-label="$t('同步更新')" :title="$t('同步更新')" :disabled="busy" @click="sync"><Icon name="refresh" :size="17" :class="{spin:busy}" /></button>
            <button class="icon-btn theme-btn" type="button" :aria-label="$t(isDark ? '切换到浅色' : '切换到深色')" :title="$t(isDark ? '切换到浅色' : '切换到深色')" @click="toggleTheme($event)"><Icon :name="isDark ? 'sun' : 'moon'" :size="17" /></button>
            <button class="icon-btn bell" type="button" :aria-label="$t('查看重点邮件提醒')" :title="$t(priorityUnreadCount + ' 封重点邮件未读')" @click="showPriorityMail"><Icon name="bell" :size="18" /><i v-if="priorityUnreadCount"></i></button>
            <div class="profile">
              <button class="avatar" type="button" :aria-label="$t('个人菜单')" :aria-expanded="state.profileMenu" @click.stop="state.profileMenu = !state.profileMenu">{{ $t(initial) }}</button>
              <div v-if="state.profileMenu" class="menu" @click.stop>
                <div class="menu-head"><span class="avatar">{{ $t(initial) }}</span><span><strong>{{ state.profile.displayName }}</strong><small>{{ $t(desktop ? '本机工作台' : state.profile.subtitle) }}</small></span></div>
                <button v-if="!desktop" type="button" @click="install()"><Icon name="download" :size="16" />{{ $t('安装到主屏幕') }}</button>
                <button type="button" @click="state.profileMenu = false; go('settings')"><Icon name="settings" :size="16" />{{ $t('连接与设置') }}</button>
                <button v-if="privateServer && !desktop" type="button" @click="signOut"><Icon name="external" :size="16" />{{ $t('退出登录') }}</button>
              </div>
            </div>
          </div>
        </header>
        <DesktopConnections v-if="desktop && browserCanvasNeedsLogin && state.route !== 'settings'" reconnect />
        <div v-if="!privateServer && !state.integration.loading && (!isLive || !state.integration.outlook.configured) && !state.demoDismissed" class="demo-note" role="status">
          <span>{{ $t(!isLive && !state.integration.outlook.configured ? '正在预览示例课程和邮件。' : !isLive ? '课程和资料为演示数据。' : '邮件和日程为演示数据。') }}</span>
          <button class="link" type="button" @click="go('settings')">{{ $t('连接账号') }}</button>
          <button class="icon-btn" type="button" :aria-label="$t('关闭演示提示')" @click="dismissDemo()"><Icon name="close" :size="14" /></button>
        </div>
        <main id="main" tabindex="-1"><component :is="view" :key="state.route" /></main>
      </div>
      <nav class="tabbar" :aria-label="$t('移动端主导航')">
        <a v-for="n in mobileNav" :key="n.route" :href="'#' + n.route" :class="{ on: state.route === n.route }" :aria-current="state.route === n.route ? 'page' : null"
          :aria-label="n.countLabel ? $t(n.label) + ' · ' + $t(n.countLabel) : null" @click.prevent="go(n.route)">
          <span class="tab-icon"><Icon :name="n.icon" :size="20" /><em v-if="n.countLabel" aria-hidden="true"></em></span>{{ $t(n.short) }}
        </a>
        <button type="button" :class="{on: !mobileNav.some(n => n.route === state.route)}" @click="state.menuOpen = true"><span class="tab-icon"><Icon name="more" :size="20" /></span>{{ $t('更多') }}</button>
      </nav>
    </div>
    <button v-if="!copilotOpen && !state.overlay && state.route !== 'campus'" class="copilot-fab" type="button" aria-controls="workspace-copilot" :aria-expanded="false" @click="toggleCopilot">
      <Icon name="sparkles" :size="18" /><span>{{ $t('问问工作台') }}</span>
    </button>
    <WorkspaceCopilot :visible="copilotOpen" @close="closeCopilot" />
    <Overlays />
    </template>
    <div class="toast-region" aria-live="polite">
      <div v-if="state.toast" :key="state.toast.key" class="toast" :class="{ 'toast-success': state.toast.tone === 'success', 'has-action': state.toast.action }">
        <span v-if="state.toast.tone === 'success'" class="toast-icon" aria-hidden="true"><Icon name="check" :size="13" /></span>
        <span class="toast-text">{{ $t(state.toast.message) }}</span>
        <button v-if="state.toast.action" type="button" class="toast-action" aria-keyshortcuts="Meta+Z Control+Z" @click="runToastAction">{{ $t(state.toast.action.label) }}<kbd aria-hidden="true">{{ shortcut }} Z</kbd></button>
      </div>
    </div>`
};
