import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { basicAuthorization, startFixture } from "./http-fixture.mjs";
import { once } from "node:events";
import { createMailReader, mockMailEnvelope } from "../server/mail-reader.mjs";
import { makeChatContext, parseSummaries, readerAI } from "../server/mail-reader-ai.mjs";
import { computeNextRunAt, createReaderStore, mergeServerCrawledMails, readerBodyLimit, readerSnapshot } from "../server/mail-reader-state.mjs";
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

async function fixture(t, onBrowser) {
  const directory = await mkdtemp(join(tmpdir(), "polyflow-reader-test-"));
  const seen = [];
  const app = createMailReader({ directory, browserSocket: "test-socket",
    complete: async (messages, options) => {
      seen.push({ messages, options });
      return mockMailEnvelope(messages, options.task);
    },
    browserRequest: async (socket, path, body) => {
      seen.push({ socket, path, body });
      if (onBrowser) return onBrowser(path, body);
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
    app.close();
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

test("brief read state is local, serialized, idempotent and usable with old snapshots", async t => {
  const { call, seen } = await fixture(t);
  const mark = (id, read) => call("read-state", "POST", { id, read });
  assert.equal((await mark("scan", true)).status, 404);
  assert.equal((await call("state")).data.revision, 0);
  const first = (await call("state", "PUT", { ...backup, revision: 0 })).data;
  assert.equal((await call("read-state")).status, 405);
  for (const read of [undefined, null, "false", 0]) assert.equal((await mark("scan", read)).status, 400);
  assert.equal((await mark("", true)).status, 400);
  assert.deepEqual((await mark("scan", false)).data, { id: "scan", read: false, previousRevision: 1, revision: 1 });
  const updates = await Promise.all([mark("scan", true), mark("paste", true), mark("scan", true)]);
  assert.ok(updates.every(r => r.status === 200 && r.data.read === true));
  const revisions = updates.map(r => r.data).filter(x => x.revision !== x.previousRevision);
  assert.deepEqual(revisions.map(r => r.revision).sort(), [2, 3]);
  const marked = (await call("state")).data;
  assert.deepEqual(marked.mails, first.mails.map(m => ({ ...m, briefRead: true })));
  assert.deepEqual(marked.results, first.results);
  assert.deepEqual(marked.chats, first.chats);
  assert.equal((await call("state", "PUT", { ...first, filter: "all" })).status, 409);

  // The old client drops unknown fields on its next successful save.
  const legacy = await call("state", "PUT", { ...first, revision: marked.revision, filter: "optional" });
  assert.deepEqual(legacy.data.mails, marked.mails);
  const unread = await mark("scan", false);
  assert.deepEqual(unread.data, { id: "scan", read: false, previousRevision: 4, revision: 5 });
  const restored = await call("state", "PUT", { ...marked, revision: 5, mails: [
    { ...marked.mails[0], briefRead: true }, { ...marked.mails[1], briefRead: false }
  ] });
  assert.deepEqual(restored.data.mails.map(m => m.briefRead), [true, false]);
  assert.equal((await mark("scan", true)).data.revision, 6);
  const invalid = await call("state", "PUT", { ...restored.data, mails: [{ ...first.mails[0], briefRead: 1 }] });
  assert.equal(invalid.status, 400);
  assert.deepEqual((await call("state")).data, restored.data);
  assert.equal(seen.length, 0);
});

test("manual priority is a local, idempotent single-mail edit that survives legacy saves", async t => {
  const { call, seen, directory } = await fixture(t);
  const mark = (id, marked) => call("priority-state", "POST", { id, marked });
  assert.equal((await mark("scan", true)).status, 404);
  assert.equal((await call("priority-state")).status, 405);
  const { data: first } = await call("state", "PUT", { ...backup, revision: 0 });
  for (const marked of [undefined, "false", null, 1]) assert.equal((await mark("scan", marked)).status, 400);
  for (const id of ["", null, 1, "bad\nkey"]) assert.equal((await mark(id, true)).status, 400);
  assert.equal((await call("priority-state", "POST", { id:"scan", marked:true, flagged:true })).status, 400);
  assert.deepEqual((await mark("scan", false)).data, { id:"scan", marked:false, previousRevision:1, revision:1 });
  const concurrent = await Promise.all([mark("scan", true), mark("scan", true), call("read-state", "POST", {id:"paste", read:true})]);
  assert.ok(concurrent.every(r => r.status === 200));
  const stored = await createReaderStore(directory).get();
  assert.equal(stored.revision, 3);
  assert.deepEqual(stored.mails, [{ ...first.mails[0], manualPriority:true }, { ...first.mails[1], briefRead:true }]);
  assert.deepEqual(stored.results, first.results);
  assert.deepEqual(stored.chats, first.chats);
  assert.deepEqual((await mark("scan", true)).data, {id:"scan", marked:true, previousRevision:3, revision:3});
  assert.equal((await call("state", "PUT", first)).status, 409);
  const legacy = await call("state", "PUT", { ...first, revision:3 });
  assert.deepEqual(legacy.data.mails, stored.mails);
  const restore = await call("state", "PUT", { ...legacy.data, mails:[{...stored.mails[0], manualPriority:false}, stored.mails[1]] });
  assert.equal(restore.data.mails[0].manualPriority, false);
  assert.equal((await call("state", "PUT", { ...restore.data, mails:[{...stored.mails[0], manualPriority:1}] })).status, 400);
  assert.equal((await mark("scan", false)).data.revision, 5);
  assert.equal(seen.length, 0);
});

test("marked mail response exposes only selected headings and verified locator formats", async t => {
  const { call, seen } = await fixture(t);
  assert.deepEqual((await call("marked")).data, { revision:0, mails:[] });
  assert.equal((await call("marked", "POST", {})).status, 405);
  const seed = backup.mails[0];
  const original = seed.sourceOrigin;
  const hash = "capture:" + "a".repeat(64);
  const keys = [hash, "inbox:portal-01", "row:private message body", "body:private message body",
    "inbox:secret\nmessage body", "capture:private_message_body", "outlook:" + original + ":private message body",
    "outlook:https://example.com:1234"];
  const mails = [
    { ...seed, subject:"Verified subject", sender:"Office", date:"2026-12-11", briefRead:true, manualPriority:true,
      sourceURL:seed.sourceURL + "?view=private#extra" },
    ...keys.map((sourceKey, i) => ({ id:"m" + i, title:"Heading", body:"private message body", manualPriority:true, sourceKey })),
    {id:"skip", title:"Other message", manualPriority:false}
  ];
  await call("state", "PUT", {...backup, revision:0, mails, results:[], chats:[]});
  const marked = (await call("marked")).data;
  assert.equal(marked.revision, 1);
  assert.deepEqual(marked.mails.map(m => m.id), mails.slice(0,-1).map(m => m.id));
  assert.deepEqual(marked.mails[0], { id:seed.id, title:"Verified subject", sender:"Office", date:"2026-12-11",
    briefRead:true, sourceKey:seed.sourceKey, sourceURL:seed.sourceURL });
  assert.deepEqual(marked.mails.slice(1).map(m => m.sourceKey), [hash, "inbox:portal-01", ...Array(6).fill(undefined)]);
  assert.deepEqual(marked.mails.at(-1), {id:"m7", title:"Heading", sender:"", date:"", briefRead:false});
  assert.ok(!JSON.stringify(marked).includes("private"));
  assert.equal(seen.length, 0);
});

test("server crawl preserves existing local read and priority marks in replace and merge modes", () => {
  const [original, pasted] = backup.mails;
  const state = readerSnapshot({ mails: [{ ...original, briefRead: true, manualPriority:true }, { ...pasted, briefRead: false, manualPriority:false }] });
  const next = { ...original, body: "Full letter", coverage: "body", briefRead: false, manualPriority:false };
  const other = { title: "New mail", sourceKey: "other", briefRead: true, manualPriority:true, unread: false };
  for (const mode of ["replace", "merge"]) {
    const { snapshot } = mergeServerCrawledMails(state, [next, other], { mode });
    assert.equal(snapshot.mails[0].id, original.id);
    assert.equal(snapshot.mails[0].briefRead, true);
    assert.notEqual(snapshot.mails[1].briefRead, true);
    assert.equal(snapshot.mails[0].manualPriority, true);
    assert.notEqual(snapshot.mails[1].manualPriority, true);
    if (mode === "merge") {
      assert.equal(snapshot.mails[2].briefRead, false);
      assert.equal(snapshot.mails[2].manualPriority, false);
    }
  }
});

test("malformed backups reject duplicate identifiers, foreign links and invalid references", () => {
  assert.throws(() => readerSnapshot({ ...backup, mails: [backup.mails[0], backup.mails[0]] }), ApiError);
  for (const sourceURL of ["https://example.org/mail/id/x", "https://outlook.live.com/mail/id/x",
    "https://name:password@outlook.office.com/mail/id/x", "https://outlook.office.com/mail/inbox/compose"]) {
    assert.throws(() => readerSnapshot({ ...backup, mails: [{ ...backup.mails[0], sourceURL }, backup.mails[1]] }), ApiError);
  }
  assert.throws(() => readerSnapshot({ ...backup, chats: [{ role: "assistant", content: "a", sourceIds: ["unknown"] }] }), ApiError);
  assert.throws(() => readerSnapshot({ ...backup, mails: [{ ...backup.mails[1], body: "x".repeat(readerBodyLimit + 1) }] }), ApiError);
});

test("detail verifies the stored source, upgrades only that row and serves the full cached text offline", async t => {
  let enter, finish;
  const started = new Promise(resolve => { enter = resolve; });
  const release = new Promise(resolve => { finish = resolve; });
  const original = "第一段。\n\n" + "Original, not a preview. ".repeat(2300);
  const { call, seen } = await fixture(t, async (path, { mail }) => {
    assert.equal(path, "/outlook/detail");
    assert.equal(mail.id, "scan");
    assert.equal(mail.sourceURL, backup.mails[0].sourceURL);
    enter(); await release;
    return { mail: { ...mail, title: "Unexpected upstream rename", body: original, coverage: "body" } };
  });
  const { data: first } = await call("state", "PUT", { ...backup, revision: 0 });
  const fromPaste = await call("detail", "POST", { id: "paste" });
  assert.deepEqual(fromPaste.data.mail, backup.mails[1]);
  assert.deepEqual([fromPaste.data.previousRevision, fromPaste.data.revision], [1, 1]);
  assert.equal((await call("detail", "POST", { id: "absent" })).data.code, "MAIL_DETAIL_NOT_FOUND");
  assert.equal(seen.length, 0);

  const read = () => call("detail", "POST", { id: "scan", sourceURL: "https://example.org/wrong", body: "Injected body" });
  const pending = read(); await started;
  const second = read();
  const { data: edited } = await call("state", "PUT", { ...first, resultMeta: "A newer report", mails: first.mails.map(m => ({ ...m, selected: true })) });
  const star = await call("priority-state", "POST", {id:"scan", marked:true});
  finish();
  const [one, two] = await Promise.all([pending, second]);
  assert.equal(one.status, 200);
  assert.equal(one.data.mail.body, original);
  assert.equal(one.data.mail.title, backup.mails[0].title);
  assert.equal(one.data.mail.selected, true);
  assert.equal(one.data.mail.manualPriority, true);
  assert.equal(one.data.mail.bodyComplete, true);
  assert.equal(one.data.previousRevision, star.data.revision);
  assert.equal(one.data.revision, star.data.revision + 1);
  assert.equal(two.data.mail.body, original);
  assert.deepEqual((await call("detail", "POST", { id: "scan" })).data, {
    ...one.data, previousRevision: one.data.revision, cached: true
  });
  assert.equal(seen.length, 1);
  const { data: latest } = await call("state");
  assert.deepEqual(latest.results, edited.results);
  assert.deepEqual(latest.chats, edited.chats);
  assert.deepEqual(latest.translation, edited.translation);
  assert.equal(latest.resultMeta, "A newer report");
  assert.deepEqual(latest.mails.map(m => m.id), ["scan", "paste"]);
});

const archivedSender = "Campus Office";
const archivedSubject = "[Reminder] Workshop times and registration";
const legacyOutlook = {
  id: "kept-local-id", title: "CO · Campus Office · \uE735", sender: "", subject: "",
  preview: [
    "已标记 已固定 " + archivedSender + " " + archivedSubject + " 2026/09/18 A brief announcement.",
    "CO", archivedSender, "\uE735", "\uE77A", "Red category", archivedSubject
  ].join("\n"),
  sourceOrigin: "https://outlook.cloud.microsoft",
  sourceKey: "outlook:https://outlook.cloud.microsoft:fixture-item",
  coverage: "preview", briefRead: true, manualPriority: true, selected: false
};

test("old disk records supply verified headers to detail and keep identity through the next cache write", async t => {
  const { call, directory, seen } = await fixture(t, (path, { mail }) => {
    assert.equal(path, "/outlook/detail");
    assert.deepEqual(mail, {
      id: legacyOutlook.id, title: archivedSubject, subject: archivedSubject, sender: archivedSender,
      preview: legacyOutlook.preview, sourceOrigin: legacyOutlook.sourceOrigin, sourceKey: legacyOutlook.sourceKey
    });
    return { mail: { ...mail, coverage: "body", body: "A full synthetic letter.\n\nWith its second paragraph." } };
  });
  const old = {
    schema: 1, revision: 12, savedAt: "2026-01-02T00:00:00Z", mails: [legacyOutlook],
    results: [{ id: legacyOutlook.id, priority: "attention", summary: "Saved report", confidence: "high" }],
    chats: [{ role: "assistant", content: "Saved reply", sourceIds: [legacyOutlook.id] }]
  };
  const file = join(directory, "mail-reader.json");
  await writeFile(file, JSON.stringify(old));
  const { data: loaded } = await call("state");
  assert.equal(loaded.revision, 12);
  assert.equal(loaded.savedAt, old.savedAt);
  assert.deepEqual(loaded.mails[0], { ...legacyOutlook, title: archivedSubject, subject: archivedSubject, sender: archivedSender });
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), old);
  const first = await call("detail", "POST", { id: legacyOutlook.id });
  assert.equal(first.status, 200);
  assert.equal(first.data.mail.bodyComplete, true);
  assert.deepEqual([first.data.previousRevision, first.data.revision], [12, 13]);
  const again = await call("detail", "POST", { id: legacyOutlook.id });
  assert.deepEqual(again.data.mail, first.data.mail);
  assert.equal(seen.length, 1);
  const stored = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(stored.results, old.results);
  assert.deepEqual(stored.chats, old.chats);
  assert.deepEqual(stored.mails[0], { ...loaded.mails[0], body: first.data.mail.body, coverage: "body", bodyComplete: true });
});

test("old imports and same-item rescans cannot reintroduce a corroborated synthetic Outlook header", async t => {
  const directory = await mkdtemp(join(tmpdir(), "polyflow-legacy-outlook-header-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createReaderStore(directory);
  const seed = await store.put({ revision: 0, mails: [legacyOutlook] });
  const saved = seed.mails[0];
  const stale = { ...legacyOutlook, subject: legacyOutlook.title, preview: "A new one-line preview." };
  for (const mode of ["merge", "replace"]) {
    const { snapshot, addedCount } = mergeServerCrawledMails(seed, [stale], { mode });
    assert.equal(addedCount, 0);
    const [m] = snapshot.mails;
    for (const key of ["id", "title", "subject", "sender", "selected", "briefRead", "manualPriority"]) assert.equal(m[key], saved[key]);
    assert.equal(m.preview, stale.preview);
  }
  const explicit = await store.put({ ...seed, mails: [stale] });
  assert.deepEqual(explicit.mails[0], { ...saved, preview: stale.preview });
  const repeated = await store.put({ ...explicit, mails: [stale] });
  assert.deepEqual(repeated.mails, explicit.mails);
  const swapped = await store.put({ ...repeated, mails: [{ ...stale, sourceKey: stale.sourceKey + "-different" }] });
  assert.equal(swapped.mails[0].title, legacyOutlook.title);
});

test("Outlook header repair needs the visible sender and subject together at the start of the row's accessible label", () => {
  const { title, preview } = legacyOutlook;
  const [label, ...rest] = preview.split("\n");
  const withLabel = first => [first, ...rest].join("\n");
  const row = (overrides) => readerSnapshot({ mails: [{ ...legacyOutlook, ...overrides }] }).mails[0];
  const withoutDate = row({ preview: withLabel("已标记 已固定 " + archivedSender + " " + archivedSubject) });
  assert.equal(withoutDate.title, archivedSubject);
  assert.equal(withoutDate.date, undefined);
  for (const overrides of [
    { preview: withLabel("Another sender and subject. Later in the mail: " + label) },
    { preview: withLabel(label.replace(archivedSender + " ", archivedSender + " wrote about ")) },
    { preview: withLabel(label.replace(archivedSubject, archivedSubject + "X")) },
    { preview: preview.replace("Red category\n" + archivedSubject, "Red category\nUncorroborated title") },
    { sender: "Different known sender" },
    { sourceOrigin: "", sourceKey: "manual" },
    { subject: "Deliberate existing subject" }
  ]) assert.equal(row(overrides).title, title);
  const intentional = row({ title: "Campus · Session notes", subject: "Session notes" });
  assert.equal(intentional.title, "Campus · Session notes");
  assert.equal(intentional.subject, "Session notes");
});

test("verified detail fills only missing subject and sender on historical cards", async t => {
  const recovered = { subject: "Office hours", sender: "Course office" };
  const cases = [
    { stored: {}, incoming: recovered, expected: recovered },
    { stored: { subject: "My subject" }, incoming: recovered, expected: { ...recovered, subject: "My subject" } },
    { stored: { sender: "My sender" }, incoming: recovered, expected: { ...recovered, sender: "My sender" } },
    { stored: {}, incoming: { subject: "x".repeat(4001), sender: "y".repeat(2001) }, expected: {} },
    { stored: {}, incoming: { subject: [], sender: " \t " }, expected: {} }
  ];
  const { call } = await fixture(t, (_path, { mail }) => ({ mail: {
    ...mail, ...cases[Number(mail.id)].incoming, title: "Other title", date: "Other date",
    preview: "Other preview", selected: false, coverage: "body", body: "Verified body"
  } }));
  const mails = cases.map(({ stored }, i) => ({ ...backup.mails[0], selected: true,
    id: String(i), title: "● · Office hours", date: "Dec 10", ...stored }));
  const { data: seed } = await call("state", "PUT", { revision: 0, mails });
  const expected = seed.mails.map((mail, i) => ({ ...mail, ...cases[i].expected,
    coverage: "body", body: "Verified body", bodyComplete: true }));
  for (const mail of expected) {
    const result = await call("detail", "POST", { id: mail.id, sender: "Client-supplied sender" });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.mail, mail);
  }
  assert.deepEqual((await call("state")).data.mails, expected);
});

test("detail does not save a preview, a mismatched message, an oversized body or a deleted row", async t => {
  let response, onRead;
  const { call, seen } = await fixture(t, async (_path, { mail }) => {
    if (onRead) await onRead();
    return { mail: { ...mail, coverage: "body", body: "Full text", ...response } };
  });
  const { data: first } = await call("state", "PUT", { ...backup, revision: 0,
    mails: [...backup.mails, { id: "manual-preview", title: "Imported note", preview: "Only a snippet", coverage: "preview" }] });
  assert.equal((await call("detail", "POST", { id: "manual-preview" })).data.code, "MAIL_DETAIL_SOURCE_UNAVAILABLE");
  assert.equal(seen.length, 0);
  for (const [overrides, code] of [
    [{ id: "paste" }, "OUTLOOK_DETAIL_MISMATCH"],
    [{ sourceKey: "wrong" }, "OUTLOOK_DETAIL_MISMATCH"],
    [{ sourceURL: "" }, "OUTLOOK_DETAIL_MISMATCH"],
    [{ coverage: "preview", body: backup.mails[0].preview }, "OUTLOOK_NO_BODY"],
    [{ body: "   " }, "OUTLOOK_NO_BODY"],
    [{ body: "x".repeat(readerBodyLimit + 1) }, "OUTLOOK_BODY_LIMIT"]
  ]) {
    response = { subject: "Unverified subject", sender: "Unverified sender", ...overrides };
    assert.equal((await call("detail", "POST", { id: "scan" })).data.code, code);
  }
  assert.deepEqual((await call("state")).data, first);
  response = {};
  onRead = () => call("state", "PUT", { revision: first.revision, mails: [] });
  assert.equal((await call("detail", "POST", { id: "scan" })).data.code, "MAIL_DETAIL_NOT_FOUND");
  assert.deepEqual((await call("state")).data.mails, []);
});

test("historical 38k Outlook captures can be completed and an exact-length verified body stays cached", async t => {
  const partial = "😀" + "x".repeat(37999);
  const { call, seen } = await fixture(t, (_path, { mail }) => ({ mail: { ...mail, coverage: "body", body: partial } }));
  const seed = { ...backup.mails[0], coverage: "body", body: partial };
  const { data: first } = await call("state", "PUT", { revision: 0, mails: [seed] });
  assert.equal(first.mails[0].coverage, "preview");
  const { data: read } = await call("detail", "POST", { id: "scan" });
  assert.equal(read.mail.coverage, "body");
  assert.equal(read.mail.bodyComplete, true);
  assert.equal((await call("detail", "POST", { id: "scan" })).data.revision, read.revision);
  assert.equal(seen.length, 1);
  const { snapshot } = mergeServerCrawledMails((await call("state")).data, [{ ...seed, body: "shorter bulk copy" }]);
  assert.equal(snapshot.mails[0].body, partial);
  assert.equal(snapshot.mails[0].bodyComplete, true);
});

test("detail cannot attach an older lookup to a replacement reusing the same library ID", async t => {
  let replace;
  const { call } = await fixture(t, async (_path, { mail }) => {
    await replace();
    return { mail: { ...mail, coverage: "body", body: "This belongs to the removed message." } };
  });
  const first = await call("state", "PUT", { ...backup, revision: 0 });
  replace = () => call("state", "PUT", { ...first.data, mails: [
    { ...first.data.mails[0], title: "Different message", sourceURL: "", sourceKey: "outlook:https://outlook.office.com:other" },
    first.data.mails[1]
  ] });
  assert.equal((await call("detail", "POST", { id: "scan" })).data.code, "MAIL_DETAIL_CHANGED");
  const state = (await call("state")).data;
  assert.equal(state.revision, 2);
  assert.equal(state.mails[0].coverage, "preview");
  assert.equal(state.mails[0].body, undefined);
});

test("a full library can display a long fetched letter without growing past the snapshot limit", async t => {
  const body = "x".repeat(readerBodyLimit);
  const { directory, call } = await fixture(t, (_path, { mail }) => ({ mail: { ...mail, body, coverage: "body" } }));
  const store = createReaderStore(directory);
  const existing = Array.from({ length: 31 }, (_, i) => ({ id: "body-" + i, title: "Stored", body }));
  await store.put({ revision: 0, mails: [backup.mails[0], ...existing] });
  const { data } = await call("detail", "POST", { id: "scan" });
  assert.equal(data.mail.body, body);
  assert.equal(data.cached, false);
  assert.equal(data.revision, 1);
  const latest = await store.get();
  assert.equal(latest.revision, 1);
  assert.equal(latest.mails[0].coverage, "preview");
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

test("server detail runs the Python reader against the private Unix socket with only the saved locator", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pf-mail-"));
  const socket = join(dir, "c.sock");
  const { selected, coverage, ...locator } = backup.mails[0];
  const requests = [];
  let response, status;
  const chrome = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ method: req.method, url: req.url, input: JSON.parse(Buffer.concat(chunks)) });
    res.writeHead(status, { "content-type": "application/json" });
    // The actual Chrome control service uses HTTP/1.1 chunked responses.
    res.write(JSON.stringify(response).slice(0, 25));
    res.end(JSON.stringify(response).slice(25));
  });
  chrome.listen(socket);
  await once(chrome, "listening");
  t.after(async () => { await new Promise(resolve => chrome.close(resolve)); await rm(dir, { recursive: true, force: true }); });
  const server = await startFixture({ env: { POLYFLOW_BROWSER_SOCKET: socket } });
  t.after(() => server.close());
  async function api(path, method, body) {
    const reply = await fetch(server.address + "/api/mail-reader/" + path, { method,
      headers: { origin: server.address, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: reply.status, data: await reply.json() };
  }
  assert.equal((await api("state", "PUT", { ...backup, revision: 0 })).status, 200);
  const read = () => api("detail", "POST", { id: locator.id, sourceURL: "https://wrong.invalid",
    path: "/outlook/scan", sender: "Client input", body: "Not the source" });
  for (const [httpStatus, reply, expected] of [
    [409, { code: "BROWSER_BUSY", message: "private browser text" }, "BROWSER_BUSY"],
    [409, { code: "OUTLOOK_LOGIN_REQUIRED", message: "private browser text" }, "OUTLOOK_LOGIN_REQUIRED"],
    [409, { code: "unknown private browser text" }, "BROWSER_UNAVAILABLE"],
    [200, { mail: { ...locator, id: "wrong", body: "private browser text", coverage: "body" } }, "OUTLOOK_DETAIL_MISMATCH"],
    [200, { mail: { ...locator, coverage: "preview", body: "private browser text" } }, "OUTLOOK_NO_BODY"]
  ]) {
    status = httpStatus;
    response = reply;
    const error = await read();
    assert.equal(error.data.code, expected);
    assert.doesNotMatch(JSON.stringify(error), /private browser text/);
  }
  const original = "题目 <div> &amp; 标记。\r\n\r\n" + "测".repeat(42000) + "\r\n最后一行。";
  status = 200;
  response = { mail: { ...locator, coverage: "body", body: original } };
  const detail = await read();
  assert.equal(detail.status, 200);
  assert.equal(detail.data.mail.body, original.replaceAll("\r\n", "\n"));
  assert.equal(detail.data.mail.bodyComplete, true);
  assert.equal((await read()).data.revision, detail.data.revision);
  assert.equal(requests.length, 6);
  for (const request of requests) assert.deepEqual(request, { method: "POST", url: "/outlook/detail", input: { mail: locator } });
});

test("translation never sends a preview or an unconfirmed legacy fragment to the model", async () => {
  const scanned = backup.mails[0];
  for (const partial of [{ ...scanned, body: "Only the first paragraph" },
    { ...scanned, coverage: "body", body: "x".repeat(38000) }]) {
    const state = readerSnapshot({ mails: [partial] });
    let calls = 0;
    await assert.rejects(readerAI("translate", state, { id: scanned.id }, async () => { calls++; }),
      { code: "INVALID_MAIL_READER_DATA" });
    assert.equal(calls, 0);
  }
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
      assert.equal((await call("detail", "POST", { id: "paste" }, { authorization: "" })).status, 401);
      assert.equal((await call("marked", "GET", null, { authorization: "" })).status, 401);
      assert.equal((await call("priority-state", "POST", { id:"paste", marked:true }, { authorization: "" })).status, 401);
    }
    assert.equal((await call("state", "PUT", { ...backup, revision: 0 }, { origin: "https://foreign.example.test" })).status, 403);
    assert.equal((await call("state", "PUT", { ...backup, revision: 0 })).status, 200);
    const stored = await call("state");
    assert.equal(stored.status, 200);
    assert.deepEqual((await stored.json()).translation, backup.translation);
    assert.equal((await call("priority-state", "POST", { id:"paste", marked:true }, { origin:"https://foreign.example.test" })).status, 403);
    assert.equal((await call("priority-state", "POST", { id:"paste", marked:true })).status, 200);
    const marked = await call("marked");
    assert.deepEqual((await marked.json()).mails.map(m => m.id), ["paste"]);
    const detail = await call("detail", "POST", { id: "paste" });
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).mail.body, backup.mails[1].body);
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

test("daily Python crawl scheduler computes HKT run slots, persists settings and auto-summarizes newly crawled full-body mail", async t => {
  const baseMs = Date.parse("2026-12-10T00:00:00Z"); // 08:00 Asia/Hong_Kong
  const nextMorning = computeNextRunAt(
    { enabled: true, frequency: "daily", dailyTime: "08:30", timezone: "Asia/Hong_Kong" },
    baseMs
  );
  assert.equal(nextMorning, "2026-12-10T00:30:00.000Z");
  const nextTomorrow = computeNextRunAt(
    { enabled: true, frequency: "daily", dailyTime: "08:30", timezone: "Asia/Hong_Kong" },
    Date.parse("2026-12-10T00:30:00Z")
  );
  assert.equal(nextTomorrow, "2026-12-11T00:30:00.000Z");

  const directory = await mkdtemp(join(tmpdir(), "polyflow-reader-sched-"));
  let clockMs = baseMs;
  let crawlCalls = 0;
  let aiSummarizeCalls = 0;

  const reader = createMailReader({
    directory,
    browserSocket: "sched-socket",
    now: () => clockMs,
    schedulerIntervalMs: 0,
    complete: async (messages, options) => {
      if (options.task === "reader-summarize") aiSummarizeCalls++;
      return mockMailEnvelope(messages, options.task);
    },
    browserRequest: async (_socket, path, body) => {
      if (path === "/outlook/crawl") {
        crawlCalls++;
        assert.equal(body.limit, 30);
        return {
          method: "python-owa",
          note: "Python 已从收件箱顶部爬取最新 2 封邮件及完整原文。",
          mails: [
            {
              title: "Office hours",
              subject: "Office hours",
              sender: "Dr Chan <chan@polyu.edu.hk>",
              date: "2026-12-09T09:00:00Z",
              preview: "See the updated hours",
              body: "Updated office hours are Thursday 3-5 pm in PQ812.",
              coverage: "body",
              sourceKey: "outlook:https://outlook.office.com:office-hours",
              sourceOrigin: "https://outlook.office.com",
              sourceURL: "https://outlook.office.com/mail/0/inbox/id/office-hours"
            },
            {
              title: "Final Exam Seat Assignment",
              subject: "Final Exam Seat Assignment",
              sender: "AR <ar@polyu.edu.hk>",
              date: "2026-12-09T11:00:00Z",
              preview: "Check seat",
              body: "Your seat for COMP5434 is Hall B Seat 42.",
              coverage: "body",
              sourceKey: "outlook:https://outlook.office.com:seat-42",
              sourceOrigin: "https://outlook.office.com",
              sourceURL: "https://outlook.office.com/mail/inbox/id/seat-42"
            }
          ]
        };
      }
      return { mails: [], note: "ok" };
    }
  });

  const http = createServer((req, res) => {
    reader.handle(req, res, req.url).catch(error => {
      res.writeHead(error instanceof ApiError ? error.status : 500);
      res.end(JSON.stringify({ code: error.code, message: error.message }));
    });
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  t.after(async () => {
    reader.close();
    await new Promise(resolve => http.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });

  async function call(action, method = "GET", body) {
    const reply = await fetch("http://127.0.0.1:" + http.address().port + "/api/mail-reader/" + action, {
      method,
      headers: { "content-type": "application/json" },
      body: body && JSON.stringify(body)
    });
    return { status: reply.status, data: await reply.json() };
  }

  // Seed existing preview-only mail ("scan") with low-confidence brief.
  await call("state", "PUT", { ...backup, revision: 0 });
  const savedSched = await call("schedule", "PUT", {
    enabled: true,
    frequency: "daily",
    dailyTime: "08:30",
    timezone: "Asia/Hong_Kong",
    limit: 30,
    autoSummarize: true
  });
  assert.equal(savedSched.status, 200);
  assert.equal(savedSched.data.nextRunAt, "2026-12-10T00:30:00.000Z");

  // Before 08:30 HKT, checkSchedule does not fire.
  clockMs = Date.parse("2026-12-10T00:15:00Z");
  await reader.checkSchedule();
  assert.equal(crawlCalls, 0);

  // At 08:30 HKT, checkSchedule runs Python crawl, upgrades preview->body, adds new mail, and generates DeepSeek briefs!
  clockMs = Date.parse("2026-12-10T00:30:05Z");
  await reader.checkSchedule();
  assert.equal(crawlCalls, 1);
  assert.equal(aiSummarizeCalls, 1);

  const afterState = (await call("state")).data;
  assert.equal(afterState.mails.length, 3);
  const upgraded = afterState.mails.find(m => m.id === "scan");
  assert.equal(upgraded.coverage, "body");
  assert.match(upgraded.body, /PQ812/);
  const addedMail = afterState.mails.find(m => m.title === "Final Exam Seat Assignment");
  assert.ok(addedMail);
  assert.equal(addedMail.coverage, "body");
  assert.ok(afterState.results.some(r => r.id === addedMail.id));

  const afterSched = (await call("schedule")).data;
  assert.equal(afterSched.lastStatus, "ok");
  assert.equal(afterSched.nextRunAt, "2026-12-11T00:30:00.000Z");
  assert.match(afterSched.lastMessage, /Python 已爬取 2 封邮件/);
});

test("legacy Outlook body guards agree in the browser and on disk and recover the selected original", async t => {
  const {hasMailBody} = await import("../web/src/mailReader.js");
  const subject = "Tutorial registration and office hours", sender = "Course Office";
  const excerpt = "Please attend the introduction before choosing your tutorial group. Bring your student card and your registration confirmation. Use the form provided after the presentation to choose the session that fits your timetable.";
  const preview = text => [
    "Unread Collapsed " + sender + " " + subject + " Yesterday " + text, "\uE000", sender, subject,
    "周三 12/2", text, "已标记"
  ].join("\n");
  const old = { id:"history", title:"CO · " + sender + " · " + subject, sourceKey:"outlook:https://outlook.office.com:legacy",
    coverage:"body",bodyComplete:true,preview:preview(excerpt),body:"Message from the course office\nView the message in a browser or contact the administrator." };
  const genuine = "See you at noon.";
  const vectors = [
    [old,false], [{...old,bodyComplete:undefined},false],
    [{...old,sourceKey:"",sourceOrigin:"https://outlook.office365.com",subject,preview:excerpt},false],
    [{...old,body:excerpt+"\n\nEnd of the message."},true],
    [{...old,body:"See you at noon.",preview:preview(genuine)},true],
    [{...old,preview:preview(excerpt).replace("周三 12/2","unrelated field")},true],
    [{...old,preview:preview(excerpt).split("\n")[0]},true],
    [{...old,preview:"已标记"},true],
    [{...old,sourceKey:"manual"},true],
    [{...old,body:excerpt.toUpperCase().replaceAll(" ","\n").replaceAll(".","")},true]
  ];
  for(const [mail,expected] of vectors) {
    assert.equal(hasMailBody(mail),expected);
    const normalized=readerSnapshot({mails:[mail]}).mails[0];
    assert.equal(normalized.coverage,expected ? "body" : "preview");
    if(!expected) assert.equal(normalized.bodyComplete,undefined);
  }
  let reads=0;
  const {call,directory}=await fixture(t,(_path,{mail})=>({mail:{...mail,coverage:"body",body:++reads===1 ? old.body : excerpt+"\n\nDetails follow."}}));
  const {writeFile}=await import("node:fs/promises");
  await writeFile(join(directory,"mail-reader.json"),JSON.stringify({revision:7,mails:[old]}));
  const saved=await call("state");
  assert.equal(saved.data.mails[0].coverage,"preview");
  assert.equal(saved.data.mails[0].bodyComplete,undefined);
  const refused=await call("detail","POST",{id:"history"});
  assert.equal(refused.status,422);
  assert.equal(refused.data.code,"OUTLOOK_NO_BODY");
  const recovered=await call("detail","POST",{id:"history"});
  assert.equal(recovered.data.mail.body,excerpt+"\n\nDetails follow.");
  assert.equal(recovered.data.mail.bodyComplete,true);
  assert.equal((await call("detail","POST",{id:"history"})).data.revision,recovered.data.revision);
  assert.equal(reads,2);
});
