import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { createMaterialViewer, mockMaterialQuizEnvelope } from "../server/material-viewer.mjs";
import { readMaterialLearning } from "../server/material-learning.mjs";
import { vueFixture } from "./vue-fixture.mjs";

async function harness(t, { desktop, snapshot, complete = mockMaterialQuizEnvelope } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "polyflow-learning-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const viewer = () => createMaterialViewer({ directory, desktop, privateMode: !!snapshot,
    complete, canvasBaseUrl: "https://canvas.example.edu" });
  const providers = { readSnapshot: async () => snapshot };
  async function request(method, url, input) {
    const req = Object.assign(Readable.from(input ? [Buffer.from(JSON.stringify(input))] : []), { method, url });
    let data;
    const res = { once() {}, off() {}, writeHead() {}, end(body) { data = JSON.parse(body); } };
    // Recreate the viewer between requests to check persistence across restarts.
    await viewer().handle(req, res, url.split("?")[0], providers);
    return data;
  }
  const quiz = (method, input = {}) => request(method, "/api/materials/quiz", { id: "m1", ...input });
  const inspect = (lang = "zh") => request("GET", "/api/materials/inspect?id=m1&lang=" + lang);
  const learning = (language = "zh") => readMaterialLearning({ directory, language,
    materials: snapshot?.materials || [{ id: "m1" }], materialScope: snapshot?.materialScope });
  return { directory, quiz, request, inspect, learning };
}

test("quiz progress survives restart, retry and clear update reminders without changing notes", async t => {
  const { directory, quiz, request, inspect, learning } = await harness(t);
  assert.equal((await inspect()).quiz, null);
  const first = await quiz("POST");
  assert.equal((await inspect()).quizRevision, first.quizRevision);
  await request("PUT", "/api/materials/note", { id: "m1", note: "Review example A" });
  const response = { questionIndex: 0, optionIndex: 1, quizRevision: first.quizRevision };
  const wrong = await quiz("PUT", response);
  assert.deepEqual((await inspect()).quizAnswers, { 0: 1 });
  assert.deepEqual((await inspect()).quiz, first.quiz);
  const summary = (await learning()).get("m1");
  assert.equal(summary.answered, 1);
  assert.equal(summary.total, first.quiz.length);
  assert.equal(summary.wrong, 1);
  assert.deepEqual(summary.wrongQuestions, [first.quiz[0].question]);
  assert.equal(summary.note, "Review example A");
  assert.ok(Date.parse(summary.updatedAt));
  assert.ok(!JSON.stringify(summary).includes("answerIndex"));
  const folder = join(directory, "material-learning");
  const [file] = await readdir(folder);
  assert.equal((await stat(join(folder, file))).mode & 0o777, 0o600);
  const correct = await quiz("PUT", { ...response, quizRevision: wrong.quizRevision, optionIndex: 0 });
  assert.equal((await learning()).get("m1").wrong, 0);
  assert.deepEqual((await inspect()).quizAnswers, { 0: 0 });
  const cleared = await quiz("DELETE", { quizRevision: correct.quizRevision });
  assert.deepEqual(cleared.quizAnswers, {});
  assert.deepEqual(cleared.quiz, first.quiz);
  assert.equal((await learning()).get("m1").answered, 0);
  assert.equal((await learning()).get("m1").note, "Review example A");
  await assert.rejects(quiz("PUT", { ...response, quizRevision: correct.quizRevision }), { status: 409 });
});

