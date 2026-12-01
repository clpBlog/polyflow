import { createHash } from "node:crypto";
import { ApiError } from "./http.mjs";
import { outlookOrigins } from "./mail-reader-state.mjs";

export const readerBrowserPaths = ["/outlook/scan", "/outlook/current", "/outlook/locate"];
export const mailBrowserMessages = Object.freeze({
  "OUTLOOK_ROUTE": "请在 Outlook 邮件网页中使用。",
  "OUTLOOK_BODY_MISSING": "未找到已打开的邮件正文。请先在 Outlook 点开一封邮件，或直接点“扫描服务器 Outlook”批量采集列表。",
  "OUTLOOK_BODY_AMBIGUOUS": "当前展开了多个邮件正文。请折叠其他邮件，只保留要翻译的一封，或使用“粘贴邮件”。",
  "OUTLOOK_BODY_LIMIT": "正文超过 40,000 字符，请分段粘贴处理。",
  "OUTLOOK_LIST_MISSING": "未识别到邮件列表。请打开 Outlook 收件箱并等待加载，或使用“读取当前邮件”。",
  "OUTLOOK_ORIGINAL_ROUTE": "请在 Outlook 邮件网页打开原邮件。",
  "OUTLOOK_SOURCE_ORIGIN": "这封邮件来自另一个 Outlook 网站，请先切换回原邮箱标签页。",
  "OUTLOOK_SOURCE_URL": "邮件链接无效，请重新采集。",
  "OUTLOOK_SOURCE_KEY": "请切换回采集这封邮件时使用的 Outlook 网站。",
  "OUTLOOK_NO_IDENTITY": "没有这封邮件的定位信息，请从 Outlook 重新采集。",
  "OUTLOOK_RETURN_LIST": "请先打开原来的 Outlook 邮件列表，再点击“打开原邮件”。",
  "OUTLOOK_NONUNIQUE": "发现多个相同预览，无法确定唯一原邮件，请重新采集该邮件。",
  "OUTLOOK_LOADING": "已选中匹配邮件，但正文仍未确认加载完成。请查看 Outlook 阅读窗格。",
  "OUTLOOK_SUBJECT_MISSING": "缺少搜索所需的主题，请重新采集这封邮件。",
  "OUTLOOK_SEARCH_MISSING": "未找到 Outlook 搜索框，请回到邮件页面重试。",
  "OUTLOOK_SEARCH_EMPTY": "搜索未能唯一定位原邮件。请查看 Outlook 搜索结果，或重新采集该邮件；不会自动打开不确定的匹配。",
  "OUTLOOK_TAB_REQUIRED": "请先在服务器 Chrome 打开并登录 Outlook 邮箱页面。",
  "OUTLOOK_CHANGED": "Outlook 页面已变动，请等页面加载完成后重试。"
});

