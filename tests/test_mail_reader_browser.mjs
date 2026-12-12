import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { collectOutlook, collectOutlookFromTop, locateOriginalMail, readOutlookDetail, runMailBrowser } from '../server/browser-mail-reader.mjs';

const origin = 'https://outlook.office365.com';
function run(mail, overrides = {}) {
  const navigated = [];
  const location = { href: `${origin}/mail/inbox`, origin, pathname: '/mail/inbox', assign: url => navigated.push(url) };
  const context = vm.createContext({ URL, location, mail, origin, ...overrides });
  return { result: vm.runInContext(`(${locateOriginalMail.toString()})(mail, origin)`, context), navigated };
}
test('direct links stay within the current Outlook origin and a mail route', async () => {
  for (const sourceURL of ['https://example.com/mail/id/123', 'javascript:alert(1)', `${origin}/mail/inbox`, 'https://outlook.live.com/mail/id/123', 'https://user:pass@outlook.office365.com/mail/id/123']) {
    const {result, navigated} = run({sourceURL});
    assert.ok((await result).error); assert.equal(navigated.length, 0);
  }
});
test('different captured origin is rejected before any navigation', async () => {
  const {result, navigated} = run({sourceURL: `${origin}/mail/id/123`, sourceOrigin: 'https://outlook.live.com'});
  assert.ok((await result).error); assert.equal(navigated.length, 0);
});
test('stable identity distinguishes same-subject emails and verifies the reading pane', async () => {
  let clicked = '';
  const location = { href: `${origin}/mail/inbox`, origin, pathname: '/mail/inbox' };
  const visible = { getClientRects: () => [1], closest: () => null };
  const row = id => ({ ...visible, innerText: 'Repeated reminder', querySelectorAll: () => [], contains: () => false,
    getAttribute: name => name === 'data-itemid' ? id : null, hasAttribute: name => name === 'data-itemid',
    click() { clicked = id; location.pathname = '/mail/inbox/id/' + id; location.href = origin + location.pathname; } });
  const list = { ...visible, isConnected: true, scrollTop: 0, scrollHeight: 800, clientHeight: 400,
    getAttribute: () => '邮件', querySelectorAll: () => [row('older'), row('target')] };
  const pane = { querySelectorAll: () => [{ ...visible, innerText: 'Repeated reminder' }] };
  const document = { querySelectorAll: () => [list], querySelector: () => pane };
  const {result, navigated} = run({sourceURL: `${origin}/mail/inbox/id/target`, title: 'Repeated reminder'}, {
    location, document, getComputedStyle: () => ({visibility:'visible', overflowY:'auto'}), setTimeout: fn => fn()
  });
  const output = await result;
  assert.equal(clicked, 'target'); assert.equal(output.opened, true);
  assert.equal(output.sourceURL, `${origin}/mail/inbox/id/target`);
  assert.equal(navigated.length, 0);
});

test('legacy cards use indexed search without scrolling; avatar and snippet truncation can change', async () => {
  const subject = 'November class assignment';
  const message = 'Course Sender ' + subject + ' 周二 11/3 ' + 'Prepare a presentation and bring your research notes. '.repeat(4);
  let searched = false, clicked = false;
  const location = { href: `${origin}/mail/inbox`, origin, pathname: '/mail/inbox' };
  const visible = { getClientRects: () => [1], closest: () => null };
  class Input { set value(v) { this.query = v; } get value() { return this.query; } }
  const input = Object.assign(new Input(), visible, { getAttribute: () => '搜索电子邮件', focus() {}, dispatchEvent() {} });
  const row = { ...visible, innerText: 'CS\nCourse Sender\n' + subject, contains: () => false, querySelectorAll: () => [],
    getAttribute: name => name === 'aria-label' ? '未读 已折叠 ' + message.trim().replaceAll('notes. ', 'notes.... ') + '.... 未选择任何对话' : name === 'data-convid' ? 'target' : null,
    hasAttribute: name => name === 'data-convid', click() { clicked = true; location.pathname = '/mail/id/target'; location.href = origin + location.pathname; } };
  const list = { ...visible, getAttribute: () => '邮件列表', querySelectorAll: () => searched ? [row] : [] };
  Object.defineProperty(list, 'scrollTop', {set() { throw new Error('Must not scroll'); }});
  const button = { ...visible, getAttribute: () => '搜索', click() { searched = true; } };
  const document = {
    querySelectorAll: selector => selector.includes('listbox') ? [list] : selector.startsWith('input') ? [input] : [button],
    querySelector: () => ({querySelectorAll: () => [{...visible, innerText: subject}]})
  };
  const {result} = run({title: 'icon · Course Sender', preview: message + 'View announcement…\n\uE000\nCourse Sender\n' + subject + '\n周二 11/3'}, {
    location, document, HTMLInputElement: Input, Event: class {}, getComputedStyle: () => ({visibility:'visible'}), setTimeout: fn => fn()
  });
  assert.equal((await result).opened, true); assert.equal(searched, true); assert.equal(clicked, true);
  assert.equal(input.query, '"' + subject + '"');
});

