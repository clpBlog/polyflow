import { createHash } from "node:crypto";
import { ApiError } from "../server/http.mjs";
import { missingMailHeaders, outlookOrigins, safeOutlookURL } from "../server/mail-reader-state.mjs";
import { collectOutlook, collectOutlookFromTop, locateOriginalMail, normalizeOutlookCapture, mailBrowserMessages, projectOutlookWithPython, readerBrowserPaths, verifiedOutlookDetail } from "../server/browser-mail-reader.mjs";

function failure(code) {
  if (!Object.hasOwn(mailBrowserMessages, code)) code = "OUTLOOK_CHANGED";
  if (code === "OUTLOOK_TAB_REQUIRED") return new ApiError(401, "OUTLOOK_LOGIN_REQUIRED", "请先在 PolyFlow 中登录学校 Outlook。");
  return new ApiError(409, code, code === "OUTLOOK_BODY_MISSING"
    ? "请在 Outlook 窗口中点开一封邮件，等正文显示后返回 PolyFlow 再读取。"
    : mailBrowserMessages[code]);
}

function prioritySnapshot({ mails, scanned }) {
  const marked = mails.filter(m => m.flagged || m.important).map(m => {
    const time = /^\d{4}-\d\d-\d\dT/.test(m.date) ? Date.parse(m.date) : NaN;
    return {
      id: "web-" + createHash("sha256").update(m.sourceKey).digest("hex"),
      sourceKey: m.sourceKey, sourceOrigin: m.sourceOrigin,
      subject: m.title, sender: m.sender, preview: m.preview, link: m.sourceURL || null,
      flagged: m.flagged, important: m.important, unread: m.unread,
      receivedAt: Number.isFinite(time) ? new Date(time).toISOString() : ""
    };
  });
  return {
    fetchedAt: new Date().toISOString(), mails: marked, events: [],
    counts: { mails: marked.length, unread: marked.filter(m => m.unread).length, events: 0 },
    warnings: [`已从当前列表位置检查 ${scanned} 条预览（最多 100 条），仅保留能识别到旗标或高重要性的邮件。可在 Outlook 筛选「已标记」后重试。`]
  };
}

// One user-initiated operation at a time so a scan and a locate never
// manipulate the same Outlook list concurrently. No Graph or server calls.
export function createOutlookReader(window) {
  let busy = false;
  return async function request(path, input = {}) {
    const priority = path === "/outlook/flagged";
    if (!priority && !readerBrowserPaths.includes(path)) throw failure("OUTLOOK_ROUTE");
    if ((path === "/outlook/scan" || path === "/outlook/crawl") && ![30, 100, 200].includes(input?.limit)) throw new ApiError(400, "OUTLOOK_LIMIT", "请选择扫描 30、100 或 200 封邮件。");
    if (!window.isSignedIn()) throw failure("OUTLOOK_TAB_REQUIRED");
    const address = window.getURL();
    if (!URL.canParse(address)) throw failure("OUTLOOK_ROUTE");
    const url = new URL(address);
    const { origin } = url;
    if (!outlookOrigins.has(origin) || url.hostname === "outlook.live.com" || url.username || url.password ||
        !/^\/mail(?:\/|$)/.test(url.pathname)) throw failure("OUTLOOK_ROUTE");
    if (busy) throw new ApiError(409, "OUTLOOK_BUSY", "正在读取 Outlook，请稍后再试。");
    busy = true;
    try {
      if (path === "/outlook/locate" || path === "/outlook/detail") {
        const mail = input?.mail;
        if (!mail?.title) throw failure("OUTLOOK_NO_IDENTITY");
        if (mail.sourceOrigin && mail.sourceOrigin !== origin) throw failure("OUTLOOK_SOURCE_ORIGIN");
        if (mail.sourceURL && !safeOutlookURL(mail.sourceURL, origin)) throw failure("OUTLOOK_SOURCE_URL");
        if (path === "/outlook/detail") {
          const record = await verifiedOutlookDetail((fn, ...args) => window.evaluate(fn, ...args), mail, origin);
          return { mail: { ...mail, ...missingMailHeaders(mail, record), sourceOrigin: origin, coverage: "body", bodyComplete: true,
            body: record.body.replace(/\r\n?/g, "\n").trim() } };
        }
        await window.show();
        const result = await window.evaluate(locateOriginalMail, mail, origin);
        if (!result?.opened) throw failure(result?.error);
        return { opened: true };
      }
      if (path === "/outlook/crawl") {
        const domResult = await window.evaluate(collectOutlookFromTop, input.limit || 30, origin);
        if (domResult?.error || !Array.isArray(domResult?.items)) throw failure(domResult?.error || "OUTLOOK_LIST_MISSING");
        try {
          const projected = await projectOutlookWithPython({ origin, limit: input.limit || 30, mode: "dom", items: domResult.items });
          return normalizeOutlookCapture(projected);
        } catch {
          const mails = domResult.items.map(m => ({ ...m, capturedAt: new Date().toISOString() }));
          return normalizeOutlookCapture({ mails, note: `已从收件箱顶部采集最新 ${mails.length} 封邮件。` });
        }
      }
      const mode = priority ? "priority" : path === "/outlook/scan" ? "scan" : "current";
      const result = await window.evaluate(collectOutlook, mode, priority ? 100 : input.limit || 1, origin);
      if (result?.error || !Array.isArray(result?.mails)) throw failure(result?.error);
      normalizeOutlookCapture(result);
      return priority ? prioritySnapshot(result) : result;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw failure("OUTLOOK_CHANGED");
    } finally {
      busy = false;
    }
  };
}