// Adapted from the owner’s Mail Reader extension. Both DOM operations execute in Chrome’s isolated realm.
export async function collectOutlook(mode, limit = 100, expectedOrigin) {
  try {
    const hosts = ['outlook.office365.com', 'outlook.office.com', 'outlook.live.com', 'outlook.cloud.microsoft'];
    if (location.origin !== expectedOrigin || location.port || location.protocol !== 'https:' || !hosts.includes(location.hostname) || !/^\/mail(?:\/|$)/.test(location.pathname)) throw new Error('OUTLOOK_ROUTE');
    const clean = s => (s || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden],[inert],[aria-hidden="true"]');
    const text = e => clean(e?.innerText || e?.textContent || '');
    const delay = ms => new Promise(r => setTimeout(r, ms));
    const lists = [...document.querySelectorAll('[role="listbox"], [role="grid"], [role="treegrid"], [data-app-section="MessageList"]')].filter(visible);
    const list = lists.find(e => /message|mail|邮件|郵件|邮件列表|消息列表/i.test(e.getAttribute('aria-label') || ''))
      || lists.find(e => e.getAttribute('data-app-section') === 'MessageList')
      || lists.find(e => e.querySelector('[data-convid], [data-itemid], [data-item-id]'))
      || lists.find(e => e.querySelectorAll('[role="option"]').length > 1);
    const rows = () => {
      if (!list) return [];
      const direct = [...list.querySelectorAll('[role="option"], [data-convid], [data-itemid], [data-item-id]')].filter(visible);
      const items = direct.length ? direct : [...list.querySelectorAll('[role="row"]')].filter(e =>
        visible(e) && !e.matches?.('[role="columnheader"], [role="rowheader"]') && text(e).split('\n').filter(Boolean).length >= 2);
      return items.filter((e, i, all) => !all.some((parent, j) => i !== j && parent.contains(e)));
    };
    const rowMail = row => {
      const snippet = text(row).slice(0, 6000);
      const label = clean(row.getAttribute('aria-label')).slice(0, 6000);
      const lines = snippet.split('\n').filter(Boolean);
      const idNode = row.matches?.('[data-convid], [data-itemid], [data-item-id]') ? row : row.querySelector?.('[data-convid], [data-itemid], [data-item-id]');
      const stable = idNode?.getAttribute('data-itemid') || idNode?.getAttribute('data-item-id') || idNode?.getAttribute('data-convid');
      const titleNode = row.querySelector('[data-testid="message-subject"], [data-testid="subject"], [class*="Subject"], [class*="subject"]');
      return { sourceKey: stable ? `outlook:${location.origin}:${stable}` : `row:${label || snippet}`,
        title: text(titleNode) || lines.slice(0, 3).join(' · ').slice(0, 220) || label.slice(0, 220),
        sender: '', date: '', preview: [label, snippet].filter(Boolean).join('\n').slice(0, 6000),
        body: '', sourceOrigin: location.origin, coverage: 'preview', capturedAt: new Date().toISOString() };
    };

    if (mode === 'current') {
      // Fail closed: never use the whole page as the mail body or capture a compose box.
      const eligible = e => visible(e) && !e.closest('[contenteditable]:not([contenteditable="false"]),[role="textbox"],form') && !e.querySelector('[contenteditable]:not([contenteditable="false"]),[role="textbox"],textarea') && !list?.contains(e) && text(e).length > 0;
      // Outlook uses allowTextSelection for sender/header UI as well as bodies.
      // Prefer its explicit accessible body label instead of treating those
      // unrelated text areas as additional messages.
      const selectors = [
        '[aria-label="邮件正文"], [aria-label="郵件本文"], [aria-label="郵件內文"], [aria-label="Message body"], [data-testid="message-body"]',
        '[role="document"]',
        '.allowTextSelection, .x_readmsgbody'
      ];
      const bodies = selectors.map(selector => [...document.querySelectorAll(selector)].filter(eligible)).find(nodes => nodes.length) || [];
      const unique = bodies.filter((e, i, all) => !all.some((parent, j) => i !== j && parent.contains(e)));
      if (!unique.length) throw new Error('OUTLOOK_BODY_MISSING');
      if (unique.length > 1) throw new Error('OUTLOOK_BODY_AMBIGUOUS');
      const bodyNode = unique[0];
      const body = text(bodyNode);
      if (body.length > 40000) throw new Error('OUTLOOK_BODY_LIMIT');
      const pane = bodyNode.closest('[aria-label*="阅读"], [aria-label*="Reading"]') || bodyNode.closest('[role="main"]');
      const heading = pane ? [...pane.querySelectorAll('[role="heading"], h1, h2, h3')].filter(visible).find(e => !list?.contains(e)) : null;
      // Never associate the reading pane with a selected list row: Outlook may still be loading a different message.
      const header = bodyNode.parentElement;
      const time = header?.querySelector('time');
      return { mails: [{ sourceKey: `body:${location.href}:${body}`, title: text(heading) || document.title.replace(/\s*[-–|]\s*Outlook.*$/i, '') || '当前邮件',
        sender: '', date: time?.getAttribute('datetime') || text(time), preview: '', body,
        sourceOrigin: location.origin, sourceURL: /\/id\/[^/]+/.test(location.pathname) ? location.href : '',
        coverage: 'body', capturedAt: new Date().toISOString() }],
        note: '已采集页面当前渲染的正文；折叠内容、图片文字和附件未读取。请预览核对标题与正文。' };
    }

    if (!list || !rows().length) throw new Error('OUTLOOK_LIST_MISSING');
    let scroller = list;
    const canScroll = e => e.scrollHeight > e.clientHeight + 30 && /(auto|scroll)/.test(getComputedStyle(e).overflowY);
    if (!canScroll(scroller)) {
      scroller = [...list.querySelectorAll('*')].find(canScroll) || list;
      if (!canScroll(scroller)) {
        let parent = list.parentElement;
        while (parent && parent !== document.body) {
          if (canScroll(parent)) { scroller = parent; break; }
          parent = parent.parentElement;
        }
      }
    }
    const start = scroller.scrollTop;
    const found = new Map();
    let unchanged = 0;
    const initialURL = location.href;
    let interrupted = false;
    try {
      for (let i = 0; i < 35 && found.size < limit; i++) {
        if (!list.isConnected || location.href !== initialURL) { interrupted = true; break; }
        const before = found.size;
        for (const row of rows()) {
          const m = rowMail(row);
          if (m.preview && m.title && found.size < limit) found.set(m.sourceKey, m);
        }
        unchanged = found.size === before ? unchanged + 1 : 0;
        if (mode === 'visible' || unchanged >= 3 || found.size >= limit) break;
        scroller.scrollTop += Math.max(200, scroller.clientHeight * 0.75);
        await delay(500);
      }
    } finally { if (scroller.isConnected && location.href === initialURL) scroller.scrollTop = start; }
    return { mails: [...found.values()], note: `已采集 ${found.size} 条列表预览（从当前滚动位置开始，最多 ${limit} 条），不是完整邮箱或邮件正文。${interrupted ? '页面切换，扫描已提前停止。' : ''}` };
  } catch (error) { return { error: error.message || 'OUTLOOK_CHANGED' }; }
}

