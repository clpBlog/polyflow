import test from "node:test";
import assert from "node:assert/strict";
import { canvasOrigin, tenantOrigin, fetchMaterial } from "../desktop/material-fetch.mjs";
import { MAX_MATERIAL_BYTES } from "../server/browser-canvas-material.mjs";

const moduleFile = {
  id: "canvas-material-7-12", courseId: "7", moduleId: "8",
  source: canvasOrigin + "/courses/7/modules/items/12"
};
const directFile = { ...moduleFile, source: canvasOrigin + "/courses/7/files/25" };
const file = { id: "25", display_name: "课件.pdf", "content-type": "application/pdf",
  url: canvasOrigin + "/files/25/download?download_frd=1&verifier=fixture" };
const cdn = "https://inst-fs-hkg-prod.inscloudgate.net/files/fixture?signature=fixture";
const item = { id: "12", type: "File", content_id: "25" };
const pdf = Buffer.from("%PDF-1.5\nFixture");
const redirect = location => new Response(null, { status: 302, headers: { location } });

function session(...responses) {
  const calls = [];
  return { calls, async fetch(url, options) {
    calls.push({ url, options });
    const response = responses.shift();
    if (response instanceof Response) return response;
    if (!response) throw Error("Unexpected GET " + url);
    return new Response("while(1);" + JSON.stringify(response));
  } };
}

test("desktop resolves the module item and downloads the signed PDF without credentials on the CDN", async () => {
  const school = session(item, file, redirect(cdn), new Response(pdf));
  const loaded = await fetchMaterial(school, tenantOrigin, moduleFile);
  assert.deepEqual(loaded, { binary: pdf, meta: { kind: "file", filename: "课件.pdf", mime: "application/pdf", size: pdf.length } });
  assert.deepEqual(school.calls.map(({ url, options }) => [url, options.credentials]), [
    [tenantOrigin + "/api/v1/courses/7/modules/8/items/12?include[]=content_details", "include"],
    [tenantOrigin + "/api/v1/courses/7/files/25", "include"],
    [tenantOrigin + "/files/25/download?download_frd=1&verifier=fixture", "include"],
    [cdn, "omit"]
  ]);
  for (const { options } of school.calls) {
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "manual");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.deepEqual(Object.keys(options.headers), ["accept"]);
  }
});

test("old snapshots discover the correct module from the sequence and resolve the requested page", async () => {
  const school = session(
    { items: [{ current: { id: 12, module_id: 8 } }] },
    { id: 12, type: "Page", page_url: "intro" },
    { title: "Intro", body: "<p>Week 1</p>" }
  );
  const loaded = await fetchMaterial(school, canvasOrigin, { ...moduleFile, moduleId: undefined });
  assert.deepEqual(loaded, { kind: "html", title: "Intro", html: "<p>Week 1</p>" });
  assert.deepEqual(school.calls.map(r => r.url.replace(canvasOrigin + "/api/v1/courses/7/", "")), [
    "module_item_sequence?asset_type=ModuleItem&asset_id=12", "modules/8/items/12?include[]=content_details", "pages/intro"
  ]);
});

test("external module items return a link without opening or fetching it", async () => {
  const school = session({ id: 12, type: "ExternalUrl", external_url: "https://example.org/" });
  assert.deepEqual(await fetchMaterial(school, canvasOrigin, moduleFile), { kind: "external", title: "", externalUrl: "https://example.org/" });
  assert.equal(school.calls.length, 1);
});

test("authentication and permission failures stop requests and keep URLs out of error messages", async () => {
  const code = "CANVAS_BROWSER_LOGIN_REQUIRED";
  await assert.rejects(fetchMaterial(session(), null, moduleFile), { code });
  for (const responses of [
    [new Response(null, { status: 401 })],
    [new Response("<html>Login</html>")],
    [item, file, redirect("https://adfs.polyu.edu.hk/adfs/ls?SAMLRequest=private")],
    [item, file, new Response('<form><input type="password"></form>')]
  ]) {
    const school = session(...responses);
    await assert.rejects(fetchMaterial(school, canvasOrigin, moduleFile), err => err.code === code && !/SAMLRequest|private/.test(err.message));
    assert.equal(school.calls.length, responses.length);
  }
  for (const responses of [
    [{ ...item, content_details: { locked_for_user: true } }],
    [item, new Response(null, { status: 403 })],
    [item, { ...file, locked_for_user: true }],
    [item, { ...file, id: 26 }],
    [{ ...item, module_id: 999 }],
    [item, file, redirect(cdn), new Response(null, { status: 403 })]
  ]) {
    const school = session(...responses);
    await assert.rejects(fetchMaterial(school, canvasOrigin, moduleFile), { code: "MATERIAL_NOT_ACCESSIBLE" });
    assert.equal(school.calls.length, responses.length);
  }
});

test("rejects unsupported origins, mismatched courses and items, and invalid API paths", async () => {
  const school = session();
  const code = "MATERIAL_UNSUPPORTED_ROUTE";
  const other = "https://other.instructure.com";
  await assert.rejects(fetchMaterial(school, other, moduleFile), { code });
  for (const patch of [
    { source: moduleFile.source.replace(canvasOrigin, other) },
    { courseId: "71" }, { moduleId: "1/2" }, { id: "canvas-material-7-14" },
    { source: canvasOrigin + "/courses/7/pages/..%2Ffiles" },
    { source: canvasOrigin + "/api/v1/users/self" }
  ]) {
    await assert.rejects(fetchMaterial(school, canvasOrigin, { ...moduleFile, ...patch }), { code });
  }
  assert.equal(school.calls.length, 0);
});

test("checks every destination and never reattaches credentials when redirected by a CDN", async () => {
  for (const url of [
    "http://inst-fs.inscloudgate.net/file", "https://127.0.0.1/file",
    "https://inst-fs.inscloudgate.net.invalid/file", "https://other.instructure.com/",
    "https://user@inst-fs.inscloudgate.net/file", "/files/26/download", "/api/v1/users/self"
  ]) {
    const school = session(file, redirect(url));
    await assert.rejects(fetchMaterial(school, canvasOrigin, directFile), { code: "MATERIAL_UNSUPPORTED_ROUTE" });
    assert.equal(school.calls.length, 2);
  }
  const school = session(file, redirect(cdn), redirect(file.url));
  await assert.rejects(fetchMaterial(school, canvasOrigin, directFile), { code: "MATERIAL_UNSUPPORTED_ROUTE" });
  assert.equal(school.calls.length, 3);
});

test("oversized files stop at metadata, headers, or the streaming cap, and never return signed URLs", async () => {
  const size = MAX_MATERIAL_BYTES + 1;
  const chunk = new Uint8Array(1024 * 1024);
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(chunk); },
    cancel() { cancelled = true; }
  });
  for (const responses of [
    [{ ...file, size }],
    [file, new Response("", { headers: { "content-length": String(size) } })],
    [file, new Response(stream)]
  ]) {
    const school = session(...responses);
    const result = await fetchMaterial(school, canvasOrigin, { ...directFile, source: directFile.source + "?private" });
    assert.equal(result.kind, "too_large");
    assert.ok(result.size >= size);
    assert.equal(result.externalUrl, directFile.source);
    assert.equal(school.calls.length, responses.length);
  }
  assert.equal(cancelled, true);
});
