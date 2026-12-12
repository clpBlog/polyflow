import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ApiError } from "./http.mjs";
import { serializeWrite, writePrivateJson } from "./private-json.mjs";
import { preserveOutlookHeaders, repairOutlookHeaders } from "../web/src/mailReader.js";

export const readerStateLimit = 16 * 1024 * 1024;
export const readerBodyLimit = 512 * 1024;
export const outlookOrigins = new Set([
  "https://outlook.office.com", "https://outlook.office365.com", "https://outlook.live.com", "https://outlook.cloud.microsoft"
]);
export const levels = ["action", "attention", "optional"];
export const bad = message => new ApiError(400, "INVALID_MAIL_READER_DATA", message);
const invalid = () => bad("邮件轻读数据格式不正确，请检查备份或输入。");

function object(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value;
}

function list(value, max) {
  if (!Array.isArray(value) || value.length > max) throw invalid();
  return value;
}

export function field(value, max, required = false) {
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) throw invalid();
  return value;
}

function copyFields(value, limits) {
  object(value);
  return Object.fromEntries(Object.entries(limits).filter(([key]) => value[key] !== undefined)
    .map(([key, limit]) => [key, field(value[key], limit)]));
}

function enumeration(value, allowed, fallback) {
  if (value === undefined) return fallback;
  if (!allowed.includes(value)) throw invalid();
  return value;
}

function uniqueValues(values) {
  const ids = new Set(values);
  if (values.length !== ids.size) throw invalid();
  return ids;
}

function identifier(value) {
  const id = field(value, 240, true);
  if (/[\x00-\x1f\x7f]/.test(id)) throw invalid();
  return id;
}

export function safeOutlookURL(value, origin = "") {
  if (!value || !URL.canParse(value)) return false;
  const u = new URL(value);
  return outlookOrigins.has(u.origin) && (!origin || u.origin === origin) && !u.username && !u.password &&
    /^\/mail\/(?:[^/?#]+\/)*(?:id|deeplink\/read)\/[^/]+\/?$/i.test(u.pathname);
}

const headerLimits = { subject: 4000, sender: 2000 };

export function missingMailHeaders(saved, detail) {
  const headers = {};
  for (const [key, limit] of Object.entries(headerLimits)) {
    const value = detail[key];
    if (saved[key]?.trim() || typeof value !== "string" || value.length > limit) continue;
    const header = value.trim();
    if (header && !/[\x00-\x1f\x7f]/.test(header)) headers[key] = header;
  }
  return headers;
}

// Historical Outlook previews sometimes contain a seven-line accessibility
// record: label, avatar, sender, subject, date, actual excerpt, flag status.
function incompleteOutlookBody(mail) {
  if (!mail?.body || !mail.preview || mail.body.length > mail.preview.length * 2) return false;
  const origin = mail.sourceOrigin || mail.sourceURL || (mail.sourceKey?.startsWith("outlook:") && mail.sourceKey.slice(8)) || "";
  if (!/^https:\/\/outlook\.(?:office(?:365)?\.com|live\.com|cloud\.microsoft)(?:$|[/:])/i.test(origin)) return false;
  const clean = value => (value || "").replace(/[\u200b-\u200f\uE000-\uF8FF]/g, "").replace(/\s+/g, " ").trim();
  const letters = value => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const lines = mail.preview.trim().split(/\r?\n/).map(clean);
  const title = clean(mail.title), subject = clean(mail.subject), sender = clean(mail.sender);
  let excerpt;
  if (lines.length === 1) {
    // A flattened accessibility label can also be a single line.
    if ([title,subject,sender].some(field => field && lines[0].includes(field)) ||
        /^(?:Unread\b|Selected\b|Collapsed\b|未读|未讀|已折叠|已摺疊)/i.test(lines[0])) return false;
    excerpt = lines[0];
  } else {
    const i = lines.findIndex((line,k) => k > 0 && line &&
      (line === subject || line === title || title.endsWith(" · " + line)));
    const date = lines[i + 1];
    if (i < 1 || !date || !(date === clean(mail.date) ||
        /\d[:./年月-]\d|周|週|星期|今天|昨天|今日|昨日|today|yesterday|\b(?:mon|tue|wed|thu|fri|sat|sun)\w*\b|[a-z]{3,9} \d|\d [a-z]{3,9}/i.test(date))) return false;
    excerpt = lines[i + 2] || "";
  }
  const sample = letters(excerpt), body = letters(mail.body);
  // Require a substantial missing tail. Real short messages and differences
  // in HTML wrapping, punctuation or whitespace don't meet these thresholds.
  return sample.length >= 64 && sample.length - body.length >= 32 && body.length <= .72 * sample.length;
}

const localMailFlags = ["briefRead", "manualPriority"];

function mailRow(value) {
  const m = repairOutlookHeaders(copyFields(value, {
    title: 4000, ...headerLimits, date: 1000, preview: 40000, body: readerBodyLimit,
    sourceKey: 50000, sourceURL: 8192, sourceOrigin: 256, capturedAt: 128
  }));
  m.id = identifier(value.id);
  if (!m.title?.trim()) throw invalid();
  m.coverage = enumeration(value.coverage, ["body", "preview"], m.body ? "body" : "preview");
  if (m.coverage === "body" && !m.body?.trim()) throw invalid();
  if (value.bodyComplete !== undefined && typeof value.bodyComplete !== "boolean") throw invalid();
  if (value.bodyComplete === true && m.coverage === "body") m.bodyComplete = true;
  // The older DOM and Python crawlers clipped at 38,000 UTF-16 units and
  // Unicode code points respectively, without storing a truncation flag.
  if (!m.bodyComplete && m.coverage === "body" && (m.sourceOrigin || m.sourceURL || m.sourceKey?.startsWith("outlook:")) &&
      m.body.length >= 38000 && (m.body.length === 38000 || [...m.body].length === 38000)) {
    m.coverage = "preview";
  }
  if (m.coverage === "body" && incompleteOutlookBody(m)) {
    m.coverage = "preview";
    delete m.bodyComplete;
  }
  if (value.selected !== undefined && typeof value.selected !== "boolean") throw invalid();
  m.selected = value.selected ?? true;
  for (const key of localMailFlags) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== "boolean") throw invalid();
    m[key] = value[key];
  }
  if (m.sourceOrigin && !outlookOrigins.has(m.sourceOrigin)) throw invalid();
  if (m.sourceURL && !safeOutlookURL(m.sourceURL, m.sourceOrigin)) throw bad("原邮件地址需要指向 Outlook 邮件阅读页。");
  return m;
}

