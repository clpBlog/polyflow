import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { createGradebook } from "../server/gradebook.mjs";
import { vueFixture } from "./vue-fixture.mjs";

function callGradebook(service, method, body) {
  return new Promise((resolve, reject) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.method = method;
    req.url = "/api/gradebook";
    const res = {
      status: 200,
      writeHead(s) { this.status = s; },
      end(text) { resolve({ status: this.status, data: JSON.parse(text) }); }
    };
    service.handle(req, res, "/api/gradebook").catch(reject);
  });
}

test("gradebook API persists weighted course plans with 0600 permissions and rejects stale revisions", async t => {
  const dir = await mkdtemp(join(tmpdir(), "polyflow-gradebook-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const service = createGradebook({ directory: dir });

  const initial = await callGradebook(service, "GET");
  assert.deepEqual(initial.data, { revision: 0, scale: "polyu43", courses: [] });

  const coursePlan = {
    courseKey: "gs506",
    name: "ENTREPRENEURIAL FINANCE AND LEGAL CONSIDERATIONS",
    code: "GS506",
    credits: 3,
    includeGpa: true,
    targetGrade: "A",
    items: [
      { id: "p1", title: "Group Project", weight: 40, score: 88, maxScore: 100 },
      { id: "p2", title: "Final Exam", weight: 60, score: null, maxScore: 100 }
    ]
  };

  const saved = await callGradebook(service, "PUT", { revision: 0, scale: "polyu43", courses: [coursePlan] });
  assert.equal(saved.data.revision, 1);
  assert.equal(saved.data.courses[0].items[0].score, 88);
  assert.equal((await stat(join(dir, "gradebook.json"))).mode & 0o777, 0o600);

  await assert.rejects(
    callGradebook(service, "PUT", { revision: 0, scale: "polyu43", courses: [] }),
    { status: 409 }
  );
});

test("PolyU 4.3 and Standard 4.0 grade calculator computes current averages, reverse target scores and weighted GPA", async t => {
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    documentElement: { dataset: {} },
    createElement: () => ({})
  });
  const storage = new Map();
  globalThis.localStorage = {
    length: 0,
    getItem: k => storage.get(k) || null,
    setItem: (k, v) => storage.set(k, v)
  };
  const { load } = await vueFixture(t);
  const { evaluateCoursePlan, gradeForScore, isNonCreditCourseTitle } = await load("gradebook.js");

  assert.equal(gradeForScore(91, "polyu43").gp, 4.3);
  assert.equal(gradeForScore(86, "polyu43").letter, "A");
  assert.equal(gradeForScore(86, "polyu43").gp, 4.0);
  assert.equal(isNonCreditCourseTitle("IT Security Online Training for PolyU Student 2026"), true);
  assert.equal(isNonCreditCourseTitle("ENTREPRENEURIAL FINANCE AND LEGAL CONSIDERATIONS"), false);

  const evaluated = evaluateCoursePlan({
    courseKey: "506",
    name: "GS506",
    credits: 3,
    includeGpa: true,
    targetGrade: "A",
    items: [
      { id: "1", title: "Project", weight: 50, score: 43, maxScore: 50 },
      { id: "2", title: "Final Exam", weight: 50, score: null, maxScore: 100 }
    ]
  }, "polyu43");

  assert.equal(evaluated.earnedWeighted, 43);
  assert.equal(evaluated.currentPercent, 86);
  assert.equal(evaluated.currentBand.letter, "A");
  // Target A requires 85 total; 85 - 43 = 42 across remaining 50% weight -> 84%
  assert.equal(evaluated.requiredRemainingPercent, 84);
  assert.equal(evaluated.targetStatus, "reachable");
});
