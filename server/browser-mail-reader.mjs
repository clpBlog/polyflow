import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ApiError } from "./http.mjs";
import { readPriorityInbox } from "./outlook-priority.mjs";
import { outlookOrigins, readerBodyLimit, safeOutlookURL } from "./mail-reader-state.mjs";

const outlookPythonParser = fileURLToPath(new URL("../bridge/server_outlook_reader.py", import.meta.url));
const owaAuthStore = globalThis.__polyflowOwaAuth || (globalThis.__polyflowOwaAuth = new Map());
const watchedPages = new WeakSet();
const owaAuthHeaderNames = ["authorization", "x-anchormailbox", "x-owa-sessionid", "x-owa-hosted-ux", "x-routingparameter-sessionkey"];

export const readerBrowserPaths = ["/outlook/scan", "/outlook/crawl", "/outlook/current", "/outlook/locate", "/outlook/detail"];
export const mailBrowserMessages = Object.freeze({
  "OUTLOOK_ROUTE": "请在 Outlook 邮件网页中使用。",
  "OUTLOOK_LOGIN_REQUIRED": "服务器 Chrome 中的 Outlook 登录状态已过期，请点右上角「打开服务器 Chrome」登录后重试。",
  "OUTLOOK_PRIORITY_LIST": "Outlook 收件箱尚未完整显示。请稍后重试，已保存的重点邮件会保留。",
  "OUTLOOK_BODY_MISSING": "未找到已打开的邮件正文。请先在 Outlook 点开一封邮件，或直接点“爬取服务器 Outlook”批量采集。",
  "OUTLOOK_BODY_AMBIGUOUS": "当前展开了多个邮件正文。请折叠其他邮件，只保留要翻译的一封，或使用“粘贴邮件”。",
  "OUTLOOK_BODY_LIMIT": "正文超过此读取方式的长度上限，请分段粘贴处理。",
  "OUTLOOK_DETAIL_MISSING": "还未在 Outlook 阅读窗中核实这封邮件的完整正文，请稍后重试。",
  "OUTLOOK_DETAIL_INCOMPLETE": "已定位这封邮件，但 Outlook 阅读窗只返回了部分内容。请展开原邮件后重试。",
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
  "OUTLOOK_CRAWL_FAILED": "Python 暂时未能完成 Outlook 邮件爬取，请确认服务器 Chrome 已打开收件箱后重试。",
  "OUTLOOK_CHANGED": "Outlook 页面已变动，请等页面加载完成后重试。"
});

