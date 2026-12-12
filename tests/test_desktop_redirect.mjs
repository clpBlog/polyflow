import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { canvasConnector, canvasOrigin, fetchCanvasApi, schoolPage } from "../desktop/canvas.mjs";

const tenant = "https://canvas-polyu.instructure.com";
const adfs = "https://adfs.polyu.edu.hk/adfs/ls/";
const callback = tenant + "/login/saml";
const relay = "https://sso.canvaslms.com";

// Model Electron's main-frame navigation and the school session without a network.
function signIn(t, firstResponse) {
  let current = "", closed = false;
  const reads = [], origins = [];
  const page = Object.assign(new EventEmitter(), {
    getURL: () => current,
    setWindowOpenHandler() {}
  });
  const view = Object.assign(new EventEmitter(), {
    webContents: page,
    async loadURL(url) { current = url; },
    setOrigin(origin) { origins.push(origin); },
    isDestroyed: () => closed,
    close() { closed = true; }
  });
  const school = {
    async fetch(raw) {
      const url = new URL(raw);
      reads.push(url.href);
      if (reads.length === 1 && firstResponse) return firstResponse;
      if (url.pathname === "/api/v1/users/self") return Response.json({ id: "10" });
      return Response.json([{ html_url: url.origin + "/courses/7" }], {
        headers: { Link: '<' + url.href + '?page=2>; rel="next"' }
      });
    }
  };
  const connector = canvasConnector({ school, createView: () => view });
  const login = connector.loginCanvas();
  t.after(() => { if (!closed) view.emit("cancel"); });

  function navigate(event, url) {
    let prevented = false;
    page.emit(event, { isMainFrame: true, url, preventDefault() { prevented = true; } });
    if (!prevented && !closed) {
      current = url;
      page.emit("did-navigate", {}, url);
      page.emit("did-finish-load");
    }
    return !prevented;
  }
  return { connector, login, navigate, reads, origins, view };
}

for (const destination of [canvasOrigin, tenant]) {
  test("PolyU sign-in verifies and reads courses at " + destination, { timeout: 2000 }, async t => {
    const { connector, login, navigate, reads, origins, view } = signIn(t);
    navigate("will-redirect", adfs);
    navigate("will-navigate", callback);
    assert.ok(navigate("will-redirect", relay + "/login?state=test"));
    assert.equal(origins.at(-1), relay);
    assert.equal(connector.isSignedIn(), false);
    assert.deepEqual(reads, [], "no account or course API requests on the relay");
    navigate("will-redirect", destination + "/");
    await login;
    assert.equal(view.isDestroyed(), true);
    assert.equal(connector.isSignedIn(), true);
    assert.equal(origins.at(-1), destination);
    const courses = await connector.fetchCanvas(canvasOrigin + "/api/v1/courses");
    assert.equal((await courses.json())[0].html_url, canvasOrigin + "/courses/7");
    assert.equal(courses.headers.get("link"), '<' + canvasOrigin + '/api/v1/courses?page=2>; rel="next"');
    assert.deepEqual(reads, [destination + "/api/v1/users/self", destination + "/api/v1/courses"]);
  });
}

test("a late response from an earlier page cannot interrupt login", { timeout: 2000 }, async t => {
  let reply;
  const first = new Promise(resolve => { reply = resolve; });
  const { connector, navigate, login, reads } = signIn(t, first);
  navigate("will-navigate", canvasOrigin + "/");
  navigate("will-redirect", relay + "/login");
  navigate("will-redirect", tenant + "/");
  reply(new Response(null, { status: 403 }));
  await login;
  assert.equal(connector.isSignedIn(), true);
  assert.deepEqual(reads, [canvasOrigin, tenant].map(origin => origin + "/api/v1/users/self"));
});

test("only the exact HTTPS relay is allowed and only for navigation", async () => {
  for (const url of ["http://sso.canvaslms.com", relay + ":8443", "https://user@sso.canvaslms.com",
    "https://other.canvaslms.com", "https://example.sso.canvaslms.com"]) {
    assert.equal(schoolPage(url), false);
  }
  await assert.rejects(fetchCanvasApi(null, canvasOrigin + "/api/v1/users/self", relay), { status: 403 });
  await assert.rejects(fetchCanvasApi(null, relay + "/api/v1/courses"), { status: 403 });
});

for (const [event, host] of [
  ["will-redirect", "other.instructure.com"],
  ["will-redirect", "sso.canvaslms.com.example.org"],
  ["will-navigate", "canvas-polyu.instructure.com.example.org"]
]) {
  test("blocks " + host + " without disclosing sign-in parameters", { timeout: 2000 }, async t => {
    const { connector, login, navigate, reads } = signIn(t);
    navigate("will-redirect", adfs);
    const allowed = navigate(event, "https://" + host + "/private-path?RelayState=private-query#private-fragment");
    await assert.rejects(login, error => {
      assert.equal(error.code, "SCHOOL_REDIRECT");
      assert.ok(error.message.includes(host));
      assert.doesNotMatch(error.message, /private-path|RelayState|private-query|private-fragment/);
      return true;
    });
    assert.equal(allowed, false);
    assert.equal(connector.isSignedIn(), false);
    assert.deepEqual(reads, []);
  });
}
