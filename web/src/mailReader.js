// Keep the extension's stable source identity. Re-scanning a preview must preserve
// the full body, user's selection and the IDs used by existing briefs and chats.
export const priorities = ["action", "attention", "optional"];
const collectionFields = ["mails", "results", "translation", "chats", "filter", "chatScope", "settings", "coverage", "resultMeta"];

export function blankReader() {
  return {
    mails: [], results: [], translation: null, chats: [], filter: "all", chatScope: "all",
    settings: { focus: "", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Hong_Kong" },
    coverage: "", resultMeta: ""
  };
}

export function exportReader(data) {
  const backup = { schema: 1 };
  for (const key of collectionFields) if (data[key] !== undefined) backup[key] = data[key];
  return backup;
}

export function readBackup(value) {
  if (!value || (value.schema !== undefined && value.schema !== 1) || !Array.isArray(value.mails) ||
      ![value.results, value.chats].every(field => field === undefined || Array.isArray(field))) {
    throw new Error("INVALID_BACKUP");
  }
  const data = { ...blankReader(), ...exportReader(value) };
  if (!["all", ...priorities].includes(data.filter) || !["all", "selected"].includes(data.chatScope)) throw new Error("INVALID_BACKUP");
  if (!data.mails.every(m => typeof m?.id === "string" && typeof m.title === "string") ||
      new Set(data.mails.map(m => m.id)).size !== data.mails.length) throw new Error("INVALID_BACKUP");
  // Extension API keys live outside its backup. Only transfer the two reader preferences.
  data.settings = {
    focus: typeof value.settings?.focus === "string" ? value.settings.focus : "",
    timezone: value.settings?.timezone || blankReader().settings.timezone
  };
  return data;
}

export function fingerprint(m) {
  return m.sourceKey || [m.title, m.sender, m.date, m.preview, m.body]
    .map(value => String(value || "").replace(/\s+/g, " ").trim()).join("\u001f");
}

export function mergeMails(existing, incoming) {
  const merged = new Map(existing.map(m => [fingerprint(m), m]));
  for (const m of incoming) {
    const key = fingerprint(m);
    const old = merged.get(key);
    merged.set(key, {
      ...old, ...m,
      id: old?.id || crypto.randomUUID(), selected: old?.selected ?? true,
      body: m.body || old?.body || "", coverage: m.body || old?.body ? "body" : "preview"
    });
  }
  return [...merged.values()];
}

export function originalURL({ sourceURL, sourceOrigin }) {
  try {
    const url = new URL(sourceURL);
    const allowed = ["outlook.office.com", "outlook.office365.com", "outlook.live.com", "outlook.cloud.microsoft"];
    if (url.protocol === "https:" && allowed.includes(url.hostname) && !url.port && !url.username && !url.password &&
        (!sourceOrigin || sourceOrigin === url.origin) && /^\/mail\/(?:[^/?#]+\/)*(?:id|deeplink\/read)\/[^/]+\/?$/i.test(url.pathname)) return url.href;
  } catch { /* A message need not contain a link. */ }
  return "";
}

export function importInbox(mails) {
  return mails.map(m => {
    const link = originalURL({ sourceURL: m.link });
    const body = typeof m.body === "string" ? m.body : (!m.live && Array.isArray(m.original) ? m.original.join("\n\n") : "");
    return {
      sourceKey: "inbox:" + m.id, sourceURL: link, sourceOrigin: link ? new URL(link).origin : "",
      title: m.subjectEn || m.subject || "", sender: m.sender || "", date: m.receivedAt || "",
      body, preview: m.preview || "", coverage: body ? "body" : "preview", capturedAt: new Date().toISOString()
    };
  });
}

// Only complete, unambiguous calendar dates are actionable. Keep the source's
// full deadline wording in the task note, including any time zone or uncertainty.
export function taskDate(deadline = "") {
  const date = deadline.match(/\b(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})(?!\d)/u);
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const english = deadline.match(/\b([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(\d{4})\b/i) ||
    deadline.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})[,]?\s+(\d{4})\b/i);
  let y, m, d;
  if (date) [, y, m, d] = date;
  else if (english) {
    const monthFirst = /^[a-z]/i.test(english[1]);
    y = english[3];
    m = months.indexOf(english[monthFirst ? 1 : 2].slice(0, 3).toLowerCase()) + 1;
    d = english[monthFirst ? 2 : 1];
  } else return "";
  const key = [y, String(m).padStart(2, "0"), String(d).padStart(2, "0")].join("-");
  const time = new Date(key + "T00:00:00Z");
  return Number.isFinite(time.getTime()) && time.toISOString().startsWith(key + "T") ? key : "";
}

export async function summarizeBatches(ids, request, commit, signal, progress) {
  for (let start = 0; start < ids.length; start += 15) {
    signal.throwIfAborted();
    const batch = ids.slice(start, start + 15);
    progress(start + 1, start + batch.length, ids.length);
    const { items } = await request(batch);
    signal.throwIfAborted();
    await commit(items);
  }
}
