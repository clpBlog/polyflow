import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fetchGrades } from "../desktop/grades.mjs";
import { createGradebook } from "../server/gradebook.mjs";
import { ApiError } from "../server/http.mjs";

const item = (id, points_possible, extras) => ({ name: "Task " + id, id, points_possible, ...extras });
const course = { id: "854", name: " Mathematics ", course_code: " M100 ", enrollments: [{ computed_current_score: 79.523 }] };
const roster = "/api/v1/courses?enrollment_state=active&include[]=total_scores&per_page=50";
const assignments = "/api/v1/courses/854/assignment_groups?include[]=assignments&include[]=submission&per_page=100";
const weights = result => result.courses[0].items.map(i => i.weight);

test("desktop loads weighted groups, current scores and submission states into the private gradebook", async t => {
  const directory = await mkdtemp(join(tmpdir(), "polyflow-desktop-grades-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const paths = [];
  async function list(path) {
    paths.push(path);
    if (path === roster) return [null, { id: "../me", name: "ignored" }, { ...course, apply_assignment_group_weights: true }, course];
    return [{ group_weight: 40, assignments: [
      item("17", 20, { submission: { score: 0 } }),
      item("18", 60, { submission: { workflow_state: "pending_review" } }),
      item("18", 60), item(19, 0), item(20, 1, { name: "Class-Attendance" }),
      item(21, 55, { published: false }), item(22, 80, { omit_from_final_grade: true })
    ] }, { group_weight: 60, assignments: [item(23, 100, { submission: { score: 87.1234 } })] }];
  }
  const book = createGradebook({ directory, schoolLogin: { fetchGrades: () => fetchGrades(list) } });
  const result = await book.syncFromCanvas();
  assert.deepEqual(paths, [roster, assignments]);
  assert.equal(result.gradedItemsCount, 2);
  const [saved] = (await book.readState()).courses;
  assert.equal(saved.courseKey, "854");
  assert.equal(saved.code, "M100");
  assert.equal(saved.canvasCurrentScore, 79.52);
  assert.deepEqual(saved.items.map(it => [it.id, it.weight, it.maxScore, it.score, it.status]), [
    ["ca-17", 10, 20, 0, "graded"], ["ca-18", 30, 60, null, "submitted"],
    ["ca-19", 0, 100, null, "unsubmitted"], ["ca-23", 60, 100, 87.123, "graded"]
  ]);
});

test("unweighted courses use points, falling back to equal shares and respecting the gradebook limit", async () => {
  const load = items => fetchGrades(path => path === roster ? [course] : [{ group_weight: 10, assignments: items }]);
  assert.deepEqual(weights(await load([item(1, 10), item(2, 30), item(3, 0)])), [25, 75, 0]);
  assert.deepEqual(weights(await load([item(1), item(2), item(3)])), [33.3, 33.3, 33.4]);
  const many = await load(Array.from({ length: 65 }, (_, i) => item(i + 1, 10, { submission: { score: 7 } })));
  assert.equal(many.courses[0].items.length, 60);
  assert.equal(many.gradedItemsCount, 60);
  assert.equal(weights(many).reduce((sum, w) => sum + Math.round(w * 10), 0), 1000);
});

test("hidden groups preserve totals, while expired login and network failures stop the sync", async () => {
  const load = status => fetchGrades(path => {
    if (path === roster) return [course];
    throw new ApiError(status, "FIXTURE", "Unavailable");
  });
  assert.equal((await load(403)).courses[0].canvasCurrentScore, 79.52);
  assert.deepEqual((await load(404)).courses[0].items, []);
  await assert.rejects(load(401), { status: 401 });
  await assert.rejects(load(502), { status: 502 });
});
