import { session as sessions, View, WebContentsView } from "electron";
import { ApiError } from "../server/http.mjs";

const inbox = "https://outlook.office.com/mail/";
const sites = new Set(["outlook.office.com", "outlook.office365.com", "outlook.cloud.microsoft"]);
const identity = new Set(["login.microsoftonline.com", "login.microsoft.com", "login.windows.net",
  "login.live.com", "adfs.polyu.edu.hk"]);
const loginRequired = () => new ApiError(401, "OUTLOOK_LOGIN_REQUIRED", "请在 PolyFlow 中重新登录学校 Outlook。");
const changed = () => new ApiError(409, "OUTLOOK_CHANGED", "邮箱页面已切换或仍在加载，请稍后重试。");

function allowedURL(raw, mailOnly = false) {
  if (!URL.canParse(raw)) return null;
  const u = new URL(raw);
  if (u.protocol !== "https:" || u.port || u.username || u.password) return null;
  if (sites.has(u.hostname)) return !mailOnly || /^\/mail(?:\/|$)/.test(u.pathname) ? u : null;
  return !mailOnly && identity.has(u.hostname) ? u : null;
}

// Check for the mailbox UI only. Authentication pages are never inspected.
function mailboxReady() {
  const shown = e => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" &&
    !e.closest('[hidden],[inert],[aria-hidden="true"]');
  const panes = document.querySelectorAll('[data-app-section="MessageList"],[data-testid="message-body"]');
  if ([...panes].some(shown)) return true;
  const lists = document.querySelectorAll('[role="listbox"],[role="grid"],[role="treegrid"],[role="list"]');
  return [...lists].some(e => shown(e) && (
    /message|mail|邮件|郵件|消息列表/i.test(e.getAttribute("aria-label") || "") ||
    e.querySelector("[data-convid],[data-itemid],[data-item-id]")));
}

