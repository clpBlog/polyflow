import { ApiError, readJson, sendJson } from "./http.mjs";
import { readBrowser } from "./browser-client.mjs";
import {
  bad,
  computeNextRunAt,
  createReaderStore,
  createScheduleStore,
  hasReaderBody,
  markedMailSummaries,
  mergeServerCrawledMails,
  missingMailHeaders,
  outlookOrigins,
  readerBodyLimit,
  readerStateLimit,
  savedMail,
  validateScheduleInput
} from "./mail-reader-state.mjs";
import { pickMails, readerAI } from "./mail-reader-ai.mjs";
export { mockMailEnvelope } from "./mail-reader-ai.mjs";

const actionable = new Set(["scan", "crawl", "current", "locate", "detail", "read-state", "priority-state", "summarize", "translate", "chat"]);
const methodError = () => new ApiError(405, "METHOD_NOT_ALLOWED", "不支持此邮件轻读操作。");
const locatorFields = ["sourceOrigin", "sourceKey", "sourceURL", "title", "subject", "sender", "date", "preview"];

function sameLocator(a, b) {
  return locatorFields.every(key => (a[key] || "") === (b[key] || ""));
}

function checkedBody(original, detail) {
  if (!detail || (detail.id !== undefined && detail.id !== original.id) ||
      ["sourceKey", "sourceOrigin", "sourceURL"].some(key => original[key] && original[key] !== detail[key])) {
    throw new ApiError(409, "OUTLOOK_DETAIL_MISMATCH", "Outlook 返回的邮件与所选记录不匹配，请重新读取。");
  }
  if (typeof detail.body !== "string" || !hasReaderBody({ ...original, coverage:detail.coverage, body:detail.body })) {
    throw new ApiError(422, "OUTLOOK_NO_BODY", "未能读取这封邮件的正文，请在 Outlook 中查看原件。");
  }
  if (detail.body.length > readerBodyLimit) {
    throw new ApiError(413, "OUTLOOK_BODY_LIMIT", "邮件正文超过单封读取上限，请在 Outlook 中查看原件。");
  }
  return detail.body;
}

