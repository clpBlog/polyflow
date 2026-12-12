import assert from "node:assert/strict";
import test from "node:test";
import { applyCrawledMails, blankReader, exportReader, importInbox, isLegacyOutlookTitle, mergeMails, mergePriorityInbox, originalURL, priorityCanRead, prioritySourceIndex, readBackup, readerDetailPreview, repairOutlookHeaders, summarizeBatches, taskDate } from "../web/src/mailReader.js";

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

test("priority imports match source identity or a unique item URL and keep saved bodies and brief marks", () => {
  const origin = "https://outlook.office.com";
  const link = origin + "/mail/0/inbox/id/one";
  const saved = { id:"library-1", sourceKey:"outlook:" + origin + ":one", sourceURL:link,
    title:"Notice", body:"Full saved message", coverage:"body", selected:false, briefRead:true };
  const flagged = { id:"sync-new", subject:"Notice", link:origin + "/mail/deeplink/read/one?view=1", live:true };
  const unrelated = { id:"other", subject:"Notice", live:true, preview:"Only a preview" };
  const first = mergePriorityInbox([saved], [flagged, unrelated, unrelated]);
  assert.equal(first.mails.length, 2);
  assert.deepEqual(first.mails[0], { ...saved, sourceOrigin:origin });
  assert.equal(priorityCanRead(first.mails[1]), false);
  assert.equal(priorityCanRead(first.mails[0]), true);
  assert.equal(mergePriorityInbox(first.mails, [flagged, unrelated]).changed, 0);
  const matchingKey = { ...flagged, id:"another-sync-id", link:"", sourceKey:saved.sourceKey };
  assert.equal(prioritySourceIndex(first.mails).find(importInbox([matchingKey])[0]).id, saved.id);
  assert.equal(prioritySourceIndex([saved, { ...saved, id:"library-2", sourceKey:"another" }])
    .find(importInbox([flagged])[0]), null, "an ambiguous URL must not link to the wrong message");
  const enriched = mergePriorityInbox(first.mails, [{ ...unrelated, body:"New full text" }]);
  assert.equal(enriched.changed, 1);
  assert.equal(enriched.mails[1].id, first.mails[1].id);
  assert.equal(enriched.mails[1].body, "New full text");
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

test("applyCrawledMails upgrades preview-only items with full text, moves crawled 30 to top and auto-selects them", () => {
  const oldPool = Array.from({ length: 157 }, (_, i) => ({
    id: "old-" + i,
    title: "Legacy notice " + i,
    sourceKey: i === 5 ? "outlook:https://outlook.office.com:conv-exam" : "outlook:https://outlook.office.com:old-" + i,
    sourceOrigin: "https://outlook.office.com",
    preview: "One-line preview " + i,
    body: "",
    coverage: "preview",
    selected: false
  }));
  const state = {
    ...blankReader(),
    mails: oldPool,
    results: [
      { id: "old-5", priority: "action", summary: "Exam notice", action: "Read rules", deadline: "", evidence: "", confidence: "low" },
      { id: "old-100", priority: "optional", summary: "Old promo", action: "", deadline: "", evidence: "", confidence: "low" }
    ],
    chats: [{ id: "c1", role: "assistant", content: "Check exam", sourceIds: ["old-5", "old-100"] }]
  };

  const incoming30 = Array.from({ length: 30 }, (_, i) => (
    i === 0
      ? {
          title: "AR Notice: Semester One Examinations",
          sourceKey: "outlook:https://outlook.office.com:item-exam",
          conversationKey: "outlook:https://outlook.office.com:conv-exam",
          sourceOrigin: "https://outlook.office.com",
          sourceURL: "https://outlook.office.com/mail/inbox/id/item-exam",
          preview: "One-line preview 5",
          body: "Full examination rules and seating plan.",
          coverage: "body"
        }
      : {
          title: "Fresh mail " + i,
          sourceKey: "outlook:https://outlook.office.com:new-" + i,
          sourceOrigin: "https://outlook.office.com",
          preview: "Fresh preview " + i,
          body: "Full text of fresh mail " + i,
          coverage: "body"
        }
  ));

  const merged = applyCrawledMails(state, incoming30, { mode: "merge", selectIncoming: true });
  assert.equal(merged.totalCrawled, 30);
  assert.equal(merged.bodyCount, 30);
  assert.equal(merged.upgradedBodyCount, 1);
  assert.equal(merged.addedCount, 29);
  assert.equal(merged.nextState.mails.length, 157 + 29);
  // Newly crawled 30 are at the very top and are the ONLY selected items (30 selected instead of 0/157!).
  const selected = merged.nextState.mails.filter(m => m.selected);
  assert.equal(selected.length, 30);
  assert.equal(merged.nextState.mails[0].id, "old-5");
  assert.equal(merged.nextState.mails[0].coverage, "body");
  assert.equal(merged.nextState.mails[0].body, "Full examination rules and seating plan.");

  const replaced = applyCrawledMails(state, incoming30, { mode: "replace", selectIncoming: true });
  assert.equal(replaced.nextState.mails.length, 30);
  assert.equal(replaced.nextState.mails.filter(m => m.selected).length, 30);
  assert.deepEqual(replaced.nextState.results.map(r => r.id), ["old-5"]);
  assert.deepEqual(replaced.nextState.chats[0].sourceIds, ["old-5"]);
});

test("reader links retain the exact ID and old translations only link unique subjects", async () => {
  const { readerMailHref, translationSource } = await import("../web/src/mailReader.js");
  const id = "outlook:id/?x=a+b & 第三封", mails = [{id,title:"Exam"}, {id:"two",title:"Exam"}];
  const hash = readerMailHref(id);
  assert.equal(hash.split("?")[0], "#mail-reader");
  assert.equal(new URLSearchParams(hash.slice(hash.indexOf("?")+1)).get("mail"), id);
  assert.equal(translationSource({id},mails), mails[0]);
  assert.equal(translationSource({originalTitle:"Exam"},mails), null);
  assert.equal(translationSource({originalTitle:"Exam"},mails.slice(1)), mails[1]);
});

test("a preview rescan cannot replace a verified body or promote partial text", async () => {
  const { hasMailBody } = await import("../web/src/mailReader.js");
  const full = { ...original, id:"one", bodyComplete:true };
  const partial = { ...original, body:"truncated", coverage:"preview" };
  for (const merge of [
    (old, next) => mergeMails(old,[next])[0],
    (old, next) => applyCrawledMails({mails:old},[next]).nextState.mails[0]
  ]) {
    assert.equal(hasMailBody(merge([],partial)), false);
    for (const scan of [partial, {...partial,coverage:"body"}]) {
      const kept = merge([full],scan);
      assert.equal(kept.bodyComplete,true);
      assert.equal(kept.body,full.body);
      assert.equal(hasMailBody(kept),true);
    }
  }
});

async function readerFixture(t, mails, respond, action = "detail", mounted = false) {
  const { vueFixture } = await import("./vue-fixture.mjs");
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { documentElement:{dataset:{deployment:"private"}}, createElement:() => ({}) });
  const { load,vue } = await vueFixture(t);
  const { state, workspacePriorityMails } = await load("store.js");
  const { default:Reader } = await load("views/MailReaderView.js");
  const calls = [];
  let snapshot = { ...blankReader(), revision:5, mails };
  t.mock.method(globalThis,"fetch",async (url,options) => {
    if (url === "/api/mail-reader/state") return Response.json(snapshot);
    if (url === "/api/mail-reader/schedule") return Response.json({});
    const route = url.slice("/api/mail-reader/".length);
    assert.ok(url.startsWith("/api/mail-reader/") && [action].flat().includes(route),"unexpected request: " + url);
    assert.equal(options.method,"POST");
    const input = JSON.parse(options.body);
    calls.push(input.id);
    return respond(input.id,input,route);
  });
  let view, unmount;
  if (mounted) {
    const renderer = vue.createRenderer({createComment:() => ({}), insert(){}, remove(){}, parentNode:() => null, nextSibling:() => null});
    const app = renderer.createApp({setup(){ view=Reader.setup(); return () => null; }});
    app.mount({});
    unmount = () => app.unmount();
  } else {
    const scope = vue.effectScope();
    view = scope.run(() => Reader.setup());
    t.after(() => scope.stop());
  }
  const settle = async () => { await vue.nextTick(); await new Promise(resolve => setImmediate(resolve)); await vue.nextTick(); };
  const select = async id => { state.routeParams = id ? {mail:id} : {}; await settle(); };
  return { view, state, calls, settle, select, unmount, workspacePriorityMails, updateLibrary(next){snapshot = next;} };
}

test("opening a priority mail saves once, chooses its stored detail ID and leaves unrelated priority rows out", async t => {
  const origin = "https://outlook.office.com";
  const a = { id:"priority-a", subject:"Same subject", body:"Cached body", live:true };
  const b = { id:"priority-b", subject:"Same subject", sourceKey:"outlook:" + origin + ":other", live:true };
  const plain = { id:"plain", subject:"No source", preview:"Snippet", live:true };
  const {view,state,settle} = await readerFixture(t,[],() => assert.fail("unexpected detail read"));
  let snapshot = {...blankReader(),mails:[],revision:5}, writes = 0;
  globalThis.window.location = { hash:"#mail-reader?tab=priority" };
  state.mails = [a,b,plain];
  state.route = "mail-reader";
  state.routeParams = {tab:"priority"};
  state.inbox.selected = a.id;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "/api/mail-reader/schedule") return Response.json({});
    assert.equal(url, "/api/mail-reader/state", "no Outlook or AI work is needed");
    if (options.method === "PUT") {
      writes++;
      snapshot = {...JSON.parse(options.body),revision:snapshot.revision+1};
    }
    return Response.json(snapshot);
  });
  await view.load();
  assert.equal(view.priorityTab.value, true);
  assert.equal(view.priorityEntry(a).ready, false);
  await view.importFlagged([a], {currentTarget:{}});
  const id = snapshot.mails[0].id;
  assert.equal(writes, 1);
  assert.equal(view.priorityEntry(a).ready, true);
  assert.equal(window.location.hash, "#mail-reader?mail=" + id);
  state.routeParams = {mail:id,tab:"priority"};
  await settle();
  assert.equal(view.priorityTab.value, false, "detail wins if both keys are present");
  assert.equal(view.detailMail.value.body, "Cached body");
  assert.equal(view.detailBackHref.value, "#mail-reader?tab=priority");
  state.routeParams = {tab:"priority"};
  window.scrollTo = () => {};
  await settle();
  await view.importFlagged([a]);
  assert.equal(writes, 1, "reopening an existing record requires no write");
  window.location.hash = "#mail-reader?tab=priority";
  await view.importFlagged([plain], {currentTarget:{}});
  assert.equal(window.location.hash, "#mail-reader?tab=priority", "preview-only import stays in the workspace");
  assert.equal(snapshot.mails.length, 2);
  assert.equal(view.priorityEntry(b).saved, null);
  assert.equal(view.priorityEntry(plain).readable, false);
});