export function savedMail(state, id) {
  const key = identifier(id);
  const mail = state.mails.find(row => row.id === key);
  if (!mail) throw new ApiError(404, "MAIL_DETAIL_NOT_FOUND", "这封邮件已不在轻读库中，请刷新列表。");
  return mail;
}

// Older capture keys can contain a whole rendered row or message. Only pass
// recognized provider identifiers to the lightweight home/reminder view.
export function markedMailSummaries(state) {
  const mails = state.mails.filter(mail => mail.manualPriority === true).map(mail => {
    const summary = { id: mail.id, title: mail.subject?.trim() || mail.title, sender: mail.sender || "", date: mail.date || "", briefRead: mail.briefRead === true };
    const key = mail.sourceKey || "";
    const origin = [...outlookOrigins].find(origin => key.startsWith("outlook:" + origin + ":"));
    const prefix = origin && "outlook:" + origin + ":";
    if (/^capture:[0-9a-f]{64}$/.test(key) || /^inbox:[A-Za-z0-9_@.+/=-]{1,240}$/.test(key) ||
        (origin && (!mail.sourceOrigin || mail.sourceOrigin === origin) && /^[A-Za-z0-9_+./=-]{1,2048}$/.test(key.slice(prefix.length)))) {
      summary.sourceKey = key;
    }
    if (mail.sourceURL) {
      const url = new URL(mail.sourceURL);
      summary.sourceURL = url.origin + url.pathname;
    }
    return summary;
  });
  return { revision: state.revision, mails };
}

export function hasReaderBody(mail) {
  return mail.coverage === "body" && Boolean(mail.body?.trim()) && !incompleteOutlookBody(mail);
}

function resultRow(value, ids) {
  const r = copyFields(value, { summary: 10000, action: 10000, evidence: 10000, deadline: 10000 });
  r.id = identifier(value.id);
  if (!ids.has(r.id)) throw invalid();
  r.priority = enumeration(value.priority, levels, "attention");
  r.confidence = enumeration(value.confidence, ["low", "high"], "low");
  return r;
}