test("the server validates answer options and rejects stale generation, foreign questions and concurrent writes", async t => {
  const { quiz, inspect } = await harness(t);
  const first = await quiz("POST");
  const response = { quizRevision: first.quizRevision, questionIndex: 0, optionIndex: 0 };
  for (const fields of [{ questionIndex: -1 }, { questionIndex: "0" }, { questionIndex: 5 }, { optionIndex: 2.5 },
    { optionIndex: 4 }, { optionIndex: -1 }, { optionIndex: "0" }]) {
    await assert.rejects(quiz("PUT", { ...response, ...fields }), { status: 400 });
  }
  await assert.rejects(quiz("PUT", { ...response, id: "m2" }), { status: 409 });
  await assert.rejects(quiz("PUT", { ...response, language: "en" }), { status: 409 });
  const writes = await Promise.allSettled([quiz("PUT", response), quiz("PUT", response)]);
  assert.equal(writes.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(writes.find(r => r.status === "rejected").reason.status, 409);
  const answered = await inspect();
  await assert.rejects(quiz("POST", { regenerate: true, quizRevision: first.quizRevision }), { status: 409 });
  const next = await quiz("POST", { regenerate: true, quizRevision: answered.quizRevision });
  // Mock questions have the same text. Their revision must still change.
  assert.notEqual(next.quizRevision, answered.quizRevision);
  await assert.rejects(quiz("PUT", { ...response, quizRevision: answered.quizRevision }), { status: 409 });
  assert.deepEqual((await inspect()).quizAnswers, {});
});

test("local DS203 includes a bilingual offline sample, never injected into a private workspace", async t => {
  const complete = () => assert.fail("Sample quizzes must not call an AI provider");
  const { request, quiz, directory } = await harness(t, { complete });
  const sample = await request("GET", "/api/materials/inspect?id=m7");
  assert.ok(sample.sampleQuiz);
  assert.match(sample.blocks[0].text, /示例/);
  assert.equal(sample.quiz.length, 2);
  const en = await request("GET", "/api/materials/inspect?id=m7&lang=en");
  assert.match(en.quiz[0].question, /vote/);
  await quiz("PUT", { id: "m7", quizRevision: sample.quizRevision, questionIndex: 0, optionIndex: 1 });
  const rows = await readMaterialLearning({ directory, materials: [{ id: "m7" }] });
  assert.equal(rows.get("m7").wrong, 1);
  const privateViewer = await harness(t, { complete, snapshot: { materials: [{ id: "m7", title: "Art" }] } });
  const other = await privateViewer.request("GET", "/api/materials/inspect?id=m7");
  assert.ok(!other.sampleQuiz);
  assert.equal(other.quiz, null);
});

test("the active Canvas account, source and language select the correct practice and notes", async t => {
  const material = { id: "m1", title: "Lecture", live: true, source: "https://canvas.example.edu/courses/2/files/3" };
  const snapshot = { materialScope: "student-A", materials: [material] };
  const desktop = { fetchMaterial: async () => ({ kind: "html", html: "content" }),
    parseMaterial: async () => ({ text: "Lecture", blocks: [{ text: "Lecture" }] }) };
  const { quiz, inspect, request, learning } = await harness(t, { snapshot, desktop });
  const first = await quiz("POST");
  await request("PUT", "/api/materials/note", { id: "m1", note: "private note" });
  const answered = await quiz("PUT", { quizRevision: first.quizRevision, questionIndex: 0, optionIndex: 1 });
  assert.equal((await inspect("en")).quiz, null);
  assert.equal((await learning("en")).get("m1").language, "zh");
  const alternate = await quiz("POST", { language: "en" });
  await quiz("PUT", { language: "en", quizRevision: alternate.quizRevision, questionIndex: 1, optionIndex: 1 });
  assert.equal((await learning("en")).get("m1").wrong, 0);
  assert.equal((await learning("zh")).get("m1").wrong, 1);
  snapshot.materialScope = "student-B";
  assert.equal((await inspect()).quiz, null);
  assert.equal((await inspect()).note, "");
  assert.equal((await learning()).size, 0);
  await assert.rejects(quiz("DELETE", { quizRevision: answered.quizRevision }), { status: 409 });
  snapshot.materialScope = "student-A";
  assert.deepEqual((await inspect()).quizAnswers, { 0: 1 });
  material.source += "1";
  assert.equal((await inspect()).quiz, null);
  assert.equal((await learning()).get("m1").answered, 0);
  snapshot.materials = [];
  assert.equal((await learning()).size, 0);
  await assert.rejects(quiz("PUT", { quizRevision: answered.quizRevision }), { status: 404 });
});

test("the reader restores the selected practice, retries an error and emits learning changes", async t => {
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    documentElement: { dataset: { deployment: "private", desktop: "true" } }, createElement: () => ({})
  });
  globalThis.location = { hash: "#materials" };
  const { load, vue } = await vueFixture(t);
  const { default: Reader } = await load("components/MaterialReaderModal.js");
  vue.compile(Reader.template, { decodeEntities: text => text });
  const { state } = await load("store.js");
  const { request, quiz } = await harness(t);
  const set = await quiz("POST", { language: "en" });
  await quiz("PUT", { language: "en", quizRevision: set.quizRevision, questionIndex: 0, optionIndex: 1 });
  state.overlay = { type: "material", id: "m1", quiz: true, quizLanguage: "en" };
  let changed = 0;
  window.addEventListener("polyflow:learning-changed", () => changed++);
  t.mock.method(globalThis, "fetch", async (url, { method, body }) => {
    const data = await request(method, url.slice(1), body && JSON.parse(body));
    return Response.json(data);
  });
  const reader = Reader.setup({ id: "m1" });
  await reader.load();
  assert.equal(reader.tab.value, "quiz");
  assert.equal(reader.answered(0), true);
  assert.equal(reader.quizScore.value.correct, 0);
  reader.retryQuestion.value = 0;
  assert.equal(reader.answered(0), false);
  await reader.chooseOption(0, 0);
  assert.equal(reader.quizScore.value.correct, 1);
  await reader.load();
  assert.equal(reader.quizScore.value.correct, 1);
  await reader.savePractice(true);
  assert.equal(reader.quizScore.value.answered, 0);
  assert.equal(changed, 2);
});