test("a deep link waits for the cached library; out-of-order reads preserve the active message and revisions", async t => {
  const rows = ["a","b","c"].map(id => ({ id,title:id,body:id==="a"?"Saved body":"",coverage:id==="a"?"body":"preview",selected:id==="a" }));
  const waiting = new Map();
  const {view,calls,select,settle,updateLibrary} = await readerFixture(t,rows,id => new Promise(resolve => waiting.set(id,resolve)));
  await select("a");
  assert.equal(view.detailLoading.value,true);
  assert.deepEqual(calls,[]);
  await view.load();
  await settle();
  assert.equal(view.detailMail.value.body,"Saved body");
  assert.deepEqual(calls,[]);
  await select("b");
  await select("c");
  assert.deepEqual(calls,["b","c"]);
  const b = {...rows[1],body:"Full B",coverage:"body"}, c = {...rows[2],body:"Full C",coverage:"body"};
  // A concurrent state update also changed a selection; reconciling the library
  // must retain that change when the response revision cannot be merged locally.
  updateLibrary({...blankReader(),revision:8,mails:[{...rows[0],selected:false},b,c]});
  waiting.get("c")(Response.json({mail:c,previousRevision:7,revision:8,cached:true}));
  await settle();
  waiting.get("b")(Response.json({mail:b,previousRevision:5,revision:6,cached:true}));
  await settle();
  assert.equal(view.detailMail.value.id,"c");
  assert.equal(view.revision.value,8);
  assert.equal(view.data.value.mails[0].selected,false);
  await select("b");
  assert.equal(view.detailMail.value.body,"Full B");
  assert.deepEqual(calls,["b","c"]);
});

