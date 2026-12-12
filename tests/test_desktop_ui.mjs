import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

test("desktop settings show the native school form once and manage optional local connections", async t => {
  const root = await mkdtemp(join(tmpdir(), "desktop-ui-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vue = join(root, "node_modules", "vue");
  await mkdir(vue, { recursive: true });
  await writeFile(join(root, "package.json"), '{"type":"module"}');
  await writeFile(join(vue, "package.json"), '{"type":"module","main":"index.js"}');
  await cp(new URL("../web/vendor/vue.esm-browser.prod.js", import.meta.url), join(vue, "index.js"));
  await cp(new URL("../web/src/", import.meta.url), join(root, "src"), { recursive: true });
  const opened = [];
  globalThis.window = Object.assign(new EventTarget(), { open(url) { opened.push(url); } });
  globalThis.document = Object.assign(new EventTarget(), { documentElement: { dataset: { deployment: "private", desktop: "true", inlineLogin: "true" } }, createElement: () => ({}) });
  globalThis.location = { hash: "" };
  const saved = new Map();
  globalThis.localStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const src = name => import(pathToFileURL(join(root, "src", name)).href);
  const { state, open, loadStatus } = await src("store.js");
  const { default: Connections } = await src("components/DesktopConnections.js");
  const { default: App } = await src("App.js");
  const { compile } = await import(pathToFileURL(join(vue, "index.js")).href);
  for (const path of ["App", "components/DesktopConnections", "views/SettingsView", "views/InboxView",
    "views/GradesView", "views/MailReaderView", "views/MaterialsView", "components/MaterialCard"]) {
    const { default: view } = await src(path + ".js");
    compile(view.template, { decodeEntities: text => text });
  }
  const app = App.setup();
  const settings = Connections.setup();
  let formViews = 0;
  settings.schoolForm.value = { scrollIntoView() { formViews++; } };
  assert.equal(app.showWelcome.value, true);
  assert.equal(settings.canvasBusy.value, true);
  assert.deepEqual(state.assignments, []);
  let login = false;
  let cancel = true;
  let ai = false;
  const source = "https://canvas.polyu.edu.hk/courses/1/files/2";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, { method, body }) => {
    calls.push({ url, method, body });
    switch (url) {
      case "./api/integrations/status":
        return Response.json({
          app: { browserEnabled: true },
          canvas: { source: login ? "browser" : null, configured: login, browserNeedsLogin: false },
          outlook: { graphEnabled: false },
          deepseek: { configured: ai }
        });
      case "./api/canvas/sync":
        return Response.json({ courses: [{ id: "1" }], materials: [{ id: "2", source }] });
      case "./api/desktop/canvas":
        if (cancel) return Response.json({ code: "LOGIN_CANCELLED", message: "已取消学校登录。" }, { status: 409 });
        login = method === "POST";
        break;
      case "./api/desktop/ai":
        ai = method === "POST";
        break;
      default: throw Error(url);
    }
    return Response.json({ ok: true });
  });

  await loadStatus();
  assert.equal(state.app.browserEnabled, false);
  assert.equal(settings.loginText.value, "登录理大 Canvas");
  await settings.connect("outlook");
  assert.equal(calls.length, 1);
  app.finishWelcome("settings");
  state.route = "settings"; // The mock window does not dispatch a hashchange.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 2); // Status and one school sign-in only
  assert.deepEqual(calls[1], { url: "./api/desktop/canvas", method: "POST", body: undefined });
  assert.equal(formViews, 1);
  assert.equal(settings.showingForm.value, false);
  assert.equal(settings.canvasNotice.value, "已取消学校登录。");
  assert.equal(app.showWelcome.value, false);

  cancel = false;
  await Promise.all([settings.connect("canvas"), settings.connect("canvas")]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(formViews, 2);
  assert.equal(settings.showingForm.value, false);
  assert.equal(app.showWelcome.value, false);
  assert.equal(saved.get("polyflow-desktop-ready"), "true");
  assert.equal(state.courses.length, 1);
  open("material", "2");
  assert.deepEqual(opened, []);
  assert.deepEqual(state.overlay, { type: "material", id: "2" });
  open("deepseek");
  assert.equal(globalThis.location.hash, "#settings");

  settings.key.value = "dummy-key";
  await settings.updateKey();
  assert.equal(settings.key.value, "");
  assert.equal(state.integration.deepseek.configured, true);
  assert.ok(!JSON.stringify([...saved.values()]).includes("dummy-key"));
  await settings.updateKey(true);
  assert.equal(state.integration.deepseek.configured, false);
  await new Promise(resolve => setImmediate(resolve));
  await settings.connect("canvas", true);
  assert.deepEqual(state.courses, []);
  assert.deepEqual(state.materials, []);
  assert.equal(app.showWelcome.value, false);
});

test("desktop course cards, search and assistant open the local reader, even for expired logins", async t => {
  const { vueFixture } = await import("./vue-fixture.mjs");
  const opened = [];
  globalThis.window = Object.assign(new EventTarget(), { open(url) { opened.push(url); } });
  globalThis.document = Object.assign(new EventTarget(), {
    documentElement: { dataset: { deployment: "private", desktop: "true", inlineLogin: "true" } }, createElement: () => ({})
  });
  globalThis.location = { hash: "#materials" };
  const { load } = await vueFixture(t);
  const { state, close } = await load("store.js");
  const { default: Overlays } = await load("components/Overlays.js");
  const { default: Card } = await load("components/MaterialCard.js");
  const { default: Assistant } = await load("components/WorkspaceCopilot.js");
  const m = { id: "file-1", title: "Schedule.pdf", source: "https://canvas.polyu.edu.hk/courses/1/files/2" };
  state.materials = [m];
  const target = { type: "material", id: m.id };
  Card.setup({ m }).preview();
  assert.deepEqual(state.overlay, target);
  close();
  Overlays.components.SearchPalette.setup().pick(target);
  assert.deepEqual(state.overlay, target);
  close();
  const assistant = Assistant.setup({ visible: false }, { emit() {} });
  const citation = { kind: "material", recordId: m.id, title: m.title, href: m.source };
  assert.equal(assistant.materialLink(citation), "");
  assert.equal(assistant.materialLink({ ...citation, recordId: "stale" }), "");
  assistant.follow(citation);
  assert.deepEqual(state.overlay, target);

  const reader = Overlays.components.MaterialReaderModal.setup({ id: m.id });
  const requests = [];
  t.mock.method(globalThis, "fetch", async url => {
    requests.push(url);
    if (url === "./api/desktop/canvas") return Response.json({ code: "LOGIN_CANCELLED" }, { status: 409 });
    return requests.length === 1
      ? Response.json({ canInlinePdf: true, hasBinary: true, pages: [{ text: "Schedule" }] })
      : Response.json({ code: "CANVAS_BROWSER_LOGIN_REQUIRED", message: "Sign in again." }, { status: 401 });
  });
  await reader.load();
  assert.equal(reader.tab.value, "pdf");
  assert.equal(reader.pdfUrl.value, "./api/materials/file?id=file-1");
  assert.equal(reader.hasParsedContent.value, true);
  await reader.load(true);
  assert.equal(reader.needsSchoolAuth.value, true);
  await reader.submitSchoolLogin();
  assert.equal(requests.length, 2);
  assert.ok(requests.every(url => url.startsWith("./api/materials/inspect?id=file-1&")));
  // A pre-upgrade snapshot can have courses but no active browser connection.
  Object.assign(state.integration, { reachable: true, loading: false });
  Object.assign(state.integration.canvas, { configured: true, source: "device" });
  reader.signIn();
  assert.equal(state.overlay, null);
  assert.equal(location.hash, "#settings");
  assert.equal(state.integration.canvas.browserNeedsLogin, true);
  state.route = "settings";
  const { default: Connections } = await load("components/DesktopConnections.js");
  const settings = Connections.setup();
  settings.schoolForm.value = { scrollIntoView() {} };
  assert.equal(settings.showingForm.value, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests[2], "./api/desktop/canvas");
  assert.deepEqual(opened, []);
});

test("Outlook sign-in, priority previews, collection and original mail stay local and require explicit actions", async t => {
  const { vueFixture } = await import("./vue-fixture.mjs");
  globalThis.window = Object.assign(new EventTarget(), { open() { assert.fail("Unexpected browser window"); } });
  globalThis.location = { hash: "#mail-reader" };
  globalThis.document = Object.assign(new EventTarget(), {
    documentElement: { dataset: { deployment: "private", desktop: "true", inlineLogin: "true" } }, createElement: () => ({})
  });
  const { load, vue } = await vueFixture(t);
  const { state, loadStatus, openMail, open } = await load("store.js");
  const { translationTexts } = await load("i18n.js");
  const { default: Mailbox } = await load("components/DesktopOutlook.js");
  vue.compile(Mailbox.template, { decodeEntities: text => text });
  const settings = (await load("views/SettingsView.js")).default.setup();
  const mailbox = Mailbox.setup();
  const reader = (await load("views/MailReaderView.js")).default.setup();
  const inbox = (await load("views/InboxView.js")).default.setup();
  const sourceOrigin = "https://outlook.office.com", sourceKey = "outlook:" + sourceOrigin + ":local";
  const row = { sourceKey, sourceOrigin, preview: "Meeting at noon", title: "Library hours" };
  const priority = { ...row, id: "web1", subject: row.title, sender: "Tutor", flagged: true };
  const session = { webEnabled: true, graphEnabled: false, source: null, configured: false };
  let library = { revision: 0, mails: [] };
  let expired = false, savedLogin = true;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, { method, body }) => {
    calls.push(url);
    const json = Response.json;
    switch (url) {
      case "./api/integrations/status":
        return json({ outlook: session, canvas: { credentialsSaved: savedLogin }, deepseek: { configured: true } });
      case "./api/desktop/canvas/saved":
        assert.equal(method, "DELETE");
        assert.equal(body, undefined);
        savedLogin = false;
        return json({});
      case "./api/desktop/outlook-web":
        assert.equal(body, undefined);
        session.configured = method === "POST";
        session.source = session.configured ? "browser" : null;
        session.needsLogin = false;
        return json({});
      case "./api/desktop/outlook-web/show":
        return json({});
      case "./api/desktop/outlook-web/locate":
        assert.deepEqual(JSON.parse(body), { id: priority.id });
        return json({ opened: true });
      case "./api/outlook/sync": return json({ mails: [] });
      case "./api/outlook/sync?refresh=1": return json({ mails: [priority], warnings: ["Partial list"] });
      case "/api/mail-reader/state":
        if (method === "PUT") library = { ...JSON.parse(body), revision: library.revision + 1 };
        return json(library);
      case "/api/mail-reader/scan":
        if (expired) return json({ code: "OUTLOOK_LOGIN_REQUIRED" }, { status: 401 });
        assert.deepEqual(JSON.parse(body), { limit: 30 });
        return json({ mails: [row] });
      case "/api/mail-reader/current": return json({ mails: [{ ...row, body: "Body" }] });
      case "/api/mail-reader/locate":
        assert.deepEqual(JSON.parse(body), { id: library.mails[0].id });
        return json({ opened: true });
      default: assert.fail(url);
    }
  });
  await loadStatus();
  assert.equal(state.app.browserEnabled, false);
  assert.equal(mailbox.desktopOutlook.value, true);
  assert.equal(reader.canCollect.value, false);
  assert.ok(!settings.prefs.some(p => p.key === "autoAi"));
  await Promise.all([mailbox.useMailbox("login"), mailbox.useMailbox("login")]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["./api/integrations/status", "./api/desktop/outlook-web", "./api/integrations/status", "./api/outlook/sync"]);
  assert.equal(reader.canCollect.value, true);
  await mailbox.syncOutlook({ force: true });
  assert.deepEqual(state.mailSync.warnings, ["Partial list"]);
  assert.equal(state.mails[0].sourceKey, sourceKey);
  const n = calls.length;
  state.preferences.autoAi = true; // Even if an older version saved this preference.
  openMail(priority.id);
  inbox.select(state.mails[0]);
  assert.equal(calls.length, n);
  assert.ok(!translationTexts(state, []).includes(row.title));
  await mailbox.useMailbox("locate", priority.id);
  assert.equal(calls.at(-1), "./api/desktop/outlook-web/locate");
  await reader.load();
  await reader.importFlagged();
  reader.limit.value = 30;
  await reader.scan("scan");
  assert.equal(library.mails.length, 1, "Same preview from both sources");
  assert.ok(reader.canLocate(library.mails[0]));
  await reader.locate(library.mails[0]);
  assert.equal(calls.at(-1), "/api/mail-reader/locate");
  assert.equal(reader.originalURL({ sourceURL: sourceOrigin + "/mail/id/one" }), "");
  await mailbox.useMailbox("show");
  await reader.scan("current");
  assert.equal(library.mails[0].body, "Body");
  expired = true;
  await reader.scan("scan");
  assert.equal(mailbox.outlookNeedsLogin.value, true);
  assert.equal(reader.canCollect.value, false);
  assert.equal(reader.canLocate(library.mails[0]), false);
  await mailbox.useMailbox("remove");
  assert.equal(state.mails.length, 0);
  assert.equal(library.mails.length, 1, "Reader data is cleared separately");
  open("outlook");
  assert.equal(location.hash, "#settings?outlook=1");
  state.routeParams = { outlook: "1" };
  state.route = "settings";
  const connections = (await load("components/DesktopConnections.js")).default.setup();
  await connections.forgetCredentials();
  assert.equal(state.integration.canvas.credentialsSaved, false);
  assert.ok(!calls.includes("./api/desktop/canvas"), "Managing mail must not start Canvas sign-in");
  assert.ok(calls.every(url => !url.includes("/ai/") && !url.includes("/api/browser/")));
});

