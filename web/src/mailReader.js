// Keep the extension's stable source identity. Re-scanning a preview must preserve
// the full body, user's selection and the IDs used by existing briefs and chats.
export const priorities = ["action", "attention", "optional"];
const collectionFields = ["mails", "results", "translation", "chats", "filter", "chatScope", "settings", "coverage", "resultMeta"];

export function readerMailHref(id) {
  return "#mail-reader?" + new URLSearchParams({ mail: id });
}

const outlookProviderKey = /^outlook:(https:\/\/outlook\.(?:office(?:365)?\.com|live\.com|cloud\.microsoft)):.+$/i;
const outlookProviderOrigin = /^https:\/\/outlook\.(?:office(?:365)?\.com|live\.com|cloud\.microsoft)$/i;
const iconCell = /^(?:[\p{Co}\p{So}\ufe0f]+|icon|image|图标|圖標|圖示)$/iu;
const colourCell = /^(?:(?:category|类别|類別)\s*[:：]\s*)?(?:red|orange|yellow|green|blue|purple|pink|gray|grey|teal|brown|maroon|peach|steel|silver|olive)(?:\s+category)?$/i;
const datePrefix = /^(?:\d{4}[年/.\-]\d{1,2}[月/.\-]\d{1,2}日?|(?:周|週|星期)[一二三四五六日天](?:\s+\d{1,2}[/:]\d{1,2})?|(?:mon|tue|wed|thu|fri|sat|sun)\w*\s+\d{1,2}[/.\-]\d{1,2}|\d{1,2}[/.\-]\d{1,2}(?:[/.\-]\d{2,4})?|\d{1,2}:\d{2}|today|yesterday|今天|昨天)(?=$|[\s,，·;；])/i;
const inlineHeader = value => typeof value === "string" ? value.replace(/[\u200b-\u200f\ufeff]/g,"").trim() : "";
const sameHeader = (a,b) => inlineHeader(a) === inlineHeader(b);
const validHeader = (value,limit) => !!value && value.length <= limit && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
function outlookRecord(mail) {
  if (!mail) return false;
  const key = outlookProviderKey.exec(mail.sourceKey || "");
  if (mail.sourceOrigin) return outlookProviderOrigin.test(mail.sourceOrigin) && (!key || key[1] === mail.sourceOrigin);
  return !!key || !!originalURL(mail);
}

// Older Outlook list captures contain a composite aria-label followed by the
// visible cells. Trust a subject only when both representations corroborate it.
function capturedOutlookHeader(preview) {
  if (typeof preview !== "string" || !preview.includes("\n")) return null;
  const [aria,avatar,sender,...cells] = preview.split(/\r?\n/).map(inlineHeader).filter(Boolean);
  if (!validHeader(sender,2000) || !avatar || !(iconCell.test(avatar) || /^[A-Z0-9]{1,3}$/.test(avatar))) return null;
  let cursor = 0;
  while (cursor < cells.length && cursor < 6 && (iconCell.test(cells[cursor]) || colourCell.test(cells[cursor]))) cursor++;
  const subject = cells[cursor];
  if (!validHeader(subject,4000) || iconCell.test(subject) || colourCell.test(subject) || datePrefix.test(subject) || sameHeader(sender,subject)) return null;
  const separator = /^[\s,，;；·]+/u;
  const statePrefix = /^(?:未读|未讀|已读|已讀|已标记|已標記|已固定|已置顶|已置頂|高重要性|已选择|已選取|unread|read|flagged|pinned|high importance|selected|collapsed|expanded)[\s,，;；·]+/i;
  let labelled = aria;
  while (!labelled.startsWith(sender) && statePrefix.test(labelled)) labelled = labelled.replace(statePrefix,"");
  if (!labelled.startsWith(sender)) return null;
  const afterSender = labelled.slice(sender.length);
  if (!separator.test(afterSender)) return null;
  const addressed = afterSender.replace(separator,"");
  if (!addressed.startsWith(subject)) return null;
  const afterSubject = addressed.slice(subject.length);
  if (afterSubject && !separator.test(afterSubject)) return null;
  const tail = afterSubject.replace(separator,"");
  const date = tail.match(datePrefix);
  const visibleDate = datePrefix.test(cells[cursor + 1] || "");
  const excerpt = visibleDate ? cells[cursor + 2] || "" : date ? tail.slice(date[0].length).replace(separator,"")
    .replace(/(?:^|[,，;；·]\s*|\s+)(?:未选择任何对话|未選取任何交談|no conversation selected)\s*[。.!]?$/i,"").trim() : "";
  return { sender, subject, excerpt, legacy:[avatar,sender,cells[0]].join(" · ").slice(0,220) };
}

