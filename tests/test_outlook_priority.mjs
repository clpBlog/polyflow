import test from "node:test";
import assert from "node:assert/strict";
import { collectOutlook, runMailBrowser } from "../server/browser-mail-reader.mjs";
import { readPriorityInbox } from "../server/outlook-priority.mjs";

const origin = "https://outlook.office.com", mail = origin + "/mail/0/inbox";
const errorCode = code => error => error.code === code && error.status === 409;

const priorityRow = (id, flags) => ({ identifier:id, sourceKey:"outlook:" + origin + ":" + id, title:"Selected item",
  sender:"School", preview:"Preview", sourceURL:origin + "/mail/id/" + id, date:"2026-11-29T00:30:00+08:00", ...flags });

function priorityBrowser({ pages = [], sources, options = ["all","flagged","important"], status = 200, initialGroup = "" }) {
  const navigations = [], scanned = [];
  let current = "all", menu = false, closed = false, group = initialGroup;
  const page = { url:() => navigations.at(-1), async goto(address) {
    navigations.push(address); current = "all"; menu = false; group = initialGroup;
    return {status:() => status};
  }, mainFrame:() => ({ isolatedRealm:() => ({ async evaluate(fn, action, wanted) {
    if (fn === collectOutlook) {
      scanned.push(action);
      return typeof sources[action] === "function" ? sources[action](group) : sources[action] || {error:"OUTLOOK_LIST_MISSING"};
    }
    if (action === "menu") menu = true;
    if (action === "dismiss") menu = false;
    if (action === "choose") { current = wanted; menu = false; }
    if (action === "tab") { group = wanted; current = "all"; menu = false; }
    return { current, menu, signature:current+group, grouped:!!group, currentTab:group, empty:false, ready:true, hasFilter:options.length > 0, options };
  } }) }), async close() { closed = true; } };
  return { navigations, scanned, closed:() => closed, browser:{
    pages:async () => pages.map(p => typeof p === "string" ? { url:() => p } : p),
    defaultBrowserContext:() => ({ async newPage(options) { assert.deepEqual(options,{background:true}); return page; } })
  } };
}

test("the priority scan uses the signed-in background Inbox and native filters; stable identities survive overlapping results", async () => {
  const fake = priorityBrowser({ pages:[origin + "/mail/0/drafts/id/selected"], sources:{
    inboxFlagged:{complete:true,mails:[priorityRow("both",{flagged:true}),priorityRow("flag",{flagged:true})]},
    inboxImportant:{complete:true,mails:[priorityRow("both",{important:true,unread:true}),priorityRow("high",{important:true})]}
  } });
  const result = await runMailBrowser(fake.browser, "/outlook/scan", {mode:"priority"});
  assert.equal(result.priorityComplete,true);
  assert.deepEqual(result.counts,{mails:3,unread:1,events:0});
  assert.deepEqual(fake.scanned,["inboxVisible","inboxFlagged","inboxImportant"]);
  assert.deepEqual(fake.navigations,[mail]);
  assert.ok(fake.closed());
  assert.ok(result.mails[0].flagged && result.mails[0].important);
  assert.equal(result.mails[0].sourceKey,"outlook:" + origin + ":both");
  assert.equal(result.mails[0].receivedAt,"2026-11-28T16:30:00.000Z");
  assert.match(result.mails[0].id,/^web-[a-f0-9]{64}$/);
  assert.equal(result.mails[0].body,undefined);
});

test("a browser with no Outlook tab uses its existing profile; bounded or unavailable Inbox reads cannot report a complete empty inbox", async () => {
  const fake = priorityBrowser({options:[],sources:{inboxPriority:{complete:false,mails:[]}}});
  const result = await readPriorityInbox(fake.browser,collectOutlook);
  assert.equal(result.priorityComplete,false);
  assert.ok(result.warnings.length);
  assert.equal(fake.navigations[0],mail);
  assert.ok(fake.closed());
  const empty = priorityBrowser({options:[],sources:{inboxPriority:{complete:true,mails:[]}}});
  assert.equal((await readPriorityInbox(empty.browser,collectOutlook)).priorityComplete,true);
  const loading = priorityBrowser({options:[],sources:{}});
  await assert.rejects(readPriorityInbox(loading.browser,collectOutlook),errorCode("OUTLOOK_PRIORITY_LIST"));
  const login = priorityBrowser({sources:{},status:401});
  await assert.rejects(readPriorityInbox(login.browser,collectOutlook),errorCode("OUTLOOK_LOGIN_REQUIRED"));
  assert.ok(loading.closed() && login.closed());
});

