import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";

test("CityU edition allows only its school login and reads from its own Canvas", async t => {
  const dir = await mkdtemp(join(tmpdir(), "polyflow-cityu-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "desktop"));
  await mkdir(join(dir, "server"));
  for (const file of ["desktop/canvas.mjs", "desktop/material-fetch.mjs", "server/http.mjs", "server/browser-canvas-material.mjs"]) {
    await cp(new URL("../" + file, import.meta.url), join(dir, file));
  }
  await writeFile(join(dir, "desktop/school-config.mjs"), `export const schoolConfig = {
    id: "cityu", canvasOrigin: "https://canvas.cityu.edu.hk", tenantOrigin: "https://canvas.cityu.edu.hk",
    loginOrigins: ["https://auth.cityu.edu.hk"], manualOnly: true };`);
  const { canvasConnector, schoolPage, fetchCanvasApi } = await import(pathToFileURL(join(dir, "desktop/canvas.mjs")));
  const { fetchMaterial } = await import(pathToFileURL(join(dir, "desktop/material-fetch.mjs")));
  assert.equal(schoolPage("https://auth.cityu.edu.hk/login?state=private"), true);
  for (const url of ["http://auth.cityu.edu.hk", "https://auth.cityu.edu.hk.example.com", "https://adfs.polyu.edu.hk", "https://attacker.cityu.edu.hk"]) {
    assert.equal(schoolPage(url), false);
  }
  let current = "", closed = false;
  const reads = [];
  const page = Object.assign(new EventEmitter(), { getURL: () => current, setWindowOpenHandler() {} });
  const view = Object.assign(new EventEmitter(), { webContents: page, async loadURL(url) { current = url; }, setOrigin() {}, close() { closed = true; } });
  const school = { async fetch(url) { reads.push(url); return Response.json(url.endsWith("/users/self") ? { id: "42" } : [{ id: "7" }]); } };
  const connector = canvasConnector({ school, createView: () => view });
  const login = connector.loginCanvas();
  t.after(() => { if (!closed) view.emit("cancel"); });
  current = "https://auth.cityu.edu.hk/app/login";
  page.emit("did-navigate", {}, current);
  page.emit("did-finish-load");
  assert.deepEqual(reads, []);
  current = "https://canvas.cityu.edu.hk/";
  page.emit("did-navigate", {}, current);
  page.emit("did-finish-load");
  await login;
  assert.equal(connector.isSignedIn(), true);
  await connector.fetchCanvas("https://canvas.cityu.edu.hk/api/v1/courses");
  assert.deepEqual(reads, ["https://canvas.cityu.edu.hk/api/v1/users/self", "https://canvas.cityu.edu.hk/api/v1/courses"]);
  await assert.rejects(fetchCanvasApi(school, "https://canvas.polyu.edu.hk/api/v1/users/self"), { status: 403 });
  const materialSchool = { async fetch(raw) {
    const url = new URL(raw);
    assert.equal(url.origin, "https://canvas.cityu.edu.hk");
    if (url.pathname.endsWith("/pages/intro")) return Response.json({ title: "Intro", body: "<p>Test</p>" });
    throw new Error("Unexpected request");
  } };
  assert.deepEqual(await fetchMaterial(materialSchool, "https://canvas.cityu.edu.hk", {
    courseId: "7", source: "https://canvas.cityu.edu.hk/courses/7/pages/intro"
  }), { kind: "html", title: "Intro", html: "<p>Test</p>" });
  await assert.rejects(fetchMaterial(materialSchool, "https://canvas.cityu.edu.hk", {
    courseId: "7", source: "https://canvas.polyu.edu.hk/courses/7/pages/intro"
  }), { code: "MATERIAL_UNSUPPORTED_ROUTE" });
});
