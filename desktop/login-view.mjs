import { MessageChannelMain, View, WebContentsView } from "electron";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { cardHtml } from "./signin-card.mjs";

// The toolbar, local credential form and school each have a separate,
// memory-only session. None can access the workbench protocol.
const barUrl = "polyflow://login-bar/";
const cardUrl = "polyflow://signin-card/";
const barHtml = `<!doctype html>
<html lang="zh"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
  * {box-sizing:border-box}
  body {margin:0; height:100vh; display:flex; align-items:center; justify-content:center;
    gap:4px; padding:0 9px; overflow:hidden; color:#172337; background:#edf1f6;
    border-bottom:1px solid #dbe1ea; font:13px system-ui,-apple-system,"Segoe UI",sans-serif}
  a {display:grid; place-items:center; width:32px; height:32px; color:#861c3d;
    border-radius:7px; text-decoration:none; flex:none}
  a:hover {background:#fff} a:focus-visible {outline:2px solid #861c3d}
  #origin {flex:1; min-width:0; text-align:center; word-break:break-all; line-height:1.2;
    font-weight:600; font-variant-ligatures:none}
  svg {width:16px; height:16px; fill:none; stroke:currentColor; stroke-width:1.6;
    stroke-linecap:round; stroke-linejoin:round}
  .shrink, .expanded .grow {display:none} .expanded .shrink {display:block}
</style></head><body>
<a id="back" href="/back" title="取消登录 · Cancel sign-in" aria-label="取消登录 Cancel sign-in">
<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M3 13L13 3"/></svg></a>
<span id="origin" dir="ltr" role="status">正在连接 · Connecting…</span>
<a id="expand" href="/expand" title="放大或收起 · Expand or collapse" aria-label="放大或收起 Expand or collapse" aria-expanded="false">
<svg viewBox="0 0 16 16" aria-hidden="true">
  <path class="grow" d="M9 2h5v5M14 2L9 7M7 14H2V9M2 14l5-5"/>
  <path class="shrink" d="M14 7H9V2M9 7l5-5M2 9h5v5M7 9l-5 5"/>
</svg></a></body></html>`;

export function installLoginBar(toolbar, card) {
  toolbar.protocol.handle("polyflow", request =>
    request.method === "GET" && request.url === barUrl
      ? new Response(barHtml, { headers: { "Content-Type": "text/html; charset=utf-8" } })
      : new Response(null, { status: 404 }));
  card.protocol.handle("polyflow", request => {
    if (request.method !== "GET" || ![cardUrl + "zh", cardUrl + "en"].includes(request.url)) {
      return new Response(null, { status: 404 });
    }
    return new Response(cardHtml(request.url.slice(cardUrl.length)), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
    });
  });
  card.webRequest.onBeforeRequest((details, done) => done({ cancel: !details.url.startsWith(cardUrl) }));
}

