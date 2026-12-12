import assert from "node:assert/strict";
import test from "node:test";
import { vueFixture } from "./vue-fixture.mjs";

const endpoint = "./api/copilot/memory";
const initial = () => ({
  revision: 0, items: [], shareLearning: false,
  learning: [{ id: "file", title: "Lecture", answered: 2, total: 5, wrong: 1, language: "zh", hasNote: true }]
});

async function setup(t, local = false) {
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    documentElement: { dataset: { deployment: local ? "local" : "private" } }, createElement() { return {}; }
  });
  const { vue, load } = await vueFixture(t);
  const { state } = await load("store.js");
  const { default: View } = await load("components/StudyMemory.js");
  const { studyMemory: memory, loadStudyMemory: read } = await load("studyMemory.js");
  const db = initial(), requests = [], emitted = [], hooks = {};
  t.mock.method(globalThis, "fetch", async (url, { method, body }) => {
    const payload = body && JSON.parse(body);
    requests.push({ url, method, payload });
    if (method !== "PUT") return hooks.read ? hooks.read() : Response.json(db);
    if (db.revision !== payload.revision) return Response.json({}, { status: 409 });
    Object.assign(db, payload, { revision: db.revision + 1 });
    if (hooks.interrupted) throw new Error("Lost reply");
    const { learning, ...result } = db;
    return Response.json(result);
  });
  // Exercise setup, mount and the reactive form using the production Vue runtime.
  function mount(draft = "") {
    const renderer = vue.createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
    const app = renderer.createApp({ ...View, render: () => null }, { draft, onSaved: text => emitted.push(text) });
    t.after(() => app.unmount());
    return app.mount({});
  }
  return { state, memory, read, db, requests, emitted, hooks, mount };
}

test("chat draft is private by default and sharing permissions are independent of quiz records", async t => {
  const { state, memory, read, db, requests, emitted, mount } = await setup(t);
  state.preferences.language = "en";
  state.courses = [{ id: 3, name: "Data Mining", code: "DS203" }];
  db.space = "account-one";
  const panel = mount("Short sessions");
  await read();
  assert.deepEqual(requests, [{ url: endpoint + "?lang=en", method: "GET", payload: undefined }]);
  assert.equal(panel.editing.share, false);
  assert.equal(panel.editing.text, "Short sessions");
  assert.equal(panel.courseName("3"), "DS203 · Data Mining");
  assert.match(panel.progress(db.learning[0]), /1 incorrect/);
  Object.assign(panel.editing, { courseId: "3", kind: "preference" });
  await panel.save();
  assert.deepEqual(emitted, ["Short sessions"]);
  assert.equal(db.items[0].courseId, "3");
  assert.equal(db.items[0].share, false);
  assert.equal(requests[1].payload.space, "account-one");
  assert.equal(requests[1].payload.learning, undefined);
  await panel.toggle({ target: { checked: true } }, memory.items[0]);
  assert.equal(db.items[0].share, true);
  assert.equal(db.shareLearning, false);
  await panel.toggle({ target: { checked: true } });
  assert.equal(db.shareLearning, true);
  assert.equal(memory.learning[0].answered, 2);
  panel.edit(memory.items[0]);
  panel.editing.text = "  25 minutes  ";
  await panel.save();
  assert.equal(db.items.length, 1);
  assert.equal(db.items[0].text, "25 minutes");
  const id = db.items[0].id;
  await panel.remove(id);
  assert.equal(db.items.length, 1);
  panel.removing = id;
  await panel.remove(id);
  assert.equal(db.items.length, 0);
});

test("demo read omits file URLs, notes and unrelated workspace fields", async t => {
  const { state, read, requests } = await setup(t, true);
  const material = { id: "m", title: "Handout", course: "Design", courseId: "14" };
  state.materials = [{ ...material, note: "Private", source: "unrelated" }];
  await read();
  assert.deepEqual(requests[0], { url: endpoint + "/read", method: "POST", payload: { language: "zh", materials: [material] } });
});