const barURL = "polyflow://outlook-bar/";
const barHTML = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
  body {height:100vh; margin:0; display:flex; align-items:center; gap:16px; padding:0 16px;
    background:#edf1f6; color:#172337; font:14px system-ui,-apple-system,"Segoe UI",sans-serif}
  a {flex:none; padding:10px 16px; border-radius:8px; background:#931c3d; color:white; text-decoration:none}
  a:hover {background:#791632}
  div {min-width:0}
  #origin {font-weight:650; font-variant-ligatures:none}
  #hint {display:block; margin-top:2px; font-size:12px; color:#465675}
</style>
<a id="back" href="/back">← 返回 PolyFlow</a>
<div role="status"><span id="origin" dir="ltr">Outlook</span><span id="hint"></span></div></html>`;

export function createOutlookWindow({ getMain, session, isolated }) {
  const toolbar = sessions.fromPartition("outlook-bar");
  toolbar.protocol.handle("polyflow", request => request.method === "GET" && request.url === barURL
    ? new Response(barHTML, { headers: { "content-type": "text/html; charset=utf-8" } })
    : new Response(null, { status: 404 }));

  let active;
  const current = () => active && !active.page.isDestroyed() && allowedURL(active.page.getURL(), true);
  const isSignedIn = () => Boolean(active?.verified && current());

  // Only trusted readers supplied by the main process enter this isolated
  // world. Recheck the destination inside it in case navigation raced us.
  async function run(panel, fn, args) {
    const u = current();
    if (!u || active !== panel) throw changed();
    const path = JSON.stringify(u.origin + u.pathname);
    const code = `location.origin + location.pathname === ${path}
      ? (${fn.toString()})(...${JSON.stringify(args)}) : null`;
    let timeout;
    try {
      const result = await Promise.race([
        panel.page.executeJavaScriptInIsolatedWorld(1001, [{ code }]),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(changed()), 30_000); })
      ]);
      if (result == null || active !== panel || current()?.origin !== u.origin) throw changed();
      return result;
    } catch { throw changed(); }
    finally { clearTimeout(timeout); }
  }

  function connect() {
    if (active?.waiting) return active.waiting;
    if (isSignedIn()) return Promise.resolve();
    active?.close();
    const main = getMain();
    const view = ses => new WebContentsView({ webPreferences: {
      ...isolated, session: ses, devTools: false, disableHtmlFullscreenWindowResize: true,
      backgroundThrottling: false
    } });
    const frame = new View();
    const content = view(session), header = view(toolbar);
    const page = content.webContents, bar = header.webContents;
    const { promise, resolve, reject } = Promise.withResolvers();
    const panel = active = { page, close, show, verified: false, waiting: promise };
    let checking = false, en = false, timer, poll;

    function layout() {
      const [width, height] = main.getContentSize();
      frame.setBounds({ x: 0, y: 0, width, height });
      header.setBounds({ x: 0, y: 0, width, height: 64 });
      content.setBounds({ x: 0, y: 64, width, height: Math.max(0, height - 64) });
    }
    function display(blocked = false) {
      if (active !== panel) return;
      // Never put the full sign-in URL or mail identifiers in the toolbar.
      const origin = allowedURL(page.getURL())?.origin || (en ? "Connecting…" : "正在连接…");
      const hint = blocked
        ? (en ? "This link is unavailable in PolyFlow." : "无法在 PolyFlow 中打开这个链接。")
        : panel.verified
          ? (en ? "Open a message, then return to Mail Reader to collect its text." : "点开一封邮件，再返回「邮件轻读」读取正文。")
          : (en ? "Check the domain. Students sign in with their @connect.polyu.hk ID." : "请核对域名。理大学生用 @connect.polyu.hk 登录，按学校提示完成验证。");
      bar.executeJavaScript(`
        document.documentElement.lang = "${en ? "en" : "zh-CN"}";
        document.querySelector("#back").textContent = "${en ? "← Back to PolyFlow" : "← 返回 PolyFlow"}";
        document.querySelector("#origin").textContent = ${JSON.stringify(origin)};
        document.querySelector("#hint").textContent = ${JSON.stringify(hint)};
      `).catch(failed);
    }
    function show() {
      main.contentView.addChildView(frame);
      layout();
      frame.setVisible(true);
      page.focus();
      main.webContents.executeJavaScript('document.documentElement.lang === "en"')
        .then(value => { en = value; display(); }).catch(failed);
    }
    function back() {
      if (active !== panel) return;
      if (panel.waiting) return close(new ApiError(409, "LOGIN_CANCELLED", "已取消 Outlook 登录。"));
      frame.setVisible(false);
      main.webContents.focus();
    }
    function close(error = loginRequired()) {
      if (active !== panel) return;
      active = null;
      clearInterval(poll);
      clearTimeout(timer);
      main.off("resize", layout);
      main.off("closed", failed);
      if (!main.isDestroyed()) {
        main.webContents.off("render-process-gone", failed);
        main.contentView.removeChildView(frame);
        main.webContents.focus();
      }
      for (const child of [content, header]) {
        frame.removeChildView(child);
        if (!child.webContents.isDestroyed()) child.webContents.close({ waitForBeforeUnload: false });
      }
      if (panel.waiting) reject(error);
    }
    function failed() {
      close(new ApiError(502, "OUTLOOK_NETWORK", "无法打开学校 Outlook，请检查网络或学校是否允许应用内登录。"));
    }
    async function check() {
      if (active !== panel || !panel.waiting || checking || !current()) return;
      checking = true;
      try {
        if (await run(panel, mailboxReady, []) && active === panel && current()) {
          clearInterval(poll);
          clearTimeout(timer);
          panel.waiting = null;
          panel.verified = true;
          back();
          resolve();
        }
      } catch { /* Outlook may still be redirecting. */ }
      finally { checking = false; }
    }
    for (const wc of [bar, page]) {
      wc.once("destroyed", failed);
      wc.once("render-process-gone", failed);
      wc.setWindowOpenHandler(() => { display(true); return { action: "deny" }; });
    }
    bar.on("will-navigate", event => {
      event.preventDefault();
      if (event.url === barURL + "back") setImmediate(back);
    });
    for (const name of ["will-navigate", "will-redirect"]) {
      page.on(name, event => {
        if (event.isMainFrame === false || allowedURL(event.url)) return;
        event.preventDefault();
        if (panel.waiting) close(new ApiError(403, "OUTLOOK_REDIRECT", "学校转到了暂不支持的登录站点。"));
        else display(true);
      });
    }
    page.on("did-navigate", () => {
      if (active !== panel) return;
      if (!current()) panel.verified = false;
      display();
    });
    page.on("did-finish-load", check);
    page.on("did-fail-load", (_event, code, _message, _url, mainFrame) => {
      if (mainFrame && code !== -3) failed();
    });
    main.once("closed", failed);
    main.webContents.once("render-process-gone", failed);
    main.on("resize", layout);
    frame.addChildView(content);
    frame.addChildView(header);
    timer = setTimeout(() => close(new ApiError(408, "LOGIN_TIMEOUT", "未能识别学校 Outlook 邮箱，请重新登录。")), 7 * 60_000);
    poll = setInterval(check, 1000);
    bar.loadURL(barURL).then(() => {
      if (active !== panel) return;
      show();
      return page.loadURL(inbox);
    }).catch(error => { if (error.errno !== -3 && error.code !== "ERR_ABORTED") failed(); });
    return promise;
  }

  return {
    connect, isSignedIn,
    getURL: () => isSignedIn() ? current().origin + current().pathname : "",
    show() {
      if (!isSignedIn()) throw loginRequired();
      active.show();
    },
    async evaluate(fn, ...args) {
      if (!isSignedIn()) throw loginRequired();
      const result = await run(active, fn, args);
      if (!isSignedIn()) throw loginRequired();
      return result;
    },
    async disconnect() {
      active?.close();
      await session.clearStorageData();
      await session.clearCache();
      await session.clearAuthCache();
    }
  };
}
