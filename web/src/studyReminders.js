import { dayKey } from "./utils.js";
import { createStudyIndex } from "./studyLinks.js";

const day = 86400_000;
const changeLifetime = 2 * day;

function deadline(assignment) {
  const time = Date.parse(assignment.due);
  if (!Number.isFinite(time)) return NaN;
  // A date-only deadline is still actionable throughout its Hong Kong calendar day.
  return assignment.dueAllDay ? Date.parse(dayKey(time) + "T23:59:59.999+08:00") : time;
}

// Keep IDs and times only. Never compare assignments belonging to different connections.
export function compareDeadlines(previous, connection, assignments, now) {
  const old = new Map();
  if (previous?.connection === connection && Array.isArray(previous.entries)) {
    for (const item of previous.entries) {
      if (item && Number.isFinite(item.time) && Number.isFinite(+new Date(item.time))) old.set(item.id, item);
    }
  }
  const entries = [];
  for (const assignment of assignments) {
    const time = deadline(assignment);
    if (!assignment.id || !Number.isFinite(time) || time < now - changeLifetime) continue;
    const row = { id: assignment.id, time, allDay: !!assignment.dueAllDay };
    const prior = old.get(row.id);
    if (prior && prior.time !== time) {
      row.from = prior.time;
      row.fromAllDay = !!prior.allDay;
      row.changedAt = now;
    } else if (Number.isFinite(prior?.from) && Number.isFinite(+new Date(prior.from)) &&
        Number.isFinite(prior.changedAt) && now - prior.changedAt < changeLifetime) {
      row.from = prior.from;
      row.fromAllDay = !!prior.fromAllDay;
      row.changedAt = prior.changedAt;
    }
    entries.push(row);
  }
  return { connection, entries };
}

// The caller supplies only unresolved, non-attendance assignments. Topic overlap
// can suggest a reading but never establishes an exam requirement.
export function studyReminders({ assignments, materials, courses, learning, deadlines, alerts, now }) {
  const records = new Map(learning.map(row => [String(row.id), row]));
  const progress = material => {
    const row = records.get(String(material.id));
    if (row?.courseId && material.courseId && String(material.courseId) !== row.courseId) return;
    return row;
  };
  const previous = new Map(deadlines.filter(item => Number.isFinite(item.from) &&
    now - item.changedAt < changeLifetime).map(item => [item.id, item]));
  const candidates = [];
  if (alerts) {
    const upcoming = assignments.map(assignment => ({
      assignment, remaining: deadline(assignment) - now, change: previous.get(assignment.id)
    })).filter(item => (item.remaining >= 0 && item.remaining <= 7 * day) ||
      (item.change && item.remaining >= -changeLifetime))
      .sort((a, b) => Number(!!b.change) - Number(!!a.change) || a.remaining - b.remaining);
    const related = createStudyIndex(materials, courses);
    for (const { assignment, remaining, change } of upcoming) {
      const links = remaining >= 0 ? related(assignment) : [];
      const link = links.find(({ material }) => progress(material)?.wrong > 0) ||
        links.find(({ material }) => {
          const record = progress(material);
          return !record?.total || record.answered < record.total;
        });
      if (!change && !link && remaining > 2 * day) continue;
      const record = link && progress(link.material);
      const wrong = record?.wrong || 0;
      const priority = change ? 0 : wrong ? 1 : link ? 3 : 4;
      candidates.push({ assignment, change, link, wrong, priority, language: record?.language });
    }
  }
  for (const material of materials) {
    const record = progress(material);
    if (record?.wrong > 0) candidates.push({
      link: { material }, wrong: record.wrong, priority: 2, language: record.language, updated: Date.parse(record.updatedAt) || 0
    });
  }
  candidates.sort((a, b) => a.priority - b.priority || (b.updated || 0) - (a.updated || 0));
  const reminders = [], shown = new Set();
  for (const row of candidates) {
    const id = row.link?.material.id;
    if (id && shown.has(id) && !row.change) continue;
    if (id && shown.has(id)) row.link = null;
    if (id) shown.add(id);
    reminders.push(row);
    if (reminders.length === 2) break;
  }
  return reminders;
}