function element(content, additions = {}) {
  return { innerText: content, getClientRects: () => [1], closest: () => null,
    querySelector: () => null, querySelectorAll: () => [], getAttribute: () => null,
    contains: () => false, ...additions };
}

function collect(document, mode, limit) {
  const location = { href: origin + '/mail/inbox', origin, hostname: new URL(origin).hostname,
    protocol: 'https:', port: '', pathname: '/mail/inbox' };
  const context = vm.createContext({ URL, location, document, origin, mode, limit,
    setTimeout: fn => fn(), getComputedStyle: () => ({ visibility: 'visible', overflowY: 'auto' }) });
  return vm.runInContext(`(${collectOutlook.toString()})(mode,limit,origin)`, context);
}

test('current mail body excludes compose editors and ambiguous conversations', async () => {
  const header = element('Meeting notes');
  const pane = element('', { querySelectorAll: () => [header] });
  const body = element('Only the received message', { closest: s => s.includes('Reading') ? pane : null });
  const composer = element('A draft typed elsewhere', { closest: s => s.includes('contenteditable') ? {} : null });
  const nestedForm = element('A draft inside the matched container', { querySelector: s => s.includes('textarea') ? {} : null });
  const doc = { title: 'Outlook', querySelectorAll: s => s.includes('Message body') ? [composer, nestedForm, body] : [] };
  const result = await collect(doc, 'current', 1);
  assert.equal(result.mails[0].body, body.innerText);
  assert.equal(result.mails[0].title, header.innerText);
  const ambiguous = await collect({ ...doc, querySelectorAll: s => s.includes('Message body') ? [body, element('Another mail')] : [] }, 'current', 1);
  assert.equal(ambiguous.error, 'OUTLOOK_BODY_AMBIGUOUS');
  const large = await collect({ ...doc, querySelectorAll: s => s.includes('Message body') ? [element('x'.repeat(40001))] : [] }, 'current', 1);
  assert.equal(large.error, 'OUTLOOK_BODY_LIMIT');
});

test('scanning virtual rows restores scroll position and never captures full bodies', async () => {
  let top = 36;
  const list = element('', { scrollHeight: 2400, clientHeight: 400, isConnected: true,
    getAttribute: () => 'Message list', querySelectorAll: () => {
      const id = Math.min(Math.floor(top / 300), 3);
      return [element('Preview ' + id, { matches: () => true, getAttribute: key => key === 'data-itemid' ? String(id) : null })];
    }
  });
  Object.defineProperty(list, 'scrollTop', { get: () => top, set: n => { top = n; } });
  const result = await collect({ querySelectorAll: () => [list] }, 'scan', 30);
  assert.equal(top, 36);
  assert.equal(result.mails.length, 4);
  assert.ok(result.mails.every(m => !m.body && m.coverage === 'preview'));
});

