import { computed, ref, watch } from "vue";
import DesktopConnections from "../components/DesktopConnections.js";
import OwnerAccount from "../components/OwnerAccount.js";
import PrivateConnections from "../components/PrivateConnections.js";
import SchoolLoginCard from "../components/SchoolLoginCard.js";
import Icon from "../components/Icon.js";
import { setShowCheckinsOnHome, showCheckinsOnHome } from "../campus/campusCheckins.js";
import { PageHead, Toggle, Segmented } from "../components/ui.js";
import { state, privateServer, desktop, open, syncCanvas, testDeepSeek, saveName, unreadCount, needsLogin, loginCanvasBridge, syncOutlook, outlookNeedsLogin, loginOutlookBridge } from "../store.js";
import { dateTime } from "../utils.js";
import { makeTranslator } from "../i18n.js";

export default {
  components: { Icon, PageHead, Toggle, Segmented, PrivateConnections, OwnerAccount, SchoolLoginCard, DesktopConnections },
  setup() {
    const name = ref(state.profile.displayName);
    const t = makeTranslator(state);
    watch(() => state.profile.displayName, (next, old) => { if (name.value === old) name.value = next; });
    const ig = state.integration;
    const canvasState = computed(() => {
      if (ig.loading) return { text: "检查中", tone: "" };
      if (!ig.reachable) return { text: "本地服务未运行", tone: "warn" };
      if (state.canvasSync.busy) return { text: "正在同步", tone: "" };
      if (state.canvasSync.connecting) return { text: "正在连接", tone: "" };
      if (needsLogin.value) return { text: "需要登录", tone: "warn" };
      if (state.canvasSync.error) return { text: "同步失败", tone: "warn" };
      if (state.canvasSync.warning) return { text: "同步提醒", tone: "warn" };
      if (ig.canvas.configured) return { text: "已连接", tone: "ok" };
      return { text: "未连接", tone: "" };
    });
    const mailState = computed(() => {
      const o = ig.outlook;
      if (ig.loading) return { text: "检查中", tone: "" };
      if (!ig.reachable) return { text: "本地服务未运行", tone: "warn" };
      if (state.mailSync.connecting) return { text: "正在连接", tone: "" };
      if (!o.configured) return { text: "演示", tone: "" };
      if (state.mailSync.busy) return { text: "正在同步", tone: "" };
      if (outlookNeedsLogin.value) return { text: "需要登录", tone: "warn" };
      if (state.mailSync.error) return { text: "同步失败", tone: "warn" };
      return { text: "已连接", tone: "ok" };
    });
    const mailSource = computed(() => {
      const o = ig.outlook;
      if (!o.configured) return "Microsoft 365 邮件与日历，只读";
      if (o.source === "bridge") return o.account?.name
        ? t("Outlook 网页版，浏览器登录 · {0}", o.account.name)
        : t("Outlook 网页版（浏览器登录）");
      return o.app === "outlook" ? "本机 Outlook 桌面版和“日历”App" : "本机“邮件”App 和“日历”App";
    });
    const aiState = computed(() => {
      if (ig.loading) return { text: "检查中", tone: "" };
      if (!ig.reachable) return { text: "本地服务未运行", tone: "warn" };
      if (ig.deepseek.mock) return { text: "Mock 模式", tone: "ok" };
      if (ig.deepseek.configured) return { text: "已配置", tone: "ok" };
      return { text: "未配置", tone: "" };
    });
    const prefs = [
      { key: "chineseFirst", title: "中文优先", text: "打开邮件时默认显示中文翻译" },
      { key: "deadlineAlerts", title: "截止提醒", text: "突出显示未来 48 小时内的截止事项" },
      { key: "conciseSummary", title: "三句摘要", text: "在邮件阅读区显示 AI 摘要面板" },
      { key: "autoAi", title: "打开邮件时自动生成摘要", text: "开启后，打开的那封邮件会自动发给 DeepSeek 生成摘要和翻译" }
    ].filter(p => !desktop || p.key !== "autoAi");
    return {
      showCheckinsOnHome, setShowCheckinsOnHome,
      state, privateServer, desktop, ig, name, canvasState, mailState, mailSource, aiState, prefs, syncOutlook, outlookNeedsLogin, loginOutlookBridge, open, syncCanvas, testDeepSeek, saveName, unreadCount, needsLogin, loginCanvasBridge,
      themes: [{ value: "system", label: "跟随系统" }, { value: "light", label: "浅色" }, { value: "dark", label: "深色" }],
      host: () => { try { return new URL(ig.canvas.baseUrl).hostname; } catch { return "Canvas"; } },
      lastSuccess: (iso) => iso ? t("上次成功同步于 {0}", dateTime(iso)) : ""
    };
  },
  template: /* html */ `
    <div class="page settings">
      <PageHead :title="$t('连接与设置')" :lede="$t('管理学校账号、AI 服务与工作台偏好。')">
        <a v-if="privateServer" class="btn ghost" href="#home">{{ $t('打开我的待办') }}</a>
      </PageHead>

      <DesktopConnections v-if="desktop" />
      <template v-else>
      <OwnerAccount v-if="privateServer && state.app.accountEditable" />
      <SchoolLoginCard v-if="ig.reachable" />
      <PrivateConnections v-if="privateServer" />
      <section class="svc-list" :class="{ 'ai-connection': privateServer }">
        <article v-if="!privateServer" class="svc">
          <span class="svc-mark canvas">C</span>
          <div class="svc-copy">
            <h2>Canvas <span class="pill" :class="canvasState.tone">{{ $t(canvasState.text) }}</span></h2>
            <p>{{ $t(host()) }}<template v-if="ig.canvas.account?.name">{{ $t('，{0}', ig.canvas.account.name) }}</template></p>
            <p v-if="state.canvasSync.lastSync || ig.canvas.lastSync" class="svc-stats">{{ lastSuccess(state.canvasSync.lastSync || ig.canvas.lastSync) }}</p>
            <p v-if="state.canvasSync.error && !state.canvasSync.busy" class="svc-error">
              {{ $t(state.canvasSync.error) }}
            </p>
            <p v-if="state.canvasSync.warning" class="svc-error">{{ $t(state.canvasSync.warning) }}</p>
            <p v-if="!ig.canvas.configured || state.canvasSync.lastSync" class="svc-stats">{{ $t('{0} 门课程，{1} 项作业，{2} 份资料', state.canvasSync.counts.courses, state.canvasSync.counts.assignments, state.canvasSync.counts.materials) }}<template v-if="!ig.canvas.configured">{{ $t('（演示数据）') }}</template></p>
          </div>
          <div class="svc-actions">
            <template v-if="needsLogin && ig.canvas.bridgeEnabled && ig.canvas.source === 'bridge'">
              <button class="btn ghost" type="button" @click="open('canvas')">{{ $t('管理连接') }}</button>
              <button class="btn primary" type="button" :disabled="state.canvasSync.connecting" @click="loginCanvasBridge()">
                <Icon name="external" :size="16" />{{ $t(state.canvasSync.connecting ? '等待你在浏览器里登录…' : '重新登录') }}</button>
            </template>
            <template v-else>
              <button v-if="ig.canvas.configured" class="btn ghost" type="button" :disabled="state.canvasSync.busy" @click="syncCanvas({ force: true })">
                <Icon name="refresh" :size="16" :class="{ spin: state.canvasSync.busy }" />{{ $t('立即同步') }}</button>
              <button class="btn primary" type="button" @click="open('canvas')">{{ $t(ig.canvas.configured ? '管理连接' : '连接 Canvas') }}</button>
            </template>
          </div>
        </article>

        <article v-if="!privateServer" class="svc">
          <span class="svc-mark outlook">O</span>
          <div class="svc-copy">
            <h2>Outlook <span class="pill" :class="mailState.tone">{{ $t(mailState.text) }}</span></h2>
            <p>{{ $t(mailSource) }}</p>
            <p v-if="state.mailSync.lastSync || ig.outlook.lastSync" class="svc-stats">{{ lastSuccess(state.mailSync.lastSync || ig.outlook.lastSync) }}</p>
            <p v-if="state.mailSync.error && !state.mailSync.busy" class="svc-error">
              {{ $t(state.mailSync.error) }}
            </p>
            <p v-if="!ig.outlook.configured || state.mailSync.lastSync" class="svc-stats">{{ $t('{0} 封邮件，{1} 封未读，{2} 个日程', state.mails.length, unreadCount, state.events.length) }}<template v-if="!ig.outlook.configured">{{ $t('（演示数据）') }}</template></p>
          </div>
          <div class="svc-actions">
            <template v-if="outlookNeedsLogin && ig.outlook.source === 'bridge'">
              <button class="btn ghost" type="button" @click="open('outlook')">{{ $t('管理连接') }}</button>
              <button class="btn primary" type="button" :disabled="!!state.mailSync.connecting" @click="loginOutlookBridge()">
                <Icon name="external" :size="16" />{{ $t(state.mailSync.connecting ? '等待你在浏览器里登录…' : '重新登录') }}</button>
            </template>
            <template v-else>
              <button v-if="ig.outlook.configured" class="btn ghost" type="button" :disabled="state.mailSync.busy" @click="syncOutlook({ force: true })">
                <Icon name="refresh" :size="16" :class="{ spin: state.mailSync.busy }" />{{ $t('立即同步') }}</button>
              <button class="btn primary" type="button" @click="open('outlook')">{{ $t(ig.outlook.configured ? '管理连接' : '连接 Outlook') }}</button>
            </template>
          </div>
        </article>

        <article class="svc">
          <span class="svc-mark ai">D</span>
          <div class="svc-copy">
            <h2>DeepSeek <span class="pill" :class="aiState.tone">{{ $t(aiState.text) }}</span></h2>
            <p>{{ $t('邮件翻译和摘要，经服务器代理，模型 {0}', ig.deepseek.model) }}</p>
            <p class="svc-stats">{{ $t('每分钟最多 20 次请求') }}</p>
          </div>
          <div class="svc-actions">
            <button class="btn ghost" type="button" :disabled="!!state.aiBusy || !ig.reachable" @click="testDeepSeek()">{{ $t(state.aiBusy?.task === 'test' ? '测试中…' : '测试连接') }}</button>
            <button class="btn ghost" type="button" @click="open('deepseek')">{{ $t('配置说明') }}</button>
          </div>
        </article>
      </section>

      </template>
      <h2 class="group-title">{{ $t('个人偏好') }}</h2>
      <p v-if="state.workspaceError" class="notice" role="status">{{ $t(state.workspaceError) }}</p>
      <section class="prefs">
        <div class="pref">
          <div><strong>{{ $t('外观') }}</strong><span>{{ $t('浅色、深色或跟随系统') }}</span></div>
          <Segmented v-model="state.theme" :options="themes" :label="$t('外观')" />
        </div>
        <div v-for="p in prefs" :key="p.key" class="pref">
          <div><strong>{{ $t(p.title) }}</strong><span>{{ $t(p.text) }}</span></div>
          <Toggle v-model="state.preferences[p.key]" :label="$t(p.title)" />
        </div>
        <div class="pref">
          <div><strong>{{ $t('首页显示校园打卡') }}</strong><span>{{ $t('在当前浏览器的首页横幅显示校园相册中勾选的照片') }}</span></div>
          <Toggle :model-value="showCheckinsOnHome" @update:model-value="setShowCheckinsOnHome" :label="$t('首页显示校园打卡')" />
        </div>
        <form class="pref" @submit.prevent="saveName(name)">
          <div><strong>{{ $t('显示名称') }}</strong><span>{{ $t(desktop ? '保存在这台电脑上' : state.app.workspaceStateSync ? '在手机和电脑之间同步' : '保存在当前浏览器') }}</span></div>
          <span class="name-form"><input v-model="name" maxlength="40" :aria-label="$t('显示名称')" /><button class="btn ghost" type="submit">{{ $t('保存') }}</button></span>
        </form>
      </section>


    </div>`
};
