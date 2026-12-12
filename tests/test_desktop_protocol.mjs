import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Server } from "node:net";
import { canvasOrigin, schoolPage, fetchCanvasApi } from "../desktop/canvas.mjs";
import { site, workspaceProtocol } from "../desktop/protocol.mjs";
import { vault } from "../desktop/vault.mjs";
import { ApiError } from "../server/http.mjs";
import { applyCrawledMails } from "../web/src/mailReader.js";

test("only read school data from the selected Canvas service", async () => {
  assert.ok(schoolPage(canvasOrigin));
  assert.ok(schoolPage("https://login.microsoftonline.com/example"));
  for (const url of ["file:///a", "https://canvas.polyu.edu.hk.example.org", "https://x@canvas.polyu.edu.hk"]) {
    assert.ok(!schoolPage(url));
  }
  let reads = 0;
  const school = { fetch: async (url, options) => {
    reads++;
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "manual");
    return new Response('while(1);{"id":"1"}');
  } };
  const path = "/api/v1/users/self";
  assert.deepEqual(await (await fetchCanvasApi(school, canvasOrigin + path)).json(), { id: "1" });
  await assert.rejects(fetchCanvasApi(school, "https://other.example.org" + path), { status: 403 });
  await assert.rejects(fetchCanvasApi(school, canvasOrigin + "/api/v1/accounts"), { status: 403 });
  assert.equal(reads, 1);
  await assert.rejects(fetchCanvasApi({ fetch: async () => new Response("sign in", { status: 302 }) }, canvasOrigin + path),
    { code: "CANVAS_BROWSER_LOGIN_REQUIRED" });
});

