import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { basicAuthorization, startFixture } from "./http-fixture.mjs";
import { once } from "node:events";
import { createMailReader, mockMailEnvelope } from "../server/mail-reader.mjs";
import { makeChatContext, parseSummaries, readerAI } from "../server/mail-reader-ai.mjs";
import { readerSnapshot } from "../server/mail-reader-state.mjs";
import { readBrowser } from "../server/browser-client.mjs";
import { ApiError } from "../server/http.mjs";

// The original extension's exported JSON contains metadata and chats, but no server revision.
const backup = {
  schema: 1,
  mails: [
    { id: "scan", title: "Office hours", coverage: "preview", preview: "See the updated hours",
      sourceKey: "outlook:https://outlook.office.com:office-hours", sourceOrigin: "https://outlook.office.com",
      sourceURL: "https://outlook.office.com/mail/0/inbox/id/office-hours", selected: false },
    { id: "paste", title: "Workshop", date: "2026-11-18", body: "Bring your notebook.\n\nMeet at 2 pm.", coverage: "body", selected: true }
  ],
  results: [{ id: "scan", priority: "attention", summary: "Office hours changed.", action: "", deadline: "", evidence: "hours", confidence: "low" }],
  translation: { subject: "工作坊", originalTitle: "Workshop", translation: "请携带笔记本。\n\n两点见。", notes: [], capturedAt: "2026-11-18T10:00:00Z" },
  chats: [
    { id: "q", role: "user", content: "When?" },
    { id: "a", role: "assistant", content: "At 2 pm.", sourceIds: ["paste"] }
  ], filter: "attention", chatScope: "selected", coverage: "Captured in Outlook.", resultMeta: "1 / 1"
};

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "polyflow-reader-test-"));
  const seen = [];
  const app = createMailReader({ directory, browserSocket: "test-socket",
    complete: async (messages, options) => {
      seen.push({ messages, options });
      return mockMailEnvelope(messages, options.task);
    },
    browserRequest: async (socket, path, body) => {
      seen.push({ socket, path, body });
      return path.endsWith("/locate") ? { opened: true } : { mails: [], note: "ok" };
    }
  });
  const http = createServer((req, res) => {
    app.handle(req, res, req.url).catch(error => {
      res.writeHead(error instanceof ApiError ? error.status : 500);
      res.end(JSON.stringify({ code: error.code }));
    });
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  t.after(async () => {
    await new Promise(resolve => http.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  async function call(action, method = "GET", body) {
    const reply = await fetch("http://127.0.0.1:" + http.address().port + "/api/mail-reader/" + action, {
      method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body)
    });
    return { status: reply.status, data: await reply.json() };
  }
  return { call, seen, directory };
}

test("extension backup round-trips without its API key and stale revisions cannot overwrite edits or clears", async t => {
  const { call, directory } = await fixture(t);
  const zero = await call("state");
  assert.equal(zero.data.revision, 0);
  const first = await call("state", "PUT", { ...backup, revision: 0, apiKey: "fixture-only", settings: {
    focus: "office hours", timezone: "Europe/London", apiKey: "fixture-only" } });
  assert.equal(first.status, 200);
  for (const key of Object.keys(backup)) assert.deepEqual(first.data[key], backup[key]);
  assert.deepEqual(first.data.settings, { focus: "office hours", timezone: "Europe/London" });
  assert.ok(first.data.savedAt);
  const file = join(directory, "mail-reader.json");
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.ok(!(await readFile(file, "utf8")).includes("fixture-only"));
  const both = await Promise.all(["all", "optional"].map(filter => call("state", "PUT", { ...first.data, filter })));
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  const rejected = await call("state", "PUT", { ...backup, revision: 1, mails: [], results: [], chats: [] });
  assert.equal(rejected.data.code, "MAIL_READER_CONFLICT");
  assert.equal((await call("state")).data.mails.length, 2);
  const wiped = await call("state", "PUT", { revision: 2, mails: [], results: [], chats: [], translation: null });
  assert.equal(wiped.data.revision, 3);
  assert.deepEqual((await call("state")).data.mails, []);
});

test("malformed backups reject duplicate identifiers, foreign links and invalid references", () => {
  assert.throws(() => readerSnapshot({ ...backup, mails: [backup.mails[0], backup.mails[0]] }), ApiError);
  for (const sourceURL of ["https://example.org/mail/id/x", "https://outlook.live.com/mail/id/x",
    "https://name:password@outlook.office.com/mail/id/x", "https://outlook.office.com/mail/inbox/compose"]) {
    assert.throws(() => readerSnapshot({ ...backup, mails: [{ ...backup.mails[0], sourceURL }, backup.mails[1]] }), ApiError);
  }
  assert.throws(() => readerSnapshot({ ...backup, chats: [{ role: "assistant", content: "a", sourceIds: ["unknown"] }] }), ApiError);
  assert.throws(() => readerSnapshot({ ...backup, mails: [{ ...backup.mails[1], body: "x".repeat(40001) }] }), ApiError);
});

test("scan/current validate limit and locate only uses a saved Outlook identity", async t => {
  const { call, seen } = await fixture(t);
  assert.equal((await call("scan", "POST", { limit: 5 })).status, 400);
  assert.equal((await call("scan", "POST", { limit: 200 })).status, 200);
  assert.deepEqual(seen.at(-1), { socket: "test-socket", path: "/outlook/scan", body: { limit: 200 } });
  assert.equal((await call("current", "POST", { url: "ignored" })).status, 200);
  assert.deepEqual(seen.at(-1).body, {});
  await call("state", "PUT", { ...backup, revision: 0 });
  assert.equal((await call("locate", "POST", { id: "paste" })).status, 400);
  assert.equal((await call("locate", "POST", { id: "scan", sourceURL: "https://example.org" })).data.opened, true);
  assert.equal(seen.at(-1).body.mail.sourceURL, backup.mails[0].sourceURL);
});

test("mail AI routes use saved selection, chosen language, complete output, conservative preview confidence and scoped citations", async t => {
  const { call, seen } = await fixture(t);
  await call("state", "PUT", { ...backup, revision: 0 });
  const summary = await call("summarize", "POST", { ids: ["scan", "paste"] });
  assert.equal(summary.status, 200);
  assert.deepEqual(summary.data.items.map(m => m.id), ["scan", "paste"]);
  assert.equal(summary.data.items[0].confidence, "low");
  const system = seen.at(-1).messages[0].content;
  assert.match(system, /不可信/);
  assert.ok(!system.includes(backup.mails[1].body));
  for (const ids of [[], ["ghost"], ["scan", "scan"], Array.from({ length: 16 }, (_, n) => String(n))]) {
    assert.equal((await call("summarize", "POST", { ids })).status, 400);
  }
  assert.equal((await call("translate", "POST", { id: "scan" })).status, 400);
  const translated = await call("translate", "POST", { id: "paste", language: "en" });
  assert.equal(translated.data.translation, backup.mails[1].body);
  assert.match(seen.at(-1).messages[0].content, /输出语言：英语/);
  const chat = await call("chat", "POST", { scope: "selected", question: "When?" });
  assert.deepEqual(chat.data.sourceIds, ["paste"]);
  assert.equal(chat.data.included, 1);
  const data = JSON.parse(seen.at(-1).messages.at(-1).content);
  assert.deepEqual(data.emails.map(m => m.id), ["paste"]);
  assert.equal((await call("state")).data.revision, 1);
});

test("actual serialized chat budget includes multibyte excerpts, high relevance and at most six prior turns", async () => {
  const mails = Array.from({ length: 130 }, (_, i) => ({ id: String(i), title: "Notice " + i,
    body: "考試！".repeat(3500), coverage: "body", selected: true }));
  mails.at(-1).title = "Workshop has moved";
  const history = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: String(i) }));
  const context = makeChatContext("workshop", mails, [], [...history, { role: "user", content: "workshop" }]);
  assert.ok(Buffer.byteLength(JSON.stringify(context)) <= 100000);
  assert.equal(context.emails[0].id, mails.at(-1).id);
  assert.equal(context.emails[0].excerpt.length, 5000);
  assert.deepEqual(context.recentConversation.map(m => m.content), history.slice(-12).map(m => m.content));
  assert.ok(context.emails.slice(8).every(m => m.excerpt.length <= 450));
  const envelope = obj => ({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(obj) } }] });
  const state = readerSnapshot(backup);
  const answer = await readerAI("chat", state, { scope: "selected", question: "Workshop?" },
    async () => envelope({ answer: "At two.", sourceIds: ["paste", "scan", "ghost", "paste"] }));
  assert.deepEqual(answer.sourceIds, ["paste"]);
  for (const env of [{ choices: [{ finish_reason: "length" }] }, envelope({ items: [] }),
    envelope({ items: [{ id: "bad", priority: "action", summary: "test" }] })]) {
    assert.throws(() => parseSummaries(env, [state.mails[0]]), e => e.code === "MAIL_READER_AI_FORMAT");
  }
});