test("conflict or lost response preserves a draft without silently overwriting or duplicating memories", async t => {
  const { memory, read, db, hooks, mount } = await setup(t);
  const panel = mount();
  await read();
  panel.edit();
  panel.editing.text = "x".repeat(501);
  await panel.save();
  assert.equal(db.items.length, 0);
  panel.editing.text = "My note";
  hooks.interrupted = true;
  await panel.save();
  assert.equal(memory.error, "save");
  assert.equal(memory.items.length, 0);
  hooks.interrupted = false;
  await panel.reload();
  assert.equal(panel.editing, null);
  assert.equal(memory.items.length, 1);
  panel.edit(memory.items[0]);
  panel.editing.text = "My revision";
  db.items[0].text = "Remote revision";
  db.revision++;
  await panel.save();
  assert.equal(memory.error, "conflict");
  assert.equal(panel.blocked, true);
  await panel.reload();
  assert.equal(panel.changed, true);
  assert.equal(panel.editing.text, "My revision");
  assert.equal(panel.current.text, "Remote revision");
  assert.equal(db.items[0].text, "Remote revision");
  panel.finish();
  assert.equal(memory.items[0].text, "Remote revision");
});

test("switching Canvas discards stale responses and permits a new account's lower revision", async t => {
  const { state, memory, read, db, hooks, mount } = await setup(t);
  db.space = "A";
  db.revision = 12;
  const panel = mount();
  await read();
  panel.edit();
  db.space = "B";
  db.revision = 1;
  await read();
  assert.equal(memory.revision, 1);
  assert.equal(panel.editing, null);
  let resolve;
  hooks.read = () => new Promise(done => { resolve = done; });
  const stale = read();
  state.integration.canvas.connectionId = "new";
  assert.equal(memory.revision, -1);
  assert.equal(memory.learning.length, 0);
  hooks.read = null;
  db.space = "C";
  await read();
  resolve(Response.json({ ...initial(), space: "B", revision: 88 }));
  assert.equal(await stale, false);
  assert.equal(memory.space, "C");
  assert.equal(memory.revision, 1);
});

test("a failed sharing change restores the confirmed checkbox and reload reconciles an uncertain write", async t => {
  const { memory, read, hooks, mount } = await setup(t);
  const panel = mount();
  await read();
  hooks.interrupted = true;
  const target = { checked: true };
  await panel.toggle({ target });
  assert.equal(target.checked, false);
  assert.equal(memory.shareLearning, false);
  assert.equal(memory.error, "save");
  await panel.reload();
  assert.equal(memory.shareLearning, true);
  assert.equal(memory.error, "");
});

test("chat recognizes explicit memory commands and retains a response's evidence tag on save", async t => {
  globalThis.document = { createElement: () => ({}) };
  const { load } = await vueFixture(t);
  const { memoryCommand, createConversation } = await load("workspaceCopilot.js");
  assert.equal(memoryCommand("请帮我记住这条，每次复习 25 分钟"), "每次复习 25 分钟");
  assert.equal(memoryCommand("Remember that I study at night"), "I study at night");
  assert.equal(memoryCommand("你记住了哪些学习偏好？"), null);
  let id = 0, db = { revision: 0, scope: "study", messages: [] };
  const asks = [], memoryTag = "a".repeat(43);
  const conversation = createConversation({
    useMemory: () => true, route: () => "home", language: () => "zh", nextId: () => String(++id),
    request: async (path, opts) => {
      if (!opts) return db;
      if (path.endsWith("/ask")) {
        asks.push(opts.body);
        return { answer: "Next step", memoryTag };
      }
      return db = { ...opts.body, revision: db.revision + 1 };
    }
  });
  await conversation.load();
  await conversation.ask("复习什么？");
  assert.equal(asks[0].useMemory, true);
  assert.equal(db.messages[1].memoryTag, memoryTag);
  await conversation.setScope("life");
  await conversation.ask("有哪些重要邮件？");
  assert.notEqual(asks[1].useMemory, true);
});