test("mail navigation canonicalizes old history entries and keeps priority and library records distinct", async t => {
  const { vueFixture } = await import("./vue-fixture.mjs");
  const entries = ["#home", "#/inbox?source=old%3Fbookmark"];
  let cursor = 1;
  globalThis.window = Object.assign(new EventTarget(), { scrollTo() {} });
  globalThis.document = { documentElement: { dataset: {} }, createElement: () => ({}) };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.location = {
    get hash() { return entries[cursor]; },
    set hash(value) {
      entries.splice(cursor + 1, Infinity, value);
      cursor++;
      window.dispatchEvent(new Event("hashchange"));
    }
  };
  globalThis.history = {
    state: { owner: "fixture" },
    replaceState(state, _, value) { assert.equal(state, this.state); entries[cursor] = value; },
    back() { cursor--; window.dispatchEvent(new Event("hashchange")); }
  };
  const { load } = await vueFixture(t);
  const { initRouter, state, go, priorityUnreadCount, setManualPrioritySummary, refreshManualPrioritySummary } = await load("store.js");
  const { default: App } = await load("App.js");
  const { default: Home } = await load("views/HomeView.js");
  const { default: Copilot } = await load("components/WorkspaceCopilot.js");
  initRouter();
  assert.equal(state.route, "mail-reader");
  assert.deepEqual(state.routeParams, { source: "old?bookmark", tab: "priority" });
  assert.equal(entries.length, 2);
  history.back();
  assert.equal(state.route, "home");
  go("inbox");
  assert.equal(location.hash, "#mail-reader?tab=priority");
  assert.deepEqual(entries, ["#home", "#mail-reader?tab=priority"]);
  state.mails = [{ id: "p", subject: "Flagged", flagged: true, unread: true }, { id: "o", unread: true }];
  const shell = App.setup();
  assert.equal(priorityUnreadCount.value, 1);
  assert.equal(shell.nav.value.find(n => n.route === "mail-reader").countLabel, "1 封重点邮件未读");
  for (const nav of [shell.nav, shell.mobileNav]) {
    assert.equal(nav.value.filter(n => ["inbox", "mail-reader"].includes(n.route)).length, 1);
  }
  const home = Home.setup();
  home.openMail("p");
  assert.equal(location.hash, "#mail-reader?tab=priority");
  assert.equal(state.inbox.selected, "p");
  assert.equal(state.inbox.readerOpen, true);
  assert.equal(priorityUnreadCount.value, 0);
  const sameOutlookMail = { id: "saved-p", title: "Flagged", sourceKey: "inbox:p", manualPriority: true };
  const otherMail = { id: "other", title: "Flagged", manualPriority: true, date: "12月3日" };
  setManualPrioritySummary(10, [sameOutlookMail, otherMail]);
  assert.equal(home.priorityMails.value.length, 2, "matching source is counted once; matching subject stays distinct");
  assert.equal(priorityUnreadCount.value, 1);
  home.openPriorityItem(home.priorityMails.value.find(m => m.readerId === "other"));
  assert.deepEqual(state.routeParams, { mail: "other", tab: "priority" });
  setManualPrioritySummary(11, [{ ...otherMail, manualPriority: false }]);
  setManualPrioritySummary(10, [otherMail]);
  assert.deepEqual(home.priorityMails.value.map(m => m.id), ["p"], "out-of-order responses never restore a removed mark");
  let finishOldRequest, requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++requests === 1) await new Promise(resolve => { finishOldRequest = resolve; });
    return Response.json({ revision: 11 + requests, mails: requests === 1 ? [] : [otherMail] });
  });
  const initialRefresh = refreshManualPrioritySummary();
  const afterMark = refreshManualPrioritySummary(13);
  finishOldRequest();
  await Promise.all([initialRefresh, afterMark]);
  assert.equal(requests, 2, "a refresh started before the write must catch up to its acknowledged revision");
  assert.equal(home.priorityMails.value.at(-1).readerId, "other");
  home.seeMail();
  assert.equal(state.inbox.readerOpen, false);
  const copilot = Copilot.setup({ visible: false }, { emit() {} });
  copilot.follow({ kind: "mail", route: "inbox", recordId: "p" });
  assert.equal(state.inbox.selected, "p");
  assert.equal(location.hash, "#mail-reader?tab=priority");
  copilot.follow({ kind: "mail", route: "mail-reader", recordId: "库/a?b" });
  assert.deepEqual(state.routeParams, { mail: "库/a?b" });
  copilot.follow({ kind: "mail", route: "inbox", recordId: "missing" });
  assert.deepEqual(state.routeParams, { tab: "priority" });
  location.hash = "#inbox?tab=priority&mail=library%2Fitem";
  assert.equal(location.hash, "#mail-reader?mail=library%2Fitem");
  assert.deepEqual(state.routeParams, { mail: "library/item" });
  go("mail-reader");
  assert.equal(location.hash, "#mail-reader");
  assert.deepEqual(state.routeParams, {});
});
