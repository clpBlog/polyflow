import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { collectOutlook } from "../server/browser-mail-reader.mjs";

const origin = "https://outlook.office.com";
const subject = "[Reminder] 18 Sep – registration for the school workshop on campus activities, application deadlines and student orientation.";
function record(id, prefix = "", sender = "School Desk", title = subject, accessible = null) {
  // Same ordering as the cloud Inbox: initials, sender, two icon glyphs,
  // category, and the real subject. No semantic fields or separate date.
  const innerText = ["SD", sender, "\uE001", "\uE002", "Red category", title].join("\n");
  return {id,innerText,label:accessible ?? [prefix,sender,title,"Friday: the preview mentions 已标记."].filter(Boolean).join(" ")};
}
const samples = [
  record("flag-pin","已标记 已固定"), record("pin","已固定"), record("category"),
  record("english","Unread, Flagged, Pinned,"),
  record("flag-title","","School Desk","已标记"), record("flag-sender","","已标记"),
  record("flag-sender-true","已标记","已标记"), record("unrelated","","School Desk",subject,"已标记 Someone else " + subject),
  record("wrong-subject","","School Desk",subject,"已标记 School Desk Another subject"),
  record("flag-body","","School Desk",subject,"School Desk " + subject + " 已标记 已固定")
];
function readRows(mode) {
  const base = { getClientRects:() => [1], closest:() => null, contains:() => false, querySelector:() => null,
    querySelectorAll:() => [], hasAttribute:() => false, getAttribute:() => null, matches:() => false, isConnected:true };
  const rows = samples.map(r => ({...base, innerText:r.innerText,
    matches:s => s.includes("[data-itemid]"),
    getAttribute:k => k==="data-itemid" ? r.id : k==="aria-label" ? r.label : null
  }));
  const list = {...base,clientHeight:500,scrollHeight:500,scrollTop:0,
    getAttribute:k=>k==="aria-label" ? "Message list" : null, querySelectorAll:s=>s.includes("[data-itemid]") ? rows : []};
  const document={body:{},querySelectorAll:s=>s.includes('[role="listbox"]')?[list]:[],querySelector:()=>null};
  return runInNewContext("(" + collectOutlook.toString() + ")(mode,100,origin)",{
    mode,origin,document,location:new URL(origin+"/mail/0/inbox"),URL,setTimeout,getComputedStyle:()=>({visibility:"visible",overflowY:"visible"})
  });
}
test("an anchored accessible flag survives a neighboring pin and category; ordinary names, subjects and previews are not flags",async()=>{
  const result=await readRows("inboxVisible");
  assert.equal(result.error,undefined);
  assert.deepEqual(Array.from(result.mails,m=>m.identifier),["flag-pin","english","flag-sender-true"]);
  assert.equal(result.scanned,samples.length);
  const marked=result.mails[0];
  assert.equal(marked.title,subject);
  assert.equal(marked.sender,"School Desk");
  assert.equal(marked.preview,"","a category name is not a message excerpt");
  assert.equal(marked.important,false);
  assert.equal(result.mails[1].unread,true);
  const scan=await readRows("visible");
  assert.deepEqual([scan.mails[0].sender,scan.mails[0].subject,scan.mails[0].title],["School Desk",subject,subject]);
});

test("Chromium distinguishes a painted flag from a pinned row, a category, and an unselected hover action",{skip:!process.env.POLYFLOW_TEST_CHROME},async t=>{
  const {default:puppeteer}=await import("../deploy/private-browser/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js");
  const browser=await puppeteer.launch({executablePath:process.env.POLYFLOW_TEST_CHROME,headless:true,pipe:true});
  t.after(()=>browser.close());
  const p=await browser.newPage();
  const glyph=name=>'<svg width="16" height="16" aria-hidden="true" data-icon-name="'+name+'"><path fill="red" d="M0 0h12v10H0z"/></svg>';
  const content=[
    ["flag-pin",glyph("Flag20Filled")+glyph("PinFilled")],
    ["pin",glyph("PinFilled")],["category",'<span data-category="red" aria-label="Flagged">Red category</span>'],
    ["hover",'<button aria-label="Flag this message">'+glyph("Flag20Filled")+'</button>'],
    ["unchecked",'<button aria-label="Flag" aria-pressed="false">'+glyph("FlagFilled")+'</button>'],
    ["pressed",'<button aria-label="Flag" aria-pressed="true">'+glyph("FlagRegular")+'</button>'],
    ["clear",'<button title="Clear flag">'+glyph("FlagRegular")+'</button>'],
    ["hidden",'<span style="opacity:0">'+glyph("Flag20Filled")+'</span>'],
    ["tail",'<div>SD</div><div>School Desk</div><div>Reminder</div><div>周二 12/2</div><div>A real excerpt</div><div>已标记</div><div>已固定</div>']
  ];
  const html='<div role="listbox" aria-label="Message list">'+content.map(([id,marker])=>'<div role="option" data-itemid="'+id+'">'+(id==="tail"?"":'<span data-field="sender">School Desk</span><span data-field="subject">Notice</span>')+marker+'</div>').join("")+'</div>';
  await p.setRequestInterception(true);
  p.on("request",request=>request.respond({contentType:"text/html; charset=utf-8",body:html}));
  await p.goto(origin+"/mail/0/inbox");
  const result=await p.evaluate(collectOutlook,"inboxVisible",100,origin);
  assert.equal(result.error,undefined);
  assert.deepEqual(result.mails.map(m=>m.identifier),["flag-pin","pressed","clear","tail"]);
});