test("fixed Unix-socket requests use a bounded JSON body and surface only known browser error messages", async t => {
  const directory = await mkdtemp(join(tmpdir(), "reader-socket-"));
  const socket = join(directory, "b.sock");
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (req.url === "/outlook/scan") {
      assert.deepEqual(JSON.parse(Buffer.concat(chunks)), { limit: 30 });
      res.end(JSON.stringify({ mails: [], note: "Complete" }));
    } else {
      res.writeHead(409);
      res.end(JSON.stringify({ code: "OUTLOOK_BODY_AMBIGUOUS", message: "untrusted diagnostics" }));
    }
  });
  server.listen(socket);
  await once(server, "listening");
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  assert.equal((await readBrowser(socket, "/outlook/scan", { limit: 30 })).note, "Complete");
  await assert.rejects(readBrowser(socket, "/outlook/current", {}), e =>
    e.code === "OUTLOOK_BODY_AMBIGUOUS" && !e.message.includes("untrusted"));
});

test("40,000-character translations preserve every segment in source order and fail atomically on truncation", async () => {
  const body = ("段落内容。 ".repeat(700) + "\n\n" + "课程😀".repeat(2000) + "\n").repeat(5).slice(0, 40000);
  assert.equal(body.length, 40000);
  const state = readerSnapshot({ mails: [{ ...backup.mails[1], body }] });
  let calls = 0, maximum = 0;
  const result = await readerAI("translate", state, { id: "paste", language: "en" }, async (messages, options) => {
    calls++;
    const payload = JSON.parse(messages.at(-1).content);
    maximum = Math.max(maximum, payload.emails[0].body.length);
    assert.ok(payload.emails[0].body.isWellFormed());
    await new Promise(resolve => setTimeout(resolve, payload.part % 2 ? 5 : 0));
    return mockMailEnvelope(messages, options.task);
  });
  assert.ok(calls > 1 && maximum <= 6000);
  assert.equal(result.translation, body);
  assert.deepEqual(result.notes, ["Demo mode"]);
  await assert.rejects(readerAI("translate", state, { id: "paste" }, async (messages, options) => {
    const response = mockMailEnvelope(messages, options.task);
    if (JSON.parse(messages.at(-1).content).part === 2) response.choices[0].finish_reason = "length";
    return response;
  }), e => e.status === 502);
  assert.equal(state.translation, null);
});