test("school Outlook without an importance filter scans All first and then looks for older flags", async () => {
  const fake = priorityBrowser({options:["all","flagged"],sources:{
    inboxVisible:{complete:false,scanned:3,mails:[]},
    inboxPriority:{complete:false,scanned:120,mails:[priorityRow("high",{important:true})]},
    inboxFlagged:{complete:true,scanned:1,mails:[priorityRow("old",{flagged:true})]}
  }});
  const result=await runMailBrowser(fake.browser,"/outlook/scan",{mode:"priority"});
  assert.deepEqual(fake.scanned,["inboxVisible","inboxPriority","inboxFlagged"]);
  assert.equal(result.scanned,120);
  assert.equal(result.priorityComplete,false);
  assert.deepEqual(result.mails.map(m=>m.sourceKey.split(":").at(-1)),["high","old"]);
});

test("one partial background match still includes confirmed rows from the existing Inbox tabs", async () => {
  const reads=[];
  function owner(id) {
    return {url:()=>mail,mainFrame:()=>({isolatedRealm:()=>({evaluate:async (fn,action)=>{
      if (fn === collectOutlook) {
        assert.equal(action,"inboxVisible");
        reads.push(id);
        return {scanned:2,mails:id ? [priorityRow(id,{flagged:true})] : []};
      }
      return action === undefined ? false : {ready:true, rows:2};
    }})})};
  }
  const fake = priorityBrowser({pages:[owner(""),owner("existing")],options:[],sources:{
    inboxVisible:{scanned:1,mails:[priorityRow("first",{important:true})]},
    inboxPriority:{complete:false,scanned:9,mails:[priorityRow("first",{important:true})]}
  }});
  const result=await readPriorityInbox(fake.browser,collectOutlook);
  assert.deepEqual(reads,["","existing"]);
  assert.deepEqual(result.mails.map(m=>m.sourceKey.split(":").at(-1)),["first","existing"]);
  assert.equal(result.priorityComplete,false);
});

test("a missing Focused result still allows a confirmed Other flag without claiming full coverage", async () => {
  const fake=priorityBrowser({initialGroup:"other",options:["all","flagged"],sources:{
    inboxPriority:{complete:true,scanned:3,mails:[]},
    inboxFlagged:group=>group === "focused" ? {error:"OUTLOOK_LIST_MISSING"} : {complete:true,scanned:1,mails:[priorityRow("keep",{flagged:true})]}
  }});
  const result=await readPriorityInbox(fake.browser,collectOutlook);
  assert.equal(result.priorityComplete,false);
  assert.deepEqual(result.mails.map(m=>m.sourceKey.split(":").at(-1)),["keep"]);
});

