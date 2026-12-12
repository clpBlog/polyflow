// In a temporary unpacked app, copy this to resources/app/smoke.mjs, set
// package.json main to smoke.mjs, copy both fixture modules beside it, and
// launch. Never ship this entry point.
import { app, BrowserWindow, safeStorage, session } from "electron";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { checkOutlook } from "./outlook-fixture.mjs";
import { docxBytes, pdfBytes, pptxBytes } from "./reader-fixtures.mjs";

const profile = mkdtempSync(join(tmpdir(), "polyflow-smoke-"));
app.setPath("userData", profile);
console.log("Test profile:", profile);
setTimeout(() => app.exit(2), 115_000);
// Use a stand-in for the keychain. No actual desktop credentials or
// keychain entries are created, read or modified by the smoke test.
let fixtureValue;
for (const method of ["isAsyncEncryptionAvailable", "encryptStringAsync", "decryptStringAsync"]) {
  assert.equal(typeof safeStorage[method], "function");
}
safeStorage.isAsyncEncryptionAvailable = async () => true;
safeStorage.encryptStringAsync = async input => { fixtureValue = input; return Buffer.from("test-cipher"); };
safeStorage.decryptStringAsync = async bytes => {
  assert.equal(bytes.toString(), "test-cipher");
  return { result: fixtureValue };
};
await import("./desktop/main.mjs");

