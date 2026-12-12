import assert from "node:assert/strict";
import test from "node:test";
import { createStudyIndex, linkStudyMaterials, resolveStudyCourse } from "../web/src/studyLinks.js";

const courses = [
  { id: 12, name: "Data Mining", code: "DS203" },
  { id: "13", name: "Data Mining", code: "DS204" },
  { id: "14", name: "Software Design", code: "SE301" }
];
const slides = { id: "m1", title: "第 8 讲：集成学习", courseId: "12" };

test("course IDs take precedence and ambiguous names require a compatible code", () => {
  const resolve = resolveStudyCourse(courses);
  assert.equal(resolve({ courseId: 12, code: "SE301" }), "12");
  assert.equal(resolve({ course: " Data Mining " }), "");
  assert.equal(resolve({ course: "data mining", code: " ＤＳ２０４ " }), "13");
  assert.equal(resolve({ course: "Data Mining", code: "SE301" }), "");
  assert.equal(resolve({ course: "Software Design", code: "DS203" }), "");
  assert.equal(resolve({ course: "Software Design" }), "14");
  assert.equal(resolve({ code: "DS203" }), "12");
});

test("explicit references rank before topic overlap and never cross course boundaries", () => {
  const referenced = { id: 55, title: "Reading list", courseId: 12 };
  const materials = [slides, { ...slides, id: "foreign", courseId: "13" }, referenced,
    { ...slides, id: "task", type: "TASK" }, { ...slides, id: "quiz", type: "QUIZ" },
    { ...slides, id: "discussion", type: "DISCUSSION" }];
  const assignment = { courseId: 12, title: "测验二：集成学习", materialIds: ["55", "foreign", "quiz"] };
  const matches = linkStudyMaterials(assignment, materials, courses);
  assert.deepEqual(matches, [
    { material: referenced, reason: "reference", topic: "" },
    { material: slides, reason: "topic", topic: "集成学习" }
  ]);
  assert.equal(matches[0].material, referenced);
  assert.deepEqual(linkStudyMaterials({ ...assignment, courseId: "", course: "Data Mining" }, materials, courses), []);
});

test("course labels, common lecture names, generic numbered titles and file suffixes are not topics", () => {
  const titles = ["DS203 Lecture Notes.pdf", "Week08 Exercises.xlsx", "DATA MINING Tutorial1.pptx",
    "Lecture 3 – Introduction", "第 3 讲 课程资料", "作业说明", "第八講 課程資料", "Assessment instructions"];
  const materials = titles.map((title, i) => ({ id: "m" + i, courseId: "12", title }));
  const assignment = { courseId: "12", title: "DS203 Data Mining", description: titles.join(" ") };
  assert.deepEqual(linkStudyMaterials(assignment, materials, courses), []);
});

test("the reusable index matches keywords in requirements, summaries and translations as whole English tokens", () => {
  const lecture = { id: "m", title: "Lab 4 - Docker and Kubernetes.pdf", courseId: 14 };
  const match = createStudyIndex([lecture, slides], courses);
  assert.equal(match({ courseId: 14, requirements: ["Compare DOCKER and Kubernetes."] })[0].topic, "Kubernetes");
  assert.equal(match({ courseId: "14", titleEn: "Using docker" })[0].topic, "Docker");
  assert.equal(match({ code: "DS203", summary: "了解集成学习的基本方法" })[0].topic, "集成学习");
  assert.deepEqual(match({ courseId: 14, title: "Dockerfile" }), []);
  assert.deepEqual(match({ courseId: 12, title: "Kubernetes" }), []);
});

test("older snapshots can use a course name but never match absent or conflicting identities", () => {
  const lecture = { id: "l", title: "Regression", course: "Statistics", code: "ST101" };
  const match = createStudyIndex([lecture, { id: "orphan", title: "Regression" }], []);
  assert.equal(match({ course: "statistics", title: "Regression" })[0].material.id, "l");
  assert.deepEqual(match({ course: "Statistics", code: "ST202", title: "Regression" }), []);
  assert.deepEqual(match({ title: "Regression", materialIds: ["orphan"] }), []);
});
