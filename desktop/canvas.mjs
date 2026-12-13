import { ApiError } from "../server/http.mjs";

import { createHash } from "node:crypto";
import { canvasOrigin, tenantOrigin, fetchMaterial } from "./material-fetch.mjs";
import { schoolConfig } from "./school-config.mjs";
export { canvasOrigin };

const canvasSites = new Set([canvasOrigin, tenantOrigin]);
// Shared SSO redirects can occur after school verification. These origins
// are for navigation only, never Canvas API endpoints or autofill targets.
const signInSites = new Set([
  "https://sso.canvaslms.com", "https://login.microsoftonline.com",
  "https://login.microsoft.com", "https://login.live.com"
]);
const loginRequired = () => new ApiError(401, "CANVAS_BROWSER_LOGIN_REQUIRED", "请重新登录学校 Canvas。");
const allowedRead = /^\/api\/v1\/(?:users\/self|courses(?:\/\d+\/(?:assignments(?:\/\d+\/submissions\/self)?|modules(?:\/\d+\/items)?|assignment_groups))?)$/;

export function schoolPage(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      (canvasSites.has(url.origin) || schoolConfig.loginOrigins.includes(url.origin) ||
        (schoolConfig.id === "polyu" && url.hostname.endsWith(".polyu.edu.hk")) || signInSites.has(url.origin));
  } catch { return false; }
}

function blockedSite(raw) {
  try {
    const url = new URL(raw);
    if (["https:", "http:"].includes(url.protocol) && /^[a-z0-9.-]{1,253}$/.test(url.hostname)) return url.hostname;
  } catch { /* Do not display URLs or authentication parameters. */ }
  return "";
}

// Keep links and pagination under the public PolyU address. Only the
// connection's actual read endpoint changes if the dashboard uses the alias.
function publicCanvasUrl(raw) {
  if (!URL.canParse(raw)) return raw;
  const url = new URL(raw);
  if (url.origin !== tenantOrigin || url.username || url.password) return raw;
  url.host = new URL(canvasOrigin).host;
  return url.href;
}

// The dedicated browser owns the school session. This connector never
// receives the password or copies a session from another browser.
export async function fetchCanvasApi(school, raw, endpoint = canvasOrigin) {
  const url = new URL(raw);
  if (!canvasSites.has(endpoint) || url.origin !== canvasOrigin || url.username || url.password || !allowedRead.test(url.pathname)) {
    throw new ApiError(403, "CANVAS_ACCESS_DENIED", "无法读取此 Canvas 地址。");
  }
  url.host = new URL(endpoint).host;
  let response;
  try {
    response = await school.fetch(url.href, {
      method: "GET", credentials: "include", redirect: "manual", cache: "no-store",
      headers: { accept: "application/json+canvas-string-ids" }, signal: AbortSignal.timeout(25_000)
    });
  } catch {
    throw new ApiError(502, "CANVAS_NETWORK", "暂时无法连接 Canvas，请检查网络。");
  }
  if ([0, 401].includes(response.status) || (response.status >= 300 && response.status < 400)) throw loginRequired();
  if (response.status === 404) throw new ApiError(404, "CANVAS_NOT_FOUND", "Canvas 上找不到这项资料。");
  if (response.status === 403) throw new ApiError(403, "CANVAS_ACCESS_DENIED", "学校 Canvas 未授予读取此内容的权限。");
  if (!response.ok) throw new ApiError(502, "CANVAS_UNAVAILABLE", "学校 Canvas 暂时无法同步，请稍后重试。");
  const text = (await response.text()).trimStart().replace(/^while\(1\);/, "");
  if (text.startsWith("<")) throw loginRequired();
  try {
    const data = JSON.parse(text, (key, value) => key === "html_url" && typeof value === "string" ? publicCanvasUrl(value) : value);
    const headers = new Headers(response.headers);
    if (headers.has("link")) headers.set("link", headers.get("link").replace(/<([^>]+)>/g, (_, href) => "<" + publicCanvasUrl(href) + ">"));
    return { headers, json: async () => data };
  } catch {
    throw new ApiError(502, "CANVAS_INVALID_DATA", "学校 Canvas 没有返回可读取的数据。");
  }
}

