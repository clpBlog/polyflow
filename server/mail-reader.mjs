import { ApiError, readJson, sendJson } from "./http.mjs";
import { readBrowser } from "./browser-client.mjs";
import { createReaderStore, readerStateLimit, bad } from "./mail-reader-state.mjs";
import { pickMails, readerAI } from "./mail-reader-ai.mjs";
export { mockMailEnvelope } from "./mail-reader-ai.mjs";

const actionable = new Set(["scan", "current", "locate", "summarize", "translate", "chat"]);
const methodError = () => new ApiError(405, "METHOD_NOT_ALLOWED", "不支持此邮件轻读操作。");

export function createMailReader({ directory, browserSocket, complete, browserRequest = readBrowser }) {
  const store = createReaderStore(directory);
  let windowStart = 0, requests = 0;

  async function handle(req, res, path) {
    const prefix = "/api/mail-reader/";
    if (!path.startsWith(prefix)) return false;
    const action = path.slice(prefix.length);
    if (action === "state") {
      if (!["GET", "PUT"].includes(req.method)) throw methodError();
      const result = req.method === "GET" ? await store.get() : await store.put(await readJson(req, readerStateLimit));
      sendJson(res, 200, result);
      return true;
    }
    if (!actionable.has(action)) throw new ApiError(404, "NOT_FOUND", "邮件轻读没有这个接口。");
    if (req.method !== "POST") throw methodError();
    const input = await readJson(req, 1024 * 1024);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw bad("请输入有效的邮件轻读请求。");
    if (action === "scan" || action === "current") {
      if (action === "scan" && ![30, 100, 200].includes(input.limit)) throw bad("扫描上限可选 30、100 或 200 封。");
      const result = await browserRequest(browserSocket, "/outlook/" + action, action === "scan" ? { limit: input.limit } : {});
      sendJson(res, 200, result);
      return true;
    }
    const state = await store.get();
    if (action === "locate") {
      const [mail] = pickMails(state.mails, [input.id], 1);
      if (!mail.sourceKey && !mail.sourceURL) throw bad("这封邮件没有 Outlook 原邮件定位信息。");
      const result = await browserRequest(browserSocket, "/outlook/locate", { mail: {
        title: mail.title, subject: mail.subject, sourceOrigin: mail.sourceOrigin, sourceURL: mail.sourceURL,
        sourceKey: mail.sourceKey?.startsWith("outlook:") ? mail.sourceKey : "",
        preview: mail.preview || "", body: mail.preview ? "" : mail.body || ""
      } });
      sendJson(res, 200, result);
      return true;
    }
    if (Date.now() - windowStart >= 60_000) { windowStart = Date.now(); requests = 0; }
    if (requests >= 20) throw new ApiError(429, "MAIL_READER_RATE_LIMIT", "邮件轻读请求较多，请稍后再试。");
    requests++;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once("close", cancel);
    if (res.destroyed) cancel();
    try {
      const result = await readerAI(action, state, input, complete, controller.signal);
      if (!res.destroyed) sendJson(res, 200, result);
    } finally {
      res.off("close", cancel);
    }
    return true;
  }
  return { handle };
}