test("a mismatched response offers retry, and a storage-limit read leaves the saved preview untouched", async t => {
  const preview = { id:"b",title:"Meeting",sourceKey:"outlook:https://outlook.office.com:selected",coverage:"preview",body:"Old partial body",preview:"Room change",selected:true };
  let attempts = 0;
  const {view,state,calls,select,settle} = await readerFixture(t,[preview],() => Response.json({
    mail:{...preview,id:++attempts === 1 ? "wrong" : "b",sourceKey:attempts === 2 ? "outlook:https://outlook.office.com:other":preview.sourceKey,body:"Complete message, room 104.",coverage:"body"},
    previousRevision:5,revision:5,cached:false
  }));
  await view.load();
  await select("b");
  assert.ok(view.detailError.value);
  state.preferences.language = "en";
  await settle();
  assert.match(view.detailIssue.value,/source|full/i);
  assert.equal(view.data.value.mails[0].coverage,"preview");
  await view.loadDetail();
  await settle();
  assert.equal(view.detailError.value,"OUTLOOK_DETAIL_MISMATCH");
  assert.equal(view.detailMail.value.coverage,"preview");
  await view.loadDetail();await settle();
  assert.deepEqual(calls,["b","b","b"]);
  assert.equal(view.detailMail.value.body,"Complete message, room 104.");
  assert.equal(view.detailMail.value.temporarilyRead,true);
  assert.equal(view.detailError.value,null);
  assert.equal(view.data.value.mails[0].body,"Old partial body");
  assert.equal(view.revision.value,5);
});