test('server selects the active TLS Outlook tab even when duplicate Outlook tabs are open', async () => {
  const invalid = { url: () => 'https://outlook.office365.com.evil.test/mail/' };
  let args, broughtFront = 0;
  const page = { url: () => origin + '/mail/inbox', mainFrame: () => ({ isolatedRealm: () => ({
    evaluate: async (...params) => { args = params; return { mails: [], note: 'No rows' }; }
  }) }) };
  await assert.rejects(runMailBrowser({ pages: async () => [invalid] }, '/outlook/current', {}), e => e.code === 'OUTLOOK_TAB_REQUIRED');
  await runMailBrowser({ pages: async () => [invalid, page] }, '/outlook/scan', { limit: 100 });
  assert.deepEqual(args, [collectOutlook, 'scan', 100, origin]);

  const staleTab = {
    url: () => 'https://outlook.cloud.microsoft/mail/',
    bringToFront: async () => { broughtFront++; },
    mainFrame: () => ({ isolatedRealm: () => ({
      evaluate: async fn => fn === collectOutlook
        ? { mails: [{ sourceKey: 'outlook:https://outlook.cloud.microsoft:stale', title: 'Stale', preview: 'old' }], note: 'stale' }
        : { isVisibleTab: false, hasList: true, hasBody: false }
    }) })
  };
  const activeTab = {
    url: () => 'https://outlook.cloud.microsoft/mail/',
    bringToFront: async () => { broughtFront++; },
    mainFrame: () => ({ isolatedRealm: () => ({
      evaluate: async fn => fn === collectOutlook
        ? { mails: [{ sourceKey: 'outlook:https://outlook.cloud.microsoft:fresh', title: 'Fresh', preview: 'new' }], note: 'fresh' }
        : { isVisibleTab: true, hasFocus: true, hasList: true, hasBody: false }
    }) })
  };
  const scanned = await runMailBrowser({ pages: async () => [invalid, staleTab, activeTab] }, '/outlook/scan', { limit: 200 });
  assert.equal(scanned.mails[0].title, 'Fresh');
  assert.equal(broughtFront, 0);
});

test('Python OWA crawl fetches newest inbox items and full plain-text bodies through server_outlook_reader.py', async () => {
  const cloudOrigin = 'https://outlook.cloud.microsoft';
  const owaCalls = [];
  const owaTab = {
    url: () => cloudOrigin + '/mail/inbox',
    cookies: async () => [{ name: 'X-OWA-CANARY', value: 'canary-token' }],
    mainFrame: () => ({
      isolatedRealm: () => ({
        evaluate: async (fn, arg) => {
          if (arg && typeof arg.url === 'string' && arg.url.includes('/owa/service.svc')) {
            owaCalls.push(arg.actionName);
            if (arg.actionName === 'FindItem') {
              return {
                status: 200,
                text: JSON.stringify({
                  Body: {
                    ResponseMessages: {
                      Items: [{
                        ResponseClass: 'Success',
                        RootFolder: {
                          TotalItemsInView: 2,
                          IncludesLastItemInRange: true,
                          Items: [
                            {
                              ItemId: { Id: 'AAMk/1==' },
                              ConversationId: { Id: 'AAQk/conv1==' },
                              Subject: 'PolyU Library Notice',
                              DateTimeReceived: '2026-12-09T08:00:00Z',
                              Preview: 'Featured resources...',
                              IsRead: false,
                              From: { Mailbox: { Name: 'Pao Yue-kong Library', EmailAddress: 'library@polyu.edu.hk' } }
                            },
                            {
                              ItemId: { Id: 'AAMk/2==' },
                              Subject: 'SFQ Reminder',
                              DateTimeReceived: '2026-12-08T12:00:00Z',
                              Preview: 'Share your feedback...',
                              IsRead: true,
                              From: { Mailbox: { Name: 'SFQ Support', EmailAddress: 'esfq.support@polyu.edu.hk' } }
                            }
                          ]
                        }
                      }]
                    }
                  }
                })
              };
            }
            if (arg.actionName === 'GetItem') {
              return {
                status: 200,
                text: JSON.stringify({
                  Body: {
                    ResponseMessages: {
                      Items: [
                        { ResponseClass: 'Success', Items: [{ ItemId: { Id: 'AAMk/1==' }, Body: { Value: '<p>Dear Students,</p><p>Full library database guide.</p>' } }] },
                        { ResponseClass: 'Success', Items: [{ ItemId: { Id: 'AAMk/2==' }, Body: { Value: 'Please complete your SFQ survey before Friday.' } }] }
                      ]
                    }
                  }
                })
              };
            }
          }
          return null;
        }
      })
    })
  };

  const crawled = await runMailBrowser({ pages: async () => [owaTab] }, '/outlook/crawl', { limit: 30 });
  assert.deepEqual(owaCalls, ['FindItem', 'GetItem']);
  assert.equal(crawled.method, 'python-owa');
  assert.equal(crawled.mails.length, 2);
  assert.equal(crawled.mails[0].coverage, 'body');
  assert.match(crawled.mails[0].body, /Full library database guide\./);
  assert.equal(crawled.mails[0].sender, 'Pao Yue-kong Library <library@polyu.edu.hk>');
  assert.equal(crawled.mails[0].sourceURL, 'https://outlook.cloud.microsoft/mail/inbox/id/AAMk%2F1%3D%3D');
  assert.equal(crawled.mails[1].body, 'Please complete your SFQ survey before Friday.');
});

