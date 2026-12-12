import { ApiError } from "../server/http.mjs";

// Match the private gradebook's limits and Canvas IDs, including string IDs.
const canvasId = value => /^[1-9]\d{0,19}$/.test(String(value)) ? String(value) : null;
const title = (value, limit = 200) => typeof value === "string" ? [...value.trim()].slice(0, limit).join("") : "";
const round = (value, digits) => Number(value.toFixed(digits));
const score = (value, max, digits) => Number.isFinite(value) && value >= 0 && value <= max ? round(value, digits) : null;

function parseGroup(group, seen) {
  const items = [];
  for (const a of Array.isArray(group?.assignments) ? group.assignments : []) {
    const id = canvasId(a?.id);
    const name = title(a?.name);
    if (!id || !name || seen.has(id) || a.published === false || a.omit_from_final_grade === true) continue;
    const pts = Math.max(0, Number(a.points_possible) || 0);
    if (pts > 10000 || (pts <= 1 && /class[-_\s]*attendance/i.test(name))) continue;
    seen.add(id);
    const maxScore = pts > 0 ? Math.max(0.01, round(pts, 2)) : 100;
    const earned = score(a.submission?.score, Math.min(maxScore * 1.5, 10000), 3);
    const workflow = String(a.submission?.workflow_state || "").toLowerCase();
    const status = earned !== null || workflow === "graded" ? "graded"
      : ["submitted", "pending_review"].includes(workflow) ? "submitted" : "unsubmitted";
    items.push({ id: "ca-" + id, title: name, pts, weight: 0, score: earned, maxScore, status });
  }
  return { items, weight: Math.min(100, Math.max(0, Number(group?.group_weight) || 0)) };
}

// Use point shares where available. Keep the rounding remainder on the last
// positive item, as the Python connector does, without exceeding the group.
function allocate(items, percent) {
  const points = items.reduce((total, item) => total + item.pts, 0);
  const eligible = points ? items.filter(item => item.pts > 0) : items;
  let remaining = Math.round(percent * 10);
  for (const [index, item] of eligible.entries()) {
    const share = points ? item.pts / points : 1 / eligible.length;
    const units = index === eligible.length - 1 ? remaining : Math.min(remaining, Math.round(share * percent * 10));
    item.weight = units / 10;
    remaining -= units;
  }
}

export async function fetchGrades(list) {
  const rows = await list("/api/v1/courses?enrollment_state=active&include[]=total_scores&per_page=50");
  if (!Array.isArray(rows)) throw new ApiError(502, "GRADES_FETCH_FAILED", "暂时无法从 Canvas 读取课程成绩列表。");
  const courses = [];
  const seen = new Set();
  let gradedItemsCount = 0;
  for (const course of rows) {
    const courseKey = canvasId(course?.id);
    const name = title(course?.name);
    if (!courseKey || !name || seen.has(courseKey)) continue;
    seen.add(courseKey);
    let rowsForCourse;
    try {
      rowsForCourse = await list(`/api/v1/courses/${courseKey}/assignment_groups?include[]=assignments&include[]=submission&per_page=100`);
    } catch (error) {
      // Some courses expose totals only. Expired login and network errors
      // must reach the caller before any changes are made to saved grades.
      if (![403, 404].includes(error.status)) throw error;
      rowsForCourse = [];
    }
    const seenItems = new Set();
    const groups = rowsForCourse.map(group => parseGroup(group, seenItems)).filter(group => group.items.length);
    const flat = groups.flatMap(group => group.items).slice(0, 60);
    if (course.apply_assignment_group_weights && groups.some(group => group.weight > 0)) {
      for (const group of groups) allocate(group.items, group.weight);
    } else {
      allocate(flat, 100);
    }
    const items = flat.map(({ pts, ...item }) => item);
    gradedItemsCount += items.filter(item => item.score !== null).length;
    courses.push({ courseKey, name, code: title(course.course_code, 60),
      canvasCurrentScore: score(course.enrollments?.[0]?.computed_current_score, 200, 2), items });
    if (courses.length === 80) break;
  }
  return { courses, gradedItemsCount };
}