test("legacy Outlook accessibility titles and detail previews are repaired only with corroborated headers", () => {
  const sender = "CPEO Notice", subject = "[Reminder] Testing lecture on 18 Sep", excerpt = "Bring your student card.";
  const preview = ["已标记 已固定 " + sender + " " + subject + " 2026/9/17 " + excerpt + " 未选择任何对话",
    "CN", sender, "\ue123", "\ue125", "Blue category", subject].join("\n");
  const old = {id:"saved", sourceKey:"outlook:https://outlook.office.com:old", title:"CN · CPEO Notice · \ue123", preview, manualPriority:true, briefRead:true};
  assert.equal(isLegacyOutlookTitle(old.title,preview),true);
  const repaired = repairOutlookHeaders({...old,subject:old.title});
  assert.deepEqual(repaired,{...old,sender,title:subject,subject});
  assert.equal(readerDetailPreview(repaired),excerpt);
  assert.equal(repaired.preview,preview);
  assert.equal(readBackup({mails:[old]}).mails[0].title,subject);
  for (const unrelated of [{...old, sourceKey:"paste:local"},{...old, sender:"Other Sender"},{...old,subject:"Original genuine subject"},
    {...old,title:"A valid · author · supplied subject"}, {...old,preview:"Someone relayed: " + preview},
    {...old,preview:preview.replace("Notice " + subject,"Notice Later someone quoted " + subject)}]) {
    assert.equal(repairOutlookHeaders(unrelated),unrelated);
  }
  const noDate = {...old,preview:preview.replace("2026/9/17 ","")};
  assert.equal(repairOutlookHeaders(noDate).title,subject);
  assert.equal(readerDetailPreview(noDate),"");
  assert.equal(readerDetailPreview({preview:"An ordinary preview."}),"An ordinary preview.");
});

test("a matched priority row repairs the same stored record before opening its detail", async t => {
  const sender="CPEO Notice", title="CN · CPEO Notice · 图标", subject="[Reminder] Synthetic notice on 18 Sep";
  const saved={id:"saved / CN",sourceKey:"outlook:https://outlook.office.com:cn",title,subject,preview:"Short original preview",manualPriority:true,briefRead:true,selected:false};
  const broken={...saved,subject:title}, other={...saved,id:"another",sourceKey:"outlook:https://outlook.office.com:two",title:"A valid original subject"};
  const row={id:"priority-202",subject,sender,sourceKey:saved.sourceKey,sourceOrigin:"https://outlook.office.com",live:true};
  const {view,state}=await readerFixture(t,[broken,other],()=>assert.fail());
  globalThis.window.location={hash:"#mail-reader?tab=priority"};
  state.route="mail-reader";state.routeParams={tab:"priority"};state.inbox.selected=row.id;
  let store={...blankReader(),revision:5,mails:[broken,other]}, writes=0;
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if(url.endsWith("/schedule"))return Response.json({});
    assert.equal(url,"/api/mail-reader/state");
    if(options.method==="PUT") {store={...JSON.parse(options.body),revision:6};writes++;}
    return Response.json(store);
  });
  await view.load();
  assert.equal(view.priorityEntry(row).repair,true);assert.equal(view.priorityEntry(row).ready,false);
  await view.importFlagged([row],{currentTarget:{}});
  assert.equal(writes,1);assert.equal(new URLSearchParams(window.location.hash.split("?")[1]).get("mail"),saved.id);
  assert.equal(store.mails[0].subject,subject);assert.equal(store.mails[0].title,subject);assert.equal(store.mails[0].sender,sender);
  assert.ok(store.mails[0].manualPriority && store.mails[0].briefRead && !store.mails[0].selected);
  assert.deepEqual(store.mails[1],other);
  for (const bad of [{...row,sender:"Wrong"}, {...row,sourceKey:other.sourceKey}]) {
    assert.equal(mergePriorityInbox([broken,other],[bad]).mails[0].title,title);
  }
});