const noticeSubject = '【课程】 AR: "Lab & exam" \\ 通知 · Updated';
const noticeExcerpt = '这段邮件摘要来自目标邮件的第一段。';
const noticePreview = ['Combined accessible label','\uE000','AR Notice',noticeSubject,'周三 12/2',noticeExcerpt,'已标记'].join('\n');
const savedNotice = {id:'list_470',title:'\uE000 · AR Notice · ' + noticeSubject,preview:noticePreview,
  sourceKey:'outlook:' + origin + ':conversation',sourceOrigin:origin};

function detailFixture(options = {}) {
  const location = {href: origin + '/mail/inbox/id/unrelated', pathname:'/mail/inbox/id/unrelated'};
  const calls = {search: [], clicked:[], waits:0};
  let searched = false, clicked = false;
  const subject = options.subject || noticeSubject;
  const oldText = options.oldText || '这是另一封同主题的邮件，仍在阅读窗显示。';
  const mailBody = options.body ?? (noticeExcerpt + '\n\n第二段包含完整收件安排和备注。');
  const head = element(subject);
  const bodySelector = s => s.includes('aria-label="Message body"');
  function readingBody(body, item, nested = false) {
    const wrap = element('', {getAttribute: k => k === 'data-itemid' ? item : null,
      querySelectorAll: s => s.includes('heading') ? [head] : []});
    const node = element(body, {closest: s => s.startsWith('[data-itemid]') ? wrap : null});
    if (!nested) return [node];
    const inside = element('仅内层签名');
    node.contains = n => n === inside;
    return [node, inside];
  }
  const pane = element('', {contains: () => true, querySelectorAll(s) {
    if (s.includes('heading')) return [head];
    if (!bodySelector(s)) return [];
    if (!clicked || options.stuck || calls.waits < (options.lag || 0)) return readingBody(oldText,'oldItem');
    if (options.threadBodies) return options.threadBodies.flatMap((s,i) => readingBody(s, 'thread-item-' + i));
    return options.duplicateBodies ? [...readingBody(mailBody,'one'),...readingBody(mailBody,'two')]
      : readingBody(mailBody,'targetItem',true);
  }});
  const row = (id) => element('AR Notice\n' + subject + '\n周三 12/2\n' + noticeExcerpt, {
    getAttribute:k => k === 'data-convid' ? id : null,
    click() {calls.clicked.push(id); clicked = true; location.pathname='/mail/inbox/id/'+id; location.href=origin+location.pathname;},
    querySelector: s => s.includes('subject') ? head : s.includes('sender') ? element('AR Notice') :
      s.includes('preview') ? element(noticeExcerpt) : null
  });
  const list = element('', {getAttribute:k => k === 'aria-label' ? 'Message List' : null, querySelectorAll(s) {
    if (!s.includes('role="option"')) return [];
    if (!searched && options.offscreen) return [row('unrelated')];
    return options.duplicateRows ? [row('conv1'),row('conv2')] : [row('conversation')];
  }});
  class Input {set value(v) {calls.search.push(v);} }
  const input = Object.assign(new Input(),element('',{getAttribute:()=>'搜索邮件', focus(){}, dispatchEvent(){}}));
  const button = element('搜索',{getAttribute:()=>'搜索',click(){searched=true;}});
  const document = {querySelectorAll: s => s.includes('ReadingPane') ? [pane] : s.startsWith('[data-app-section="MessageList"]') ? [list] :
    s.startsWith('input') ? [input] : s.startsWith('button') ? [button] : []};
  return {calls, select: () => row('conversation').click(), read: (mail,mode = {}) => vm.runInContext('(' + readOutlookDetail.toString() + ')(mail,origin,mode)',vm.createContext({
    URL, location, origin, document, mail, mode, HTMLInputElement:Input, Event:class {},
    getComputedStyle: () => ({visibility:'visible'}), setTimeout:fn => {calls.waits++;fn();}
  }))};
}

