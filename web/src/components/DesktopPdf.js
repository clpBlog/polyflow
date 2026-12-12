import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "./Icon.js";

// Electron's workspace protocol does not embed the browser's PDF plug-in.
export default {
  name: "DesktopPdf",
  components: { Icon },
  props: { src: String, title: String },
  emits: ["retry", "signin"],
  setup(props) {
    const pane = ref(null), canvas = ref(null);
    const page = ref(1), total = ref(0), zoom = ref(100);
    const status = ref("loading");
    const controller = new AbortController();
    let loadingTask, pdf, renderTask, observer, renderId = 0;

    async function draw() {
      const width = pane.value?.clientWidth;
      if (!pdf || !width) return;
      const id = ++renderId;
      renderTask?.cancel();
      status.value = "loading";
      try {
        const source = await pdf.getPage(page.value);
        if (id !== renderId) return;
        const natural = source.getViewport({ scale: 1 });
        const viewport = source.getViewport({ scale: (width - 32) * zoom.value / (100 * natural.width) });
        const w = viewport.width, h = viewport.height;
        if (!(w > 0 && h > 0 && Number.isFinite(w * h))) throw new Error("Invalid page");
        // Limit memory use on high-DPI displays and unusually tall pages.
        const ratio = Math.min(window.devicePixelRatio || 1, 8192 / Math.max(w, h), Math.sqrt(16e6 / (w * h)));
        const el = canvas.value;
        el.width = Math.max(1, Math.floor(w * ratio));
        el.height = Math.max(1, Math.floor(h * ratio));
        el.style.width = w + "px";
        el.style.height = h + "px";
        renderTask = source.render({
          canvas: el, canvasContext: el.getContext("2d"), viewport,
          transform: [ratio, 0, 0, ratio, 0, 0]
        });
        await renderTask.promise;
        if (id !== renderId) return;
        source.cleanup();
        status.value = "ready";
      } catch {
        if (id === renderId) status.value = "error";
      }
    }

    function selectPage(event) {
      const number = Number(event.target.value);
      if (Number.isInteger(number) && number >= 1 && number <= total.value) page.value = number;
      event.target.value = page.value;
    }

    watch([page, zoom], ([current], [previous]) => {
      if (current !== previous) pane.value.scrollTo(0, 0);
      draw();
    });
    onMounted(async () => {
      try {
        const [pdfjs, response] = await Promise.all([
          import("/vendor/pdfjs/pdf.min.mjs"),
          fetch(props.src, { signal: controller.signal, redirect: "error" })
        ]);
        if (response.status === 401) {
          status.value = "signin";
          return;
        }
        if (!response.ok) throw new Error("PDF unavailable");
        const data = new Uint8Array(await response.arrayBuffer());
        if (controller.signal.aborted) return;
        const assets = new URL("/vendor/pdfjs/", location.href).href;
        pdfjs.GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";
        loadingTask = pdfjs.getDocument({
          data, isEvalSupported: false, useWorkerFetch: true,
          cMapUrl: assets + "cmaps/", cMapPacked: true, iccUrl: assets + "iccs/",
          standardFontDataUrl: assets + "standard_fonts/", wasmUrl: assets + "wasm/"
        });
        pdf = await loadingTask.promise;
        if (controller.signal.aborted) return;
        total.value = pdf.numPages;
        let lastWidth;
        observer = new ResizeObserver(() => {
          const width = pane.value?.clientWidth;
          if (!width || width === lastWidth) return;
          lastWidth = width;
          draw();
        });
        observer.observe(pane.value);
      } catch {
        if (!controller.signal.aborted) status.value = "error";
      }
    });
    onBeforeUnmount(() => {
      controller.abort();
      observer?.disconnect();
      renderId++;
      renderTask?.cancel();
      loadingTask?.destroy().catch(() => {});
    });
    return { pane, canvas, page, total, zoom, status, selectPage };
  },
  template: /* html */ `
    <section class="mat-desktop-pdf" :data-pdf-state="status">
      <div v-if="total" class="mat-pdf-controls">
        <button class="icon-btn" type="button" :title="$t('上一页')" :disabled="page <= 1" @click="page--">
          <Icon name="left" :size="16" />
        </button>
        <input class="mat-pdf-page" type="number" min="1" :max="total" :value="page" :aria-label="$t('页码')"
          @change="selectPage" @keydown.enter.prevent="$event.target.blur()" />
        <span>/ {{ total }}</span>
        <button class="icon-btn mat-pdf-next" type="button" :title="$t('下一页')" :disabled="page >= total" @click="page++">
          <Icon name="left" :size="16" />
        </button>
        <button class="icon-btn" type="button" :aria-label="$t('缩小')" :title="$t('缩小')" :disabled="zoom <= 50" @click="zoom -= 25">−</button>
        <button type="button" class="mat-pdf-fit" :title="$t('适合宽度')" @click="zoom = 100">{{ zoom === 100 ? $t('适合宽度') : zoom + '%' }}</button>
        <button class="icon-btn mat-pdf-zoom-in" type="button" :title="$t('放大')" :disabled="zoom >= 250" @click="zoom += 25">
          <Icon name="plus" :size="16" />
        </button>
      </div>
      <div ref="pane" class="mat-pdf-pane" :aria-busy="status === 'loading'">
        <canvas ref="canvas" role="img" :aria-label="title + ' · ' + $t('第 {0} 页', page)"></canvas>
      </div>
      <div v-if="status !== 'ready'" class="mat-state" role="status">
        <template v-if="status === 'loading'">
          <Icon name="refresh" class="spin" :size="20" />{{ $t('正在显示 PDF…') }}
        </template>
        <template v-else-if="status === 'signin'">
          <strong>{{ $t('请重新登录学校 Canvas。') }}</strong>
          <button type="button" class="btn primary" @click="$emit('signin')">{{ $t('重新登录') }}</button>
        </template>
        <template v-else>
          <strong>{{ $t('无法预览此页。可重试或下载 PDF。') }}</strong>
          <button type="button" class="btn ghost" @click="$emit('retry')">{{ $t('重试读取') }}</button>
        </template>
      </div>
    </section>`
};
