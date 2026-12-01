import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "./Icon.js";
import { CourseTag } from "./ui.js";
import { materialType } from "./MaterialCard.js";
import { close, state, toggleSaved } from "../store.js";
import { saveSchoolLoginCredentials, schoolLoginState } from "../schoolLogin.js";
import { api } from "../utils.js";

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return "";
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
  return Math.max(1, Math.round(n / 1024)) + " KB";
}

export default {
  name: "MaterialReaderModal",
  components: { Icon, CourseTag },
  props: { id: { type: String, required: true } },
  setup(props) {
    const m = computed(() => state.materials.find(item => item.id === props.id) || { id: props.id, title: "课程资料", course: "" });
    const saved = computed(() => state.saved.has(props.id));
    const kind = computed(() => materialType(m.value));
    const loading = ref(true);
    const error = ref("");
    const errorCode = ref("");
    const doc = ref(null);
    const tab = ref("parsed");
    const searchTerm = ref("");
    const aiLoading = ref(false);
    const aiError = ref("");
    const schoolUsername = ref("");
    const schoolPassword = ref("");
    const isNarrow = window.matchMedia?.("(max-width: 720px)")?.matches || false;
    let inspectAbort = null;
    let aiAbort = null;

    const needsSchoolAuth = computed(() =>
      ["CANVAS_BROWSER_LOGIN_REQUIRED", "SCHOOL_LOGIN_UNCONFIGURED", "INVALID_SCHOOL_CREDENTIALS", "MATERIAL_SOURCE_UNAVAILABLE"].includes(errorCode.value)
    );

    async function submitSchoolLogin() {
      if (schoolLoginState.saving) return;
      const res = await saveSchoolLoginCredentials(schoolUsername.value.trim(), schoolPassword.value);
      if (res.ok) {
        schoolPassword.value = "";
        await load(true);
      }
    }

    const hasParsedContent = computed(() => {
      const d = doc.value;
      if (!d) return false;
      return Boolean(d.slides?.length || d.pages?.length || d.blocks?.length);
    });

    const pdfUrl = computed(() => `./api/materials/file?id=${encodeURIComponent(props.id)}`);
    const downloadUrl = computed(() => `./api/materials/file?id=${encodeURIComponent(props.id)}&download=1`);
    const externalHref = computed(() => {
      const candidate = doc.value?.externalUrl || m.value?.source || "";
      try {
        const u = new URL(candidate);
        return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
      } catch {
        return "";
      }
    });

    const sizeLabel = computed(() => formatSize(doc.value?.size));

    const filteredSlides = computed(() => {
      const slides = doc.value?.slides || [];
      const q = searchTerm.value.trim().toLowerCase();
      if (!q) return slides;
      return slides.filter(s =>
        [s.title, ...(s.bullets || []), s.notes || ""].join(" ").toLowerCase().includes(q)
      );
    });

    const filteredPages = computed(() => {
      const pages = doc.value?.pages || [];
      const q = searchTerm.value.trim().toLowerCase();
      if (!q) return pages;
      return pages.filter(p => String(p.text || "").toLowerCase().includes(q));
    });

    const filteredBlocks = computed(() => {
      const blocks = doc.value?.blocks || [];
      const q = searchTerm.value.trim().toLowerCase();
      if (!q) return blocks;
      return blocks.filter(b => {
        if (b.type === "table") return (b.rows || []).some(r => r.join(" ").toLowerCase().includes(q));
        return String(b.text || "").toLowerCase().includes(q);
      });
    });

    async function load(refresh = false) {
      inspectAbort?.abort();
      const ctrl = new AbortController();
      inspectAbort = ctrl;
      loading.value = true;
      error.value = "";
      errorCode.value = "";
      try {
        const lang = state.preferences.language === "en" ? "en" : "zh";
        const query = `id=${encodeURIComponent(props.id)}&lang=${lang}${refresh ? "&refresh=1" : ""}`;
        const data = await api(`./api/materials/inspect?${query}`, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        doc.value = data;
        if (data.canInlinePdf && !isNarrow) tab.value = "pdf";
        else tab.value = "parsed";
      } catch (err) {
        if (ctrl.signal.aborted) return;
        error.value = err?.message || "暂时无法读取这份课件。";
        errorCode.value = err?.code || "";
      } finally {
        if (inspectAbort === ctrl) loading.value = false;
      }
    }

    async function summarize() {
      if (aiLoading.value) return;
      aiAbort?.abort();
      const ctrl = new AbortController();
      aiAbort = ctrl;
      aiLoading.value = true;
      aiError.value = "";
      tab.value = "ai";
      try {
        const language = state.preferences.language === "en" ? "en" : "zh";
        const res = await api("./api/materials/summarize", {
          method: "POST",
          body: { id: props.id, language },
          signal: ctrl.signal
        });
        if (!ctrl.signal.aborted && doc.value && res?.summary) {
          doc.value = { ...doc.value, summary: res.summary };
        }
      } catch (err) {
        if (!ctrl.signal.aborted) {
          aiError.value = err?.message || "重点提炼未能完成，请重试。";
        }
      } finally {
        if (aiAbort === ctrl) aiLoading.value = false;
      }
    }

    function onKeydown(e) {
      if (e.key === "Escape") close();
    }

    watch(() => props.id, () => {
      searchTerm.value = "";
      doc.value = null;
      load(false);
    });

    onMounted(() => {
      window.addEventListener?.("keydown", onKeydown);
      load(false);
    });
    onBeforeUnmount(() => {
      window.removeEventListener?.("keydown", onKeydown);
      inspectAbort?.abort();
      aiAbort?.abort();
    });

    return {
      m, state, saved, kind, loading, error, errorCode, doc, tab, searchTerm,
      aiLoading, aiError, schoolUsername, schoolPassword, schoolLoginState, needsSchoolAuth,
      hasParsedContent, pdfUrl, downloadUrl, externalHref, sizeLabel,
      filteredSlides, filteredPages, filteredBlocks,
      load, summarize, submitSchoolLogin, toggleSaved, close
    };
  },
  template: /* html */ `
    <div class="scrim mat-scrim" @mousedown.self="close()">
      <div class="sheet mat-reader-sheet" role="dialog" aria-modal="true" :aria-label="$t(m.title)">
        <header class="mat-reader-head">
          <div class="mat-reader-title">
            <div class="mat-reader-badges">
              <CourseTag v-if="m.course" :course="m.course" :code="m.code" />
              <span class="mat-type-pill"><Icon :name="kind[1]" :size="13" />{{ $t(kind[0]) }}</span>
              <small v-if="doc?.pageCount">{{ $t('{0} 页', doc.pageCount) }}</small>
              <small v-if="sizeLabel">{{ sizeLabel }}</small>
            </div>
            <h2>{{ $t(m.title) }}</h2>
          </div>
          <div class="mat-reader-actions">
            <button type="button" class="btn ghost mat-btn-sm" :aria-pressed="saved" @click="toggleSaved(m.id)">
              <Icon name="bookmark" :size="15" /><span>{{ $t(saved ? '已收藏' : '收藏') }}</span>
            </button>
            <a v-if="doc?.hasBinary" class="btn primary mat-btn-sm" :href="downloadUrl" download>
              <Icon name="download" :size="15" /><span>{{ $t('直接下载') }}</span>
            </a>
            <a v-if="externalHref" class="btn ghost mat-btn-sm" :href="externalHref" target="_blank" rel="noopener noreferrer" :title="$t('在 Canvas 打开原页面')">
              <Icon name="external" :size="14" /><span>Canvas</span>
            </a>
            <button class="icon-btn" type="button" :aria-label="$t('关闭')" @click="close()"><Icon name="close" /></button>
          </div>
        </header>

        <div v-if="doc && (doc.canInlinePdf || hasParsedContent)" class="mat-reader-bar">
          <div class="mat-tabs" role="tablist">
            <button v-if="doc.canInlinePdf" type="button" role="tab" :aria-selected="tab==='pdf'" :class="{on:tab==='pdf'}" @click="tab='pdf'">
              <Icon name="file" :size="14" />{{ $t('原件预览 (PDF)') }}
            </button>
            <button v-if="hasParsedContent" type="button" role="tab" :aria-selected="tab==='parsed'" :class="{on:tab==='parsed'}" @click="tab='parsed'">
              <Icon name="book" :size="14" />{{ $t('Python 解析精读') }}
            </button>
            <button v-if="hasParsedContent" type="button" role="tab" :aria-selected="tab==='ai'" :class="{on:tab==='ai'}" @click="doc.summary ? (tab='ai') : summarize()">
              <Icon name="sparkles" :size="14" />{{ $t('AI 重点提炼') }}
            </button>
          </div>
          <div class="mat-bar-right">
            <label v-if="tab==='parsed' && hasParsedContent" class="mat-search">
              <Icon name="search" :size="14" />
              <input v-model="searchTerm" type="search" :placeholder="$t('在课件正文中搜索…')" autocomplete="off" />
            </label>
            <button v-if="m.live" type="button" class="mat-refresh-btn" :disabled="loading" :title="$t('重新从 Canvas 抓取')" @click="load(true)">
              <Icon name="refresh" :size="14" :class="{spin:loading}" />
            </button>
          </div>
        </div>

        <div class="mat-reader-body">
          <div v-if="loading" class="mat-state">
            <span class="mat-spinner"><Icon name="refresh" :size="24" class="spin" /></span>
            <strong>{{ $t('正在通过服务端 Python 抓取并解析课件…') }}</strong>
            <p>{{ $t('首次打开会从已登录的课程会话拉取文件并缓存到工作台，之后秒开无需等待。') }}</p>
          </div>

          <div v-else-if="error" class="mat-state mat-error">
            <Icon name="alert" :size="26" />
            <strong>{{ $t(error) }}</strong>
            <form v-if="needsSchoolAuth" class="mat-login-box" @submit.prevent="submitSchoolLogin">
              <h4><Icon name="lock" :size="15" />{{ $t('学校账号自动登录（Python 直连）') }}</h4>
              <p>{{ $t('填写一次学号 / NetID 与密码（服务端加密保存），Python 将自动完成学校认证并直接打开课件，后续过期也会自动重登。') }}</p>
              <div class="mat-login-fields">
                <input v-model="schoolUsername" name="schoolUsername" autocomplete="off" autocapitalize="none" spellcheck="false" :placeholder="$t('学校账号（NetID / 学号）')" required />
                <input v-model="schoolPassword" name="schoolPassword" type="password" autocomplete="new-password" :placeholder="$t('学校登录密码')" required />
              </div>
              <p v-if="schoolLoginState.error" class="mat-login-err" role="alert">{{ schoolLoginState.error }}</p>
              <button type="submit" class="btn primary" :disabled="schoolLoginState.saving">
                <Icon name="sparkles" :size="15" />{{ $t(schoolLoginState.saving ? 'Python 正在登录验证…' : '保存并用 Python 自动登录读取') }}
              </button>
            </form>
            <div class="mat-state-actions">
              <button type="button" class="btn" :class="needsSchoolAuth ? 'ghost' : 'primary'" @click="load(true)"><Icon name="refresh" :size="15" />{{ $t('重试读取') }}</button>
              <a v-if="errorCode==='CANVAS_BROWSER_LOGIN_REQUIRED' && state.app.browserEnabled" class="btn ghost" href="/api/browser/ticket" target="_blank" rel="noopener noreferrer">
                <Icon name="external" :size="14" />{{ $t('打开服务器 Chrome 验证') }}
              </a>
              <a v-if="externalHref" class="btn ghost" :href="externalHref" target="_blank" rel="noopener noreferrer">
                <Icon name="external" :size="14" />{{ $t('前往 Canvas 原链接') }}
              </a>
            </div>
          </div>

          <div v-else-if="doc?.format === 'external' || doc?.format === 'too_large'" class="mat-state">
            <Icon :name="doc.format === 'too_large' ? 'download' : 'globe'" :size="28" />
            <strong>{{ $t(doc.format === 'too_large' ? '该文件体积较大，请直接打开或下载' : '这是一条外部网页或互动工具链接') }}</strong>
            <p>{{ $t(doc.warning || '该条目为外部链接、在线视频或互动课程工具，没有可解析的静态文档正文。') }}</p>
            <div class="mat-state-actions">
              <a v-if="externalHref" class="btn primary" :href="externalHref" target="_blank" rel="noopener noreferrer">
                <Icon name="external" :size="15" />{{ $t('在新标签页打开') }}
              </a>
            </div>
          </div>

          <iframe v-else-if="tab === 'pdf' && doc?.canInlinePdf" class="mat-pdf-frame" :src="pdfUrl" :title="m.title"></iframe>

          <div v-else-if="tab === 'ai'" class="mat-ai-pane">
            <div v-if="aiLoading" class="mat-state">
              <span class="mat-spinner"><Icon name="sparkles" :size="24" /></span>
              <strong>{{ $t('DeepSeek 正在阅读 Python 提取的课件正文并提炼考点…') }}</strong>
            </div>
            <div v-else-if="aiError" class="mat-state mat-error">
              <Icon name="alert" :size="24" />
              <strong>{{ $t(aiError) }}</strong>
              <button type="button" class="btn primary" @click="summarize"><Icon name="sparkles" :size="15" />{{ $t('重新提炼') }}</button>
            </div>
            <div v-else-if="doc?.summary" class="mat-ai-content">
              <section class="mat-ai-card">
                <h3><Icon name="sparkles" :size="16" />{{ $t('核心内容概览') }}</h3>
                <p>{{ doc.summary.overview }}</p>
              </section>
              <section v-if="doc.summary.keyPoints?.length" class="mat-ai-card">
                <h3><Icon name="list" :size="16" />{{ $t('关键知识点') }}</h3>
                <ul><li v-for="(pt, idx) in doc.summary.keyPoints" :key="idx">{{ pt }}</li></ul>
              </section>
              <section v-if="doc.summary.examTips?.length" class="mat-ai-card mat-ai-tips">
                <h3><Icon name="flag" :size="16" />{{ $t('复习与应用提示') }}</h3>
                <ul><li v-for="(tip, idx) in doc.summary.examTips" :key="idx">{{ tip }}</li></ul>
              </section>
            </div>
            <div v-else class="mat-state">
              <Icon name="sparkles" :size="26" />
              <strong>{{ $t('基于课件正文一键提炼重点') }}</strong>
              <p>{{ $t('利用 Python 解析出的讲义文本，让 DeepSeek 总结核心框架、关键概念与复习提示。') }}</p>
              <button type="button" class="btn primary" :disabled="!state.integration.deepseek.configured" @click="summarize">
                <Icon name="sparkles" :size="15" />{{ $t('立即提炼重点') }}
              </button>
            </div>
          </div>

          <div v-else-if="hasParsedContent" class="mat-parsed-pane">
            <template v-if="doc.slides?.length">
              <article v-for="slide in filteredSlides" :key="slide.number" class="mat-slide-card">
                <header><span class="mat-page-tag">Slide {{ slide.number }}</span><h3>{{ slide.title }}</h3></header>
                <ul v-if="slide.bullets?.length"><li v-for="(b, idx) in slide.bullets" :key="idx">{{ b }}</li></ul>
                <div v-for="(tbl, ti) in slide.tables || []" :key="'t'+ti" class="mat-table-wrap">
                  <table><tbody><tr v-for="(row, ri) in tbl" :key="ri"><td v-for="(cell, ci) in row" :key="ci">{{ cell }}</td></tr></tbody></table>
                </div>
                <aside v-if="slide.notes" class="mat-slide-note"><strong>{{ $t('讲者备注') }}：</strong>{{ slide.notes }}</aside>
              </article>
              <p v-if="!filteredSlides.length" class="mat-empty-filter">{{ $t('没有包含该关键词的幻灯片页面。') }}</p>
            </template>

            <template v-else-if="doc.pages?.length">
              <article v-for="page in filteredPages" :key="page.number" class="mat-page-card">
                <header><span class="mat-page-tag">{{ $t('第 {0} 页', page.number) }}</span></header>
                <pre class="mat-page-text">{{ page.text }}</pre>
              </article>
              <p v-if="!filteredPages.length" class="mat-empty-filter">{{ $t('没有包含该关键词的页面。') }}</p>
            </template>

            <template v-else-if="doc.blocks?.length">
              <div class="mat-doc-flow">
                <template v-for="(block, bi) in filteredBlocks" :key="bi">
                  <h3 v-if="block.type === 'heading'" class="mat-doc-h">{{ block.text }}</h3>
                  <div v-else-if="block.type === 'bullet'" class="mat-doc-bullet"><i>•</i><span>{{ block.text }}</span></div>
                  <div v-else-if="block.type === 'table'" class="mat-table-wrap">
                    <table>
                      <tbody>
                        <tr v-for="(row, ri) in block.rows" :key="ri">
                          <component :is="ri === 0 ? 'th' : 'td'" v-for="(cell, ci) in row" :key="ci">{{ cell }}</component>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <p v-else class="mat-doc-p">{{ block.text }}</p>
                </template>
              </div>
              <p v-if="!filteredBlocks.length" class="mat-empty-filter">{{ $t('没有包含该关键词的段落。') }}</p>
            </template>
          </div>

          <div v-else class="mat-state">
            <Icon name="file" :size="28" />
            <strong>{{ $t('已抓取原始文件，可直接下载查看') }}</strong>
            <p>{{ $t('该文件可能是纯图片扫描件或特殊二进制格式，未能提取出纯文本段落。') }}</p>
            <div class="mat-state-actions">
              <a v-if="doc?.hasBinary" class="btn primary" :href="downloadUrl" download><Icon name="download" :size="15" />{{ $t('直接下载文件') }}</a>
              <a v-if="externalHref" class="btn ghost" :href="externalHref" target="_blank" rel="noopener noreferrer"><Icon name="external" :size="14" />{{ $t('前往 Canvas 查看') }}</a>
            </div>
          </div>
        </div>
      </div>
    </div>`
};