// Runs in the Outlook page's isolated world. No mail text is sent to an API.
export async function locateOriginalMail(mail, expectedOrigin) {
  const hosts = ['outlook.office365.com', 'outlook.office.com', 'outlook.live.com', 'outlook.cloud.microsoft'];
  const valid = value => {
    try { const u = new URL(value); return u.protocol === 'https:' && !u.port && hosts.includes(u.hostname) && /^\/mail(?:\/|$)/.test(u.pathname) && !u.username && !u.password; }
    catch { return false; }
  };
  if (location.origin !== expectedOrigin || !valid(location.href)) return { error: 'OUTLOOK_ORIGINAL_ROUTE' };
  const normalize = value => String(value || '').replace(/[\uE000-\uF8FF]/g, '').replace(/(?:未读|未讀|Unread)/gi, '').trim().replace(/^(?:(?:已折叠|已展开|已摺疊|已展開|Collapsed|Expanded|已选择|已選取|Selected|带附件|帶附件|Has attachments)\s*)+/gi, '').replace(/\s+/g, ' ').trim();
  const text = e => (e?.innerText || e?.textContent || '').trim();
  const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[aria-hidden="true"]');
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  if (mail.sourceOrigin && mail.sourceOrigin !== location.origin) return { error: 'OUTLOOK_SOURCE_ORIGIN' };
  if (mail.sourceURL) {
    if (!valid(mail.sourceURL) || new URL(mail.sourceURL).origin !== location.origin || !/\/id\/[^/]+|\/deeplink\/read\//.test(new URL(mail.sourceURL).pathname)) return { error: 'OUTLOOK_SOURCE_URL' };
  }
  const prefix = `outlook:${location.origin}:`;
  if (mail.sourceKey?.startsWith('outlook:') && !mail.sourceKey.startsWith(prefix)) return { error: 'OUTLOOK_SOURCE_KEY' };
  const linkID = mail.sourceURL ? decodeURIComponent(new URL(mail.sourceURL).pathname.split('/id/')[1] || '') : '';
  const stableID = mail.sourceKey?.startsWith(prefix) ? mail.sourceKey.slice(prefix.length) : linkID;
  const expected = normalize(mail.preview || mail.body);
  const expectedLabel = normalize((mail.preview || '').split('\n')[0]);
  const expectedTitle = normalize(mail.title);
  if (!stableID && (!expected || !expectedTitle)) return { error: 'OUTLOOK_NO_IDENTITY' };
  const getList = () => {
    const lists = [...document.querySelectorAll('[role="listbox"], [role="grid"], [role="treegrid"], [data-app-section="MessageList"]')].filter(visible);
    return lists.find(e => /message|mail|邮件|郵件|邮件列表|消息列表/i.test(e.getAttribute('aria-label') || ''))
      || lists.find(e => e.getAttribute('data-app-section') === 'MessageList')
      || lists.find(e => e.querySelector('[data-convid], [data-itemid], [data-item-id]'));
  };
  let list = getList();
  if (!list) return { error: 'OUTLOOK_RETURN_LIST' };
  const rows = () => [...list.querySelectorAll('[role="option"], [data-convid], [data-itemid], [data-item-id]')].filter(visible)
    .filter((e, i, all) => !all.some((parent, j) => i !== j && parent.contains(e)));
  function matches(row) {
    const idNodes = [row, ...row.querySelectorAll('[data-convid], [data-itemid], [data-item-id]')];
    if (stableID) return idNodes.some(n => n.getAttribute('data-convid') === stableID || n.getAttribute('data-itemid') === stableID || n.getAttribute('data-item-id') === stableID);
    const snippet = text(row), label = row.getAttribute('aria-label') || '';
    const preview = normalize([label, snippet].filter(Boolean).join('\n'));
    // Selection/hover replaces avatar text with icons. The accessible label
    // retains sender, subject, date and snippet, so compare it independently.
    // Never fall back to subject-only matching for repeated reminders.
    // Outlook search inserts punctuation at paragraph boundaries and shortens
    // the snippet. Compare the full available letter/digit sequence, not an
    // arbitrary prefix that might contain only a long subject and disclaimer.
    const comparable = value => normalize(value).replace(/(?:未选择任何对话|未選取任何交談|No conversation selected)$/i, '').replace(/[\p{P}\p{Z}\s]/gu, '');
    const normalizedLabel = comparable(label), originalLabel = comparable(expectedLabel);
    const shared = Math.min(originalLabel.length, normalizedLabel.length);
    return (preview.length >= 40 && preview === expected)
      || (expectedLabel.length >= 80 && normalizedLabel === originalLabel)
      || (shared >= 120 && originalLabel.slice(0, shared) === normalizedLabel.slice(0, shared));
  }
  // Outlook conversation URLs may redirect to the inbox on a full reload.
  // Use its indexed search and validate the identity without reloading or scrolling.
  let searching = false;
  for (let step = 0; step < 30; step++) {
    list = getList();
    if (!list) { await pause(400); continue; }
    const candidates = rows().filter(matches);
    if (candidates.length > 1) return { error: 'OUTLOOK_NONUNIQUE' };
    if (candidates.length === 1) {
      const row = candidates[0];
      const rowText = normalize(text(row));
      const idNode = [row, ...row.querySelectorAll('[data-convid], [data-itemid], [data-item-id]')].find(n =>
        n.hasAttribute('data-itemid') || n.hasAttribute('data-item-id') || n.hasAttribute('data-convid'));
      const id = idNode?.getAttribute('data-itemid') || idNode?.getAttribute('data-item-id') || idNode?.getAttribute('data-convid');
      row.click();
      for (let attempt = 0; attempt < 24; attempt++) {
        await pause(250);
        const pane = document.querySelector('[aria-label="阅读窗格"], [aria-label="Reading Pane"], [aria-label="Reading pane"]');
        const heading = pane && [...pane.querySelectorAll('[role="heading"],h1,h2,h3')].filter(visible)[0];
        const subject = normalize(text(heading));
        if (subject && (rowText.includes(subject) || expectedTitle.includes(subject)) && /\/id\//.test(location.pathname)) {
          return { opened: true, sourceURL: location.href, sourceOrigin: location.origin,
            sourceKey: id ? `${prefix}${id}` : mail.sourceKey, subject };
        }
      }
      return { error: 'OUTLOOK_LOADING' };
    }
    if (!searching) {
      const rawLines = (mail.preview || '').split('\n').slice(1).map(normalize).filter(Boolean);
      const dateBoundary = expectedLabel.search(/(?:周[一二三四五六日天]|星期[一二三四五六日天]|今天|昨天|Today|Yesterday|Mon|Tue|Wed|Thu|Fri|Sat|Sun|20\d{2}[\/-]\d)/i);
      const header = dateBoundary > 0 ? expectedLabel.slice(0, dateBoundary) : expectedLabel;
      const candidates = rawLines.filter(line => line.length > 6 && line.length <= 240 && header.includes(line));
      const subject = mail.subject || candidates.at(-1) || expectedTitle.split(' · ').filter(part => part.length > 6).at(-1);
      if (!subject) return {error:'OUTLOOK_SUBJECT_MISSING'};
      const input = [...document.querySelectorAll('input[role="combobox"], input[aria-label]')]
        .find(e => visible(e) && /搜索|搜尋|Search/i.test(e.getAttribute('aria-label') || e.getAttribute('placeholder') || ''));
      if (!input) return {error:'OUTLOOK_SEARCH_MISSING'};
      const query = `"${subject.replace(/["\\]/g, ' ').trim()}"`;
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, query);
      input.dispatchEvent(new Event('input', {bubbles:true}));
      input.dispatchEvent(new Event('change', {bubbles:true}));
      await pause(150);
      const searchButton = [...document.querySelectorAll('button,[role="button"]')]
        .find(e => visible(e) && /^(搜索|搜尋|Search)$/.test(e.getAttribute('aria-label') || text(e)));
      if (searchButton) searchButton.click();
      else {
        input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));
        input.dispatchEvent(new KeyboardEvent('keyup', {key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));
      }
      searching = true;
    }
    await pause(400);
  }
  return { error: 'OUTLOOK_SEARCH_EMPTY' };
}

