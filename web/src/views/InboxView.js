import { computed, watch } from "vue";
import Icon from "../components/Icon.js";
import DesktopOutlook from "../components/DesktopOutlook.js";
import { Segmented, Empty } from "../components/ui.js";
import { readerMailHref } from "../mailReader.js";
import {
  state, privateServer, desktop, desktopOutlook, useMailbox, mailboxReady, mailboxBusy, go, unreadCount, priorityMails, mailLive, browserPriority, priorityMailState, ensurePriorityMail, loadStatus, rewriteMail, copySummary, open, toast, syncOutlook, autoAi, changePrivateConnection
} from "../store.js";
import { daysUntil, fmt } from "../utils.js";
import { makeTranslator } from "../i18n.js";

const RemovePriority = {
  props: { mark: Object, english: Boolean },
  emits: ["remove"],
  template: `<div class="mr-unmark">
    <button type="button" class="mr-task mr-priority-toggle" aria-pressed="true"
      :disabled="mark?.disabled || mark?.pending" @click="$emit('remove')">
      <Icon name="bookmark" :size="14"/>{{ english ? 'Remove my mark' : '取消我的标记' }}
    </button>
    <small v-if="mark?.error" class="mr-read-error" role="alert">{{ english ? 'Priority mark wasn’t saved. Try again.' : '重点标记未保存，请重试。' }}</small>
  </div>`,
  components: { Icon }
};

