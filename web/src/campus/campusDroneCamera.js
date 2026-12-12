// Capture the renderer only. Controls, framing marks and the save tray are DOM siblings of the canvas.
import { createDroneMedia, droneMediaFrame } from "./campusDroneMedia.js";

const outputs = new WeakMap();
const paths = {
  photo: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
  video: '<rect x="2.5" y="6" width="13" height="12" rx="2"/><path d="m16 10 5.5-3v10L16 14z"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>'
};
const icon = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';
const time = secs => String(Math.floor(secs / 60)).padStart(2, "0") + ":" + String(Math.floor(secs % 60)).padStart(2, "0");

const styles = `
.campus-drone-capture { position:absolute; z-index:1; left:50%; transform:translateX(-50%); top:12px; display:flex; width:max-content; max-width:calc(100% - 12px); white-space:nowrap; align-items:center; gap:2px; border:1px solid #d7e8d8a6; border-radius:13px; padding:2px; color:#f8fbf4; background:#172a27ed; box-shadow:0 2px 7px #11241e30; pointer-events:auto; }
.campus-drone-capture button,.campus-drone-capture select { display:flex; align-items:center; justify-content:center; gap:5px; min-height:33px; margin:0; border:0; border-radius:10px; padding:3px 8px; background:transparent; color:inherit; font:600 12px/1.1 system-ui,sans-serif; cursor:pointer; }
.campus-drone-capture button:hover,.campus-drone-capture select:hover { background:#ffffff1f; }
.campus-drone-capture button:disabled,.campus-drone-capture select:disabled { color:#b4c0b8; cursor:default; }
.campus-drone-capture svg,.campus-drone-output svg { display:block; flex:none; width:15px; height:15px; }
.campus-drone-capture select { display:inline-block; width:auto; min-width:74px; color-scheme:dark; padding:2px 20px 2px 8px; appearance:none; -webkit-appearance:none; background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none' stroke='%23f8fbf4' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m3 4.5 3 3 3-3'/%3E%3C/svg%3E"); background-repeat:no-repeat; background-position:right 6px center; background-size:11px 11px; }
.campus-drone-capture option { color:#fff; background:#21352e; }
.campus-drone-capture .campus-drone-record[aria-pressed="true"] { background:#7b2435; color:white; }
.campus-drone-record[aria-pressed="true"] svg { display:none; }
.campus-drone-record[aria-pressed="true"]::before { content:""; width:9px; height:9px; background:#ffb8b0; border-radius:2px; }
.campus-drone-clock { font-variant-numeric:tabular-nums; }
.campus-drone-frame { position:absolute; pointer-events:none; border:1px solid #ffffffe0; box-shadow:0 0 0 200vmax #0c17192b; box-sizing:border-box; }
.campus-drone-crop-layer { position:absolute; inset:0; overflow:hidden; pointer-events:none; }
.campus-drone-ui.is-compact .campus-drone-capture { top:52px; }
.campus-drone-output,.campus-drone-output * { box-sizing:border-box; }
.campus-drone-output[hidden],.campus-drone-output [hidden] { display:none !important; }
.campus-drone-output { z-index:1000; position:fixed; right:max(12px,env(safe-area-inset-right)); bottom:max(12px,env(safe-area-inset-bottom)); max-width:calc(100vw - 24px); color:#263830; font:13px/1.35 system-ui,sans-serif; }
.campus-drone-output button,.campus-drone-output a { display:inline-flex; align-items:center; justify-content:center; gap:5px; min-height:34px; margin:0; padding:4px 8px; border:0; border-radius:7px; background:transparent; color:inherit; font:inherit; text-decoration:none; cursor:pointer; }
.campus-drone-output :is(button,a):focus-visible,.campus-drone-capture :is(button,select):focus-visible { outline:2px solid #d28c26; outline-offset:2px; }
.campus-drone-output :is(button,a):hover { background:#e2ecdf; }
.campus-drone-output .campus-drone-output-toggle,.campus-drone-output .campus-drone-save { background:#234f3b; color:#fff; font-weight:650; }
.campus-drone-output .campus-drone-output-toggle { min-height:37px; border:1px solid #d4e2d4; border-radius:20px; padding-inline:13px; box-shadow:0 3px 12px #11251b3d; }
.campus-drone-output .campus-drone-output-toggle:hover,.campus-drone-output .campus-drone-save:hover { background:#163d2d; }
.campus-drone-output-card { width:260px; max-width:100%; padding:9px 10px; border:1px solid #b6c9bb; border-radius:13px; box-shadow:0 6px 24px #0f231f30; background:#f8fbf6; }
.campus-drone-output header,.campus-drone-output-actions,.campus-drone-output-nav { display:flex; align-items:center; justify-content:space-between; gap:4px; }
.campus-drone-output header { position:static; padding:0; background:transparent; }
.campus-drone-output header strong { color:#20382d; font-size:14px; }
.campus-drone-output .campus-drone-note,.campus-drone-output .campus-drone-meta { margin:0 0 6px; color:#576a5e; font-size:11px; }
.campus-drone-output .campus-drone-note:empty { display:none; }
.campus-drone-output .campus-drone-meta { font-variant-numeric:tabular-nums; }
.campus-drone-output-nav { justify-content:flex-start; margin:3px 0 0; font-size:11px; }
.campus-drone-output-nav button { padding-inline:9px; }
.campus-drone-output.is-docked { position:static; }
.campus-drone-output.is-docked .campus-drone-output-toggle { min-height:32px; padding:3px 7px; border:0; border-radius:8px; font-size:12px; color:#f5faf2; background:#375541; box-shadow:none; }
`;

