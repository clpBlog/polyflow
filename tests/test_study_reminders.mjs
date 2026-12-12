import assert from "node:assert/strict";
import test from "node:test";
import { studyReminders, compareDeadlines } from "../web/src/studyReminders.js";
import { vueFixture } from "./vue-fixture.mjs";

const now = Date.parse("2026-12-10T20:00:00+08:00");
const day = 86_400_000;
const due = days => new Date(now + days * day).toISOString();
const course = { id: "203", name: "Data Mining" };
const quiz = { id: "a3", courseId: course.id, title: "测验二：决策树与集成学习", due: due(5) };
const lecture = { id: "m7", courseId: course.id, title: "第 8 讲：集成学习" };
const missed = { id: lecture.id, courseId: course.id, total: 5, answered: 5, wrong: 1, language: "en" };
const inputs = { assignments: [quiz], materials: [lecture], courses: [course], learning: [], deadlines: [], alerts: true, now };
const recommendations = overrides => studyReminders({ ...inputs, ...overrides });

test("reminders combine a matching reading with its quiz, then disappear after successful practice", () => {
  const [reading] = recommendations({});
  assert.equal(reading.link.reason, "topic");
  assert.equal(reading.link.material.id, "m7");
  const review = recommendations({ learning: [missed] });
  assert.equal(review.length, 1, "the same lecture should not appear twice");
  assert.equal(review[0].assignment.id, "a3");
  assert.equal(review[0].wrong, 1);
  assert.equal(review[0].language, "en");
  assert.deepEqual(recommendations({ learning: [{ ...missed, wrong: 0 }] }), []);
  assert.deepEqual(recommendations({ assignments: [] }), []);
  assert.deepEqual(recommendations({ materials: [{ ...lecture, courseId: "other" }], learning: [missed] }), []);
  assert.deepEqual(recommendations({ materials: [], learning: [missed] }), []);
});

test("alerts respect the 48-hour window, Hong Kong all-day deadlines and the preference", () => {
  const assignments = [due(-1), "invalid", "", due(2), due(2.01)].map((date, id) => ({
    id: String(id), title: "Paper", due: date
  }));
  assignments.push({ id: "all", title: "Homework", dueAllDay: true, due: "2026-12-10" });
  assert.deepEqual(recommendations({ assignments }).map(r => r.assignment.id), ["all", "3"]);
  assert.deepEqual(recommendations({ alerts: false, assignments }), []);
  const [practice] = recommendations({ alerts: false, learning: [missed] });
  assert.equal(practice.assignment, undefined);
  assert.equal(practice.wrong, 1);
  assert.equal(recommendations({ assignments: [...assignments, quiz] }).length, 2);
});

test("a changed due date is scoped to the connection, prioritised and expires without repeated notifications", () => {
  const original = { id: "1", title: "Sensitive title", due: due(18) };
  const overdue = { ...original, due: due(-0.5) };
  const updated = { ...original, due: due(12) };
  const first = compareDeadlines(null, "A", [original], now);
  assert.equal(first.entries[0].from, undefined);
  assert.ok(!JSON.stringify(first).includes(original.title));
  const changed = compareDeadlines(first, "A", [updated], now);
  assert.equal(compareDeadlines(first, "B", [updated], now).entries[0].from, undefined);
  assert.equal(compareDeadlines(changed, "A", [updated], now + day).entries[0].changedAt, now);
  const changes = { deadlines: changed.entries, assignments: [quiz, updated], learning: [missed] };
  assert.equal(recommendations(changes)[0].change.from, Date.parse(original.due));
  assert.deepEqual(recommendations({ ...changes, now: now + day * 2 }).map(r => r.assignment.id), ["a3"]);
  assert.equal(recommendations({ assignments: [overdue], deadlines: compareDeadlines(first, "A", [overdue], now).entries }).length, 1);
});

test("the homepage filters submitted work and opens the recorded quiz in its original language", async t => {
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { documentElement: { dataset: {} }, createElement: () => ({}) });
  const { load, vue } = await vueFixture(t);
  const { default: Home } = await load("views/HomeView.js");
  const { default: Reminders } = await load("components/StudyReminders.js");
  const { studyMemory } = await load("studyMemory.js");
  const { state } = await load("store.js");
  vue.compile(Reminders.template, { decodeEntities: text => text });
  state.assignments = [
    { ...quiz, due: new Date(Date.now() + day * 4).toISOString() },
    { id: "graded", submissionState: "graded" },
    { id: "attendance", category: "attendance" }
  ];
  state.materials = [lecture];
  state.courses = [course];
  studyMemory.learning = [missed];
  const scope = vue.effectScope();
  t.after(() => scope.stop());
  const home = scope.run(() => Home.setup());
  assert.deepEqual(home.actionable.value.map(a => a.id), [quiz.id]);
  const panel = scope.run(() => Reminders.setup({ get assignments() { return home.actionable.value; } }));
  panel.read(panel.reminders.value[0]);
  assert.deepEqual(state.overlay, { type: "material", id: lecture.id, quiz: true, quizLanguage: "en" });
  state.completed.add(quiz.id);
  assert.equal(panel.reminders.value[0].assignment, undefined);
  studyMemory.learning = [{ ...missed, wrong: 0 }];
  assert.deepEqual(panel.reminders.value, []);
});
