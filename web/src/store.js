import { searchableText } from "./i18n.js";
import { reactive, computed, shallowRef, watch } from "vue";
import { importInbox, prioritySourceIndex } from "./mailReader.js";
import { enablePersonalTaskSync, refreshPersonalTasks, personalTasks } from "./personalTasks.js";
import { enablePersonalScheduleSync, refreshPersonalSchedule } from "./personalSchedule.js";
import { createWorkspaceSync, preferenceDefaults } from "./workspaceState.js";
import { demoAssignments, demoMaterials, demoMails, demoEvents } from "./demo.js";
import { api, daysUntil, readStorage, writeStorage, dayKey, fmt } from "./utils.js";
import { celebrate } from "./motion.js";

const ROUTES = ["home", "campus", "assignments", "materials", "calendar", "grades", "mail-reader", "settings"];
const DEMO_COUNTS = { courses: 5, assignments: 7, materials: 7 };
export const privateServer = document.documentElement.dataset.deployment === "private";

export const desktop = document.documentElement.dataset.desktop === "true";

function demoCourses() {
  const courses = new Map();
  for (const a of demoAssignments()) {
    const id = new URL(a.source).pathname.split("/")[2];
    courses.set(id, { id, name: a.course, code: a.code });
  }
  return [...courses.values()];
}

export const state = reactive({
  route: "home",
  routeParams: {},
  courses: privateServer ? [] : demoCourses(),
  assignments: privateServer ? [] : demoAssignments(),
  materials: privateServer ? [] : demoMaterials(),
  mails: privateServer ? [] : demoMails(),
  events: privateServer ? [] : demoEvents(),
  canvasEvents: [],
  profile: { displayName: "同学", subtitle: desktop ? "本机工作台" : "自托管学习空间", ...readStorage("polyflow-profile", {}) },
  app: { name: "PolyFlow", institution: "Your University", version: "1.0.0", browserEnabled: false, workspaceStateSync: false },
  translations: Object.create(null),
  workspaceError: "",
  completed: new Set(readStorage("polyflow-completed", [])),
  saved: new Set(readStorage("polyflow-saved", privateServer ? [] : ["m6"])),
  preferences: {
    ...preferenceDefaults,
    ...readStorage("polyflow-preferences", {})
  },
  theme: readStorage("polyflow-theme", "system"),
  demoDismissed: readStorage("polyflow-demo-dismissed", false),
  integration: {
    loading: true,
    reachable: false,
    deepseek: { configured: false, model: "deepseek-chat", mock: false },
    canvas: { configured: false, mode: "demo", baseUrl: "https://canvas.example.edu", bridgeEnabled: false, source: null, account: null },
    outlook: { configured: false, source: null, app: null, account: null, lastSync: null, bridgeEnabled: false, localEnabled: false }
  },
  mailSync: { busy: false, connecting: null, lastSync: null, error: null, errorCode: null, warnings: [] },
  canvasSync: { busy: false, connecting: false, lastSync: null, error: null, errorCode: null, warning: null, counts: privateServer ? { courses: 0, assignments: 0, materials: 0 } : { ...DEMO_COUNTS } },
  aiBusy: null,
  overlay: null, // { type: 'assignment'|'search'|'calendar'|'canvas'|'outlook'|'deepseek', id? }
  toast: null,
  menuOpen: false,
  profileMenu: false,
  inbox: { filter: "priority", selected: null, showTranslation: true, readerOpen: false }
});

// ---------- derived ----------
export const isAttendance = (a) => a?.category === "attendance" || /class[\s_-]*attendance|课堂出席|出席记录/i.test(a?.title || "");
export const isSubmitted = (a) => Boolean(a?.isSubmitted || ["submitted", "graded", "pending_review"].includes(a?.submissionState));
export const browserSubmissionUnknown = (a) => state.integration.canvas.source === "browser" && !isSubmitted(a) &&
  !["missing", "unsubmitted"].includes(a?.submissionState);
export const isComplete = (a) => state.completed.has(a.id);
export const isResolved = (a) => isComplete(a) || isSubmitted(a);
export const isUrgent = (a) => !isResolved(a) && a.due && daysUntil(a.due) <= 2 && daysUntil(a.due) >= -1;

export function statusOf(a) {
  if (isSubmitted(a)) return a.submissionState === "graded" ? "已评分" : "已提交";
  if (isComplete(a)) return "已完成";
  return null;
}

const byDue = (a, b) => (a.due ? new Date(a.due) : Infinity) - (b.due ? new Date(b.due) : Infinity);