function browserFailure(code) {
  const safeCode = Object.hasOwn(mailBrowserMessages, code) ? code : "OUTLOOK_CHANGED";
  return new ApiError(409, safeCode, mailBrowserMessages[safeCode]);
}

function probeOutlookTab() {
  const clean = s => (s || "").trim();
  const shown = e => Boolean(e && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && !e.closest('[hidden],[inert],[aria-hidden="true"]'));
  const isVisibleTab = document.visibilityState === "visible";
  const hasFocus = typeof document.hasFocus === "function" && document.hasFocus();
  const bodyNodes = [...document.querySelectorAll(
    '[aria-label="邮件正文"], [aria-label="郵件本文"], [aria-label="郵件內文"], [aria-label="Message body"], [data-testid="message-body"], [role="document"]'
  )].filter(e => shown(e) && clean(e.innerText || e.textContent).length > 0 && !e.closest('[contenteditable]:not([contenteditable="false"]),[role="textbox"],form'));
  const listNodes = [...document.querySelectorAll('[role="listbox"], [role="grid"], [role="treegrid"], [data-app-section="MessageList"]')]
    .filter(e => shown(e) && (
      /message|mail|邮件|郵件|邮件列表|消息列表/i.test(e.getAttribute("aria-label") || "") ||
      e.getAttribute("data-app-section") === "MessageList" ||
      e.querySelector('[data-convid], [data-itemid], [data-item-id], [role="option"]')
    ));
  return {
    origin: location.origin,
    isVisibleTab,
    hasFocus,
    hasIdRoute: /\/id\/[^/]+|\/deeplink\/read\//i.test(location.pathname),
    hasBody: bodyNodes.length > 0,
    hasList: listNodes.length > 0
  };
}

