import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { decryptCredential, encryptCredential } from "./credential-crypto.mjs";
import { syncCanvasCalendar } from "./cloud-canvas.mjs";
import { createCanvasOAuth } from "./canvas-oauth.mjs";
import { createGraphMail } from "./graph-mail.mjs";
import { ApiError } from "./http.mjs";
import { readBrowser } from "./browser-client.mjs";
import { outlookOrigins } from "./mail-reader-state.mjs";
import { snapshotPayload } from "./publish-snapshot.mjs";

const refreshInterval = 5 * 60_000;
const priorityBusyDelays = [2_000, 6_000, 15_000];

function browserCourseSnapshot(result, previous, localDetails = false) {
  const data = snapshotPayload("canvas", result);
  // The desktop adapter has already normalized these to plain text. Keep
  // assignment instructions locally without changing remote snapshot fields.
  if (localDetails) {
    data.materials.forEach((item, index) => {
      item.moduleId = result.materials[index].moduleId;
    });
    data.assignments.forEach((assignment, index) => {
      const details = result.assignments[index];
      assignment.description = details.description.slice(0, 20000);
      assignment.requirements = details.requirements.slice(0, 12);
      if (details.materialIds?.length) assignment.materialIds = details.materialIds.slice(0, 20);
    });
  }
  const roster = new Set(data.courses.map(course => course.id));
  function unavailable(ids = []) {
    if (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !/^[1-9]\d{0,19}$/.test(id) || !roster.has(id))) {
      throw new TypeError("Invalid unavailable course IDs");
    }
    return new Set(ids);
  }
  const missing = unavailable(result.unavailableCourseIds);
  const missingMaterials = unavailable(result.unavailableMaterialCourseIds);
  if (missing.size && missing.size === roster.size && !data.assignments.length && !data.materials.length) {
    throw new ApiError(409, "BROWSER_CANVAS_INCOMPLETE", `本次未能读取这 ${missing.size} 门课程的作业列表。`);
  }
  const warnings = [];
  if (missing.size) {
    const observed = new Set(data.assignments.map(item => item.id));
    const retained = (previous?.assignments || []).filter(item => missing.has(item.courseId) && !observed.has(item.id));
    data.assignments = data.assignments.concat(retained);
    data.counts.assignments = data.assignments.length;
    warnings.push(`有 ${missing.size} 门课程的作业列表未能完整读取。` +
      (retained.length ? `其中 ${retained.length} 项作业沿用之前的同步记录。` : ""));
  }
  const affected = new Set([...missing, ...missingMaterials]);
  for (const item of data.materials) affected.delete(item.courseId);
  const retained = (previous?.materials || []).filter(item => affected.has(item.courseId));
  data.materials = data.materials.concat(retained);
  data.counts.materials = data.materials.length;
  if (missingMaterials.size) warnings.push(`有 ${missingMaterials.size} 门课程的资料未能完整读取。`);
  if (retained.length) warnings.push(`${retained.length} 份资料沿用之前的同步记录。`);
  if (warnings.length) data.warning = warnings.join("");
  return data;
}