// Adapted from the owner’s Mail Reader extension. Both DOM operations execute in Chrome’s isolated realm.
export async function collectOutlook(mode, limit = 100, expectedOrigin, requireVisible = false) {
  try {
    const hosts = ['outlook.office365.com', 'outlook.office.com', 'outlook.live.com', 'outlook.cloud.microsoft'];
    if (location.origin !== expectedOrigin || location.port || location.protocol !== 'https:' || !hosts.includes(location.hostname) || !/^\/mail(?:\/|$)/.test(location.pathname)) throw new Error('OUTLOOK_ROUTE');
    const clean = s => (s || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden],[inert],[aria-hidden="true"]');
    const text = e => clean(e?.innerText || e?.textContent || '');
    const delay = ms => new Promise(r => setTimeout(r, ms));
    const lists = [...document.querySelectorAll('[role="listbox"], [role="grid"], [role="treegrid"], [role="list"][aria-label], [data-app-section="MessageList"]')].filter(visible);
    const list = lists.find(e => /message|mail|邮件|郵件|邮件列表|消息列表/i.test(e.getAttribute('aria-label') || ''))
      || lists.find(e => e.getAttribute('data-app-section') === 'MessageList')
      || lists.find(e => e.querySelector('[data-convid], [data-itemid], [data-item-id]'))
      || lists.find(e => e.querySelectorAll('[role="option"]').length > 1);
    const rows = () => {
      if (!list) return [];
      const direct = [...list.querySelectorAll('[role="option"], [role="listitem"], [data-convid], [data-itemid], [data-item-id]')].filter(visible);
      const items = direct.length ? direct : [...list.querySelectorAll('[role="row"]')].filter(e =>
        visible(e) && !e.matches?.('[role="columnheader"], [role="rowheader"]') && text(e).split('\n').filter(Boolean).length >= 2);
      return items.filter((e, i, all) => !all.some((parent, j) => i !== j && parent.contains(e)));
    };
    // Priority scans are opt-in on desktop. Never infer status from the
    // subject, preview, or the presence of an inactive "Flag" action.
    const inboxPriority = ['inboxPriority','inboxFlagged','inboxImportant','inboxVisible'].includes(mode);
    const priority = mode === 'priority' || inboxPriority;
    const flagged = /^(?:flagged(?: (?:messages?|mail))?|已(?:标记|標記|加旗标|加上旗標|標幟)(?:的?[邮郵]件)?)$/i;
    function filtered() {
      return [...document.querySelectorAll('button,[role="button"],[aria-checked="true"],[aria-selected="true"],[aria-pressed="true"],[aria-current="page"]')].some(node => {
        if (!visible(node) || list?.contains(node) || node.closest('article,[role="article"],[role="document"],[data-app-section="ReadingPane"],[aria-label*="Reading"],[aria-label*="阅读"],[aria-label*="閱讀"],[contenteditable]')) return false;
        const label = clean(node.getAttribute('aria-label') || text(node) || node.getAttribute('title'));
        const filter = /^(?:filter(?:ed)?(?: by)?|筛选(?:条件)?|篩選(?:條件)?)(?:\s*[:：,(（-]\s*|\s+)(.+?)\s*[)）]?$/i.exec(label);
        if (filter && flagged.test(filter[1])) return true;
        const active = ['aria-checked', 'aria-selected', 'aria-pressed'].some(attr => node.getAttribute(attr) === 'true') || node.getAttribute('aria-current') === 'page';
        return active && flagged.test(label) && (['menuitemradio', 'menuitemcheckbox', 'treeitem', 'tab'].includes(node.getAttribute('role')) || node.closest('[role="menu"],[role="toolbar"],[role="navigation"],nav'));
      });
    }
    const onlyFlagged = priority && filtered();
    const subjectSelector = '[data-field="subject"],[data-testid="message-subject"],[data-testid="subject"],[data-testid="messageSubject"],[role="heading"],[class*="Subject"],[class*="subject"]';
    const senderSelector = '[data-field="sender"],[data-testid="message-sender"],[data-testid="senderName"]';
    const contentSelector = subjectSelector + ',' + senderSelector + ',[data-field="preview"],[data-testid="message-preview"],[data-testid="messagePreview"],[data-category],[data-testid*="categor" i],[class*="categor" i]';
    const flagState = s => flagged.test(s) || /^(?:flagged for follow[- ]?up|此(?:邮件|郵件)已(?:标记|標記)(?:为跟进|以供後續追蹤)?)$/i.test(s);
    const clearFlag = /^(?:unflag(?: (?:this |the )?(?:message|conversation|email))?|(?:remove|clear) (?:the )?(?:follow[- ]?up )?flag|(?:取消|清除|移除)(?:此(?:邮件|郵件)的?)?(?:标记|標記|旗标|旗標))$/i;
    const addFlag = /^(?:flag(?: (?:this |the )?(?:message|conversation|email))?(?: for follow[- ]?up)?|add (?:a )?flag|(?:标记|標記)(?:邮件|郵件)?|(?:添加|加上|设置|設定)(?:旗标|旗標))$/i;
    const filledFlag = /^flag(?:\d+)?(?:filled|solid)$/i;
    const highImportance = /^(?:HighImportance|ImportanceHigh|high (?:importance|priority)|importance:\s*high|高(?:重要性|优先级|優先順序)|重要性[：:]\s*高)$/i;
    const labelsOf = node => [node?.getAttribute('aria-label'),node?.getAttribute('title')].filter(Boolean).map(clean);
    function accessibleHeader(label, lines, senderField, subjectField) {
      // OWA's row name can have "Flagged Pinned Sender Subject …" while the
      // rendered list contains avatar, sender, glyphs, category and subject,
      // with no timestamp line. Verify both pieces of visible identity before
      // interpreting *any* leading words as status.
      const space = s => clean(s).replace(/\s+/g,' ');
      let rest = space(label);
      if (!rest) return null;
      const visibleLines = lines.map(space).filter(s => s && s !== rest);
      const avatar = /^(?:[\p{L}\p{Co}]{1,2}|[\p{S}\p{P}\p{M}\p{Co}]{1,4})$/u;
      const senders = [space(senderField), ...visibleLines.slice(0,avatar.test(visibleLines[0] || '') ? 2 : 1)].filter(Boolean);
      const subjects = [space(subjectField), ...visibleLines.slice(1)].filter(s => s && !/^[\p{Co}\p{S}\s]+$/u.test(s));
      const token = /^(已标记|已標記|已加旗标|已加上旗標|已固定|已置顶|已置頂|已釘選|已读|已讀|未读|未讀|已选择|已選取|已折叠|已摺疊|已展开|已展開|高重要性|flagged|pinned|unread|read|selected|collapsed|expanded|high importance)(?:[\s,，;；]+|$)/i;
      const statuses = [];
      for (let count = 0; count <= 8; count++) {
        // Try the visible sender first. A sender named "Flagged", or a title
        // starting with it, is part of the identity, not a flag on the row.
        for (const sender of senders) {
          if (!rest.startsWith(sender)) continue;
          const afterSender = rest.slice(sender.length);
          if (!/^[\s,，;；]/.test(afterSender)) continue;
          const heading = afterSender.replace(/^[\s,，;；]+/,'');
          const title = subjects.find(s => s !== sender && heading.startsWith(s) &&
            (!heading[s.length] || /[\s,，;；:：。.!?！？]/.test(heading[s.length])));
          if (title) return { sender,title,statuses };
        }
        const status = token.exec(rest);
        if (!status) break;
        statuses.push(status[1]);
        rest = rest.slice(status[0].length);
      }
      return null;
    }
    function status(row, trailing = []) {
      const indicators = [...row.querySelectorAll('[title],[aria-label],[data-icon-name]')].filter(node => {
        if (node.closest(contentSelector + ',[role="menu"],[role="menuitem"]')) return false;
        const link = node.closest('a');
        if (link && link !== row && !link.contains(row.querySelector(subjectSelector))) return false;
        const glyph = node.getAttribute('data-icon-name');
        // Fluent often hides just the painted icon from screen readers. A
        // whole concealed toolbar or an opacity-zero hover icon is different.
        const decorative = filledFlag.test(glyph || '') && node.getClientRects().length &&
          node.closest('[aria-hidden="true"]')?.matches('svg,i,span') && !node.closest('[hidden],[inert]') && getComputedStyle(node).visibility !== 'hidden';
        if ((!visible(node) && !decorative) || (node.checkVisibility && !node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))) return false;
        return !text(node) || node.matches('button,[role="button"],[role="checkbox"],[role="switch"],[role="img"],i,svg') || !!glyph;
      });
      const activeFlag = indicators.some(node => {
        const control = node.closest('button,[role="button"],[role="checkbox"],[role="switch"]');
        const actionNames = control && control !== row ? labelsOf(control) : [];
        if (actionNames.some(s => addFlag.test(s))) return ['aria-pressed','aria-checked'].some(key => control.getAttribute(key) === 'true');
        const names = labelsOf(node);
        if (names.some(s => flagState(s) || clearFlag.test(s))) return true;
        return filledFlag.test(node.getAttribute('data-icon-name') || '') &&
          (!actionNames.length || actionNames.some(s => clearFlag.test(s) || flagState(s) || /^(?:mark (?:as )?complete|标记为(?:已)?完成|標記為(?:已)?完成)$/i.test(s)));
      });
      const labels = indicators.flatMap(node => [...labelsOf(node),node.getAttribute('data-icon-name') || '']);
      labels.push(...trailing);
      return {
        flagged: mode === 'inboxFlagged' || onlyFlagged || activeFlag || trailing.some(flagState),
        important: mode === 'inboxImportant' || labels.some(s => highImportance.test(s)),
        unread: /^(?:unread\b|未读|未讀)/i.test(row.getAttribute('aria-label') || '') || labels.some(s => /^(?:unread|mark as read|未读|未讀|标为已读|標示為已讀)$/i.test(s))
      };
    }
    const rowMail = row => {
      const snippet = text(row).slice(0, 6000);
      const label = clean(row.getAttribute('aria-label')).slice(0, 6000);
      const lines = snippet.split('\n').filter(Boolean);
      const idNode = row.matches?.('[data-convid], [data-itemid], [data-item-id]') ? row : row.querySelector?.('[data-convid], [data-itemid], [data-item-id]');
      const stable = idNode?.getAttribute('data-itemid') || idNode?.getAttribute('data-item-id') || idNode?.getAttribute('data-convid');
      const titleNode = row.querySelector(subjectSelector);
      const senderNode = row.querySelector(senderSelector + ',[class*="Sender"],[class*="sender"]');
      const header = accessibleHeader(label || idNode?.getAttribute('aria-label'),lines,text(senderNode),text(titleNode));
      const time = row.querySelector('time');
      const href = [...row.querySelectorAll('a[href]')].map(a => a.href).find(value => {
        if (!URL.canParse(value)) return false;
        const u = new URL(value);
        return u.origin === location.origin && !u.username && !u.password && /^\/mail\/(?:[^/]+\/)*(?:id|deeplink\/read)\/[^/]+\/?$/i.test(u.pathname);
      });
      if (inboxPriority) {
        const previewNode = row.querySelector('[data-field="preview"],[data-testid="message-preview"],[data-testid="messagePreview"],[class*="Preview"],[class*="preview"]');
        // Real OWA may put the sender, subject, time and snippet on separate
        // lines without semantic classes, preceded by initials in the avatar.
        const dateIndex = lines.findIndex((line,i) => i >= 2 && i <= 4 && /^(?:\d{1,4}[\/:.年月-]\d|(?:周|週|星期)[一二三四五六日天]|今天|昨天|今日|昨日|today\b|yesterday\b|(?:mon|tue|wed|thu|fri|sat|sun)\w*\b)/i.test(line));
        const offset = dateIndex >= 2 ? dateIndex - 2 : lines.length >= 4 && /^[\p{L}\uE000-\uF8FF]{1,2}$/u.test(lines[0]) ? 1 : 0;
        const sender = header?.sender || text(senderNode) || (lines.length >= offset + 3 ? lines[offset] : '');
        const title = header?.title || text(titleNode) || (lines.length >= offset + 3 ? lines[offset + 1] : '');
        const sourceURL = href ? location.origin + new URL(href).pathname : '';
        // Some OWA builds render an independent status *after* the excerpt
        // (avatar / sender / subject / time / excerpt / status), without an
        // icon label. Do not classify the subject or the excerpt itself.
        const tail = dateIndex >= 2 ? lines.slice(dateIndex + 2) : [];
        const pinned = /^(?:pinned(?: (?:message|conversation))?|已(?:固定|置顶|置頂|釘選|钉选))$/i;
        const trailing = tail.length <= 3 && tail.every(s => flagState(s) || highImportance.test(s) || pinned.test(s)) ?
          tail.filter(s => !pinned.test(s) && [...row.querySelectorAll('span,div,i')].some(node => visible(node) && !node.children.length &&
            !node.closest(contentSelector + ',a') &&
            !previewNode?.contains(node) && text(node) === s && !titleNode?.contains(node))) : [];
        // When OWA omits an item id or message link, the existing reader
        // uses the rendered row identity. Hash it in the host before storage.
        const identifier = stable || sourceURL || (title && (sender || label) && 'row:' + (label || snippet));
        const excerpt = text(previewNode) || (!header || dateIndex >= 2 ? lines[offset + 3] : '') || '';
        return { identifier, sourceKey:stable ? 'outlook:' + location.origin + ':' + stable : '', sourceOrigin:location.origin,
          sourceURL, title, sender, date:time?.getAttribute('datetime') || '', preview:excerpt.slice(0,300), ...status(row,[...(header?.statuses || []),...trailing]) };
      }
      return { sourceKey: stable ? `outlook:${location.origin}:${stable}` : `row:${label || snippet}`,
        title: header?.title || text(titleNode).slice(0, 4000) || lines.slice(0, 3).join(' · ').slice(0, 220) || label.slice(0, 220),
        ...(header && { subject:header.title }), sender: (header?.sender || text(senderNode)).slice(0, 200), date: time?.getAttribute('datetime') || text(time),
        preview: [label, snippet].filter(Boolean).join('\n').slice(0, 6000),
        ...(href && { sourceURL: location.origin + new URL(href).pathname }),
        ...(priority && status(row,header?.statuses)),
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
      const url = location.origin + location.pathname;
      return { mails: [{ sourceKey: `body:${url}:${body}`, title: text(heading) || document.title.replace(/\s*[-–|]\s*Outlook.*$/i, '') || '当前邮件',
        sender: '', date: time?.getAttribute('datetime') || text(time), preview: '', body,
        sourceOrigin: location.origin, sourceURL: /\/(?:id|deeplink\/read)\/[^/]+\/?$/.test(location.pathname) ? url : '',
        coverage: 'body', capturedAt: new Date().toISOString() }],
        note: '已采集页面当前渲染的正文；折叠内容、图片文字和附件未读取。请预览核对标题与正文。' };
    }

    const emptyInbox = () => {
      const empty = /^(?:there are no (?:messages|items)(?: in this folder)?|no (?:flagged )?(?:messages|items|emails)(?: (?:here|in this (?:view|folder)))?|(?:this|your) (?:folder|inbox) is empty|you're all caught up|没有(?:已标记的|任何)?邮件|沒有(?:已標記的|任何)?郵件|(?:此|这个|這個)(?:文件夹|資料夾)(?:中没有|中沒有|是空的)(?:邮件|郵件)?)[.!。！]?$/i;
      const scope = list?.closest('[data-app-section="MessageList"]') || list || document;
      return [list, ...scope.querySelectorAll('[role="status"],[data-testid*="empty" i],h2,h3,p,span')].some(e => visible(e) && empty.test(text(e)));
    };
    const visiblyBusy = () => !!list?.closest('[aria-busy="true"]') || [...(list || document).querySelectorAll('[aria-busy="true"],[role="progressbar"]')].some(visible);
    if ((!list || !rows().length) && inboxPriority && emptyInbox() && !visiblyBusy()) {
      return { mails:[], scanned:0, complete:true, verifiedEmptyView:true, onlyFlagged };
    }
    if (!list || list.closest('[aria-busy="true"]') || (inboxPriority && visiblyBusy())) throw new Error('OUTLOOK_LIST_MISSING');
    if (!rows().length) {
      if (priority && /^(?:no (?:flagged )?(?:messages|items|emails)(?: here)?[.!]?|没有(?:已标记的)?邮件[。！]?|沒有(?:已標記的)?郵件[。！]?)$/i.test(text(list))) return { mails: [], scanned: 0 };
      throw new Error('OUTLOOK_LIST_MISSING');
    }
    if (mode === 'inboxVisible') {
      const displayed = rows().slice(0,limit).map(rowMail);
      return { mails:displayed.filter(m => m.identifier && m.title && (m.flagged || m.important)), scanned:displayed.length, complete:false };
    }
    let scroller = list;
    const canScroll = e => e && e.scrollHeight > e.clientHeight + 30 && /(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY);
    if (!canScroll(scroller)) {
      const descendants = [...list.querySelectorAll('*')].filter(canScroll).sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
      scroller = descendants[0] || list;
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
    let interrupted = false, stableBottom = 0, complete = false, unresolved = false;
    try {
      if (inboxPriority) scroller.scrollTop = 0;
      const until = Date.now() + 15000;
      for (let i = 0; i < (inboxPriority ? 100 : 35) && found.size < limit; i++) {
        if (requireVisible && document.visibilityState !== 'visible') break;
        if (!list.isConnected || location.href !== initialURL || (priority && onlyFlagged !== filtered())) { interrupted = true; break; }
        const before = found.size;
        for (const row of rows()) {
          const m = rowMail(row);
          if (inboxPriority) {
            if (!m.identifier || ((m.flagged || m.important) && !m.title)) {
              if (!row.matches('[role="rowheader"],[role="heading"]') && (m.title || m.sender || row.hasAttribute('aria-selected'))) unresolved = true;
              continue;
            }
            found.set(m.identifier, m.flagged || m.important ? m : null);
          } else if (m.preview && m.title) found.set(m.sourceKey, priority && !m.flagged && !m.important ? null : m);
          if (found.size >= limit) break;
        }
        unchanged = found.size === before ? unchanged + 1 : 0;
        if (inboxPriority) {
          const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 3;
          const busy = visiblyBusy();
          const expected = Math.max(Number(list.getAttribute('aria-rowcount')) || 0, ...rows().map(r => Number(r.getAttribute('aria-setsize')) || 0));
          stableBottom = atEnd && unchanged && !busy && found.size >= expected ? stableBottom + 1 : 0;
          if (stableBottom >= 3 && found.size < limit) { complete = true; break; }
          if (Date.now() >= until || found.size >= limit) break;
          scroller.scrollTop += Math.max(160, scroller.clientHeight * .82);
          await delay(atEnd ? 370 : 140);
          continue;
        }
        if (mode === 'visible' || unchanged >= 3 || found.size >= limit || (priority && !canScroll(scroller))) break;
        scroller.scrollTop += Math.max(200, scroller.clientHeight * 0.75);
        await delay(500);
      }
    } finally { if (scroller.isConnected && location.href === initialURL) scroller.scrollTop = start; }
    if (priority) {
      if (interrupted) throw new Error('OUTLOOK_CHANGED');
      return { mails: [...found.values()].filter(Boolean), scanned: found.size, ...(inboxPriority && { complete:complete && !unresolved && found.size > 0, onlyFlagged }) };
    }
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
  const linkID = mail.sourceURL ? decodeURIComponent(new URL(mail.sourceURL).pathname.split('/').filter(Boolean).at(-1)) : '';
  const stableID = mail.sourceKey?.startsWith(prefix) ? mail.sourceKey.slice(prefix.length) : linkID;
  const expected = normalize(mail.preview || mail.body);
  const expectedLabel = normalize((mail.preview || '').split('\n')[0]);
  const expectedTitle = normalize(mail.title);
  if (!stableID && (!expected || !expectedTitle)) return { error: 'OUTLOOK_NO_IDENTITY' };
  const getList = () => {
    const lists = [...document.querySelectorAll('[role="listbox"], [role="grid"], [role="treegrid"], [role="list"][aria-label], [data-app-section="MessageList"]')].filter(visible);
    return lists.find(e => /message|mail|邮件|郵件|邮件列表|消息列表/i.test(e.getAttribute('aria-label') || ''))
      || lists.find(e => e.getAttribute('data-app-section') === 'MessageList')
      || lists.find(e => e.querySelector('[data-convid], [data-itemid], [data-item-id]'));
  };
  let list = getList();
  if (!list) return { error: 'OUTLOOK_RETURN_LIST' };
  const rows = () => [...list.querySelectorAll('[role="option"], [role="listitem"], [data-convid], [data-itemid], [data-item-id]')].filter(visible)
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
            sourceKey: id ? `${prefix}${id}` : mail.sourceKey, subject,
            matchedStable: Boolean(stableID),
            itemId: idNode?.getAttribute('data-itemid') || idNode?.getAttribute('data-item-id') || '',
            conversationId: idNode?.getAttribute('data-convid') || '' };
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

// Runs unchanged in the private Chrome session and the desktop window's isolated world.
export async function readOutlookDetail(mail, expectedOrigin, options = {}) {
  const hosts = ["outlook.office.com", "outlook.office365.com", "outlook.live.com", "outlook.cloud.microsoft"];
  function outlookId(value) {
    try {
      const url = new URL(value);
      const route = /^\/mail\/(?:[^/?#]+\/)*(?:id|deeplink\/read)\/([^/]+)\/?$/i.exec(url.pathname);
      return url.origin === expectedOrigin && !url.username && !url.password && route ? decodeURIComponent(route[1]) : "";
    } catch { return ""; }
  }
  const here = new URL(location.href);
  if (here.protocol !== "https:" || here.port || here.username || here.password || !hosts.includes(here.hostname) ||
      here.origin !== expectedOrigin || !/^\/mail(?:\/|$)/.test(here.pathname)) return { error: "OUTLOOK_ROUTE" };
  if (!mail?.title || (mail.sourceOrigin && mail.sourceOrigin !== here.origin)) return { error: "OUTLOOK_SOURCE_ORIGIN" };
  const prefix = "outlook:" + here.origin + ":";
  if (mail.sourceKey?.startsWith("outlook:") && !mail.sourceKey.startsWith(prefix)) return { error: "OUTLOOK_SOURCE_KEY" };
  const linkId = outlookId(mail.sourceURL);
  if (mail.sourceURL && !linkId) return { error: "OUTLOOK_SOURCE_URL" };
  const key = mail.sourceKey?.startsWith(prefix) ? mail.sourceKey.slice(prefix.length) : "";
  const stable = key && !/^(?:list_|dom(?:[:_-]|$)|row:|capture:)/i.test(key) ? key : "";
  const located = options.located?.opened && options.located.sourceOrigin === expectedOrigin ? options.located : null;
  const locatedId = located ? outlookId(located.sourceURL) : "";
  const clean = value => String(value || "").replace(/[\u200b\uE000-\uF8FF]/g, "").replace(/\s+/g, " ").trim();
  const text = node => (node?.innerText ?? node?.textContent ?? "").trim();
  const lines = String(mail.preview || "").split("\n").map(clean);
  const title = clean(mail.title);
  // Older cards compose the title from the avatar, sender and subject. The stored row
  // has each field on its own line, including subjects containing literal middle dots.
  const fromRow = lines.slice(1).filter(line => line && title.endsWith(" · " + line)).sort((a, b) => b.length - a.length)[0];
  const locatedSubject = clean(located?.subject);
  const explicit = clean(mail.subject);
  const locatedMatches = locatedSubject && (title === locatedSubject || title.endsWith(" · " + locatedSubject) || lines.slice(1).includes(locatedSubject));
  const subject = explicit && (explicit !== title || lines.includes(explicit) || !title.includes(" · ")) ? explicit :
    fromRow || (locatedMatches ? locatedSubject : title);
  const subjectLine = lines.indexOf(subject, 1);
  const headerDate = /^(?:\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{4}年\d{1,2}月\d{1,2}日)(?=\s|$)/;
  // Some Outlook cards end at the subject. Their date and snippet exist only
  // in the accessibility label, behind an independently rendered sender and
  // subject. Never use a category, a toolbar label, or the whole row as a quote.
  let accessible;
  if (subjectLine > 1) {
    const knownSender = clean(mail.sender);
    const senders = knownSender ? [knownSender] : lines.slice(1, subjectLine).filter(Boolean);
    for (const sender of senders) {
      const head = sender + " " + subject, position = lines[0].indexOf(head);
      const states = position >= 0 && lines[0].slice(0,position).trim();
      if (position < 0 || (states && !/^(?:(?:已标记|已標記|已固定|已釘選|已置顶|已置頂|未读|未讀|已读|已讀|已折叠|已摺疊|已展开|已展開|已选择|已選取|Flagged|Pinned|Unread|Read|Collapsed|Expanded|Selected)[\s,，;；]*)+$/i.test(states))) continue;
      const tail = lines[0].slice(position + head.length);
      if (!/^\s/.test(tail)) continue;
      const dated = tail.trim(), date = headerDate.exec(dated)?.[0];
      if (!date) continue;
      const excerpt = dated.slice(date.length).trim()
        .replace(/(?:^|\s|…|\.{3})(?:未选择任何对话|未選取任何交談|未選取任何對話|No conversation selected)[。.!！]?$/i,"").trim()
        .replace(/(?:…+|\.{3,})$/,"").trim();
      accessible = {sender,date,excerpt};
      break;
    }
  }
  const nextLine = subjectLine >= 1 ? lines[subjectLine + 1] || "" : "";
  const dateLine = nextLine && (nextLine === clean(mail.date) || /^(?:\d{1,4}[/:.年月-]\d|(?:周|週|星期)[一二三四五六日天]|今[天日]|昨[天日]|today\b|yesterday\b|(?:mon|tue|wed|thu|fri|sat|sun)\w*\b|\d{1,2} [a-z]{3,9}\b|[a-z]{3,9} \d{1,2}\b)/i.test(nextLine));
  const savedSender = clean(mail.sender) || accessible?.sender || (dateLine && subjectLine > 1 ? lines[subjectLine - 1] : "");
  const savedDate = clean(mail.date) || (dateLine ? nextLine : accessible?.date || "");
  const savedExcerpt = (dateLine && lines[subjectLine + 2]) || accessible?.excerpt || (lines.length === 1 ? lines[0] : "");
  if (!subject || (!stable && !linkId && !savedExcerpt && !(savedSender && savedDate))) return { error: "OUTLOOK_NO_IDENTITY" };

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = node => node?.getClientRects().length && getComputedStyle(node).visibility !== "hidden" &&
    !node.closest('[hidden],[inert],[aria-hidden="true"]');
  const shown = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const lists = '[data-app-section="MessageList"],[role="listbox"],[role="treegrid"],[role="grid"],[role="list"][aria-label]';
  const rowSelector = '[role="option"],[role="listitem"],[role="row"],[data-convid],[data-itemid],[data-item-id]';
  const idSelector = "[data-itemid],[data-item-id],[data-convid],[data-conversation-id]";
  const subjectSelector = '[data-field="subject"],[data-testid="message-subject"],[data-testid="subject"],[data-testid="messageSubject"],[class*="Subject"],[class*="subject"]';
  const senderSelector = '[data-field="sender"],[data-testid="message-sender"],[data-testid="senderName"]';
  const excerptSelector = '[data-field="preview"],[data-testid="message-preview"],[data-testid="messagePreview"]';
  const paneSelector = '[data-app-section="ReadingPane"],[aria-label="Reading Pane" i],[aria-label="阅读窗格"],[aria-label="閱讀窗格"]';
  const itemId = n => n?.getAttribute("data-itemid") || n?.getAttribute("data-item-id") || "";
  const convId = n => n?.getAttribute("data-convid") || n?.getAttribute("data-conversation-id") || "";
  const outer = nodes => nodes.filter(node => !nodes.some(other => other !== node && other.contains(node)));
  const equalsDate = (a,b) => a === b || (a && b && /^\d{4}-\d\d-\d\dT/.test(a) && Date.parse(a) === Date.parse(b));
  const senderNames = name => name.toLowerCase().split(/[<>]/).map(clean).filter(Boolean);
  const sameSender = (a,b) => Boolean(a && b && senderNames(a).some(name => senderNames(b).includes(name)));
  const comparable = value => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  function hasExcerpt(body, excerpt) {
    const phrase = clean(excerpt).replace(/(?:\.{2,}|…)+$/, "").trim();
    if (phrase.length < 8) return false;
    if (clean(body).includes(phrase)) return true;
    // Search results, the inbox snippet and the HTML reading pane can render
    // punctuation and line breaks differently. Keep the complete letter sequence.
    const needle = comparable(phrase);
    return needle.length >= 12 && comparable(body).includes(needle);
  }
  function inspectRow(row) {
    const ids = [row, ...row.querySelectorAll(idSelector)];
    const items = ids.map(itemId).filter(Boolean), convs = ids.map(convId).filter(Boolean);
    const keyMatch = stable && (items.includes(stable) || convs.includes(stable));
    const linkMatch = linkId && (items.includes(linkId) || convs.includes(linkId) || [...row.querySelectorAll("a[href]")].some(a => outlookId(a.href) === linkId));
    const label = clean(row.getAttribute("aria-label"));
    const labelText = value => clean(value).replace(/^(?:(?:未读|未讀|Unread|已折叠|已展开|已摺疊|已展開|Collapsed|Expanded|已选择|已選取|Selected)\s*)+/i, "");
    const sameLabel = lines.length > 1 && lines[0].length >= 32 && labelText(label) === labelText(lines[0]);
    if ((stable || linkId) && !keyMatch && !linkMatch && !sameLabel) return null;
    const rowLines = text(row).split("\n").map(clean);
    const rowSubject = clean(text(row.querySelector(subjectSelector)));
    if (rowSubject ? rowSubject !== subject : !(rowLines.includes(subject) || label.includes(subject))) return null;
    const sender = clean(text(row.querySelector(senderSelector)));
    const time = row.querySelector("time"), date = clean(time?.getAttribute("datetime") || text(time));
    const snippet = clean(text(row.querySelector(excerptSelector)));
    if (!stable && !linkId) {
      const senderOK = sameSender(savedSender, sender) || (!sender && rowLines.includes(savedSender) && savedSender);
      const dateOK = equalsDate(savedDate, date) || (!date && rowLines.includes(savedDate) && savedDate);
      if (!sameLabel && ((savedSender && !senderOK) || (savedDate && !dateOK) ||
          !(hasExcerpt(snippet || rowLines.join(" "), savedExcerpt) || (senderOK && dateOK)))) return null;
    }
    return { row, items, convs, keyMatch, snippet: savedExcerpt || snippet };
  }
  function panes() {
    const explicit = outer(shown(document, paneSelector));
    return explicit.length ? explicit : shown(document, '[role="main"],main');
  }
  function bodies() {
    const found = [];
    for (const pane of panes()) {
      if (pane.closest('[aria-busy="true"]')) continue;
      const selectors = ['[aria-label="Message body" i],[aria-label="邮件正文"],[aria-label="郵件本文"],[aria-label="郵件內文"],[data-testid="message-body"]',
        '.x_readmsgbody,.ReadMsgBody,#readmsgbody,#UniqueMessageBody', '[role="document"]', '.allowTextSelection'];
      for (const selector of selectors) {
        const selectable = selector === ".allowTextSelection";
        const nodes = outer(shown(pane, selector).filter(n => !n.closest(lists + ',[contenteditable]:not([contenteditable="false"]),[role="textbox"],form,[aria-busy="true"],[data-field="preview"],[data-testid*="preview" i]') &&
          !n.querySelector('[contenteditable]:not([contenteditable="false"]),textarea,[role="textbox"]') && text(n) &&
          (selector !== '[role="document"]' || !n.querySelector('[data-itemid],[data-item-id],[role="toolbar"]')) &&
          (!selectable || (hasExcerpt(text(n), savedExcerpt) && clean(text(n)).length > savedExcerpt.length &&
            n.querySelector('p,br,table,blockquote,div[dir],div[lang]') && !n.querySelector('button,[role="button"],[role="heading"],time')))));
        for (const node of nodes) {
          const wrap = node.closest(idSelector);
          const owned = wrap && (wrap === pane || pane.contains(wrap)) ? wrap : null;
          const scope = owned || pane;
          const headers = shown(scope, '[role="heading"],h1,h2,h3,' + subjectSelector)
            .filter(h => !nodes.some(b => b.contains(h)) && !h.closest(lists));
          const parentHeading = scope !== pane && shown(pane, '[role="heading"],h1,h2,h3')
            .some(h => !h.closest(lists) && !nodes.some(b => b.contains(h)) && clean(text(h)) === subject);
          // Only inspect the header of this individual message. Outlook's shared
          // conversation header can list senders that belong to a sibling.
          let card = node;
          while (card.parentElement && card.parentElement !== pane && !nodes.some(b => b !== node && card.parentElement.contains(b))) card = card.parentElement;
          const outsideBody = sel => shown(card, sel).filter(n => !node.contains(n));
          const senderNames = outsideBody(senderSelector + ',[data-email-address],[email],[title],[aria-label]');
          const senderOK = Boolean(savedSender && senderNames.some(n => [text(n), n.getAttribute("data-email-address"), n.getAttribute("email"), n.getAttribute("title"), n.getAttribute("aria-label")].some(v => sameSender(savedSender,clean(v)))));
          const dateOK = Boolean(savedDate && outsideBody("time,[datetime],[data-field=date]").some(n => equalsDate(savedDate, clean(n.getAttribute("datetime") || text(n)))));
          const visibleText = text(node);
          const images = shown(node, "img").filter(img => {
            const bounds = img.getBoundingClientRect();
            return Math.max(bounds.width, bounds.height) > 2;
          });
          const alternatives = [...new Set(images.map(img => clean(img.getAttribute("alt") || img.getAttribute("title")))
            .filter(s => s && !/^(?:image|picture|logo|icon|spacer|图片|圖像|圖示)(?:\s+\d+)?$/i.test(s) && !clean(visibleText).includes(s)))];
          // Keep accessible image text; link destinations are added to the output
          // only after completeness is established, so a long tracking URL cannot
          // turn a short placeholder into an apparent full letter.
          const body = [visibleText, ...alternatives].filter(Boolean).join("\n\n");
          found.push({ node, card, owned, peers: nodes.length, body, visibleText, images, item: itemId(owned), conv: convId(owned), senderOK, dateOK, titleOK: parentHeading || headers.some(h => clean(text(h)) === subject) });
        }
        if (nodes.length) break;
      }
    }
    return found;
  }
  // Used only to detect a reading pane that failed to change after selecting a
  // different message. A collision can only delay the read. No signature is logged.
  function bodySignature(value) {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    return value.length + "." + (hash >>> 0);
  }
  if (options.mode === "beforeLocate") return { prior: bodies().map(c => ({
    signature: bodySignature(c.body), route: outlookId(location.href), exactItem: Boolean(c.titleOK && c.item && [stable, linkId].includes(c.item))
  })) };
  function partialEvidence(candidate) {
    const start = savedExcerpt.slice(0, 48);
    const lead48 = start.length === 48 && comparable(start).length >= 24 && hasExcerpt(candidate.body, start);
    const lead24 = start.length >= 24 && hasExcerpt(candidate.body, start.slice(0, 24));
    let later = 0;
    for (let i = 48; i + 20 <= savedExcerpt.length; i += 24) {
      const window = savedExcerpt.slice(i, i + 24);
      if (comparable(window).length >= 14 && hasExcerpt(candidate.body, window)) later++;
    }
    return { lead48, lead24, later };
  }
  function distinctContentWindows(peers) {
    const reference = comparable(savedExcerpt.slice(0, 500));
    const masked = new Uint8Array(reference.length);
    // Ignore copied subject/sender/date, including a clipped subject at the start.
    for (const field of [subject, savedSender, savedDate].map(comparable).filter(s => s.length >= 3)) {
      for (let at = reference.indexOf(field); at !== -1; at = reference.indexOf(field, at + field.length))
        masked.fill(1, at, at + field.length);
    }
    const heading = comparable(subject);
    let common = 0;
    while (common < heading.length && common < reference.length && heading[common] === reference[common]) common++;
    if (common >= 16) masked.fill(1, 0, common);
    const entries = peers.map(c => ({ c, body: comparable(c.body), sourceEnd: 0, bodyEnd: 0, count: 0 }));
    const first = comparable(savedExcerpt.slice(0, 48)).length;
    // Count only non-overlapping, ordered stretches of actual body text that
    // occur in one sibling. Repeated headers and shared boilerplate earn no votes.
    for (let i = first; i + 16 <= reference.length; i += 2) {
      if (masked.subarray(i, i + 16).some(Boolean)) continue;
      const fragment = reference.slice(i, i + 16);
      if (new Set(fragment).size < 6) continue;
      const owners = entries.filter(e => e.body.includes(fragment));
      if (owners.length !== 1) continue;
      const e = owners[0], at = e.body.indexOf(fragment, e.bodyEnd);
      if (i < e.sourceEnd || at < 0) continue;
      e.sourceEnd = i + 16;
      e.bodyEnd = at + 16;
      e.count++;
    }
    return new Map(entries.map(e => [e.c, e.count]));
  }
  function confirmed(candidate, row, before, uniquePartial = false) {
    if (!candidate.titleOK) return false;
    const selectedId = outlookId(location.href);
    const requested = [stable, linkId].filter(Boolean);
    const locatedHere = locatedId && selectedId === locatedId;
    const exactItem = candidate.item && (requested.includes(candidate.item) ||
      (row?.items.length === 1 && row.items[0] === candidate.item) ||
      (locatedHere && [located.itemId, locatedId].includes(candidate.item)));
    if (candidate.item && row?.items.length === 1 && candidate.item !== row.items[0]) return false;
    if (candidate.item && requested.length && !row && !exactItem && !requested.includes(candidate.conv) &&
        !(locatedHere && !located.itemId)) return false;
    const routeOK = selectedId && (locatedHere || requested.includes(selectedId) || row?.items.includes(selectedId) || row?.convs.includes(selectedId));
    // Some rows expose only a conversation ID while a saved deeplink points to
    // one item in it. Confirm the link/otherwise-unmatched key on the opened item.
    if (linkId && selectedId !== linkId && candidate.item !== linkId && candidate.conv !== linkId) return false;
    if (stable && row && !row.keyMatch && stable !== selectedId && stable !== candidate.item && stable !== candidate.conv) return false;
    const contentOK = uniquePartial || hasExcerpt(candidate.body, row?.snippet || savedExcerpt);
    // Outlook may change the list selection, URL and even the heading before it
    // replaces the previous message body. A reused node with old text is not proof.
    if (before?.some(b => b.body === candidate.body && !(exactItem && b.item === candidate.item && b.titleOK))) return false;
    if (locatedHere && located.prior?.length) {
      const signature = bodySignature(candidate.body);
      if (located.prior.some(p => p.signature === signature && !(p.exactItem && exactItem) &&
        !(p.route && p.route === locatedId && uniquePartial))) return false;
    }
    return Boolean(exactItem || (contentOK && (routeOK || row)));
  }
  function openedCandidates() {
    const all = bodies(), peers = all.filter(c => c.titleOK);
    // A partial preview only distinguishes siblings in an independently located
    // conversation. Apply fixed tests to every sibling, never rank by prefix length.
    if (peers.length < 2 || !(stable || linkId) || !located?.matchedStable || !locatedId || outlookId(location.href) !== locatedId)
      return all.filter(c => confirmed(c, null, null));
    const windows = distinctContentWindows(peers);
    const corroborated = peers.filter(c => !isShort(c) &&
      (windows.get(c) >= 2 || (windows.get(c) >= 1 && c.senderOK && c.dateOK)));
    if (corroborated.length > 1) return [];
    if (corroborated.length === 1) return all.filter(c => confirmed(c, null, null, c === corroborated[0]));
    const evidence = peers.map(c => ({c, ...partialEvidence(c)}));
    const starts = evidence.filter(e => e.lead48);
    const headerPrefix = comparable(subject).includes(comparable(savedExcerpt.slice(0, 48)));
    const unique = starts.length === 1 && (!headerPrefix || isShort(starts[0].c)) ? starts[0] : null;
    return all.filter(c => confirmed(c, null, null, c === unique?.c));
  }
  function expandControls(c) {
    const label = /^(?:expand (?:this )?(?:email|message)|(?:show|view|read) (?:the )?(?:full|entire|complete|trimmed|clipped) (?:email|message|content)|展开(?:这封|此)?(?:邮件|郵件|消息|郵件內容)|展開(?:這封|此)?(?:郵件|訊息)|(?:查看|显示|顯示)(?:完整|全部)(?:邮件|郵件|消息|内容|內容))$/i;
    const more = /^(?:show more|read more|显示更多|顯示更多|展开更多|展開更多)$/i;
    // Controls inside the sender's HTML are never Outlook controls, including
    // links or buttons that claim to expand a message or load images.
    return shown(c.card, 'button,[role="button"]').filter(button => {
      if (c.node.contains(button) || button.closest('a,form,iframe,[contenteditable="true"],.allowTextSelection,.x_readmsgbody,.ReadMsgBody,#readmsgbody,[role="document"],[data-testid="message-body"]') ||
          button.hasAttribute("href") || button.hasAttribute("formaction") || button.hasAttribute("aria-haspopup") ||
          button.getAttribute("aria-expanded") === "true" || button.disabled) return false;
      const labels = [button.getAttribute("aria-label"),button.getAttribute("title"),text(button)].map(clean);
      const targetId = (button.getAttribute("aria-controls") || "").trim();
      const target = targetId && !/\s/.test(targetId) ? document.getElementById(targetId) : null;
      const controlsBody = target && c.card.contains(target) && (target === c.node || target.contains(c.node) || c.node.contains(target));
      if (targetId && !controlsBody) return false;
      const ownsButton = c.peers > 1 || (c.owned && c.owned !== c.node && c.owned.contains(button));
      return ((controlsBody || ownsButton) && labels.some(s => label.test(s))) || (controlsBody && labels.some(s => more.test(s))) ||
        (controlsBody && button.getAttribute("aria-expanded") === "false" && labels.includes(subject));
    });
  }
  function isShort(c) {
    const first = clean(c.visibleText.split("\n")[0]);
    if (accessible?.excerpt && comparable(c.body) === comparable(accessible.excerpt)) return true;
    if (first === subject && comparable(c.body).length === comparable(subject).length && savedExcerpt) return true;
    return savedExcerpt && !hasExcerpt(c.body, savedExcerpt) &&
      (clean(c.body).length < clean(savedExcerpt).length || comparable(c.body).length < comparable(savedExcerpt).length);
  }
  function result(c) {
    const addresses = [];
    for (const a of shown(c.node, 'a[href]')) {
      const href = a.getAttribute("href") || "";
      if (!/^(?:https?:\/\/|mailto:)/i.test(href) || !URL.canParse(href)) continue;
      const url = new URL(href);
      const caption = clean(text(a) || a.querySelector("img[alt]")?.getAttribute("alt"));
      if (!caption || url.username || url.password || c.body.includes(href) || addresses.includes(href)) continue;
      addresses.push(href);
    }
    const body = [c.body, ...addresses].join("\n\n");
    return body.length > 512 * 1024 ? { error: "OUTLOOK_BODY_LIMIT" } : { mail: {
    title: mail.title, subject, sender: savedSender, date: mail.date || "", preview: mail.preview || "",
    sourceOrigin: expectedOrigin, sourceKey: mail.sourceKey || "", sourceURL: mail.sourceURL || (outlookId(location.href) ? here.origin + location.pathname : ""),
    ...(mail.id && { id: mail.id }), coverage: "body", body
  } };
  }
  async function completeCandidate(c, readCandidates) {
    const buttons = expandControls(c);
    if (buttons.length === 1) {
      buttons[0].click();
      let last;
      for (let i = 0; i < 18; i++) {
        await pause(200);
        const candidates = readCandidates();
        if (candidates.length > 1) return { error: "OUTLOOK_BODY_AMBIGUOUS" };
        const updated = candidates[0];
        if (!updated || updated.body === c.body || isShort(updated) || expandControls(updated).length ||
            updated.node.closest('[aria-expanded="false"]')) { last = null; continue; }
        if (last === updated.body) return result(updated);
        last = updated.body;
      }
      return { error: "OUTLOOK_DETAIL_INCOMPLETE" };
    }
    if (buttons.length || isShort(c) || c.node.closest('[aria-expanded="false"]')) return { error: "OUTLOOK_DETAIL_INCOMPLETE" };
    return result(c);
  }
  if (options.mode === "diagnose") {
    const all = selector => shown(document, selector);
    const allRows = outer(all(rowSelector)), allBodies = bodies();
    const inPanes = selector => panes().flatMap(p => shown(p, selector));
    const depth = node => { let n = node, count = 0; while (n && count < 100) { count++; n = n.parentElement; } return count; };
    const evidence = allBodies.map(partialEvidence);
    const prefixLength = c => {
      let lo = 0, hi = savedExcerpt.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (hasExcerpt(c.body, savedExcerpt.slice(0, mid))) lo = mid; else hi = mid - 1;
      }
      return lo;
    };
    const prefixLengths = allBodies.map(prefixLength).sort((a,b) => b-a);
    const perBody = {};
    if (located?.matchedStable && locatedId && outlookId(location.href) === locatedId) {
      const windows = distinctContentWindows(allBodies.filter(c => c.titleOK));
      for (const [index,c] of allBodies.filter(c => c.titleOK).slice(0,2).entries()) {
        const images = [...c.node.querySelectorAll("img")];
        const metrics = {
          Inner: c.visibleText.length, Text: (c.node.textContent || "").trim().length, ParentText: (c.card.textContent || "").trim().length,
          HiddenText: [...c.card.querySelectorAll('[hidden],[aria-hidden="true"]')].reduce((sum,n) => sum + (n.textContent || "").trim().length,0),
          Prefix: prefixLength(c), Windows: partialEvidence(c).later, UniqueWindows: windows.get(c) || 0, Sender: c.senderOK, Date: c.dateOK, SubjectFirst: clean(c.visibleText.split("\n")[0]) === subject,
          Collapsed: Boolean(c.node.closest('[aria-expanded="false"]')), Expanded: Boolean(c.node.closest('[aria-expanded="true"]')),
          ClosedButtons: shown(c.card,'[aria-expanded="false"]').filter(n => !c.node.contains(n)).length,
          SafeExpand: expandControls(c).length, Images: images.length, VisibleImages: c.images.length,
          AltImages: images.filter(n => clean(n.getAttribute("alt"))).length,
          AltChars: c.images.reduce((s,n) => s + clean(n.getAttribute("alt")).length,0),
          TitleChars: c.images.reduce((s,n) => s + clean(n.getAttribute("title")).length,0),
          Links: c.node.querySelectorAll("a[href]").length, Frames: c.node.querySelectorAll("iframe").length,
          Docs: c.node.querySelectorAll('[role="document"]').length, Short: Boolean(isShort(c))
        };
        for (const [field, value] of Object.entries(metrics)) perBody["candidate" + (index + 1) + field] = value;
      }
    }
    return { metrics: {
      ...perBody,
      lists: all(lists).length, rows: allRows.length, rowIds: allRows.filter(r => [r,...r.querySelectorAll(idSelector)].some(n => stable && [itemId(n), convId(n)].includes(stable))).length,
      rowSubjects: allRows.filter(r => (clean(text(r)) + " " + clean(r.getAttribute("aria-label"))).includes(subject)).length,
      panes: all(paneSelector).length, mains: all('[role="main"],main').length,
      headings: inPanes('[role="heading"],h1,h2,h3').length, matchingHeadings: inPanes('[role="heading"],h1,h2,h3').filter(n => clean(text(n)) === subject).length,
      explicitBodies: inPanes('[aria-label="Message body" i],[aria-label="邮件正文"],[aria-label="郵件本文"],[aria-label="郵件內文"],[data-testid="message-body"]').length,
      labelledBodies: inPanes('[aria-label*="Message body" i],[aria-label*="正文"],[aria-label*="郵件本文"],[aria-label*="郵件內文"]').length,
      documents: inPanes('[role="document"]').length, readContainers: inPanes('.x_readmsgbody,.ReadMsgBody,#readmsgbody,#UniqueMessageBody').length,
      selectable: inPanes('.allowTextSelection').length, selectableWithExcerpt: inPanes('.allowTextSelection').filter(n => hasExcerpt(text(n), savedExcerpt)).length,
      frames: inPanes("iframe").length, bodyCandidates: allBodies.length, matchingBodyExcerpts: allBodies.filter(c => hasExcerpt(c.body, savedExcerpt)).length,
      prefix24: allBodies.filter(c => savedExcerpt.length >= 24 && hasExcerpt(c.body, savedExcerpt.slice(0,24))).length,
      prefix48: allBodies.filter(c => savedExcerpt.length >= 48 && hasExcerpt(c.body, savedExcerpt.slice(0,48))).length,
      prefix96: allBodies.filter(c => savedExcerpt.length >= 96 && hasExcerpt(c.body, savedExcerpt.slice(0,96))).length,
      longestPrefix: prefixLengths[0] || 0, secondPrefix: prefixLengths[1] || 0,
      laterWindows: evidence.filter(e => e.later > 0).length, twoLaterWindows: evidence.filter(e => e.later > 1).length,
      matchingSenders: allBodies.filter(c => c.senderOK).length, matchingDates: allBodies.filter(c => c.dateOK).length,
      matchedLocatedRow: Boolean(located?.matchedStable),
      matchingBodyTitles: allBodies.filter(c => c.titleOK).length, matchingBodyIds: allBodies.filter(c => c.item && [stable, linkId, located?.itemId].includes(c.item)).length,
      maxBodyDepth: Math.max(0, ...allBodies.map(c => depth(c.node))), hasSavedExcerpt: Boolean(savedExcerpt), hasSavedStable: Boolean(stable),
      onTargetRoute: Boolean(outlookId(location.href) && [linkId, stable, locatedId].includes(outlookId(location.href))),
      locatorOpened: Boolean(located)
    } };
  }
  async function search() {
    const input = shown(document, 'input[role="combobox"],input[aria-label],input[placeholder]').find(e =>
      /search|搜索|搜尋/i.test([e.getAttribute("aria-label"), e.getAttribute("placeholder")].join(" ")));
    if (!input) return false;
    // Search a literal phrase; an embedded quote/backslash must never become an
    // Outlook search operator. The selected row is compared with the original title.
    const phrase = subject.split(/["\\]/).map(clean).filter(Boolean).sort((a,b) => b.length - a.length)[0];
    if (!phrase) return false;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, '"' + phrase + '"');
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await pause(150);
    const button = shown(document, 'button,[role="button"]').find(b => /^(?:search|搜索|搜尋)$/i.test(b.getAttribute("aria-label") || text(b)));
    if (button) button.click();
    else for (const type of ["keydown","keyup"]) input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    return true;
  }
  let searched = false;
  const readOnly = options.mode === "opened";
  const attempts = readOnly ? (located ? 12 : 1) : 35;
  for (let step = 0; step < attempts; step++) {
    if ((linkId || stable || locatedId) && !searched) {
      const opened = openedCandidates();
      if (opened.length > 1) return { error: "OUTLOOK_BODY_AMBIGUOUS" };
      if (opened.length === 1) {
        await pause(200);
        const ready = openedCandidates();
        if (ready.length === 1 && ready[0].body === opened[0].body) return completeCandidate(ready[0], openedCandidates);
      }
    }
    if (readOnly) {
      if (step + 1 < attempts) await pause(200);
      continue;
    }
    const available = shown(document, lists);
    const list = available.find(n => n.getAttribute("data-app-section") === "MessageList" || /message|mail|邮件|郵件|消息/i.test(n.getAttribute("aria-label") || "")) ||
      available.find(n => n.querySelector('[data-itemid],[data-item-id],[data-convid],[role="option"]'));
    if (list && !list.closest('[aria-busy="true"]')) {
      const rows = outer(shown(list, rowSelector));
      const candidates = rows.map(inspectRow).filter(Boolean);
      if (candidates.length > 1) return { error: "OUTLOOK_NONUNIQUE" };
      if (candidates.length === 1) {
        if (!stable && !linkId) {
          // A virtualized list cannot establish uniqueness for a historical row
          // hash. Try the indexed search and require the complete candidate set.
          const scrolls = n => n.clientHeight > 0 && n.scrollHeight > n.clientHeight + 4 && /scroll|auto/.test(getComputedStyle(n).overflowY);
          let parent = list.parentElement, virtual = [list, ...list.querySelectorAll("*")].some(scrolls);
          while (!virtual && parent && parent !== document.body) { virtual = scrolls(parent); parent = parent.parentElement; }
          const total = Math.max(Number(list.getAttribute("aria-rowcount")) || 0, ...rows.map(n => Number(n.getAttribute("aria-setsize")) || 0));
          if (virtual || total > rows.length || list.getAttribute("aria-rowcount") === "-1" || rows.some(n => n.getAttribute("aria-setsize") === "-1")) {
            if (!searched && await search()) { searched = true; await pause(500); continue; }
            return { error: "OUTLOOK_NONUNIQUE" };
          }
        }
        const candidate = candidates[0], before = bodies();
        candidate.row.click();
        let lastBody;
        for (let i = 0; i < 28; i++) {
          await pause(220);
          const candidates = bodies().filter(c => confirmed(c, candidate, before));
          if (candidates.length > 1) return { error: "OUTLOOK_BODY_AMBIGUOUS" };
          if (candidates.length === 1 && candidates[0].body === lastBody)
            return completeCandidate(candidates[0], () => bodies().filter(c => confirmed(c, candidate, before)));
          lastBody = candidates[0]?.body;
        }
        return { error: "OUTLOOK_DETAIL_MISSING" };
      }
      if (!searched && await search()) searched = true;
    }
    await pause(350);
  }
  return { error: readOnly ? "OUTLOOK_DETAIL_MISSING" : "OUTLOOK_SEARCH_EMPTY" };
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
  const listNodes = [...document.querySelectorAll('[role="listbox"], [role="grid"], [role="treegrid"], [role="list"][aria-label], [data-app-section="MessageList"]')]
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

function ensurePageOwaWatcher(page) {
  if (!page || typeof page.on !== "function" || watchedPages.has(page)) return;
  watchedPages.add(page);
  page.on("request", (req) => {
    try {
      const rawUrl = req.url();
      if (!rawUrl.includes("/owa/") && !rawUrl.includes("startupdata")) return;
      const parsed = new URL(rawUrl);
      if (!outlookOrigins.has(parsed.origin)) return;
      const incoming = req.headers() || {};
      const token = incoming.authorization || "";
      if (!/^bearer\s+\S+/i.test(token)) return;
      const headers = {};
      for (const name of owaAuthHeaderNames) {
        if (typeof incoming[name] === "string" && incoming[name]) headers[name] = incoming[name];
      }
      owaAuthStore.set(parsed.origin, { headers, updatedAt: Date.now() });
    } catch {}
  });
}

function isSignInUrl(href) {
  if (!URL.canParse(href)) return false;
  const u = new URL(href);
  return /login\.microsoftonline\.com|login\.windows\.net|login\.live\.com|duosecurity\.com|shibboleth|adfs|connect\.polyu\.edu\.hk|idp\./i.test(u.hostname) ||
    /^\/(?:login|saml2|adfs)(?:\/|$)/i.test(u.pathname);
}

// Extract MSAL OWA access token from Web Storage if Outlook keeps its session token there.
function extractStorageOwaAuth() {
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const candidates = [];
    let anchor = "";
    for (const store of [window.sessionStorage, window.localStorage]) {
      if (!store) continue;
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (!key) continue;
        const raw = store.getItem(key);
        if (!raw || raw[0] !== "{") continue;
        let obj;
        try { obj = JSON.parse(raw); } catch { continue; }
        if (!obj || typeof obj !== "object") continue;
        const credType = String(obj.credentialType || "").toLowerCase();
        if (credType === "account" && !anchor && typeof obj.username === "string" && obj.username.includes("@")) {
          anchor = obj.username.trim();
        }
        if (credType !== "accesstoken" || typeof obj.secret !== "string" || obj.secret.length < 40) continue;
        const expires = Number(obj.expiresOn || obj.extendedExpiresOn || 0);
        if (expires && expires <= nowSec + 60) continue;
        const target = String(obj.target || "").toLowerCase();
        let score = 0;
        if (target.includes("outlook.office.com") || target.includes("outlook.office365.com") || target.includes("outlook.cloud.microsoft")) score += 50;
        if (target.includes("mail.read") || target.includes("owa") || target.includes("substrate")) score += 25;
        if (target.includes("graph.microsoft.com") && score === 0) continue;
        if (score > 0) candidates.push({ secret: obj.secret, expires, score });
      }
    }
    candidates.sort((a, b) => (b.score - a.score) || (b.expires - a.expires));
    if (!candidates.length) return null;
    const headers = { authorization: "Bearer " + candidates[0].secret };
    if (anchor) headers["x-anchormailbox"] = anchor;
    return headers;
  } catch {
    return null;
  }
}

async function resolveOwaAuth(page, origin) {
  const headers = {};
  const cached = owaAuthStore.get(origin);
  if (cached && Date.now() - cached.updatedAt < 45 * 60 * 1000) {
    Object.assign(headers, cached.headers);
  }
  if (!headers.authorization) {
    try {
      const storageHeaders = await page.mainFrame().isolatedRealm().evaluate(extractStorageOwaAuth);
      if (storageHeaders?.authorization) Object.assign(headers, storageHeaders);
    } catch {}
  }
  if (typeof page.cookies === "function") {
    try {
      const cookies = await page.cookies(origin);
      const canary = cookies.find(c => String(c?.name || "").toUpperCase() === "X-OWA-CANARY");
      if (canary?.value) headers["x-owa-canary"] = canary.value;
    } catch {}
  }
  return headers;
}

async function callOwaInPage(page, origin, auth, action, payload) {
  return page.mainFrame().isolatedRealm().evaluate(async ({ url, actionName, authHeaders, bodyPayload }) => {
    try {
      const res = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers: {
          ...authHeaders,
          "content-type": "application/json; charset=utf-8",
          "action": actionName,
          "x-req-source": "Mail"
        },
        body: JSON.stringify(bodyPayload)
      });
      return { status: res.status, text: await res.text() };
    } catch (err) {
      return { status: 0, text: "", error: String(err?.message || "FETCH_FAILED") };
    }
  }, {
    url: `${origin}/owa/service.svc?action=${encodeURIComponent(action)}&app=Mail`,
    actionName: action,
    authHeaders: auth,
    bodyPayload: payload
  });
}

const owaHeader = {
  __type: "JsonRequestHeaders:#Exchange",
  RequestServerVersion: "Exchange2013",
  TimeZoneContext: {
    __type: "TimeZoneContext:#Exchange",
    TimeZoneDefinition: { __type: "TimeZoneDefinitionType:#Exchange", Id: "UTC" }
  }
};
const owaProp = field => ({ __type: "PropertyUri:#Exchange", FieldURI: field });

function buildFindItemPayload(offset, maxEntries, includeExtended = true) {
  const props = [
    owaProp("item:Subject"),
    owaProp("item:DateTimeReceived"),
    owaProp("item:Preview"),
    owaProp("item:HasAttachments"),
    owaProp("item:Importance"),
    owaProp("item:Flag"),
    owaProp("message:From"),
    owaProp("message:IsRead")
  ];
  if (includeExtended) {
    props.push(owaProp("item:ConversationId"), owaProp("message:Sender"));
  }
  return {
    __type: "FindItemJsonRequest:#Exchange",
    Header: owaHeader,
    Body: {
      __type: "FindItemRequest:#Exchange",
      ItemShape: {
        __type: "ItemResponseShape:#Exchange",
        BaseShape: "IdOnly",
        AdditionalProperties: props
      },
      ParentFolderIds: [{ __type: "DistinguishedFolderId:#Exchange", Id: "inbox" }],
      Traversal: "Shallow",
      Paging: {
        __type: "IndexedPageView:#Exchange",
        BasePoint: "Beginning",
        Offset: offset,
        MaxEntriesReturned: maxEntries
      },
      SortOrder: [
        { __type: "SortResults:#Exchange", Order: "Descending", Path: owaProp("item:DateTimeReceived") }
      ]
    }
  };
}

function buildGetItemPayload(itemIds) {
  return {
    __type: "GetItemJsonRequest:#Exchange",
    Header: owaHeader,
    Body: {
      __type: "GetItemRequest:#Exchange",
      ItemShape: {
        __type: "ItemResponseShape:#Exchange",
        BaseShape: "IdOnly",
        BodyType: "Text",
        AdditionalProperties: [owaProp("item:Body")]
      },
      ItemIds: itemIds.map(id => ({ __type: "ItemId:#Exchange", Id: id }))
    }
  };
}

async function fetchOwaItemsAndBodies(page, origin, auth, limit) {
  const items = [];
  let includeExtended = true;
  for (let pageNo = 0; pageNo < 4 && items.length < limit; pageNo++) {
    const batchSize = Math.min(100, limit - items.length);
    let reply = await callOwaInPage(page, origin, auth, "FindItem", buildFindItemPayload(items.length, batchSize, includeExtended));
    if (reply.status === 401 || reply.status === 440) {
      return { authExpired: true, status: reply.status };
    }
    let parsed = null;
    if (reply.status === 200) {
      try { parsed = JSON.parse(reply.text); } catch { parsed = null; }
    }
    const firstMsg = parsed?.Body?.ResponseMessages?.Items?.[0];
    if (includeExtended && (reply.status >= 400 || firstMsg?.ResponseClass === "Error")) {
      includeExtended = false;
      reply = await callOwaInPage(page, origin, auth, "FindItem", buildFindItemPayload(items.length, batchSize, false));
      if (reply.status === 401 || reply.status === 440) return { authExpired: true, status: reply.status };
      parsed = null;
      if (reply.status === 200) {
        try { parsed = JSON.parse(reply.text); } catch { parsed = null; }
      }
    }
    const msg = parsed?.Body?.ResponseMessages?.Items?.[0];
    if (reply.status !== 200 || !msg || msg.ResponseClass === "Error") {
      return { failed: true, status: reply.status };
    }
    const folder = msg.RootFolder || {};
    if (folder.TotalItemsInView === 0) break;
    const pageItems = Array.isArray(folder.Items) ? folder.Items : [];
    if (!pageItems.length) break;
    items.push(...pageItems);
    if (folder.IncludesLastItemInRange === true || pageItems.length < batchSize) break;
  }

  const trimmed = items.slice(0, limit);
  const itemIds = [...new Set(trimmed.map(item => item?.ItemId?.Id).filter(id => typeof id === "string" && id.trim()))];
  const bodies = {};
  for (let start = 0; start < itemIds.length; start += 25) {
    const chunk = itemIds.slice(start, start + 25);
    const reply = await callOwaInPage(page, origin, auth, "GetItem", buildGetItemPayload(chunk));
    if (reply.status !== 200) continue;
    let parsed;
    try { parsed = JSON.parse(reply.text); } catch { continue; }
    const messages = parsed?.Body?.ResponseMessages?.Items;
    if (!Array.isArray(messages)) continue;
    for (const response of messages) {
      for (const entry of response?.Items || []) {
        const id = entry?.ItemId?.Id;
        const val = entry?.Body?.Value;
        if (typeof id === "string" && typeof val === "string") bodies[id] = val;
      }
    }
  }
  return { items: trimmed, bodies };
}

// Fallback DOM collector that always resets scrollTop = 0 to scan from the newest inbox item,
// and optionally clicks visible rows to capture reading-pane full bodies when OWA service.svc is unavailable.
export async function collectOutlookFromTop(limit = 30, expectedOrigin) {
  try {
    const hosts = ["outlook.office365.com", "outlook.office.com", "outlook.live.com", "outlook.cloud.microsoft"];
    if (location.origin !== expectedOrigin || location.port || location.protocol !== "https:" || !hosts.includes(location.hostname) || !/^\/mail(?:\/|$)/.test(location.pathname)) {
      throw new Error("OUTLOOK_ROUTE");
    }
    const clean = s => (s || "").replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && !e.closest('[hidden],[inert],[aria-hidden="true"]');
    const text = e => clean(e?.innerText || e?.textContent || "");
    const delay = ms => new Promise(r => setTimeout(r, ms));
    const lists = [...document.querySelectorAll('[role="listbox"], [role="grid"], [role="treegrid"], [role="list"][aria-label], [data-app-section="MessageList"]')].filter(visible);
    const list = lists.find(e => /message|mail|邮件|郵件|邮件列表|消息列表/i.test(e.getAttribute("aria-label") || ""))
      || lists.find(e => e.getAttribute("data-app-section") === "MessageList")
      || lists.find(e => e.querySelector("[data-convid], [data-itemid], [data-item-id]"))
      || lists.find(e => e.querySelectorAll('[role="option"]').length > 1);
    if (!list || list.closest('[aria-busy="true"]')) throw new Error("OUTLOOK_LIST_MISSING");

    const rows = () => {
      const direct = [...list.querySelectorAll('[role="option"], [role="listitem"], [data-convid], [data-itemid], [data-item-id]')].filter(visible);
      const items = direct.length ? direct : [...list.querySelectorAll('[role="row"]')].filter(e =>
        visible(e) && !e.matches?.('[role="columnheader"], [role="rowheader"]') && text(e).split("\n").filter(Boolean).length >= 2);
      return items.filter((e, i, all) => !all.some((parent, j) => i !== j && parent.contains(e)));
    };
    if (!rows().length) throw new Error("OUTLOOK_LIST_MISSING");

    const canScroll = e => e && e.scrollHeight > e.clientHeight + 24 && /(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY);
    const descendants = [...list.querySelectorAll("*")].filter(canScroll).sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
    let scroller = canScroll(list) ? list : (descendants[0] || list);
    if (!canScroll(scroller)) {
      let parent = list.parentElement;
      while (parent && parent !== document.body) {
        if (canScroll(parent)) { scroller = parent; break; }
        parent = parent.parentElement;
      }
    }

    const subjectSelector = '[data-field="subject"],[data-testid="message-subject"],[data-testid="subject"],[data-testid="messageSubject"],[role="heading"],[class*="Subject"],[class*="subject"]';
    const senderSelector = '[data-field="sender"],[data-testid="message-sender"],[data-testid="senderName"]';
    const readOpenPaneBody = () => {
      const eligible = e => visible(e) && !e.closest('[contenteditable]:not([contenteditable="false"]),[role="textbox"],form') &&
        !e.querySelector('[contenteditable]:not([contenteditable="false"]),[role="textbox"],textarea') && !list.contains(e) && text(e).length > 0;
      const selectors = [
        '[aria-label="邮件正文"], [aria-label="郵件本文"], [aria-label="郵件內文"], [aria-label="Message body"], [data-testid="message-body"]',
        '[role="document"],.x_readmsgbody,.ReadMsgBody,#readmsgbody'
      ];
      const pane = document.querySelector('[data-app-section="ReadingPane"],[aria-label="Reading pane" i],[aria-label="阅读窗格"],[aria-label="閱讀窗格"]');
      if (!pane || pane.closest('[aria-busy="true"]')) return null;
      const bodies = selectors.map(sel => [...pane.querySelectorAll(sel)].filter(eligible)).find(nodes => nodes.length) || [];
      const unique = bodies.filter((e, i, all) => !all.some((parent, j) => i !== j && parent.contains(e)));
      if (unique.length !== 1) return null;
      const bodyNode = unique[0], owner = bodyNode.closest('[data-itemid],[data-item-id]');
      const heading = [...pane.querySelectorAll('[role="heading"],h1,h2,h3')].filter(e => visible(e) && !bodyNode.contains(e)).map(text);
      return { text: text(bodyNode), id: owner?.getAttribute('data-itemid') || owner?.getAttribute('data-item-id'), heading };
    };

    const startTop = scroller.scrollTop;
    const found = new Map();
    let unchanged = 0;
    const bodyBudget = Math.min(limit, 30);
    let capturedBodies = 0;
    try {
      if (scroller.scrollTop > 0) {
        scroller.scrollTop = 0;
        scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
        await delay(420);
      }
      for (let step = 0; step < 50 && found.size < limit; step++) {
        if (!list.isConnected) break;
        const before = found.size;
        for (const row of rows()) {
          const snippet = text(row).slice(0, 6000);
          const label = clean(row.getAttribute("aria-label")).slice(0, 6000);
          const lines = snippet.split("\n").filter(Boolean);
          const idNode = row.matches?.("[data-convid], [data-itemid], [data-item-id]") ? row : row.querySelector?.("[data-convid], [data-itemid], [data-item-id]");
          const stable = idNode?.getAttribute("data-itemid") || idNode?.getAttribute("data-item-id") || idNode?.getAttribute("data-convid");
          const sourceKey = stable ? `outlook:${location.origin}:${stable}` : `row:${label || snippet}`;
          if (found.has(sourceKey)) continue;
          const titleNode = row.querySelector(subjectSelector);
          const title = text(titleNode).slice(0, 2000) || lines.slice(0, 3).join(" · ").slice(0, 220) || label.slice(0, 220);
          if (!title && !snippet) continue;
          const time = row.querySelector("time");
          let body = "";
          let sourceURL = "";
          if (capturedBodies < bodyBudget) {
            try {
              const prevBody = readOpenPaneBody();
              const itemId = idNode?.getAttribute('data-itemid') || idNode?.getAttribute('data-item-id');
              const excerpt = text(row.querySelector('[data-field="preview"],[data-testid="message-preview"],[data-testid="messagePreview"]')).replace(/(?:\.{2,}|…)+$/, "").trim();
              row.click();
              for (let wait = 0; wait < 8; wait++) {
                await delay(160);
                const candidate = readOpenPaneBody();
                if (!candidate) continue;
                const sameItem = itemId && candidate.id === itemId;
                if (itemId && candidate.id && !sameItem) continue;
                const fresh = candidate.text !== prevBody?.text || (sameItem && prevBody?.id === itemId);
                if (fresh && candidate.heading.includes(text(titleNode)) && (sameItem || (excerpt.length >= 8 && candidate.text.includes(excerpt)))) {
                  body = candidate.text.slice(0, 38000);
                  break;
                }
              }
              if (body) capturedBodies++;
              if (body && /\/(?:id|deeplink\/read)\/[^/]+\/?$/i.test(location.pathname)) {
                sourceURL = location.origin + location.pathname;
              }
            } catch {}
          }
          found.set(sourceKey, {
            sourceKey,
            sourceOrigin: location.origin,
            title,
            subject: text(titleNode).slice(0, 2000) || title,
            sender: text(row.querySelector(senderSelector)).slice(0, 300),
            date: time?.getAttribute("datetime") || text(time),
            preview: [label, snippet].filter(Boolean).join("\n").slice(0, 6000),
            body,
            ...(sourceURL && { sourceURL }),
            coverage: body ? "body" : "preview"
          });
          if (found.size >= limit) break;
        }
        unchanged = found.size === before ? unchanged + 1 : 0;
        if (unchanged >= 4 || found.size >= limit) break;
        scroller.scrollTop += Math.max(240, scroller.clientHeight * 0.8);
        scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
        await delay(420);
      }
    } finally {
      if (scroller.isConnected) scroller.scrollTop = startTop;
    }
    return { items: [...found.values()] };
  } catch (error) {
    return { error: error.message || "OUTLOOK_CHANGED" };
  }
}

export function projectOutlookWithPython(payload) {
  const input = JSON.stringify(payload);
  if (Buffer.byteLength(input) > 15 * 1024 * 1024) throw browserFailure("OUTLOOK_CRAWL_FAILED");
  return new Promise((resolve, reject) => {
    const worker = execFile("python3", ["-I", outlookPythonParser], { timeout: 15000, maxBuffer: 15 * 1024 * 1024 }, (err, output) => {
      if (err) return reject(browserFailure("OUTLOOK_CRAWL_FAILED"));
      try {
        const parsed = JSON.parse(output);
        if (!Array.isArray(parsed?.mails) || typeof parsed?.note !== "string") return reject(browserFailure("OUTLOOK_CRAWL_FAILED"));
        resolve(parsed);
      } catch {
        reject(browserFailure("OUTLOOK_CRAWL_FAILED"));
      }
    });
    worker.stdin.on("error", () => reject(browserFailure("OUTLOOK_CRAWL_FAILED")));
    worker.stdin.end(input);
  });
}

async function crawlOutlookWithPython(browser, page, origin, limit) {
  ensurePageOwaWatcher(page);
  if (isSignInUrl(page.url())) throw browserFailure("OUTLOOK_LOGIN_REQUIRED");

  let auth = await resolveOwaAuth(page, origin);
  let owa = (auth.authorization || auth["x-owa-canary"])
    ? await fetchOwaItemsAndBodies(page, origin, auth, limit)
    : { authExpired: true };

  if ((owa.authExpired || owa.failed) && typeof browser?.newPage === "function") {
    let probe;
    const startedAt = Date.now();
    try {
      probe = await browser.newPage();
      ensurePageOwaWatcher(probe);
      await probe.goto(origin + "/mail/inbox", { waitUntil: "domcontentloaded", timeout: 22000 }).catch(() => {});
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        if (isSignInUrl(probe.url())) throw browserFailure("OUTLOOK_LOGIN_REQUIRED");
        const fresh = owaAuthStore.get(origin);
        if (fresh && fresh.updatedAt >= startedAt) break;
        const candidate = await resolveOwaAuth(probe, origin);
        if (candidate["x-owa-canary"] && !auth["x-owa-canary"]) break;
        await new Promise(r => setTimeout(r, 400));
      }
      if (isSignInUrl(probe.url())) throw browserFailure("OUTLOOK_LOGIN_REQUIRED");
      const refreshedAuth = await resolveOwaAuth(probe, origin);
      if (refreshedAuth.authorization || refreshedAuth["x-owa-canary"]) {
        owa = await fetchOwaItemsAndBodies(probe, origin, refreshedAuth, limit);
      }
    } finally {
      if (probe) await probe.close().catch(() => {});
    }
  }

  if (Array.isArray(owa?.items)) {
    return projectOutlookWithPython({
      origin,
      limit,
      mode: "owa",
      items: owa.items,
      bodies: owa.bodies || {}
    });
  }

  // Fallback to top-of-inbox DOM + reading-pane crawl normalized through Python.
  const domResult = await page.mainFrame().isolatedRealm().evaluate(collectOutlookFromTop, limit, origin);
  if (domResult?.error || !Array.isArray(domResult?.items)) throw browserFailure(domResult?.error || "OUTLOOK_LIST_MISSING");
  return projectOutlookWithPython({
    origin,
    limit,
    mode: "dom",
    items: domResult.items
  });
}

export async function verifiedOutlookDetail(evaluate, mail, origin, options) {
  const verified = options ? await evaluate(readOutlookDetail, mail, origin, options) : await evaluate(readOutlookDetail, mail, origin);
  if (!verified?.mail) throw browserFailure(verified?.error || "OUTLOOK_DETAIL_MISSING");
  const record = verified.mail;
  if (record.coverage !== "body" || typeof record.body !== "string" || !record.body.trim() ||
      record.sourceOrigin !== origin || (mail.sourceKey && mail.sourceKey !== record.sourceKey) ||
      (mail.sourceURL && mail.sourceURL !== record.sourceURL) || (mail.id && mail.id !== record.id)) {
    throw browserFailure("OUTLOOK_DETAIL_MISSING");
  }
  if (record.body.length > readerBodyLimit) throw browserFailure("OUTLOOK_BODY_LIMIT");
  return record;
}

export async function captureOutlookDetail(evaluate, mail, origin, options) {
  const record = await verifiedOutlookDetail(evaluate, mail, origin, options);
  return { mail: { ...record, bodyComplete: true } };
}

const detailMetricFields = [
  ...[1,2].flatMap(i => ["Inner","Text","ParentText","HiddenText","Prefix","Windows","UniqueWindows","Sender","Date","SubjectFirst","Collapsed","Expanded","ClosedButtons",
    "SafeExpand","Images","VisibleImages","AltImages","AltChars","TitleChars","Links","Frames","Docs","Short"].map(f => "candidate"+i+f)),
  "lists","rows","rowIds","rowSubjects","panes","mains","headings","matchingHeadings","explicitBodies","documents",
  "labelledBodies","readContainers","selectable","selectableWithExcerpt","frames","bodyCandidates","matchingBodyExcerpts","prefix24","prefix48","prefix96","matchingBodyTitles",
  "longestPrefix","secondPrefix","laterWindows","twoLaterWindows","matchingSenders","matchingDates","matchedLocatedRow",
  "matchingBodyIds","maxBodyDepth","hasSavedExcerpt","hasSavedStable","onTargetRoute","locatorOpened"
];

async function logDetailStructure(page, mail, origin, located, existingPage) {
  if (!page || !URL.canParse(page.url()) || new URL(page.url()).origin !== origin) return;
  const safe = { existingPage, measured: false };
  try {
    const realm = page.mainFrame().isolatedRealm();
    const snapshot = await realm.evaluate(readOutlookDetail, mail, origin, { mode: "diagnose", located });
    for (const name of detailMetricFields) {
      const value = snapshot?.metrics?.[name];
      if (typeof value === "boolean") safe[name] = value;
      else if (Number.isSafeInteger(value) && value >= 0) safe[name] = Math.min(value, 9999);
    }
    safe.measured = Object.hasOwn(safe, "rows");
  } catch {}
  console.warn("outlook_detail_dom " + JSON.stringify(safe));
}

async function detailInBrowser(browser, pages, mail) {
  if (!mail?.title) throw browserFailure("OUTLOOK_NO_IDENTITY");
  const keyOrigin = /^outlook:(https:\/\/[^/:]+):/.exec(mail.sourceKey || "")?.[1];
  const linkOrigin = mail.sourceURL && URL.canParse(mail.sourceURL) ? new URL(mail.sourceURL).origin : "";
  const origins = new Set(pages.map(p => new URL(p.url()).origin));
  const origin = mail.sourceOrigin || keyOrigin || linkOrigin || (origins.size === 1 ? [...origins][0] : "");
  if (!outlookOrigins.has(origin) || [keyOrigin, linkOrigin].some(o => o && o !== origin)) throw browserFailure("OUTLOOK_SOURCE_ORIGIN");
  if (mail.sourceURL && !safeOutlookURL(mail.sourceURL, origin)) throw browserFailure("OUTLOOK_SOURCE_URL");
  const existing = pages.find(p => new URL(p.url()).origin === origin);
  let page = existing, temporary, locatedOnPage, locatedOnExisting, lastFailure;
  const started = Date.now();
  const evaluateOn = p => {
    const realm = p.mainFrame().isolatedRealm();
    return (fn, ...args) => realm.evaluate(fn, ...args);
  };
  async function tryRead(p, options) {
    try { return await captureOutlookDetail(evaluateOn(p), mail, origin, options); }
    catch (error) {
      if (!(error instanceof ApiError) || !["OUTLOOK_DETAIL_MISSING", "OUTLOOK_DETAIL_INCOMPLETE", "OUTLOOK_SEARCH_EMPTY", "OUTLOOK_NONUNIQUE", "OUTLOOK_BODY_AMBIGUOUS"].includes(error.code)) throw error;
      if (lastFailure?.code !== "OUTLOOK_DETAIL_INCOMPLETE") lastFailure = error;
      return null;
    }
  }
  async function locate(p) {
    const evaluate = evaluateOn(p);
    const before = await evaluate(readOutlookDetail, mail, origin, { mode: "beforeLocate" });
    const result = await evaluate(locateOriginalMail, mail, origin);
    if (result?.opened && result.sourceOrigin === origin && safeOutlookURL(result.sourceURL, origin)) {
      return { ...result, prior: before?.prior || [] };
    }
    if (result?.error === "OUTLOOK_NONUNIQUE") throw browserFailure(result.error);
    return null;
  }
  try {
    const context = existing?.browserContext?.() || browser;
    if (typeof context.newPage === "function") {
      temporary = await context.newPage();
      page = temporary;
      const startURL = mail.sourceURL ? origin + new URL(mail.sourceURL).pathname : origin + "/mail/";
      await page.goto(startURL, { waitUntil: "domcontentloaded", timeout: 18000 });
      if (isSignInUrl(page.url())) throw browserFailure("OUTLOOK_LOGIN_REQUIRED");
      if (page.waitForSelector) await page.waitForSelector('[data-app-section="ReadingPane"],[aria-label="Reading Pane" i],[aria-label="阅读窗格"],[aria-label="閱讀窗格"],[data-app-section="MessageList"],[role="listbox"],[role="grid"],[role="treegrid"],[role="list"][aria-label]', { timeout: 14000 }).catch(() => {});
    }
    if (!page) throw browserFailure("OUTLOOK_TAB_REQUIRED");
    if (isSignInUrl(page.url())) throw browserFailure("OUTLOOK_LOGIN_REQUIRED");
    if (!URL.canParse(page.url()) || new URL(page.url()).origin !== origin) throw browserFailure("OUTLOOK_SOURCE_ORIGIN");
    if (safeOutlookURL(page.url(), origin)) {
      const opened = await tryRead(page, { mode: "opened" });
      if (opened) return opened;
    }
    locatedOnPage = await locate(page);
    if (locatedOnPage) {
      const opened = await tryRead(page, { mode: "opened", located: locatedOnPage });
      if (opened) return opened;
    } else {
      const found = await tryRead(page);
      if (found) return found;
    }
    if (existing && existing !== page && Date.now() - started < 57000) {
      if (safeOutlookURL(existing.url(), origin)) {
        const current = await tryRead(existing, { mode: "opened" });
        if (current) return current;
      }
      locatedOnExisting = await locate(existing);
      if (locatedOnExisting) {
        const options = { mode: "opened", located: locatedOnExisting };
        const opened = await tryRead(existing, options);
        if (opened) return opened;
        if (Date.now() - started < 68000) {
          // Some Outlook sessions render a different conversation layout after a direct load.
          // Carry only the locator's same-origin reading path to the disposable tab.
          await page.goto(origin + new URL(locatedOnExisting.sourceURL).pathname, { waitUntil: "domcontentloaded", timeout: 12000 });
          locatedOnPage = { ...locatedOnExisting, prior: [] };
          const direct = await tryRead(page, { mode: "opened", located: locatedOnPage });
          if (direct) return direct;
        }
      }
    }
    throw lastFailure || browserFailure("OUTLOOK_DETAIL_MISSING");
  } catch (error) {
    await logDetailStructure(page, mail, origin, locatedOnPage, page === existing);
    if (existing && existing !== page) await logDetailStructure(existing, mail, origin, locatedOnExisting, true);
    throw error;
  } finally {
    if (temporary) await temporary.close().catch(() => {});
  }
}

export async function runMailBrowser(browser, path, input) {
  if (!readerBrowserPaths.includes(path)) throw browserFailure("OUTLOOK_CHANGED");
  if (path === "/outlook/scan" && input?.mode === "priority") return readPriorityInbox(browser, collectOutlook, input.diagnostics === true);
  const pages = (await browser.pages()).filter(page => {
    if (!URL.canParse(page.url())) return false;
    const u = new URL(page.url());
    return outlookOrigins.has(u.origin) && !u.username && !u.password && /^\/mail(?:\/|$)/i.test(u.pathname);
  });
  if (path === "/outlook/detail") return detailInBrowser(browser, pages, input?.mail);
  for (const p of pages) ensurePageOwaWatcher(p);
  if (!pages.length && path === "/outlook/crawl" && typeof browser?.pages === "function") {
    const allPages = await browser.pages();
    if (allPages.some(p => isSignInUrl(p.url()))) throw browserFailure("OUTLOOK_LOGIN_REQUIRED");
  }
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
  if ((path === "/outlook/scan" || path === "/outlook/crawl") && ![30, 100, 200].includes(input?.limit)) {
    throw browserFailure("OUTLOOK_CHANGED");
  }
  if (path === "/outlook/crawl") {
    const crawled = await crawlOutlookWithPython(browser, page, origin, input.limit);
    return normalizeOutlookCapture(crawled);
  }
  const result = await realm.evaluate(collectOutlook, path === "/outlook/scan" ? "scan" : "current", input?.limit || 1, origin);
  if (result?.error || !Array.isArray(result?.mails)) throw browserFailure(result?.error);
  return normalizeOutlookCapture(result);
}

export function normalizeOutlookCapture(result) {
  for (const mail of result.mails) {
    // Keep stable Outlook row IDs. Content-based keys need not repeat the entire
    // captured body in backups and across the Unix socket.
    if (mail.sourceKey?.startsWith("body:") || mail.sourceKey?.startsWith("row:")) {
      mail.sourceKey = "capture:" + createHash("sha256").update(mail.sourceKey).digest("hex");
    }
  }
  return result;
}