app.whenReady().then(async () => {
  const school = session.fromPartition("school");
  const barSession = session.fromPartition("login-bar");
  const cardSession = session.fromPartition("login-card");
  const dummy = { username: "testuser", password: "offline-only!" };
  const files = [
    { id: 4, filename: "Teaching schedule & attendance requirement.pdf", bytes: pdfBytes() },
    { id: 6, filename: "Outline.docx", bytes: docxBytes() },
    { id: 8, filename: "Slides.pptx", bytes: pptxBytes() }
  ];
  const items = files.map(({ id, filename }) => ({ id: id - 1, module_id: 2, type: "File", content_id: id, title: filename }));
  items.push({ id: 9, module_id: 2, type: "Page", page_url: "intro", title: "Introduction" });
  const cdn = "inst-fs-hkg-prod.inscloudgate.net";
  let pdfDownloads = 0;
  let starts = 0, challenged = 0, accepted = 0;
  const relay = "https://sso.canvaslms.com/login/sso?fixture=private";
  const relayRequests = [];
  // All HTTPS traffic in the school session terminates here. The form only
  // accepts dummy values and cancels the default POST before navigation.
  school.protocol.handle("https", request => {
    const { pathname: path, hostname, searchParams } = new URL(request.url);
    const tenant = "canvas-polyu.instructure.com";
    const html = text => new Response(text, { headers: { "Content-Type": "text/html" } });
    if (hostname === "canvas.polyu.edu.hk" && path === "/") {
      starts++;
      return html('<script>location.replace("https://adfs.polyu.edu.hk/adfs/ls/?fixture=private")</script>');
    }
    if (hostname === "adfs.polyu.edu.hk") {
      if (searchParams.get("fixture") === "mfa") {
        challenged++;
        return html(`<h1>Offline verification fixture</h1>
          <button id="confirm" onclick="location.replace('https://${tenant}/login/saml')">Confirm test only</button>`);
      }
      return html(`<h1>Offline test fixture</h1>
        <form id="loginForm" method="post" action="/adfs/ls/">
          <input id="userNameInput" name="UserName" type="email">
          <input id="passwordInput" name="Password" type="password">
          <span id="submitButton" role="button" tabindex="0">Test only</span>
        </form>
        <script>
          const form = document.querySelector("#loginForm");
          form.onsubmit = event => event.preventDefault();
          document.querySelector("#submitButton").onclick = () => {
            form.dataset.clicked = "yes";
            const fields = form.elements;
            if (fields.UserName.value === ${JSON.stringify(dummy.username)} &&
                fields.Password.value === ${JSON.stringify(dummy.password)}) {
              location.replace("/adfs/ls/?fixture=mfa");
            }
          };
        </script>`);
    }
    if (hostname === tenant && path === "/login/saml") return Response.redirect(relay, 302);
    if (hostname === "sso.canvaslms.com") {
      if (path === "/favicon.ico") return new Response(null, { status: 404 });
      relayRequests.push([request.method, request.url]);
      if (request.method !== "GET" || request.url !== relay) return new Response(null, { status: 403 });
      // Lookalike inputs must remain untouched. Continue automatically so
      // the test cannot pass by clicking Sign in a second time.
      return html(`<form id="loginForm" method="post" action="/adfs/ls/">
          <input id="userNameInput" name="UserName" type="email">
          <input id="passwordInput" name="Password" type="password">
          <span id="submitButton" role="button" tabindex="0">Test only</span>
        </form>
        <script>
          const fields = document.querySelector("#loginForm").elements;
          setTimeout(() => {
            if (!fields.UserName.value && !fields.Password.value) location.replace("https://${tenant}/");
          }, 300);
        </script>`);
    }
    if (hostname === cdn && path === "/path") {
      assert.ok(accepted);
      pdfDownloads++;
      return new Response(files[0].bytes, { headers: { "Content-Type": "application/pdf" } });
    }
    if (hostname !== tenant) return new Response(null, { status: 401 });
    if (path === "/") {
      accepted++;
      return html("<h1>Offline test fixture</h1>");
    }
    if (!accepted) return new Response(null, { status: 401 });
    const rows = {
      "/api/v1/users/self": { id: "2" },
      "/api/v1/courses": [{ id: "7", name: "Test Course", course_code: "TEST" }],
      "/api/v1/courses/7/assignments": [{ id: "8", name: "Test Assignment", submission: {} }],
      "/api/v1/courses/7/modules": [{ id: 2, name: "Course guide", items }],
      "/api/v1/courses/7/pages/intro": { title: "Introduction", body: "<h1>Welcome</h1><script>BAD</script><p>Read the guide</p>" },
      "/api/v1/courses/7/assignment_groups": []
    };
    for (const item of items) rows["/api/v1/courses/7/modules/2/items/" + item.id] = item;
    for (const { id, filename, bytes } of files) {
      const url = `/files/${id}/download`;
      rows["/api/v1/courses/7/files/" + id] = { id, filename, url, size: bytes.length };
      if (path === url) return id === 4 ? Response.redirect(`https://${cdn}/path`, 302) : new Response(bytes);
    }
    assert.ok(path in rows, path);
    return new Response("while(1);" + JSON.stringify(rows[path]));
  });
  while (!BrowserWindow.getAllWindows().length) await delay(50);
  const win = BrowserWindow.getAllWindows()[0];
  let additionalWindows = 0;
  app.on("browser-window-created", () => additionalWindows++);
  function viewFor(ses, parent = win.contentView, x = 0, y = 0, shown = true) {
    for (const view of parent.children) {
      const bounds = view.getBounds();
      bounds.x += x;
      bounds.y += y;
      const visible = shown && view.getVisible() && bounds.width > 0 && bounds.height > 0;
      if (view.webContents?.session === ses) return { contents: view.webContents, bounds, visible };
      const child = viewFor(ses, view, bounds.x, bounds.y, visible);
      if (child) return child;
    }
  }
  const run = code => win.webContents.executeJavaScript(code);
  const waitFor = async (condition, label = condition) => {
    const check = typeof condition === "function" ? condition : () => run(condition);
    for (let i = 0; i < 120; i++) {
      if (await check()) return;
      await delay(100);
    }
    throw new Error("Timeout " + label + ": " + await run("document.body.innerText.slice(0,500)"));
  };
  win.webContents.on("console-message", details => {
    if (details.level === "error") console.error(details.message);
  });
  await waitFor("!!document.querySelector('.desktop-login:not(:disabled)')");
  await delay(700); // Let Chromium paint the enabled login button.
  const page = await win.webContents.capturePage();
  writeFileSync(join(profile, "welcome.png"), page.resize({width:880}).toPNG());
  const api = (path, method = "GET", body) => run(
    `fetch(${JSON.stringify("/api/" + path)},${JSON.stringify({ method, body: JSON.stringify(body) })}).then(async r => { if(!r.ok) throw Error(r.status + ' ' + await r.text());return r.json(); })`
  );
  assert.equal((await api("personal-tasks", "POST", { title: "Offline task" })).tasks[0].title, "Offline task");
  await run("document.querySelector('.desktop-login').click()");
  await waitFor("!!document.querySelector('.settings #polyflow-school-form')");
  const cardDOM = (code, gesture = false) => viewFor(cardSession).contents.executeJavaScript(code, gesture);
  const schoolDOM = code => viewFor(school).contents.executeJavaScript(code);
  const storageChoice = () => cardDOM(
    "Array.from(document.querySelectorAll('#once:checked, #plaintext:checked, #encrypted:checked'), field => field.id).join(',')"
  );
  const cardReady = async () => viewFor(cardSession)?.visible && await cardDOM(
    "!!document.querySelector('#netid') && !!document.querySelector('#password[type=password]') && !!document.querySelector('#submit:not(:disabled)')"
  );
  await waitFor(cardReady, "local sign-in form ready");
  assert.equal(await storageChoice(), "once", "a fresh profile defaults to no saved password");
  assert.ok(!viewFor(barSession)?.visible && !viewFor(school)?.visible);
  assert.equal(accepted, 0);
  await cardDOM("document.querySelector('#manual').click()", true);
  const manualShown = () => viewFor(barSession)?.visible && viewFor(school)?.visible &&
    viewFor(school).contents.getURL().startsWith("https://adfs.polyu.edu.hk/");
  await waitFor(manualShown, "manual school form shown");
  assert.ok(!viewFor(cardSession)?.visible);
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  const barDOM = code => viewFor(barSession).contents.executeJavaScript(code);
  await waitFor(async () => /^(?:https:\/\/)?adfs\.polyu\.edu\.hk\/?$/.test(
    await barDOM("document.querySelector('#origin')?.textContent.trim()")
  ), "current sign-in domain without private parameters");

  const originalSize = win.getContentSize();
  const near = (actual, expected) => Math.abs(actual - expected) <= 2;
  const fits = async expanded => {
    const [width, height] = win.getContentSize();
    const area = expanded ? { x: 0, y: 0, width, height } :
      await run("document.querySelector('#polyflow-school-form')?.getBoundingClientRect().toJSON()");
    const top = viewFor(barSession)?.bounds, body = viewFor(school)?.bounds;
    if (!area || !top || !body || (!expanded && area.width >= width)) return false;
    return top.height > 0 && body.height > 0 && near(top.x, area.x) && near(top.y, area.y) &&
      near(top.width, area.width) && near(body.width, area.width) && near(body.x, area.x) &&
      near(body.y, top.y + top.height) && near(top.height + body.height, area.height);
  };
  await waitFor(() => fits(false), "school form and toolbar fit the Canvas card");
  await barDOM("document.querySelector('#expand').click()");
  await waitFor(() => fits(true), "expanded sign-in view fits the main window");
  await barDOM("document.querySelector('#expand').click()");
  await waitFor(() => fits(false), "collapse back into the Canvas card");
  win.setContentSize(720, 540);
  await waitFor(() => win.getContentSize()[0] !== originalSize[0], "window resize");
  await run("document.querySelector('#polyflow-school-form').scrollIntoView({block:'center',behavior:'instant'})");
  await waitFor(() => fits(false), "school panel follows the resized and scrolled card");
  assert.ok(await barDOM("document.querySelector('#back')?.getBoundingClientRect().width > 0"));
  const returned = () => !viewFor(barSession) && !viewFor(school) && !viewFor(cardSession);
  async function cancel() {
    // Let the script return before Back disposes the bar.
    await barDOM("setTimeout(() => document.querySelector('#back').click(), 50)");
    await waitFor(returned, "return to workspace after Back");
    await waitFor("!document.querySelector('#polyflow-school-form') && !!document.querySelector('.desktop-canvas-login:not(:disabled)')");
    assert.equal((await api("integrations/status")).canvas.configured, false);
  }
  async function retry() {
    await run("document.querySelector('.desktop-canvas-login').click()");
    await waitFor(cardReady, "autofill available on retry");
    assert.ok(!viewFor(barSession)?.visible && !viewFor(school)?.visible);
    assert.ok(await cardDOM("document.querySelector('#password').value === ''"));
  }
  const enterDetails = () => cardDOM(`
    document.querySelector("#netid").value = ${JSON.stringify(dummy.username)};
    document.querySelector("#password").value = ${JSON.stringify(dummy.password)};
  `, true);
  const submit = () => cardDOM("document.querySelector('#submit').click()", true);
  async function submitEncrypted() {
    await enterDetails();
    await cardDOM("document.querySelector('#encrypted').click()", true);
    assert.equal(await storageChoice(), "encrypted");
    await submit();
  }
  await cancel();
  win.setContentSize(...originalSize);

  // Change only the offline fixture, after initial form recognition. The
  // client must recheck the destination before writing even one field.
  await retry();
  await schoolDOM("document.querySelector('#loginForm').action = 'https://unapproved.invalid/'");
  await submitEncrypted();
  await waitFor(returned, "changed form must be closed");
  await waitFor("document.body.innerText.includes('已停止代填')");
  assert.equal(challenged, 0);
  assert.equal((await api("integrations/status")).canvas.credentialsSaved, false);
  assert.equal(accepted, 0);

  const attemptsBeforeLogin = starts;
  await retry();
  await submitEncrypted();
  await waitFor(async () => manualShown() && await schoolDOM("!!document.querySelector('#confirm')"),
    "additional verification shown to the user");
  assert.ok(!viewFor(cardSession)?.visible);
  assert.equal(challenged, 1);
  assert.equal(accepted, 0);
  await schoolDOM("setTimeout(() => document.querySelector('#confirm').click(), 50)");
  await waitFor(async () => (await api("integrations/status")).canvas.configured, "Canvas reconnected");
  await waitFor("!document.querySelector('#polyflow-school-form')");
  await waitFor(returned, "return to workspace after verification");
  assert.equal(additionalWindows, 0);
  assert.equal(starts, attemptsBeforeLogin + 1, "verification completes without restarting sign-in");
  assert.equal(challenged, 1);
  assert.equal(accepted, 1);
  assert.deepEqual(relayRequests, [["GET", relay]], "the relay handles navigation only");
  assert.equal((await api("canvas/sync")).assignments[0].title, "Test Assignment");
  assert.equal((await api("gradebook/sync-canvas", "POST")).syncedCourseCount, 1);
  const saved = (await api("integrations/status")).canvas;
  assert.equal(saved.credentialsSaved, true);
  assert.equal(saved.credentialsMode, "encrypted");
  assert.ok(!JSON.stringify(saved).includes(dummy.username) && !JSON.stringify(saved).includes(dummy.password));
  console.log("School data loaded");

  // Follow the exact path from the desktop course library. No popup should
  // be attempted even on the first, uncached PDF click.
  let popupAttempts = 0;
  win.webContents.setWindowOpenHandler(() => { popupAttempts++; return { action: "deny" }; });
  const click = selector => win.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).click()`, true);
  await click('a[href="#materials"]');
  await waitFor("!!document.querySelector('.cw-file-pdf .cw-material-open')");
  await click(".cw-file-pdf .cw-material-open");
  const pdfCanvas = "document.querySelector('.mat-desktop-pdf[data-pdf-state=ready] canvas')";
  await waitFor(`${pdfCanvas}?.width > 0`, "PDF drawn in PolyFlow");
  const pageNumber = "Number(document.querySelector('.mat-pdf-page').value)";
  assert.equal(await run(pageNumber), 1);
  await delay(350);
  writeFileSync(join(profile, "reader.png"), (await win.webContents.capturePage()).resize({ width: 1080 }).toPNG());
  await click(".mat-pdf-next");
  await waitFor(`${pdfCanvas}?.width > 0 && ${pageNumber} === 2`, "second page");
  const width = await run(`${pdfCanvas}.width`);
  await click(".mat-pdf-zoom-in");
  await waitFor(`${pdfCanvas}?.width > ${width}`, "page zoomed in");
  assert.equal(pdfDownloads, 1);

  const downloadPath = join(profile, "guide.pdf");
  let downloadState;
  win.webContents.session.once("will-download", (_event, item) => {
    item.setSavePath(downloadPath);
    item.once("done", (_event, state) => { downloadState = state; });
  });
  await click(".mat-reader-sheet a[download]");
  await waitFor(() => !!downloadState, "original PDF download");
  assert.equal(downloadState, "completed");
  assert.deepEqual(readFileSync(downloadPath), files[0].bytes);
  await click(".mat-reader-actions .icon-btn");
  assert.equal(popupAttempts, 0);

  const inspect = item => api(`materials/inspect?id=canvas-material-7-${item}`);
  const pdf = await inspect(3);
  assert.equal(pdf.format, "pdf");
  assert.equal(pdf.canInlinePdf, true);
  assert.equal(pdf.pageCount, 2);
  assert.match(pdf.pages[0].text, /Teaching schedule/);
  await api("materials/note", "PUT", { id: pdf.id, note: "Review week 1" });
  assert.equal((await inspect(3)).note, "Review week 1");
  assert.equal(pdfDownloads, 1, "repeat reads and original download use cached bytes");
  assert.deepEqual((await inspect(5)).blocks, [
    { type: "heading", text: "课程安排" }, { type: "bullet", text: "Week 1" }, { type: "table", rows: [["Date", "Topic"]] }
  ]);
  assert.deepEqual((await inspect(7)).slides, [
    { number: 1, title: "Lecture", bullets: ["Read chapter 1"], tables: [], notes: "下周讨论" }
  ]);
  assert.deepEqual((await inspect(9)).blocks, [
    { type: "heading", text: "Welcome" }, { type: "paragraph", text: "Read the guide" }
  ]);
  assert.equal(accepted, 1);
  console.log("PASS desktop PDF click, page switch, zoom, download, cache, note, Word, slides, Canvas page");
  await click('a[href="#settings"]');
  await waitFor("!!document.querySelector('.desktop-canvas-forget')");
  await retry();
  assert.equal(await cardDOM("document.querySelector('#netid').value"), dummy.username);
  assert.equal(await storageChoice(), "encrypted");
  assert.ok(await cardDOM("!document.querySelector('#password').required"));
  await cardDOM("document.querySelector('#plaintext').click()", true);
  assert.equal(await storageChoice(), "plaintext");
  assert.ok(await cardDOM("document.querySelector('#password').validity.valueMissing"),
    "an encrypted password cannot be converted to plaintext without re-entry");
  await cardDOM("document.querySelector('#encrypted').click()", true);
  assert.equal(await storageChoice(), "encrypted");
  assert.equal(challenged, 1, "saved credentials wait for user submission");
  await delay(300);
  writeFileSync(join(profile, "remember.png"), (await viewFor(cardSession).contents.capturePage()).toPNG());
  await submit();
  await waitFor(async () => manualShown() && await schoolDOM("!!document.querySelector('#confirm')"), "saved sign-in still needs verification");
  await schoolDOM("setTimeout(() => document.querySelector('#confirm').click(), 50)");
  await waitFor(returned, "return after saved sign-in");
  assert.equal(starts, attemptsBeforeLogin + 2);
  assert.equal(challenged, 2);
  assert.equal(accepted, 2);
  await waitFor("!!document.querySelector('.desktop-canvas-forget:not(:disabled)')");
  await click(".desktop-canvas-forget");
  await waitFor("!document.querySelector('.desktop-canvas-forget')");
  assert.equal((await api("integrations/status")).canvas.credentialsSaved, false);
  assert.deepEqual(relayRequests, [["GET", relay], ["GET", relay]], "no API or credential requests to relay");
  console.log("PASS Canvas SSO relay on first attempt with typed and remembered sign-in");
  console.log("PASS remember, submit using saved password, verification, forget");

  // Reproduce an unavailable keychain using only this temporary profile.
  // Failure to save must neither block login nor silently store plaintext.
  let storageCalls = 0;
  safeStorage.isAsyncEncryptionAvailable = async () => { storageCalls++; return false; };
  safeStorage.isEncryptionAvailable = () => { storageCalls++; return false; };
  for (const method of ["encryptString", "decryptString", "encryptStringAsync", "decryptStringAsync"]) {
    safeStorage[method] = () => { storageCalls++; throw new Error("Offline keychain unavailable"); };
  }
  const savedFile = join(profile, "polyu-signin.json");
  const loginReady = () => waitFor("!!document.querySelector('.desktop-canvas-login:not(:disabled)')");
  async function confirmMfa(savedBefore) {
    await waitFor(async () => manualShown() && await schoolDOM("!!document.querySelector('#confirm')"), "MFA without keychain");
    assert.equal(existsSync(savedFile), savedBefore, "only persist a verified sign-in");
    const before = accepted;
    await schoolDOM("setTimeout(() => document.querySelector('#confirm').click(), 50)");
    await waitFor(returned, "return after verification without keychain");
    await loginReady();
    assert.equal(accepted, before + 1);
    return (await api("integrations/status")).canvas;
  }
  await loginReady();
  await retry();
  assert.equal(await storageChoice(), "once");
  await enterDetails();
  await submit();
  const oneTime = await confirmMfa(false);
  assert.equal(oneTime.credentialsSaved, false);
  assert.equal(storageCalls, 0, "one-time sign-in never requests the keychain");

  await retry();
  await submitEncrypted();
  const unsaved = await confirmMfa(false);
  assert.equal(unsaved.credentialsSaved, false);
  assert.ok(unsaved.credentialsError, "explain why the password was not saved");
  assert.ok(!existsSync(savedFile));
  assert.ok(storageCalls > 0);

  storageCalls = 0;
  await retry();
  assert.equal(await storageChoice(), "once");
  await enterDetails();
  await cardDOM("document.querySelector('#plaintext').click()", true);
  assert.equal(await storageChoice(), "plaintext");
  assert.ok(await cardDOM("document.body.innerText.includes('明文') && document.body.innerText.includes('备份')"));
  await delay(300);
  writeFileSync(join(profile, "plain.png"), (await viewFor(cardSession).contents.capturePage()).toPNG());
  await submit();
  const optedIn = await confirmMfa(false);
  assert.equal(optedIn.credentialsSaved, true);
  assert.equal(optedIn.credentialsMode, "plaintext");
  assert.ok(!optedIn.credentialsError);
  assert.ok(!JSON.stringify(optedIn).includes(dummy.username) && !JSON.stringify(optedIn).includes(dummy.password));
  assert.ok(readFileSync(savedFile, "utf8").includes(dummy.password));

  await retry();
  assert.equal(await cardDOM("document.querySelector('#netid').value"), dummy.username);
  assert.equal(await storageChoice(), "plaintext");
  assert.ok(await cardDOM("!document.querySelector('#password').required"));
  await submit();
  assert.equal((await confirmMfa(true)).credentialsMode, "plaintext");
  assert.equal(storageCalls, 0, "selecting and reusing plaintext never requests the keychain");

  await retry();
  await cardDOM(`
    const netid = document.querySelector("#netid");
    netid.value = "other-test-user";
    netid.dispatchEvent(new Event("input", { bubbles: true }));
  `);
  assert.equal(await storageChoice(), "once", "a new account cannot inherit consent to plaintext storage");
  assert.ok(await cardDOM("document.querySelector('#password').validity.valueMissing"));
  await cardDOM("setTimeout(() => document.querySelector('#cancel').click(), 50)");
  await waitFor(returned, "cancel changed account");
  await loginReady();
  console.log("PASS no-save default, one-click plaintext and reuse without keychain, consent reset on account change");

  await checkOutlook({session, win, run, api, waitFor, viewFor, profile});
  await api("desktop/canvas", "DELETE");
  const disconnected = (await api("integrations/status")).canvas;
  assert.equal(disconnected.configured, false);
  assert.equal(disconnected.credentialsSaved, false);
  assert.ok(!existsSync(savedFile), "disconnect removes the saved sign-in");
  assert.equal((await api("personal-tasks")).tasks.length, 1);
  console.log("PASS welcome, task, manual view, expand, collapse, resize, cancel, changed action, one-time autofill, MFA, sync, grades, disconnect");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