function chatRow(value, ids) {
  const c = copyFields(value, { content: 100000, error: 2000 });
  if (!c.content?.trim() || !["assistant", "user"].includes(value.role)) throw invalid();
  c.role = value.role;
  if (value.id !== undefined) c.id = identifier(value.id);
  if (value.sourceIds !== undefined) {
    c.sourceIds = list(value.sourceIds, 4000).map(identifier);
    if (c.sourceIds.some(id => !ids.has(id))) throw invalid();
  }
  return c;
}

function translationRow(value) {
  if (value == null) return null;
  const result = copyFields(value, {
    subject: 10000, translation: 600000, originalTitle: 10000, capturedAt: 128, language: 10, id: 240
  });
  if (!result.translation?.trim()) throw invalid();
  result.notes = list(value.notes ?? [], 400).map(note => field(note, 10000));
  return result;
}

export function readerSnapshot(input) {
  const value = object(input);
  if (value.schema !== undefined && value.schema !== 1) throw bad("此版本的邮件轻读备份暂不支持。");
  const mails = list(value.mails, 4000).map(mailRow);
  const ids = uniqueValues(mails.map(m => m.id));
  const results = list(value.results ?? [], 4000).map(r => resultRow(r, ids));
  uniqueValues(results.map(r => r.id));
  const chats = list(value.chats ?? [], 10000).map(c => chatRow(c, ids));
  const settings = copyFields(value.settings ?? {}, { focus: 2000, timezone: 100 });
  settings.timezone ||= "Asia/Hong_Kong";
  settings.focus ||= "";
  try { new Intl.DateTimeFormat("en", { timeZone: settings.timezone }); }
  catch { throw bad("请输入有效的时区，例如 Asia/Hong_Kong。"); }
  return {
    schema: 1, mails, results, chats, translation: translationRow(value.translation), settings,
    filter: enumeration(value.filter, ["all", ...levels], "all"),
    chatScope: enumeration(value.chatScope, ["all", "selected"], "all"),
    coverage: field(value.coverage, 10000), resultMeta: field(value.resultMeta, 10000)
  };
}

export function createReaderStore(directory) {
  const file = join(directory, "mail-reader.json");
  async function persist(next) {
    if (Buffer.byteLength(JSON.stringify(next)) > readerStateLimit) {
      throw new ApiError(413, "MAIL_READER_LIBRARY_FULL", "邮件轻读库已达容量上限。");
    }
    await writePrivateJson(file, next);
    return next;
  }
  async function get() {
    let raw;
    try { raw = await readFile(file, "utf8"); }
    catch (error) {
      if (error.code === "ENOENT") return { ...readerSnapshot({ mails: [] }), revision: 0 };
      throw error;
    }
    const parsed = JSON.parse(raw);
    if (!Number.isSafeInteger(parsed.revision) || parsed.revision < 1) throw new Error("Invalid stored revision");
    return { ...readerSnapshot(parsed), revision: parsed.revision, savedAt: parsed.savedAt };
  }
  function put(input) {
    if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw bad("保存邮件轻读记录时需要当前版本号。");
    const snapshot = readerSnapshot(input);
    return serializeWrite(file, async () => {
      const previous = await get();
      if (previous.revision !== input.revision) {
        throw new ApiError(409, "MAIL_READER_CONFLICT", "另一台设备已更新邮件轻读记录，请导出当前草稿并重新载入。");
      }
      // Preserve flags omitted by older clients. Explicit backup values can restore either state.
      const previousById = new Map(previous.mails.map(mail => [mail.id, mail]));
      snapshot.mails = snapshot.mails.map(mail => {
        const old = previousById.get(mail.id);
        for (const key of localMailFlags) {
          if (mail[key] === undefined && old?.[key] !== undefined) mail[key] = old[key];
        }
        return preserveOutlookHeaders(mail, old);
      });
      const next = { ...snapshot, revision: previous.revision + 1, savedAt: new Date().toISOString() };
      return persist(next);
    });
  }
  function mutate(transform) {
    return serializeWrite(file, async () => {
      const previous = await get();
      const candidate = await transform(previous);
      if (!candidate) return previous;
      const snapshot = readerSnapshot(candidate);
      const next = { ...snapshot, revision: previous.revision + 1, savedAt: new Date().toISOString() };
      return persist(next);
    });
  }
  return { get, put, mutate };
}