test("detail explains lookup and browser failures and retries the same saved record", async t => {
  const mail = { id:"saved/one", title:"Reminder", preview:"Course notice", coverage:"preview", selected:true };
  const failures = [
    ["OUTLOOK_SEARCH_EMPTY",/未能唯一定位/], ["OUTLOOK_LOADING",/仍在切换/],
    ["OUTLOOK_BODY_AMBIGUOUS",/多个匹配/], ["OUTLOOK_BUSY",/正在读取其他/], ["OUTLOOK_DETAIL_MISSING",/阅读窗/]
  ];
  let attempts = 0;
  const {view,calls,select,settle} = await readerFixture(t,[mail],() => {
    const code = failures[attempts++]?.[0];
    return code ? Response.json({code},{status:409}) :
      Response.json({mail:{...mail,coverage:"body",body:"Verified text"},cached:true,previousRevision:5,revision:6});
  });
  await view.load();await select(mail.id);
  for (const [code,expected] of failures) {
    assert.equal(view.detailError.value,code);
    assert.match(view.detailIssue.value,expected);
    assert.equal(view.detailMail.value.preview,mail.preview);
    await view.loadDetail();await settle();
  }
  assert.equal(view.detailMail.value.body,"Verified text");
  assert.deepEqual(calls,Array(failures.length+1).fill(mail.id));
});

test("a busy shared browser retries within a limit, cancels on exit, and stops immediately on identity errors", async t => {
  const rows=["a","b","c"].map(id=>({id,title:id,coverage:"preview",preview:"Preview"}));
  const attempts=new Map();
  const {view,calls,select,settle}=await readerFixture(t,rows,id=>{
    attempts.set(id,(attempts.get(id)||0)+1);
    const code=id==="a"&&attempts.get(id)>1 ? "OUTLOOK_DETAIL_MISSING":"BROWSER_BUSY";
    return Response.json({code},{status:409});
  });
  await view.load();
  t.mock.timers.enable({apis:["setTimeout"]});
  await select("a");assert.equal(view.detailWait.value,"a");assert.equal(view.detailError.value,null);
  t.mock.timers.tick(2000);await settle();assert.equal(view.detailError.value,"OUTLOOK_DETAIL_MISSING");
  t.mock.timers.tick(100000);await settle();assert.equal(attempts.get("a"),2);
  await select("b");assert.equal(view.detailWait.value,"b");await select("");
  t.mock.timers.tick(100000);await settle();assert.equal(attempts.get("b"),1);
  await select("c");
  for(let i=0;i<6;i++){t.mock.timers.tick(100000);await settle();}
  assert.equal(attempts.get("c"),6);assert.equal(view.detailError.value,"BROWSER_BUSY");assert.equal(view.detailWait.value,"");
  assert.equal(calls.length,9);
});

test("brief read marks survive backup, import, current-body fetch and repeated crawls without importing Outlook's unread flag", () => {
  const a = {id:"old",title:"One",sourceKey:"outlook:one",briefRead:true,selected:false};
  const b = {id:"other",title:"Two",sourceKey:"outlook:two",briefRead:true,selected:true};
  const fresh = {title:"New",sourceKey:"outlook:new",unread:false};
  const again = {...a,briefRead:false,body:"new content"};
  const legacy = {...blankReader(),mails:[{id:"legacy",title:"No mark in v1",unread:false}]};
  assert.equal(readBackup(legacy).mails[0].briefRead,false);
  assert.deepEqual(exportReader(legacy).mails.map(m=>m.briefRead),[false]);
  assert.throws(()=>readBackup({...legacy,mails:[{...a,briefRead:"true"}]}),/INVALID_BACKUP/);
  assert.equal(mergeMails([a],[again])[0].briefRead,true);
  assert.equal(mergeMails([],importInbox([{id:"one",unread:false,subject:"Unread here"}]))[0].briefRead,false);
  for(const mode of ["replace","merge"]) {
    const merged=applyCrawledMails({...blankReader(),mails:[a,b]},[again,fresh],{mode}).nextState;
    const rows=readBackup(exportReader(merged)).mails;
    assert.deepEqual(rows.map(m=>m.briefRead),mode === "merge" ? [true,false,true] : [true,false]);
  }
});

