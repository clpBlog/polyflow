import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { materialCacheHash, materialQuizStore } from "../server/material-learning.mjs";
import { createWorkspaceCopilot } from "../server/workspace-copilot.mjs";
import { studyMemoryStore } from "../server/study-memory.mjs";

const entry = { id: "goal-1", kind: "goal", text: "Personal target", courseId: "203", share: false };
const initial = { revision: 0, items: [], shareLearning: false };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "polyflow-memory-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const canvas = {
    courses: [{ id: "203", code: "DS203", name: "Mining" }, { id: "301", code: "DS301", name: "Statistics" }],
    materials: [{ id: "m1", title: "Week 8", courseId: "203" }, { id: "m2", title: "Week 6", courseId: "301" }]
  };
  const sent = [];
  const providers = { readSnapshot: async key => key === "canvas" ? canvas : {} };
  const service = createWorkspaceCopilot({
    directory, privateMode: true, getKey: async () => Buffer.alloc(32, 1),
    async complete(messages) {
      sent.push(JSON.parse(messages.at(-1).content));
      const content = JSON.stringify({
        answer: "Answer repeating confidential study details",
        sources: [{ id: "memory:goal-1", kind: "memory" }, { id: "memory:invented", kind: "memory" }],
        suggestedTasks: []
      });
      return { choices: [{ finish_reason: "stop", message: { content } }] };
    }
  });
  // Use the real API handler and context builder without a network listener or any live workspace.
  async function call(route, method = "GET", body) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.method = method;
    req.url = "/api/copilot/" + route;
    const res = new EventEmitter();
    let result;
    res.writeHead = (status, headers) => {
      assert.equal(status, 200);
      assert.equal(headers["cache-control"], "no-store");
    };
    res.end = text => { result = JSON.parse(text); };
    await service.handle(req, res, req.url.split("?")[0], providers);
    return result;
  }
  const ask = changes => call("ask", "POST", { question: "DS203 复习什么？", scope: "study", ...changes });
  const save = changes => call("memory", "PUT", { ...initial, ...changes });
  return { directory, canvas, call, ask, save, sent };
}

test("study memory validates edits, serializes competing saves and rejects a stale write after deletion", async t => {
  const { call, save, directory } = await fixture(t);
  assert.deepEqual(await call("memory"), { ...initial, learning: [] });
  for (const bad of [
    { revision: -1 }, { shareLearning: 1 }, { items: [entry, entry] },
    ...[{ kind: "admin" }, { text: " " }, { text: "长".repeat(501) }, { share: "false" }, { courseId: {} }]
      .map(change => ({ items: [{ ...entry, ...change }] })),
    { items: Array.from({ length: 101 }, (_, i) => ({ ...entry, id: String(i) })) }
  ]) await assert.rejects(save(bad), { status: 400, code: "INVALID_STUDY_MEMORY" });
  const responses = await Promise.allSettled(["a", "b"].map(text =>
    save({ items: [{ ...entry, text, extra: "discard" }], learning: [{ id: "forged" }] })));
  assert.deepEqual(responses.map(r => r.reason?.status || 200).sort(), [200, 409]);
  const first = responses.find(r => r.status === "fulfilled").value;
  assert.equal(first.revision, 1);
  assert.deepEqual(first.items, [{ ...entry, text: first.items[0].text }]);
  assert.equal(first.learning, undefined);
  const edited = await save({ ...first, items: [{ ...entry, text: "  Updated target  ", share: true }] });
  assert.equal(edited.items[0].text, "Updated target");
  assert.deepEqual(await studyMemoryStore(directory, false).read(), edited);
  assert.equal((await stat(join(directory, "study-memory.json"))).mode & 0o777, 0o600);
  const cleared = await save({ revision: edited.revision, items: [] });
  await assert.rejects(save(edited), { status: 409, code: "STUDY_MEMORY_CHANGED" });
  assert.deepEqual(await call("memory"), { ...cleared, learning: [] });
});

