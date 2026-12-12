import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createGraphMail } from "../server/graph-mail.mjs";

const clientId = "360254cd-f3fe-4712-8515-b0ab50c77de9";
const env = { MS_GRAPH_CLIENT_ID: clientId, MS_GRAPH_CLIENT_SECRET: "fixture-secret" };

function callback(redirect, params, { path = "/", host } = {}) {
  const target = new URL(redirect);
  return new Promise((resolve, reject) => {
    get({ hostname: "127.0.0.1", port: target.port, path: path + "?" + new URLSearchParams(params),
      headers: { Host: host || target.host }, agent: false }, async (res) => {
      let text = "";
      for await (const chunk of res) text += chunk;
      resolve({ status: res.statusCode, text });
    }).on("error", reject);
  });
}

async function start(t, options) {
  let opened;
  const external = new Promise(resolve => { opened = resolve; });
  const graph = createGraphMail({ ...options, desktop: { clientId, openExternal: opened } });
  const done = graph.connectDesktop();
  t.after(() => graph.disconnect());
  const url = new URL(await Promise.race([external, done]));
  return { graph, done, url, redirect: url.searchParams.get("redirect_uri"), state: url.searchParams.get("state") };
}

test("missing or invalid desktop registration cannot inherit server credentials or open a browser", async () => {
  let calls = 0;
  const unexpected = () => { calls++; };
  for (const id of ["", undefined, "invalid"]) {
    const graph = createGraphMail({ directory: tmpdir(), env, desktop: { clientId: id, openExternal: unexpected }, fetchImpl: unexpected });
    assert.equal((await graph.status()).available, false);
    await assert.rejects(graph.connectDesktop(), { code: "GRAPH_NOT_CONFIGURED" });
    await assert.rejects(graph.sync(), { code: "GRAPH_NOT_CONFIGURED" });
  }
  assert.equal(calls, 0);
});

test("Outlook desktop PKCE accepts only a matching loopback response and refreshes without a secret", async t => {
  const directory = await mkdtemp(join(tmpdir(), "polyflow-desktop-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const key = randomBytes(32);
  const grants = [];
  const options = { directory, env, getKey: () => key, fetchImpl: async (url, init) => {
    if (new URL(url).origin === "https://graph.microsoft.com") return Response.json({ value: [] });
    assert.equal(url, "https://login.microsoftonline.com/organizations/oauth2/v2.0/token");
    grants.push(init.body);
    return Response.json({ token_type: "Bearer", expires_in: 3600, access_token: "fixture-access", refresh_token: "fixture-refresh" });
  } };
  const { graph, done, url, redirect, state } = await start(t, options);
  assert.equal(url.origin, "https://login.microsoftonline.com");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(redirect, /^http:\/\/localhost:\d+\/$/);
  assert.throws(() => graph.begin({}), { code: "GRAPH_FLOW_INVALID" });
  await assert.rejects(graph.connectDesktop(), { code: "GRAPH_AUTH_PENDING" });
  const params = { state, code: "consent-code" };
  assert.equal((await callback(redirect, params, { host: "example.test" })).status, 404);
  assert.equal((await callback(redirect, params, { path: "/another" })).status, 404);
  assert.equal((await callback(redirect, { ...params, state: "wrong" })).status, 400);
  assert.equal((await callback(redirect, [...Object.entries(params), ["state", state]])).status, 400);
  assert.equal(grants.length, 0);
  const response = await callback(redirect, params);
  await done;
  assert.equal(response.status, 200);
  assert.ok(!response.text.includes(state) && !response.text.includes(params.code));
  await assert.rejects(callback(redirect, params));
  assert.equal(grants[0].get("redirect_uri"), redirect);
  assert.equal(grants[0].get("code"), params.code);
  assert.equal(createHash("sha256").update(grants[0].get("code_verifier")).digest("base64url"), url.searchParams.get("code_challenge"));
  assert.doesNotMatch(await readFile(join(directory, "graph-credential.json"), "utf8"), /fixture-access|fixture-refresh|consent-code/);
  const reopened = createGraphMail({ ...options, desktop: { clientId, openExternal: assert.fail } });
  assert.equal((await reopened.status()).connected, true);
  await reopened.sync();
  assert.equal(grants[1].get("grant_type"), "refresh_token");
  assert.ok(grants.every(it => !it.has("client_secret") && it.get("client_id") === clientId));
});

test("denied or disconnected Outlook login closes its listener without persisting an account", async t => {
  const directory = await mkdtemp(join(tmpdir(), "polyflow-desktop-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const denied of [true, false]) {
    const { graph, done, redirect, state } = await start(t, { directory, fetchImpl: assert.fail });
    const canceled = assert.rejects(done, { code: "GRAPH_AUTH_CANCELED" });
    if (denied) {
      const result = await callback(redirect, { state, error: "access_denied", error_description: "personal details" });
      assert.doesNotMatch(result.text, /personal details/);
    } else await graph.disconnect();
    await canceled;
    await assert.rejects(callback(redirect, { state, code: "late" }));
    assert.equal((await graph.status()).connected, false);
  }
});