export const pending = computed(() =>
  state.assignments
    .filter((a) => !isResolved(a) && !isAttendance(a) && a.due && daysUntil(a.due) >= -30 && daysUntil(a.due) <= 365)
    .sort(byDue)
);
export const upcoming = computed(() => pending.value.filter((a) => daysUntil(a.due) >= 0));
export const undated = computed(() => state.assignments.filter((a) => !isResolved(a) && !isAttendance(a) && !a.due));
export const unreadCount = computed(() => state.mails.filter((m) => m.unread).length);
export const priorityMails = computed(() => state.mails.filter((m) => m.flagged || m.important));
const personalPriority = shallowRef({ revision: -1, mails: [] });
export function setManualPrioritySummary(revision, mails) {
  if (!Number.isSafeInteger(revision) || revision <= personalPriority.value.revision || !Array.isArray(mails)) return;
  personalPriority.value = { revision, mails: mails.filter(mail => mail.manualPriority === true).map(mail => ({
    id: mail.id, title: mail.subject?.trim() || mail.title, sender: mail.sender, date: mail.date,
    briefRead: mail.briefRead === true, sourceKey: mail.sourceKey, sourceURL: mail.sourceURL
  })) };
}

let summaryRequest;
export async function refreshManualPrioritySummary(minRevision = -1) {
  if (summaryRequest) {
    await summaryRequest;
    if (personalPriority.value.revision >= minRevision) return;
  }
  summaryRequest ??= api("./api/mail-reader/marked").then(({ revision, mails }) => {
    setManualPrioritySummary(revision, mails.map(mail => ({ ...mail, manualPriority: true })));
  }).catch(() => { /* Keep the last confirmed marks while the service is unavailable. */ })
    .finally(() => { summaryRequest = null; });
  return summaryRequest;
}

export const workspacePriorityMails = computed(() => {
  const native = priorityMails.value, personal = personalPriority.value.mails;
  if (!personal.length) return native;
  const index = prioritySourceIndex(personal), matched = new Set();
  for (const row of importInbox(native)) {
    const saved = index.find(row);
    if (saved) matched.add(saved.id);
  }
  const additional = personal.filter(mail => !matched.has(mail.id)).map(mail => ({
    readerId: mail.id, sender: mail.sender, subject: mail.title, receivedAt: mail.date,
    time: Number.isFinite(Date.parse(mail.date)) ? mailTime(mail.date) : mail.date || "", unread: !mail.briefRead
  }));
  return [...native, ...additional];
});
export const priorityUnreadCount = computed(() => workspacePriorityMails.value.filter(m => m.unread).length);
export const isLive = computed(() => state.integration.canvas.configured);
export const calendarOnly = computed(() => state.integration.canvas.source === "calendar");
export const agendaEvents = computed(() => [...state.events, ...state.canvasEvents]);
/** Canvas session expired or never completed: retrying will not help, the user has to sign in again. */
export const mailLive = computed(() => state.integration.outlook.configured);
export const browserPriority = computed(() => {
  const o = state.integration.outlook;
  return privateServer && !desktop && state.app.browserEnabled && (!o.source || o.source === "browser") &&
    !(o.needsLogin && !o.browserNeedsLogin && !o.source) &&
    (o.browserAutoAvailable === true || o.browserAutoPaused === true || o.source === "browser");
});
export const outlookNeedsLogin = computed(() => (browserPriority.value ? !!state.integration.outlook.browserNeedsLogin : !!state.integration.outlook.needsLogin) ||
  ["AUTH_EXPIRED", "LOGIN_REQUIRED", "OUTLOOK_LOGIN_REQUIRED"].includes(state.mailSync.errorCode));
export const priorityMailState = computed(() => {
  const sync = state.mailSync;
  if (sync.connecting) return "working";
  if (sync.busy) return "loading";
  if (outlookNeedsLogin.value) return "login";
  if (!state.integration.reachable || sync.error || sync.errorCode) return "error";
  if (state.integration.outlook.browserAutoPaused) return "paused";
  if (sync.warnings.length) return "partial";
  if (sync.lastSync) return priorityMails.value.length ? "synced" : "empty";
  return "ready";
});
export const desktopOutlook = computed(() => desktop && !!state.integration.outlook.webEnabled && state.integration.outlook.source !== "graph");
export const mailboxReady = computed(() => desktopOutlook.value && state.integration.outlook.source === "browser" && !outlookNeedsLogin.value);
export const mailboxBusy = computed(() => !state.integration.reachable || !!state.mailSync.connecting || state.mailSync.busy);
export const browserCanvasNeedsLogin = computed(() => privateServer && (desktop || state.app.browserEnabled) &&
  (state.integration.canvas.browserNeedsLogin || state.canvasSync.errorCode === "CANVAS_BROWSER_LOGIN_REQUIRED"));
export const needsLogin = computed(() => ["AUTH_EXPIRED", "LOGIN_REQUIRED", "CANVAS_NOT_CONFIGURED"].includes(state.canvasSync.errorCode));

// ---------- persistence ----------
const workspace = createWorkspaceSync(state, privateServer);
export const refreshWorkspaceState = workspace.refresh;
watch(() => [...state.completed], (v) => writeStorage("polyflow-completed", v));
watch(() => [...state.saved], (v) => writeStorage("polyflow-saved", v));
for (const field of ["preferences", "profile"]) {
  watch(() => ({ ...state[field] }), (current, previous) => {
    writeStorage("polyflow-" + field, current);
    for (const [key, value] of Object.entries(current)) {
      if (value !== previous[key]) workspace.changed(field, key, value);
    }
  }, { flush: "sync" });
}
watch(() => state.theme, (v) => {
  writeStorage("polyflow-theme", v);
  applyTheme();
});

