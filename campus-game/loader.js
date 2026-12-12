const byId = id => document.getElementById(id);
const base = new URL("./", import.meta.url);
const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const welcome = byId("welcome"), enterButton = byId("enter"), turnButton = byId("enter-landscape");
const meter = byId("progress"), percent = byId("percent"), status = byId("loading-label");
let slowTimer;

function progress(value, label) {
  meter.value = value;
  const displayValue = `${Math.floor(value)}%`;
  if (percent.textContent !== displayValue) percent.textContent = displayValue;
  if (label && status.textContent !== label) status.textContent = label;
}

async function load() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 180_000);
  try {
    const [campusAudio, manifestResponse] = await Promise.all([
      import("./welcome-sound.js").then(module => module.bindWelcomeSound()),
      fetch(new URL("manifest.json", base), { signal: controller.signal })
    ]);
    if (!manifestResponse.ok) throw new Error("资源清单未能下载");
    const manifest = await manifestResponse.json();
    const total = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
    const loaded = new Map();
    let cursor = 0;
    function report(file, bytes) {
      loaded.set(file.path, Math.min(bytes, file.bytes));
      const done = [...loaded.values()].reduce((sum, size) => sum + size, 0);
      progress(85 * done / total, "正在加载校园资源…");
    }
    slowTimer = setTimeout(() => {
      status.textContent = "网络较慢，正在加载…";
    }, 20_000);
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (cursor < manifest.files.length) {
        const file = manifest.files[cursor++];
        const response = await fetch(new URL(file.path, base), { cache: "force-cache", signal: controller.signal });
        if (!response.ok) throw new Error(`资源下载失败（${response.status}）`);
        if (response.body) {
          const reader = response.body.getReader();
          let bytes = 0;
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            report(file, bytes);
          }
        } else await response.arrayBuffer();
        report(file, file.bytes);
      }
    }));
    clearTimeout(slowTimer);
    clearTimeout(timeout);
    progress(88, "正在搭建校园…");
    await paint();
    const { prepareGame } = await import("./game.js");
    const game = await prepareGame(progress, campusAudio);
    progress(100, "校园已就绪");
    welcome.dataset.state = "ready";
    enterButton.disabled = false;
    // Portrait phones get a second way in that turns the game sideways straight away.
    turnButton.hidden = !game.phone;

    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    function go(options) {
      enterButton.disabled = turnButton.disabled = true;
      welcome.inert = true;
      byId("game").inert = false;
      welcome.classList.add("is-leaving");
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#f4f0e6");
      // Start inside the click so a landscape request keeps the user's gesture.
      game.start(options);
      setTimeout(() => { welcome.hidden = true; }, reduced ? 0 : 400);
    }
    enterButton.addEventListener("click", () => go({}), { once: true });
    turnButton.addEventListener("click", () => go({ landscape: true }), { once: true });
  } catch (error) {
    controller.abort();
    welcome.dataset.state = "error";
    progress(meter.value, "校园加载失败");
    byId("loading-detail").textContent = "请检查网络后重试。如果仍无法进入，可用新版 Chrome、Edge 或 Safari 打开，并检查浏览器的图形加速设置。";
    byId("loading-detail").hidden = false;
    enterButton.hidden = true;
    turnButton.hidden = true;
    byId("retry").hidden = false;
    console.error("Campus loading failed", error);
  } finally {
    clearTimeout(timeout);
    clearTimeout(slowTimer);
  }
}

load();
