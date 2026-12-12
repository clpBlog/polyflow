import { computed } from "vue";
import Icon from "./Icon.js";
import { state, desktopOutlook, mailboxReady, mailboxBusy, outlookNeedsLogin, syncOutlook, useMailbox } from "../store.js";

// Shared by the connection card, priority inbox and reader. Signing in opens
// the provider's local window. Collecting messages is always a separate action.
export default {
  name: "DesktopOutlook",
  components: { Icon },
  props: { reader: Boolean, settings: Boolean, blocked: Boolean },
  setup() {
    const ms = state.mailSync;
    const t = (zh, en) => state.preferences.language === "en" ? en : zh;
    const login = computed(() => ms.connecting === "login"
      ? t("请在 Outlook 窗口完成验证…", "Finish signing in to Outlook…")
      : outlookNeedsLogin.value ? t("重新登录 Outlook", "Sign in again") : t("连接学校 Outlook", "Connect school Outlook"));
    return { state, t, ms, desktopOutlook, mailboxReady, mailboxBusy, outlookNeedsLogin, useMailbox, login, syncOutlook };
  },
  template: /* html */ `
    <div v-if="desktopOutlook" class="desktop-outlook" :class="{ 'mr-outlook': reader }">
      <p v-if="!mailboxReady">
        {{ t('请在微软或学校页面用学校邮箱登录，按提示完成验证。登录后可自行选择要读取的邮件。', 'Sign in with your school email on the Microsoft or school page. After verification, choose which mail to read.') }}
      </p>
      <p v-else-if="!reader && !ms.warnings.length">
        {{ t('从 Outlook 当前列表读取最多 100 封的预览，只保留已加旗标或高重要性的邮件。找不到邮件时，可先在 Outlook 筛选「已标记」。', 'Check up to 100 previews in the current Outlook list and keep flagged or high-priority messages. For more matches, select Flagged in Outlook first.') }}
      </p>
      <div class="desktop-buttons">
        <button v-if="!mailboxReady" class="btn primary desktop-outlook-login" type="button" :disabled="blocked || mailboxBusy" @click="useMailbox('login')"><Icon name="mail" :size="15"/>{{ login }}</button>
        <template v-else>
          <button v-if="!reader" class="btn primary desktop-outlook-refresh" type="button" :disabled="mailboxBusy" @click="syncOutlook({force:true})">
            <Icon name="refresh" :size="15" :class="{spin:ms.busy}"/>{{ ms.busy ? t('正在读取…','Reading…') : t('读取重点邮件','Read priority mail') }}
          </button>
          <button class="btn ghost desktop-outlook-show" type="button" :disabled="blocked || mailboxBusy" @click="useMailbox('show')"><Icon name="mail" :size="15"/>{{ t('打开 Outlook','Open Outlook') }}</button>
          <span v-if="reader" class="pill ok">{{ $t('已连接') }}</span>
        </template>
        <a v-if="settings && mailboxReady" class="btn ghost" href="#mail-reader">{{ $t('邮件轻读') }}</a>
        <button v-if="settings && state.integration.outlook.source==='browser'" class="btn danger desktop-outlook-disconnect" type="button" :disabled="mailboxBusy" @click="useMailbox('remove')">{{ t('断开邮箱','Disconnect email') }}</button>
      </div>
      <p v-if="reader && mailboxReady" class="mr-top">{{ t('扫描只采集当前列表的预览。要读正文，请打开 Outlook 选一封邮件，返回后点「读取当前正文」。Outlook 可能将打开的邮件标为已读。', 'Scanning collects previews from the current list. For the body, open a message in Outlook, return and choose Read open email. Outlook may mark it as read.') }}</p>
      <p v-if="settings" class="svc-stats">{{ t('退出后需重新登录才能读取新邮件。断开或重新登录会清除本机的重点邮件预览，已采集的「邮件轻读」资料仍保存在本机。切换账号前请先清空阅读资料。', 'After quitting, sign in again to read new mail. Disconnecting or signing in again clears local priority previews. The Mail Reader library stays on this computer. Clear reader data before switching accounts.') }}</p>
      <p v-if="!settings && !mailboxReady" class="mr-muted mr-top">{{ t('采集的邮件保存在本机。切换账号前，请先在「邮件轻读」清空阅读资料。', 'Collected mail stays on this computer. Clear reader data before switching accounts.') }}</p>
      <p v-if="ms.error" class="notice svc-error" role="alert">{{ $t(ms.error) }}</p>
      <template v-if="!reader">
        <p v-for="w in ms.warnings" :key="w" class="svc-stats" role="status">{{ $t(w) }}</p>
      </template>
    </div>`
};