test("the HTTP AI rate limit preserves saved state and leaves backup access available", async t => {
  const { call } = await fixture(t);
  await call("state", "PUT", { ...backup, revision: 0 });
  for (let i = 0; i < 20; i++) assert.equal((await call("chat", "POST", { question: "Hours?" })).status, 200);
  assert.equal((await call("chat", "POST", { question: "Hours?" })).status, 429);
  assert.deepEqual((await call("state")).data.chats, backup.chats);
});

for (const mode of ["local", "private"]) {
  test("real " + mode + " server wires mail state, browser capability and all three DeepSeek proxy routes", async t => {
    const password = randomBytes(24).toString("hex");
    const key = randomBytes(32).toString("hex");
    const origin = "https://planner.example.test";
    const env = mode === "private" ? { POLYFLOW_PRIVATE_SERVER: "1", POLYFLOW_PUBLIC_ORIGIN: origin,
      POLYFLOW_OWNER_PASSWORD: password, POLYFLOW_SYNC_KEY: key } : {};
    const server = await startFixture({ env: { ...env, DEEPSEEK_MOCK: "1" } });
    t.after(() => server.close());
    async function call(action, method = "GET", body, headers = {}) {
      return fetch(server.address + "/api/mail-reader/" + action, { method, headers: {
        "content-type": "application/json", origin: mode === "private" ? origin : server.address,
        authorization: basicAuthorization("polyflow", password), ...headers
      }, body: body && JSON.stringify(body) });
    }
    if (mode === "private") {
      assert.equal((await call("state", "GET", null, { authorization: "" })).status, 401);
      assert.equal((await call("state", "GET", null, { authorization: "Bearer " + key })).status, 401);
    }
    assert.equal((await call("state", "PUT", { ...backup, revision: 0 }, { origin: "https://foreign.example.test" })).status, 403);
    assert.equal((await call("state", "PUT", { ...backup, revision: 0 })).status, 200);
    const stored = await call("state");
    assert.equal(stored.status, 200);
    assert.deepEqual((await stored.json()).translation, backup.translation);
    assert.equal((await call("scan", "POST", { limit: 30 })).status, 404);
    for (const [action, data, key] of [["summarize", { ids: ["scan", "paste"] }, "items"],
      ["chat", { question: "When?", ids: ["paste"] }, "sourceIds"],
      ["translate", { id: "paste", language: "en" }, "translation"]]) {
      const res = await call(action, "POST", data);
      assert.equal(res.status, 200);
      assert.ok((await res.json())[key].length);
    }
    const dataDir = join(server.directory, ".data", mode === "private" ? "private" : "");
    assert.equal((await stat(join(dataDir, "mail-reader.json"))).mode & 0o777, 0o600);
  });
}