async function pickOutlookPage(pages, path, input) {
  if (!pages.length) throw browserFailure("OUTLOOK_TAB_REQUIRED");
  if (pages.length === 1) {
    if (typeof pages[0].bringToFront === "function") {
      await pages[0].bringToFront().catch(() => {});
      await new Promise(r => setTimeout(r, 80));
    }
    return pages[0];
  }
  const sourceOrigin = path === "/outlook/locate" ? input?.mail?.sourceOrigin || "" : "";
  const pool = sourceOrigin ? pages.filter(p => new URL(p.url()).origin === sourceOrigin) : [];
  const candidates = pool.length ? pool : pages;
  if (candidates.length === 1) {
    if (typeof candidates[0].bringToFront === "function") {
      await candidates[0].bringToFront().catch(() => {});
      await new Promise(r => setTimeout(r, 80));
    }
    return candidates[0];
  }
  const probed = await Promise.all(candidates.map(async (page, index) => {
    let info = { isVisibleTab: false, hasFocus: false, hasIdRoute: false, hasBody: false, hasList: false };
    try {
      const evaluated = await page.mainFrame().isolatedRealm().evaluate(probeOutlookTab);
      if (evaluated && typeof evaluated === "object") info = { ...info, ...evaluated };
    } catch {}
    let score = index;
    if (path === "/outlook/current") {
      score += (info.isVisibleTab && info.hasBody ? 1000 : 0) + (info.hasBody ? 600 : 0) +
        (info.isVisibleTab ? 300 : 0) + (info.hasFocus ? 80 : 0) + (info.hasIdRoute ? 40 : 0);
    } else if (path === "/outlook/locate") {
      score += (info.isVisibleTab && info.hasList ? 1000 : 0) + (info.hasList ? 500 : 0) + (info.isVisibleTab ? 300 : 0);
    } else {
      score += (info.isVisibleTab && info.hasList ? 1000 : 0) + (info.isVisibleTab ? 500 : 0) +
        (info.hasList ? 350 : 0) + (info.hasFocus ? 80 : 0);
    }
    return { page, info, score };
  }));
  probed.sort((a, b) => b.score - a.score);
  const chosen = probed[0];
  if (!chosen.info.isVisibleTab && typeof chosen.page.bringToFront === "function") {
    await chosen.page.bringToFront().catch(() => {});
    await new Promise(r => setTimeout(r, 80));
  }
  return chosen.page;
}