export function canvasConnector({ school, createView }) {
  let endpoint = null, accountScope = null;
  return {
    canvasOrigin, publicCanvasUrl,
    isSignedIn: () => Boolean(endpoint),
    async fetchMaterial(record) {
      if (!endpoint || record.cacheScope !== accountScope) throw loginRequired();
      const result = await fetchMaterial(school, endpoint, record);
      if (!endpoint || record.cacheScope !== accountScope) throw loginRequired();
      return result;
    },
    fetchCanvas: async url => {
      if (!endpoint) throw loginRequired();
      return fetchCanvasApi(school, url, endpoint);
    },
    async disconnectCanvas() {
      endpoint = accountScope = null;
      await school.clearStorageData();
      await school.clearCache();
      await school.clearAuthCache();
    },
    loginCanvas() {
      endpoint = accountScope = null;
      return new Promise((resolve, reject) => {
        const view = createView();
        const page = view.webContents;
        let done = false, checking = false, navigation = 0;
        function finish(error, verifiedOrigin) {
          if (done) return;
          done = true;
          clearTimeout(timeout);
          clearInterval(poll);
          const saved = view.close(!error);
          if (error) reject(error);
          else {
            endpoint = verifiedOrigin;
            Promise.resolve(saved).then(() => resolve(accountScope), reject);
          }
        }
        async function check() {
          if (done || checking || !schoolPage(page.getURL())) return;
          const current = navigation;
          const { origin, pathname } = new URL(page.getURL());
          if (!canvasSites.has(origin) || /^\/(login|saml|oauth|auth)(\/|$)/.test(pathname)) return;
          checking = true;
          try {
            const res = await fetchCanvasApi(school, canvasOrigin + "/api/v1/users/self", origin);
            const account = await res.json();
            if (!done && current === navigation && page.getURL().startsWith(origin + "/") && /^[1-9]\d*$/.test(String(account?.id))) {
              accountScope = createHash("sha256").update(canvasOrigin + "/" + account.id).digest("hex");
              finish(null, origin);
            }
          } catch (err) {
            if (current === navigation && err.status !== 401) finish(err);
          } finally {
            checking = false;
            // The dashboard may finish loading while the previous document's
            // check is still in flight. Verify it without restarting login.
            if (!done && current !== navigation) void check();
          }
        }
        const timeout = setTimeout(() => finish(new ApiError(408, "LOGIN_TIMEOUT", "学校登录超时，请重试或改用日历订阅。")), 5 * 60_000);
        const poll = setInterval(check, 5_000);
        const failed = () => finish(new ApiError(502, "SCHOOL_NETWORK", "打不开学校登录页，请检查网络后重试。"));
        view.once("cancel", () => finish(new ApiError(409, "LOGIN_CANCELLED", "已取消学校登录。")));
        view.once("failed", failed);
        view.once("form-changed", () => finish(new ApiError(409, "SCHOOL_FORM_CHANGED",
          "登录表单或提交地址已变化，PolyFlow 已停止代填。请重新打开登录卡片。")));
        page.setWindowOpenHandler(() => ({ action: "deny" }));
        for (const name of ["will-navigate", "will-redirect"]) {
          page.on(name, event => {
            if (event.isMainFrame === false) return;
            if (!schoolPage(event.url)) {
              event.preventDefault();
              const host = blockedSite(event.url);
              finish(new ApiError(403, "SCHOOL_REDIRECT", host
                ? `PolyFlow 已拦截登录跳转（${host}）。请只向维护者反馈这个域名。`
                : "PolyFlow 已拦截无法识别的登录地址。请联系维护者。"));
            }
          });
        }
        page.on("did-navigate", (_event, url) => {
          navigation++;
          if (!done && schoolPage(url)) view.setOrigin(new URL(url).origin);
        });
        page.on("did-finish-load", check);
        page.on("did-fail-load", (_event, code, _detail, _url, isMainFrame) => {
          if (isMainFrame && code !== -3) failed();
        });
        view.loadURL(canvasOrigin + "/").catch(err => {
          if (err.errno !== -3 && err.code !== "ERR_ABORTED") failed();
        });
      });
    }
  };
}