test("private learning summaries reject local substitutions and only share matching notes and missed questions on opt-in", async t => {
  const { directory, call, ask, save, sent, canvas } = await fixture(t);
  const note = text => ({ text, updatedAt: "2026-12-01T12:34:00Z" });
  await writeFile(join(directory, "material-notes.json"), JSON.stringify({
    m1: note("Student note on trees"), m2: note("Different course note"), old: note("Deleted material note")
  }));
  const quiz = materialQuizStore(directory, canvas.materials[0], "en");
  const quizState = await quiz.replace([
    { question: "Missed question", options: ["Choice one", "Choice two"], answerIndex: 1, explanation: "Private solution" },
    { question: "Correct question", options: ["One", "Two"], answerIndex: 0 }
  ], "");
  const attempt = await quiz.answer({ quizRevision: quizState.quizRevision, questionIndex: 0, optionIndex: 0 });
  const answered = await quiz.answer({ quizRevision: attempt.quizRevision, questionIndex: 1, optionIndex: 0 });
  const context = { materials: [{ id: "old", title: "Forged material" }], items: [{ ...entry, share: true }], shareLearning: true };
  await assert.rejects(call("memory/read", "POST", context), { status: 405 });
  const summary = await call("memory?lang=en");
  assert.deepEqual(summary.learning.map(row => row.id).sort(), ["m1", "m2"]);
  const file = summary.learning.find(row => row.id === "m1");
  assert.deepEqual([file.hasNote, file.language, file.wrong, file.answered, file.total], [true, "en", 1, 2, 2]);
  assert.doesNotMatch(JSON.stringify(summary), /Student note|Missed question|Private solution|Deleted material/);
  const unshared = await save({ items: [entry] });
  await ask({ context, useMemory: true });
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /Personal target|Student note|Missed question|Forged material/);
  const shared = await save({ ...unshared, shareLearning: true });
  for (const changes of [{}, { useMemory: "true" }, { useMemory: true, scope: "life" },
    { useMemory: true, scope: "all", question: "查一下未读邮件" }]) {
    await ask({ context, ...changes });
    assert.ok(sent.at(-1).records.every(row => !row.learning && row.kind !== "memory"));
  }
  const result = await ask({ useMemory: true, context });
  assert.ok(result.memoryTag);
  const payload = sent.at(-1);
  const learning = payload.records.find(r => r.id === "material:m1").learning;
  assert.deepEqual(learning.wrongQuestions, ["Missed question"]);
  assert.equal(learning.note, "Student note on trees");
  assert.equal(learning.wrong, 1);
  assert.doesNotMatch(JSON.stringify(payload), /Different course|Deleted material|Forged material|Correct question|Private solution|Choice one|Personal target/);
  await quiz.answer({ quizRevision: answered.quizRevision, questionIndex: 0, optionIndex: 1 });
  const retried = await ask({ useMemory: true });
  assert.notEqual(retried.memoryTag, result.memoryTag);
  const corrected = sent.at(-1).records.find(r => r.id === "material:m1").learning;
  assert.equal(corrected.wrong, 0);
  assert.deepEqual(corrected.wrongQuestions, []);
  await save({ ...shared, shareLearning: false });
  assert.equal((await ask({ useMemory: true })).memoryTag, undefined);
});

test("only opted-in memories for the requested course or a global preference reach the model", async t => {
  const { ask, save, canvas, sent } = await fixture(t);
  canvas.courses.push({ id: "2030", code: "DS2030", name: "Robotics" });
  await save({ items: [
    { ...entry, share: true },
    { ...entry, id: "longer", courseId: "2030", text: "Robotics target", share: true },
    { ...entry, id: "inactive", courseId: "999", text: "Archived class", share: true },
    { ...entry, id: "hidden", text: "Never shared" },
    { ...entry, id: "any", kind: "preference", courseId: "", text: "Short sessions", share: true }
  ] });
  const summaries = () => sent.at(-1).records.filter(r => r.kind === "memory").map(r => r.summary).sort();
  await ask();
  assert.deepEqual(summaries(), []);
  await ask({ useMemory: true, question: "复习DS2030的计划" });
  assert.deepEqual(summaries(), ["Robotics target", "Short sessions"]);
  await ask({ useMemory: true, question: "What are my study goals?" });
  assert.deepEqual(summaries(), ["Personal target", "Robotics target", "Short sessions"]);
  await ask({ useMemory: true, question: "复习ds203" });
  assert.deepEqual(summaries(), ["Personal target", "Short sessions"]);
});