export function serverFingerprint(m) {
  return m.sourceKey || [m.title, m.sender, m.date, m.preview, m.body]
    .map(value => String(value || "").replace(/\s+/g, " ").trim()).join("\u001f");
}

export function mergeServerCrawledMails(state, incoming, { mode = "merge", selectIncoming = false } = {}) {
  const existing = Array.isArray(state?.mails) ? state.mails.map(repairOutlookHeaders) : [];
  const byKey = new Map();
  const byConvPreview = new Map();
  for (const old of existing) {
    byKey.set(serverFingerprint(old), old);
    if (!hasReaderBody(old) && old.sourceKey?.startsWith("outlook:") && !byConvPreview.has(old.sourceKey)) {
      byConvPreview.set(old.sourceKey, old);
    }
  }
  const matchedOldIds = new Set();
  const updatedIncoming = [];
  let addedCount = 0;
  let upgradedBodyCount = 0;

  for (const item of incoming) {
    let raw = repairOutlookHeaders(item);
    const key = serverFingerprint(raw);
    let old = byKey.get(key);
    if (!old && raw.conversationKey && byConvPreview.has(raw.conversationKey)) {
      const candidate = byConvPreview.get(raw.conversationKey);
      if (!matchedOldIds.has(candidate.id)) old = candidate;
    }
    if (old) {
      matchedOldIds.add(old.id);
      raw = preserveOutlookHeaders(raw, old);
    }
    const keepVerified = old?.bodyComplete === true;
    const body = keepVerified ? old.body : raw.body || old?.body || "";
    if (!old) addedCount++;
    else if (!old.body && body) upgradedBodyCount++;

    const clean = {
      id: old?.id || randomUUID(),
      title: raw.title || old?.title || "（无主题）",
      subject: raw.subject || old?.subject || raw.title || old?.title || "",
      sender: raw.sender || old?.sender || "",
      date: raw.date || old?.date || "",
      preview: raw.preview || old?.preview || "",
      body,
      coverage: keepVerified ? "body" : (raw.body ? raw.coverage : old?.coverage) || (body ? "body" : "preview"),
      ...(keepVerified ? { bodyComplete: true } : {}),
      ...(old?.briefRead !== undefined && { briefRead: old.briefRead }),
      ...(old?.manualPriority !== undefined && { manualPriority: old.manualPriority }),
      sourceKey: raw.sourceKey || old?.sourceKey || "",
      sourceOrigin: raw.sourceOrigin || old?.sourceOrigin || "",
      ...(raw.sourceURL || old?.sourceURL ? { sourceURL: raw.sourceURL || old?.sourceURL } : {}),
      capturedAt: raw.capturedAt || new Date().toISOString(),
      selected: selectIncoming ? true : (old?.selected ?? true)
    };
    updatedIncoming.push(clean);
  }

  let mails;
  if (mode === "replace") {
    mails = updatedIncoming;
  } else {
    const remainder = existing
      .filter(old => !matchedOldIds.has(old.id))
      .map(old => selectIncoming ? { ...old, selected: false } : old);
    mails = [...updatedIncoming, ...remainder];
  }

  const keptIds = new Set(mails.map(m => m.id));
  const results = (state.results ?? []).filter(r => keptIds.has(r.id));
  const chats = (state.chats ?? []).map(c => (
    Array.isArray(c.sourceIds) ? { ...c, sourceIds: c.sourceIds.filter(id => keptIds.has(id)) } : c
  ));

  return {
    snapshot: { ...state, mails, results, chats },
    addedCount,
    upgradedBodyCount,
    incomingIds: updatedIncoming.map(m => m.id)
  };
}

export const scheduleFrequencies = ["daily", "12h", "6h"];

function zonedParts(ms, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second)
  };
}

function zonedTimeToUtcMs(year, month, day, hour, minute, timeZone) {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = targetAsUtc;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(guess, timeZone);
    const observedAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    guess += targetAsUtc - observedAsUtc;
  }
  return guess;
}