test("real Chromium selects both native filters and leaves the existing mail tab untouched", {skip:!process.env.POLYFLOW_TEST_CHROME}, async t => {
  const {default:puppeteer} = await import("../deploy/private-browser/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js");
  const browser = await puppeteer.launch({executablePath:process.env.POLYFLOW_TEST_CHROME,headless:true,pipe:true});
  t.after(() => browser.close());
  const doc = `<button id="filter" aria-label="Filter: All">Filter</button><div id="menu" role="menu" hidden>
  <button role="menuitemradio">All</button><button role="menuitemradio">Flagged</button><button role="menuitemradio">High importance</button></div>
  <div role="list" aria-label="Message list" id="list"></div>
  <script>
  let mode = 'All';
  function draw() {
    filter.setAttribute('aria-label','Filter: ' + mode);
    for(const el of menu.children) el.setAttribute('aria-checked',String(el.textContent === mode));
    list.replaceChildren();
    const rows = mode === 'Flagged' ? ['both','old-flag'] : mode === 'High importance' ? ['both','high'] : ['ordinary'];
    for(const id of rows) {
      const row = document.createElement('div'); row.setAttribute('role','listitem'); row.dataset.itemid=id;
      row.innerHTML='<span data-field="subject">Subject '+id+'</span><span data-field="sender">School</span><span data-field="preview">A short excerpt.</span>';
      list.append(row);
    }
  }
  filter.onclick=()=>{menu.hidden=!menu.hidden;};
  menu.onclick=e=>{mode=e.target.textContent;menu.hidden=true;draw();}; draw();
  </script>`;
  const ctx=browser.defaultBrowserContext();
  async function intercept(page) {
    await page.setRequestInterception(true);
    page.on('request',r=>r.respond({contentType:'text/html; charset=utf-8',body:doc}));
    return page;
  }
  const owner=await intercept(await ctx.newPage());
  await owner.goto(origin+'/mail/0/drafts');
  const ownsFocus=await owner.evaluate(()=>document.visibilityState);
  const adapter={pages:()=>browser.pages(),defaultBrowserContext:()=>({async newPage(options){return intercept(await ctx.newPage(options));}})};
  const result=await runMailBrowser(adapter,'/outlook/scan',{mode:'priority'});
  assert.equal(result.priorityComplete,true);
  assert.deepEqual(result.mails.map(m=>[m.sourceKey.split(':').at(-1),m.flagged,m.important]),[['both',true,true],['old-flag',true,false],['high',false,true]]);
  assert.ok(result.mails.every(m=>m.sender==='School' && m.preview==='A short excerpt.'));
  assert.equal(owner.url(),origin+'/mail/0/drafts');
  assert.equal(await owner.evaluate(()=>document.querySelector('#filter').getAttribute('aria-label')),'Filter: All');
  assert.equal(await owner.evaluate(()=>document.visibilityState),ownsFocus);
  // All, Flagged and Important contain the same singleton. A real redraw
  // verifies the transition even though the displayed ID never changes.
  const singleDoc=doc.replace("mode === 'Flagged' ? ['both','old-flag'] : mode === 'High importance' ? ['both','high'] : ['ordinary']", "['same']");
  async function scanDocument(body) {
    return readPriorityInbox({pages:()=>browser.pages(),defaultBrowserContext:()=>({async newPage(settings) {
      const p=await ctx.newPage(settings);
      await p.setRequestInterception(true);
      p.on("request",request=>request.respond({contentType:"text/html; charset=utf-8",body}));
      return p;
    }})},collectOutlook);
  }
  const singleton=await scanDocument(singleDoc);
  assert.equal(singleton.priorityComplete,true);
  assert.deepEqual(singleton.mails.map(m=>[m.subject,m.flagged,m.important]),[["Subject same",true,true]]);
  // A changed caption/checked menu with the old rows still attached must
  // not assign those ordinary rows to a native filtered result.
  const unchanged=await scanDocument(singleDoc.replace("list.replaceChildren();","if(list.childElementCount)return;list.replaceChildren();"));
  assert.deepEqual(unchanged.mails,[]);
  assert.equal(unchanged.priorityComplete,false,"the offered native views could not be verified");
  const delayedDoc=doc.replace('<button role="menuitemradio">High importance</button>','')
    .replace("menu.onclick=e=>{mode=e.target.textContent;menu.hidden=true;draw();}; draw();",`
      menu.onclick=()=>{menu.hidden=true;}; draw();
      setTimeout(()=>{const item=document.createElement('div');item.setAttribute('role','listitem');item.dataset.itemid='late';
        item.innerHTML='<span data-field="subject">Late arrival</span><i aria-label="Flagged"></i>';list.append(item);},2600);
    `);
  const delayed=await scanDocument(delayedDoc);
  assert.equal(delayed.priorityComplete,false,"an unverified native Flagged view cannot clear older saved mail");
  assert.ok(delayed.mails.some(m=>m.subject==="Late arrival" && m.flagged));

  const groupsDoc=doc.replace('<div role="list" aria-label="Message list" id="list">',
    '<button role="tab" id="focused">Focused</button><button role="tab" id="other">Other</button><div role="list" aria-rowcount="1" aria-label="Message list" id="list">')
    .replace('<button role="menuitemradio">High importance</button>','')
    .replace("let mode = 'All';","let mode = 'All', group = 'other';")
    .replace("function draw() {",`function draw() {
      focused.setAttribute('aria-selected', String(group==='focused'));other.setAttribute('aria-selected',String(group==='other'));
      for (const tab of [focused,other]) tab.onclick=()=>{group=tab.id;mode='All';draw()};`)
    .replace("mode === 'Flagged' ? ['both','old-flag'] : mode === 'High importance' ? ['both','high'] : ['ordinary']",
      "[group+'-'+mode]");
  const grouped=await scanDocument(groupsDoc);
  assert.equal(grouped.priorityComplete,true);
  assert.deepEqual(grouped.mails.map(m=>m.subject).sort(),["Subject focused-Flagged","Subject other-Flagged"]);
  assert.ok(grouped.mails.every(m=>m.flagged));
  // A failed background navigation may still leave a genuine Inbox in the
  // owner tab. This fallback observes its currently rendered rows exactly once.
  await owner.goto(origin+'/mail/inbox');
  await owner.evaluate(() => {
    const row = document.querySelector('[role="listitem"]');
    row.removeAttribute('data-itemid');
    const badge = document.createElement('i');
    badge.setAttribute('aria-label','High importance');
    row.append(badge);
    for (const [id,subject,excerpt,trailing] of [['flagged','Notice','A real excerpt','已标记'],['title','已标记','Ordinary excerpt',''],['excerpt','Notice','已标记','']]) {
      const r=document.createElement('div');
      r.setAttribute('role','listitem');
      r.dataset.itemid=id;
      for (const value of ['\uE000','Department',subject,'周三 12/2',excerpt,...(trailing?[trailing]:[])]) {
        const field=document.createElement('div'); field.textContent=value; r.append(field);
      }
      row.parentNode.append(r);
    }
    const spinner=document.createElement('span'); spinner.hidden=true; spinner.setAttribute('role','progressbar');
    row.parentNode.append(spinner);
    window.seenClicks=0;
    document.addEventListener('click',()=>window.seenClicks++);
    Object.defineProperty(document.querySelector('#list'),'scrollTop',{get:()=>20,set:()=>{throw new Error('must not scroll the owner tab');}});
  });
  const inaccessible={pages:()=>browser.pages(),defaultBrowserContext:()=>({async newPage(settings){
    const p=await ctx.newPage(settings);
    await p.setRequestInterception(true);
    p.on('request',req=>req.respond({status:503,contentType:'text/html',body:'Temporarily unavailable'}));
    return p;
  }})};
  const fallback=await runMailBrowser(inaccessible,'/outlook/scan',{mode:'priority'});
  assert.equal(fallback.priorityComplete,false);
  assert.equal(fallback.mails.length,2);
  assert.equal(fallback.mails[0].important,true);
  assert.match(fallback.mails[0].sourceKey,/^capture:[a-f0-9]{64}$/);
  assert.deepEqual([fallback.mails[1].subject,fallback.mails[1].sender,fallback.mails[1].flagged],['Notice','Department',true]);
  assert.equal(await owner.evaluate(()=>window.seenClicks),0);
  assert.equal(owner.url(),origin+'/mail/inbox');
  const emptyDoc=doc.replace("const rows = mode === 'Flagged' ? ['both','old-flag'] : mode === 'High importance' ? ['both','high'] : ['ordinary'];",`
    document.querySelector('#empty-list-notice')?.remove();
    const rows=mode==='All'?['ordinary']:[];
    if(!rows.length){
      const notice=document.createElement('p');notice.id='empty-list-notice';notice.textContent="Nothing to show here.";
      list.insertAdjacentElement('afterend',notice);
    }`);
  const emptyBrowser={pages:()=>browser.pages(),defaultBrowserContext:()=>({async newPage(settings){
    const p=await ctx.newPage(settings);
    await p.setRequestInterception(true);
    p.on('request',req=>req.respond({contentType:'text/html; charset=utf-8',body:emptyDoc}));
    return p;
  }})};
  const trulyEmpty=await runMailBrowser(emptyBrowser,'/outlook/scan',{mode:'priority',diagnostics:true});
  assert.equal(trulyEmpty.priorityComplete,true);
  assert.equal(trulyEmpty.verifiedEmptyView,true);
  assert.equal(trulyEmpty.scanned,1,"the initial ordinary row was checked before screening emptied both views");
  assert.deepEqual(trulyEmpty.mails,[]);
  // Simulate OWA yielding only the first rendered row until the temporary tab
  // becomes visible. Actual browser visibility and focus are used throughout.
  const visibility=[];
  let raw, panel;
  const deferred={pages:async()=>(await browser.pages()).map(p=>p===raw?panel:p),defaultBrowserContext:()=>({async newPage(settings){
    raw=await ctx.newPage(settings);
    await raw.setRequestInterception(true);
    raw.on('request',req=>req.respond({contentType:'text/html',body:'<div role="list" aria-label="Message list"><div role="listitem" data-itemid="important"><span data-field="subject">Subject</span><i aria-label="High importance"></i></div><div role="listitem" data-itemid="hidden-second"><span data-field="subject">Another</span><i aria-label="High importance"></i></div></div>'}));
    panel={url:()=>raw.url(),close:()=>raw.close(),goto:(...a)=>raw.goto(...a),bringToFront:()=>raw.bringToFront(),mainFrame:()=>({isolatedRealm:()=>({async evaluate(fn,...args){
      const realm=raw.mainFrame().isolatedRealm();
      if(fn===collectOutlook){
        const state=await realm.evaluate(()=>document.visibilityState);
        visibility.push([args[0],state]);
        if(state==='hidden')return {mails:[priorityRow("important",{important:true})],scanned:1,complete:args[0]==='inboxPriority'};
      }
      return realm.evaluate(fn,...args);
    }})})};return panel;
  }})};
  const recovered=await runMailBrowser(deferred,'/outlook/scan',{mode:'priority'});
  assert.equal(recovered.priorityComplete,true);
  assert.equal(recovered.mails.length,2);
  assert.ok(visibility.some(([mode,v])=>mode==='inboxPriority' && v==='hidden'));
  assert.ok(visibility.some(([mode,v])=>mode==='inboxPriority' && v==='visible'));
  assert.equal(await owner.evaluate(()=>document.visibilityState),ownsFocus);
});