export function createPrivateSources({ desktop, directory, origin, canvasBaseUrl, getKey, canvasToken, fetchCanvasToken, browserSocket, schoolLogin = null, hasDeviceOutlook = () => false, waitForBrowser = sleep }) {
  const graph = createGraphMail({ directory, origin, getKey, desktop: desktop?.graph, env: desktop ? {} : process.env });
  const school = createCanvasOAuth({ directory, origin, canvasBaseUrl, getKey, env: desktop ? {} : process.env });
  const feedFile = join(directory, "canvas-calendar-connection.json");
  const browserCanvasFile = join(directory, "browser-canvas.json");
  const browserMailEnabled = Boolean(desktop?.mail || browserSocket);
  const browserMailFile = join(directory, "browser-outlook.json");
  const cacheFile = (source) => join(directory, "direct-" + source + ".json");
  const pending = new Map();
  let priorityRetry;
  const tokenId = canvasToken && createHash("sha256").update(canvasBaseUrl + "\n" + canvasToken).digest("hex");

  async function read(file) {
    try { return JSON.parse(await readFile(file, "utf8")); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
  }

  async function write(file, data) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = file + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temporary, JSON.stringify(data), { mode: 0o600, flag: "wx" });
      await rename(temporary, file);
    } finally { await rm(temporary, { force: true }); }
  }

  // Serialize a refresh with account replacement/disconnect for that provider.
  function serial(source, action, sameRequest = "") {
    const before = pending.get(source);
    if (sameRequest && before?.key === sameRequest) return before.work;
    const work = (before?.work || Promise.resolve()).catch(() => {}).then(action);
    pending.set(source, { work, key: sameRequest });
    return work.finally(() => { if (pending.get(source)?.work === work) pending.delete(source); });
  }

  async function canvasConnections() {
    const hasPythonLogin = Boolean(schoolLogin && await schoolLogin.hasCredentials());
    const [grant, rawBrowser, feed] = await Promise.all([
      school.status(), (desktop || browserSocket || hasPythonLogin) ? read(browserCanvasFile) : null, read(feedFile)
    ]);
    const browser = rawBrowser || (hasPythonLogin ? { id: randomUUID(), checkedAt: "1970-01-01T00:00:00.000Z", data: null } : null);
    return { grant, browser, feed };
  }

  function canvasSource({ grant, browser, feed }) {
    if (grant.connectionId) return { kind: "oauth", id: grant.connectionId };
    if (browser?.data && !browser.hideCached) return { kind: "browser", id: browser.id };
    if (feed) return { kind: "calendar", id: feed.id };
    return tokenId ? { kind: "token", id: tokenId } : null;
  }

  async function readBrowserCanvas(record, force) {
    if (!force && record.data && Date.now() - Date.parse(record.checkedAt) < refreshInterval) return record;
    let { data, id, sourceAccountKey, hideCached } = record;
    let error = null;
    try {
      const usePython = Boolean(schoolLogin && await schoolLogin.hasCredentials());
      const result = await serial("browser", () =>
        desktop ? desktop.syncCanvas() : usePython ? schoolLogin.syncCanvas() : readBrowser(browserSocket, "/canvas/courses")
      );
      const account = typeof result.sourceAccountKey === "string" && /^[a-f0-9]{64}$/.test(result.sourceAccountKey)
        ? result.sourceAccountKey : null;
      const changedAccount = Boolean(account && sourceAccountKey && account !== sourceAccountKey);
      if (changedAccount) hideCached = true;
      data = browserCourseSnapshot(result, account && account === sourceAccountKey ? record.data : null, Boolean(desktop));
      if (changedAccount) id = randomUUID();
      sourceAccountKey = account;
      hideCached = false;
    } catch (cause) {
      error = cause instanceof ApiError ? { status: cause.status, code: cause.code, message: cause.message }
        : { status: 502, code: "CANVAS_BROWSER_READ_FAILED", message: "服务器暂时无法读取完整的 Canvas 课程和作业。" };
    }
    const updated = { id, checkedAt: new Date().toISOString(), data, error, sourceAccountKey, hideCached };
    await write(browserCanvasFile, updated);
    return updated;
  }

  async function readCalendar(feed, force) {
    let cached = feed.data;
    if (!cached) {
      // Older deployments kept calendar data in the cache shared with Canvas OAuth.
      const legacy = await read(cacheFile("canvas"));
      if (legacy?.id === feed.id) {
        cached = legacy.data;
        await write(feedFile, { ...feed, data: cached });
        await rm(cacheFile("canvas"), { force: true });
      }
    }
    if (!force && cached && Date.now() - Date.parse(cached.fetchedAt) < refreshInterval) return cached;
    let data;
    try {
      const credential = decryptCredential(feed.encrypted, await getKey());
      data = await syncCanvasCalendar(credential.url, canvasBaseUrl);
    } catch (error) {
      if (!cached) throw error;
      const reason = error instanceof ApiError ? error.message : "学校日历暂时无法读取。";
      return { ...cached, warning: ["日历显示上次成功订阅的内容。" + reason, cached.warning].filter(Boolean).join(" ") };
    }
    await write(feedFile, { ...feed, data });
    return data;
  }

  async function refresh(source, force = false, scheduled = false) {
    return serial(source, async () => {
      const links = source === "canvas" ? await canvasConnections() : null;
      if (links && !links.grant.connectionId) {
        const [browser, calendar] = await Promise.all([
          links.browser && readBrowserCanvas(links.browser, force || scheduled),
          links.feed && readCalendar(links.feed, force).then(data => ({ data }), error => ({ error }))
        ]);
        links.browser = browser;
        if (browser?.data && !browser.hideCached) {
          const events = calendar?.data?.events || [];
          const warning = [
            browser.error && "课程和作业显示上次成功同步的内容。" + browser.error.message,
            browser.data.warning,
            calendar?.error ? "日历活动暂时无法读取。" : calendar?.data?.warning
          ].filter(Boolean).join(" ");
          return { ...browser.data, events, counts: { ...browser.data.counts, events: events.length },
            ...(warning && { warning }), ...(browser.error && { warningCode: browser.error.code }) };
        }
        if (calendar?.error) throw calendar.error;
        if (calendar?.data) return calendar.data;
      }
      const connection = links ? canvasSource(links) : await graph.status();
      const id = source === "canvas" ? connection?.id : connection.connectionId;
      if (!id) {
        if (source !== "outlook" || !browserMailEnabled) return null;
        const saved = await read(browserMailFile);
        // Web mail on desktop is read only on demand, never by the timer.
        if (desktop?.mail) return saved && (force ? readBrowserMail(saved) : saved.data);
        if (connection.needsLogin || saved?.paused || ((!saved || saved.automatic) && await hasDeviceOutlook())) return null;
        if (!force && (!scheduled || !saved?.data || Date.now() - Date.parse(saved.checkedAt || saved.data.fetchedAt) < refreshInterval)) {
          return saved?.data ? browserMailSnapshot(saved) : null;
        }
        const record = saved || { id: randomUUID(), automatic: true };
        try { return await readBrowserMail(record, force && !scheduled); }
        catch (error) {
          const cause = error instanceof ApiError ? error : new ApiError(502, "BROWSER_UNAVAILABLE", "暂时无法读取重点邮件，请稍后重试。");
          const failed = { ...record, checkedAt: new Date().toISOString(), error: { code: cause.code, message: cause.message } };
          await write(browserMailFile, failed);
          if (failed.data) return browserMailSnapshot(failed);
          throw cause;
        }
      }
      const record = await read(cacheFile(source));
      const cached = record?.id === id ? record.data : null;
      if (!force && cached && Date.now() - Date.parse(cached.fetchedAt) < refreshInterval) return cached;
      let data;
      try {
        if (source === "outlook") data = await graph.sync();
        else if (connection.kind === "oauth") data = await school.sync((token) => fetchCanvasToken(cached, token));
        else data = await fetchCanvasToken(cached, canvasToken);
      } catch (error) {
        if (!cached) throw error;
        const reason = error instanceof ApiError ? error.message : "服务器暂时无法更新，请稍后重试。";
        const notice = "当前显示上次成功同步的内容。" + reason;
        return source === "canvas" ? { ...cached, warning: notice } : { ...cached, warnings: [notice] };
      }
      await write(cacheFile(source), { id, data });
      return data;
    }, source === "outlook" && force ? "refresh" : "");
  }

  const timer = setInterval(() => Promise.allSettled(
    ["canvas", "outlook"].filter((source) => !pending.has(source)).map((source) => refresh(source, false, true))
  ), refreshInterval);
  timer.unref();

  function browserMailSnapshot(record) {
    const data = { ...record.data, source: "browser", connectionId: record.id, cached: true };
    if (record.error) {
      data.warningCode = record.error.code;
      data.warnings = [...(data.warnings || []), record.error.message];
    }
    return data;
  }

  async function requestBrowserMail(retryBusy) {
    if (desktop?.mail) return desktop.mail.request("/outlook/flagged");
    const request = () => serial("browser", () => readBrowser(browserSocket, "/outlook/flagged"));
    if (!retryBusy) return request();

    const controller = new AbortController();
    priorityRetry = controller;
    // Reserve the full 115s for an accepted scan within the proxy's 180s.
    const deadline = performance.now() + 30_000;
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          if (pending.has("browser")) throw new ApiError(409, "BROWSER_BUSY", "服务器 Chrome 正在同步，请稍后再试。");
          return await request();
        } catch (error) {
          const delay = priorityBusyDelays[attempt];
          if (error?.code !== "BROWSER_BUSY" || !delay || controller.signal.aborted || performance.now() + delay > deadline) throw error;
          try { await waitForBrowser(delay, undefined, { signal: controller.signal }); }
          catch (cause) { if (!controller.signal.aborted) throw cause; }
          if (controller.signal.aborted || performance.now() > deadline) throw error;
        }
      }
    } finally { priorityRetry = null; }
  }

  async function readBrowserMail(record, retryBusy = false) {
    const result = await requestBrowserMail(retryBusy);
    const data = snapshotPayload("outlook", result);
    const byId = new Map(result.mails.map(mail => [mail.id, mail]));
    for (const mail of data.mails) {
      const row = byId.get(mail.id);
      if (desktop?.mail || (typeof row.sourceKey === "string" && row.sourceKey.length <= 4000 &&
          outlookOrigins.has(row.sourceOrigin) &&
          row.sourceKey.startsWith("outlook:" + row.sourceOrigin + ":"))) {
        mail.sourceKey = row.sourceKey;
        mail.sourceOrigin = row.sourceOrigin;
      }
    }
    if (Array.isArray(result.warnings)) data.warnings = result.warnings.filter(v => typeof v === "string").slice(0, 10);
    if (typeof result.priorityComplete === "boolean") data.priorityComplete = result.priorityComplete;
    if (result.priorityComplete === false) {
      if (Number.isSafeInteger(result.scanned) && result.scanned >= 0) data.scanned = result.scanned;
      if (result.verifiedEmptyView === true) data.verifiedEmptyView = true;
      if (!data.mails.length) {
        if (desktop?.mail || !(data.scanned > 0 || data.verifiedEmptyView)) {
          throw new ApiError(409, "OUTLOOK_PRIORITY_LIST", "Outlook 重点邮件列表尚未完整载入，请稍后重试。");
        }
        const note = "本次已检查的范围内未发现重点邮件。" + (record.data?.mails?.length ? "已保留上次同步的邮件。" : "收件箱的其他部分尚未检查。");
        data.warnings = [note, ...(data.warnings || [])];
      }
      const seen = new Set(data.mails.map(mail => mail.id));
      data.mails.push(...(record.data?.mails || []).filter(mail => !seen.has(mail.id)));
      data.counts.mails = data.mails.length;
      data.counts.unread = data.mails.filter(mail => mail.unread).length;
      if (!data.warnings?.length) data.warnings = ["本次未能检查完整的重点邮件列表。"];
    }
    const updated = { id: record.id, data, checkedAt: new Date().toISOString(), ...(record.automatic && { automatic: true }) };
    await write(browserMailFile, updated);
    return desktop?.mail ? data : browserMailSnapshot(updated);
  }

  // Ask PolyFlow reads only the snapshot belonging to the selected connection.
  // Use the same serialization as disconnect/account replacement without triggering sync.
  async function cached(source, loadDevice) {
    if (!["canvas", "outlook"].includes(source)) throw new TypeError("Invalid snapshot source");
    return serial(source, async () => {
      async function matching(id) {
        if (!id) return null;
        const record = await read(cacheFile(source));
        return record?.id === id ? record.data : null;
      }
      if (source === "outlook") {
        const grant = await graph.status();
        if (grant.connectionId) return matching(grant.connectionId);
        if (grant.needsLogin) return null;
        const browser = browserMailEnabled && await read(browserMailFile);
        if (!browser || browser.paused) return loadDevice();
        if (browser.automatic) {
          const device = await loadDevice();
          if (device) return device;
        }
        return browser.hideCached ? null : browser.data || null;
      }
      const links = await canvasConnections();
      const active = canvasSource(links);
      if (links.grant.needsLogin && !links.grant.connectionId) return null;
      if (!active) return links.browser?.hideCached ? null : loadDevice();
      if (active.kind === "oauth" || active.kind === "token") return matching(active.id);
      const calendar = links.feed && (links.feed.data || await matching(links.feed.id));
      if (active.kind === "calendar") return calendar;
      return { ...links.browser.data, events: calendar?.events || [],
        ...(desktop && { materialScope: links.browser.sourceAccountKey }) };
    });
  }

  return {
    cached,
    async status() {
      const [links, outlook] = await Promise.all([canvasConnections(), graph.status()]);
      const canvas = canvasSource(links);
      const browser = browserMailEnabled && !outlook.connected ? await read(browserMailFile) : null;
      return { canvas: canvas?.kind, canvasConnectionId: ["oauth", "calendar", "browser"].includes(canvas?.kind) ? canvas.id : null,
        canvasAuth: links.grant, calendarConnected: Boolean(links.feed), browserCanvasConnected: Boolean(links.browser),
        browserCanvasError: links.browser?.error, outlook, browserMailId: browser?.data ? browser.id : null,
        browserMailAutomatic: browser?.automatic === true, browserMailPaused: browser?.paused === true,
        browserMailError: browser?.error?.code, browserMailFetchedAt: browser?.data?.fetchedAt || null };
    },
    refresh,
    importBrowserCanvas: () => serial("canvas", async () => {
      if ((await school.status()).connectionId) throw new ApiError(409, "CANVAS_SOURCE_ACTIVE", "请先在设置中断开 Canvas 学校授权，再切换课程来源。");
      const account = desktop && await desktop.loginCanvas();
      const previous = await read(browserCanvasFile);
      // A failed sync after account replacement must not expose the former snapshot.
      if (previous && account && account !== previous.sourceAccountKey) previous.hideCached = true;
      const updated = await readBrowserCanvas(previous || { id: randomUUID(), data: null }, true);
      if (updated.error) throw new ApiError(updated.error.status, updated.error.code, updated.error.message);
    }),
    disconnectBrowserCanvas: () => serial("canvas", async () => {
      if (desktop) {
        await desktop.forgetCredentials?.();
        await desktop.disconnectCanvas();
      }
      await rm(browserCanvasFile, { force: true });
    }),
    connectDesktopMail: () => serial("outlook", async () => {
      if ((await graph.status()).connected) throw new ApiError(409, "GRAPH_SOURCE_ACTIVE", "请先断开 Microsoft 授权，再切换邮件来源。");
      if (desktop.mail.isSignedIn() && await read(browserMailFile)) return;
      await desktop.mail.connect();
      // No mailbox inspection here. Start with an empty priority view so
      // switching accounts never resurrects another user's priority cache.
      const data = { mails: [], events: [], counts: { mails: 0, unread: 0, events: 0 } };
      await write(browserMailFile, { id: randomUUID(), data });
    }),
    locateDesktopMail: id => serial("outlook", async () => {
      const row = (await read(browserMailFile))?.data.mails.find(mail => mail.id === id);
      if (!row) throw new ApiError(404, "MAIL_NOT_FOUND", "没有找到这封邮件，请重新读取重点邮件。");
      return desktop.mail.request("/outlook/locate", { mail: { sourceKey: row.sourceKey,
        sourceOrigin: row.sourceOrigin, sourceURL: row.link, title: row.subject, preview: row.preview } });
    }),
    connectDesktopGraph: () => serial("outlook", async () => {
      if (desktop?.mail && await read(browserMailFile)) throw new ApiError(409, "WEB_SOURCE_ACTIVE", "请先断开 Outlook 网页版，再切换邮件来源。");
      await graph.connectDesktop();
      await rm(cacheFile("outlook"), { force: true });
    }),
    connectCalendar(url) {
      return serial("canvas", async () => {
        if ((await school.status()).connectionId) throw new ApiError(409, "CANVAS_SOURCE_ACTIVE", "请先在设置中断开 Canvas 学校登录，再更换日历订阅。");
        if (typeof url !== "string" || url.length > 4000) throw new ApiError(400, "INVALID_FEED", "请填写学校 Canvas 的个人日历订阅地址。");
        const data = await syncCanvasCalendar(url, canvasBaseUrl);
        const id = randomUUID();
        const previous = await read(feedFile);
        await write(feedFile, { id, encrypted: encryptCredential({ url }, await getKey()), data });
        if (previous && (await read(cacheFile("canvas")))?.id === previous.id) await rm(cacheFile("canvas"), { force: true });
      });
    },
    disconnectCalendar() {
      return serial("canvas", async () => {
        const feed = await read(feedFile);
        if (feed) {
          await rm(feedFile, { force: true });
          if ((await read(cacheFile("canvas")))?.id === feed.id) await rm(cacheFile("canvas"), { force: true });
        }
      });
    },
    beginCanvas: (res) => school.begin(res),
    completeCanvas: (req, res, url) => serial("canvas", () => school.complete(req, res, url)),
    disconnectCanvas() {
      return serial("canvas", async () => {
        const grant = await school.status();
        await school.disconnect();
        if (grant.connectionId) await rm(cacheFile("canvas"), { force: true });
      });
    },
    beginGraph: (res) => graph.begin(res),
    completeGraph: (req, res, url) => serial("outlook", async () => {
      await graph.complete(req, res, url);
      if (!desktop && browserSocket) await write(browserMailFile, { paused: true });
      else await rm(browserMailFile, { force: true });
    }),
    importBrowserMail: () => serial("outlook", async () => {
      if ((await graph.status()).connected) throw new ApiError(409, "GRAPH_SOURCE_ACTIVE", "请先断开 Microsoft 授权，再切换邮件来源。");
      const previous = await read(browserMailFile);
      return readBrowserMail(previous?.data ? { ...previous, automatic: false } : { id: randomUUID() }, true);
    }),
    disconnectBrowserMail: () => {
      priorityRetry?.abort();
      return serial("outlook", async () => {
        if (desktop?.mail) await desktop.mail.disconnect();
        if (!desktop && browserSocket) await write(browserMailFile, { paused: true });
        else await rm(browserMailFile, { force: true });
      });
    },
    disconnectGraph() {
      return serial("outlook", async () => {
        const pauseBrowser = !desktop && browserSocket && (await graph.status()).connected && !await read(browserMailFile);
        await graph.disconnect();
        await rm(cacheFile("outlook"), { force: true });
        if (pauseBrowser) await write(browserMailFile, { paused: true });
      });
    }
  };
}