export function isLegacyOutlookTitle(title, preview) {
  if (typeof title !== "string" || !title.includes(" · ")) return false;
  const header = capturedOutlookHeader(preview);
  return !!header && sameHeader(title,header.legacy);
}

export function repairOutlookHeaders(mail) {
  if (!outlookRecord(mail) || ![mail.title,mail.subject].some(v => typeof v === "string" && v.includes(" · "))) return mail;
  const header = capturedOutlookHeader(mail.preview);
  if (!header) return mail;
  if (mail.sender && !sameHeader(mail.sender,header.sender)) return mail;
  const brokenTitle = sameHeader(mail.title,header.legacy), brokenSubject = sameHeader(mail.subject,header.legacy);
  if (!(brokenTitle || brokenSubject)) return mail;
  if (mail.subject && !brokenSubject && !sameHeader(mail.subject,header.subject)) return mail;
  return { ...mail, ...(brokenTitle && { title:header.subject }), subject:header.subject,
    ...(!mail.sender && { sender:header.sender }) };
}

export function readerDetailPreview(mail) {
  if (!outlookRecord(mail)) return mail?.preview || "";
  const header = capturedOutlookHeader(mail.preview);
  if (!header || (mail.sender && !sameHeader(mail.sender,header.sender)) ||
      ![header.subject,header.legacy].some(value => sameHeader(mail.subject || mail.title,value))) return mail.preview || "";
  return header.excerpt;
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

export function hasMailBody(mail) {
  return mail?.coverage === "body" && typeof mail.body === "string" && !!mail.body.trim() && !incompleteOutlookBody(mail);
}

// Older translations sometimes only retain the original subject. Identical
// subjects are common in Outlook conversations, so only link a unique match.
export function translationSource(translation, mails) {
  if (!translation) return null;
  if (translation.id) return mails.find(mail => mail.id === translation.id) || null;
  const matches = mails.filter(mail => mail.title === translation.originalTitle);
  return matches.length === 1 ? matches[0] : null;
}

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
  if (Array.isArray(backup.mails)) backup.mails = backup.mails.map(m => ({ ...m, briefRead:m.briefRead === true, manualPriority:m.manualPriority === true }));
  return backup;
}