function installStyles(doc) {
  if (doc.getElementById("campus-drone-camera-style")) return;
  const style = doc.createElement("style");
  style.id = "campus-drone-camera-style";
  style.textContent = styles;
  doc.head.appendChild(style);
}

// The save queue belongs to the document so landing, changing tabs within the app or replacing
// a WebGL scene cannot throw away a still or a recording that is just finishing.
function outputTray(doc) {
  if (outputs.has(doc)) return outputs.get(doc);
  const win = doc.defaultView, nav = win.navigator, items = [];
  const root = doc.createElement("section");
  root.className = "campus-drone-output";
  root.hidden = true;
  root.innerHTML = `<button class="campus-drone-output-toggle" type="button"></button>
    <div class="campus-drone-output-card" hidden>
      <header><strong></strong><button type="button" class="campus-drone-collapse"></button></header>
      <p class="campus-drone-meta"></p><p class="campus-drone-note" role="status"></p>
      <div class="campus-drone-output-actions"><button type="button" class="campus-drone-save">${icon("download")}<span></span></button>
        <a class="campus-drone-download"></a><button type="button" class="campus-drone-dismiss"></button></div>
      <div class="campus-drone-output-nav"><button type="button" data-prev>‹</button><span></span><button type="button" data-next>›</button></div>
    </div>`;
  doc.body.appendChild(root);
  const q = s => root.querySelector(s), toggle = q(".campus-drone-output-toggle"), card = q(".campus-drone-output-card");
  const save = q(".campus-drone-save"), download = q(".campus-drone-download"), note = q(".campus-drone-note");
  let index = 0, expanded = false, english = false, serial = 0, dock = null, landscapeStage = null;
  const t = (zh, en) => english ? en : zh;
  function render() {
    const docked = Boolean(dock && !expanded), destination = docked ? dock : landscapeStage || doc.body;
    if (root.parentNode !== destination) destination.appendChild(root);
    root.classList.toggle("is-docked", docked);
    root.hidden = !items.length;
    if (root.hidden) return;
    const item = items[index];
    toggle.hidden = expanded;
    card.hidden = !expanded;
    root.setAttribute("aria-label", t("航拍文件", "Drone captures"));
    const summary = (item.downloadRequested ? t("下载已请求 · 航拍文件", "Download requested · Captures") : t("航拍文件", "Captures")) + " · " + items.length;
    toggle.title = summary;
    toggle.setAttribute("aria-label", summary);
    if (docked) toggle.innerHTML = icon("download") + items.length;
    else toggle.textContent = summary;
    q("strong").textContent = item.error ? t("拍摄未完成", "Capture unavailable")
      : item.video ? t("视频可以保存了", "Video ready to save") : t("照片可以保存了", "Photo ready to save");
    q(".campus-drone-collapse").textContent = t("收起", "Minimise");
    q(".campus-drone-meta").textContent = item.error ? "" : [item.extension.toUpperCase(), item.width + " × " + item.height,
      item.video && time(item.duration || 0), item.audioUnavailable && t("此浏览器仅录制画面", "Video only in this browser"),
      item.timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })].filter(Boolean).join(" · ");
    note.textContent = item.message ? t(...item.message) : "";
    save.hidden = Boolean(item.error);
    save.disabled = !!item.sharing;
    save.querySelector("span").textContent = item.native ? t("保存到手机", "Save to device") : t("下载文件", "Download file");
    download.hidden = !item.native;
    download.textContent = t("下载文件", "Download file");
    if (item.url) { download.href = item.url; download.download = item.name; }
    else { download.removeAttribute("href"); download.removeAttribute("download"); }
    q(".campus-drone-dismiss").textContent = item.error ? t("关闭", "Close") : t("移除", "Remove");
    q(".campus-drone-dismiss").setAttribute("aria-label", t("从本次拍摄列表移除", "Remove this item from the capture list"));
    q(".campus-drone-output-nav").hidden = items.length < 2;
    q(".campus-drone-output-nav span").textContent = (index + 1) + " / " + items.length;
    q("[data-prev]").setAttribute("aria-label", t("上一项", "Previous capture"));
    q("[data-next]").setAttribute("aria-label", t("下一项", "Next capture"));
  }
  const collapse = () => { expanded = false; render(); };
  toggle.onclick = () => { expanded = true; render(); };
  q(".campus-drone-collapse").onclick = collapse;
  q("[data-prev]").onclick = () => { index = (index + items.length - 1) % items.length; render(); };
  q("[data-next]").onclick = () => { index = (index + 1) % items.length; render(); };
  q(".campus-drone-dismiss").onclick = () => {
    const [removed] = items.splice(index, 1);
    // Give a just-requested download time to open the Blob before releasing our reference.
    if (removed?.url) win.setTimeout(() => win.URL.revokeObjectURL(removed.url), 60000);
    index = Math.max(0, Math.min(index, items.length - 1));
    render();
  };
  const downloadMessage = ["已请求浏览器下载，可在下载记录查看。", "Download requested. Check your browser’s downloads."];
  download.onclick = () => {
    items[index].downloadRequested = true;
    items[index].message = downloadMessage;
    render();
  };
  save.onclick = async () => {
    const item = items[index];
    if (!item.native) { download.click(); return; }
    item.sharing = true;
    try {
      // Called directly by the tap. The system presents destination choices to the user.
      const sharing = nav.share({ files: [item.file] });
      render();
      await sharing;
      item.message = ["系统面板已关闭，仍可再次保存。", "System sheet closed. You can save again."];
    } catch (error) {
      item.message = error?.name === "AbortError"
        ? ["已取消，文件仍可保存。", "Cancelled. Your file is still here."]
        : ["系统面板不可用，请点「下载文件」。", "The system sheet is unavailable. Use Download file."];
    } finally { item.sharing = false; render(); }
  };
  const api = {
    setLanguage(en) { if (english !== en) { english = en; render(); } },
    setDock(bar, active, stage, landscape) {
      const nextDock = active ? bar : dock === bar ? null : dock;
      const nextStage = landscape ? stage : landscapeStage === stage ? null : landscapeStage;
      if (nextDock === dock && nextStage === landscapeStage) return;
      dock = nextDock;
      landscapeStage = nextStage;
      render();
    },
    collapse,
    show(result, video) {
      const timestamp = new Date(), extension = result.extension.toLowerCase();
      const stamp = timestamp.toISOString().replace(/[:.]/g, "-");
      const name = "PolyU-" + (video ? "Flight-" : "Photo-") + stamp + "-" + (++serial) + "." + extension;
      const url = win.URL.createObjectURL(result.blob);
      let file, native = false;
      const mobile = nav.userAgentData?.mobile || win.matchMedia("(pointer: coarse)").matches || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
      if (mobile && nav.canShare && nav.share && win.File) {
        try {
          file = new win.File([result.blob], name, { type: result.blob.type.split(";")[0] });
          native = nav.canShare({ files: [file] });
        } catch { /* A browser may support sharing text but reject this file type. */ }
      }
      items.push({ ...result, video, file, name, native, url, timestamp, extension });
      index = items.length - 1; expanded = native; render();
      if (!native) download.click();
    },
    error(zh, en) {
      items.push({ error: true, message: [zh, en] });
      index = items.length - 1; expanded = true; render();
    }
  };
  outputs.set(doc, api);
  return api;
}