export async function runMailBrowser(browser, path, input) {
  if (!readerBrowserPaths.includes(path)) throw browserFailure("OUTLOOK_CHANGED");
  const pages = (await browser.pages()).filter(page => {
    if (!URL.canParse(page.url())) return false;
    const u = new URL(page.url());
    return outlookOrigins.has(u.origin) && !u.username && !u.password && /^\/mail(?:\/|$)/i.test(u.pathname);
  });
  const page = await pickOutlookPage(pages, path, input);
  const origin = new URL(page.url()).origin;
  const realm = page.mainFrame().isolatedRealm();
  if (path === "/outlook/locate") {
    if (!input?.mail || typeof input.mail.title !== "string") throw browserFailure("OUTLOOK_NO_IDENTITY");
    const result = await realm.evaluate(locateOriginalMail, input.mail, origin);
    if (!result?.opened) throw browserFailure(result?.error);
    await page.bringToFront();
    return { opened: true };
  }
  if (path === "/outlook/scan" && ![30, 100, 200].includes(input?.limit)) {
    throw browserFailure("OUTLOOK_CHANGED");
  }
  const result = await realm.evaluate(collectOutlook, path === "/outlook/scan" ? "scan" : "current", input?.limit || 1, origin);
  if (result?.error || !Array.isArray(result?.mails)) throw browserFailure(result?.error);
  for (const mail of result.mails) {
    // Keep stable Outlook row IDs. Content-based keys need not repeat the entire
    // captured body in backups and across the Unix socket.
    if (mail.sourceKey?.startsWith("body:") || mail.sourceKey?.startsWith("row:")) {
      mail.sourceKey = "capture:" + createHash("sha256").update(mail.sourceKey).digest("hex");
    }
  }
  return result;
}