export function readBackup(value) {
  if (!value || (value.schema !== undefined && value.schema !== 1) || !Array.isArray(value.mails) ||
      ![value.results, value.chats].every(field => field === undefined || Array.isArray(field))) {
    throw new Error("INVALID_BACKUP");
  }
  if (!value.mails.every(m => m && ["briefRead","manualPriority"].every(key => m[key] === undefined || typeof m[key] === "boolean"))) throw new Error("INVALID_BACKUP");
  const data = { ...blankReader(), ...exportReader(value) };
  if (!["all", ...priorities].includes(data.filter) || !["all", "selected"].includes(data.chatScope)) throw new Error("INVALID_BACKUP");
  if (!data.mails.every(m => typeof m?.id === "string" && typeof m.title === "string") ||
      new Set(data.mails.map(m => m.id)).size !== data.mails.length) throw new Error("INVALID_BACKUP");
  data.mails = data.mails.map(repairOutlookHeaders);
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

function mergedBody(old, incoming) {
  const hasText = mail => typeof mail?.body === "string" && !!mail.body.trim();
  const complete = mail => hasText(mail) && mail.coverage !== "preview" && !incompleteOutlookBody(mail);
  let source = hasText(incoming) ? incoming : old;
  if (complete(old) && (!complete(incoming) || (old.bodyComplete && !incoming.bodyComplete))) source = old;
  return {
    body:source?.body || "", coverage:complete(source) ? "body" : "preview",
    bodyComplete:source?.bodyComplete === true || (old?.bodyComplete === true && old.body === source?.body) || undefined
  };
}

export function mergeMails(existing, incoming) {
  const merged = new Map(existing.map(m => [fingerprint(m), m]));
  for (const row of incoming) {
    const key = fingerprint(row);
    const old = merged.get(key);
    const m = preserveOutlookHeaders(row,old);
    merged.set(key, {
      ...old, ...m,
      id: old?.id || crypto.randomUUID(), selected: old?.selected ?? true,
      briefRead: old ? old.briefRead === true : m.briefRead === true,
      manualPriority: old?.manualPriority === true,
      ...mergedBody(old, m)
    });
  }
  return [...merged.values()];
}

const persistedMailKeys = ["id", "title", "subject", "sender", "date", "preview", "body", "coverage", "bodyComplete", "sourceKey", "sourceURL", "sourceOrigin", "capturedAt", "selected", "briefRead", "manualPriority"];
function cleanPersistedMail(record) {
  const out = {};
  for (const key of persistedMailKeys) {
    if (record[key] !== undefined && (key !== "sourceURL" || record[key])) out[key] = record[key];
  }
  return out;
}

export function applyCrawledMails(state, incoming, { mode = "merge", selectIncoming = true } = {}) {
  const existing = Array.isArray(state?.mails) ? state.mails : [];
  const byKey = new Map();
  const byConvPreview = new Map();
  for (const old of existing) {
    byKey.set(fingerprint(old), old);
    if (!hasMailBody(old) && old.sourceKey?.startsWith("outlook:") && !byConvPreview.has(old.sourceKey)) {
      byConvPreview.set(old.sourceKey, old);
    }
  }
  const matchedOldIds = new Set();
  const updatedIncoming = [];
  let addedCount = 0;
  let upgradedBodyCount = 0;

  for (const row of incoming) {
    const key = fingerprint(row);
    let old = byKey.get(key);
    if (!old && row.conversationKey && byConvPreview.has(row.conversationKey)) {
      const candidate = byConvPreview.get(row.conversationKey);
      if (!matchedOldIds.has(candidate.id)) old = candidate;
    }
    const raw = preserveOutlookHeaders(row,old);
    if (old) matchedOldIds.add(old.id);
    const captured = mergedBody(old, raw);
    if (!old) addedCount++;
    else if (!hasMailBody(old) && hasMailBody(captured)) upgradedBodyCount++;

    updatedIncoming.push(cleanPersistedMail({
      ...old,
      ...raw,
      id: old?.id || crypto.randomUUID(),
      briefRead: old ? old.briefRead === true : raw.briefRead === true,
      manualPriority: old?.manualPriority === true,
      title: raw.title || old?.title || "（无主题）",
      subject: raw.subject || old?.subject || raw.title || old?.title || "",
      sender: raw.sender || old?.sender || "",
      date: raw.date || old?.date || "",
      preview: raw.preview || old?.preview || "",
      ...captured,
      sourceURL: raw.sourceURL || old?.sourceURL || "",
      sourceOrigin: raw.sourceOrigin || old?.sourceOrigin || "",
      sourceKey: raw.sourceKey || old?.sourceKey || "",
      capturedAt: raw.capturedAt || new Date().toISOString(),
      selected: selectIncoming ? true : (old?.selected ?? true)
    }));
  }

  let mails;
  if (mode === "replace") {
    mails = updatedIncoming;
  } else {
    const remainder = existing
      .filter(old => !matchedOldIds.has(old.id))
      .map(old => cleanPersistedMail(selectIncoming ? { ...old, selected: false } : old));
    mails = [...updatedIncoming, ...remainder];
  }

  const keptIds = new Set(mails.map(m => m.id));
  const results = (state.results || []).filter(r => keptIds.has(r.id));
  const chats = (state.chats || []).map(c => (
    Array.isArray(c.sourceIds) ? { ...c, sourceIds: c.sourceIds.filter(id => keptIds.has(id)) } : c
  ));
  const bodyCount = updatedIncoming.filter(hasMailBody).length;

  return {
    nextState: { ...state, mails, results, chats },
    addedCount,
    upgradedBodyCount,
    totalCrawled: updatedIncoming.length,
    bodyCount,
    crawledIds: updatedIncoming.map(m => m.id)
  };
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
    const link = originalURL({ sourceURL: m.link, sourceOrigin: m.sourceOrigin });
    const body = typeof m.body === "string" ? m.body : (!m.live && Array.isArray(m.original) ? m.original.join("\n\n") : "");
    return {
      sourceKey: m.sourceKey || "inbox:" + m.id, sourceURL: link, sourceOrigin: m.sourceOrigin || (link ? new URL(link).origin : ""),
      title: m.subjectEn || m.subject || "", sender: m.sender || "", date: m.receivedAt || "",
      body, preview: m.preview || "", coverage: body ? "body" : "preview", capturedAt: new Date().toISOString()
    };
  });
}

// Priority sync and the reader can assign different local IDs to the same
// message. Use the provider identity, or an unambiguous Outlook item URL.
function outlookItemKey(link) {
  const url = new URL(link);
  return url.origin + "/" + url.pathname.split("/").filter(Boolean).at(-1);
}

export function prioritySourceIndex(mails) {
  const keys = new Map(), links = new Map();
  function linkKey(mail) {
    const link = originalURL(mail);
    if (!link) return "";
    return outlookItemKey(link);
  }
  function add(mail) {
    if (mail.sourceKey) keys.set(mail.sourceKey, !keys.has(mail.sourceKey) || keys.get(mail.sourceKey)?.id === mail.id ? mail : null);
    const key = linkKey(mail);
    if (key) links.set(key, !links.has(key) || links.get(key)?.id === mail.id ? mail : null);
  }
  mails.forEach(add);
  function find(mail) {
    const bySource = keys.get(mail.sourceKey), original = linkKey(mail);
    const byLink = links.get(original);
    if (bySource && byLink && bySource.id !== byLink.id) return null;
    if (byLink) return byLink;
    if (bySource && original && linkKey(bySource) && original !== linkKey(bySource)) return null;
    return bySource || null;
  }
  function ambiguousKey(mail) {
    const bySource = keys.get(mail.sourceKey), byLink = links.get(linkKey(mail));
    return bySource === null || !!(bySource && byLink && bySource.id !== byLink.id);
  }
  return { add, find, ambiguousKey };
}