export function createDroneCamera(stage, panel, { getScene, isEnglish }) {
  const doc = stage.ownerDocument, win = doc.defaultView;
  installStyles(doc);
  const output = outputTray(doc);
  const cropLayer = doc.createElement("div");
  cropLayer.className = "campus-drone-crop-layer";
  cropLayer.setAttribute("aria-hidden", "true");
  cropLayer.innerHTML = '<div class="campus-drone-frame" hidden></div>';
  panel.prepend(cropLayer);
  const frame = cropLayer.firstElementChild;
  const bar = doc.createElement("div");
  bar.className = "campus-drone-capture";
  bar.setAttribute("role", "group");
  bar.innerHTML = `<button class="campus-drone-photo" type="button">${icon("photo")}<span></span></button>
    <button class="campus-drone-record" type="button" aria-pressed="false">${icon("video")}<span></span><span class="campus-drone-clock" hidden>00:00</span></button>
    <select class="campus-drone-ratio"><option value="original"></option><option>3:4</option><option>9:16</option></select>`;
  panel.appendChild(bar);
  const photo = bar.querySelector(".campus-drone-photo"), record = bar.querySelector(".campus-drone-record");
  const ratio = bar.querySelector("select"), clock = bar.querySelector(".campus-drone-clock");
  let media, source, recording, timer, started, processing = false, snapping = false, english;
  let geometryKey = "", disposed = false;
  const t = (zh, en) => english ? en : zh;
  function labels() {
    bar.setAttribute("aria-label", t("航拍相机", "Drone camera"));
    photo.querySelector("span").textContent = t("拍照", "Photo");
    photo.disabled = snapping;
    record.setAttribute("aria-pressed", String(!!recording));
    record.querySelector("span").textContent = recording ? t("停止", "Stop") : t("录像", "Record");
    record.disabled = processing || (!recording && !media?.canRecord);
    record.title = media?.canRecord ? (recording ? t("停止录像", "Stop recording") : t("开始录像", "Start recording"))
      : t("当前浏览器无法录像", "Video recording is unavailable in this browser");
    record.setAttribute("aria-label", record.title);
    clock.hidden = !recording;
    ratio.disabled = !!recording || processing;
    ratio.setAttribute("aria-label", t("拍摄画幅", "Capture aspect ratio"));
    ratio.options[0].textContent = t("原画幅", "Original");
  }
  function update(flying) {
    if (disposed) return;
    if (bar.hidden === flying) bar.hidden = !flying;
    if (cropLayer.hidden === flying) cropLayer.hidden = !flying;
    output.setDock(bar, flying, stage, stage.classList.contains("campus-landscape-active"));
    const en = Boolean(isEnglish());
    if (en !== english) { english = en; output.setLanguage(en); labels(); }
    if (!flying) { if (recording) stop(); return; }
    const scene = getScene();
    if (source !== scene) { media?.dispose(); source = scene; media = createDroneMedia(scene); labels(); }
    const width = scene.size?.width ?? stage.clientWidth, height = scene.size?.height ?? stage.clientHeight;
    const aspect = recording ? recording.width / recording.height : ratio.value;
    const key = [aspect, width, height].join(":");
    if (key === geometryKey) return;
    geometryKey = key;
    const rect = droneMediaFrame(width, height, aspect);
    frame.hidden = !width || !height || (Math.abs(width - rect.width) < 2 && Math.abs(height - rect.height) < 2);
    if (!frame.hidden) Object.assign(frame.style, { left: rect.x + "px", top: rect.y + "px", width: rect.width + "px", height: rect.height + "px" });
  }

  photo.onclick = async () => {
    if (!getScene()?.droneView || !media || snapping) return;
    snapping = true; labels();
    try { output.show(await media.photo(ratio.value), false); }
    catch { output.error("没有取得照片，请重新拍摄。", "Photo capture failed. Try taking another photo."); }
    finally { snapping = false; if (!disposed) labels(); }
  };

  function stop() {
    if (!recording || processing) return;
    processing = true;
    record.disabled = true;
    recording.stop(); // The done handler below owns both manual and automatic stops.
  }

  record.onclick = () => {
    if (recording) { stop(); return; }
    if (!getScene()?.droneView || !media?.canRecord || processing) return;
    try {
      const session = media.start(ratio.value);
      recording = session;
      const completed = session.done;
      completed.then(result => output.show(result, true)).catch(() => output.error(
        "浏览器未能生成这段录像，可缩短录制时间再试。", "This recording could not be created. Try a shorter clip."
      )).finally(() => {
        recording = null; processing = false;
        win.clearInterval(timer);
        if (!disposed) { labels(); update(!!getScene()?.droneView); }
      });
      started = win.performance.now(); clock.textContent = "00:00";
      timer = win.setInterval(() => { clock.textContent = time((win.performance.now() - started) / 1000); }, 250);
      output.collapse(); labels(); update(true);
    } catch { output.error("无法开始录像，可尝试切换浏览器。", "Recording could not start. Try another browser."); }
  };
  ratio.onchange = () => {
    update(!!getScene()?.droneView);
    panel.focus({ preventScroll: true });
  };
  return { update, stop, dispose() { disposed = true; output.setDock(bar, false, stage, false); stop(); media?.dispose(); win.clearInterval(timer); } };
}