export function createLoginView(main, school, toolbar, cardSession, isolated, memory, manualOnly = false) {
  const view = (ses, script) => new WebContentsView({ webPreferences: {
    ...(script && { preload: fileURLToPath(new URL(script, import.meta.url)) }),
    ...isolated, session: ses, devTools: false, disableHtmlFullscreenWindowResize: true
  }});
  const panel = new EventEmitter();
  const frame = new View();
  const content = view(school, "./school-preload.cjs");
  const header = view(toolbar);
  const entry = view(cardSession, "./card-preload.cjs");
  const card = entry.webContents;
  const page = content.webContents;
  const bar = header.webContents;
  const workbench = main.webContents;
  const ipc = workbench.ipc;
  const id = randomUUID();
  let closed = false, expanded = false, slot = [];
  let manual = false, linked = false, timer;
  const cancel = () => panel.emit("cancel");
  const fail = () => panel.emit("failed");
  function layout() {
    if (closed) return;
    const [w, h] = main.getContentSize();
    const [x, y, width, height] = expanded ? [0, 0, w, h] : slot;
    if (!width || !height || x + width > w + 1 || y + height > h + 1) {
      if (page.isFocused() || bar.isFocused() || (!manual && card.isFocused())) workbench.focus();
      frame.setVisible(false);
      return;
    }
    const barHeight = expanded ? 50 : 42;
    frame.setBounds({ x, y, width, height });
    frame.setBorderRadius(expanded ? 0 : 10);
    if (!manual) entry.setBounds({ x: 0, y: 0, width, height });
    header.setBounds({ x: 0, y: 0, width, height: barHeight });
    content.setBounds({ x: 0, y: barHeight, width, height: Math.max(0, height - barHeight) });
    frame.setVisible(true);
  }
  function showManual() {
    if (closed || manual) return;
    manual = true;
    clearTimeout(timer);
    page.send("signin-stop");
    frame.removeChildView(entry);
    card.close({ waitForBeforeUnload: false });
    workbench.send("school-manual", id);
    header.setVisible(true);
    content.setVisible(true);
    layout();
    if (frame.getVisible()) page.focus();
  }
  function fallbackAfter(ms) {
    clearTimeout(timer);
    timer = setTimeout(showManual, ms);
  }
  card.setWindowOpenHandler(() => ({ action: "deny" }));
  card.on("will-navigate", event => event.preventDefault());
  let pending = null, submitted = false;
  const validCard = event => !closed && !manual && linked && event.senderFrame === card.mainFrame &&
    [cardUrl + "zh", cardUrl + "en"].includes(event.senderFrame.url);
  // These handlers belong only to this local card. The workbench and
  // remote documents cannot request the saved password.
  card.ipc.handle("signin-memory", async (event, action, value) => {
    if (!validCard(event)) return { error: true };
    try {
      if (action === "forget") { pending = null; await memory.forget(); return {}; }
      if (action === "status") {
        const saved = await memory.recall();
        return { netid: saved?.netid, mode: saved?.mode };
      }
      if (action === "use") {
        const saved = await memory.recall();
        if (!saved || saved.netid !== value || !validCard(event)) return { error: true };
        return { password: saved.password };
      }
      if (action === "remember" || action === "remember-plaintext") {
        pending = memory.prepare(value, action === "remember" ? "encrypted" : "plaintext")
          .catch(() => "discard");
      }
      else if (action === "once") pending = "forget";
      else return { error: true };
      return {};
    } catch { return { error: true }; }
  });
  page.ipc.on("signin-reentered", event => {
    if (event.senderFrame === page.mainFrame && pending && pending !== "forget") pending = "discard";
  });
  card.ipc.on("signin-choice", (event, choice) => {
    if (closed || manual || event.senderFrame !== card.mainFrame) return;
    if (choice === "manual") { pending = null; showManual(); }
    if (choice === "cancel") cancel();
    if (choice === "submitted") { submitted = true; fallbackAfter(6000); }
  });
  page.ipc.once("signin-ready", event => {
    if (linked && event.senderFrame === page.mainFrame) clearTimeout(timer);
  });
  page.ipc.once("signin-manual", event => {
    if (event.senderFrame === page.mainFrame) showManual();
  });
  page.ipc.once("signin-changed", event => {
    if (!closed && event.senderFrame === page.mainFrame) panel.emit("form-changed");
  });
  page.on("did-finish-load", () => {
    if (closed || manual) return;
    const url = new URL(page.getURL());
    // Further pages can be errors, MFA or an automatic return to Canvas.
    // Give automatic navigation time to finish. Never reconnect or retry.
    if (linked || url.origin !== "https://adfs.polyu.edu.hk" || url.pathname !== "/adfs/ls/") {
      return fallbackAfter(1800);
    }
    linked = true;
    fallbackAfter(3000);
    // Only these two preloads receive the submission port. Remembering
    // is a separate opt-in operation. The workbench sees neither field.
    const { port1, port2 } = new MessageChannelMain();
    try {
      card.mainFrame.postMessage("signin-port", null, [port1]);
      page.mainFrame.postMessage("signin-port", null, [port2]);
    } catch { showManual(); }
  });
  function receiveBounds(event, token, bounds) {
    if (closed || token !== id || event.senderFrame !== workbench.mainFrame) return;
    if (bounds === null) return cancel(); // Left settings or removed the slot.
    if (!Array.isArray(bounds) || ![0, 4].includes(bounds.length) ||
        bounds.some(n => !Number.isSafeInteger(n) || n < 0)) return;
    slot = bounds;
    layout();
  }
  function close(verified = false) {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    main.off("resize", layout);
    main.off("closed", cancel);
    ipc.off("school-bounds", receiveBounds);
    workbench.off("did-navigate", cancel);
    workbench.off("render-process-gone", cancel);
    if (!workbench.isDestroyed()) workbench.send("school-slot", null);
    if (!main.isDestroyed()) main.contentView.removeChildView(frame);
    for (const child of frame.children.slice()) {
      frame.removeChildView(child);
      if (!child.webContents.isDestroyed()) child.webContents.close({ waitForBeforeUnload: false });
    }
    if (!workbench.isDestroyed()) workbench.focus();
    const save = verified && submitted && Promise.resolve(pending).then(value => memory.commit(value));
    pending = null;
    return save;
  }
  function toggleSize() {
    expanded = !expanded;
    bar.executeJavaScript(`document.body.classList.toggle("expanded", ${expanded});
      document.querySelector("#expand").setAttribute("aria-expanded", "${expanded}");`).catch(fail);
    layout();
    if (frame.getVisible()) page.focus();
  }
  bar.setWindowOpenHandler(() => ({ action: "deny" }));
  bar.on("will-navigate", event => {
    event.preventDefault();
    if (event.url === barUrl + "back") setImmediate(cancel);
    if (event.url === barUrl + "expand") toggleSize();
  });
  for (const contents of [bar, page, card]) {
    contents.once("destroyed", () => { if (!closed && !(manual && contents === card)) fail(); });
    contents.once("render-process-gone", fail);
    contents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape" && !input.isComposing) {
        event.preventDefault();
        if (expanded) toggleSize();
        else cancel();
      }
    });
  }
  main.once("closed", cancel);
  main.on("resize", layout);
  workbench.once("did-navigate", cancel);
  workbench.once("render-process-gone", cancel);
  ipc.on("school-bounds", receiveBounds);
  frame.setVisible(false);
  content.setBackgroundColor("#ffffff");
  header.setBackgroundColor("#edf1f6");
  frame.addChildView(content);
  frame.addChildView(header);
  content.setVisible(false);
  header.setVisible(false);
  frame.addChildView(entry);
  main.contentView.addChildView(frame);
  workbench.send("school-slot", id);
  if (manualOnly) showManual();
  return Object.assign(panel, {
    webContents: page, close,
    setOrigin(origin) {
      // Never display query strings or SAML parameters in the address bar.
      bar.executeJavaScript('document.getElementById("origin").textContent = ' + JSON.stringify(origin)).catch(fail);
    },
    async loadURL(url) {
      const en = await workbench.executeJavaScript('document.getElementById("polyflow-school-form")?.dataset.language === "en"');
      if (closed) return;
      await Promise.all([bar.loadURL(barUrl), ...(!manual ? [card.loadURL(cardUrl + (en ? "en" : "zh"))] : [])]);
      if (!closed) await page.loadURL(url);
    }
  });
}
