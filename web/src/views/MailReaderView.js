import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../components/Icon.js";
import DesktopOutlook from "../components/DesktopOutlook.js";
import { PageHead } from "../components/ui.js";
import { state, desktop, desktopOutlook, mailboxReady, mailboxBusy, refreshManualPrioritySummary, setManualPrioritySummary } from "../store.js";
import { api } from "../utils.js";
import { messages } from "../messages.js";
import { addPersonalTask, taskBusy } from "../personalTasks.js";
import {
  applyCrawledMails,
  blankReader,
  exportReader,
  fingerprint,
  hasMailBody,
  importInbox,
  mergeMails,
  mergePriorityInbox,
  originalURL,
  preserveOutlookHeaders,
  priorityCanRead,
  priorityHeaderPatch,
  prioritySourceIndex,
  priorities,
  readBackup,
  readerMailHref,
  readerDetailPreview,
  summarizeBatches,
  taskDate,
  translationSource
} from "../mailReader.js";

const endpoint = "/api/mail-reader/";
const detailBusyDelays = [2000, 5000, 12000, 25000, 45000];
function waitForReader(delay, signal) {
  signal.throwIfAborted();
  return new Promise((resolve,reject) => {
    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort",cancel); resolve(); },delay);
    signal.addEventListener("abort",cancel,{once:true});
  });
}
function download(text, file, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default {
  name: "MailReaderView",
  components: { Icon, PageHead, DesktopOutlook, InboxView: defineAsyncComponent(() => import("./InboxView.js")) },
  setup() {
    const data = ref(blankReader()), revision = ref(-1), busy = ref(""), conflict = ref(false);
    const tab = ref("brief"), limit = ref(30), scanMode = ref("merge"), poolFilter = ref("all");
    const query = ref(""), target = ref(state.preferences.language === "en" ? "en" : "zh");
    const question = ref(""), confirm = ref(""), importFile = ref(null), imported = ref(null);
    const manual = reactive({ title: "", date: "", body: "" });
    const prefs = reactive({ focus: "", timezone: "" });
    const sched = reactive({
      loaded: false,
      enabled: false,
      frequency: "daily",
      dailyTime: "08:30",
      timezone: "Asia/Hong_Kong",
      limit: 30,
      autoSummarize: true,
      running: false,
      lastRunAt: "",
      lastOkAt: "",
      lastStatus: "",
      lastMessage: "",
      nextRunAt: ""
    });
    const progress = ref(null), feedback = ref(null), stoppable = ref(false), added = reactive(new Set());
    const en = computed(() => state.preferences.language === "en");
    const t = (zh, english) => en.value ? english : zh;
    const pair = (arr) => arr ? t(...arr) : "";
    const browser = computed(() => !!state.app.browserEnabled);
    const canCollect = computed(() => browser.value || (mailboxReady.value && !mailboxBusy.value));
    const ai = computed(() => !!state.integration.deepseek.configured);
    const pendingRead = reactive(new Map()), readErrors = reactive(new Set());
    const pendingPriority = reactive(new Map()), priorityErrors = reactive(new Set());
    const pendingMarks = computed(() => pendingRead.size + pendingPriority.size);
    const canMarkRead = computed(() => revision.value >= 0 && !busy.value && !conflict.value);
    const locked = computed(() => !canMarkRead.value || pendingMarks.value > 0);
    const selected = computed(() => data.value.mails.filter(m => m.selected));
    const fullBodyCount = computed(() => data.value.mails.filter(hasMailBody).length);
    const desk = ref(null), controls = ref(null);
    const jump = el => { if (el) { el.scrollIntoView({ block: "start" }); el.focus({ preventScroll: true }); } };
    const canLocate = mail => (browser.value || mailboxReady.value) && !!(mail?.sourceOrigin || mail?.sourceKey && !mail.sourceKey.startsWith("inbox:"));
    const externalMail = mail => desktopOutlook.value ? "" : originalURL(mail);
    const byId = computed(() => new Map(data.value.mails.map(m => [m.id, m])));
    const manualMails = computed(() => {
      const summaries = new Map(data.value.results.map(r => [r.id,r.summary]));
      return data.value.mails.filter(m => m.manualPriority === true || pendingPriority.get(m.id) === true)
        .map(m => ({...m, briefSummary:summaries.get(m.id) || ""}));
    });
    const available = computed(() => {
      const q = query.value.trim().toLowerCase();
      return data.value.mails.filter(m => {
        if (poolFilter.value === "selected" && !m.selected) return false;
        if (poolFilter.value === "body" && !hasMailBody(m)) return false;
        return !q || [m.title, m.sender, m.preview, m.body, m.date].some(v => v?.toLowerCase().includes(q));
      });
    });
    const counts = computed(() => {
      const counts = { all: 0, action: 0, attention: 0, optional: 0 };
      for (const r of data.value.results) if (byId.value.has(r.id) && priorities.includes(r.priority)) {
        counts.all++;
        counts[r.priority]++;
      }
      return counts;
    });
    const briefs = computed(() => priorities.flatMap(p => data.value.results
      .filter(r => r.priority === p && byId.value.has(r.id) && (data.value.filter === "all" || data.value.filter === p))));
    const tr = computed(() => data.value.translation);
    const translatedMail = computed(() => translationSource(tr.value, data.value.mails));
    const detailId = computed(() => state.routeParams?.mail || "");
    const priorityTab = computed(() => !detailId.value && state.routeParams?.tab === "priority");
    const priorityIndex = computed(() => prioritySourceIndex(data.value.mails));
    function priorityEntry(row) {
      const [incoming] = importInbox([row]);
      const saved = priorityIndex.value.find(incoming);
      const repair = !!priorityHeaderPatch(saved,incoming);
      return { saved, repair, readable: priorityCanRead(incoming) || !!(saved && priorityCanRead(saved)),
        ready: !!(saved && !repair && priorityCanRead(saved) && (hasMailBody(saved) || !hasMailBody(incoming))) };
    }
    const libraryMail = computed(() => byId.value.get(detailId.value));
    const detailTitle = ref(null), detailResult = ref(null), detailError = ref(null), detailLoading = ref(false);
    const detailNotice = ref(null), detailWait = ref("");
    const detailMail = computed(() => hasMailBody(libraryMail.value) ? libraryMail.value :
      detailResult.value?.id === detailId.value ? detailResult.value : libraryMail.value);
    const detailPreview = computed(() => readerDetailPreview(detailMail.value));
    const firstReadDone = ref(false), refreshNeeded = ref(false);
    watch([revision, () => data.value.mails], ([savedRevision, mails]) => {
      if (savedRevision >= 0 && !refreshNeeded.value) setManualPrioritySummary(savedRevision,mails);
    });
    const detailRequests = new Map(), detailCache = new Map();
    let serial = 0, origin = null, unmounted = false;
    const detailBackHref = computed(() => state.routeParams?.tab === "priority" || (origin?.priority && origin.id === detailId.value)
      ? "#mail-reader?tab=priority" : "#mail-reader");
    const scopes = computed(() => data.value.chatScope === "selected" ? selected.value : data.value.mails);
    const canTranslate = computed(() => selected.value.length === 1 && hasMailBody(selected.value[0]));
    const label = p => ({
      all: t("全部", "All"), action: t("需要处理", "Action"), attention: t("值得关注", "Attention"), optional: t("可略过", "Optional")
    })[p];
    const groups = computed(() => [
      ["brief", "file", t("阅读简报", "Briefs")], ["translation", "translate", t("全文精译", "Translation")], ["chat", "sparkles", t("问问邮件助手", "Ask your mail")]
    ]);
    const coverage = m => hasMailBody(m) ? t("已采集完整原文", "Full text crawled") : t("仅列表预览", "Preview only");
    const mailHeaderLine = m => [m?.sender && (t("发件人：", "From: ") + m.sender), m?.date && (t("时间：", "Date: ") + formatStamp(m.date))].filter(Boolean).join(" · ");
    const tabsForChat = computed(() => [
      t("这周有哪些需要我处理的截止事项？", "Which deadlines need my attention this week?"),
      t("有哪些课程通知或老师需要回复？", "Which course notices need a reply?")
    ]);
    const notify = (zh, english, error = false) => { feedback.value = { copy: [zh, english], error }; };

    function formatStamp(iso, includeYear = false) {
      if (!iso) return "";
      const time = Date.parse(iso);
      if (!Number.isFinite(time)) return iso;
      try {
        return new Intl.DateTimeFormat(en.value ? "en-HK" : "zh-CN", {
          timeZone: data.value.settings?.timezone || "Asia/Hong_Kong",
          ...(includeYear ? {year:"numeric"} : {}), month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(new Date(time));
      } catch {
        return iso;
      }
    }

    function applyScheduleData(raw) {
      if (!raw || typeof raw !== "object") return;
      Object.assign(sched, {
        loaded: true,
        enabled: Boolean(raw.enabled),
        frequency: raw.frequency || "daily",
        dailyTime: raw.dailyTime || "08:30",
        timezone: raw.timezone || data.value.settings?.timezone || "Asia/Hong_Kong",
        limit: [30, 100, 200].includes(raw.limit) ? raw.limit : 30,
        autoSummarize: raw.autoSummarize ?? true,
        running: Boolean(raw.running),
        lastRunAt: raw.lastRunAt || "",
        lastOkAt: raw.lastOkAt || "",
        lastStatus: raw.lastStatus || "",
        lastMessage: raw.lastMessage || "",
        nextRunAt: raw.nextRunAt || ""
      });
    }

    async function readSchedule() {
      try {
        const res = await api(endpoint + "schedule");
        applyScheduleData(res);
      } catch {}
    }

    let controller;
    async function read() {
      const startedAt = revision.value;
      try {
        const snap = await api(endpoint + "state");
        if (!Number.isSafeInteger(snap.revision)) throw new Error("INVALID_BACKUP");
        if (startedAt === revision.value || snap.revision >= revision.value) {
          data.value = readBackup(snap);
          revision.value = snap.revision;
          Object.assign(prefs, data.value.settings);
          conflict.value = false;
        }
      } finally { firstReadDone.value = true; }
      await readSchedule();
    }
    async function commit(next) {
      // Update the visible snapshot only after the server accepts this revision.
      const snap = await api(endpoint + "state", { method: "PUT", body: { ...exportReader(next), revision: revision.value } });
      if (!Number.isSafeInteger(snap.revision) || snap.revision <= revision.value) throw new Error("INVALID_BACKUP");
      data.value = readBackup(snap);
      revision.value = snap.revision;
    }
    function showError(e) {
      if (desktopOutlook.value && e.code === "OUTLOOK_LOGIN_REQUIRED") state.integration.outlook.needsLogin = true;
      if (e.status === 409 && e.code === "MAIL_READER_CONFLICT") {
        conflict.value = true;
        if (desktop) notify("此资料已更新。请载入最新版本后重试。", "This library changed. Load the latest version and try again.", true);
        else notify("采集池已更新（可能刚完成后台定时爬取）。请点击「载入最新版本」。", "Library updated (possibly by scheduled crawl). Load the latest version.", true);
      } else if (e.message === "INVALID_BACKUP" || e instanceof SyntaxError) {
        notify("文件格式不正确，请选择邮件轻读导出的 JSON 备份。", "Choose a valid JSON backup exported from Mail Reader.", true);
      } else {
        const english = messages[e.message] || e.message;
        notify(e.message || "操作失败，请重试。", /[\u3400-\u9fff]/u.test(english || "") ?
          "This action could not finish. " + (e.code ? "(" + e.code + ")" : "Check your connection and try again.") : english || "Please try again.", true);
      }
    }
    async function run(name, fn, canStop = false) {
      if (busy.value || pendingMarks.value || (name !== "load" && (conflict.value || revision.value < 0))) return;
      busy.value = name;
      feedback.value = null;
      progress.value = null;
      controller = new AbortController();
      stoppable.value = canStop;
      try { await fn(controller.signal); }
      catch (e) {
        if (controller.signal.aborted) notify("请求已停止，已保存的结果仍可查看。", "Request stopped. Completed results are saved.");
        else showError(e);
      } finally { busy.value = ""; progress.value = null; stoppable.value = false; controller = undefined; }
    }
    const load = () => run("load", read);

    function onVisibility() {
      if (typeof document !== "undefined" && document.visibilityState === "visible" && !locked.value) {
        read().catch(() => {});
      }
    }
    onMounted(() => {
      load();
      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", onVisibility);
      }
    });
    // Preserve native anchor navigation, including keyboard activation, history
    // and modified clicks. Keep the exact list/tab and the invoking link on return.
    function rememberMail(event, id) {
      if (event.defaultPrevented || event.button > 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      origin = { id, link:event.currentTarget, scroll:window.scrollY, priority:priorityTab.value };
    }
    function backToReader(event) {
      if (event.button > 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (origin?.id === detailId.value) window.history.back();
      else window.location.replace(detailBackHref.value);
    }
    watch(detailId, async (id, previous) => {
      detailNotice.value = null;
      await nextTick();
      if (id) detailTitle.value?.focus({ preventScroll:true });
      else if (previous && origin?.id === previous) {
        const link = origin.link.isConnected ? origin.link : origin.priority && document.querySelector?.(".mr-priority-import");
        link?.focus?.({ preventScroll:true });
        window.scrollTo({ top:origin.scroll });
      }
    }, { immediate:true });

    async function getDetail(id, request) {
      const source = byId.value.get(id);
      const signal = request.abort.signal;
      let response;
      for (let attempt = 0; ; attempt++) {
        try {
          response = await api(endpoint + "detail", { method:"POST", body:{ id }, signal });
          break;
        } catch (error) {
          if (error.code !== "BROWSER_BUSY" || attempt >= detailBusyDelays.length || unmounted || detailId.value !== id) throw error;
          request.retrying = true;
          detailWait.value = id;
          await waitForReader(detailBusyDelays[attempt], signal);
          signal.throwIfAborted();
        }
      }
      if (unmounted) return null;
      const fetched = response.mail;
      if (fetched?.id !== id || ["sourceOrigin","sourceKey","sourceURL"].some(key =>
        source?.[key] && fetched[key] && source[key] !== fetched[key])) {
        throw Object.assign(new Error(), { code:"OUTLOOK_DETAIL_MISMATCH" });
      }
      const mail = preserveOutlookHeaders(fetched,source);
      if (!hasMailBody(mail)) throw Object.assign(new Error(), { code:"OUTLOOK_NO_BODY" });
      const old = byId.value.get(id);
      if (source && (!old || source.sourceKey !== old.sourceKey || source.title !== old.title)) {
        throw Object.assign(new Error(), { code:"MAIL_DETAIL_CHANGED" });
      }
      const displayed = response.cached === false ? { ...mail, temporarilyRead:true } : mail;
      if (old) {
        if (detailCache.size >= 4) detailCache.delete(detailCache.keys().next().value);
        detailCache.set(id, { mail:displayed, sourceKey:old.sourceKey, title:old.title });
      }
      // Opening a preview may have saved its full body on the server. Only
      // advance the library revision if we can account for the entire change.
      if (Number.isSafeInteger(response.revision)) {
        if (old && response.cached !== false && response.previousRevision === revision.value && response.revision >= revision.value && !conflict.value && (!busy.value || busy.value === "load")) {
          data.value.mails = data.value.mails.map(m => m.id === id ? { ...m, ...mail, selected:m.selected, briefRead:m.briefRead, manualPriority:m.manualPriority } : m);
          revision.value = response.revision;
        } else if (response.revision > revision.value) refreshNeeded.value = true;
      }
      return displayed;
    }
    async function loadDetail() {
      const request = ++serial, id = detailId.value, old = libraryMail.value, cached = detailCache.get(id);
      for (const [otherId,pending] of detailRequests) {
        if (otherId !== id && pending.retrying) {
          pending.abort.abort();
          detailRequests.delete(otherId);
        }
      }
      if (detailWait.value !== id) detailWait.value = "";
      detailError.value = null;
      detailResult.value = null;
      detailLoading.value = !!id && !hasMailBody(old);
      if (!id || !firstReadDone.value || hasMailBody(old)) return;
      if (old && cached && cached.sourceKey === old.sourceKey && cached.title === old.title) {
        detailResult.value = cached.mail;
        detailLoading.value = false;
        return;
      }
      // Let previous reads finish so their newly saved revisions are accounted
      // for. A slow response can never replace the message currently displayed.
      let entry = detailRequests.get(id);
      if (!entry) {
        entry = { abort:new AbortController(), retrying:false };
        entry.result = getDetail(id, entry).finally(() => {
          if (detailRequests.get(id) === entry) {
            detailRequests.delete(id);
            if (detailWait.value === id) detailWait.value = "";
          }
        });
        detailRequests.set(id, entry);
      }
      try {
        const mail = await entry.result;
        if (request === serial) detailResult.value = mail;
      } catch (error) {
        if (request === serial) detailError.value = error.code || "UNAVAILABLE";
      } finally {
        if (request === serial) detailLoading.value = false;
      }
    }
    watch([detailId, firstReadDone, () => libraryMail.value?.body], loadDetail, { immediate:true });
    watch([refreshNeeded, busy, conflict, pendingMarks], ([refresh, action, conflicted, marking]) => {
      if (refresh && !action && !conflicted && !marking) { refreshNeeded.value = false; load(); }
    });
    const detailIssue = computed(() => {
      const code = detailError.value;
      if (code === "MAIL_DETAIL_NOT_FOUND") return t("这封邮件已不在采集池中。", "This message is no longer in your library.");
      if (code === "OUTLOOK_LOGIN_REQUIRED" || code === "OUTLOOK_TAB_REQUIRED") return desktop
        ? t("请打开并登录桌面工作台的 Outlook，然后重试。", "Open and sign in to Outlook in the desktop workspace, then retry.")
        : t("请在服务器 Chrome 中打开并登录 Outlook，然后重试。", "Open and sign in to Outlook in server Chrome, then retry.");
      if (code === "MAIL_DETAIL_SOURCE_UNAVAILABLE" || code === "BROWSER_DISABLED") return t("暂时无法连接这封邮件的原始来源。", "The original source for this message is unavailable.");
      if (code === "BROWSER_BUSY" || code === "OUTLOOK_BUSY") return t("Outlook 正在读取其他内容，请稍后重试。", "Outlook is busy reading other content. Retry shortly.");
      if (code === "BROWSER_NOT_READY" || code === "BROWSER_UNAVAILABLE") return t("暂时无法连接 Outlook 阅读服务，请稍后重试。", "The Outlook reader is temporarily unavailable. Retry shortly.");
      if (code === "MAIL_READER_RATE_LIMIT") return t("短时间内读取次数较多，请稍后重试。", "Too many recent reads. Retry shortly.");
      if (code === "OUTLOOK_SEARCH_EMPTY") return t("Outlook 搜索未能唯一定位这封邮件。可以重试，或在 Outlook 中核对原邮件。", "Outlook search could not identify this message. Retry or check the original in Outlook.");
      if (code === "OUTLOOK_BODY_AMBIGUOUS" || code === "OUTLOOK_NONUNIQUE") return t("Outlook 中有多个匹配项，尚未确认哪一封是原邮件。", "Multiple Outlook messages match. The original has not been verified.");
      if (code === "OUTLOOK_DETAIL_MISSING" || code === "OUTLOOK_BODY_MISSING") return t("Outlook 阅读窗尚未显示可核实的完整正文，请重试或打开原邮件。", "The Outlook reading pane has not shown a verifiable full message. Retry or open the original.");
      if (["OUTLOOK_CHANGED","OUTLOOK_LOADING","OUTLOOK_RETURN_LIST","OUTLOOK_LIST_MISSING","OUTLOOK_SEARCH_MISSING"].includes(code)) return t("Outlook 邮件列表或阅读窗仍在切换，请稍后重试。", "The Outlook message list or reading pane is changing. Retry shortly.");
      if (["OUTLOOK_SOURCE_ORIGIN","OUTLOOK_SOURCE_KEY","OUTLOOK_ROUTE","OUTLOOK_ORIGINAL_ROUTE"].includes(code)) return t("请切换到采集这封邮件时使用的 Outlook 邮箱，再重试。", "Switch to the Outlook mailbox where this message was collected, then retry.");
      if (["OUTLOOK_NO_IDENTITY","OUTLOOK_SOURCE_URL","OUTLOOK_SUBJECT_MISSING"].includes(code)) return t("已保存的邮件定位信息不足，请重新采集这封邮件。", "The saved record lacks reliable location details. Collect this message again.");
      if (code === "OUTLOOK_BODY_LIMIT") return t("这封邮件过长，无法在此载入全文。", "This message is too long to load in full here.");
      if (code === "OUTLOOK_NO_BODY") return t("未能从来源读取邮件全文。", "The source did not return the full message.");
      if (code === "OUTLOOK_DETAIL_INCOMPLETE") return t("已找到这封邮件，Outlook 目前只显示了部分正文。可重试或打开原邮件查看。", "Outlook is showing only part of this message. Retry or open the original in Outlook.");
      if (code === "OUTLOOK_DETAIL_MISMATCH" || code === "MAIL_DETAIL_CHANGED") return t("邮件来源已变化，请重新读取。", "The source message changed. Try loading it again.");
      return t("暂时无法载入全文，请检查连接后重试。", "Couldn’t load the full message. Check your connection and retry.");
    });
    onBeforeUnmount(() => {
      unmounted = true;
      serial++;
      for (const entry of detailRequests.values()) entry.abort.abort();
      controller?.abort();
      if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    });
    const stop = () => controller?.abort();
    const post = (path, body, signal) => api(endpoint + path, { method: "POST", body, signal });
    const readMark = {field:"briefRead", path:"read-state", key:"read", pending:pendingRead, errors:readErrors};
    const priorityMark = {field:"manualPriority", path:"priority-state", key:"marked", pending:pendingPriority, errors:priorityErrors};
    const markValue = (id,mark) => mark.pending.get(id) ?? (byId.value.get(id)?.[mark.field] === true);
    const isBriefRead = id => markValue(id,readMark);
    const isManualPriority = id => markValue(id,priorityMark);
    const manualMarkState = id => ({marked:isManualPriority(id), pending:pendingPriority.has(id),
      error:priorityErrors.has(id), disabled:!canMarkRead.value || pendingPriority.has(id)});
    async function toggleMark(id, mark) {
      const mail = byId.value.get(id);
      if (!mail || !canMarkRead.value || mark.pending.has(id)) return;
      const desired = !markValue(id,mark);
      mark.errors.delete(id);
      mark.pending.set(id, desired);
      try {
        const saved = await post(mark.path, { id, [mark.key]:desired });
        if (saved.id !== id || saved[mark.key] !== desired || !Number.isSafeInteger(saved.previousRevision) ||
            !Number.isSafeInteger(saved.revision) || saved.previousRevision < 0 || saved.revision < saved.previousRevision) {
          refreshNeeded.value = true;
          throw new Error("INVALID_MAIL_MARK");
        }
        const current = byId.value.get(id);
        if (current && saved.revision >= revision.value) current[mark.field] = desired;
        if (saved.previousRevision === revision.value) {
          revision.value = saved.revision;
          if (unmounted && !refreshNeeded.value) setManualPrioritySummary(saved.revision,data.value.mails);
        } else if (saved.revision > revision.value) {
          if (unmounted) refreshManualPrioritySummary(saved.revision);
          else refreshNeeded.value = true;
        }
      } catch (e) {
        if (!unmounted) {
          mark.errors.add(id);
          if (e.code === "MAIL_DETAIL_NOT_FOUND" || e.code === "MAIL_READER_CONFLICT") refreshNeeded.value = true;
        }
      } finally {
        mark.pending.delete(id);
      }
    }
    const toggleBriefRead = id => toggleMark(id,readMark);
    const toggleManualPriority = id => toggleMark(id,priorityMark);
    const change = (key, value) => run("save", () => commit({ ...data.value, [key]: value }));

    async function collect(mode, signal) {
      const n = Number(limit.value);
      if (mode === "crawl" || mode === "scan") {
        progress.value = [
          `正在用 Python 从收件箱顶部爬取最新 ${n} 封邮件及完整原文…`,
          `Crawling latest ${n} inbox emails and full text via Python…`
        ];
        const route = mode === "crawl" ? "crawl" : "scan";
        const answer = await post(route, { limit: n }, signal);
        const applied = applyCrawledMails(data.value, answer.mails, {
          mode: scanMode.value,
          selectIncoming: true
        });
        await commit({ ...applied.nextState, coverage: answer.note || "" });
        if (poolFilter.value === "selected" && !applied.totalCrawled) poolFilter.value = "all";
        const zhDetails = [
          `Python 已爬取最新 ${applied.totalCrawled} 封邮件（${applied.bodyCount} 封含完整原文`,
          applied.addedCount ? `新增 ${applied.addedCount} 封` : "",
          applied.upgradedBodyCount ? `补齐旧邮件原文 ${applied.upgradedBodyCount} 封` : "",
          scanMode.value === "replace"
            ? `采集池已替换为这 ${applied.totalCrawled} 封`
            : `已置顶并自动勾选这 ${applied.totalCrawled} 封`
        ].filter(Boolean).join("，") + "）。";
        const enDetails = `Python crawled ${applied.totalCrawled} emails (${applied.bodyCount} with full text; ${applied.addedCount} new, ${applied.upgradedBodyCount} upgraded; ${applied.totalCrawled} selected).`;
        notify(applied.totalCrawled ? zhDetails : (answer.note || "收件箱暂无可采集的邮件。"), enDetails);
        const crawledSet = new Set(applied.crawledIds);
        return data.value.mails.filter(m => crawledSet.has(m.id));
      }
      const answer = await post("current", {}, signal);
      const mails = mergeMails(data.value.mails, answer.mails);
      await commit({ ...data.value, mails, coverage: answer.note || "" });
      const keys = new Set(answer.mails.map(fingerprint));
      notify(answer.note || "已采集当前邮件正文。", "Collected the currently open message body.");
      return mails.filter(m => keys.has(fingerprint(m)));
    }

    function saveSchedule() {
      return run("schedule", async () => {
        const tz = (data.value.settings?.timezone || sched.timezone || "Asia/Hong_Kong").trim();
        const saved = await api(endpoint + "schedule", {
          method: "PUT",
          body: {
            enabled: Boolean(sched.enabled),
            frequency: sched.frequency,
            dailyTime: sched.dailyTime || "08:30",
            timezone: tz,
            limit: Number(sched.limit) || 30,
            autoSummarize: Boolean(sched.autoSummarize)
          }
        });
        applyScheduleData(saved);
        notify(
          saved.enabled
            ? `已开启定时 Python 爬取（下次执行：${formatStamp(saved.nextRunAt)}）。`
            : "已关闭定时 Python 自动爬取。",
          saved.enabled
            ? `Scheduled Python crawl enabled (next run: ${formatStamp(saved.nextRunAt)}).`
            : "Scheduled Python crawl turned off."
        );
      });
    }

    function runScheduleNow() {
      return run("scheduleRun", async signal => {
        progress.value = [
          `正在执行定时 Python 爬取（最新 ${sched.limit} 封含原文${sched.autoSummarize && ai.value ? " + DeepSeek 自动简报" : ""}）…`,
          `Running scheduled Python crawl (${sched.limit} emails with full text)…`
        ];
        // Save current schedule options first so manual trigger uses the visible limit/autoSummarize settings.
        const tz = (data.value.settings?.timezone || sched.timezone || "Asia/Hong_Kong").trim();
        await api(endpoint + "schedule", {
          method: "PUT",
          body: {
            enabled: Boolean(sched.enabled),
            frequency: sched.frequency,
            dailyTime: sched.dailyTime || "08:30",
            timezone: tz,
            limit: Number(sched.limit) || 30,
            autoSummarize: Boolean(sched.autoSummarize)
          },
          signal
        });
        const res = await post("schedule/run", {}, signal);
        applyScheduleData(res.schedule);
        if (res.state && Number.isSafeInteger(res.state.revision)) {
          data.value = readBackup(res.state);
          revision.value = res.state.revision;
          conflict.value = false;
        } else {
          await read();
        }
        notify(
          res.schedule?.lastMessage || "已完成一次 Python 自动爬取。",
          `Python crawl completed (${res.addedCount || 0} new, ${res.upgradedBodyCount || 0} upgraded, ${res.summarizedCount || 0} briefs).`
        );
      });
    }

    function importFlagged(rows = state.mails, event) {
      const link = event?.currentTarget, selection = state.inbox.selected;
      return run("import", async () => {
        const { mails, changed } = mergePriorityInbox(data.value.mails, rows);
        if (changed) await commit({ ...data.value, mails });
        if (link && priorityTab.value && !unmounted && selection === state.inbox.selected && state.route === "mail-reader") {
          const { saved, ready } = priorityEntry(rows[0]);
          if (ready) {
            origin = { id:saved.id, link, scroll:window.scrollY, priority:true };
            window.location.hash = readerMailHref(saved.id);
            return;
          }
        }
        if (changed) notify("已加入阅读工作区。", "Added to the reading workspace.");
        else notify("这些邮件已在阅读工作区。", "These messages are already in the reading workspace.");
      });
    }
    function addManual() {
      if (!manual.body.trim() || manual.body.length > 40000) return;
      return run("manual", async () => {
        const mail = { title: manual.title.trim() || t("粘贴的邮件", "Pasted message"), body: manual.body.trim(),
          date: manual.date.trim(), sender: "", preview: "", capturedAt: new Date().toISOString() };
        await commit({ ...data.value, mails: mergeMails(data.value.mails, [mail]) });
        Object.assign(manual, { title: "", date: "", body: "" });
        notify("正文已加入采集池。", "Message added to your library.");
      });
    }
    function savePrefs() {
      return run("prefs", async () => {
        const timezone = prefs.timezone.trim();
        try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch {
          notify("请输入有效时区，例如 Asia/Hong_Kong。", "Enter a time zone such as Asia/Hong_Kong.", true);
          return;
        }
        await commit({ ...data.value, settings: { timezone, focus: prefs.focus.trim() } });
        sched.timezone = timezone;
        notify("阅读偏好已保存。", "Reading preferences saved.");
      });
    }
    function select(ids, checked) {
      const keys = new Set(ids);
      return change("mails", data.value.mails.map(m => keys.has(m.id) ? { ...m, selected: checked } : m));
    }
    function pickBackup(event) {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      return run("parse", async () => {
        if (file.size > 16 * 1024 * 1024) { notify("备份超过 16 MB。", "The backup exceeds 16 MB.", true); return; }
        imported.value = readBackup(JSON.parse(await file.text()));
        confirm.value = "import";
      });
    }
    async function confirmed() {
      const kind = confirm.value;
      return run("save", async () => {
        if (kind === "import") await commit(imported.value);
        else if (kind === "clear") await commit({ ...blankReader(), settings: data.value.settings });
        else if (kind === "chat") await commit({ ...data.value, chats: [] });
        if (kind !== "chat") {
          detailCache.clear();
          Object.assign(prefs, data.value.settings);
          Object.assign(manual, { title: "", date: "", body: "" });
          added.clear(); query.value = ""; poolFilter.value = "all"; tab.value = "brief";
        }
        question.value = ""; confirm.value = ""; imported.value = null;
        notify("更改已保存。", "Changes saved.");
      });
    }
    function summarize() {
      return run("summary", async signal => {
        const ids = selected.value.map(m => m.id);
        tab.value = "brief";
        await summarizeBatches(ids,
          batch => post("summarize", { ids: batch, language: en.value ? "en" : "zh" }, signal),
          async items => {
            const replaced = new Set(items.map(r => r.id));
            await commit({ ...data.value, results: data.value.results.filter(r => !replaced.has(r.id)).concat(items), filter: "all" });
          }, signal, (from, to, total) => {
            progress.value = ["正在整理第 " + from + "–" + to + " 封，共 " + total + " 封…", "Reading " + from + "–" + to + " of " + total + "…"];
          });
        notify("已整理 " + ids.length + " 封邮件。", "Saved " + ids.length + " reading briefs.");
      }, true);
    }
    function translateMailItem(targetMail, fetchCurrent = false) {
      return run("translation", async signal => {
        const [mail] = fetchCurrent ? await collect("current", signal) : (targetMail ? [targetMail] : selected.value);
        if (!hasMailBody(mail)) { notify("这封邮件尚未爬取完整原文，请先点左侧「Python 爬取最新邮件」。", "Collect the full text of this email first.", true); return; }
        tab.value = "translation";
        progress.value = ["正在翻译邮件全文…", "Translating the full message…"];
        const result = await post("translate", { id: mail.id, language: target.value }, signal);
        signal.throwIfAborted();
        await commit({ ...data.value, translation: { ...result, id:mail.id, originalTitle: mail.title, capturedAt: mail.capturedAt } });
        jump(desk.value);
        notify("全文译文已保存。", "Full translation saved.");
      }, true);
    }
    const translate = (current) => translateMailItem(null, current);
    const translateOne = (mail) => translateMailItem(mail, false);

    function translateFromDetail() {
      const mail = detailMail.value;
      if (!mail) return;
      if (origin?.id === mail.id) window.history.back();
      else window.location.replace("#mail-reader");
      origin = null;
      return translateOne(mail);
    }
    async function locateFromDetail() {
      const mail = detailMail.value;
      await locate(mail);
      if (detailId.value === mail.id) detailNotice.value = feedback.value;
    }

    function locate(mail) {
      return run("locate", async signal => {
        await post("locate", { id: mail.id }, signal);
        if (desktop) notify("已在 Outlook 中打开。返回后可点「读取当前正文」保存邮件。", "Opened in Outlook. Return and choose Read open email to save the body.");
        else notify("已在服务器 Outlook 中定位原邮件。", "Located the original message in server Outlook.");
      });
    }
    function ask(retry = false) {
      const content = retry ? data.value.chats.at(-1)?.content : question.value.trim();
      if (!content || !scopes.value.length) return;
      return run("chat", async signal => {
        if (!retry) {
          await commit({ ...data.value, chats: [...data.value.chats, { id: crypto.randomUUID(), role: "user", content }] });
          question.value = "";
        }
        progress.value = ["正在从所选范围查找依据…", "Checking the messages in scope…"];
        const reply = await post("chat", { question: content, scope: data.value.chatScope, ids: scopes.value.map(m => m.id), language: en.value ? "en" : "zh" }, signal);
        signal.throwIfAborted();
        await commit({ ...data.value, chats: [...data.value.chats, { id: crypto.randomUUID(), role: "assistant", content: reply.content, sourceIds: reply.sourceIds }] });
      }, true);
    }
    function task(r) {
      return run("task", async () => {
        const title = (r.action || byId.value.get(r.id).title).slice(0, 240);
        if (await addPersonalTask(title, taskDate(r.deadline), { priority: r.priority === "action" ? "high" : "normal", note: (r.deadline || "").slice(0, 280) })) {
          added.add(r.id); notify("已加入我的待办。", "Added to your tasks.");
        } else notify("待办尚未保存，请重试。", "The task could not be saved. Try again.", true);
      });
    }
    function exportBriefs() {
      const report = data.value.results.map(r => [label(r.priority) + " · " + byId.value.get(r.id)?.title, r.summary,
        r.action && t("下一步", "Next step") + " · " + r.action, r.deadline && t("截止", "Due") + " · " + r.deadline,
        r.evidence && t("依据", "Evidence") + " · " + r.evidence].filter(Boolean).join("\n"));
      download(report.join("\n\n"), "PolyFlow-mail-briefs.txt");
    }
    const translationText = () => [tr.value.subject, tr.value.originalTitle, tr.value.translation, ...(tr.value.notes || [])].filter(Boolean).join("\n\n");
    async function copyText() {
      try { await navigator.clipboard.writeText(translationText()); notify("已复制译文。", "Translation copied."); }
      catch { notify("未能访问剪贴板，可使用「导出译文」。", "Clipboard unavailable. Use Export translation.", true); }
    }
    return {
      data, desktop, revision, locked, busy, conflict, en, t, pair, browser, ai, selected, fullBodyCount,
      available, byId, counts, briefs, desk, controls, jump, canLocate, label, groups, tab, limit, scanMode,
      poolFilter, query, target, tr, taskBusy, coverage, mailHeaderLine, formatStamp,
      tabsForChat, scopes, canTranslate, manual, prefs, sched, saveSchedule, runScheduleNow,
      feedback, progress, stoppable, confirm, imported, importFile, question, added, load, stop, change, select,
      scan: mode => run(mode, signal => collect(mode, signal)), addManual, importFlagged, savePrefs, pickBackup, confirmed,
      desktopOutlook, mailboxReady, mailboxBusy, canCollect, originalURL: externalMail, locate, summarize,
      translate, translateOne, translateFromDetail, locateFromDetail, detailNotice, ask, task, copyText, exportBriefs,
      canMarkRead, pendingRead, readErrors, isBriefRead, toggleBriefRead,
      manualMails, manualMarkState, pendingPriority, priorityErrors, isManualPriority, toggleManualPriority,
      readerMailHref, rememberMail, backToReader, detailBackHref, detailId, detailMail, detailTitle, priorityTab, priorityEntry,
      detailIssue, detailError, detailLoading, detailWait, detailPreview, loadDetail, hasMailBody, translatedMail,
      exportBackup: () => download(JSON.stringify(exportReader(data.value), null, 2), "PolyFlow-mail-reader.json", "application/json"),
      exportTranslation: () => download(translationText(), "PolyFlow-mail-translation.txt")
    };
  },
  template: /* html */ `
    <div class="page mr-page" data-mail-reader>
      <section v-if="detailId" class="mr-detail" aria-labelledby="mr-message-subject" data-mail-detail>
        <a class="mr-detail-back" :href="detailBackHref" @click="backToReader"><Icon name="left" :size="15"/>{{ t('返回邮件轻读','Back to Mail Reader') }}</a>
        <article class="mr-message">
          <header class="mr-message-head">
            <h1 id="mr-message-subject" ref="detailTitle" tabindex="-1" dir="auto">{{ detailMail?.subject || detailMail?.title || t('邮件原文','Original message') }}</h1>
            <dl v-if="detailMail?.sender || detailMail?.date" class="mr-envelope">
              <template v-if="detailMail.sender"><dt>{{ t('发件人','From') }}</dt><dd dir="auto">{{ detailMail.sender }}</dd></template>
              <template v-if="detailMail.date"><dt>{{ t('时间','Date') }}</dt><dd>{{ formatStamp(detailMail.date, true) }}</dd></template>
            </dl>
          </header>
          <div v-if="hasMailBody(detailMail)" class="mr-message-body" dir="auto">{{ detailMail.body }}</div>
          <div v-else class="mr-message-pending">
            <p v-if="detailLoading" class="mr-status" role="status"><Icon name="refresh" :size="16" class="spin"/>{{ detailWait === detailId ? t('Outlook 正在读取其他内容，稍后自动重试…','Outlook is busy. Retrying automatically…') : t('正在载入邮件全文…','Loading the full message…') }}</p>
            <div v-else-if="detailError" class="mr-detail-error"><p role="alert">{{ detailIssue }}</p><button class="btn" type="button" @click="loadDetail"><Icon name="refresh" :size="15"/>{{ t('重试','Retry') }}</button>
              <a v-if="browser && ['OUTLOOK_LOGIN_REQUIRED','OUTLOOK_TAB_REQUIRED'].includes(detailError)" class="mr-link" href="/api/browser/ticket" target="_blank" rel="noopener noreferrer">{{ t('打开服务器 Chrome','Open server Chrome') }} <Icon name="external" :size="13"/></a>
            </div>
            <section v-if="detailPreview" class="mr-preview"><h2>{{ t('列表预览','Message preview') }}</h2><p dir="auto">{{ detailPreview }}</p></section>
          </div>
          <p v-if="detailMail?.temporarilyRead" class="mr-muted">{{ t('采集池已满，本次全文仅供临时阅读。','Your library is full. This copy is available for this reading session.') }}</p>
          <footer v-if="detailMail && (originalURL(detailMail) || canLocate(detailMail) || (ai && hasMailBody(detailMail) && !detailMail.temporarilyRead))" class="mr-message-foot">
            <button v-if="ai && hasMailBody(detailMail) && !detailMail.temporarilyRead" class="mr-link" :disabled="locked" @click="translateFromDetail"><Icon name="translate" :size="14"/>{{ t('全文精译','Translate full text') }}</button>
            <a v-if="originalURL(detailMail)" class="mr-link" :href="originalURL(detailMail)" target="_blank" rel="noopener noreferrer">{{ t('在 Outlook 中打开','Open in Outlook') }} <Icon name="external" :size="13"/></a>
            <button v-else-if="canLocate(detailMail)" class="mr-link" :disabled="locked || !canCollect" @click="locateFromDetail">{{ desktop ? t('在 Outlook 中打开','Open in Outlook') : t('在服务器 Outlook 中定位原邮件','Locate original in server Outlook') }}</button>
            <p v-if="detailNotice" class="mr-muted" role="status">{{ pair(detailNotice.copy) }}
              <a v-if="browser && !detailNotice.error" class="mr-link" href="/api/browser/ticket" target="_blank" rel="noopener noreferrer">{{ t('打开服务器 Chrome','Open server Chrome') }} <Icon name="external" :size="13"/></a>
            </p>
          </footer>
        </article>
      </section>
      <div v-show="!detailId">
      <PageHead :title="t('邮件轻读','Mail Reader')">
        <button v-if="!priorityTab" class="btn mr-mobile-link" @click="jump(desk)"><Icon name="file" :size="14"/>{{ t('跳至阅读区','Jump to reading desk') }}</button>
        <a v-if="!priorityTab && browser" class="btn ghost" href="/api/browser/ticket" target="_blank" rel="noopener noreferrer"><Icon name="external" :size="15"/>{{ t('打开服务器 Chrome','Open server Chrome') }}</a>
      </PageHead>
      <nav class="mr-workspace-switch" :aria-label="t('邮件工作区','Mail workspaces')">
        <a href="#mail-reader" :aria-current="!priorityTab ? 'page' : undefined">{{ t('阅读工作区','Reading workspace') }}</a>
        <a href="#mail-reader?tab=priority" :aria-current="priorityTab ? 'page' : undefined"><Icon name="flag" :size="14"/>{{ t('重点邮件','Priority mail') }}</a>
      </nav>

      <div v-if="feedback || progress || revision < 0" class="mr-notice" :class="{error: feedback?.error}" role="status" aria-live="polite">
        <span>{{ pair(progress) || pair(feedback?.copy) || t('正在载入邮件轻读…','Loading Mail Reader…') }}</span>
        <button v-if="conflict || (revision < 0 && !busy)" class="mr-link" @click="load">{{ t('载入最新版本','Load latest version') }}</button>
        <button v-if="stoppable" class="mr-link" @click="stop">{{ t('停止请求','Stop request') }}</button>
      </div>
      <KeepAlive>
        <InboxView v-if="priorityTab" :reader-entry="priorityEntry" :import-locked="locked"
          :manual-mails="manualMails" :manual-mark-state="manualMarkState" @toggle-manual="toggleManualPriority"
          @import-mail="(row,event) => importFlagged([row],event)" @import-batch="rows => importFlagged(rows)" @open-mail="rememberMail" />
      </KeepAlive>
      <div v-if="confirm && !priorityTab" class="mr-confirm" role="alert">
        <strong>{{ confirm === 'clear' ? t('清空邮件、简报、译文和聊天记录？','Clear all collected mail, briefs, translations and chats?') : confirm === 'chat' ? t('清空问答记录？','Clear chat history?') : t('用备份替换当前采集池和阅读记录？','Replace this library and reading history with the backup?') }}</strong>
        <p v-if="confirm === 'import'">{{ t('备份邮件','Messages in backup') }} · {{ imported?.mails.length }}</p>
        <div class="mr-actions"><button class="btn ghost" :disabled="!!busy" @click="confirm=''; imported=null">{{ t('取消','Cancel') }}</button><button class="btn primary" :disabled="locked" @click="confirmed">{{ t('确认','Confirm') }}</button></div>
      </div>
      <div v-show="!priorityTab" class="mr-layout">
        <div class="mr-controls" ref="controls" tabindex="-1">
          <section class="mr-card">
            <header class="mr-section"><span class="mr-step">01</span><h2>{{ t('采集邮件（含完整原文）','Collect messages (full text)') }}</h2><Icon name="mail"/></header>
            <DesktopOutlook v-if="desktopOutlook" reader :blocked="locked"/>
            <div v-if="!desktop || mailboxReady" class="mr-scan">
              <button class="btn primary" :disabled="locked || !canCollect" @click="scan('crawl')"><Icon name="refresh" :class="{spin:busy==='crawl'}" :size="15"/>{{ desktop ? t('爬取最新邮件（含原文）','Crawl emails (full text)') : t('Python 爬取最新邮件（含原文）','Python crawl Outlook (full text)') }}</button>
              <select v-model="limit" :aria-label="t('爬取数量','Crawl limit')" :disabled="locked"><option v-for="n in [30,100,200]" :value="n">{{ n }} {{ t('封','emails') }}</option></select>
            </div>
            <div v-if="!desktop || mailboxReady" class="mr-scan-mode">
              <label><span>{{ t('采集方式','Mode') }}</span>
                <select v-model="scanMode" :disabled="locked">
                  <option value="merge">{{ t('合并保留历史，并仅勾选本次','Merge & select this batch') }}</option>
                  <option value="replace">{{ t('仅保留本次最新 ' + limit + ' 封（清理旧列表）','Keep only latest ' + limit + ' emails') }}</option>
                </select>
              </label>
            </div>
            <div v-if="!desktop || mailboxReady" class="mr-collect-two">
              <button class="btn mr-current" :disabled="locked || !canCollect" @click="scan('current')"><Icon name="file" :size="14"/>{{ t(desktop ? '读取当前正文' : '读取当前打开邮件','Read open email') }}</button>
            </div>

            <div v-if="browser" class="mr-schedule-box">
              <div class="mr-schedule-head">
                <span class="mr-schedule-title"><Icon name="clock" :size="15"/>{{ t('Python 每日定时自动爬取','Scheduled Python auto-crawl') }}</span>
                <label class="mr-switch">
                  <input type="checkbox" v-model="sched.enabled" :disabled="locked" @change="saveSchedule">
                  <span class="mr-pill" :class="{on: sched.enabled}">{{ sched.enabled ? t('已开启','Active') : t('未开启','Off') }}</span>
                </label>
              </div>
              <div class="mr-schedule-grid">
                <label>{{ t('频率','Frequency') }}
                  <select v-model="sched.frequency" :disabled="locked">
                    <option value="daily">{{ t('每天一次','Once daily') }}</option>
                    <option value="12h">{{ t('每 12 小时','Every 12 hours') }}</option>
                    <option value="6h">{{ t('每 6 小时','Every 6 hours') }}</option>
                  </select>
                </label>
                <label v-if="sched.frequency === 'daily'">{{ t('每日时间','Time (HKT)') }}
                  <input type="time" v-model="sched.dailyTime" :disabled="locked">
                </label>
                <label>{{ t('每次爬取','Batch size') }}
                  <select v-model="sched.limit" :disabled="locked">
                    <option v-for="n in [30,100,200]" :value="n">{{ n }} {{ t('封原文','emails') }}</option>
                  </select>
                </label>
              </div>
              <label class="mr-schedule-check">
                <input type="checkbox" v-model="sched.autoSummarize" :disabled="locked">
                <span>{{ t('爬到新邮件后自动用 DeepSeek 生成阅读简报','Auto-generate DeepSeek briefs for newly crawled mail') }}</span>
              </label>
              <div class="mr-schedule-actions">
                <button class="btn" :disabled="locked" @click="saveSchedule">{{ t('保存定时设置','Save schedule') }}</button>
                <button class="btn ghost" :disabled="locked || !canCollect" @click="runScheduleNow"><Icon name="refresh" :class="{spin:busy==='scheduleRun'}" :size="14"/>{{ t('立即爬一次并整理','Run now') }}</button>
              </div>
              <p v-if="sched.enabled && sched.nextRunAt" class="mr-schedule-meta">
                {{ t('下次自动爬取：','Next crawl: ') }}<strong>{{ formatStamp(sched.nextRunAt) }}</strong>
              </p>
              <p v-if="sched.lastMessage" class="mr-schedule-meta" :class="{err: sched.lastStatus === 'error'}">
                {{ t('上次记录','Last run') }}<template v-if="sched.lastRunAt"> ({{ formatStamp(sched.lastRunAt) }})</template>：{{ sched.lastMessage }}
              </p>
            </div>

            <p v-if="!browser && !desktopOutlook" class="mr-muted mr-top">{{ t('当前模式支持粘贴邮件、导入重点邮件和备份。','In this mode, paste a message, import flagged mail or restore a backup.') }}</p>
            <div class="mr-disclosures">
              <details><summary><Icon name="plus" :size="15"/>{{ t('手动粘贴邮件','Paste an email') }}<span>＋</span></summary>
                <form class="mr-form" @submit.prevent="addManual"><label>{{ t('标题','Subject') }}<input v-model="manual.title" maxlength="500"></label>
                  <label>{{ t('发件日期（可选）','Date sent (optional)') }}<input v-model="manual.date" maxlength="160"></label>
                  <label>{{ t('正文（最多 40,000 字符）','Body (up to 40,000 characters)') }}<textarea v-model="manual.body" rows="5" required maxlength="40000"></textarea></label>
                  <button class="btn primary" :disabled="locked || !manual.body.trim()">{{ t('加入采集池','Add to library') }}</button></form>
              </details>
              <details><summary><Icon name="settings" :size="15"/>{{ t('关注偏好','Reading preferences') }}<span>＋</span></summary>
                <form class="mr-form" @submit.prevent="savePrefs"><label>{{ t('重点关注事项','Reading focus') }}<textarea v-model="prefs.focus" maxlength="2000" rows="2" :placeholder="t('例如作业、考试和需要回复的邮件','For example, assignments, exams and requests to reply')"></textarea></label>
                  <label>{{ t('时区','Time zone') }}<input v-model="prefs.timezone" required maxlength="100" placeholder="Asia/Hong_Kong"></label><button class="btn" :disabled="locked">{{ t('保存偏好','Save preferences') }}</button></form>
              </details>
              <details><summary><Icon name="download" :size="15"/>{{ t('备份与恢复','Backup and restore') }}<span>＋</span></summary>
                <div class="mr-actions"><input type="file" hidden ref="importFile" accept=".json,application/json" @change="pickBackup">
                  <button class="btn" :disabled="locked" @click="importFile.click()">{{ t('导入备份 JSON','Import JSON') }}</button>
                  <button class="btn" :disabled="revision < 0" @click="exportBackup">{{ t('导出完整备份','Export backup') }}</button></div>
              </details></div>
          </section>
          <section class="mr-card">
            <header class="mr-section"><span class="mr-step">02</span><h2>{{ t('选择与原文预览','Select & view original') }}</h2><small>{{ selected.length }} / {{ data.mails.length }}</small></header>
            <div v-if="data.mails.length" class="mr-pool-pills" role="group" :aria-label="t('采集池筛选','Library filter')">
              <button :class="{on: poolFilter === 'all'}" @click="poolFilter = 'all'">{{ t('全部','All') }} <small>{{ data.mails.length }}</small></button>
              <button :class="{on: poolFilter === 'selected'}" @click="poolFilter = 'selected'">{{ t('已勾选','Selected') }} <small>{{ selected.length }}</small></button>
              <button :class="{on: poolFilter === 'body'}" @click="poolFilter = 'body'">{{ t('已爬原文','Full text') }} <small>{{ fullBodyCount }}</small></button>
            </div>
            <label class="mr-search"><Icon name="search" :size="15"/><input v-model="query" type="search" :placeholder="t('搜索标题、发件人或邮件原文','Search subject, sender or full text')" :aria-label="t('搜索采集池','Search library')"></label>
            <div class="mr-list-tools"><label><input type="checkbox" :checked="!!available.length && available.every(m=>m.selected)" :indeterminate="available.some(m=>m.selected) && available.some(m=>!m.selected)" :disabled="locked || !available.length" @change="select(available.map(m=>m.id),$event.target.checked)">{{ query.trim() || poolFilter !== 'all' ? t('全选当前列表','Select visible') : t('全选','Select all') }}</label><span>{{ t('已选','Selected') }} {{ selected.length }} / {{ data.mails.length }}</span></div>
            <div class="mr-list">
              <div v-for="m in available" :key="m.id" :id="'reader-mail-' + m.id" class="mr-source">
                <input type="checkbox" :checked="m.selected" :disabled="locked" :aria-label="t('勾选 ','Select ')+m.title" @change="select([m.id],$event.target.checked)">
                <a class="mr-source-link" :href="readerMailHref(m.id)" @click="rememberMail($event,m.id)">
                  <span class="mr-source-title"><span>{{ m.title }}</span><small><i :class="{full:hasMailBody(m)}"></i>{{ coverage(m) }}<template v-if="m.sender"> · {{ m.sender }}</template><template v-if="m.date"> · {{ formatStamp(m.date) }}</template></small></span>
                  <Icon name="chevron" :size="13"/>
                </a>
              </div>
              <p v-if="!available.length" class="mr-empty-sm">{{ query || poolFilter !== 'all' ? t('当前筛选下没有匹配的邮件。','No matching messages in this filter.') : t('点击上方「Python 爬取最新邮件」开始。','Click Python crawl above to begin.') }}</p>
            </div>
            <button v-if="data.mails.length || data.chats.length || data.translation" class="mr-delete" :disabled="locked" @click="confirm='clear'">{{ t('清空阅读资料','Clear reader data') }}</button>
          </section>
          <section class="mr-card">
            <header class="mr-section"><span class="mr-step">03</span><h2>{{ t('交给 DeepSeek','Read with DeepSeek') }}</h2><Icon name="sparkles"/></header>
            <p class="mr-muted">{{ ai ? t('基于已爬取的完整邮件原文整理行动清单、全文精译或针对细节提问。','Summaries, translations and answers use the crawled full email text in scope.') : desktop ? $t('请在连接与设置中启用 DeepSeek。') : t('服务器配置 DeepSeek 后可整理、翻译或问答。','Configure DeepSeek on the server to generate briefs, translations and answers.') }}</p>
            <button class="btn primary mr-main-action" :disabled="locked || !ai || !selected.length" @click="summarize"><Icon name="sparkles" :size="16"/>{{ t('整理勾选邮件','Summarize selection') }}<span>{{ selected.length }}</span></button>
            <label class="mr-target">{{ t('翻译为','Translate to') }}<select v-model="target" :disabled="locked"><option value="zh">{{ t('简体中文','Simplified Chinese') }}</option><option value="en">{{ t('英文','English') }}</option></select></label>
            <div class="mr-trans-actions"><button class="btn" :disabled="locked || !ai || !canTranslate" @click="translate(false)">{{ t('翻译勾选的 1 封正文','Translate one selected body') }}</button>
              <button v-if="!desktop || mailboxReady" class="btn" :disabled="locked || !ai || !canCollect" @click="translate(true)">{{ t('读取并翻译当前邮件','Read and translate open email') }}</button></div>
          </section>
        </div>

        <section class="mr-desk" ref="desk" tabindex="-1">
          <div class="mr-desk-top"><div><span class="mr-kicker"><Icon name="sparkles" :size="15"/> DeepSeek</span><h2>{{ t('阅读工作区','Reading desk') }}</h2></div><button class="mr-mobile-link mr-back" @click="jump(controls)">{{ t('回到采集池','Back to collection') }} ↑</button><span class="mr-desk-icon" aria-hidden="true"><Icon name="mail" :size="46"/></span></div>
          <div class="mr-tabs" role="group" :aria-label="t('阅读视图','Reading view')"><button v-for="[key,icon,text] in groups" :key="key" :aria-pressed="tab===key" :class="{on:tab===key}" @click="tab=key"><Icon :name="icon" :size="15"/>{{ text }}</button></div>
          <div v-if="tab==='brief'" class="mr-pane">
            <header class="mr-pane-head"><h3>{{ t('阅读简报','Reading briefs') }}</h3><button class="mr-link" :disabled="!counts.all" @click="exportBriefs"><Icon name="download" :size="14"/>{{ t('导出文本','Export text') }}</button></header>
            <div class="mr-filters"><button v-for="p in ['all','action','attention','optional']" :key="p" :class="[p,{on:data.filter===p}]" :aria-pressed="data.filter===p" :disabled="locked" @click="change('filter',p)"><i v-if="p!=='all'"></i>{{ label(p) }}<small>{{ counts[p] }}</small></button></div>
            <div v-if="!briefs.length" class="mr-empty"><Icon name="file" :size="26"/><strong>{{ counts.all ? t('此分类暂无简报','No briefs in this category') : t('还没有阅读简报','Your briefs will appear here') }}</strong><p v-if="!counts.all">{{ t('点击左侧「Python 爬取最新邮件」后再点「整理勾选邮件」。','Crawl latest messages, then choose Summarize selection.') }}</p></div>
            <article v-for="r in briefs" :key="r.id" class="mr-brief" :class="r.priority">
              <div class="mr-brief-meta">
                <span class="mr-badge"><i></i>{{ label(r.priority) }}</span>
                <small class="mr-brief-cov"><i class="mr-cov-dot" :class="{full:hasMailBody(byId.get(r.id))}"></i>{{ coverage(byId.get(r.id)) }}<template v-if="!hasMailBody(byId.get(r.id)) && r.confidence==='low'"> · {{ t('需爬取原文核实','Crawl full text to verify') }}</template></small>
              </div>
              <h4><a class="mr-subject-link" :href="readerMailHref(r.id)" @click="rememberMail($event,r.id)">{{ byId.get(r.id).title }}</a></h4>
              <p v-if="mailHeaderLine(byId.get(r.id))" class="mr-brief-sender">{{ mailHeaderLine(byId.get(r.id)) }}</p>
              <p class="mr-summary">{{ r.summary }}</p>
              <div v-if="r.action || r.deadline" class="mr-facts"><p v-if="r.action"><strong>{{ t('下一步','Next step') }}</strong>{{ r.action }}</p><p v-if="r.deadline"><strong>{{ t('截止','Due') }}</strong>{{ r.deadline }}</p></div>
              <details v-if="r.evidence" class="mr-cite">
                <summary>{{ t('查看简报依据','View evidence') }}</summary>
                <blockquote>{{ r.evidence }}</blockquote>
              </details>
              <div class="mr-brief-actions">
                <div class="mr-actions">
                  <button class="mr-task" :disabled="locked || taskBusy || added.has(r.id)" @click="task(r)"><Icon :name="added.has(r.id)?'check':'plus'" :size="13"/>{{ added.has(r.id) ? t('已加入待办','Task added') : t('加入我的待办','Add to my tasks') }}</button>
                  <button v-if="hasMailBody(byId.get(r.id)) && ai" class="mr-task" :disabled="locked" @click="translateOne(byId.get(r.id))"><Icon name="translate" :size="13"/>{{ t('全文精译','Translate full text') }}</button>
                  <button type="button" class="mr-task mr-read-toggle" :aria-pressed="isBriefRead(r.id)"
                    :aria-label="t('标记已读','Mark as read') + ' · ' + byId.get(r.id).title"
                    :title="isBriefRead(r.id) ? t('标为未读','Mark as unread') : t('标记已读','Mark as read')"
                    :disabled="!canMarkRead" :aria-disabled="!canMarkRead || pendingRead.has(r.id)" @click="toggleBriefRead(r.id)">
                    <Icon :name="isBriefRead(r.id) ? 'check' : 'mail'" :size="13"/>{{ isBriefRead(r.id) ? t('已读','Read') : t('标记已读','Mark as read') }}
                  </button>
                  <button type="button" class="mr-task mr-priority-toggle" :aria-pressed="isManualPriority(r.id)"
                    :aria-label="t('标记为重点','Mark as priority') + ' · ' + byId.get(r.id).title"
                    :title="isManualPriority(r.id) ? t('取消重点标记','Remove priority mark') : t('标记为重点','Mark as priority')"
                    :disabled="!canMarkRead" :aria-disabled="!canMarkRead || pendingPriority.has(r.id)" :aria-busy="pendingPriority.has(r.id)" @click="toggleManualPriority(r.id)">
                    <Icon :name="pendingPriority.has(r.id) ? 'refresh' : 'flag'" :class="{spin:pendingPriority.has(r.id)}" :size="13"/>
                    {{ pendingPriority.has(r.id) ? t('保存中…','Saving…') : isManualPriority(r.id) ? t('已标为重点','Marked as priority') : t('标记为重点','Mark as priority') }}
                  </button>
                  <small v-if="readErrors.has(r.id)" class="mr-read-error" role="status">{{ t('已读状态未保存，请重试。','Read status wasn’t saved. Try again.') }}</small>
                  <small v-if="priorityErrors.has(r.id)" class="mr-read-error" role="status">{{ t('重点标记未保存，请重试。','Priority mark wasn’t saved. Try again.') }}</small>
                </div>
                <a class="mr-link" :href="readerMailHref(r.id)" @click="rememberMail($event,r.id)">{{ t('阅读原文','Read full message') }} <Icon name="chevron" :size="13"/></a>
              </div>
            </article>
          </div>

          <div v-else-if="tab==='translation'" class="mr-pane"><header class="mr-pane-head"><h3>{{ t('全文精译','Full translation') }}</h3><div v-if="tr" class="mr-actions"><button class="mr-link" @click="copyText">{{ t('复制译文','Copy') }}</button><button class="mr-link" @click="exportTranslation"><Icon name="download" :size="14"/>{{ t('导出译文','Export') }}</button></div></header>
            <div v-if="tr" class="mr-translation"><h4><a v-if="translatedMail" class="mr-subject-link" :href="readerMailHref(translatedMail.id)" @click="rememberMail($event,translatedMail.id)">{{ tr.subject || tr.originalTitle }}</a><template v-else>{{ tr.subject || tr.originalTitle }}</template></h4><p class="mr-muted">{{ t('原文标题','Original subject') }} · <a v-if="translatedMail" class="mr-link" :href="readerMailHref(translatedMail.id)" @click="rememberMail($event,translatedMail.id)">{{ tr.originalTitle }}</a><template v-else>{{ tr.originalTitle }}</template></p><p class="mr-prose">{{ tr.translation }}</p>
              <div v-if="tr.notes?.length" class="mr-notes"><strong>{{ t('译注','Translator’s notes') }}</strong><ul><li v-for="(n,i) in tr.notes" :key="i">{{ n }}</li></ul></div></div>
            <div v-else class="mr-empty"><Icon name="translate" :size="27"/><strong>{{ t('尚无全文译文','No translation yet') }}</strong><p>{{ t('直接点击任一简报卡片上的「全文精译」，或在左侧勾选一封已爬取原文的邮件翻译。','Click Translate full text on any brief card, or select one full-text message on the left.') }}</p></div>
          </div>

          <div v-else class="mr-pane"><header class="mr-pane-head"><h3>{{ t('问问邮件助手','Ask your mail') }}</h3><button class="mr-link" :disabled="locked || !data.chats.length" @click="confirm='chat'">{{ t('清空对话','Clear chat') }}</button></header>
            <label class="mr-target">{{ t('参考范围','Use messages from') }}<select :value="data.chatScope" :disabled="locked" @change="change('chatScope',$event.target.value)"><option value="all">{{ t('全部已保存邮件','All saved mail') }}</option><option value="selected">{{ t('仅勾选邮件','Selected only') }}</option></select></label>
            <div class="mr-chatlog" aria-live="polite"><article v-for="(msg,i) in data.chats" :key="msg.id||i" :class="['mr-bubble',msg.role]"><small>{{ msg.role==='user' ? t('我','You') : 'DeepSeek' }}</small><p>{{ msg.content }}</p>
              <p v-for="id in (msg.sourceIds || []).filter(id=>byId.has(id))" :key="id" class="mr-chat-source"><span>{{ t('依据','Source') }}</span> <a class="mr-link" :href="readerMailHref(id)" @click="rememberMail($event,id)">{{ byId.get(id).title }}</a></p></article></div>
            <button v-if="data.chats.at(-1)?.role==='user' && !busy" class="mr-link mr-retry" :disabled="locked || !ai || !scopes.length" @click="ask(true)"><Icon name="refresh" :size="14"/>{{ t('重试上一问','Retry last question') }}</button>
            <div class="mr-suggestions"><button v-for="suggestion in tabsForChat" :key="suggestion" @click="question=suggestion">{{ suggestion }}</button></div>
            <form class="mr-composer" @submit.prevent="ask()"><textarea v-model="question" maxlength="4000" rows="3" :aria-label="t('向邮件助手提问','Ask about your mail')" :placeholder="t('根据已采集邮件原文提问…','Ask a question about the collected messages…')" @keydown.enter="($event.ctrlKey || $event.metaKey) && ($event.preventDefault(), ask())"></textarea>
              <div><small>⌘ / Ctrl + Enter</small><button class="btn primary" :disabled="locked || !ai || !scopes.length || !question.trim()">{{ t('发送','Send') }}<Icon name="arrow" :size="14"/></button></div></form>
          </div>
        </section>
      </div>
      </div>
    </div>`
};
