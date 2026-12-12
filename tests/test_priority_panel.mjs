import assert from "node:assert/strict";
import test from "node:test";
import { vueFixture } from "./vue-fixture.mjs";

test("personal priority mail only merges into a visible Outlook row with matching source identity", async t => {
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { documentElement:{ dataset:{} }, createElement() { return {}; } });
  const { load, vue } = await vueFixture(t);
  const { default: Inbox } = await load("views/InboxView.js");
  const { importInbox, prioritySourceIndex } = await load("mailReader.js");
  const { state } = await load("store.js");
  const origin = "https://outlook.office.com";
  const common = { title:"Room change", manualPriority:true };
  const saved = [
    { ...common, id:"lib-A", sourceKey:"outlook:" + origin + ":a", briefSummary:"Saved brief" },
    { ...common, id:"lib-B", sourceKey:"outlook:" + origin + ":b" }
  ];
  const props = vue.reactive({ manualMails:saved, readerEntry:row => ({ saved:prioritySourceIndex(saved).find(importInbox([row])[0]) }) });
  const scope = vue.effectScope();
  const inbox = scope.run(() => Inbox.setup(props));
  t.after(() => scope.stop());
  state.inbox.filter = "priority";
  state.mails = [
    { id:"sync-a", subject:common.title, sourceKey:saved[0].sourceKey, flagged:true, unread:false },
    { id:"sync-c", subject:common.title, sourceKey:"outlook:" + origin + ":c", important:true, unread:true }
  ];
  assert.deepEqual([...inbox.markedRows.value], [["sync-a","lib-A"]]);
  assert.deepEqual(inbox.personalOnly.value.map(mail => mail.id), ["lib-B"]);
  assert.equal(inbox.selectedMark.value.briefSummary, "Saved brief");
  inbox.setFilter("unread");
  assert.deepEqual(inbox.list.value.map(mail => mail.id), ["sync-c"]);
  assert.deepEqual(inbox.personalOnly.value.map(mail => mail.id), ["lib-A","lib-B"]);
  assert.equal(inbox.selectedMark.value, undefined);
  state.mails = [];
  assert.equal(inbox.personalOnly.value.length, 2);
  props.manualMails = [saved[1]];
  assert.deepEqual(inbox.personalOnly.value.map(mail => mail.id), ["lib-B"]);
});