test('detail finds an offscreen historical card with literal punctuation, rejecting the stale same-subject pane', async () => {
  const f=detailFixture({offscreen:true,lag:5});
  const {mail}=await f.read(savedNotice);
  assert.equal(f.calls.clicked.join(','),'conversation');
  assert.equal(f.calls.search.length,1);
  assert.equal(mail.id,savedNotice.id);
  assert.equal(mail.subject,noticeSubject);
  assert.equal(mail.sourceKey,savedNotice.sourceKey);
  assert.ok(mail.body.endsWith('第二段包含完整收件安排和备注。'));
  assert.equal(mail.coverage,'body');
});

test('detail refuses a stuck reading pane, duplicate legacy matches, and ambiguous expanded messages',async () => {
  const stuck=detailFixture({stuck:true,oldText:noticeExcerpt + '\n旧邮件正文，开场白与新邮件相同。'});
  assert.equal((await stuck.read(savedNotice)).error,'OUTLOOK_DETAIL_MISSING');
  const legacy={...savedNotice,sourceKey:'dom_opaque'};
  const duplicates=detailFixture({duplicateRows:true});
  assert.equal((await duplicates.read(legacy)).error,'OUTLOOK_NONUNIQUE');
  assert.deepEqual(duplicates.calls.clicked,[]);
  const conversation=detailFixture({duplicateBodies:true});
  assert.equal((await conversation.read(savedNotice)).error,'OUTLOOK_BODY_AMBIGUOUS');
  const clean=detailFixture();
  assert.equal((await clean.read(legacy)).mail.sourceKey,legacy.sourceKey);
});

test('the seven-line pinned card uses the dated ARIA excerpt and canonical subject to verify its own body', async () => {
  const subject = '[Reminder] 18 Sep – Orientation sessions and advance registration for students';
  const sender = 'School Notice';
  const common = 'If you cannot view this email, please click HERE.';
  const distinctive = '親愛的參加者，請在指定地點領取本學期的工作坊教材，並攜帶註冊確認信。'.repeat(6).slice(0,208-common.length);
  const excerpt = common + ' ' + distinctive;
  assert.equal(excerpt.length,209);
  const aria = '已标记 已固定 ' + sender + ' ' + subject + ' 2026/9/17 ' + excerpt + '… 未选择任何对话';
  const preview = [aria,'SN',sender,'\uE001','\uE002','Red category',subject].join('\n');
  const saved = {...savedNotice,title:subject,subject,sender,preview};
  const target = common.replace('HERE.','\nHERE.') + '\n' + distinctive + '\n' + 'Synthetic additional paragraphs. '.repeat(130).trim();
  const neighbor = common + '\nDetails of a different orientation. '.repeat(60);
  const located = {opened:true,matchedStable:true,sourceOrigin:origin,sourceURL:origin+'/mail/inbox/id/conversation',
    conversationId:'conversation',subject:'Red category'};
  async function check(bodies,record=saved) {
    const f = detailFixture({subject,threadBodies:bodies}); f.select();
    return f.read(record,{mode:'opened',located});
  }
  for (const bodies of [[target],[neighbor,target],[target,neighbor]]) {
    const result=await check(bodies);
    assert.equal(result.mail?.body,target);
    assert.equal(result.mail.subject,subject);
    assert.equal(result.mail.sender,sender);
  }
  assert.equal((await check([neighbor])).error,'OUTLOOK_DETAIL_MISSING');
  assert.equal((await check([excerpt])).error,'OUTLOOK_DETAIL_INCOMPLETE');
  assert.equal((await check([target],{...saved,preview:preview.replace('已固定 '+sender, '已固定 Someone Else')})).error,'OUTLOOK_DETAIL_MISSING');
});