test("manual priority survives backup, body upgrades and matching recrawls independently of Outlook flags and AI priorities", () => {
  const saved = {id:"one", sourceKey:"outlook:first", title:"Assignment", manualPriority:true, briefRead:true, coverage:"preview"};
  const other = {id:"two", sourceKey:"outlook:second", title:"Also important to Outlook", flagged:true, important:true};
  const data = {...blankReader(), mails:[saved,other], results:[{id:"one",priority:"optional",summary:"Already read"}]};
  const restored = readBackup(exportReader(data));
  assert.deepEqual(restored.mails.map(m=>m.manualPriority),[true,false]);
  assert.equal(restored.mails[0].briefRead,true);
  assert.equal(restored.results[0].priority,"optional");
  assert.throws(()=>readBackup({...data,mails:[{...saved,manualPriority:"true"}]}),/INVALID_BACKUP/);
  const fresh = {...saved,manualPriority:false,briefRead:false,body:"New body"};
  assert.equal(mergeMails(data.mails,[fresh])[0].manualPriority,true);
  const inbox = mergePriorityInbox(data.mails,[{id:"new",subject:"Assignment",sourceKey:saved.sourceKey,body:"Full original"}]);
  assert.equal(inbox.mails[0].manualPriority,true);
  for (const mode of ["replace","merge"]) {
    const next = applyCrawledMails(data,[fresh,{sourceKey:"new",title:"Important",manualPriority:true,flagged:true}],{mode}).nextState;
    assert.deepEqual(next.mails.map(m=>m.manualPriority === true),mode==="replace"?[true,false]:[true,false,false]);
  }
  const duplicates=[saved,{...saved,id:"sibling",manualPriority:false}];
  assert.equal(prioritySourceIndex(duplicates).find(saved),null);
  assert.equal(mergePriorityInbox(duplicates,[{id:"x",subject:"Assignment",sourceKey:saved.sourceKey}]).mails.length,2);
});

test("priority and read toggles on the same message reconcile out-of-order acknowledgements, and failed removal stays actionable", async t => {
  const mails=[{id:"a",title:"Assignment"},{id:"b",title:"Tutorial",manualPriority:true}];
  const results=[{id:"a",priority:"optional",summary:"Saved summary"}];
  const pending=new Map();
  const {view,calls,settle,updateLibrary}=await readerFixture(t,mails,(id,input,route)=>new Promise(resolve=>pending.set(route,{input,resolve})),["read-state","priority-state"]);
  updateLibrary({...blankReader(),mails,results,revision:5});
  await view.load();
  assert.deepEqual(view.manualMails.value.map(m=>m.id),["b"]);
  await view.toggleManualPriority("missing");
  assert.deepEqual(calls,[]);
  const priority=view.toggleManualPriority("a");
  await view.toggleManualPriority("a");
  const read=view.toggleBriefRead("a");
  assert.deepEqual(calls,["a","a"]);
  assert.deepEqual(pending.get("priority-state").input,{id:"a",marked:true});
  assert.deepEqual(pending.get("read-state").input,{id:"a",read:true});
  assert.equal(view.manualMarkState("b").disabled,false,"other rows remain interactive");
  assert.deepEqual(view.manualMarkState("a"),{marked:true,pending:true,error:false,disabled:true});
  updateLibrary({...blankReader(),mails:[{...mails[0],manualPriority:true,briefRead:true,selected:false},mails[1]],results,revision:8});
  pending.get("read-state").resolve(Response.json({id:"a",read:true,previousRevision:7,revision:8}));
  await read;
  pending.get("priority-state").resolve(Response.json({id:"a",marked:true,previousRevision:5,revision:6}));
  await priority;
  await settle();
  assert.equal(view.revision.value,8);
  assert.equal(view.byId.value.get("a").selected,false);
  assert.equal(view.isBriefRead("a"),true);
  assert.equal(view.manualMails.value[0].briefSummary,"Saved summary");
  const remove=view.toggleManualPriority("a");
  assert.deepEqual(view.manualMails.value.map(m=>m.id),["a","b"],"the pending undo must keep its button and error slot mounted");
  pending.get("priority-state").resolve(Response.json({code:"WRITE_FAILED"},{status:500}));
  await remove;
  assert.deepEqual(view.manualMarkState("a"),{marked:true,pending:false,error:true,disabled:false});
  const retry=view.toggleManualPriority("a");
  assert.deepEqual(pending.get("priority-state").input,{id:"a",marked:false});
  pending.get("priority-state").resolve(Response.json({id:"a",marked:false,previousRevision:8,revision:9}));
  await retry;
  assert.deepEqual(view.manualMails.value.map(m=>m.id),["b"]);
  assert.equal(view.isBriefRead("a"),true);
  assert.equal(view.briefs.value[0].priority,"optional");
});

