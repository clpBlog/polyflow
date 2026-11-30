import assert from "node:assert/strict";
import test from "node:test";
import { blankReader, exportReader, importInbox, mergeMails, originalURL, readBackup, summarizeBatches, taskDate } from "../web/src/mailReader.js";

const original = { title: "Weekly update", sourceKey: "outlook:https://outlook.office.com:1", body: "Complete message", preview: "Partial", coverage: "body" };

test("rescanning preserves captured text, selection and summary references", () => {
  const [initial] = mergeMails([], [original]);
  const merged = mergeMails([{ ...initial, selected: false }], [
    { ...original, body: "", coverage: "preview" }, { ...original, sourceKey: "outlook:https://outlook.office.com:2" }
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, initial.id);
  assert.equal(merged[0].selected, false);
  assert.equal(merged[0].coverage, "body");
  assert.equal(merged[0].body, "Complete message");
  assert.equal(merged[1].selected, true);
});

test("extension v1.1 backup round trip retains history and preferences without importing credentials or revision", () => {
  const mails = mergeMails([], [original]);
  const sourceIds = [mails[0].id];
  const backup = { schema: 1, mails, results: [{ id: mails[0].id, priority: "attention", summary: "A notice." }],
    translation: { subject: "周报", translation: "完整译文", notes: [], originalTitle: original.title },
    chats: [{ role: "assistant", content: "The notice lists the date.", sourceIds }], coverage: "Read one body",
    chatScope: "selected", filter: "attention", resultMeta: "1 result" };
  const old = readBackup(backup);
  assert.deepEqual(exportReader(readBackup(exportReader(old))), { ...backup, settings: blankReader().settings });
  const next = exportReader(readBackup({ ...backup, revision: 500, apiKey: "excluded-example", settings: { timezone: "UTC", focus: "deadlines", apiKey: "excluded-example" } }));
  assert.equal(next.revision, undefined);
  assert.equal(next.apiKey, undefined);
  assert.deepEqual(next.settings, { timezone: "UTC", focus: "deadlines" });
  for (const bad of [{}, { schema: 2, mails }, { mails: [mails[0], mails[0]] }, { mails, chats: {} }]) assert.throws(() => readBackup(bad));
});

test("inbox previews remain previews, and direct links have to identify an Outlook message", () => {
  const safe = "https://outlook.office.com/mail/0/inbox/id/fixture";
  const [a,b,c] = importInbox([
    { id: "a", live: true, subject: "A", original: ["A snippet"], preview: "A snippet", link: safe },
    { id: "b", live: true, body: "Complete original", subject: "B", link: "https://example.com/" },
    { id: "c", subject: "C", original: ["First", "Second"] }
  ]);
  assert.equal(a.coverage, "preview");
  assert.equal(a.body, "");
  assert.equal(originalURL(a), safe);
  assert.equal(b.body, "Complete original");
  assert.equal(b.sourceURL, "");
  assert.equal(c.coverage, "body");
  for (const sourceURL of ["https://mail.example.org/mail/id/a", "https://someone@outlook.office.com/mail/id/a",
    "https://outlook.office.com:8443/mail/id/a", "https://outlook.office.com/mail/inbox", "javascript:void(0)"]) assert.equal(originalURL({ sourceURL }), "");
  assert.equal(originalURL({ sourceURL: safe, sourceOrigin: "https://outlook.live.com" }), "");
});

test("mail deadlines create valid task dates only when a complete date was given", () => {
  for (const val of ["Due 2026-12-03 15:00", "于2026年12月3日", "December 3, 2026", "3 Dec 2026"]) assert.equal(taskDate(val), "2026-12-03");
  for (const val of ["Dec 3", "next Monday", "2026-02-31", "03/04/26", ""]) assert.equal(taskDate(val), "");
});

test("summarization saves each batch before starting another, and stop preserves committed results", async () => {
  const ids = Array.from({ length: 31 }, (_, i) => String(i));
  const controller = new AbortController(), saved = [], sizes = [], progress = [];
  await assert.rejects(summarizeBatches(ids, async batch => {
    sizes.push(batch.length);
    if (sizes.length === 2) controller.abort();
    return { items: batch };
  }, async items => { saved.push(...items); }, controller.signal, (...args) => progress.push(args)), { name: "AbortError" });
  assert.deepEqual(sizes, [15, 15]);
  assert.deepEqual(saved, ids.slice(0, 15));
  assert.deepEqual(progress, [[1, 15, 31], [16, 30, 31]]);
  const all = [];
  await summarizeBatches(ids, async batch => ({ items: batch }), async items => all.push(items.length), new AbortController().signal, () => {});
  assert.deepEqual(all, [15, 15, 1]);
});

test("switching language updates mail source, last sync and combined Canvas notices without hiding date details", async t => {
  const { vueFixture } = await import("./vue-fixture.mjs");
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { documentElement: { dataset: { deployment: "private" } }, createElement() { return {}; } });
  const { load, vue } = await vueFixture(t);
  const { state } = await load("store.js");
  const { setDateLanguage } = await load("utils.js");
  setDateLanguage(() => state.preferences.language);
  const { default: Inbox } = await load("views/InboxView.js");
  const { default: Settings } = await load("views/SettingsView.js");
  const { default: Connections } = await load("components/PrivateConnections.js");
  state.preferences.chineseFirst = true;
  state.preferences.language = "zh";
  state.integration.outlook = { configured: true, source: "browser" };
  const stamp = "2026-12-01T06:00:00Z";
  state.mailSync.lastSync = stamp;
  const inbox = Inbox.setup(), settings = Settings.setup(), connections = Connections.setup();
  assert.match(inbox.lede.value, /上次更新于/);
  const m = { subjectEn: "Original subject", translatedSubject: "译文", subject: "Original subject" };
  assert.equal(inbox.listSubject(m), "译文");
  state.preferences.language = "en";
  await vue.nextTick();
  assert.match(inbox.lede.value, /Server Chrome.*last updated.*14:00/);
  assert.equal(inbox.listSubject(m), "Original subject");
  assert.equal(inbox.ib.showTranslation, false);
  assert.match(settings.lastSuccess(stamp), /Last successful sync.*Dec.*14:00/);
  assert.equal(connections.notice("有 2 门课程的作业列表未能完整读取。 日历活动暂时无法读取。"),
    "Assignment lists were incomplete for 2 courses. Calendar events are temporarily unavailable.");
  state.integration.outlook = { configured: true, source: "bridge", account: { name: "Test account" } };
  assert.match(settings.mailSource.value, /Outlook on the web.*Test account/);
  state.preferences.language = "zh";
  await vue.nextTick();
  assert.equal(inbox.ib.showTranslation, true);
});
