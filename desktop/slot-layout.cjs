// Only installed in the local workbench's isolated world. No page-facing
// bridge, keyboard listeners or access to the separate school renderer.
const { ipcRenderer, webFrame } = require("electron");
let frame, active;
ipcRenderer.on("school-manual", (_event, id) => {
  if (id !== active) return;
  const slot = document.getElementById("polyflow-school-form");
  slot?.classList.add("school-manual");
  slot?.scrollIntoView({ block: "nearest", behavior: "instant" });
});

ipcRenderer.on("school-slot", (_event, id) => {
  active = id;
  document.getElementById("polyflow-school-form")?.classList.remove("school-manual");
  cancelAnimationFrame(frame);
  if (!id) return;
  let previous;
  function measure() {
    const slot = document.getElementById("polyflow-school-form");
    if (!slot || location.hash.split("?")[0] !== "#settings") {
      ipcRenderer.send("school-bounds", id, null);
      return;
    }
    const rect = slot.getBoundingClientRect();
    const header = document.querySelector(".main > .top")?.getBoundingClientRect();
    const x = Math.max(rect.left, 0);
    const y = Math.max(rect.top, header?.bottom || 0);
    const width = Math.min(rect.right, document.documentElement.clientWidth) - x;
    const height = Math.min(rect.bottom, innerHeight) - y;
    // Do not paint over menus, dialogs or the sticky workbench header.
    const visible = width > 205 && height > 96 &&
      [0.05, 0.5, 0.95].every(a => [0.05, 0.5, 0.95].every(b =>
        slot.contains(document.elementFromPoint(x + width * a, y + height * b))));
    const zoom = webFrame.getZoomFactor();
    const bounds = visible ? [x, y, width, height].map(v => Math.round(v * zoom)) : [];
    if (String(bounds) !== previous) {
      previous = String(bounds);
      ipcRenderer.send("school-bounds", id, bounds);
    }
    frame = requestAnimationFrame(measure);
  }
  measure();
});