test("a saved mark acknowledged after leaving the reader updates the home summary without reopening the library",async t => {
  let complete;
  const {view,settle,unmount,calls,workspacePriorityMails}=await readerFixture(t,[{id:"one",title:"Course work"}],
    () => new Promise(resolve => {complete=resolve;}),"priority-state",true);
  await settle();
  assert.equal(view.revision.value,5);
  const request=view.toggleManualPriority("one");
  unmount();
  complete(Response.json({id:"one",marked:true,previousRevision:5,revision:6}));
  await request;
  assert.deepEqual(calls,["one"]);
  assert.deepEqual(workspacePriorityMails.value.map(m=>m.readerId),["one"]);
});

test("brief read toggles are reversible, deduplicated per message and leave the reading list intact", async t => {
  const mails=[{id:"a",title:"A",selected:true},{id:"b",title:"B",selected:false}];
  const results=[{id:"a",priority:"action",summary:"Essay"},{id:"b",priority:"attention",summary:"Books"}];
  const pending=new Map();
  const {view,calls,updateLibrary,settle}=await readerFixture(t,mails,(id,input)=>
    new Promise(resolve=>pending.set(id,{input,resolve})),"read-state");
  updateLibrary({...blankReader(),revision:5,mails,results});
  await view.load();
  const first=view.toggleBriefRead("a");
  await view.toggleBriefRead("a");
  const second=view.toggleBriefRead("b");
  assert.deepEqual(calls,["a","b"]);
  assert.deepEqual(pending.get("a").input,{id:"a",read:true});
  assert.equal(view.isBriefRead("a"),true);
  // The later revision arrives first. Reconciliation must keep the concurrent
  // device's new selection and both marks instead of rewriting a stale library.
  updateLibrary({...blankReader(),revision:8,results,mails:mails.map(m=>({...m,briefRead:true,selected:false}))});
  pending.get("b").resolve(Response.json({id:"b",read:true,previousRevision:7,revision:8}));
  await second;
  pending.get("a").resolve(Response.json({id:"a",read:true,previousRevision:5,revision:6}));
  await first; await settle();
  assert.equal(view.revision.value,8);
  assert.equal(view.byId.value.get("a").selected,false);
  assert.deepEqual(view.briefs.value.map(r=>r.id),["a","b"]);
  assert.deepEqual(view.counts.value,{all:2,action:1,attention:1,optional:0});
  const undo=view.toggleBriefRead("a");
  assert.deepEqual(pending.get("a").input,{id:"a",read:false});
  pending.get("a").resolve(Response.json({id:"a",read:false,previousRevision:8,revision:9}));
  await undo;
  assert.equal(view.byId.value.get("a").briefRead,false);
  assert.equal(view.byId.value.get("b").briefRead,true);
  const failing=view.toggleBriefRead("a");
  pending.get("a").resolve(Response.json({code:"WRITE_FAILED"},{status:500}));
  await failing;
  assert.equal(view.isBriefRead("a"),false);
  assert.equal(view.readErrors.has("a"),true);
  const retry=view.toggleBriefRead("a");
  pending.get("a").resolve(Response.json({id:"a",read:true,previousRevision:9,revision:10}));
  await retry;
  assert.equal(view.isBriefRead("a"),true);
  assert.equal(view.readErrors.has("a"),false);
  assert.equal(view.revision.value,10);
});

