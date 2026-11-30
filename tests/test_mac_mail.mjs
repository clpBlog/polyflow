// Offline tests for bridge/mac_mail.js: fake Mail / Outlook / EventKit objects, run in Node.
// Run: node tests/test_mac_mail.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const src = readFileSync(new URL("../bridge/mac_mail.js", import.meta.url), "utf8");

function mailMock({ deny = false, fillInbox = false } = {}) {
  const msgs = [
    { d: new Date("2026-10-30T10:00:00Z"), s: "Old", f: "Library <lib@campus.example.org>", r: true, id: "a@x", c: "Old body" },
    { d: new Date("2026-11-02T09:00:00Z"), s: "Newest", f: '"Course Instructor" <instructor@campus.example.org>', r: false, id: "b@x", c: "Line1\r\n\r\n\r\nLine2" },
    { d: new Date("2026-11-01T09:00:00Z"), s: "", f: "calendar@campus.example.org", r: true, id: "c@x", c: "" },
  ];
  if (fillInbox) {
    for (let i = 0; i < 55; i++) {
      msgs.push({ d: new Date(Date.UTC(2026, 11, i + 1)), s: "Newsletter", f: "newsletter@example.net", r: true, id: `n${i}@x`, c: "News" });
    }
  }
  const coll = msgs.map((m) => ({ subject: () => m.s, sender: () => m.f, readStatus: () => m.r, messageId: () => m.id, content: () => m.c }));
  coll.flaggedStatus = () => msgs.map((m) => m.id === "a@x");
  coll.dateReceived = () => { if (deny) { const e = new Error("Not authorized"); e.errorNumber = -1743; throw e; } return msgs.map((m) => m.d); };
  return { inbox: { messages: coll } };
}
function outlookNew() { return { inbox: { get messages() { return { timeReceived() { throw new Error("not supported"); } }; } } }; }

// EventKit fake: authorized, two events
function eventKit(status) {
  const ev = (t, s, e, loc) => ({ title: t, startDate: s, endDate: e, location: loc, allDay: false, eventIdentifier: t, calendar: { title: "Campus" } });
  const list = [ev("Lecture B", new Date("2026-11-04T01:30:00Z"), new Date("2026-11-04T04:20:00Z"), "N001"), ev("Lecture A", new Date("2026-11-03T01:30:00Z"), new Date("2026-11-03T04:20:00Z"), "Y302")];
  return {
    EKEventStore: { authorizationStatusForEntityType: () => status, alloc: { init: { predicateForEventsWithStartDateEndDateCalendars: () => ({}), eventsMatchingPredicate: () => ({ count: list.length, objectAtIndex: (i) => list[i] }) } } },
    NSDate: { dateWithTimeIntervalSince1970: (x) => x, dateWithTimeIntervalSinceNow: (x) => x },
    NSRunLoop: { currentRunLoop: { runUntilDate() {} } }
  };
}

function runWith(apps, $, argv) {
  const ctx = { ObjC: { import() {}, unwrap: (x) => x }, $, Application: (name) => { if (!apps[name]) throw new Error("not found"); return apps[name]; }, console };
  vm.createContext(ctx);
  vm.runInContext(src + "\n;this.__out = run(" + JSON.stringify(argv) + ");", ctx);
  return JSON.parse(ctx.__out);
}

let r = runWith({ Mail: mailMock() }, eventKit(3), ["mail"]);
console.log(r.counts, r.warnings, r.mails.map((m) => [m.subject, m.sender, m.senderEmail, m.unread]), r.events.map((e) => e.title));
if (r.mails[0].subject !== "Newest" || r.mails[0].body !== "Line1\n\nLine2" || r.mails[0].link !== "message://%3Cb%40x%3E") throw new Error("mail order/body/link");
if (r.mails[1].subject !== "（无主题）" || r.mails[2].sender !== "Library") throw new Error("parse");
if (r.events[0].title !== "Lecture A") throw new Error("event sort");

r = runWith({ Mail: mailMock({ fillInbox: true }) }, {}, ["mail", "--no-calendar"]);
assert.equal(r.mails.length, 41);
assert.equal(r.mails.filter((m) => m.flagged).length, 1);
assert.equal(r.mails[40].body, "Old body");
assert.equal(r.mails[40].important, false);

const legacyMessages = ["not completed", "completed", "not flagged"].map((_, index) => ({
  id: () => index,
  subject: () => `Legacy message ${index}`,
  sender: () => ({ name: "Sample", address: "sample@example.org" }),
  isRead: () => true,
  plainTextContent: () => "Sample text"
}));
legacyMessages.timeReceived = () => [3, 2, 1].map((d) => new Date(Date.UTC(2026, 0, d)));
legacyMessages.todoFlag = () => ["not completed", "completed", "not flagged"];
legacyMessages.priority = () => ["priority normal", "priority normal", "priority high"];
r = runWith({ "Microsoft Outlook": { inbox: { messages: legacyMessages } } }, {}, ["outlook", "--no-calendar"]);
assert.deepEqual(r.mails.map((m) => [m.flagged, m.important]), [[true, false], [false, false], [false, true]]);
assert.equal(r.priorityComplete, true);
legacyMessages.priority = () => { throw new Error("Metadata unavailable"); };
r = runWith({ "Microsoft Outlook": { inbox: { messages: legacyMessages } } }, {}, ["outlook", "--no-calendar"]);
assert.equal(r.priorityComplete, false);
assert.equal(r.mails.length, 3);
assert.equal(r.mails[0].flagged, true);
assert.match(r.warnings[0], /重要性/);

r = runWith({ Mail: mailMock() }, eventKit(2), ["mail"]);
console.log("calendar denied ->", r.warnings[0].slice(0, 20), r.counts);
r = runWith({ Mail: mailMock({ deny: true }) }, eventKit(3), ["mail"]);
console.log("automation denied ->", r.code);
r = runWith({ "Microsoft Outlook": outlookNew() }, eventKit(3), ["outlook"]);
console.log("new outlook ->", r.code);
r = runWith({}, eventKit(3), ["outlook"]);
console.log("no outlook ->", r.code);
console.log("JXA logic OK");
