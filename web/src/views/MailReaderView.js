import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../components/Icon.js";
import { PageHead } from "../components/ui.js";
import { state } from "../store.js";
import { api } from "../utils.js";
import { addPersonalTask, taskBusy } from "../personalTasks.js";
import { blankReader, exportReader, fingerprint, importInbox, mergeMails, originalURL, priorities, readBackup, summarizeBatches, taskDate } from "../mailReader.js";

const endpoint = "/api/mail-reader/";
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
  components: { Icon, PageHead },
  setup() {
    const data = ref(blankReader()), revision = ref(-1), busy = ref(""), conflict = ref(false);
    const tab = ref("brief"), limit = ref(100), query = ref(""), target = ref(state.preferences.language === "en" ? "en" : "zh");
    const question = ref(""), confirm = ref(""), importFile = ref(null), imported = ref(null);
    const manual = reactive({ title: "", date: "", body: "" });
    const prefs = reactive({ focus: "", timezone: "" });
    const progress = ref(null), feedback = ref(null), stoppable = ref(false), added = reactive(new Set());
    const en = computed(() => state.preferences.language === "en");
    const t = (zh, english) => en.value ? english : zh;
    const pair = (arr) => arr ? t(...arr) : "";
    const browser = computed(() => !!state.app.browserEnabled);
    const ai = computed(() => !!state.integration.deepseek.configured);
    const locked = computed(() => revision.value < 0 || !!busy.value || conflict.value);
    const selected = computed(() => data.value.mails.filter(m => m.selected));
    const desk = ref(null), controls = ref(null);
    const jump = el => { if (el) { el.scrollIntoView({ block: "start" }); el.focus({ preventScroll: true }); } };
    const canLocate = mail => browser.value && !!(mail?.sourceOrigin || mail?.sourceKey && !mail.sourceKey.startsWith("inbox:"));
    const byId = computed(() => new Map(data.value.mails.map(m => [m.id, m])));
    const available = computed(() => {
      const q = query.value.trim().toLowerCase();
      return data.value.mails.filter(m => !q || [m.title, m.sender, m.preview, m.body, m.date].some(v => v?.toLowerCase().includes(q)));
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
    const scopes = computed(() => data.value.chatScope === "selected" ? selected.value : data.value.mails);
    const canTranslate = computed(() => selected.value.length === 1 && !!selected.value[0].body);
    const label = p => ({
      all: t("全部", "All"), action: t("需要处理", "Action"), attention: t("值得关注", "Attention"), optional: t("可略过", "Optional")
    })[p];
    const groups = computed(() => [
      ["brief", "file", t("阅读简报", "Briefs")], ["translation", "translate", t("全文精译", "Translation")], ["chat", "sparkles", t("问问邮件助手", "Ask your mail")]
    ]);
    const coverage = m => m?.body ? t("已采集正文", "Full text") : t("仅列表预览", "Preview only");
    const mailText = m => [m?.sender, m?.date, m?.body || m?.preview].filter(Boolean).join("\n\n");
    const tabsForChat = computed(() => [
      t("这周有哪些需要我处理的截止事项？", "Which deadlines need my attention this week?"),
      t("有哪些课程通知或老师需要回复？", "Which course notices need a reply?")
    ]);
    const notify = (zh, english, error = false) => { feedback.value = { copy: [zh, english], error }; };
    let controller;
    async function read() {
      const snap = await api(endpoint + "state");
      if (!Number.isSafeInteger(snap.revision)) throw new Error("INVALID_BACKUP");
      data.value = readBackup(snap);
      revision.value = snap.revision;
      Object.assign(prefs, data.value.settings);
      conflict.value = false;
    }
    async function commit(next) {
      // Update the visible snapshot only after the server accepts this revision.
      const snap = await api(endpoint + "state", { method: "PUT", body: { ...exportReader(next), revision: revision.value } });
      if (!Number.isSafeInteger(snap.revision) || snap.revision <= revision.value) throw new Error("INVALID_BACKUP");
      data.value = readBackup(snap);
      revision.value = snap.revision;
    }
    function showError(e) {
      if (e.status === 409 && e.code === "MAIL_READER_CONFLICT") {
        conflict.value = true;
        notify("此资料已在另一台设备更新。请载入最新版本后重试。", "Another device updated this library. Load the latest version and try again.", true);
      } else if (e.message === "INVALID_BACKUP" || e instanceof SyntaxError) {
        notify("文件格式不正确，请选择邮件轻读导出的 JSON 备份。", "Choose a valid JSON backup exported from Mail Reader.", true);
      } else {
        notify(e.message || "操作失败，请重试。", /[\u3400-\u9fff]/u.test(e.message || "") ?
          "This action could not finish. " + (e.code ? "(" + e.code + ")" : "Check your connection and try again.") : e.message || "Please try again.", true);
      }
    }
    async function run(name, fn, canStop = false) {
      if (busy.value || (name !== "load" && (conflict.value || revision.value < 0))) return;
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
    onMounted(load);
    // Follow a workspace assistant citation even when the mail library loads after navigation.
    watch(() => {
      const id = state.routeParams?.mail;
      return id && byId.value.has(id) ? id : null;
    }, async id => {
      if (!id) return;
      query.value = "";
      await nextTick();
      const details = document.getElementById("reader-mail-" + id);
      if (details) {
        details.open = true;
        details.scrollIntoView({ block: "center" });
        details.querySelector("summary")?.focus({ preventScroll: true });
      }
    }, { immediate: true });
    onBeforeUnmount(() => controller?.abort());
    const stop = () => controller?.abort();
    const post = (path, body, signal) => api(endpoint + path, { method: "POST", body, signal });
    const change = (key, value) => run("save", () => commit({ ...data.value, [key]: value }));
    async function collect(mode, signal) {
      const answer = await post(mode, mode === "scan" ? { limit: Number(limit.value) } : {}, signal);
      const mails = mergeMails(data.value.mails, answer.mails);
      await commit({ ...data.value, mails, coverage: answer.note || "" });
      const keys = new Set(answer.mails.map(fingerprint));
      notify(answer.note || "已采集邮件。", mode === "scan" ? "Collected " + keys.size + " list previews." : "Collected the currently open message body.");
      return mails.filter(m => keys.has(fingerprint(m)));
    }
    function importFlagged() {
      return run("import", async () => {
        const incoming = importInbox(state.mails);
        await commit({ ...data.value, mails: mergeMails(data.value.mails, incoming) });
        notify("已合并重点邮件。", "Flagged messages merged into the library.");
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
          Object.assign(prefs, data.value.settings);
          Object.assign(manual, { title: "", date: "", body: "" });
          added.clear(); query.value = ""; tab.value = "brief";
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
    function translate(current) {
      return run("translation", async signal => {
        const [mail] = current ? await collect("current", signal) : selected.value;
        if (!mail?.body) { notify("请先采集一封邮件的正文。", "Collect the full text of one email first.", true); return; }
        tab.value = "translation";
        progress.value = ["正在翻译邮件全文…", "Translating the full message…"];
        const result = await post("translate", { id: mail.id, language: target.value }, signal);
        signal.throwIfAborted();
        await commit({ ...data.value, translation: { ...result, originalTitle: mail.title, capturedAt: mail.capturedAt } });
        notify("全文译文已保存。", "Full translation saved.");
      }, true);
    }
    function locate(mail) {
      return run("locate", async signal => {
        await post("locate", { id: mail.id }, signal);
        notify("已定位原邮件，可打开服务器 Chrome 查看。", "Message located. Open server Chrome to view it.");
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
    return { data, revision, locked, busy, conflict, en, t, pair, browser, ai, selected, available, byId, counts, briefs,
      desk, controls, jump, canLocate, label, groups, tab, limit, query, target, tr, taskBusy, coverage, mailText, tabsForChat, scopes, canTranslate, manual,
      prefs, feedback, progress, stoppable, confirm, imported, importFile, question, added, load, stop, change, select,
      scan: mode => run(mode, signal => collect(mode, signal)), addManual, importFlagged, savePrefs, pickBackup, confirmed,
      originalURL, locate, summarize, translate, ask, task, copyText, exportBriefs,
      hasInbox: computed(() => state.mails.length > 0),
      exportBackup: () => download(JSON.stringify(exportReader(data.value), null, 2), "PolyFlow-mail-reader.json", "application/json"),
      exportTranslation: () => download(translationText(), "PolyFlow-mail-translation.txt")
    };
  },
  template: /* html */ `
    <div class="page mr-page" data-mail-reader>
      <PageHead :title="t('邮件轻读','Mail Reader')" :lede="t('从收件箱采集邮件，用 DeepSeek 整理行动清单、翻译全文或追问细节。','Collect messages from your inbox, build actionable briefs, translate full emails and ask follow-up questions.')">
        <button class="btn mr-mobile-link" @click="jump(desk)"><Icon name="file" :size="14"/>{{ t('跳至阅读区','Jump to reading desk') }}</button>
        <a v-if="browser" class="btn ghost" href="/api/browser/ticket" target="_blank" rel="noopener noreferrer"><Icon name="external" :size="15"/>{{ t('打开服务器 Chrome','Open server Chrome') }}</a>
      </PageHead>

      <div v-if="feedback || progress || revision < 0" class="mr-notice" :class="{error: feedback?.error}" role="status" aria-live="polite">
        <span>{{ pair(progress) || pair(feedback?.copy) || t('正在载入邮件轻读…','Loading Mail Reader…') }}</span>
        <button v-if="conflict || (revision < 0 && !busy)" class="mr-link" @click="load">{{ t('载入最新版本','Load latest version') }}</button>
        <button v-if="stoppable" class="mr-link" @click="stop">{{ t('停止请求','Stop request') }}</button>
      </div>
      <div v-if="confirm" class="mr-confirm" role="alert">
        <strong>{{ confirm === 'clear' ? t('清空邮件、简报、译文和聊天记录？','Clear all collected mail, briefs, translations and chats?') : confirm === 'chat' ? t('清空问答记录？','Clear chat history?') : t('用备份替换当前采集池和阅读记录？','Replace this library and reading history with the backup?') }}</strong>
        <p v-if="confirm === 'import'">{{ t('备份邮件','Messages in backup') }} · {{ imported?.mails.length }}</p>
        <div class="mr-actions"><button class="btn ghost" :disabled="!!busy" @click="confirm=''; imported=null">{{ t('取消','Cancel') }}</button><button class="btn primary" :disabled="locked" @click="confirmed">{{ t('确认','Confirm') }}</button></div>
      </div>
      <div class="mr-layout">
        <div class="mr-controls" ref="controls" tabindex="-1">
          <section class="mr-card">
            <header class="mr-section"><span class="mr-step">01</span><h2>{{ t('采集邮件','Collect messages') }}</h2><Icon name="mail"/></header>
            <div class="mr-scan">
              <button class="btn primary" :disabled="locked || !browser" @click="scan('scan')"><Icon name="refresh" :size="15"/>{{ t('扫描服务器 Outlook','Scan Outlook') }}</button>
              <select v-model="limit" :aria-label="t('扫描上限','Scan limit')" :disabled="locked"><option v-for="n in [30,100,200]" :value="n">{{ n }} {{ t('封','emails') }}</option></select>
            </div>
            <div class="mr-collect-two"><button class="btn" :disabled="locked || !browser" @click="scan('current')"><Icon name="file" :size="14"/>{{ t('读取当前邮件正文','Read open email') }}</button>
              <button class="btn" :disabled="locked || !hasInbox" @click="importFlagged"><Icon name="flag" :size="14"/>{{ t('导入重点邮件','Import flagged mail') }}</button></div>
            <p v-if="!browser" class="mr-muted mr-top">{{ t('当前模式支持粘贴邮件、导入重点邮件和备份。','In this mode, paste a message, import flagged mail or restore a backup.') }}</p>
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
            <header class="mr-section"><span class="mr-step">02</span><h2>{{ t('选择与预览','Select and preview') }}</h2><small>{{ selected.length }} / {{ data.mails.length }}</small></header>
            <label class="mr-search"><Icon name="search" :size="15"/><input v-model="query" type="search" :placeholder="t('搜索标题、发件人或正文','Search subject, sender or body')" :aria-label="t('搜索采集池','Search library')"></label>
            <div class="mr-list-tools"><label><input type="checkbox" :checked="!!available.length && available.every(m=>m.selected)" :indeterminate="available.some(m=>m.selected) && available.some(m=>!m.selected)" :disabled="locked || !available.length" @change="select(available.map(m=>m.id),$event.target.checked)">{{ query.trim() ? t('全选搜索结果','Select matches') : t('全选','Select all') }}</label><span>{{ t('已选','Selected') }} {{ selected.length }} / {{ data.mails.length }}</span></div>
            <div class="mr-list">
              <details v-for="m in available" :key="m.id" :id="'reader-mail-' + m.id" class="mr-source">
                <summary><span @click.stop><input type="checkbox" :checked="m.selected" :disabled="locked" :aria-label="t('勾选 ','Select ')+m.title" @change="select([m.id],$event.target.checked)"></span>
                  <span class="mr-source-title">{{ m.title }}<small><i :class="{full:!!m.body}"></i>{{ coverage(m) }}<template v-if="m.sender"> · {{ m.sender }}</template></small></span><Icon name="chevron" :size="13"/></summary>
                <p class="mr-original">{{ mailText(m) }}</p><div class="mr-actions"><a v-if="originalURL(m)" :href="originalURL(m)" target="_blank" rel="noopener noreferrer" class="mr-link">{{ t('打开原邮件','Open original') }} ↗</a>
                  <button v-if="canLocate(m)" class="mr-link" :disabled="locked" @click="locate(m)">{{ t('在服务器定位','Locate on server') }} ↗</button></div>
              </details>
              <p v-if="!available.length" class="mr-empty-sm">{{ query ? t('没有匹配的邮件。','No matching messages.') : t('采集或粘贴一封邮件开始。','Collect or paste a message to begin.') }}</p>
            </div>
            <button v-if="data.mails.length || data.chats.length || data.translation" class="mr-delete" :disabled="locked" @click="confirm='clear'">{{ t('清空阅读资料','Clear reader data') }}</button>
          </section>
          <section class="mr-card">
            <header class="mr-section"><span class="mr-step">03</span><h2>{{ t('交给 DeepSeek','Read with DeepSeek') }}</h2><Icon name="sparkles"/></header>
            <p class="mr-muted">{{ ai ? t('开始后，所选邮件内容将发送给 DeepSeek。','Selected email content is sent to DeepSeek when you start.') : t('服务器配置 DeepSeek 后可整理、翻译或问答。','Configure DeepSeek on the server to generate briefs, translations and answers.') }}</p>
            <button class="btn primary mr-main-action" :disabled="locked || !ai || !selected.length" @click="summarize"><Icon name="sparkles" :size="16"/>{{ t('整理勾选邮件','Summarize selection') }}<span>{{ selected.length }}</span></button>
            <label class="mr-target">{{ t('翻译为','Translate to') }}<select v-model="target" :disabled="locked"><option value="zh">{{ t('简体中文','Simplified Chinese') }}</option><option value="en">{{ t('英文','English') }}</option></select></label>
            <div class="mr-trans-actions"><button class="btn" :disabled="locked || !ai || !canTranslate" @click="translate(false)">{{ t('翻译勾选的 1 封正文','Translate one selected body') }}</button>
              <button class="btn" :disabled="locked || !ai || !browser" @click="translate(true)">{{ t('读取并翻译当前邮件','Read and translate open email') }}</button></div>
          </section>
        </div>

        <section class="mr-desk" ref="desk" tabindex="-1">
          <div class="mr-desk-top"><div><span class="mr-kicker"><Icon name="sparkles" :size="15"/> DeepSeek</span><h2>{{ t('阅读工作区','Reading desk') }}</h2></div><button class="mr-mobile-link mr-back" @click="jump(controls)">{{ t('回到采集池','Back to collection') }} ↑</button><span class="mr-desk-icon" aria-hidden="true"><Icon name="mail" :size="46"/></span></div>
          <div class="mr-tabs" role="group" :aria-label="t('阅读视图','Reading view')"><button v-for="[key,icon,text] in groups" :key="key" :aria-pressed="tab===key" :class="{on:tab===key}" @click="tab=key"><Icon :name="icon" :size="15"/>{{ text }}</button></div>
          <div v-if="tab==='brief'" class="mr-pane">
            <header class="mr-pane-head"><h3>{{ t('阅读简报','Reading briefs') }}</h3><button class="mr-link" :disabled="!counts.all" @click="exportBriefs"><Icon name="download" :size="14"/>{{ t('导出文本','Export text') }}</button></header>
            <div class="mr-filters"><button v-for="p in ['all','action','attention','optional']" :key="p" :class="[p,{on:data.filter===p}]" :aria-pressed="data.filter===p" :disabled="locked" @click="change('filter',p)"><i v-if="p!=='all'"></i>{{ label(p) }}<small>{{ counts[p] }}</small></button></div>
            <div v-if="!briefs.length" class="mr-empty"><Icon name="file" :size="26"/><strong>{{ counts.all ? t('此分类暂无简报','No briefs in this category') : t('还没有阅读简报','Your briefs will appear here') }}</strong><p v-if="!counts.all">{{ t('勾选邮件并点击「整理勾选邮件」。','Select messages, then choose Summarize selection.') }}</p></div>
            <article v-for="r in briefs" :key="r.id" class="mr-brief" :class="r.priority">
              <div class="mr-brief-meta"><span class="mr-badge"><i></i>{{ label(r.priority) }}</span><small>{{ coverage(byId.get(r.id)) }}<template v-if="r.confidence==='low'"> · {{ t('需核实','Verify details') }}</template></small></div>
              <h4>{{ byId.get(r.id).title }}</h4><p class="mr-summary">{{ r.summary }}</p>
              <div v-if="r.action || r.deadline" class="mr-facts"><p v-if="r.action"><strong>{{ t('下一步','Next step') }}</strong>{{ r.action }}</p><p v-if="r.deadline"><strong>{{ t('截止','Due') }}</strong>{{ r.deadline }}</p></div>
              <details class="mr-cite"><summary>{{ t('原文依据与对照','Evidence and original') }}</summary><blockquote v-if="r.evidence">{{ r.evidence }}</blockquote><p class="mr-original">{{ mailText(byId.get(r.id)) }}</p></details>
              <div class="mr-brief-actions"><button class="mr-task" :disabled="locked || taskBusy || added.has(r.id)" @click="task(r)"><Icon :name="added.has(r.id)?'check':'plus'" :size="13"/>{{ added.has(r.id) ? t('已加入待办','Task added') : t('加入我的待办','Add to my tasks') }}</button>
                <button v-if="canLocate(byId.get(r.id))" class="mr-link" :disabled="locked" @click="locate(byId.get(r.id))">{{ t('定位原邮件','Locate original') }} ↗</button>
                <a v-else-if="originalURL(byId.get(r.id))" class="mr-link" :href="originalURL(byId.get(r.id))" target="_blank" rel="noopener noreferrer">{{ t('打开原邮件','Open original') }} ↗</a></div>
            </article>
          </div>

          <div v-else-if="tab==='translation'" class="mr-pane"><header class="mr-pane-head"><h3>{{ t('全文精译','Full translation') }}</h3><div v-if="tr" class="mr-actions"><button class="mr-link" @click="copyText">{{ t('复制译文','Copy') }}</button><button class="mr-link" @click="exportTranslation"><Icon name="download" :size="14"/>{{ t('导出译文','Export') }}</button></div></header>
            <div v-if="tr" class="mr-translation"><h4>{{ tr.subject || tr.originalTitle }}</h4><p class="mr-muted">{{ t('原文标题','Original subject') }} · {{ tr.originalTitle }}</p><p class="mr-prose">{{ tr.translation }}</p>
              <div v-if="tr.notes?.length" class="mr-notes"><strong>{{ t('译注','Translator’s notes') }}</strong><ul><li v-for="(n,i) in tr.notes" :key="i">{{ n }}</li></ul></div></div>
            <div v-else class="mr-empty"><Icon name="translate" :size="27"/><strong>{{ t('尚无全文译文','No translation yet') }}</strong><p>{{ t('选一封已采集正文的邮件，再选择目标语言。','Select one full message and choose a target language.') }}</p></div>
          </div>

          <div v-else class="mr-pane"><header class="mr-pane-head"><h3>{{ t('问问邮件助手','Ask your mail') }}</h3><button class="mr-link" :disabled="locked || !data.chats.length" @click="confirm='chat'">{{ t('清空对话','Clear chat') }}</button></header>
            <label class="mr-target">{{ t('参考范围','Use messages from') }}<select :value="data.chatScope" :disabled="locked" @change="change('chatScope',$event.target.value)"><option value="all">{{ t('全部已保存邮件','All saved mail') }}</option><option value="selected">{{ t('仅勾选邮件','Selected only') }}</option></select></label>
            <div class="mr-chatlog" aria-live="polite"><article v-for="(msg,i) in data.chats" :key="msg.id||i" :class="['mr-bubble',msg.role]"><small>{{ msg.role==='user' ? t('我','You') : 'DeepSeek' }}</small><p>{{ msg.content }}</p>
              <details v-for="id in (msg.sourceIds || []).filter(id=>byId.has(id))" :key="id" class="mr-cite"><summary>{{ t('依据','Source') }} · {{ byId.get(id).title }}</summary><p class="mr-original">{{ mailText(byId.get(id)) }}</p>
                <a v-if="originalURL(byId.get(id))" :href="originalURL(byId.get(id))" class="mr-link" target="_blank" rel="noopener noreferrer">{{ t('打开原邮件','Open original') }} ↗</a><button v-else-if="canLocate(byId.get(id))" class="mr-link" :disabled="locked" @click="locate(byId.get(id))">{{ t('定位原邮件','Locate original') }} ↗</button></details></article></div>
            <button v-if="data.chats.at(-1)?.role==='user' && !busy" class="mr-link mr-retry" :disabled="locked || !ai || !scopes.length" @click="ask(true)"><Icon name="refresh" :size="14"/>{{ t('重试上一问','Retry last question') }}</button>
            <div class="mr-suggestions"><button v-for="suggestion in tabsForChat" :key="suggestion" @click="question=suggestion">{{ suggestion }}</button></div>
            <form class="mr-composer" @submit.prevent="ask()"><textarea v-model="question" maxlength="4000" rows="3" :aria-label="t('向邮件助手提问','Ask about your mail')" :placeholder="t('根据已采集邮件提问…','Ask a question about the collected messages…')" @keydown.enter="($event.ctrlKey || $event.metaKey) && ($event.preventDefault(), ask())"></textarea>
              <div><small>⌘ / Ctrl + Enter</small><button class="btn primary" :disabled="locked || !ai || !scopes.length || !question.trim()">{{ t('发送','Send') }}<Icon name="arrow" :size="14"/></button></div></form>
          </div>
        </section>
      </div>
    </div>`
};
