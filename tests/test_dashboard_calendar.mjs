import assert from "node:assert/strict";
import test from "node:test";
import { vueFixture } from "./vue-fixture.mjs";

test("the calendar merges HKT deadlines with events and tasks, clamps leap months and preserves a new draft on hash confirmation", async t => {
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    documentElement: { dataset: {} }, createElement: () => ({})
  });
  const storage = new Map();
  globalThis.localStorage = { length: 0, getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) };
  globalThis.location = { hash: "#calendar?date=2028-01-31" };
  const { load, vue } = await vueFixture(t);
  const { state } = await load("store.js");
  const { default: Calendar } = await load("views/CalendarView.js");
  const { default: Tasks } = await load("components/PersonalTasks.js");
  state.routeParams = { date: "2028-01-31" };
  state.integration.loading = false;
  state.assignments = [
    { id: "a", title: "报告", due: "2028-02-28T16:01:00Z" },
    { id: "b", title: "Class attendance", due: "2028-02-28T16:01:00Z" }
  ];
  state.events = [{ id: "e", date: "2028-02-29", time: "13:30", title: "课程讲座" }];
  state.canvasEvents = [];
  const calendar = Calendar.setup();
  calendar.shift(1);
  assert.equal(calendar.selected.value, "2028-02-29");
  calendar.draft.value = "准备讲义";
  state.routeParams = { date: "2028-02-29" };
  await vue.nextTick();
  assert.equal(calendar.draft.value, "准备讲义");
  await calendar.add();
  assert.deepEqual(calendar.entries.value.map(e => e.title), ["准备讲义", "报告", "课程讲座"]);
  calendar.draft.value = "备考 506 案例复习";
  calendar.startTime.value = "09:30";
  calendar.endTime.value = "11:00";
  await calendar.add();
  assert.equal(calendar.draft.value, "");
  assert.equal(calendar.startTime.value, "");
  assert.deepEqual(calendar.entries.value.map(e => e.title), ["准备讲义", "报告", "备考 506 案例复习", "课程讲座"]);
  const cell = calendar.cells.value.find(c => c.key === calendar.selected.value);
  assert.equal(cell.total, 4);
  assert.deepEqual(cell.previews.map(e => e.kind), ["task", "due"]);
  assert.ok(calendar.cells.value.length % 7 === 0);
  const form = Tasks.setup();
  state.courses = [{ id: "1", code: "CS123", name: "字".repeat(100) }];
  assert.equal(form.courseOptions.value[0].value, "CS123");
  calendar.shift(1);
  assert.equal(calendar.selected.value, "2028-03-29");
  state.routeParams = { date: "2028-02-30" };
  await vue.nextTick();
  assert.notEqual(calendar.selected.value, "2028-02-30");
});