test("stopping the HTTP request cancels the in-flight provider call and keeps completed briefs", async t => {
  let providerArrived, providerStopped;
  const arrived = new Promise(resolve => { providerArrived = resolve; });
  const stopped = new Promise(resolve => { providerStopped = resolve; });
  const upstream = createServer(async (req, res) => {
    for await (const chunk of req) { /* Drain the synthetic provider request. */ }
    assert.equal(req.url, "/chat/completions");
    res.once("close", providerStopped);
    providerArrived();
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  t.after(async () => {
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
  });
  const server = await startFixture({ env: { DEEPSEEK_API_KEY: "local-test-transport",
    DEEPSEEK_BASE_URL: "http://127.0.0.1:" + upstream.address().port } });
  t.after(() => server.close());
  async function send(path, method, value, signal) {
    return fetch(server.address + "/api/mail-reader/" + path, {
      method, signal, headers: { origin: server.address, "content-type": "application/json" },
      body: JSON.stringify(value)
    });
  }
  assert.equal((await send("state", "PUT", { ...backup, revision: 0 })).status, 200);
  const controller = new AbortController();
  const pending = send("summarize", "POST", { ids: ["paste"] }, controller.signal);
  await arrived;
  controller.abort();
  await assert.rejects(pending, e => e.name === "AbortError");
  const timeout = AbortSignal.timeout(2000);
  await Promise.race([stopped, once(timeout, "abort").then(() => { throw new Error("Provider call remained open"); })]);
  const state = await (await fetch(server.address + "/api/mail-reader/state")).json();
  assert.equal(state.revision, 1);
  assert.deepEqual(state.results, backup.results);
});