export default {
  components: { Icon, Segmented, Empty, DesktopOutlook, RemovePriority },
  props: { readerEntry: Function, importLocked: Boolean, manualMails: { type:Array, default:() => [] }, manualMarkState: Function },
  emits: ["import-mail", "import-batch", "open-mail", "toggle-manual"],
  setup(props = {}) {
    const ib = state.inbox;
    const t = makeTranslator(state);
    const english = computed(() => state.preferences.language === "en");
    const defaultTranslation = () => !english.value && state.preferences.chineseFirst;
    watch(english, () => { ib.showTranslation = defaultTranslation(); }, { immediate: true });
    const list = computed(() => {
      if (ib.filter === "priority") return priorityMails.value;
      if (ib.filter === "all") return state.mails;
      return state.mails.filter((m) => ib.filter === "unread" ? m.unread : !m.unread);
    });
    const mail = computed(() => {
      if (ib.readerOpen && ib.filter === "unread") return state.mails.find((m) => m.id === ib.selected) || list.value[0];
      return list.value.find((m) => m.id === ib.selected) || list.value[0];
    });
    const ai = computed(() => state.integration.deepseek.configured);
    const entry = computed(() => mail.value && props.readerEntry?.(mail.value));
    const manualById = computed(() => new Map((props.manualMails || []).map(saved => [saved.id, saved])));
    const markedRows = computed(() => {
      const matches = new Map();
      if (manualById.value.size) for (const row of list.value) {
        const id = props.readerEntry?.(row)?.saved?.id;
        if (manualById.value.has(id)) matches.set(row.id, id);
      }
      return matches;
    });
    const personalOnly = computed(() => {
      const displayed = new Set(markedRows.value.values());
      return (props.manualMails || []).filter(saved => !displayed.has(saved.id));
    });
    const selectedMark = computed(() => manualById.value.get(entry.value?.saved?.id));
    watch(mail, (current) => { if (!current) ib.readerOpen = false; }, { immediate: true });
    watch(() => browserPriority.value && state.integration.reachable && !state.integration.loading &&
      !state.mailSync.busy && !state.mailSync.connecting && !state.integration.outlook.browserAutoPaused,
    ready => { if (ready) ensurePriorityMail(); }, { immediate: true });

    function setFilter(value) {
      ib.filter = value;
      ib.selected = null;
      ib.readerOpen = false;
    }
    function select(m) {
      m.unread = false; // local only; the mailbox itself is never changed
      ib.selected = m.id;
      ib.readerOpen = true;
      ib.showTranslation = defaultTranslation();
      autoAi(m);
    }
    const lede = computed(() => {
      const o = state.integration.outlook;
      const synced = state.mailSync.lastSync ? new Date(state.mailSync.lastSync) : null;
      if (desktopOutlook.value) {
        return synced && state.mails.length
          ? t("来自 {0} 的重点邮件，上次更新于 {1}。打开原邮件可查看全文。", "Outlook", fmt.short.format(synced) + " " + fmt.time.format(synced))
          : english.value ? "Flagged and high-importance messages from your Outlook inbox."
            : "查看 Outlook 收件箱中已加旗标或高重要性的邮件。";
      }
      if (privateServer) {
        if (browserPriority.value) {
          if (priorityMailState.value === "paused") return t("重点邮件读取已停止。");
          if (priorityMailState.value === "login") return t("Outlook 会话需要验证。请在服务器 Chrome 中登录，再刷新邮件。");
          if (priorityMailState.value === "error") return t(synced ? "本次更新未完成，仍显示上次读取的邮件。" : "暂时无法读取 Outlook 重点邮件，请重试。");
          if (priorityMailState.value === "loading" || priorityMailState.value === "working") return t("正在从服务器 Outlook 读取重点邮件…");
          if (!synced) return t("打开此页会使用邮件轻读的 Outlook 会话读取旗标和高重要性邮件。");
        }
        if (!o.configured && state.integration.loading) return t("正在读取连接设置…");
        if (!o.configured && !state.integration.reachable) return t("暂时无法读取服务器设置。");
        if (desktop && !o.graphEnabled && !o.configured) return english.value ? "Microsoft sign-in is unavailable in this edition." : "此版本未启用微软登录。";
        if (!o.configured) return t("连接学校 Outlook 后，这里会显示收件箱内带有旗标或高重要性的邮件。");
        const source = o.source === "graph" ? "Microsoft Graph" : o.source === "browser" ? "服务器 Chrome" : "Mac";
        return synced
          ? t("来自 {0} 的重点邮件，上次更新于 {1}。打开原邮件可查看全文。", source, fmt.short.format(synced) + " " + fmt.time.format(synced))
          : t("来自 {0} 的重点邮件。打开原邮件可查看全文。", source);
      }
      if (!mailLive.value) return t("当前为演示邮件。连接学校 Microsoft 365 后，可在这里跟进收件箱的旗标和高重要性邮件。");
      if (state.mailSync.busy && !synced) return t("正在读取邮件…");
      const from = o.source === "bridge" ? "Outlook 网页版" : o.app === "outlook" ? "本机 Outlook" : "本机“邮件”App";
      return synced ? t("来自{0}，{1} 同步。只读，不会改动你的邮箱。", from, fmt.time.format(synced))
        : t("来自{0}。只读，不会改动你的邮箱。", from);
    });
    const listSubject = m => english.value ? m.subjectEn || m.subject : m.translatedSubject || m.subject;
    function timeOf(m) {
      if (!m.receivedAt) return t(m.time);
      const stamp = new Date(m.receivedAt);
      if (!Number.isFinite(stamp.getTime())) return t(m.time);
      const age = -daysUntil(m.receivedAt);
      if (age <= 0) return fmt.time.format(stamp);
      if (age === 1) return t("昨天");
      return (age < 7 ? fmt.weekday : fmt.short).format(stamp);
    }
    const subject = (m) => (ib.showTranslation ? m.translatedSubject || m.subject : m.subjectEn || m.subject);
    const body = (m) => (ib.showTranslation && m.translation ? m.translation : m.original);
    const linkLabel = (m) => (m.link?.startsWith("message:") ? "在“邮件”中打开" : "在 Outlook 中打开");
    function primary(m) {
      if (m.assignment) open("assignment", m.assignment);
      else toast("演示邮件：连接 Outlook 后这里会打开对应页面");
    }

    return {
      state, privateServer, desktop, go, ib, list, mail, ai, lede, listSubject, timeOf, select, setFilter, subject, body, linkLabel, primary, rewriteMail, copySummary, open, syncOutlook,
      mailLive, desktopOutlook, mailboxReady, mailboxBusy, useMailbox, english, entry, readerMailHref,
      browserPriority, priorityMailState, loadStatus, markedRows, personalOnly, selectedMark,
      refreshPriority: () => !state.integration.reachable ? loadStatus() : state.integration.outlook.browserAutoPaused
        ? changePrivateConnection("browser-outlook", "POST") : syncOutlook({ force: true }),
      filters: computed(() => [
        { value: "priority", label: "重点" },
        { value: "all", label: "全部" },
        { value: "unread", label: "未读", count: unreadCount.value },
        { value: "read", label: "已读" }
      ]),
      langs: [{ value: true, label: "中文" }, { value: false, label: "原文" }],
      busy: (task) => state.aiBusy?.task === task && state.aiBusy?.mailId === mail.value?.id
    };
  },
  template: /* html */ `
    <section class="inbox-page mr-priority" :aria-label="$t('重点邮件')">
      <section v-if="personalOnly.length || !manualMails?.length" class="mr-my-priority" aria-labelledby="mr-personal-title">
        <h2 id="mr-personal-title"><Icon name="bookmark" :size="17"/>{{ english ? 'Marked by me' : '我标记的' }}</h2>
        <ul v-if="personalOnly.length">
          <li v-for="saved in personalOnly" :key="saved.id">
            <div class="mr-personal-copy">
              <a class="mr-personal-link" :href="readerMailHref(saved.id)" @click="$emit('open-mail',$event,saved.id)" dir="auto">{{ saved.subject || saved.title || (english ? 'Untitled message' : '无主题邮件') }}</a>
              <small v-if="saved.sender || saved.date" dir="auto">{{ [saved.sender,saved.date].filter(Boolean).join(' · ') }}</small>
              <p v-if="saved.briefSummary" dir="auto">{{ saved.briefSummary }}</p>
            </div>
            <RemovePriority :mark="manualMarkState?.(saved.id)" :english="english" @remove="$emit('toggle-manual',saved.id)" />
          </li>
        </ul>
        <p v-else class="mr-personal-empty">{{ english ? 'Mark a message as priority in Mail Reader to see it here.' : '在邮件轻读中将邮件标为重点，它会显示在这里。' }}</p>
      </section>
      <h2 class="mr-outlook-heading"><Icon name="mail" :size="17"/>{{ english ? 'Outlook priority mail' : 'Outlook 重点邮件' }}</h2>
      <div class="mr-priority-tools">
        <p>{{ lede }}</p>
        <button v-if="list.length" class="btn ghost" type="button" :disabled="importLocked" @click="$emit('import-batch',list)">
          <Icon name="download" :size="15"/>{{ english ? 'Add listed mail (' + list.length + ')' : '将列表中 ' + list.length + ' 封加入轻读' }}
        </button>
        <button v-if="browserPriority" class="btn ghost" type="button" :disabled="state.mailSync.busy || !!state.mailSync.connecting" @click="refreshPriority">
          <Icon name="refresh" :size="16" :class="{spin:state.mailSync.busy}" />{{ $t(state.integration.outlook.browserAutoPaused ? '恢复读取重点邮件' : state.mailSync.busy ? '同步中' : '刷新邮件') }}
        </button>
        <button v-else-if="privateServer && !state.integration.loading && !state.integration.reachable" class="btn ghost" type="button" @click="loadStatus()">{{ $t('重试') }}</button>
        <a v-if="browserPriority && priorityMailState==='login'" class="btn primary" href="/api/browser/ticket" target="_blank" rel="noopener noreferrer">{{ $t('打开服务器 Chrome 验证') }} <Icon name="external" :size="14"/></a>
        <button v-if="!browserPriority && mailLive && !desktopOutlook" class="btn ghost" type="button" :disabled="state.mailSync.busy" @click="syncOutlook({ force: true })">
          <Icon name="refresh" :size="16" :class="{ spin: state.mailSync.busy }" />{{ $t(state.mailSync.busy ? '同步中' : '刷新邮件') }}
        </button>
        <button v-if="privateServer && !browserPriority && !state.integration.loading && state.integration.reachable && (!desktop || mailLive || (!desktopOutlook && state.integration.outlook.graphEnabled))" class="btn" :class="mailLive ? 'ghost' : 'primary'" type="button" @click="desktop ? open('outlook') : go('settings')">{{ $t(mailLive ? '管理连接' : '连接学校邮箱') }}</button>
        <button v-if="!privateServer" class="btn" :class="mailLive ? 'ghost' : 'primary'" type="button" @click="open('outlook')">
          <Icon name="mail" :size="16" />{{ $t(mailLive ? '管理连接' : '连接 Outlook') }}
        </button>
      </div>

      <section v-if="desktopOutlook" class="svc desktop-inbox-outlook">
        <span class="svc-mark outlook" aria-hidden="true">O</span>
        <div class="svc-copy"><h2>{{ english ? 'School Outlook' : '学校 Outlook 邮箱' }} <span v-if="mailLive" class="pill" :class="mailboxReady ? 'ok' : 'warn'">{{ $t(mailboxReady ? '已连接' : '需登录验证') }}</span></h2>
          <DesktopOutlook />
        </div>
      </section>
      <template v-else>
      <p v-if="state.mailSync.error && !state.mailSync.busy" class="notice inbox-notice">
        {{ $t(state.mailSync.error) }}
      </p>
      <p v-for="w in state.mailSync.warnings" :key="w" class="notice inbox-notice soft">{{ $t(w) }}</p>
      </template>

      <Empty v-if="browserPriority && !state.mails.length && priorityMailState==='empty'" icon="mail" :title="english ? 'No Outlook priority mail to follow up' : 'Outlook 中没有需要跟进的重点邮件'" />
      <Empty v-else-if="browserPriority && !state.mails.length && priorityMailState==='partial'" icon="mail" :title="english ? 'No priority mail in the part of the inbox checked' : '当前检查范围内未发现重点邮件'" />
      <Empty v-else-if="!browserPriority && !desktopOutlook && !state.mails.length && !state.integration.loading && state.integration.reachable" icon="mail" :title="$t(state.mailSync.busy ? '正在读取邮件…' : state.mailSync.error ? '邮件尚未载入' : privateServer ? (mailLive ? '没有需要跟进的重点邮件' : '尚未连接学校邮箱') : '收件箱里没有邮件')" />

      <div v-else-if="state.mails.length" class="inbox" :class="{ reading: ib.readerOpen }">
        <div class="mail-list">
          <div class="mail-list-head"><Segmented :model-value="ib.filter" :options="filters" :label="$t('筛选邮件')" @update:model-value="setFilter" /></div>
          <button v-for="m in list" :key="m.id" type="button" class="mail-item"
            :class="{ unread: m.unread, on: m.id === mail?.id }" @click="select(m)">
            <span class="mail-avatar">{{ $t(m.source) }}</span>
            <span class="mail-item-copy">
              <span class="mail-item-top"><strong>{{ m.sender }}</strong><small>{{ timeOf(m) }}</small></span>
              <span class="mail-item-subject"><span v-if="m.flagged || m.important" class="mail-mark" :title="$t(m.flagged ? '已加旗标' : '高重要性')"><Icon :name="m.flagged ? 'flag' : 'important'" :size="13" /><span class="mail-marker-name">{{ $t(m.flagged ? '已加旗标' : '高重要性') }}</span></span>{{ listSubject(m) }}</span>
              <small v-if="markedRows.has(m.id)" class="mr-personal-source"><Icon name="bookmark" :size="12"/>{{ english ? 'Also marked by me' : '我也标记了这封邮件' }}</small>
              <span class="mail-item-preview">{{ $t(m.summary ? m.summary[0] : m.preview) }}</span>
            </span>
          </button>
          <p v-if="!list.length" class="muted pad">{{ $t(ib.filter === 'priority' ? '这里会显示 Outlook 收件箱中已加旗标或设为高重要性的邮件。' : '没有符合条件的邮件。') }}</p>
        </div>

        <article v-if="mail" class="reader">
          <div class="reader-bar">
            <button class="icon-btn back" type="button" :aria-label="$t('返回邮件列表')" @click="ib.readerOpen = false"><Icon name="left" /></button>
            <span class="reader-tag">{{ $t(mail.tag) }}</span>
            <Segmented v-model="ib.showTranslation" :options="langs" :label="$t('语言')" />
          </div>
          <h2 class="reader-subject">{{ subject(mail) }}</h2>
          <div v-if="selectedMark" class="mr-matched-mark">
            <p v-if="selectedMark.briefSummary" dir="auto"><strong>{{ english ? 'Saved brief' : '已存简报' }}</strong> {{ selectedMark.briefSummary }}</p>
            <RemovePriority :mark="manualMarkState?.(selectedMark.id)" :english="english" @remove="$emit('toggle-manual',selectedMark.id)" />
          </div>
          <p v-if="mail.flagged || mail.important" class="reader-marks"><span v-if="mail.flagged"><Icon name="flag" :size="14" />{{ $t('已加旗标') }}</span><span v-if="mail.important"><Icon name="important" :size="14" />{{ $t('高重要性') }}</span></p>
          <p class="reader-from"><strong>{{ $t(mail.sender) }}</strong> {{ $t(mail.senderEmail) }}<span>{{ timeOf(mail) }}</span></p>
          <p v-if="desktopOutlook" class="translate-hint">{{ english ? 'List preview only. Opening the original in Outlook may mark it as read. Choosing AI summary or translation sends this preview to DeepSeek.' : '这里只有列表预览。打开原邮件后，Outlook 可能将其标为已读。点摘要或翻译会把预览发给 DeepSeek。' }}</p>

          <section v-if="state.preferences.conciseSummary" class="brief" :class="{ pending: !mail.summary }">
            <header>
              <span><Icon name="sparkles" :size="15" />{{ $t('三句摘要') }}</span>
              <button v-if="mail.summary" class="link" type="button" :disabled="!!state.aiBusy || !ai" @click="rewriteMail('summarize', mail)">
                {{ $t(busy('summarize') ? '正在生成…' : '用 DeepSeek 重写') }}
              </button>
            </header>
            <ol v-if="mail.summary"><li v-for="line in mail.summary" :key="line">{{ $t(line) }}</li></ol>
            <div v-else class="brief-empty">
              <p v-if="ai">{{ $t('还没有摘要。生成时会把这封邮件发给 DeepSeek。') }}</p>
              <p v-else-if="desktop">{{ $t('请在连接与设置中启用 DeepSeek。') }}</p>
              <p v-else>{{ $t('在服务器配置') }} <code>DEEPSEEK_API_KEY</code> {{ $t('后即可生成摘要与翻译。') }}</p>
              <button v-if="ai" class="btn ghost" type="button" :disabled="!!state.aiBusy" @click="rewriteMail('summarize', mail)">
                <Icon name="sparkles" :size="16" />{{ $t(busy('summarize') ? '正在生成…' : '生成中文摘要') }}
              </button>
              <button v-else class="btn ghost" type="button" @click="open('deepseek')">{{ $t('配置 DeepSeek') }}</button>
            </div>
          </section>

          <p v-if="ib.showTranslation && !mail.translation" class="translate-hint">
            <span>{{ $t('这封邮件还没有中文翻译，下面是原文。') }}</span>
            <button v-if="ai" class="link" type="button" :disabled="!!state.aiBusy" @click="rewriteMail('translate', mail)">
              {{ $t(busy('translate') ? '正在翻译…' : '翻译成中文') }}
            </button>
          </p>

          <div class="reader-text">
            <p v-for="(p, i) in body(mail)" :key="i">{{ p }}</p>
          </div>

          <footer class="reader-foot">
            <a v-if="entry?.ready || (selectedMark && !entry?.repair)" class="btn primary mr-priority-import" :href="readerMailHref(entry.saved.id)" @click="$emit('open-mail',$event,entry.saved.id)">
              <Icon name="file" :size="15"/>{{ selectedMark ? (english ? 'Open saved message' : '打开已保存的邮件') : (english ? 'Read in Mail Reader' : '在轻读中阅读全文') }}</a>
            <button v-else-if="entry" class="btn mr-priority-import" :class="{primary:entry.readable}" type="button" :disabled="importLocked || (!!entry.saved && !entry.readable)" @click="$emit('import-mail',mail,$event)">
              <Icon name="file" :size="15"/>{{ entry.readable ? (english ? 'Read in Mail Reader' : '在轻读中阅读全文') : entry.saved ? (english ? 'Added to workspace' : '已加入阅读工作区') : (english ? 'Add to reading workspace' : '加入阅读工作区') }}</button>
            <button v-if="mail.assignment || !mail.live" class="btn primary" type="button" @click="primary(mail)">{{ $t(mail.assignment && mail.live ? '查看相关作业' : mail.action) }}</button>
            <button v-if="desktopOutlook" class="btn desktop-outlook-locate" type="button" :disabled="mailboxBusy" @click="mailboxReady ? useMailbox('locate', mail.id) : useMailbox('login')">
              <Icon name="mail" :size="16" />{{ mailboxReady ? $t('在 Outlook 中打开') : $t('重新登录') }}</button>
            <a v-else-if="mail.link" class="btn" :class="mail.assignment ? 'ghost' : 'primary'" :href="mail.link" target="_blank" rel="noreferrer">
              <Icon name="external" :size="16" />{{ $t(linkLabel(mail)) }}</a>
            <button v-if="mail.summary" class="btn ghost" type="button" @click="copySummary(mail)"><Icon name="file" :size="16" />{{ $t('复制摘要') }}</button>
            <button v-if="ai && mail.translation" class="btn ghost" type="button" :disabled="!!state.aiBusy" @click="rewriteMail('translate', mail)">
              <Icon name="translate" :size="16" />{{ $t(busy('translate') ? '正在翻译…' : '重新翻译') }}
            </button>
          </footer>
        </article>
      </div>
    </section>`
};
