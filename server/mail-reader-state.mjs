import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ApiError } from "./http.mjs";
import { serializeWrite, writePrivateJson } from "./private-json.mjs";

export const readerStateLimit = 16 * 1024 * 1024;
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

function mailRow(value) {
  const m = copyFields(value, {
    title: 4000, subject: 4000, sender: 2000, date: 1000, preview: 40000, body: 40000,
    sourceKey: 50000, sourceURL: 8192, sourceOrigin: 256, capturedAt: 128
  });
  m.id = identifier(value.id);
  if (!m.title?.trim()) throw invalid();
  m.coverage = enumeration(value.coverage, ["body", "preview"], m.body ? "body" : "preview");
  if (m.coverage === "body" && !m.body?.trim()) throw invalid();
  if (value.selected !== undefined && typeof value.selected !== "boolean") throw invalid();
  m.selected = value.selected ?? true;
  if (m.sourceOrigin && !outlookOrigins.has(m.sourceOrigin)) throw invalid();
  if (m.sourceURL && !safeOutlookURL(m.sourceURL, m.sourceOrigin)) throw bad("原邮件地址需要指向 Outlook 邮件阅读页。");
  return m;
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
      const next = { ...snapshot, revision: previous.revision + 1, savedAt: new Date().toISOString() };
      await writePrivateJson(file, next);
      return next;
    });
  }
  return { get, put };
}