test("desktop backend has no listener or inherited private configuration", async t => {
  t.mock.method(Server.prototype, "listen", () => { throw Error("Unexpected network listener"); });
  t.mock.method(globalThis, "fetch", () => { throw Error("Unexpected network request"); });
  const root = await mkdtemp(join(tmpdir(), "pf-protocol-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  Object.assign(process.env, {
    DEEPSEEK_API_KEY: "ignored", CANVAS_API_TOKEN: "ignored", POLYFLOW_BROWSER_SOCKET: "/nonexistent",
    POLYFLOW_OWNER_USERNAME: "bad:name", POLYFLOW_REMOTE_URL: "https://example.org"
  });
  let signedIn = false, account = 15, reads = 0, failSync = false;
  const scope = () => createHash("sha256").update(canvasOrigin + "/" + account).digest("hex");
  let mailbox = false, mailReads = 0, detailReads = 0, saved = true;
  let crawlReads = 0;
  const preview = { title: "Meeting", coverage: "preview", preview: "Agenda attached",
    sourceKey: "outlook:https://outlook.office.com:selected", sourceOrigin: "https://outlook.office.com" };
  const route = await workspaceProtocol({
    credentialsStatus: async () => ({ credentialsSaved: saved, credentialsError: "" }),
    forgetCredentials: async () => { saved = false; },
    mail: {
      isSignedIn: () => mailbox,
      connect: () => { mailbox = true; },
      disconnect: () => { mailbox = false; },
      request: async (path, options) => {
        if (!mailbox) throw new ApiError(401, "OUTLOOK_LOGIN_REQUIRED", "Sign in");
        if (path === "/outlook/crawl") {
          assert.deepEqual(options, { limit: 30 });
          crawlReads++;
          return { mails: [preview], note: "One preview" };
        }
        if (path === "/outlook/detail") {
          assert.equal(options.mail.sourceKey, preview.sourceKey);
          detailReads++;
          return { mail: { ...options.mail, coverage: "body", body: "Full meeting agenda" } };
        }
        if (path === "/outlook/locate") {
          assert.equal(options.mail.sourceKey, "outlook:fixture");
          return { opened: true };
        }
        assert.equal(path, "/outlook/flagged");
        mailReads++;
        return {
          fetchedAt: new Date().toISOString(), warnings: ["Limited to current view"],
          mails: [{id: "1", flagged: true, subject: "Meeting", sourceKey: "outlook:fixture",
            sourceOrigin: "https://outlook.office.com", body: "never in the snapshot"}]
        };
      }
    },
    dataRoot: root, graph: {}, canvasOrigin,
    ...vault(root, { isEncryptionAvailable: () => false }),
    isSignedIn: () => signedIn,
    loginCanvas: () => { signedIn = true; return scope(); },
    fetchMaterial: async record => {
      assert.equal(record.cacheScope, scope());
      assert.equal(record.moduleId, "4");
      assert.equal(record.source, canvasOrigin + "/courses/23/modules/items/91");
      if (!signedIn) throw new ApiError(401, "CANVAS_BROWSER_LOGIN_REQUIRED", "Sign in again");
      reads++;
      return { meta: { filename: "guide.txt" }, binary: Buffer.from("user " + account) };
    },
    parseMaterial: async ({ bytes }) => ({ format: "text", blocks: [{type: "paragraph", text: bytes.toString()}] }),
    disconnectCanvas: () => { signedIn = false; },
    fetchCanvas: async url => {
      if (!signedIn) throw new ApiError(401, "CANVAS_BROWSER_LOGIN_REQUIRED", "Sign in again");
      const path = new URL(url).pathname;
      if (failSync) throw new ApiError(502, "CANVAS_NETWORK", "Offline");
      if (path.endsWith("/modules")) return Response.json([{ id: 4, name: "Week 1", items: [
        { type: "File", id: 91, title: "guide.txt", html_url: canvasOrigin + "/files/102/preview" }
      ] }]);
      return Response.json(path.endsWith("/self") ? { id: account } : path.endsWith("/courses") ? [{ id: 23, name: "Course" }] : []);
    }
  });
  const call = (path, method = "GET", payload, origin = site) =>
    route(new Request(site + path, { method, body: JSON.stringify(payload), headers: { origin } }));
  const status = async () => (await call("/api/integrations/status")).json();
  const app = await call("/");
  assert.match(await app.text(), /data-desktop="true"/);
  assert.match(app.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal((await call("/", "GET", undefined, canvasOrigin)).status, 403);
  for (const path of ["/login", "/api/auth/credentials", "/api/device-sync/canvas", "/api/school-login",
    "/api/integrations/outlook/graph/callback", "/api/browser/ticket", "/.env.local", "/server.mjs"]) {
    assert.equal((await call(path)).status, 404, path);
  }
  const settings = await status();
  assert.equal(settings.app.accountEditable, false);
  assert.equal(settings.canvas.configured, false);
  assert.equal(settings.deepseek.configured, false);
  assert.equal(settings.outlook.graphEnabled, false);
  assert.equal(settings.outlook.webEnabled, true);
  assert.equal(settings.canvas.credentialsSaved, true);
  assert.equal((await call("/api/desktop/canvas/saved")).status, 404, "no credential read API");
  assert.equal((await call("/api/desktop/canvas/saved", "DELETE", undefined, canvasOrigin)).status, 403);
  const web = "/api/desktop/outlook-web";
  assert.equal((await call(web, "POST")).status, 200);
  const initial = (await status()).outlook;
  assert.equal(initial.source, "browser");
  const mail = async () => (await call("/api/outlook/sync")).json();
  assert.equal((await mail()).mails.length, 0);
  assert.equal(mailReads, 0, "sign-in does not read mail");
  const crawl = "/api/mail-reader/crawl";
  assert.equal((await call(crawl, "POST", { limit: 30 }, canvasOrigin)).status, 403);
  assert.equal((await call(crawl)).status, 405);
  assert.equal((await call(crawl, "POST", { limit: 400 })).status, 400);
  assert.equal(crawlReads, 0);
  const crawled = await call(crawl, "POST", { limit: 30 });
  assert.equal(crawled.status, 200);
  assert.equal(crawlReads, 1);
  const state = await (await call("/api/mail-reader/state")).json();
  const { nextState } = applyCrawledMails(state, (await crawled.json()).mails);
  const [selected] = nextState.mails;
  assert.equal(selected.sourceKey, preview.sourceKey);
  assert.equal((await call("/api/mail-reader/state", "PUT", nextState)).status, 200);
  const detail = "/api/mail-reader/detail";
  assert.equal((await call(detail, "POST", { id: selected.id }, canvasOrigin)).status, 403);
  assert.equal((await call(detail, "GET")).status, 405);
  assert.equal(detailReads, 0);
  const readDetail = async () => {
    const response = await call(detail, "POST", { id: selected.id });
    assert.equal(response.status, 200);
    return response.json();
  };
  const firstRead = await readDetail();
  assert.equal(firstRead.mail.body, "Full meeting agenda");
  assert.equal(firstRead.cached, true);
  const priority = await (await call("/api/outlook/sync?refresh=1")).json();
  assert.equal(priority.mails[0].body, undefined);
  assert.deepEqual(priority.warnings, ["Limited to current view"]);
  assert.equal((await call(web + "/locate", "POST", {id:"1"})).status, 200);
  assert.equal((await call(web + "/locate", "POST", {id:"2"})).status, 404);
  mailbox = false;
  const offlineRead = await readDetail();
  assert.equal(offlineRead.mail.body, firstRead.mail.body);
  assert.equal(offlineRead.revision, firstRead.revision);
  assert.equal(detailReads, 1);
  const briefMark = "/api/mail-reader/read-state";
  const mark = { id: selected.id, read: true };
  assert.equal((await call(briefMark, "POST", mark, canvasOrigin)).status, 403);
  const marked = await call(briefMark, "POST", mark);
  assert.equal(marked.status, 200);
  assert.deepEqual(await marked.json(), { ...mark, previousRevision: firstRead.revision, revision: firstRead.revision + 1 });
  const personal = { id: selected.id, marked: true };
  assert.equal((await call("/api/mail-reader/priority-state", "POST", personal, canvasOrigin)).status, 403);
  const savedPriority = await call("/api/mail-reader/priority-state", "POST", personal);
  assert.equal(savedPriority.status, 200);
  const summary = await (await call("/api/mail-reader/marked")).json();
  assert.equal(summary.revision, (await savedPriority.json()).revision);
  assert.deepEqual(summary.mails.map(m => [m.id, m.briefRead, m.body]), [[selected.id, true, undefined]]);
  assert.equal((await status()).outlook.needsLogin, true);
  assert.equal((await mail()).mails.length, 1, "cached previews survive closing the app");
  assert.equal(mailReads, 1);
  assert.equal((await call(web, "POST")).status, 200);
  assert.notEqual((await status()).outlook.connectionId, initial.connectionId);
  assert.equal((await mail()).mails.length, 0, "new login does not inherit another account's priority mail");
  assert.equal((await call(web, "DELETE")).status, 200);
  assert.equal((await status()).outlook.configured, false);
  assert.equal((await call("/api/desktop/ai", "POST", {key:"not-a-real-key"})).status, 503);
  assert.equal((await call("/api/desktop/canvas", "POST")).status, 200);
  assert.equal((await status()).canvas.source, "browser");
  const id = "canvas-material-23-91";
  const file = "/api/materials/file?id=" + id;
  const inspect = async () => (await call("/api/materials/inspect?id=" + id)).json();
  assert.equal((await inspect()).blocks[0].text, "user 15");
  assert.equal((await call("/api/materials/note", "PUT", { id, note: "private" })).status, 200);
  const getMemory = async () => (await call("/api/copilot/memory")).json();
  const initialMemory = await getMemory();
  assert.deepEqual(initialMemory.learning.map(row => [row.id, row.hasNote]), [[id, true]]);
  const saveMemory = { revision:0, space:initialMemory.space, shareLearning:true,
    items:[{ id:"a", kind:"goal", courseId:"23", text:"Account 15 preference", share:true }] };
  assert.equal((await call("/api/copilot/memory", "PUT", saveMemory)).status, 200);
  assert.equal((await call("/api/materials/file?id=unknown")).status, 404);
  signedIn = false; // Next launch keeps the offline snapshot, not the school's session.
  assert.equal((await status()).canvas.browserNeedsLogin, true);
  const offline = await (await call("/api/canvas/sync?refresh=1")).json();
  assert.equal(offline.courses[0].name, "Course");
  assert.equal(offline.warningCode, "CANVAS_BROWSER_LOGIN_REQUIRED");
  assert.equal((await inspect()).note, "private");
  assert.deepEqual((await getMemory()).items, saveMemory.items);
  assert.equal(await (await call(file)).text(), "user 15");
  assert.equal(reads, 1);
  account = 16;
  failSync = true;
  assert.equal((await call("/api/desktop/canvas", "POST")).status, 502);
  assert.equal((await call(file)).status, 404);
  failSync = false;
  assert.equal((await call("/api/desktop/canvas", "POST")).status, 200);
  assert.equal((await inspect()).note, "");
  const switched = await getMemory();
  assert.notEqual(switched.space, initialMemory.space);
  assert.deepEqual(switched.items, []);
  assert.deepEqual(switched.learning, []);
  assert.equal(switched.shareLearning, false);
  assert.equal((await call("/api/copilot/memory", "PUT", saveMemory)).status, 409);
  assert.equal(await (await call(file)).text(), "user 16");
  assert.equal(reads, 2);
  await call("/api/desktop/canvas", "DELETE");
  assert.equal((await call(file)).status, 404);
  assert.equal((await status()).canvas.configured, false);
  assert.equal((await status()).canvas.credentialsSaved, false);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});