export function createMailReader({
  directory,
  browserSocket,
  complete,
  browserRequest = readBrowser,
  aiAvailable = () => Boolean(complete),
  now = () => Date.now(),
  schedulerIntervalMs = 30_000
}) {
  const store = createReaderStore(directory);
  const scheduleStore = createScheduleStore(directory);
  let windowStart = 0, requests = 0;
  let crawlInFlight = null;
  const pendingDetails = new Map();

  async function fetchDetail(mail) {
    const locator = Object.fromEntries(locatorFields.filter(key => mail[key]).map(key => [key, mail[key]]));
    if (!locator.sourceOrigin && !locator.sourceURL &&
        ![...outlookOrigins].some(origin => locator.sourceKey?.startsWith(`outlook:${origin}:`))) {
      throw new ApiError(422, "MAIL_DETAIL_SOURCE_UNAVAILABLE", "这条预览没有可读取原文的 Outlook 来源。");
    }
    const detail = await browserRequest(browserSocket, "/outlook/detail", { mail: { id: mail.id, ...locator } });
    const body = checkedBody(mail, detail?.mail);
    let previousRevision, completed;
    try {
      const updated = await store.mutate(latest => {
        const current = savedMail(latest, mail.id);
        if (!sameLocator(mail, current)) {
          throw new ApiError(409, "MAIL_DETAIL_CHANGED", "读取期间邮件来源已变更，请重新打开。");
        }
        previousRevision = latest.revision;
        if (hasReaderBody(current)) return null;
        completed = { ...current, ...missingMailHeaders(current, detail.mail), body, coverage: "body", bodyComplete: true };
        return { ...latest, mails: latest.mails.map(row => row.id === mail.id ? completed : row) };
      });
      return { mail: savedMail(updated, mail.id), previousRevision, revision: updated.revision, cached: true };
    } catch (error) {
      // A full library can still show the fetched letter for this visit. The
      // client must keep that transient body out of its versioned snapshot.
      if (error.code !== "MAIL_READER_LIBRARY_FULL" || !completed) throw error;
      return { mail: completed, previousRevision, revision: previousRevision, cached: false };
    }
  }

  function detailFor(state, id) {
    const mail = savedMail(state, id);
    if (hasReaderBody(mail)) {
      return { mail, previousRevision: state.revision, revision: state.revision, cached: true };
    }
    const pending = pendingDetails.get(id);
    if (pending && sameLocator(pending.mail, mail)) return pending.request;
    const request = fetchDetail(mail).finally(() => {
      if (pendingDetails.get(id)?.request === request) pendingDetails.delete(id);
    });
    pendingDetails.set(id, { mail, request });
    return request;
  }

  async function executeScheduledCrawl({ manual = false } = {}) {
    const startedMs = now();
    const startedIso = new Date(startedMs).toISOString();
    const currentSchedule = await scheduleStore.update((prev) => ({
      ...prev,
      lastRunAt: startedIso,
      lastStatus: "running",
      nextRunAt: prev.enabled ? computeNextRunAt({ ...prev, lastRunAt: startedIso }, startedMs) : ""
    }), startedMs);

    try {
      const limit = [30, 100, 200].includes(currentSchedule.limit) ? currentSchedule.limit : 30;
      const crawled = await browserRequest(browserSocket, "/outlook/crawl", { limit });
      const incoming = Array.isArray(crawled?.mails) ? crawled.mails : [];
      let addedCount = 0;
      let upgradedBodyCount = 0;
      let incomingIds = [];

      const mergedState = await store.mutate((previous) => {
        const merged = mergeServerCrawledMails(previous, incoming, { mode: "merge", selectIncoming: false });
        addedCount = merged.addedCount;
        upgradedBodyCount = merged.upgradedBodyCount;
        incomingIds = merged.incomingIds;
        return {
          ...merged.snapshot,
          coverage: crawled?.note || merged.snapshot.coverage || ""
        };
      });

      let summarizedCount = 0;
      if (currentSchedule.autoSummarize && aiAvailable() && typeof complete === "function" && incomingIds.length) {
        const resultById = new Map((mergedState.results || []).map(r => [r.id, r]));
        const mailById = new Map((mergedState.mails || []).map(m => [m.id, m]));
        const candidates = incomingIds.filter((id) => {
          const existingBrief = resultById.get(id);
          if (!existingBrief) return true;
          return existingBrief.confidence === "low" && mailById.get(id)?.coverage === "body";
        }).slice(0, 45);

        for (let start = 0; start < candidates.length; start += 15) {
          const batch = candidates.slice(start, start + 15);
          try {
            const latestState = await store.get();
            const presentBatch = batch.filter(id => latestState.mails.some(m => m.id === id));
            if (!presentBatch.length) continue;
            const summaryResult = await readerAI("summarize", latestState, { ids: presentBatch, language: "zh" }, complete);
            if (Array.isArray(summaryResult?.items) && summaryResult.items.length) {
              const replaced = new Set(summaryResult.items.map(r => r.id));
              await store.mutate((prev) => {
                const validIds = new Set(prev.mails.map(m => m.id));
                const validItems = summaryResult.items.filter(item => validIds.has(item.id));
                if (!validItems.length) return null;
                return {
                  ...prev,
                  results: prev.results.filter(r => !replaced.has(r.id)).concat(validItems)
                };
              });
              summarizedCount += summaryResult.items.length;
            }
          } catch {
            // Keep crawled emails even if DeepSeek fails or times out on a batch.
            break;
          }
        }
      }

      const finishedMs = now();
      const finishedIso = new Date(finishedMs).toISOString();
      const bodyTotal = incoming.filter(m => m?.body).length;
      const parts = [`Python 已爬取 ${incoming.length} 封邮件（${bodyTotal} 封含原文`];
      if (addedCount) parts.push(`新增 ${addedCount} 封`);
      if (upgradedBodyCount) parts.push(`补齐原文 ${upgradedBodyCount} 封`);
      if (summarizedCount) parts.push(`自动生成简报 ${summarizedCount} 封`);
      const summaryMsg = parts.join("，") + "）。";

      const updatedSchedule = await scheduleStore.update((prev) => ({
        ...prev,
        lastRunAt: finishedIso,
        lastOkAt: finishedIso,
        lastStatus: "ok",
        lastMessage: summaryMsg,
        nextRunAt: prev.enabled ? computeNextRunAt({ ...prev, lastRunAt: finishedIso }, finishedMs) : ""
      }), finishedMs);

      return { schedule: updatedSchedule, crawl: crawled, addedCount, upgradedBodyCount, summarizedCount };
    } catch (error) {
      const failedMs = now();
      const failedIso = new Date(failedMs).toISOString();
      const reason = error instanceof ApiError ? error.message : "自动爬取暂时失败，将在下次计划时间重试。";
      const updatedSchedule = await scheduleStore.update((prev) => {
        let nextRunAt = "";
        if (prev.enabled) {
          const regularNext = computeNextRunAt({ ...prev, lastRunAt: failedIso }, failedMs);
          if (!manual && error?.status === 503) {
            const retryMs = failedMs + 15 * 60_000;
            const regularMs = regularNext ? Date.parse(regularNext) : Infinity;
            nextRunAt = new Date(Math.min(retryMs, regularMs)).toISOString();
          } else {
            nextRunAt = regularNext;
          }
        }
        return {
          ...prev,
          lastRunAt: failedIso,
          lastStatus: "error",
          lastMessage: reason.slice(0, 400),
          nextRunAt
        };
      }, failedMs);
      if (manual) throw error;
      return { schedule: updatedSchedule, error: reason };
    }
  }

  function runScheduledCrawl(options) {
    if (crawlInFlight) return crawlInFlight;
    crawlInFlight = executeScheduledCrawl(options).finally(() => { crawlInFlight = null; });
    return crawlInFlight;
  }

  async function checkSchedule() {
    if (crawlInFlight || !browserSocket) return null;
    try {
      const schedule = await scheduleStore.get();
      if (!schedule.enabled) return null;
      const currentMs = now();
      let targetMs = schedule.nextRunAt ? Date.parse(schedule.nextRunAt) : NaN;
      if (!Number.isFinite(targetMs)) {
        const computed = computeNextRunAt(schedule, currentMs);
        await scheduleStore.update(prev => ({ ...prev, nextRunAt: computed }), currentMs);
        return null;
      }
      if (currentMs >= targetMs) {
        return await runScheduledCrawl({ manual: false });
      }
    } catch {
      // Background timer errors are recorded inside scheduleStore.
    }
    return null;
  }

  let timer = null;
  let bootTimer = null;
  if (browserSocket && schedulerIntervalMs > 0) {
    timer = setInterval(() => { checkSchedule(); }, schedulerIntervalMs);
    timer.unref?.();
    if (schedulerIntervalMs >= 1000) {
      bootTimer = setTimeout(() => { checkSchedule(); }, 5000);
      bootTimer.unref?.();
    }
  }

  function close() {
    if (timer) { clearInterval(timer); timer = null; }
    if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; }
  }

  async function handle(req, res, path) {
    const prefix = "/api/mail-reader/";
    if (!path.startsWith(prefix)) return false;
    const action = path.slice(prefix.length);
    if (action === "marked") {
      if (req.method !== "GET") throw methodError();
      sendJson(res, 200, markedMailSummaries(await store.get()));
      return true;
    }
    if (action === "state") {
      if (!["GET", "PUT"].includes(req.method)) throw methodError();
      const result = req.method === "GET" ? await store.get() : await store.put(await readJson(req, readerStateLimit));
      sendJson(res, 200, result);
      return true;
    }
    if (action === "schedule") {
      if (!["GET", "PUT"].includes(req.method)) throw methodError();
      if (req.method === "GET") {
        let current = await scheduleStore.get();
        if (current.enabled && !current.nextRunAt) {
          current = await scheduleStore.update(prev => ({ ...prev, nextRunAt: computeNextRunAt(prev, now()) }), now());
        }
        sendJson(res, 200, { ...current, running: Boolean(crawlInFlight) });
        return true;
      }
      const input = await readJson(req, 64 * 1024);
      const currentMs = now();
      const saved = await scheduleStore.update((previous) => {
        const validated = validateScheduleInput(input, previous);
        return {
          ...validated,
          nextRunAt: validated.enabled ? computeNextRunAt(validated, currentMs) : ""
        };
      }, currentMs);
      sendJson(res, 200, { ...saved, running: Boolean(crawlInFlight) });
      return true;
    }
    if (action === "schedule/run") {
      if (req.method !== "POST") throw methodError();
      await readJson(req, 16 * 1024);
      const outcome = await runScheduledCrawl({ manual: true });
      const latestState = await store.get();
      sendJson(res, 200, {
        schedule: { ...outcome.schedule, running: false },
        state: latestState,
        addedCount: outcome.addedCount ?? 0,
        upgradedBodyCount: outcome.upgradedBodyCount ?? 0,
        summarizedCount: outcome.summarizedCount ?? 0
      });
      return true;
    }
    if (!actionable.has(action)) throw new ApiError(404, "NOT_FOUND", "邮件轻读没有这个接口。");
    if (req.method !== "POST") throw methodError();
    const priorityState = action === "priority-state";
    const localMark = priorityState || action === "read-state";
    const input = await readJson(req, localMark ? 4096 : 1024 * 1024);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw bad("请输入有效的邮件轻读请求。");
    if (localMark) {
      const { id } = input;
      const field = priorityState ? "manualPriority" : "briefRead";
      const value = priorityState ? input.marked : input.read;
      if (priorityState && Object.keys(input).some(key => key !== "id" && key !== "marked")) throw bad("重点标记只接受邮件 ID 和标记状态。");
      if (typeof value !== "boolean") throw bad(priorityState ? "请指定邮件的重点标记状态。" : "请指定简报的已读状态。");
      let previousRevision;
      const { revision } = await store.mutate(current => {
        const mail = savedMail(current, id);
        previousRevision = current.revision;
        if ((mail[field] === true) === value) return null;
        return { ...current, mails: current.mails.map(row => row.id === id ? { ...row, [field]: value } : row) };
      });
      sendJson(res, 200, { id, [priorityState ? "marked" : "read"]: value, previousRevision, revision });
      return true;
    }
    if (action === "scan" || action === "crawl" || action === "current") {
      if ((action === "scan" || action === "crawl") && ![30, 100, 200].includes(input.limit)) {
        throw bad("扫描上限可选 30、100 或 200 封。");
      }
      const result = await browserRequest(
        browserSocket,
        "/outlook/" + action,
        (action === "scan" || action === "crawl") ? { limit: input.limit } : {}
      );
      sendJson(res, 200, result);
      return true;
    }
    const state = await store.get();
    if (action === "detail") {
      sendJson(res, 200, await detailFor(state, input.id));
      return true;
    }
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
  return { handle, close, checkSchedule, runScheduledCrawl };
}