test("private priority tab reuses the reader session, distinguishes empty from failure and respects a stopped sync", async t => {
  const { vueFixture } = await import("./vue-fixture.mjs");
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { documentElement: { dataset: { deployment: "private" } }, createElement() { return {}; } });
  const { load, vue } = await vueFixture(t);
  const { state, loadStatus, browserPriority, priorityMailState } = await load("store.js");
  const { default: Inbox } = await load("views/InboxView.js");
  const { default: Home } = await load("views/HomeView.js");
  const { default: Connections } = await load("components/PrivateConnections.js");
  state.route = "home"; state.routeParams = {};
  let mode="empty", force=0, cached=false, paused=false, login=false, fetchedAt=null;
  const writes=[];
  t.mock.method(globalThis, "fetch", async (url,{method="GET"}={}) => {
    if (url.endsWith("/integrations/status")) return Response.json({
      app:{browserEnabled:true},canvas:{configured:false},deepseek:{},
      outlook:{configured:cached,source:cached?"browser":null,connectionId:cached?"room":null,browserAutoAvailable:!paused,
        browserAutoPaused:paused,browserNeedsLogin:login,cached,fetchedAt}
    });
    if (url.endsWith("/browser/outlook")) {
      writes.push(method);
      if (method==="POST" && mode==="login") return Response.json({code:"OUTLOOK_LOGIN_REQUIRED",message:"需要验证"},{status:409});
      paused=method==="DELETE";cached=!paused;login=false;fetchedAt=cached?new Date().toISOString():null;return Response.json({ok:true});
    }
    assert.match(url,/outlook\/sync/);
    if (url.includes("refresh=1")) {
      force++;
      if(mode==="busy") return Response.json({code:"BROWSER_BUSY",message:"浏览器忙"},{status:409});
      if(mode==="login") {login=true;return Response.json({code:"OUTLOOK_LOGIN_REQUIRED",message:"需要验证"},{status:409});}
      if(mode==="stale") return Response.json({source:"browser",connectionId:"room",cached:true,fetchedAt,
        warningCode:"OUTLOOK_LOGIN_REQUIRED",warnings:["显示上次读取的邮件。"],mails:[row],events:[]});
      cached=true;login=false;fetchedAt=new Date().toISOString();
    }
    return Response.json({source:"browser",connectionId:"room",cached:true,fetchedAt,
      mails:mode==="mail"||mode==="stale"?[row]:[],events:[],counts:{unread:0},warnings:[]});
  });
  const row={id:"priority",subject:"Library",sender:"Library","receivedAt":"2026-12-01T00:00:00Z",flagged:true,
    sourceKey:"outlook:https://outlook.office.com:item",sourceOrigin:"https://outlook.office.com",preview:"Hours"};
  const settle=async()=>{await vue.nextTick();await new Promise(r=>setImmediate(r));await vue.nextTick();};
  const home=Home.setup();await loadStatus();await settle();
  assert.equal(force,0);assert.equal(home.priorityNotice.value,"打开重点邮件后自动同步");assert.equal(home.pendingMailCount.value,true);
  state.route = "mail-reader"; state.routeParams = {tab:"priority"};
  const scope=vue.effectScope(); const inbox=scope.run(()=>Inbox.setup()); const settings=Connections.setup();
  t.after(()=>scope.stop());
  await loadStatus();await settle();
  assert.equal(force,1);assert.equal(browserPriority.value,true);assert.equal(priorityMailState.value,"empty");
  assert.equal(home.priorityNotice.value,"");assert.equal(home.pendingMailCount.value,false);
  assert.equal(state.integration.outlook.configured,true);assert.equal(state.integration.outlook.connectionId,"room");
  await loadStatus();await settle();assert.equal(force,1);
  mode="busy";await inbox.refreshPriority();await settle();assert.equal(priorityMailState.value,"error");assert.match(inbox.lede.value,/上次/);
  mode="login";await inbox.refreshPriority();await settle();assert.equal(priorityMailState.value,"login");assert.equal(settings.mailStatus.value.label,"需登录验证");
  assert.equal(home.priorityNotice.value,"Outlook 需要登录验证");
  mode="mail";await inbox.refreshPriority();await settle();assert.equal(priorityMailState.value,"synced");
  assert.equal(state.mails[0].sourceKey,row.sourceKey);assert.equal(state.integration.outlook.browserNeedsLogin,false);
  const stamp=state.mailSync.lastSync;mode="stale";await inbox.refreshPriority();await settle();assert.equal(state.mails.length,1);
  assert.equal(state.mailSync.lastSync,stamp);assert.equal(priorityMailState.value,"login");
  await settings.stopBrowserMail();await settle();assert.equal(priorityMailState.value,"paused");assert.deepEqual(state.mails,[]);
  assert.equal(home.priorityNotice.value,"重点邮件读取已停止。");assert.equal(home.pendingMailCount.value,true);
  const before=force;await loadStatus();await settle();assert.equal(force,before);
  mode="login";await settings.readFlaggedMail();await settle();assert.equal(priorityMailState.value,"login");
  assert.equal(state.integration.outlook.browserAutoPaused,true);assert.equal(home.priorityNotice.value,"Outlook 需要登录验证");
  mode="mail";await settings.readFlaggedMail();await settle();assert.deepEqual(writes,["DELETE","POST","POST"]);
  assert.equal(priorityMailState.value,"synced");assert.equal(state.mails.length,1);
});
