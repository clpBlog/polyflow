// Shared by the dashboard, the assignment drawer and the assistant. A topic
// match is a reading suggestion, never evidence that a file is required.
const norm = value => typeof value === "string" ? value.normalize("NFKC").trim().toLowerCase() : "";
const key = value => typeof value === "number" || typeof value === "string" ? String(value).trim() : "";
const generic = new Set(("canvas course lecture lectures slides notes handout handouts solution solutions homework paper " +
  "assignment assignments project task quiz exam midterm final revision review introduction tutorial workshop lab " +
  "material materials guide exercise exercises reading list week unit chapter module outline syllabus report group " +
  "individual case study class session practice part sample video version discussion online test presentation " +
  "with from this that your about into what their using through summary answer answers requirements " +
  "assessment assessments instruction instructions coursework question questions guidelines resources " +
  "课件 课程 讲义 学习 课程资料 课程讲义 课程大纲 课程介绍 课程概述 课堂练习 复习资料 期末复习 期末考试 " +
  "课程作业 作业要求 个人作业 小组作业 小组项目 个人报告 案例分析 参考资料 课程项目 作业说明 教学大纲 " +
  "課程資料 課程講義 課程大綱 課程介紹 課堂練習 復習資料 期末考試 作業說明 作業要求 參考資料").split(" "));

// Older snapshots have names instead of IDs. Ambiguous names cannot connect
// different sections of a course, even if both reuse the same lecture title.
export function resolveStudyCourse(courses) {
  const names = new Map();
  for (const c of courses) {
    const id = key(c?.id);
    if (!id) continue;
    for (const name of [norm(c.name), norm(c.code)].filter(Boolean)) {
      if (!names.has(name)) names.set(name, new Set());
      names.get(name).add(id);
    }
  }
  return row => {
    if (!row) return "";
    if (key(row.courseId)) return key(row.courseId);
    const name = norm(row.course), code = norm(row.code);
    const byCode = names.get(code), byName = names.get(name);
    if (!byName && !byCode) return name || code;
    const ids = byCode && byName ? [...byCode].filter(id => byName.has(id)) : [...(byCode || byName)];
    return ids.length === 1 ? ids[0] : "";
  };
}

function topics(material, course) {
  const title = typeof material.title === "string" ? material.title.slice(0, 320).normalize("NFKC") : "";
  const words = title.replace(/\.(?:pptx?|pdf|docx?|xlsx?|zip)$/i, "")
    .replace(/第[\s一二三四五六七八九十百0-9]+[周週章讲講课課节節]/gu, " ")
    .match(/[\p{Script=Han}]{3,}|[a-z][a-z0-9]{3,}/giu) || [];
  const courseText = [material.course, material.code, course?.name, course?.code].map(norm).join(" ");
  return words.filter(word => !generic.has(norm(word).replace(/\d+$/, "")) &&
    !courseText.includes(norm(word)) && word.length <= 48);
}

export function createStudyIndex(materials, courses) {
  const courseOf = resolveStudyCourse(courses);
  const roster = new Map(courses.filter(c => c?.id).map(c => [key(c.id), c]));
  const groups = new Map();
  for (const material of materials) {
    if (!material?.id || !material.title || /^(?:task|assignment|discussion|quiz)$/i.test(material.type)) continue;
    const course = courseOf(material);
    if (!course) continue;
    if (!groups.has(course)) groups.set(course, []);
    groups.get(course).push({ material, words: topics(material, roster.get(course)) });
  }
  return assignment => {
    const group = groups.get(courseOf(assignment));
    if (!group) return [];
    const refs = new Set((Array.isArray(assignment.materialIds) ? assignment.materialIds : []).map(key));
    const requirements = Array.isArray(assignment.requirements) ? assignment.requirements.slice(0, 20) : [];
    const text = [assignment.title, assignment.titleEn, assignment.summary, assignment.description, ...requirements]
      .map(s => norm(s).slice(0, 4000)).join(" ");
    const english = new Set(text.match(/[a-z0-9]+/g));
    const links = [];
    for (const { material, words } of group) {
      if ((!key(assignment.courseId) || !key(material.courseId)) && norm(assignment.code) &&
          norm(material.code) && norm(assignment.code) !== norm(material.code)) continue;
      if (refs.has(key(material.id))) {
        links.push({ material, reason: "reference", topic: "" });
        continue;
      }
      const topic = words.filter(w => english.has(norm(w)) || (/\p{Script=Han}/u.test(w) && text.includes(w)))
        .sort((a, b) => b.length - a.length)[0];
      if (topic) links.push({ material, reason: "topic", topic });
    }
    return links.sort((a,b) => Number(b.reason === "reference") - Number(a.reason === "reference") ||
      b.topic.length - a.topic.length);
  };
}

export function linkStudyMaterials(assignment, materials, courses) {
  return createStudyIndex(materials, courses)(assignment);
}