export function applyTheme() {
  const root = document.documentElement;
  if (state.theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", state.theme);
}

// ---------- routing (hash) ----------
function routeTarget(route, params) {
  const query = new URLSearchParams(params);
  if (route === "inbox") {
    route = "mail-reader";
    if (query.get("mail")) query.delete("tab");
    else query.set("tab", "priority");
  }
  return { route, query, hash: "#" + route + (query.size ? "?" + query : "") };
}

function readRoute() {
  const hash = location.hash.replace(/^#\/?/, "");
  const [route] = hash.split("?", 1);
  const target = routeTarget(route, hash.slice(route.length + 1));
  if (route === "inbox") history.replaceState(history.state, "", target.hash);
  state.routeParams = Object.fromEntries(target.query);
  state.route = ROUTES.includes(target.route) ? target.route : "home";
}
export function initRouter() {
  readRoute();
  window.addEventListener("hashchange", () => {
    readRoute();
    state.menuOpen = false;
    window.scrollTo({ top: 0 });
  });
}
export function go(route, params = {}) {
  const target = routeTarget(route, params).hash;
  if (location.hash !== target) location.hash = target;
  else readRoute();
  state.menuOpen = false;
}

// ---------- ui ----------
let toastTimer;
/** Shows a short notice. `tone: "success"` adds a check mark; `action: { label, run }` adds one button such as Undo. */
export function toast(message, { tone = "", action = null } = {}) {
  clearTimeout(toastTimer);
  state.toast = { message, key: Date.now(), tone, action };
  toastTimer = setTimeout(() => (state.toast = null), action ? 5200 : 3000);
}
export function runToastAction() {
  const action = state.toast?.action;
  clearTimeout(toastTimer);
  state.toast = null;
  action?.run();
}
export function open(type, id) {
  state.profileMenu = false;
  if (desktop && ["deepseek", "outlook", "canvas"].includes(type)) {
    close();
    return go("settings", type === "outlook" ? { outlook: "1" } : {});
  }
  state.overlay = { type, id };
}
export function close() {
  state.overlay = null;
}

// ---------- local actions ----------
export function toggleComplete(id) {
  const a = state.assignments.find((x) => x.id === id);
  if (state.completed.has(id)) {
    state.completed.delete(id);
    toast(`已重新打开“${a?.title || "任务"}”`);
  } else {
    if (state.app.workspaceStateSync && state.completed.size >= 2000) return toast("已保存 2000 项完成记录，可先移除旧记录。");
    state.completed.add(id);
    celebrate();
    toast(`已将“${a?.title || "任务"}”标记为完成`, {
      tone: "success", action: { label: "撤销", run: () => state.completed.has(id) && toggleComplete(id) }
    });
  }
  workspace.changed("completed", id, state.completed.has(id));
}
export function toggleSaved(id) {
  if (state.saved.has(id)) {
    state.saved.delete(id);
    toast("已取消收藏");
  } else {
    if (state.app.workspaceStateSync && state.saved.size >= 2000) return toast("已收藏 2000 份资料，可先取消部分收藏。");
    state.saved.add(id);
    toast("已收藏");
  }
  workspace.changed("saved", id, state.saved.has(id));
}
export function openMaterial(m) {
  if (m?.id) {
    open("material", m.id);
    return;
  }
  if (desktop) return toast("请同步课程后再打开这份资料。");
  if (m?.source) window.open(m.source, "_blank", "noopener");
  else toast(`演示资料：连接 Canvas 后可直接打开“${m?.title}”`);
}
export function showPriorityMail() {
  state.inbox.filter = "priority";
  state.inbox.selected = null;
  state.inbox.readerOpen = false;
  go("mail-reader", { tab: "priority" });
}

export function openMail(id) {
  const mail = state.mails.find((m) => m.id === id);
  if (!mail) return;
  if ((state.inbox.filter === "priority" && !mail.flagged && !mail.important) || state.inbox.filter === "unread") {
    state.inbox.filter = "all";
  }
  mail.unread = false;
  state.inbox.selected = id;
  state.inbox.readerOpen = true;
  state.inbox.showTranslation = state.preferences.chineseFirst;
  close();
  go("mail-reader", { tab: "priority" });
  autoAi(mail);
}

/** Optional: generate summary (and translation) when a real mail is opened. Off by default. */
export function autoAi(mail) {
  if (desktop || !mail?.live || !state.preferences.autoAi || !state.integration.deepseek.configured || state.aiBusy) return;
  if (!mail.summary) {
    rewriteMail("summarize", mail).then(() => {
      if (!mail.translation && state.preferences.chineseFirst) rewriteMail("translate", mail);
    });
  } else if (!mail.translation && state.preferences.chineseFirst) {
    rewriteMail("translate", mail);
  }
}
export function dismissDemo() {
  state.demoDismissed = true;
  writeStorage("polyflow-demo-dismissed", true);
}
export function saveName(name) {
  const value = name.trim().slice(0, 40);
  if (!value) return toast("名字不能为空");
  state.profile.displayName = value;
  toast("名字已保存");
}
export async function copySummary(mail) {
  const text = `${mail.subject}\n\n${mail.summary.map((l) => `• ${l}`).join("\n")}`;
  try {
    await navigator.clipboard.writeText(text);
    toast("摘要已复制");
  } catch {
    toast("浏览器没有允许访问剪贴板");
  }
}

// ---------- server ----------
let canvasConnection = 0;
let outlookConnection = 0;
let lastPriorityAttempt = 0;

function clearCanvasSnapshot() {
  canvasConnection++;
  state.courses = [];
  state.assignments = [];
  state.materials = [];
  state.canvasEvents = [];
  Object.assign(state.canvasSync, { busy: false, lastSync: null, error: null, errorCode: null, warning: null, counts: { courses: 0, assignments: 0, materials: 0 } });
}

function clearOutlookSnapshot() {
  outlookConnection++;
  lastPriorityAttempt = 0;
  state.mails = [];
  state.events = [];
  Object.assign(state.mailSync, { busy: false, lastSync: null, error: null, errorCode: null, warnings: [] });
  state.inbox.readerOpen = false;
  state.inbox.selected = null;
}

let statusRequest = 0;
function privateConnectionChanged(previous, current) {
  return privateServer && current && (current.source !== previous.source ||
    current.configured !== previous.configured || current.connectionId !== previous.connectionId);
}

export async function loadStatus() {
  const current = ++statusRequest;
  try {
    const data = await api("./api/integrations/status");
    if (current !== statusRequest) return;
    Object.assign(state.app, data.app || {}, {
      browserEnabled: !desktop && data.app?.browserEnabled === true,
      workspaceStateSync: privateServer && data.app?.workspaceStateSync === true
    });
    enablePersonalTaskSync(Boolean(data.app?.personalTasksSync));
    enablePersonalScheduleSync(Boolean(data.app?.personalTasksSync));
    state.integration.deepseek = { ...state.integration.deepseek, ...data.deepseek };
    if ((data.canvas?.configured && !state.integration.canvas.configured) ||
        privateConnectionChanged(state.integration.canvas, data.canvas)) clearCanvasSnapshot();
    if ((data.outlook?.configured && !state.integration.outlook.configured) ||
        privateConnectionChanged(state.integration.outlook, data.outlook)) clearOutlookSnapshot();
    state.integration.canvas = { ...state.integration.canvas, ...data.canvas };
    if (data.canvas?.source === "browser" && data.canvas.calendarConnected === false) state.canvasEvents = [];
    if (data.outlook) state.integration.outlook = { ...state.integration.outlook, ...data.outlook };
    state.integration.reachable = true;
    await workspace.configure();
  } catch {
    if (current !== statusRequest) return;
    state.integration.reachable = false;
  } finally {
    if (current === statusRequest) state.integration.loading = false;
  }
  if (state.integration.canvas.configured) syncCanvas({ silent: true });
  if (browserPriority.value && state.route === "mail-reader" && state.routeParams.tab === "priority" && !state.routeParams.mail) ensurePriorityMail();
  else if (state.integration.outlook.configured) syncOutlook({ silent: true });
}

export async function refreshWorkspace() {
  const jobs = [refreshWorkspaceState(), refreshPersonalTasks(), refreshPersonalSchedule()];
  if (isLive.value) jobs.push(syncCanvas({ force: true }));
  else if (privateServer && state.app.browserEnabled) jobs.push(syncBrowserCourses());
  // Reading a desktop Outlook page requires an explicit mail action.
  if (mailLive.value && !desktopOutlook.value) jobs.push(syncOutlook({ force: true }));
  if (!isLive.value && !mailLive.value && !state.app.browserEnabled) {
    await loadStatus();
    if (!isLive.value && !mailLive.value) toast(privateServer ? "可在连接与设置中添加学校账号" : "连接学校账号后即可同步");
  }
  await Promise.all(jobs);
}

export async function syncCanvas({ force = false, silent = false } = {}) {
  if (state.canvasSync.busy) return;
  if (!state.integration.canvas.configured) {
    if (privateServer && !silent) return go("settings");
    if (!silent) open("canvas");
    return;
  }
  const connection = canvasConnection;
  state.canvasSync.busy = true;
  state.canvasSync.error = null;
  state.canvasSync.errorCode = null;
  try {
    const data = await api(`./api/canvas/sync${force ? "?refresh=1" : ""}`);
    if (connection !== canvasConnection) return;
    if (Array.isArray(data.courses)) state.courses = data.courses;
    if (Array.isArray(data.assignments)) state.assignments = data.assignments;
    if (Array.isArray(data.materials)) state.materials = data.materials;
    const includeEvents = calendarOnly.value || (state.integration.canvas.source === "browser" && state.integration.canvas.calendarConnected);
    state.canvasEvents = (includeEvents ? data.events || [] : []).map((e) => ({
      ...toUiEvent(e), id: "canvas-event-" + e.id, course: e.course || "", assignment: null
    }));
    state.canvasSync.counts = data.counts || {
      courses: data.courses?.length || 0,
      assignments: data.assignments?.length || 0,
      materials: data.materials?.length || 0
    };
    state.canvasSync.lastSync = data.fetchedAt || new Date().toISOString();
    state.canvasSync.warning = data.warning || null;
    if (state.integration.canvas.source === "browser") {
      state.canvasSync.errorCode = data.warningCode || null;
      if (data.warningCode === "CANVAS_BROWSER_LOGIN_REQUIRED") state.integration.canvas.browserNeedsLogin = true;
      else if (force && !data.warning) state.integration.canvas.browserNeedsLogin = false;
    }
    if (!silent) toast(data.warning || `Canvas 已同步，共 ${state.canvasSync.counts.assignments} 项作业`);
  } catch (error) {
    if (connection !== canvasConnection) return;
    state.canvasSync.error = error.message;
    state.canvasSync.errorCode = error.code || null;
    if (!silent) toast(error.message);
  } finally {
    if (connection === canvasConnection) state.canvasSync.busy = false;
  }
}

// The private server owns connection credentials. Only its verified status controls the displayed source.
const privateEndpoints = {
  canvas: "./api/integrations/canvas/calendar",
  "canvas-oauth": "./api/canvas/authorize",
  outlook: "./api/integrations/outlook",
  "browser-canvas": "./api/browser/canvas",
  "browser-courses": "./api/browser/canvas/courses",
  "browser-outlook": "./api/browser/outlook"
};

export function syncBrowserCourses() {
  if (state.canvasSync.busy || state.canvasSync.connecting) return;
  if (state.integration.canvas.source === "browser") return syncCanvas({ force: true });
  return changePrivateConnection("browser-courses", "POST");
}

export async function changePrivateConnection(kind, method, body) {
  const endpoint = privateEndpoints[kind];
  const browser = kind.startsWith("browser-");
  const canvas = ["canvas", "canvas-oauth", "browser-canvas", "browser-courses"].includes(kind);
  const sync = canvas ? state.canvasSync : state.mailSync;
  if (!privateServer || !endpoint || sync.connecting) return false;
  if (browser && (!state.app.browserEnabled || !state.integration.reachable || sync.busy)) return false;
  if ((kind === "browser-canvas" || (kind === "browser-courses" && method === "POST")) && state.integration.canvas.oauthConnected) return false;
  if (kind === "browser-outlook" && state.integration.outlook.source === "graph") return false;
  sync.connecting = kind === "browser-courses" ? "courses" : browser ? "browser" : canvas ? true : "graph";
  sync.error = null;
  sync.errorCode = null;
  try {
    await api(endpoint, { method, body });
    if ((kind === "canvas" || kind === "browser-canvas") && state.integration.canvas.source === "browser") {
      // Calendar changes invalidate in-flight events while retaining browser assignments.
      canvasConnection++;
      state.canvasSync.busy = false;
      state.canvasEvents = [];
    } else {
      if (canvas) clearCanvasSnapshot();
      else clearOutlookSnapshot();
      Object.assign(state.integration[canvas ? "canvas" : "outlook"], { configured: false, source: null });
    }
    await loadStatus();
    if (kind === "browser-courses") toast(method === "DELETE" ? "已停止从服务器 Chrome 同步课程和作业" : "已同步 Canvas 课程和作业");
    else if (method === "DELETE") toast(kind === "browser-outlook" ? "已停止读取并清除重点邮件缓存" : "已断开直接连接");
    else toast(kind === "browser-outlook" ? "已恢复重点邮件读取" : "已保存日历订阅");
    return true;
  } catch (error) {
    if ((kind === "browser-canvas" || kind === "browser-outlook") && error.code === "BROWSER_VIEW_REQUIRED") {
      sync.error = canvas ? "请在服务器 Chrome 登录 Canvas 并打开日历订阅源弹窗，再回到这里导入。"
        : "暂时无法读取 Outlook 收件箱，请重试。";
    } else {
      sync.error = error.message;
    }
    sync.errorCode = error.code || null;
    if (kind === "browser-courses" && error.code === "CANVAS_BROWSER_LOGIN_REQUIRED") {
      Object.assign(state.integration.canvas, { browserConnected: true, browserNeedsLogin: true });
    }
    return false;
  } finally {
    sync.connecting = canvas ? false : null;
  }
}

export async function authorizeSchoolAccount(provider) {
  const canvas = provider === "canvas";
  const sync = canvas ? state.canvasSync : state.mailSync;
  const enabled = canvas ? state.integration.canvas.oauthEnabled : state.integration.outlook.graphEnabled;
  if (!privateServer || sync.connecting || !enabled) return;
  sync.connecting = canvas ? "oauth" : "graph";
  sync.error = null;
  sync.errorCode = null;
  try {
    const data = await api(canvas ? "./api/canvas/authorize" : "./api/outlook/authorize", { method: "POST" });
    const destination = new URL(data.url);
    const expectedOrigin = canvas ? new URL(state.integration.canvas.baseUrl).origin : "https://login.microsoftonline.com";
    if (destination.protocol !== "https:" || destination.origin !== expectedOrigin || destination.username || destination.password ||
        (canvas && destination.pathname !== "/login/oauth2/auth")) {
      throw new Error(canvas ? "服务器返回的 Canvas 登录地址无效。" : "服务器返回的 Microsoft 登录地址无效。");
    }
    window.location.assign(destination.href);
  } catch (error) {
    sync.error = error.message;
    sync.errorCode = error.code || null;
  } finally {
    sync.connecting = canvas ? false : null;
  }
}

function applyCanvasConnected(data, mode) {
  clearCanvasSnapshot();
  state.integration.canvas = { ...state.integration.canvas, ...data.canvas, configured: true, mode };
  state.canvasSync.error = null;
  state.canvasSync.errorCode = null;
  close();
}

export async function connectCanvasToken(baseUrl, token) {
  if (state.canvasSync.connecting) return;
  if (!baseUrl || !token) return toast("请填写 Canvas 地址和 Token");
  state.canvasSync.connecting = true;
  try {
    const data = await api("./api/integrations/canvas/connect", { method: "POST", body: { baseUrl, token } });
    applyCanvasConnected(data, "live");
    toast(`已连接 ${data.canvas?.account?.name || "Canvas"}，正在同步`);
    syncCanvas({ force: true, silent: true });
  } catch (error) {
    toast(error.message);
  } finally {
    state.canvasSync.connecting = false;
  }
}

export async function loginCanvasBridge() {
  if (state.canvasSync.connecting) return;
  state.canvasSync.connecting = true;
  try {
    const data = await api("./api/integrations/canvas/bridge/login", {
      method: "POST",
      body: { baseUrl: state.integration.canvas.baseUrl || "https://canvas.example.edu" }
    });
    applyCanvasConnected(data, "browser-session");
    toast(`已连接 Canvas：${data.canvas?.account?.name || "当前账号"}`);
    syncCanvas({ silent: true });
  } catch (error) {
    state.canvasSync.error = error.message;
    state.canvasSync.errorCode = error.code || null;
    toast(error.message);
  } finally {
    state.canvasSync.connecting = false;
  }
}

export async function disconnectCanvas() {
  try {
    const data = await api("./api/integrations/canvas", { method: "DELETE" });
    clearCanvasSnapshot();
    state.integration.canvas = { ...state.integration.canvas, ...data.canvas };
    state.canvasSync.lastSync = null;
    state.canvasSync.counts = { ...DEMO_COUNTS };
    state.courses = demoCourses();
    state.assignments = demoAssignments();
    state.materials = demoMaterials();
    close();
    toast("已断开 Canvas，服务器上的凭据已删除");
  } catch (error) {
    toast(error.message);
  }
}

export async function testDeepSeek() {
  if (state.aiBusy) return;
  state.aiBusy = { task: "test" };
  try {
    const result = await api("./api/ai/test", { method: "POST", body: {} });
    toast(`${result.message}（${result.model}${result.mock ? "，Mock" : ""}）`);
  } catch (error) {
    toast(error.message);
  } finally {
    state.aiBusy = null;
  }
}

export async function rewriteMail(task, mail) {
  if (state.aiBusy) return;
  state.aiBusy = { task, mailId: mail.id };
  const body = { title: mail.subjectEn || mail.subject, text: mail.original.join("\n\n").slice(0, 20000) || mail.preview || mail.subject };
  try {
    if (task === "summarize") {
      const r = await api("./api/ai/summarize", { method: "POST", body });
      mail.summary = r.summary;
      if (r.action) mail.action = r.action;
      rememberAi(mail.id, { summary: r.summary, action: r.action });
      toast("DeepSeek 已重写摘要");
    } else {
      const r = await api("./api/ai/translate", { method: "POST", body });
      mail.translatedSubject = r.translationTitle || null;
      mail.translation = r.paragraphs;
      rememberAi(mail.id, { translation: r.paragraphs, translatedSubject: r.translationTitle || null });
      state.inbox.showTranslation = true;
      toast("DeepSeek 已重新翻译");
    }
  } catch (error) {
    toast(error.code === "NOT_CONFIGURED" ? (desktop ? "请在连接与设置中启用 DeepSeek。" : "请在服务器环境配置 DEEPSEEK_API_KEY 后重试") : error.message);
  } finally {
    state.aiBusy = null;
  }
}

// ---------- search ----------
export function search(term) {
  const q = term.trim().toLowerCase();
  const results = [];
  function match(type, id, title, meta, extra, fields = {}) {
    if ([title, meta, ...extra].some(value => searchableText(state.translations, value).toLowerCase().includes(q))) {
      results.push({ type, id, title, meta, ...fields });
    }
  }
  for (const c of state.courses) match("course", c.id || c.name, c.name, c.code, [], { color: c.name });
  for (const a of state.assignments) if (!isAttendance(a)) {
    match("assignment", a.id, a.title, a.course, [a.titleEn, a.code], { color: a.course });
  }
  for (const m of state.materials) match("material", m.id, m.title, m.course, [m.type, m.meta], { color: m.course });
  for (const m of state.mails) match("mail", m.id, m.subject, m.sender, [m.subjectEn, m.preview]);
  for (const t of personalTasks.value) match("task", t.id, t.title, t.course || "我的待办", [t.note, t.date], { date: t.date });
  if (q) results.sort((a, b) => Number(b.title.toLowerCase().includes(q)) - Number(a.title.toLowerCase().includes(q)));
  return results.slice(0, 16);
}

// ---------- Outlook / mail ----------
const AI_CACHE_KEY = "polyflow-ai-cache";
const aiCache = readStorage(AI_CACHE_KEY, {});

function rememberAi(id, patch) {
  if (desktop) return;
  aiCache[id] = { ...(aiCache[id] || {}), ...patch, at: Date.now() };
  const ids = Object.keys(aiCache).sort((a, b) => aiCache[b].at - aiCache[a].at);
  for (const old of ids.slice(150)) delete aiCache[old];
  writeStorage(AI_CACHE_KEY, aiCache);
}

const CODE_RE = /\b([A-Z]{3,4})\s?(\d{4}[A-Z]?)\b/;
function courseFromText(text = "") {
  const match = text.toUpperCase().match(CODE_RE);
  if (!match) return null;
  const code = `${match[1]}${match[2]}`;
  const a = state.assignments.find((x) => (x.code || "").toUpperCase().replace(/\s/g, "") === code);
  return { code, course: a?.course || code, assignment: a?.id || null };
}

function mailTime(iso) {
  if (!iso) return "";
  const diff = Math.round((new Date(`${dayKey(new Date())}T00:00:00+08:00`) - new Date(`${dayKey(iso)}T00:00:00+08:00`)) / 86400000);
  if (diff <= 0) return fmt.time.format(new Date(iso));
  if (diff === 1) return "昨天";
  if (diff < 7) return fmt.weekday.format(new Date(iso));
  return fmt.short.format(new Date(iso));
}

function initials(name = "") {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "@";
  if (/[一-鿿]/.test(words[0])) return words[0].slice(0, 1);
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
}

function toUiMail(m) {
  const paragraphs = (m.body || m.preview || "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const match = courseFromText(`${m.subject} ${m.preview}`);
  const cached = (desktop ? state.mails.find(prev => prev.id === m.id && prev.preview === m.preview) : aiCache[m.id]) || {};
  return {
    id: m.id,
    live: true,
    source: initials(m.sender),
    ...(desktopOutlook.value || browserPriority.value ? { sourceKey: m.sourceKey, sourceOrigin: m.sourceOrigin } : {}),
    sender: m.sender,
    senderEmail: m.senderEmail,
    subject: m.subject,
    subjectEn: m.subject,
    translatedSubject: cached.translatedSubject || null,
    body: m.body || "",
    preview: m.preview || paragraphs[0] || "",
    time: mailTime(m.receivedAt),
    receivedAt: m.receivedAt,
    unread: m.unread,
    flagged: m.flagged === true,
    important: m.important,
    tag: match?.code || "收件箱",
    original: paragraphs.length ? paragraphs : [m.preview || "（没有正文）"],
    translation: cached.translation || null,
    summary: cached.summary || null,
    action: null,
    link: m.link,
    assignment: match?.assignment || null
  };
}

function toUiEvent(e) {
  const start = new Date(e.start);
  const end = e.end ? new Date(e.end) : null;
  const match = courseFromText(e.title);
  return {
    id: e.id,
    date: dayKey(start),
    time: e.allDay ? "全天" : fmt.time.format(start),
    end: e.allDay || !end ? "" : fmt.time.format(end),
    title: e.title,
    place: e.location || e.organizer || "",
    course: match?.course || "",
    assignment: match?.assignment || null,
    live: true
  };
}

function applyOutlookData(data) {
  state.mails = (data.mails || []).map(toUiMail);
  state.events = (data.events || []).map(toUiEvent);
  state.mailSync.lastSync = data.fetchedAt || (desktopOutlook.value || browserPriority.value ? null : new Date().toISOString());
  state.mailSync.warnings = data.warnings?.length ? data.warnings : data.priorityComplete === false ? ["本次只读取了部分收件箱，可能还有其他重点邮件。"] : [];
  if (data.account) state.integration.outlook.account = data.account;
  if (!state.mails.some((m) => m.id === state.inbox.selected)) {
    state.inbox.selected = state.mails[0]?.id || null;
    state.inbox.readerOpen = false;
  }
}

export function ensurePriorityMail() {
  const o = state.integration.outlook;
  if (!browserPriority.value || !state.integration.reachable || o.browserAutoPaused ||
      state.mailSync.busy || state.mailSync.connecting) return;
  if (!state.mailSync.lastSync && o.cached && o.configured && !lastPriorityAttempt &&
      (Date.now() - Date.parse(o.fetchedAt) < 300000 || outlookNeedsLogin.value)) {
    lastPriorityAttempt = Date.now();
    // Hydrate a fresh cache (including a valid empty list) without touching Outlook.
    return syncOutlook({ silent: true });
  }
  if (Date.now() - Math.max(lastPriorityAttempt, Date.parse(state.mailSync.lastSync) || 0) < 300000) return;
  return syncOutlook({ force: true, silent: true });
}

export async function syncOutlook({ force = false, silent = false } = {}) {
  if (state.mailSync.busy) return;
  if (desktopOutlook.value && force && (!mailboxReady.value || mailboxBusy.value)) return;
  const sharedBrowser = browserPriority.value && !state.integration.outlook.browserAutoPaused;
  if (!state.integration.outlook.configured && !(force && sharedBrowser)) {
    if (privateServer && !silent) return go("settings");
    if (!silent) open("outlook");
    return;
  }
  const connection = outlookConnection;
  if (force && sharedBrowser) lastPriorityAttempt = Date.now();
  state.mailSync.busy = true;
  state.mailSync.error = null;
  state.mailSync.errorCode = null;
  try {
    const data = await api(`./api/outlook/sync${force ? "?refresh=1" : ""}`);
    if (connection !== outlookConnection) return;
    if (sharedBrowser && data.source === "browser" && data.cached && data.fetchedAt) Object.assign(state.integration.outlook, {
      configured: true, source: "browser", connectionId: data.connectionId, cached: data.cached,
      fetchedAt: data.fetchedAt, browserNeedsLogin: data.warningCode === "OUTLOOK_LOGIN_REQUIRED" ||
        (!force && !data.warningCode && state.integration.outlook.browserNeedsLogin)
    });
    applyOutlookData(data);
    if (sharedBrowser && data.warningCode) state.mailSync.errorCode = data.warningCode;
    if (!silent && !data.warningCode && !data.warnings?.length) toast(`邮件已同步，${data.counts?.unread ?? 0} 封未读`);
  } catch (error) {
    if (connection !== outlookConnection) return;
    if (desktopOutlook.value && error.code === "OUTLOOK_LOGIN_REQUIRED") state.integration.outlook.needsLogin = true;
    if (sharedBrowser) state.integration.outlook.browserNeedsLogin = error.code === "OUTLOOK_LOGIN_REQUIRED";
    state.mailSync.error = error.message;
    state.mailSync.errorCode = error.code || null;
    if (!silent) toast(error.message);
  } finally {
    if (connection === outlookConnection) state.mailSync.busy = false;
  }
}

// The workbench never handles a Microsoft password. The desktop process owns
// the local Outlook window and resolves original messages by snapshot ID.
export async function useMailbox(action, id) {
  if (!desktopOutlook.value || mailboxBusy.value || !["login", "show", "remove", "locate"].includes(action)) return;
  const windowAction = action === "show" || action === "locate";
  if (windowAction && !mailboxReady.value) return;
  if (action === "locate" && !state.mails.some(m => m.id === id)) return;
  const sync = state.mailSync;
  sync.connecting = action;
  sync.error = sync.errorCode = null;
  try {
    await api("./api/desktop/outlook-web" + (windowAction ? "/" + action : ""), {
      method: action === "remove" ? "DELETE" : "POST",
      body: action === "locate" ? { id } : undefined
    });
    if (!windowAction) {
      clearOutlookSnapshot();
      await loadStatus();
      if (state.integration.reachable) toast(action === "login" ? "已连接" : "已断开直接连接", { tone: "success" });
    }
  } catch (error) {
    if (error.code === "OUTLOOK_LOGIN_REQUIRED") state.integration.outlook.needsLogin = true;
    sync.error = error.message;
    sync.errorCode = error.code;
  } finally {
    sync.connecting = null;
  }
}

async function connectOutlook(kind, request) {
  if (state.mailSync.connecting) return;
  state.mailSync.connecting = kind;
  try {
    const data = await request();
    clearOutlookSnapshot();
    state.integration.outlook = { ...state.integration.outlook, ...data.outlook };
    state.mailSync.error = null;
    state.mailSync.errorCode = null;
    close();
    toast(`Outlook 已连接，读到 ${data.counts?.mails ?? 0} 封邮件`);
    await syncOutlook({ silent: true });
  } catch (error) {
    toast(error.message);
    state.mailSync.error = error.message;
    state.mailSync.errorCode = error.code || null;
  } finally {
    state.mailSync.connecting = null;
  }
}

export const loginOutlookBridge = () =>
  connectOutlook("bridge", () => api("./api/integrations/outlook/bridge/login", { method: "POST", body: {} }));

export const connectOutlookLocal = (app) =>
  connectOutlook(app, () => api("./api/integrations/outlook/local/connect", { method: "POST", body: { app } }));

export async function disconnectOutlook() {
  try {
    const data = await api("./api/integrations/outlook", { method: "DELETE" });
    clearOutlookSnapshot();
    state.integration.outlook = { ...state.integration.outlook, ...data.outlook };
    state.mails = demoMails();
    state.events = demoEvents();
    state.mailSync = { busy: false, connecting: null, lastSync: null, error: null, errorCode: null, warnings: [] };
    state.inbox.selected = null;
    state.inbox.readerOpen = false;
    close();
    toast("已断开 Outlook，本机保存的登录信息已删除");
  } catch (error) {
    toast(error.message);
  }
}