test('Chromium reads the nested full message for a pinned historical card and excludes its neighboring message', {skip:!process.env.POLYFLOW_TEST_CHROME}, async t => {
  const {default:puppeteer}=await import('../deploy/private-browser/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  const browser=await puppeteer.launch({executablePath:process.env.POLYFLOW_TEST_CHROME,headless:true,pipe:true});
  t.after(()=>browser.close());
  const page=await browser.newPage(), sourceURL=origin+'/mail/inbox/id/conversation';
  const subject='[Reminder] 18 Sep – distribution of workshop materials and student orientation confirmation';
  const sender='School Office', lead='If you cannot view this email, please click HERE.';
  const words='親愛的同學，請於本月指定日期前往集合地點領取教材並核对報名資料。完成確認後，您將收到分組安排及詳細流程。';
  const preview=['已标记 已固定 '+sender+' '+subject+' 2026/9/17 '+lead+' '+words+'… 未选择任何对话',
    'SO',sender,'\uE001','\uE002','Red category',subject].join('\n');
  const footer='Synthetic ending of the selected message.';
  const doc='<main aria-label="Reading Pane"><h1>'+subject+'</h1><article><span data-field="sender">'+sender+
    '</span><div aria-label="Message body"><p>'+lead+'</p><p>Different reminder in this same conversation.</p></div></article>'+
    '<article><span data-field="sender">'+sender+'</span><div aria-label="Message body"><div class="allowTextSelection"><p>'+
    lead.replace('HERE','<u>HERE</u>')+'</p><p>'+words+'</p><div><p>'+('Synthetic details. '.repeat(240))+footer+'</p></div></div></div></article></main>';
  await page.setRequestInterception(true);
  page.on('request',r=>r.respond({contentType:'text/html; charset=utf-8',body:doc}));
  await page.goto(sourceURL);
  const realm=page.mainFrame().isolatedRealm();
  const saved={...savedNotice,subject,title:subject,sender,preview};
  const located={opened:true,matchedStable:true,sourceOrigin:origin,sourceURL,conversationId:'conversation',subject};
  const result=await realm.evaluate(readOutlookDetail,saved,origin,{mode:'opened',located});
  assert.ok(result.mail?.body.endsWith(footer));
  assert.ok(result.mail.body.includes(words));
  assert.ok(!result.mail.body.includes('Different reminder'));
});

test('a conversation row can lead to the exact linked item but cannot stand in for a different linked item', async () => {
  const sourceURL = origin + '/mail/0/inbox/id/targetItem';
  const actual = await detailFixture().read({...savedNotice, sourceURL});
  assert.equal(actual.mail.sourceURL, sourceURL);
  const wrong = await detailFixture().read({...savedNotice, sourceURL: origin + '/mail/0/inbox/id/differentItem'});
  assert.equal(wrong.error, 'OUTLOOK_DETAIL_MISSING');
});

test('a located conversation still rejects an unchanged prior letter with the identical subject and opening paragraph', async () => {
  const fixture=detailFixture({stuck:true,oldText:noticeExcerpt+'\n旧信的结束。'});
  const {prior}=await fixture.read(savedNotice,{mode:'beforeLocate'});
  assert.equal(prior.length,1);
  assert.equal(prior[0].exactItem,false);
  assert.ok(!JSON.stringify(prior).includes(noticeExcerpt));
  fixture.select();
  const located={opened:true,sourceOrigin:origin,sourceURL:origin+'/mail/inbox/id/conversation',subject:noticeSubject,prior};
  assert.equal((await fixture.read(savedNotice,{mode:'opened',located})).error,'OUTLOOK_DETAIL_MISSING');
});

test('two siblings require a stable conversation route and a unique fixed preview anchor, even if the thread was already open', async () => {
  const lead='Dear students, please note the updated library training schedule for semester one.';
  const preview=lead+' The saved Outlook preview includes additional text around an inline chart.';
  const mail={...savedNotice,preview:noticePreview.replace(noticeExcerpt,preview)};
  const first=lead.slice(0,27)+' staff have announced a completely different arrangement.';
  const second=lead.slice(0,66)+'\nThe actual rendered chart ends with a diagram and the full closing paragraph. Another paragraph contains the complete training agenda and final registration deadline.';
  const located={opened:true,matchedStable:true,sourceOrigin:origin,sourceURL:origin+'/mail/inbox/id/conversation',subject:noticeSubject};
  const run=async (entries, proof=located) => {
    const fixture=detailFixture({threadBodies:entries}); fixture.select();
    const {prior}=await fixture.read(mail,{mode:'beforeLocate'});
    return fixture.read(mail,{mode:'opened',located:{...proof,prior}});
  };
  assert.equal((await run([first,second])).mail.body,second);
  assert.equal((await run([first,lead.slice(0,65)+'\nPartial display.'])).error,'OUTLOOK_DETAIL_INCOMPLETE');
  assert.equal((await run([first,second],{...located,matchedStable:false})).error,'OUTLOOK_DETAIL_MISSING');
  assert.equal((await run([first,second],{...located,sourceURL:origin+'/mail/id/other'})).error,'OUTLOOK_DETAIL_MISSING');
  // Both pass the fixed anchor: additional matching characters alone cannot pick the second.
  assert.equal((await run([lead.slice(0,50)+' Other note.',second])).error,'OUTLOOK_DETAIL_MISSING');
  assert.equal((await run([second])).error,'OUTLOOK_DETAIL_MISSING');
});

test('one detail request opens and closes its own fixed origin page, keeps long text and allows a retry',async t => {
  const attempted=[], errors=['OUTLOOK_DETAIL_MISSING',null];
  const log=t.mock.method(console,'warn',()=>{});
  const whole='A'.repeat(40000)+'\n题目里的 <div> 标签。\n正文最后一句。';
  let closed=0;
  const browser={pages: async()=>[],async newPage() {
    const error=errors.shift();
    return {goto: async url=>attempted.push(url),url:()=>origin+'/mail/',close: async()=>{closed++;},
      mainFrame:()=>({isolatedRealm:()=>({evaluate:async (fn,mail,sourceOrigin,options)=>{
        if (fn===locateOriginalMail) return {opened:true,sourceOrigin,sourceURL:origin+'/mail/id/c1',subject:noticeSubject};
        assert.equal(fn,readOutlookDetail);
        if (options?.mode==='beforeLocate') return {prior:[]};
        if (options?.mode==='diagnose') return {metrics:{rows:3,matchingHeadings:1,locatorOpened:true,other:'must not leak',panes:'PRIVATE'}};
        assert.equal(options.mode,'opened');
        assert.equal(options.located.subject,noticeSubject);
        return error ? {error} : {mail:{...mail,sourceOrigin,body:whole,coverage:'body'}};
      }})})};
  }};
  await assert.rejects(runMailBrowser(browser,'/outlook/detail',{mail:savedNotice}),e=>e.code==='OUTLOOK_DETAIL_MISSING');
  const result=await runMailBrowser(browser,'/outlook/detail',{mail:savedNotice});
  assert.equal(log.mock.calls.length,1);
  assert.deepEqual(JSON.parse(log.mock.calls[0].arguments[0].replace('outlook_detail_dom ','')),
    {existingPage:false,measured:true,rows:3,matchingHeadings:1,locatorOpened:true});
  assert.equal(result.mail.body,whole);
  assert.equal(result.mail.bodyComplete,true);
  assert.deepEqual(attempted,[origin+'/mail/',origin+'/mail/']);
  assert.equal(closed,2);
  await assert.rejects(runMailBrowser(browser,'/outlook/detail',{mail:{...savedNotice,sourceOrigin:'https://wrong.invalid'}}),e=>e.code==='OUTLOOK_SOURCE_ORIGIN');
  assert.equal(closed,2);
});

test('DOM batch fallback keeps a preview when the previously open body survives a row click', async () => {
  const header = element('课程通知');
  const excerpt = element('两封邮件出现相同开头。');
  const oldOwner = element('', {getAttribute: n => n === 'data-itemid' ? 'old' : null});
  const oldBody = element(excerpt.innerText + '\n不属于所选邮件的旧结尾。', {
    closest: s => s.startsWith('[data-itemid]') ? oldOwner : null
  });
  const pane = element('', {querySelectorAll: s => s.includes('heading') ? [header] : [oldBody]});
  const row = element('教师\n课程通知\n两封邮件出现相同开头。', {
    matches: () => true, getAttribute: n => n === 'data-itemid' ? 'new' : null,
    querySelector: s => s.includes('subject') ? header : s.includes('preview') ? excerpt : null, click() {}
  });
  const list=element('', {isConnected:true,scrollTop:0, clientHeight:400, scrollHeight:400,
    getAttribute:n => n === 'aria-label' ? 'Message List' : null, querySelectorAll:s => s.includes('role="option"') ? [row] : []});
  const doc={querySelectorAll: () => [list],querySelector:()=>pane};
  const location={origin,hostname:new URL(origin).hostname,protocol:'https:',pathname:'/mail/inbox/id/old'};
  const context=vm.createContext({location,origin,document:doc,getComputedStyle:()=>({visibility:'visible'}),
    Event:class {},setTimeout:fn=>fn()});
  const out=await vm.runInContext('('+collectOutlookFromTop.toString()+')(1,origin)',context);
  assert.equal(out.items[0].body,'');
  assert.equal(out.items[0].coverage,'preview');
  assert.equal(out.items[0].sourceURL,undefined);
});

test('a 3519-character letter beats its 95-character title-only sibling only with independent excerpt evidence', async () => {
  const subject='Academic Registry notice for the forthcoming semester and course registration'.padEnd(77, '!');
  const excerpt=(subject+' Students must complete the training in the computer laboratory. Bring the printed confirmation. Registration closes before midnight on Thursday, and the assessment follows next month.').slice(0,209);
  const short=(subject+'\nOpen this notice.').padEnd(95,'!');
  const words=excerpt.slice(87,127)+'\nAfter this instruction, '+excerpt.slice(144,184);
  const candidate=('Opening notes: '+excerpt.slice(0,38)+' (translated).\n'+words+'\n'+'The remainder of the notice. '.repeat(150)).slice(0,3519);
  assert.deepEqual([subject.length,excerpt.length,candidate.length,short.length],[77,209,3519,95]);
  const mail={...savedNotice,title:'图标 · AR Notice · '+subject,preview:['Combined label','图标','AR Notice',subject,'周三 12/2',excerpt,'Flag'].join('\n')};
  const located={opened:true,matchedStable:true,sourceOrigin:origin,sourceURL:origin+'/mail/inbox/id/conversation',subject};
  const run=async (bodies) => {
    const f=detailFixture({subject,threadBodies:bodies}); f.select();
    const {prior}=await f.read(mail,{mode:'beforeLocate'});
    return f.read(mail,{mode:'opened',located:{...located,prior}});
  };
  assert.equal((await run([candidate,short])).mail.body,candidate);
  assert.equal((await run([short,candidate])).mail.body,candidate);
  assert.ok((await run(['A'.repeat(3519),short])).error);
  assert.ok((await run([candidate,'Another version. '+candidate,short])).error);
});