export function defaultSchedule() {
  return {
    enabled: false,
    frequency: "daily",
    dailyTime: "08:30",
    timezone: "Asia/Hong_Kong",
    limit: 30,
    autoSummarize: true,
    lastRunAt: "",
    lastOkAt: "",
    lastStatus: "",
    lastMessage: "",
    nextRunAt: ""
  };
}

export function validateScheduleInput(input, previous = defaultSchedule()) {
  const value = object(input);
  const enabled = value.enabled === undefined ? previous.enabled : Boolean(value.enabled);
  if (value.enabled !== undefined && typeof value.enabled !== "boolean") throw invalid();
  const frequency = enumeration(value.frequency, scheduleFrequencies, previous.frequency || "daily");
  const dailyTime = value.dailyTime === undefined ? (previous.dailyTime || "08:30") : field(value.dailyTime, 5, true);
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(dailyTime)) {
    throw bad("定时时间格式请填写 HH:MM，例如 08:30。");
  }
  const timezone = value.timezone === undefined ? (previous.timezone || "Asia/Hong_Kong") : field(value.timezone, 100, true);
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); }
  catch { throw bad("请输入有效的时区，例如 Asia/Hong_Kong。"); }
  const limit = value.limit === undefined ? (previous.limit || 30) : value.limit;
  if (![30, 100, 200].includes(limit)) throw bad("定时爬取上限可选 30、100 或 200 封。");
  if (value.autoSummarize !== undefined && typeof value.autoSummarize !== "boolean") throw invalid();
  const autoSummarize = value.autoSummarize === undefined ? (previous.autoSummarize ?? true) : value.autoSummarize;

  return {
    ...previous,
    enabled,
    frequency,
    dailyTime,
    timezone,
    limit,
    autoSummarize
  };
}

export function computeNextRunAt(schedule, nowMs = Date.now()) {
  if (!schedule?.enabled) return "";
  if (schedule.frequency === "12h" || schedule.frequency === "6h") {
    const hours = schedule.frequency === "6h" ? 6 : 12;
    const intervalMs = hours * 3600_000;
    const lastMs = schedule.lastRunAt ? Date.parse(schedule.lastRunAt) : NaN;
    if (Number.isFinite(lastMs)) {
      const target = lastMs + intervalMs;
      return new Date(target > nowMs ? target : nowMs + 60_000).toISOString();
    }
    return new Date(nowMs + intervalMs).toISOString();
  }
  const [hh, mm] = (schedule.dailyTime || "08:30").split(":").map(Number);
  const tz = schedule.timezone || "Asia/Hong_Kong";
  const nowParts = zonedParts(nowMs, tz);
  let targetMs = zonedTimeToUtcMs(nowParts.year, nowParts.month, nowParts.day, hh, mm, tz);
  if (targetMs <= nowMs + 1000) {
    targetMs = zonedTimeToUtcMs(nowParts.year, nowParts.month, nowParts.day + 1, hh, mm, tz);
  }
  return new Date(targetMs).toISOString();
}

export function createScheduleStore(directory) {
  const file = join(directory, "mail-reader-schedule.json");
  async function get() {
    let raw;
    try { raw = await readFile(file, "utf8"); }
    catch (error) {
      if (error.code === "ENOENT") return defaultSchedule();
      throw error;
    }
    const parsed = JSON.parse(raw);
    const base = validateScheduleInput(parsed, defaultSchedule());
    return {
      ...base,
      lastRunAt: typeof parsed.lastRunAt === "string" ? parsed.lastRunAt.slice(0, 64) : "",
      lastOkAt: typeof parsed.lastOkAt === "string" ? parsed.lastOkAt.slice(0, 64) : "",
      lastStatus: ["", "ok", "error", "running"].includes(parsed.lastStatus) ? parsed.lastStatus : "",
      lastMessage: typeof parsed.lastMessage === "string" ? parsed.lastMessage.slice(0, 500) : "",
      nextRunAt: typeof parsed.nextRunAt === "string" ? parsed.nextRunAt.slice(0, 64) : ""
    };
  }
  function update(updater, nowMs = Date.now()) {
    return serializeWrite(file, async () => {
      const previous = await get();
      const next = await updater(previous, nowMs);
      await writePrivateJson(file, next);
      return next;
    });
  }
  return { get, update };
}
