// Run only from a temporary CityU app copy, never package this entry point.
import { app, BrowserWindow, dialog, session } from "electron";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

app.setPath("userData", mkdtempSync(join(tmpdir(), "polyflow-cityu-smoke-")));
dialog.showErrorBox = (title, content) => console.error("Startup error:", title, content);
// This test uses a disposable profile and must never focus an installed app.
app.requestSingleInstanceLock = () => true;
setTimeout(() => app.exit(2), 60_000).unref();
app.whenReady().then(() => {
  let signedIn = false;
  session.fromPartition("school").protocol.handle("https", request => {
    const url = new URL(request.url);
    const html = text => new Response(text, { headers: { "content-type": "text/html" } });
    if (url.origin === "https://auth.cityu.edu.hk") {
      return html(`<button id="login" onclick="location.href='https://canvas.cityu.edu.hk/?fixture=ok'">Fixture sign in</button>`);
    }
    if (url.origin !== "https://canvas.cityu.edu.hk") return new Response(null, { status: 403 });
    if (url.pathname === "/") {
      if (url.searchParams.has("fixture")) { signedIn = true; return html("<h1>Fixture dashboard</h1>"); }
      return html(`<script>location.href='https://auth.cityu.edu.hk/login'</script>`);
    }
    if (!signedIn) return new Response(null, { status: 401 });
    const rows = {
      "/api/v1/users/self": { id: "42" },
      "/api/v1/courses": [{ id: "7", name: "Fixture Course", course_code: "TEST" }],
      "/api/v1/courses/7/assignments": [{ id: "8", name: "Fixture Assignment", submission: {} }],
      "/api/v1/courses/7/modules": [],
    };
    return Object.hasOwn(rows, url.pathname) ? Response.json(rows[url.pathname]) : new Response(null, { status: 404 });
  });
});
await import("./desktop/main.mjs");

app.whenReady().then(async () => { try {
  const waitFor = async (fn, label) => {
    for (let i = 0; i < 180; i++) { const result = await fn(); if (result) return result; await delay(100); }
    throw new Error("Timed out: " + label);
  };
  const win = await waitFor(() => BrowserWindow.getAllWindows()[0], "window");
  const run = code => win.webContents.executeJavaScript(code);
  await waitFor(() => run("!!document.querySelector('.desktop-login:not(:disabled)')").catch(() => false), "welcome");
  await run("document.querySelector('.desktop-login').click()");
  const findView = (parent, ses) => {
    for (const child of parent.children) {
      if (child.webContents?.session === ses && !child.webContents.isDestroyed()) return child;
      const found = findView(child, ses); if (found) return found;
    }
  };
  const school = session.fromPartition("school");
  const view = await waitFor(() => {
    const found = findView(win.contentView, school);
    return found?.webContents.getURL().startsWith("https://auth.cityu.edu.hk/") && found;
  }, "school sign-in page");
  assert.equal(findView(win.contentView, session.fromPartition("login-card")), undefined);
  await view.webContents.executeJavaScript("document.querySelector('#login').click()");
  await waitFor(async () => {
    const status = await run("fetch('/api/integrations/status').then(r=>r.json())");
    return status.canvas?.configured;
  }, "connected Canvas");
  const status = await run("fetch('/api/integrations/status').then(r=>r.json())");
  assert.equal(status.app.institution, "CityUHK");
  assert.equal(status.canvas.baseUrl, "https://canvas.cityu.edu.hk");
  const data = await run("fetch('/api/canvas/sync').then(r=>r.json())");
  assert.equal(data.courses[0].name, "Fixture Course");
  assert.equal(data.assignments[0].title, "Fixture Assignment");
  console.log("CityU desktop fixture login and sync passed");
  app.exit(0);
} catch (error) {
  console.error(error);
  app.exit(1);
} });
