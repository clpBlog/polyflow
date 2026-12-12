import { request } from "node:http";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ApiError } from "./http.mjs";
import { browserViewMessages } from "./browser-visible.mjs";
import { mailBrowserMessages, readerBrowserPaths } from "./browser-mail-reader.mjs";
import { MAX_MATERIAL_BYTES, materialBrowserMessages } from "./browser-canvas-material.mjs";

const outlookReader = fileURLToPath(new URL("../bridge/server_outlook_reader.py", import.meta.url));
const unavailable = () => new ApiError(503, "BROWSER_UNAVAILABLE", "服务器 Chrome 暂时未就绪，请稍后重试。");

function readOutlookDetail(socketPath, mail) {
  const locator = JSON.stringify(mail || {});
  if (Buffer.byteLength(locator) > 512 * 1024) throw new ApiError(400, "OUTLOOK_NO_IDENTITY", mailBrowserMessages.OUTLOOK_NO_IDENTITY);
  return new Promise((resolve, reject) => {
    const worker = execFile("python3", ["-I", "-B", "-X", "utf8", outlookReader, "--socket", socketPath, "--detail"],
      { timeout: 95_000, maxBuffer: 8 * 1024 * 1024, env: { PATH: process.env.PATH } }, (error, output) => {
        let data;
        try { data = JSON.parse(output); } catch { return reject(unavailable()); }
        if (!error && data?.mail?.bodyComplete === true && data.mail.coverage === "body" && typeof data.mail.body === "string") {
          return resolve(data);
        }
        if (error?.code !== 1) return reject(unavailable());
        const code = data?.code;
        if (Object.hasOwn(mailBrowserMessages, code)) return reject(new ApiError(409, code, mailBrowserMessages[code]));
        if (code === "BROWSER_BUSY") return reject(new ApiError(409, code, "服务器 Chrome 正在同步，请稍后再试。"));
        if (code === "OUTLOOK_DETAIL_MISMATCH") return reject(new ApiError(409, code, "Outlook 返回的邮件与所选记录不匹配，请重新读取。"));
        if (code === "OUTLOOK_NO_BODY") return reject(new ApiError(422, code, "未能读取这封邮件的正文，请在 Outlook 中查看原件。"));
        reject(unavailable());
      });
    worker.stdin.on("error", () => reject(unavailable()));
    worker.stdin.end(locator);
  });
}

// A fixed Unix socket connects the workspace to its owner's isolated Chrome session.
export function readBrowser(socketPath, path, input) {
  if (!socketPath) throw new ApiError(404, "BROWSER_DISABLED", "此服务器尚未启用私人浏览器。");
  if (path === "/outlook/detail") return readOutlookDetail(socketPath, input?.mail);
  const courses = path === "/canvas/courses";
  const crawl = path === "/outlook/crawl";
  const priority = path === "/outlook/flagged";
  const reader = readerBrowserPaths.includes(path);
  const body = priority ? Buffer.from('{"mode":"priority"}') : reader ? Buffer.from(JSON.stringify(input || {})) : null;
  const headers = body ? { "content-type": "application/json", "content-length": body.length } : {};
  const timeout = courses ? 155_000 : crawl ? 120_000 : priority ? 115_000 : reader ? 45_000 : 20_000;
  const limit = (courses ? 12 : crawl ? 14 : priority ? 3 : reader ? 8 : 1) * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path: priority ? "/outlook/scan" : path, headers, method: "POST", signal: AbortSignal.timeout(timeout) }, (res) => {
      let size = 0;
      const chunks = [];
      res.on("error", () => reject(unavailable()));
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > limit) return req.destroy(new Error("response limit"));
        chunks.push(chunk);
      });
      res.on("end", () => {
        let data;
        try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
        catch { return reject(unavailable()); }
        if (res.statusCode === 200) {
          if (reader) {
            if (path === "/outlook/locate" ? data?.opened !== true : !Array.isArray(data?.mails) || typeof data.note !== "string") {
              return reject(unavailable());
            }
          } else if (path === "/canvas/feed") {
            if (typeof data?.url !== "string") return reject(unavailable());
          } else {
            if (!Number.isFinite(Date.parse(data?.fetchedAt))) return reject(unavailable());
            const lists = courses ? ["courses", "assignments", "materials"] : ["mails"];
            if (lists.some((field) => !Array.isArray(data[field]))) return reject(unavailable());
          }
          return resolve(data);
        }
        if (res.statusCode === 409) {
          if ((reader || priority) && Object.hasOwn(mailBrowserMessages, data?.code)) {
            return reject(new ApiError(409, data.code, mailBrowserMessages[data.code]));
          }
          if (courses && data?.code === "CANVAS_BROWSER_LOGIN_REQUIRED") {
            return reject(new ApiError(409, data.code, "学校要求重新验证。请在服务器 Chrome 完成登录，工作台会自动重试。"));
          }
          if (courses && data?.code === "BROWSER_CANVAS_INCOMPLETE") {
            return reject(new ApiError(409, data.code, "暂时未能完整读取 Canvas 课程或作业页面，请稍后再试。"));
          }
          if ((courses || reader || priority) && data?.code === "BROWSER_BUSY") {
            return reject(new ApiError(409, data.code, "服务器 Chrome 正在同步，请稍后再试。"));
          }
          const message = Object.hasOwn(browserViewMessages, data?.code) ? browserViewMessages[data.code]
            : "请在服务器 Chrome 中打开相应的页面，再重试读取。";
          return reject(new ApiError(409, "BROWSER_VIEW_REQUIRED", message));
        }
        reject(unavailable());
      });
    });
    req.on("error", () => reject(unavailable()));
    req.end(body);
  });
}

export function readBrowserMaterial(socketPath, input) {
  if (!socketPath) throw new ApiError(404, "BROWSER_DISABLED", "此服务器尚未启用私人浏览器。");
  const body = Buffer.from(JSON.stringify(input || {}));
  const headers = { "content-type": "application/json", "content-length": body.length };
  const limit = MAX_MATERIAL_BYTES + 512 * 1024;
  return new Promise((resolve, reject) => {
    const unavailable = () => new ApiError(503, "BROWSER_UNAVAILABLE", "服务器 Chrome 暂时未就绪，请稍后重试。");
    const req = request({ socketPath, path: "/canvas/material", headers, method: "POST", signal: AbortSignal.timeout(55_000) }, (res) => {
      let size = 0;
      const chunks = [];
      res.on("error", () => reject(unavailable()));
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > limit) return req.destroy(new Error("material response limit"));
        chunks.push(chunk);
      });
      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const rawMeta = res.headers["x-material-meta"];
        if (res.statusCode === 200 && typeof rawMeta === "string") {
          try {
            const meta = JSON.parse(Buffer.from(rawMeta, "base64url").toString("utf8"));
            return resolve({ binary: buffer, meta });
          } catch {
            return reject(unavailable());
          }
        }
        let data;
        try { data = JSON.parse(buffer.toString("utf8")); }
        catch { return reject(unavailable()); }
        if (res.statusCode === 200) return resolve(data);
        if (res.statusCode === 409) {
          if (data?.code === "BROWSER_BUSY") {
            return reject(new ApiError(409, "BROWSER_BUSY", "服务器 Chrome 正在同步，请稍后重试。"));
          }
          if (Object.hasOwn(materialBrowserMessages, data?.code)) {
            return reject(new ApiError(409, data.code, materialBrowserMessages[data.code]));
          }
        }
        reject(unavailable());
      });
    });
    req.on("error", () => reject(unavailable()));
    req.end(body);
  });
}
