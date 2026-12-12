// A read-only projection for Ask PolyFlow. The model receives display data and
// opaque citation IDs. Navigation targets stay in the server-side source list.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createReaderStore } from "./mail-reader-state.mjs";
import { materialCacheHash, materialKey, readMaterialLearning } from "./material-learning.mjs";
import { studyMemoryStore } from "./study-memory.mjs";
import { createStudyIndex, resolveStudyCourse } from "../web/src/studyLinks.js";

const list = value => Array.isArray(value) ? value : [];
const table = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const clip = (value, max = 320) => typeof value === "string" ? value.trim().slice(0, max) : "";
const identifier = value => typeof value === "number" && Number.isSafeInteger(value) ? String(value)
  : typeof value === "string" && value.length <= 500 && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : "";
const normalize = value => value.normalize("NFKC").toLowerCase();
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const dayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Hong_Kong", year:"numeric", month:"2-digit", day:"2-digit" });
const timeFormatter = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Hong_Kong", hour:"2-digit", minute:"2-digit", hour12:false });
const weekdayFormatter = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Hong_Kong", weekday:"long" });
const submittedStates = new Set(["graded", "submitted", "pending_review"]);

async function stored(directory, name) {
  try { return JSON.parse(await readFile(join(directory, name), "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; return {}; }
}

function hkDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return "";
  const date = new Date(value);
  return Number.isFinite(+date) ? dayFormatter.format(date) : "";
}

function canvasLink(value, baseUrl, courseId) {
  if (typeof value !== "string" || !value || value.length > 3500 || /[\\\u0000-\u0020]/.test(value)) return "";
  try {
    const url = new URL(value);
    if (url.origin !== new URL(baseUrl).origin || url.protocol !== "https:" || url.username || url.password) return "";
    const match = /^\/courses\/(\d+)\/(?:modules\/items\/\d+|files\/\d+(?:\/download)?|pages\/[^/]+|external_tools\/\d+)\/?$/.exec(url.pathname);
    if (!match || (courseId && /^\d+$/.test(courseId) && match[1] !== courseId)) return "";
    // Encoded separators/traversal can change the resource after decoding.
    let encoded = url.pathname;
    for (let depth = 0; encoded.includes("%"); depth++) {
      if (depth === 4 || /%(?:2f|2e|5c|3f|23|0[0-9a-f]|1[0-9a-f]|7f)/i.test(encoded)) return "";
      encoded = decodeURIComponent(encoded);
    }
    return url.origin + url.pathname;
  } catch { return ""; }
}

const segment = new Intl.Segmenter("zh", { granularity: "word" });
const noise = new Set("the of for me what do are is in a my which with can where to on how our show find list 请 帮我 什么 哪些 一下 有哪些 当前 这个 那个 这周 今天 近期 我们 这门 那门 一个 一个的".split(" "));
function keywords(question) {
  const terms = new Set();
  for (const item of segment.segment(normalize(question).slice(0, 2500))) {
    if (item.isWordLike && item.segment.length >= 2 && !noise.has(item.segment)) terms.add(item.segment);
  }
  // Bigrams also catch abbreviations/substrings within a longer translated course title.
  for (const [run] of normalize(question).slice(0, 2500).matchAll(/\p{Script=Han}{2,}/gu)) {
    for (let i = 1; i < run.length; i++) {
      const pair = run.slice(i - 1, i + 1);
      if (!noise.has(pair)) terms.add(pair);
    }
  }
  return [...terms].slice(0, 100);
}

const intentions = {
  course: /\bcourses?\b|overview|课程|哪门课|概况|概览|备考|复习/i,
  assignment: /assignments?|quizzes|homework|deadlines?|作业|测验|考试|截止|备考|复习/i,
  material: /materials?|handouts?|syllab|slides?|resources?|lectures?|课件|资料|讲义|大纲|幻灯片|备考|复习/i,
  task: /tasks?|to.do|personal|待办|清单|最该做/i,
  event: /calendar|events?|meetings?|schedule|plan|timetable|日程|日历|会议|时间表|排期|计划|安排|几点/i,
  mail: /\b(?:mail|e-?mails?|inbox)\b|邮件|邮箱|简报/i
};
const pages = {
  assignments: ["assignment","course"], materials: ["material","course"], calendar: ["event","task","assignment"],
  inbox: ["mail"], "mail-reader": ["mail"], home: [], settings: []
};

function priority(record, terms, intent, pageKinds, today) {
  const title = normalize([record.title, record.titleZh, record.titleEn, record.code].filter(Boolean).join(" "));
  const course = normalize([record.course, record.courseZh, record.courseEn, record.module, record.moduleZh, record.moduleEn].filter(Boolean).join(" "));
  const detail = normalize([record.summary, record.excerpt, record.action, record.sender, record.place].filter(Boolean).join(" "));
  let score = intent.has(record.kind) ? 12 : 0;
  if (pageKinds.includes(record.kind)) score += 10;
  for (const term of terms) {
    if (title.includes(term)) score += 13;
    if (course.includes(term)) score += 11;
    if (detail.includes(term)) score += 3;
  }
  if (record.saved) score++;
  const when = hkDate(record.due || record.date || record.start);
  const days = when ? (Date.parse(when) - Date.parse(today)) / 86400000 : NaN;
  if (Number.isFinite(days) && !record.done && !record.submitted && days >= -2 && days <= 14) score += Math.max(1, 8 - Math.abs(days) / 2);
  return score;
}

function present(text, language, translations) {
  if (language === "en" && /[a-z]/i.test(text) && !/\p{Script=Han}/u.test(text)) return text;
  const pair = Object.hasOwn(translations, text) ? translations[text] : undefined;
  return clip(pair?.[language]) || text;
}

function aliases(record, key, translations) {
  const raw = record[key];
  if (!raw || !Object.hasOwn(translations, raw)) return;
  for (const [lang, suffix] of [["zh","Zh"], ["en","En"]]) {
    const value = clip(translations[raw]?.[lang]);
    if (value && value !== raw) record[key + suffix] = value;
  }
}

function bodyExcerpt(row, terms) {
  const text = clip(row.body || row.preview || row.summary, 40000);
  if (text.length <= 1000 || !terms.length) return text.slice(0, 1000);
  const normalized = text.toLowerCase();
  const hits = terms.map(term => normalized.indexOf(term)).filter(index => index >= 0);
  const start = hits.length ? Math.max(0, Math.min(...hits) - 140) : 0;
  return (start ? "…" : "") + text.slice(start, start + 1000);
}

// Course identifiers can include an academic term and a section, e.g.
// DS203_26271_A. A short code is safe to use only for a single active section.
const shortCode = /^[a-z]{2,8}\d[a-z0-9]{2,5}$/;
const hasCourseCode = text => /(?:^|[^a-z0-9])[a-z]{2,8}[- ]?\d(?:\d{2,4}[a-z]?|[a-z]\d{2,4})(?![a-z0-9])/i.test(text);
function mentionedCourses(question, courses, translations) {
  const q = normalize(question);
  const matches = new Set();
  const ascii = char => /[a-z0-9_]/.test(char || "");
  const mentions = name => {
    if (name.length < 2) return false;
    for (let i = q.indexOf(name); i >= 0; i = q.indexOf(name, i + 1)) {
      if (ascii(name[0]) && ascii(q[i-1])) continue;
      if (ascii(name.at(-1)) && ascii(q[i+name.length])) continue;
      return true;
    }
    return false;
  };
  const aliases = new Map();
  for (const c of courses) {
    if (!c?.id) continue;
    const code = normalize(clip(c.code));
    const prefix = code.split("_")[0];
    const names = [c.name, code, translations[c.name]?.zh, translations[c.name]?.en];
    if (shortCode.test(prefix)) {
      names.push(prefix, prefix.replace(/^(\D+)(\d)/, "$1 $2"), prefix.replace(/^(\D+)(\d)/, "$1-$2"));
    }
    for (const value of names) {
      const name = normalize(clip(value));
      if (!name) continue;
      if (!aliases.has(name)) aliases.set(name, new Set());
      aliases.get(name).add(identifier(c.id));
    }
  }
  for (const [name, ids] of aliases) if (ids.size === 1 && mentions(name)) matches.add(ids.values().next().value);
  return matches;
}

// A memory is eligible only if the owner shared it AND enabled memory on this
// question. Narrow the records further by course and intent before ranking.
async function studyEvidence({ directory, desktop, canvas, courses, materials, courseIdFor, question, terms,
  language, targets, scope, currentRoute, intent }) {
  const q = normalize(question);
  const review = /复习|备考|错题|薄弱|自测|笔记|学过|学到|进度|掌握|巩固|继续学|怎么学|学什么|review|practi[cs]e|revis(e|ion)|mistakes?|weakness|notes?|progress|study|learn/i.test(q);
  const plan = /记忆|目标|偏好|习惯|安排|规划|计划|该做|日程|gpa|preference|goals?|plan|schedule|memor(y|ies)/i.test(q);
  const personal = /记忆|目标|偏好|习惯|gpa|preference|goals?|memor(y|ies)/i.test(q);
  const studyPage = scope === "page" && ["grades","assignments","materials"].includes(currentRoute);
  const academic = targets.size || scope === "study" || studyPage || intent.has("course") || intent.has("assignment") || intent.has("material");
  if (!academic && (intent.has("mail") || (!review && !personal && !/学习|备课|功课|自习/.test(q)))) return {};
  const memory = await studyMemoryStore(directory, desktop, canvas).read();
  const hits = text => terms.reduce((n,t) => n + Number(text.includes(t)), 0);
  const active = new Set(courses.map(c => identifier(c?.id)));
  const matches = id => !targets.size || targets.has(id);
  const items = memory.items.filter(item => item.share &&
      (!item.courseId || (active.has(item.courseId) && matches(item.courseId))))
    .map(item => ({ item, score: hits(normalize(item.text)) * 3 +
      (item.courseId && targets.has(item.courseId) ? 7 : 0) + (personal ? 2 : 0) +
      (item.kind !== "note" && (plan || review || academic) ? 1 : 0) }))
    .filter(row => row.score > 0).sort((a,b) => b.score - a.score).slice(0, 6).map(row => row.item);
  if (!memory.shareLearning || (desktop && !canvas?.materialScope) || (!review && !academic)) return { items };
  const eligible = materials.filter(m => m?.id && matches(courseIdFor(m)));
  const learning = await readMaterialLearning({ directory, materials: eligible,
    materialScope: desktop ? canvas.materialScope : "", language });
  const selected = [];
  for (const material of eligible) {
    const row = learning.get(material.id);
    if (!row) continue;
    const hit = hits(normalize([material.title, row.note, ...row.wrongQuestions].join(" ")));
    if (!review && !hit && !targets.size) continue;
    const detail = { answered:row.answered, total:row.total, wrong:row.wrong,
      ...(row.answered && { lastAttempt:row.updatedAt, wrongQuestions:row.wrongQuestions.slice(0, 3).map(t => clip(t, 220)) }),
      ...(row.note && { note:bodyExcerpt({body:row.note}, terms).slice(0, 600), noteUpdatedAt:row.noteUpdatedAt }) };
    selected.push({ id:material.id, detail, score:hit * 3 + (row.wrong ? 5 : 0),
      updated:row.updatedAt || row.noteUpdatedAt });
  }
  selected.sort((a,b) => b.score - a.score || b.updated.localeCompare(a.updated));
  return { items, learning:new Map(selected.slice(0, 5).map(r => [r.id,r.detail])) };
}

export async function buildCopilotContext({ directory, privateMode = false, canvasBaseUrl, readSnapshot, context,
  question = "", scope = "all", currentRoute = "home", language = "zh", budget = 90_000, now = Date.now(),
  desktop = false, useMemory = false, currentQuestion = question }) {
  const study = scope !== "life", life = scope !== "study";
  // Local sessions can use their currently displayed demo/browser data. A private
  // owner's request body can never substitute or extend their authorized server snapshot.
  const local = privateMode ? {} : table(context);
  const [canvas, outlook, workspace, tasks, schedule, reader, persistedTranslations] = await Promise.all([
    privateMode ? readSnapshot("canvas") : local,
    privateMode && life ? readSnapshot("outlook") : local,
    privateMode && study ? stored(directory, "workspace-state.json") : local,
    privateMode && life ? stored(directory, "personal-tasks.json") : { tasks: local.personalTasks || local.tasks },
    privateMode && life ? stored(directory, "personal-schedule.json") : { items: local.personalSchedule || local.schedule },
    life ? createReaderStore(directory).get() : {},
    stored(directory, "translations.json")
  ]);
  const translations = Object.assign(Object.create(null), table(local.translations), table(persistedTranslations));
  const courses = list(canvas?.courses), assignments = list(canvas?.assignments), materials = list(canvas?.materials);
  const completed = new Set(list(workspace.completed)), saved = new Set(list(workspace.saved));
  const byId = new Map(courses.map(c => [identifier(c?.id), clip(c?.name)]));
  const resolveCourse = resolveStudyCourse(courses);
  const courseIdFor = row => identifier(resolveCourse(row));
  const submitted = a => a.isSubmitted === true || submittedStates.has(a.submissionState);
  const attendance = a => a.category === "attendance" || /class[\s_-]*attendance|课堂出席|出席记录/i.test(a.title);
  // A date in a new mail request can otherwise carry the previous study
  // question into retrieval (e.g. "DS203 复习" followed by "明天有哪些邮件").
  const mailOnly = intentions.mail.test(currentQuestion) &&
    ![intentions.course, intentions.material, intentions.assignment].some(re => re.test(currentQuestion)) &&
    !/自测|笔记|错题|学习|study|practi[cs]e|notes?/i.test(currentQuestion);
  if (mailOnly) question = currentQuestion;
  const terms = keywords(question);
  const today = dayFormatter.format(new Date(now));
  const intent = new Set(Object.entries(intentions).filter(([, regex]) => regex.test(question)).map(([key]) => key));
  let targets = study ? mentionedCourses(currentQuestion, courses, translations) : new Set();
  const unknownCourse = !targets.size && hasCourseCode(normalize(currentQuestion));
  if (study && !targets.size && !unknownCourse && currentQuestion !== question) targets = mentionedCourses(question, courses, translations);
  const memory = study && useMemory && !mailOnly && !unknownCourse ? await studyEvidence({ directory, desktop, canvas, courses, materials,
    courseIdFor, question, terms, language, targets, scope, currentRoute, intent }) : {};
  const pageKinds = scope === "page" ? pages[currentRoute] || [] : [];
  const candidates = new Map();
  const counts = {};
  if (study) Object.assign(counts, { courses:0, assignments:0, materials:0 });
  if (life) Object.assign(counts, { personalTasks:0, events:0, mailReader:0, mails:0 });

  function add(kind, row, titleValue, details, navigation, countKey, namespace = "") {
    const recordId = identifier(row.id), title = clip(titleValue);
    if (!recordId || !title) return;
    const id = [kind, namespace, recordId].filter(Boolean).join(":");
    if (candidates.has(id)) return;
    const record = { id, kind, title };
    const englishTitle = clip(row.titleEn || row.subjectEn);
    if (englishTitle && englishTitle !== title) record.titleEn = englishTitle;
    for (const [key, value] of Object.entries(details)) if (value !== "" && value != null) record[key] = value;
    aliases(record, "title", translations);
    aliases(record, "course", translations);
    aliases(record, "module", translations);
    const course = present(record.course || "", language, translations);
    const subtitle = [course, present(record.module || "", language, translations), record.sender, record.due || record.date || record.start]
      .filter(Boolean).join(" · ").slice(0, 360);
    const displayTitle = language === "en" && /\p{Script=Han}/u.test(title) && record.titleEn
      ? record.titleEn : present(title, language, translations);
    const source = { id, kind, recordId, title:displayTitle, subtitle, course, ...navigation };
    const boost = (targets.has(navigation.courseId) ? 25 : 0) + (kind === "memory" || record.learning ? 35 : 0);
    candidates.set(id, { record, source, position:counts[countKey], score: priority(record, terms, intent, pageKinds, today) + boost });
    counts[countKey]++;
  }

  if (study) {
    const findLinks = createStudyIndex(materials, courses);
    const relevant = new Map();
    const labels = language === "en" ? {goal:"Study goal", preference:"Study preference", note:"Personal note"} :
      {goal:"学习目标", preference:"学习偏好", note:"个人笔记"};
    if (memory.items?.length) counts.memories = 0;
    for (const item of memory.items || []) {
      add("memory", item, labels[item.kind], { category:item.kind, course:byId.get(item.courseId), summary:item.text },
        { route:"memory", courseId:item.courseId }, "memories");
    }
    const open = new Map(), files = new Map();
    for (const a of assignments) if (a && !submitted(a) && !completed.has(a.id) && (privateMode || !a.done) && !attendance(a)) {
      const key = courseIdFor(a); open.set(key, (open.get(key) || 0) + 1);
    }
    for (const m of materials) if (m) {
      const key = courseIdFor(m); files.set(key, (files.get(key) || 0) + 1);
    }
    for (const c of courses) if (c) {
      const id = identifier(c.id);
      add("course", c, c.name, { code:clip(c.code, 60), openAssignments:open.get(id) || 0, materials:files.get(id) || 0 },
        {route:"assignments", courseId:id}, "courses");
    }
    for (const a of assignments) if (a) {
      const courseId = courseIdFor(a);
      const manual = completed.has(a.id) || (!privateMode && a.done === true);
      const relatedMaterials = findLinks(a).slice(0, 3).map(({material, reason, topic}) => ({
        id:"material:" + identifier(material.id), reason, topic
      }));
      add("assignment", a, a.title, { course:byId.get(courseId) || clip(a.course || a.code), due:clip(a.due, 60),
        ...(relatedMaterials.length && { relatedMaterials }),
        submissionState:clip(a.submissionState, 60) || "unknown", submitted:submitted(a), done:manual || submitted(a), manuallyCompleted:manual,
        category:clip(a.category, 50), summary:clip([a.summary,a.description,...list(a.requirements)].filter(v => typeof v === "string").join("\n"), 1200) },
        {route:"assignments", courseId}, "assignments");
      const candidate = candidates.get("assignment:" + identifier(a.id));
      if (candidate && !candidate.record.done) for (const link of relatedMaterials) {
        relevant.set(link.id, Math.max(relevant.get(link.id) || 0, candidate.score * 0.8));
      }
    }
    for (const m of materials) if (m) {
      const courseId = courseIdFor(m);
      const moduleName = clip(m.moduleName || m.meta).replace(/\s*[·•]\s*Canvas\s*$/i, "").trim();
      let cachedText = "";
      const reading = intent.has("material") || /自测|错题|review|practi[cs]e|revise/i.test(question) ||
        terms.some(term => normalize(clip(m.title)).includes(term));
      if (reading && !mailOnly && !unknownCourse && (!targets.size || targets.has(courseId)) &&
          m.id && m.source && (!desktop || canvas?.materialScope)) {
        const hash = materialCacheHash(materialKey(m.id, desktop ? canvas.materialScope : ""), m.source);
        try {
          const parsed = JSON.parse(await readFile(join(directory, "material-cache", `${hash}.json`), "utf8"));
          if (typeof parsed?.text === "string") cachedText = parsed.text;
        } catch {}
      }
      add("material", m, m.title, { course:byId.get(courseId) || clip(m.course || m.code), type:clip(m.type, 40), module:moduleName,
        learning:memory.learning?.get(m.id),
        saved:saved.has(m.id) || (!privateMode && m.saved === true), ...(cachedText ? { excerpt:bodyExcerpt({ body:cachedText }, terms) } : {}) },
        {route:"materials", courseId, href:canvasLink(m.source || m.href, canvasBaseUrl, courseId)}, "materials");
      const candidate = candidates.get("material:" + identifier(m.id));
      if (candidate) candidate.score = Math.max(candidate.score, relevant.get(candidate.record.id) || 0);
    }
  }
  if (life) {
    for (const t of list(tasks?.tasks)) if (t) {
      const date = hkDate(t.date);
      add("task", t, t.title, { course:clip(t.course), date, priority:clip(t.priority, 20), done:t.done === true, summary:clip(t.note, 500) },
        {route:date ? "calendar" : "home", date}, "personalTasks");
    }
    const calendarGroups = privateMode
      ? [["personal", schedule?.items], ["canvas", canvas?.events], ["outlook", outlook?.events]]
      : [["personal", schedule?.items], ["local", local.events], ["canvas", local.canvasEvents]];
    for (const [provider, events] of calendarGroups) for (const e of list(events)) if (e) {
      const date = hkDate(e.start && /^\d{4}-\d{2}-\d{2}/.test(e.start) ? e.start : e.date);
      add("event", e, e.title, {course:clip(e.course), date, start:clip(e.start || e.time, 60), end:clip(e.end, 60),
        done:e.done === true ? true : undefined, summary:clip(e.note, 500), place:clip(e.place || e.location, 160)},
        {route:"calendar", date}, "events", provider);
    }
    const briefs = new Map(list(reader.results).map(r => [r.id, r]));
    for (const m of list(reader.mails)) {
      const brief = briefs.get(m.id);
      add("mail", m, m.title || m.subject, {sender:clip(m.sender, 180), date:clip(m.date || m.capturedAt, 80),
        coverage:m.coverage, excerpt:bodyExcerpt(m, terms), summary:clip(brief?.summary, 800), action:clip(brief?.action, 450), deadline:clip(brief?.deadline, 120)},
        {route:"mail-reader"}, "mailReader", "reader");
    }
    for (const m of list(outlook?.mails)) if (m && (m.flagged === true || m.important === true)) {
      add("mail", m, m.subject || m.title, {sender:clip(m.sender, 180), date:clip(m.receivedAt, 80), excerpt:bodyExcerpt(m, terms),
        summary:clip(Array.isArray(m.summary) ? m.summary.join(" ") : m.summary, 600), coverage:m.body ? "body" : "preview"}, {route:"inbox"}, "mails", "inbox");
    }
  }

  // Interleave equally ranked items across sources so a large library cannot
  // crowd every task and mail out of a general workspace question.
  const ordered = [...candidates.values()].sort((a,b) => b.score - a.score || a.position - b.position);
  const currentInstant = new Date(now);
  const overview = {
    today, currentTime: timeFormatter.format(currentInstant), weekday: weekdayFormatter.format(currentInstant),
    timezone:"Asia/Hong_Kong", counts, availableRecords:ordered.length
  };
  if (study && canvas?.warning) overview.canvasPartial = true;
  const limit = Math.min(90_000, Math.max(0, Number(budget) || 0));
  const records = [], sources = [];
  let used = bytes({overview, records}) + 40; // reserve room for includedRecords
  for (const { record, source } of ordered) {
    const size = bytes(record) + 1;
    if (used + size > limit) continue;
    records.push(record); sources.push(source);
    used += size;
  }
  overview.includedRecords = records.length;
  return { overview, records, sources };
}
