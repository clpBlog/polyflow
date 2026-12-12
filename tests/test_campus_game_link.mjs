import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { vueFixture } from "./vue-fixture.mjs";

test("the optional private game link stays independent of the campus tour", async t => {
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    documentElement: { dataset: {} }, createElement: () => ({})
  });
  const { vue, load } = await vueFixture(t);
  const { default: hero } = await load("components/CampusHero.js");
  const link = hero.components.CampusGameLink;
  assert.match(hero.template, /class="campus-card-body"[^]*?<CampusGameLink :english="english"/);
  const html = await readFile(new URL("../campus-game/index.html", import.meta.url), "utf8");
  const requests = [];
  let response;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, ...options });
    if (response instanceof Error) throw response;
    return response;
  });
  // Run the actual Vue lifecycle without a browser or a WebGL scene.
  const renderer = vue.createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
  const render = vue.compile(link.template, { decodeEntities: text => text });
  async function mount(dataset) {
    document.documentElement.dataset = dataset;
    const app = renderer.createApp({ ...link, render: () => null });
    const vm = app.mount({});
    await new Promise(resolve => setImmediate(resolve));
    app.unmount();
    return vm.href;
  }
  const server = { deployment: "private" };
  assert.equal(await mount({ deployment: "local" }), "");
  assert.equal(await mount({ ...server, desktop: "true" }), "");
  assert.equal(requests.length, 0);
  for (response of [
    new Response("", { status: 404 }), new Response("", { status: 401 }),
    new Response("<div id='app'></div>", { headers: { "content-type": "text/html" } }),
    new Response(html), new Error("offline")
  ]) assert.equal(await mount(server), "");
  response = new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  const href = await mount(server);
  assert.equal(href, "./campus-game/index.html");
  assert.ok(requests.every(r => r.url === href && r.mode === "same-origin" && r.redirect === "error"));
  for (const [english, label] of [[false, "红磡漫游"], [true, "Hung Hom Tour"]]) {
    const launches = [];
    const node = render({ english, href, $emit: (...args) => launches.push(args) }, []);
    assert.equal(node.type, "a");
    assert.equal(node.props.href, href);
    assert.equal(node.props["aria-haspopup"], "dialog");
    const click = new Event("click", { cancelable: true });
    node.props.onClick(click);
    assert.equal(click.defaultPrevented, true);
    assert.deepEqual(launches, [["launch", href]]);
    assert.equal(node.children[0].children.trim(), label);
    assert.ok(node.props["aria-label"].includes(label));
  }
  assert.match(hero.template, /<iframe v-if="gameUrl" :src="gameUrl"/);
  assert.match(hero.template, /@close="leaveGame"/);
  assert.match(hero.template, /@click="gameDialog.close\(\)"/);
  assert.doesNotThrow(() => vue.compile(hero.template, { decodeEntities: text => text }));
});