test("short Canvas codes match only a unique enrolled section, including mixed letter and number codes", async t => {
  const { ask, save, sent, canvas } = await fixture(t);
  canvas.courses[0].code = "DS203_26271_A";
  canvas.courses[1].code = "AB5T22_26271_A";
  await save({ items: [{ ...entry, share:true }, { ...entry, id:"mixed", courseId:"301", text:"Other goal", share:true }] });
  async function selected(code) {
    await ask({ question:code + "今晚复习什么？", useMemory:true });
    return sent.at(-1).records.filter(r => r.kind === "memory").map(r => r.summary);
  }
  assert.deepEqual(await selected("DS203"), ["Personal target"]);
  assert.deepEqual(await selected("ds 203"), ["Personal target"]);
  assert.deepEqual(await selected("AB5T22"), ["Other goal"]);
  assert.deepEqual(await selected("DS203_26271_B"), []);
  canvas.courses.push({ id:"203b", code:"DS203_26271_B", name:"Mining" });
  assert.deepEqual(await selected("DS203"), []);
  assert.deepEqual(await selected("DS203_26271_A"), ["Personal target"]);
});

test("date followups about email or an unknown course cannot inherit course memories or file extracts", async t => {
  const { call, ask, save, sent, directory, canvas } = await fixture(t);
  await save({ items: [{ ...entry, share:true }] });
  await mkdir(join(directory, "material-cache"));
  for (const m of canvas.materials) {
    m.source = "https://canvas.example.edu/courses/" + m.courseId + "/files/1";
    const name = materialCacheHash(m.id, m.source) + ".json";
    await writeFile(join(directory, "material-cache", name), JSON.stringify({ text:"Extract " + m.id }));
  }
  const scope = "all", content = "DS203 复习什么？";
  const reply = await ask({ question:content, scope, useMemory:true });
  assert.ok(reply.memoryTag);
  assert.match(JSON.stringify(sent.at(-1)), /Extract m1/);
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /Extract m2/);
  await call("state", "PUT", { revision:0, scope, messages:[
    { id:"q", role:"user", scope, content },
    { id:"a", role:"assistant", scope, content:reply.answer, sources:reply.sources, memoryTag:reply.memoryTag }
  ] });
  for (const question of ["明天有哪些未读邮件？", "明天下午复习 DS2030 的哪些课件？"]) {
    await ask({ scope, question, useMemory:true });
    assert.doesNotMatch(JSON.stringify(sent.at(-1)), /Extract m|Personal target|confidential study/);
  }
});

test("a tagged answer stays in the transcript but cannot re-enter chat context after permissions or evidence change", async t => {
  const { call, ask, save, sent } = await fixture(t);
  const current = await save({ items: [{ ...entry, share: true }] });
  const reply = await ask({ useMemory: true });
  assert.match(reply.memoryTag, /^[\w-]{43}$/);
  assert.deepEqual(reply.sources.map(s => s.id), ["memory:goal-1"]);
  assert.doesNotMatch(JSON.stringify(reply.sources), /Personal target/);
  const transcript = await call("state", "PUT", { revision: 0, scope: "study", messages: [
    { id: "q", role: "user", scope: "study", content: "Short question" },
    { id: "a", role: "assistant", scope: "study", content: reply.answer, sources: reply.sources, memoryTag: reply.memoryTag }
  ] });
  assert.equal(transcript.messages[1].memoryTag, reply.memoryTag);
  assert.deepEqual(transcript.messages[1].sources, reply.sources);
  await ask({ useMemory: true });
  assert.ok(sent.at(-1).history.some(m => m.content === reply.answer));
  assert.ok(sent.at(-1).history.every(m => !Object.hasOwn(m, "memoryTag")));
  for (const changes of [{ useMemory: false }, { useMemory: true, question: "DS301 的学习计划" },
    { useMemory: true, scope: "life" }]) {
    const next = await ask(changes);
    assert.equal(next.memoryTag, undefined);
    assert.deepEqual(next.sources, []);
    assert.doesNotMatch(JSON.stringify(sent.at(-1)), /Personal target|confidential study/);
  }
  const revoked = await save({ ...current, items: [entry] });
  assert.equal((await ask({ useMemory: true })).memoryTag, undefined);
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /Personal target|confidential study/);
  const edited = await save({ ...revoked, items: [{ ...entry, share: true, text: "New target" }] });
  assert.notEqual((await ask({ useMemory: true })).memoryTag, reply.memoryTag);
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /Personal target|confidential study/);
  await save({ revision: edited.revision, items: [] });
  await ask({ useMemory: true });
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /target|confidential study/);
  assert.deepEqual(await call("state"), transcript);
});
