import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { collectOutlook, locateOriginalMail, runMailBrowser } from '../server/browser-mail-reader.mjs';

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