export function mergePriorityInbox(existing, rows) {
  const index = prioritySourceIndex(existing), mails = new Map(existing.map(m => [m.id, m]));
  let changed = 0;
  for (const incoming of importInbox(rows)) {
    const saved = index.find(incoming);
    let mail;
    if (saved) {
      const patch = priorityHeaderPatch(saved,incoming) || {};
      for (const key of ["sourceOrigin", "sourceURL", "title", "sender", "date", "preview"]) {
        if (!saved[key] && !patch[key] && incoming[key]) patch[key] = incoming[key];
      }
      if ((!saved.sourceKey || saved.sourceKey.startsWith("inbox:")) && incoming.sourceKey.startsWith("outlook:")) patch.sourceKey = incoming.sourceKey;
      if (!hasMailBody(saved) && hasMailBody(incoming)) Object.assign(patch, mergedBody(saved, incoming));
      if (!Object.keys(patch).length) continue;
      mail = { ...saved, ...patch };
    } else {
      if (index.ambiguousKey(incoming)) continue;
      mail = { ...incoming, id: crypto.randomUUID(), selected: true, briefRead: false, manualPriority:false };
    }
    mails.set(mail.id, mail);
    index.add(mail);
    changed++;
  }
  return { mails: [...mails.values()], changed };
}

export function priorityHeaderPatch(saved, incoming) {
  if (!saved || !outlookRecord(saved) || !incoming?.sourceKey?.startsWith("outlook:") || saved.sourceKey !== incoming.sourceKey) return null;
  if (saved.sourceOrigin && incoming.sourceOrigin && saved.sourceOrigin !== incoming.sourceOrigin) return null;
  const savedLink = originalURL(saved), newLink = originalURL(incoming);
  if (savedLink && newLink && outlookItemKey(savedLink) !== outlookItemKey(newLink)) return null;
  const [avatar,sender,icon,...extra] = (saved.title || "").split(" · ");
  if (extra.length || !avatar || !sender || !icon || !(iconCell.test(avatar) || /^[A-Z0-9]{1,3}$/.test(avatar)) ||
      !iconCell.test(icon) || !sameHeader(sender,incoming.sender) || (saved.sender && !sameHeader(saved.sender,sender))) return null;
  const subject = inlineHeader(incoming.title);
  if (!validHeader(subject,4000) || sameHeader(subject,saved.title) || iconCell.test(subject) ||
      (saved.subject && !sameHeader(saved.subject,saved.title) && !sameHeader(saved.subject,subject))) return null;
  const captured = capturedOutlookHeader(saved.preview);
  if (captured && !sameHeader(captured.subject,subject)) return null;
  return { title:subject, subject, ...(!saved.sender && {sender}) };
}

export function preserveOutlookHeaders(incoming, previous) {
  const repaired = repairOutlookHeaders(incoming);
  if (repaired !== incoming || !previous || !outlookRecord(incoming) ||
      !incoming.sourceKey?.startsWith("outlook:") || incoming.sourceKey !== previous.sourceKey ||
      (incoming.sourceOrigin && previous.sourceOrigin && incoming.sourceOrigin !== previous.sourceOrigin)) return repaired;
  const savedLink = originalURL(previous), newLink = originalURL(incoming);
  if (savedLink && newLink && outlookItemKey(savedLink) !== outlookItemKey(newLink)) return incoming;
  if ([incoming.title,incoming.subject].some(title => isLegacyOutlookTitle(title,previous.preview))) {
    const evidence = { ...incoming, preview:previous.preview };
    const fixed = repairOutlookHeaders(evidence);
    if (fixed !== evidence && (!previous.sender || sameHeader(previous.sender,fixed.sender))) {
      return { ...incoming, title:fixed.title, subject:fixed.subject, sender:fixed.sender };
    }
  }
  if (!previous.sender || !previous.title || !sameHeader(previous.title,previous.subject)) return incoming;
  const patch = priorityHeaderPatch(incoming,previous);
  return patch ? { ...incoming,...patch } : incoming;
}

export function priorityCanRead(mail) {
  return hasMailBody(mail) || !!originalURL(mail) ||
    /^outlook:https:\/\/outlook\.(?:office(?:365)?\.com|live\.com|cloud\.microsoft):.+/.test(mail.sourceKey || "");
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
