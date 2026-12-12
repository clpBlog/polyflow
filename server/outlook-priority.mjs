import { createHash } from "node:crypto";
import { ApiError } from "./http.mjs";

const outlookOrigins = new Set(["https://outlook.office.com","https://outlook.office365.com","https://outlook.cloud.microsoft"]);

// Executed on a temporary Inbox tab. Interact only with the message-list
// filters, never with messages, toolbar actions on a message, or account UI.
function inboxControls(action, wanted) {
  const shown = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && !e.closest('[hidden],[inert],[aria-hidden="true"]');
  const all = (root, sel) => [...root.querySelectorAll(sel)].filter(shown);
  const clean = s => (s || "").replace(/\s+/g, " ").trim();
  const names = e => [e.getAttribute("aria-label"), e.getAttribute("title"), e.innerText].map(clean).filter(Boolean);
  const patterns = {
    flagged:/^(?:flagged(?: (?:messages|mail))?|已(?:标记|標記|加旗标|加上旗標|標幟)(?:的?[邮郵]件)?)$/i,
    important:/^(?:high (?:importance|priority)|important(?: messages)?|高(?:重要性|优先级|優先順序)(?:邮件|郵件)?|重要(?:邮件|郵件)?)$/i,
    all:/^(?:all(?: (?:messages|mail))?|全部(?:邮件|郵件)?|所有(?:邮件|郵件)?)$/i,
    focused:/^(?:focused|焦点|焦點|重点|重點)$/i, other:/^(?:other|其他|其它)$/i
  };
  const is = (e, k) => names(e).some(n => patterns[k].test(n));
  const active = e => ["aria-selected","aria-checked","aria-pressed"].some(k => e.getAttribute(k) === "true") || e.getAttribute("aria-current") === "page";
  const lists = all(document,'[role="listbox"],[role="grid"],[role="treegrid"],[role="list"][aria-label],[data-app-section="MessageList"]');
  const list = lists.find(e => /message|mail|邮件|郵件|消息/i.test(e.getAttribute("aria-label") || ""))
    || lists.find(e => e.getAttribute("data-app-section") === "MessageList")
    || lists.find(e => e.querySelector('[data-convid],[data-itemid],[data-item-id]'))
    || lists.find(e => e.querySelectorAll('[role="option"]').length > 1);
  const rowSel = '[data-convid],[data-itemid],[data-item-id],[role="option"],[role="listitem"],[role="row"]';
  const outside = e => !e.closest(rowSel + ',[data-app-section="ReadingPane"],article,[role="document"],[contenteditable="true"]');
  const buttons = all(document,'button,[role="button"],[role="tab"]').filter(outside);
  const filter = buttons.find(e => names(e).some(n => /^(?:filter(?:ed)?(?: (?:messages|mail|by|menu|your messages))?|筛选(?:邮件|条件|器)?|篩選(?:郵件|條件|器)?)(?:$|\s*[:：(（,]|\s+-)/i.test(n)));
  const menus = all(document,'[role="menu"],[role="listbox"]').filter(e => e !== list && !e.closest('[data-app-section="ReadingPane"]') && (!list || !list.contains(e)));
  const items = menus.flatMap(menu => all(menu,'[role="menuitemradio"],[role="menuitemcheckbox"],[role="menuitem"],[role="option"],button'));
  const filterKeys = ["all","flagged","important"];
  const explicit = filterKeys.find(k => items.some(e => active(e) && is(e,k))) || filterKeys.find(k => filter && names(filter).some(n => {
    const match = /(?:[:：(（,]|\bby\s+|\s-\s)\s*(.+?)\s*[)）]?$/i.exec(n);
    return match && patterns[k].test(match[1]);
  }));
  const tabs = buttons.filter(e => is(e,"focused") || is(e,"other"));
  const currentTab = ["focused","other"].find(k => tabs.some(e => active(e) && is(e,k)));
  const grouped = ["focused","other"].every(k => tabs.some(e => is(e,k)));
  // Only a bounded list signature crosses evaluations. No message text is
  // included in errors or stored as diagnostic output.
  const renderedRows = list ? all(list,rowSel) : [];
  const declaredCount = renderedRows.reduce((count, row) => Math.max(count, Number(row.getAttribute("aria-setsize")) || 0),
    Number(list?.getAttribute("aria-rowcount")) || 0);
  const signature = renderedRows.slice(0,12).map(e => e.getAttribute("data-itemid") || e.getAttribute("data-item-id") || e.getAttribute("data-convid") || clean(e.innerText).slice(0,55)).join("|");
  // A singleton (or two overlapping filters) can legitimately redraw the
  // very same IDs. Keep only element references in this tab's isolated realm.
  // A changed filter caption on top of untouched stale rows is insufficient.
  const transition = globalThis.__polyflowPriorityTransition;
  const redrawnFor = transition?.rows.length && transition.rows.every(e => !e.isConnected || !list?.contains(e)) ? transition.wanted : "";
  const busy = !!(list?.closest('[aria-busy="true"]') || (list && all(list,'[aria-busy="true"],[role="progressbar"]').length));
  // OWA places its empty illustration and caption beside the virtual list,
  // sometimes in an adjacent pane. Match only provider UI outside mail rows,
  // navigation and reading/compose areas. Diagnostic names are fixed codes.
  const excluded = rowSel + ',article,[role="article"],[role="document"],[role="tree"],nav,[role="navigation"],[contenteditable="true"],[data-app-section*="Reading"],form';
  const notices = renderedRows.length ? [] : all(document,'h1,h2,h3,p,span,[role="heading"],[role="status"],[data-testid*="empty" i],[class*="emptyState" i],[class*="empty-state" i],img[alt],div[aria-label]')
    .filter(e => !e.closest(excluded));
  const phrases = {
    none:/^(?:(?:there (?:are|were) )?no (?:flagged |matching |important |filtered |mail )?(?:messages|items|emails|results)(?: (?:here|found|to (?:show|display)|in (?:this|your|the) (?:inbox|view|folder)|match(?:ing)? (?:this|the|your) filter))?|(?:this|your) (?:focused |other )?(?:inbox|view|folder) is empty|(?:you're|you’re|you are) all caught up|all done(?: for now)?)[.!]?$/i,
    noResults:/^(?:(?:we (?:didn't|didn’t|couldn't|couldn’t) find|there(?:'s|’s| is)|there (?:are|were) no) (?:anything|nothing|items|messages|emails|any (?:items|messages|emails|results))(?: to (?:show|display)(?: here)?| (?:that )?match(?:ing)? (?:this|your|the) filter| in this (?:view|folder))?|nothing (?:here|to (?:show|display)(?: (?:here|right now))?)|no (?:messages|items) (?:match|matched) (?:this|the|your) filter)[.!]?$/i,
    emptyZh:/^(?:(?:没有|沒有|暂无|暫無|找不到|未找到|未找到任何)(?:已标记的|已標記的|任何|可(?:以)?(?:显示|顯示)的|符合(?:筛选|篩選)(?:条件|條件)的)?(?:邮件|郵件|项目|項目|消息|结果|結果|内容|內容)|(?:此|该|此处|这个|這個|您的|你的)?(?:文件夹|資料夾|收件箱|收件匣|视图|檢視|視圖)(?:中(?:没有|沒有)(?:任何)?(?:邮件|郵件|项目|項目)|(?:为|為|是)空的?)|(?:此处|此處|这里|這裡)(?:没有|沒有|暂无|暫無|無)(?:任何)?(?:可(?:以)?(?:显示|顯示)的)?(?:邮件|郵件|项目|項目|内容|內容)|(?:没有|沒有)(?:可(?:供|以)?)?(?:显示|顯示)的(?:内容|內容|邮件|郵件|项目|項目)|(?:收件箱|收件匣)(?:中)?(?:空空如也|是空的))[。！.!]?$/i
  };
  let emptyKind = "";
  for (const el of notices) {
    const labels = [el.innerText,el.getAttribute("aria-label"),el.getAttribute("alt")].filter(s => s && s.length < 160).map(clean);
    emptyKind = Object.keys(phrases).find(k => labels.some(s => phrases[k].test(s))) || "";
    if (emptyKind) break;
  }
  const emptyScope = list?.closest('[data-app-section="MessageList"],[role="main"],main') || list?.parentElement;
  if (!renderedRows.length && !emptyKind && list?.getAttribute("aria-rowcount") === "0") emptyKind = "zeroRows";
  if (!renderedRows.length && !emptyKind && emptyScope && notices.some(e => emptyScope.contains(e) && e.matches('[data-testid*="empty" i],[class*="emptyState" i],[class*="empty-state" i]'))) emptyKind = "emptyComponent";
  const empty = !!emptyKind;
  const folders = all(document,'[role="treeitem"][aria-selected="true"],[role="treeitem"][aria-current],nav [aria-current="page"],[role="navigation"] [aria-current="page"],[data-app-section*="Folder"] [aria-selected="true"],[data-folder-id][aria-selected="true"]');
  const inboxSelected = [...folders,...all(document,'main h1,main h2,[data-app-section="MessageList"] [role="heading"]')].some(e =>
    !e.closest(rowSel + ',[data-app-section="ReadingPane"],[role="document"],article') && names(e).some(n => /^(?:Inbox|收件箱|收件匣)(?:$|[\s,，(（]\d|,)/i.test(n)));
  const info = { current:explicit || "", grouped, currentTab, signature, redrawnFor, empty, inboxSelected, ready:!busy && !!(renderedRows.length || empty), menu:!!items.length,
    visible:document.visibilityState === "visible",
    listCount:lists.length, rows:renderedRows.length, declaredCount, stableRows:list ? all(list,'[data-itemid],[data-item-id],[data-convid]').length : 0,
    pageRows:all(document,'[data-convid],[data-itemid],[data-item-id]').length, busy, folders:folders.length, emptyKind,
    headings:notices.filter(e => e.matches('h1,h2,h3,[role="heading"]')).length, notices:notices.filter(e => e.matches('[role="status"]')).length,
    options:filterKeys.filter(k => items.some(e => is(e,k))), hasFilter:!!filter };
  if (action === "menu" && filter && !info.menu) filter.click();
  if (action === "dismiss" && filter && info.menu) filter.click();
  if (action === "choose" || action === "tab") {
    const target = (action === "choose" ? items : tabs).find(e => is(e,wanted));
    if (target) {
      globalThis.__polyflowPriorityTransition = {wanted, rows:renderedRows.slice(0,12)};
      target.click();
    }
  }
  return info;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const priorityFailure = (code = "OUTLOOK_PRIORITY_LIST") => new ApiError(409, code,
  code === "OUTLOOK_LOGIN_REQUIRED" ? "请在服务器 Chrome 中登录 Outlook。" : "Outlook 邮件列表尚未完整显示。请稍后重试，已保存的重点邮件会保留。");

function inboxAddress(pages) {
  const candidates = pages.map(p => URL.canParse(p.url()) ? new URL(p.url()) : null)
    .filter(u => u && outlookOrigins.has(u.origin) && !u.username && !u.password && /^\/mail(?:\/|$)/i.test(u.pathname));
  const paths = new Set(candidates.map(u => u.origin + "/mail/" + (/^\/mail\/(\d+)(?:\/|$)/.exec(u.pathname)?.[1] || "0") + "/inbox"));
  if (paths.size > 1) throw priorityFailure(); // do not silently switch school accounts
  const inbox = candidates.find(u => /^\/mail(?:\/\d+)?\/inbox(?:\/|$)/i.test(u.pathname));
  if (inbox) return inbox.origin + inbox.pathname.match(/^\/mail(?:\/\d+)?\/inbox/i)[0];
  const root = candidates.find(u => /^\/mail(?:\/\d+)?\/?$/i.test(u.pathname));
  if (root) return root.origin + root.pathname;
  return [...paths][0] || "https://outlook.office.com/mail/0/inbox";
}

function routeClass(href) {
  if (!URL.canParse(href)) return "invalid";
  const url = new URL(href);
  if (/^(?:login\.microsoftonline\.com|login\.microsoft\.com|login\.windows\.net|login\.live\.com|connect\.polyu\.edu\.hk)$/.test(url.hostname) ||
      /(?:^|\.)duosecurity\.com$/.test(url.hostname) || (outlookOrigins.has(url.origin) && /^\/(?:owa\/auth|login|auth)(?:\/|$)/i.test(url.pathname))) return "login";
  if (!outlookOrigins.has(url.origin)) return "other";
  if (/^\/mail(?:\/\d+)?\/inbox(?:\/|$)/i.test(url.pathname)) return "inbox";
  if (/^\/mail(?:\/\d+)?\/?$/i.test(url.pathname)) return "mail-root";
  if (/^\/mail(?:\/\d+)?\/id\/[^/]+\/?$/i.test(url.pathname)) return "selected-item";
  if (/^\/mail(?:\/\d+)?\/(?:sentitems|deleteditems|drafts|archive|junkemail|search)(?:\/|$)/i.test(url.pathname)) return "other-folder";
  return /^\/mail(?:\/|$)/i.test(url.pathname) ? "mail-folder" : "outlook-other";
}

async function visiblePage(pages) {
  const visible = await Promise.all(pages.map(async p => {
    try { return await p.mainFrame().isolatedRealm().evaluate(() => document.visibilityState === "visible") === true ? p : null; }
    catch { return null; }
  }));
  const found = visible.filter(Boolean);
  return found.length === 1 ? found[0] : null;
}

export async function readPriorityInbox(browser, collector, diagnostics = false) {
  const existing = await browser.pages();
  const address = inboxAddress(existing);
  const originalFront = await visiblePage(existing);
  const page = await browser.defaultBrowserContext().newPage({ background:true });
  let stage = "navigate", last, httpStatus = 0, scanned = 0, verifiedEmptyView = false, inForeground = false;
  const trace = [];
  const mails = new Map();
  function diagnostic(outcome, route = routeClass(page.url()), s = last) {
    console.info("[outlook-priority]",JSON.stringify({stage,outcome,route,httpStatus,tabs:existing.length,
      lists:s?.listCount || 0, rows:s?.rows || 0, stable:s?.stableRows || 0, pageRows:s?.pageRows || 0, empty:!!s?.empty,
      busy:!!s?.busy, filter:!!s?.hasFilter, grouped:!!s?.grouped, folders:s?.folders || 0, inbox:!!s?.inboxSelected,
      emptyKind:s?.emptyKind || "none", headings:s?.headings || 0, statuses:s?.notices || 0, visible:!!s?.visible, scanned, verifiedEmptyView, trace}));
  }
  function addResult(result,origin) {
    if (Number.isSafeInteger(result.scanned)) scanned = Math.max(scanned,result.scanned);
    if (result.verifiedEmptyView === true) verifiedEmptyView = true;
    for (const m of result.mails) {
      const id = "web-" + createHash("sha256").update(origin + "\n" + m.identifier).digest("hex");
      const old = mails.get(id);
      const iso = /^\d{4}-\d{2}-\d{2}T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/i.test(m.date);
      const time = iso ? Date.parse(m.date) : NaN;
      const sourceKey = m.sourceKey || (m.identifier.startsWith("row:") ? "capture:" + createHash("sha256").update(m.identifier).digest("hex") : "");
      mails.set(id,{ id, sourceKey, sourceOrigin:origin, subject:m.title.slice(0,300), sender:m.sender.slice(0,200), preview:m.preview,
        receivedAt:Number.isFinite(time) ? new Date(time).toISOString() : "", link:m.sourceURL || null,
        flagged:!!(old?.flagged || m.flagged), important:!!(old?.important || m.important), unread:m.unread });
    }
  }
  function snapshot(complete,warning) {
    const items = [...mails.values()];
    return { fetchedAt:new Date().toISOString(), mails:items, events:[], priorityComplete:complete, scanned, verifiedEmptyView,
      counts:{ mails:items.length, unread:items.filter(m => m.unread).length, events:0 }, warnings:complete ? [] : [warning] };
  }
  async function readExisting() {
    let sampled = false;
    for (const owner of existing) {
      if (owner.browserContext && page.browserContext && owner.browserContext() !== page.browserContext()) continue;
      const route = routeClass(owner.url());
      if (!["inbox","mail-root","selected-item","mail-folder"].includes(route)) continue;
      try {
        const realm = owner.mainFrame().isolatedRealm();
        const s = await realm.evaluate(inboxControls,"","");
        stage = "existing-visible";
        diagnostic("observe",route,s);
        if (route !== "inbox" && !s.inboxSelected && !(route === "mail-root" && !s.folders) && !(s.grouped && ["mail-root","selected-item"].includes(route))) continue;
        const origin = new URL(owner.url()).origin;
        const result = await realm.evaluate(collector,"inboxVisible",600,origin);
        if (!Array.isArray(result?.mails) || !(result.scanned > 0 || s.empty)) continue;
        addResult(result,origin);
        sampled = true;
      } catch { /* A closed or navigating tab cannot establish coverage. */ }
    }
    return sampled;
  }
  try {
    // OWA redirects during startup and can render the mailbox before its
    // DOMContentLoaded event. Check the live DOM after a navigation timeout.
    const response = await page.goto(address, { waitUntil:"domcontentloaded", timeout:12000 }).catch(() => null);
    httpStatus = response?.status() || 0;
    if (httpStatus === 401) throw priorityFailure("OUTLOOK_LOGIN_REQUIRED");
    if (httpStatus >= 400) throw priorityFailure();
    const realm = page.mainFrame().isolatedRealm();
    const observe = async (action = "", wanted = "") => {
      if (inForeground && !await realm.evaluate(()=>document.visibilityState === "visible")) throw priorityFailure();
      return last = await realm.evaluate(inboxControls,action,wanted);
    };
    const until = Date.now() + 91000;
    async function waitState(predicate, ms = 2200) {
      const stop = Math.min(until,Date.now() + ms);
      do {
        const route = routeClass(page.url());
        if (["inbox","mail-root","selected-item","mail-folder"].includes(route)) {
          const current = await observe().catch(() => null);
          if (current && (route === "inbox" || current.inboxSelected || (route === "mail-root" && !current.folders) ||
              (current.grouped && ["mail-root","selected-item"].includes(route))) && predicate(current)) return current;
        }
        await pause(150);
      } while (Date.now() < stop);
      return null;
    }
    stage = "initial-ready";
    let ready = await waitState(s => s.ready,9000);
    if (!ready && originalFront && ["inbox","mail-root","selected-item","mail-folder"].includes(routeClass(page.url())) &&
        originalFront === await visiblePage(await browser.pages())) {
      stage = "warm-visible";
      try {
        await page.bringToFront();
        ready = await waitState(s => s.ready,2600);
      } finally {
        if (page === await visiblePage(await browser.pages())) await originalFront.bringToFront().catch(() => {});
      }
    }
    if (!ready) throw priorityFailure(routeClass(page.url()) === "login" ? "OUTLOOK_LOGIN_REQUIRED" : "OUTLOOK_PRIORITY_LIST");
    const origin = new URL(page.url()).origin;
    const sampleVisible = async (label = "initial-visible") => {
      const sample = await realm.evaluate(collector,"inboxVisible",600,origin);
      if (!Array.isArray(sample?.mails)) return;
      addResult(sample,origin);
      trace.push([label,sample.scanned || 0,sample.mails.length]);
    };
    await sampleVisible();
    async function read(mode, grouped) {
      stage = mode;
      if (Date.now() + 15000 >= until) return false;
      const before = await observe();
      if (before.empty && !before.busy) {
        await pause(420);
        const stable = await observe();
        if (stable.empty && !stable.busy && stable.emptyKind === before.emptyKind && stable.current === before.current && stable.currentTab === before.currentTab) {
          verifiedEmptyView = true;
          trace.push([mode,"empty",stable.emptyKind || "recognized"]);
          return true;
        }
      }
      const result = await realm.evaluate(collector,mode,600,origin,inForeground);
      trace.push([mode,result?.error ? "collection-error" : result?.complete ? "end" : "partial",result?.scanned || 0]);
      if (grouped && ["OUTLOOK_LIST_MISSING","OUTLOOK_CHANGED","OUTLOOK_PRIORITY_LIST"].includes(result?.error)) return false;
      if (!result || result.error || !Array.isArray(result.mails)) throw priorityFailure();
      addResult(result,origin);
      // In a hidden tab OWA can park a virtual Inbox at one row without
      // rendering its scroller. Its apparent bottom cannot certify coverage.
      if (mode === "inboxPriority" && before.visible === false && !(before.declaredCount > 0) && result.scanned === 1) {
        trace.push(["hidden-singleton","unconfirmed"]);
        return false;
      }
      return result.complete === true && (mode !== "inboxPriority" || !result.onlyFlagged);
    }

    async function selectFilter(wanted) {
      stage = "filter-" + wanted;
      const before = await observe();
      if (before.current === wanted && !before.menu) return true;
      if (!before.hasFilter) return false;
      await observe("menu");
      const menu = await waitState(s => s.menu);
      trace.push([wanted,menu?.current || "unconfirmed",...(menu?.options || [])]);
      if (!menu?.options.includes(wanted)) { await observe("dismiss"); return false; }
      if (menu.current === wanted) { await observe("dismiss"); return true; }
      await observe("choose", wanted);
      const changed = s => s.empty !== before.empty || s.signature !== before.signature || s.redrawnFor === wanted;
      const applied = await waitState(s => s.ready && !s.menu && (s.current === wanted || changed(s)),3400);
      if (!applied) return false;
      // Outlook can update the filter caption while old ordinary rows still
      // occupy the list. Never promote those rows based on the caption alone.
      await pause(550);
      const settled = await waitState(s => s.ready && !s.menu && changed(s),3400);
      if (!settled) return false;
      if (settled.current === wanted) return true;
      await observe("menu");
      const checked = await waitState(s => s.menu);
      await observe("dismiss");
      return checked?.current === wanted;
    }

    async function selectGroup(group) {
      let before = await observe();
      if (before.currentTab === group) return true;
      // Some native filters hide the group tabs until All is restored.
      if (!before.grouped) {
        if (!await selectFilter("all")) return false;
        before = await observe();
        if (before.currentTab === group) return true;
        if (!before.grouped) return false;
      }
      await observe("tab",group);
      return !!await waitState(s => s.currentTab === group && s.ready &&
        (s.signature !== before.signature || s.redrawnFor === group || s.empty),3500);
    }

    async function readTabs(mode, grouped, filter) {
      let complete = true;
      for (const group of grouped ? ["focused","other"] : [null]) {
        if (group && !await selectGroup(group)) { complete = false; continue; }
        if (filter) {
          // OWA may reset a filter to All on a group switch. Confirm it
          // separately in both groups before assigning native filter flags.
          const selected = await selectFilter(filter);
          trace.push([filter,selected ? "selected" : "not-applied",group || "ungrouped",last?.current || "unconfirmed",last?.emptyKind || "none"]);
          if (!selected) { complete = false; continue; }
        }
        if (!await read(mode, grouped)) complete = false;
      }
      return complete;
    }
    async function sweep() {
      const targeted = new Set();
      let ordinaryFirst = false, coveredAll = false, supportsImportance = true, offered = [];
      const start = await observe();
      if (start.hasFilter) {
        await observe("menu");
        const menu = await waitState(s => s.menu);
        await observe("dismiss");
        offered = (menu?.options || []).filter(key => key === "flagged" || key === "important");
        if (menu?.options.includes("all") && menu.options.includes("flagged") && !menu.options.includes("important")) {
          // Modern school OWA omits High importance from this menu. Traverse
          // the intact, verified All list before Flagged can replace it with
          // an empty screen. The native flag filter can still find older mail.
          supportsImportance = false;
          if (menu.current === "all" || await selectFilter("all")) {
            ordinaryFirst = true;
            try { coveredAll = await readTabs("inboxPriority",start.grouped); }
            catch { /* Still check the other independently supported filter. */ }
            trace.push(["all-first",coveredAll ? "end" : "partial"]);
          }
        }
      }
      for (const [key,mode] of [["flagged","inboxFlagged"],["important","inboxImportant"]]) {
        if (key === "important" && !supportsImportance) continue;
        // Separate two empty filtered sets using the ordinary Inbox, so an
        // unchanged previous empty caption can't stand in for the next result.
        if (key === "important" && targeted.has("flagged") && (await observe()).empty) await selectFilter("all");
        if (await readTabs(mode,start.grouped,key)) targeted.add(key);
      }
      // If Outlook offered a native view which could not be checked, an
      // earlier bottom in All (possibly a still-loading list) is insufficient.
      const nativeCovered = offered.every(key => targeted.has(key));
      let complete = (coveredAll && nativeCovered) || targeted.size === 2;
      if (!complete && ordinaryFirst) {
        const current = await observe();
        if (current.ready && !current.menu && current.current === "all") await sampleVisible("all-final-visible");
      }
      if (!complete && !ordinaryFirst) {
        // Navigate back to the unfiltered Inbox only in the temporary tab.
        // If OWA persists a filter, explicitly select All in that tab.
        await page.goto(address,{ waitUntil:"domcontentloaded", timeout:10000 });
        const current = await waitState(s => s.ready || (s.hasFilter && !s.busy),10000);
        if (current) {
          let unfiltered = !current.current || current.current === "all";
          if (current.hasFilter) {
            await observe("menu");
            const menu = await waitState(s => s.menu);
            if (menu?.options.includes("all")) unfiltered = await selectFilter("all");
            else { await observe("dismiss"); unfiltered = false; }
          }
          const restored = await waitState(s => s.ready,8000);
          trace.push(["restore-all",unfiltered ? "selected" : "unconfirmed",restored ? "ready" : "loading"]);
          if (restored) {
            const traversed = await readTabs("inboxPriority",start.grouped || restored.grouped);
            complete = unfiltered && traversed && nativeCovered;
          }
        }
      }
      return complete;
    }
    let complete = false, backgroundFailure;
    try { complete = await sweep(); } catch (error) { backgroundFailure = error; }
    if (!complete && originalFront && Date.now() + 15000 < until &&
        originalFront === await visiblePage(await browser.pages()) &&
        ["inbox","mail-root","selected-item","mail-folder"].includes(routeClass(page.url()))) {
      stage = "foreground-retry";
      trace.push(["foreground","start"]);
      await page.bringToFront();
      inForeground = true;
      try {
        await page.goto(address,{waitUntil:"domcontentloaded",timeout:9000}).catch(() => null);
        const controls = await waitState(s => s.ready || (s.hasFilter && !s.busy),8000);
        if (controls) {
          if (controls.hasFilter) await selectFilter("all");
          if (await waitState(s => s.ready,5000)) await sampleVisible();
          complete = await sweep();
          backgroundFailure = undefined;
        }
      } finally {
        inForeground = false;
        const restore = page === await visiblePage(await browser.pages());
        trace.push(["foreground",restore ? "restore" : "user-switched"]);
        if (restore) await originalFront.bringToFront().catch(() => {});
      }
    }
    if (backgroundFailure && !scanned && !mails.size) throw backgroundFailure;
    if (!complete) await readExisting();
    if (diagnostics || !complete) diagnostic(complete ? "complete" : "partial");
    return snapshot(complete,"Outlook 列表尚未遍历完，本次仅显示已确认的重点邮件。");
  } catch (error) {
    diagnostic(error?.code === "OUTLOOK_LOGIN_REQUIRED" ? "login" : "incomplete");
    if (error?.code !== "OUTLOOK_LOGIN_REQUIRED") {
      if (await readExisting()) return snapshot(false,"仅核对了 Outlook 当前已显示的收件箱邮件，其他邮件尚未检查。");
      if (mails.size) return snapshot(false,"Outlook 列表尚未遍历完，本次仅显示已确认的重点邮件。");
    }
    if (error instanceof ApiError) throw error;
    throw priorityFailure();
  } finally { await page.close().catch(() => {}); }
}
