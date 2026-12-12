import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createCampusCheckins } from "../server/campus-checkins.mjs";
import { ApiError, sendJson } from "../server/http.mjs";
import { vueFixture } from "./vue-fixture.mjs";

const route = "/api/campus/checkins";
// Complete one-pixel grayscale photos, including image data and end markers.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAAOGVYSWZNTQAqAAAACAABh2kABAAAAAEAAAAaAAAAAAACoAIABAAAAAEAAAABoAMABAAAAAEAAAABAAAAANrqv8QAAAAKSURBVAgdY6gHAACBAIBU88LeAAAAAElFTkSuQmCC", "base64");
const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQAASABIAAD/4QBARXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAAqACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD/" +
  "wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJx" +
  "FDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWW" +
  "l5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9sAQwACAgICAgIDAgIDBQMDAwUGBQUF" +
  "BQYIBgYGBgYICggICAgICAoKCgoKCgoKDAwMDAwMDg4ODg4PDw8PDw8PDw8P/90ABAAB/9oACAEBAAA/AI6//9k=", "base64");

function dataUrl(mime, bytes) {
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

const draft = {
  placeName: "  校园广场  ", buildingId: "Block_A-1", x: -900, y: 260, z: 900,
  caption: "  下午的阳光  ", mood: "  校园风景  ", takenAt: "2024-02-29",
  imageDataUrl: dataUrl("image/png", png)
};

test("Home, campus and per-photo visibility are independent and survive reload and direct check-in links", async t => {
  const saved = new Map();
  globalThis.localStorage = {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value)
  };
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    documentElement: { dataset: {} }, createElement: () => ({})
  });
  const requests = [];
  const album = [];
  t.mock.method(globalThis, "fetch", async (url, { method, body }) => {
    assert.equal(url, "./api/campus/checkins");
    requests.push(method);
    if (method === "GET") return Response.json({ checkins: album });
    const checkin = { ...JSON.parse(body), id: album.length ? "my-photo-" + (album.length + 1) : "my-photo" };
    album.push(checkin);
    return Response.json({ checkin });
  });
  const { load, vue } = await vueFixture(t);
  const { default: Hero } = await load("components/CampusHero.js");
  const { default: Settings } = await load("views/SettingsView.js");
  const { default: Campus } = await load("views/CampusView.js");
  const checkins = await load("campus/campusCheckins.js");
  const scope = vue.effectScope();
  t.after(() => scope.stop());
  const settings = scope.run(() => Settings.setup());
  const page = scope.run(() => Campus.setup());
  assert.equal(page.showCheckinsInCampus.value, true);
  const home = scope.run(() => Hero.setup({ workspace: false }, { emit() {} }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(home.displayedCheckins.value, []);
  assert.deepEqual(requests, [], "a hidden Home banner doesn't fetch the album");

  const campus = scope.run(() => Hero.setup({ workspace: true, mode: "checkin" }, { emit() {} }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, ["GET"]);
  const sample = campus.displayedCheckins.value[0];
  campus.setCheckinOnHome(sample.id, false);
  Object.assign(campus.checkinDraft, draft, { showOnHome: true, previewUrl: draft.imageDataUrl });
  await campus.saveCheckin();
  assert.equal(campus.checkinError.value, "");
  assert.equal(settings.showCheckinsOnHome.value, false);
  assert.deepEqual(home.displayedCheckins.value, []);

  settings.setShowCheckinsOnHome(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, ["GET", "POST", "GET"]);
  const selected = home.displayedCheckins.value.map(item => item.id);
  assert.ok(selected.includes("my-photo"));
  assert.ok(!selected.includes(sample.id));
  assert.ok(campus.displayedCheckins.value.some(item => item.id === sample.id));

  page.state.routeParams = { tab: "checkin", checkin: sample.id };
  campus.expanded.value = true;
  assert.equal(campus.checkinOpen.value, true);
  page.setShowCheckinsInCampus(false);
  assert.equal(page.tab.value, "tour");
  assert.deepEqual(campus.displayedCheckins.value, []);
  assert.equal(campus.checkinOpen.value, false);
  assert.deepEqual(home.displayedCheckins.value.map(item => item.id), selected);

  const { load: reloaded, vue: nextVue } = await vueFixture(t);
  const after = await reloaded("campus/campusCheckins.js");
  const { default: ReloadedHero } = await reloaded("components/CampusHero.js");
  const nextScope = nextVue.effectScope();
  t.after(() => nextScope.stop());
  const direct = nextScope.run(() => ReloadedHero.setup({ workspace: true, mode: "checkin", focusCheckinId: sample.id }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(after.showCheckinsInCampus.value, false);
  assert.deepEqual(direct.displayedCheckins.value, []);
  assert.equal(direct.checkinOpen.value, false);
  assert.equal(requests.length, 3, "a direct link on a hidden campus doesn't fetch the album");
  assert.equal(after.showCheckinsOnHome.value, true);
  direct.setShowCheckinsInCampus(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 4);
  assert.equal(direct.checkinOpen.value, true);
  assert.ok(direct.displayedCheckins.value.some(item => item.id === sample.id));
  assert.deepEqual(after.homeCampusCheckins.value.map(item => item.id), selected);
  settings.setShowCheckinsOnHome(false);
  assert.deepEqual(home.displayedCheckins.value, []);
  assert.ok(checkins.allCampusCheckins.value.length > selected.length);

  // Multiple photos at the same campus location cluster into one stacked card-draw deck.
  const secondAtSameSpot = {
    ...draft,
    placeName: "  校园广场  ",
    caption: "同一地点第二张打卡",
    imageDataUrl: dataUrl("image/jpeg", jpeg)
  };
  Object.assign(direct.checkinDraft, secondAtSameSpot, { previewUrl: secondAtSameSpot.imageDataUrl });
  await direct.saveCheckin();
  const multiCluster = direct.displayedClusters.value.find(g => g.placeName === "校园广场");
  assert.ok(multiCluster && multiCluster.items.length >= 2, "photos at the same spot group into a multi-card stack");
  direct.onPhotoPinClick(multiCluster);
  assert.equal(direct.deckOpen.value, true);
  assert.equal(direct.deckItems.value.length, multiCluster.items.length);
  const firstDrawnId = direct.deckActiveItem.value.id;
  direct.drawCard(1);
  assert.notEqual(direct.deckActiveItem.value.id, firstDrawnId, "drawing the next card advances the stack");
  assert.ok(direct.outgoingCard.value, "drawing animates the outgoing card off the top of the deck");
  direct.drawCard(-1);
  assert.equal(direct.deckActiveItem.value.id, firstDrawnId, "drawing backwards returns to the previous card");
  direct.closeCheckinDeck();
  assert.equal(direct.deckOpen.value, false);
});

test("a visible photo names its landmark once and leaves room for the next class", async t => {
  if (!globalThis.window) {
    globalThis.window = new EventTarget();
    globalThis.document = Object.assign(new EventTarget(), { documentElement: { dataset: {} }, createElement: () => ({}) });
    t.after(() => { delete globalThis.window; delete globalThis.document; });
  }
  const { load } = await vueFixture(t);
  const { arrangeCampusPins } = await load("components/CampusHero.js");
  const tower = { id: "V", label: "赛马会创新楼", x: 218, y: 120, width: 90, height: 30, shown: true };
  const label = { ...tower, kind: "focus" };
  const photo = { ...tower, kind: "photo", height: 76, y: 188 };
  const next = { ...tower, id: "Y", kind: "next", label: "下节课 Y302", y: 142 };
  const secondary = { ...tower, id: "Y", kind: "landmark", label: "Y 李兆基楼", y: 142 };
  arrangeCampusPins([label, secondary, photo, next], 440, false);
  assert.equal(label.shown, false);
  assert.equal(secondary.shown, false);
  assert.equal(next.shown, true);
  assert.equal(photo.shown, true);
  assert.ok(Math.abs(photo.x - next.x) > (photo.width + next.width) / 2);
  // A hidden or occluded photo must not remove the building's name.
  const restored = { ...tower, kind: "focus" };
  arrangeCampusPins([restored, { ...photo, shown: false }], 440, false);
  assert.equal(restored.shown, true);
  const compact = { ...photo, x: next.x };
  arrangeCampusPins([compact, next], 440, true);
  assert.equal(compact.shown, false);
  assert.equal(next.shown, true);
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "polyflow-checkins-"));
  let handler = createCampusCheckins({ directory });
  const server = createServer(async (req, res) => {
    try {
      await handler.handle(req, res, new URL(req.url, "http://localhost").pathname);
    } catch (error) {
      sendJson(res, error instanceof ApiError ? error.status : 500, { code: error.code, message: error.message });
    }
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  function request(method, path = route, body) {
    return fetch(new URL(path, base), {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
  }
  async function json(method, path, body, status = 200) {
    const response = await request(method, path, body);
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  return { directory, request, json, reopen() { handler = createCampusCheckins({ directory }); } };
}

test("uploads PNG and JPEG, serves the exact bytes privately, and deletes both records and files", async t => {
  const { directory, request, json, reopen } = await fixture(t);
  assert.deepEqual(await json("GET"), { checkins: [] });
  const first = await json("POST", route, { ...draft, id: "client-picked-id" }, 201);
  const { id, createdAt } = first.checkin;
  assert.match(id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i);
  assert.ok(Number.isFinite(new Date(createdAt).getTime()));
  assert.deepEqual(first, { ok: true, checkin: {
    id, createdAt, photoUrl: `.${route}/photo?id=${id}`,
    placeName: "校园广场", buildingId: draft.buildingId, x: -900, y: 260, z: 900,
    caption: "下午的阳光", mood: "校园风景", takenAt: "2024-02-29", mime: "image/png"
  } });
  const hkDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Hong_Kong" });
  const before = hkDate.format(new Date());
  const second = await json("POST", route, {
    placeName: "图书馆", x: 900, y: -20, z: -900, imageDataUrl: dataUrl("image/jpeg", jpeg)
  }, 201);
  assert.ok([before, hkDate.format(new Date())].includes(second.checkin.takenAt));
  reopen();
  assert.deepEqual(await json("GET"), { checkins: [second.checkin, first.checkin] });
  const photos = join(directory, "campus-checkins");
  assert.equal((await stat(photos)).mode & 0o777, 0o700);
  assert.equal((await stat(join(directory, "campus-checkins.json"))).mode & 0o777, 0o600);
  const files = await readdir(photos);
  assert.equal(files.length, 2);
  for (const name of files) {
    assert.equal((await stat(join(photos, name))).mode & 0o777, 0o600);
  }
  for (const [record, bytes, mime] of [[first.checkin, png, "image/png"], [second.checkin, jpeg, "image/jpeg"]]) {
    const response = await request("GET", record.photoUrl);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), mime);
    assert.equal(response.headers.get("cache-control"), "private, max-age=86400");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("content-security-policy"), "default-src 'none'; img-src 'self'");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  assert.deepEqual(await json("DELETE", route + "?id=" + id), { ok: true, id });
  assert.deepEqual(await json("GET", first.checkin.photoUrl, undefined, 404), {
    code: "PHOTO_NOT_FOUND", message: "找不到这张打卡照片。"
  });
  const remaining = await readdir(photos);
  assert.equal(remaining.length, 1);
  assert.deepEqual(await readFile(join(photos, remaining[0])), jpeg);
  assert.deepEqual(await json("DELETE", route, { id: second.checkin.id }), { ok: true, id: second.checkin.id });
  reopen();
  assert.deepEqual(await json("GET"), { checkins: [] });
  assert.deepEqual(await readdir(photos), []);
});

test("rejects MIME mismatches, invalid signatures, malformed data URLs and image sizes", async t => {
  const { json } = await fixture(t);
  const riff = Buffer.alloc(40);
  riff.write("RIFF");
  for (const imageDataUrl of [
    dataUrl("image/jpeg", png), dataUrl("image/png", jpeg),
    dataUrl("image/webp", riff), dataUrl("image/png", png.subarray(0, 31)),
    dataUrl("image/png", Buffer.concat([png, Buffer.alloc(2_500_001 - png.length)])),
    dataUrl("image/gif", png), "data:image/png;base64,???", undefined
  ]) {
    const error = await json("POST", route, { ...draft, imageDataUrl }, 400);
    assert.deepEqual(error, { code: "INVALID_IMAGE", message: "请上传有效的 JPG、PNG 或 WebP 照片。" });
  }
  assert.deepEqual(await json("GET"), { checkins: [] });
});

test("preserves a WebP photo and its MIME type", async t => {
  const { request, json } = await fixture(t);
  const webp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
  const { checkin } = await json("POST", route, { ...draft, imageDataUrl: dataUrl("image/webp", webp) }, 201);
  assert.equal(checkin.mime, "image/webp");
  const response = await request("GET", checkin.photoUrl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), webp);
});

test("validates coordinates, text, calendar dates, request size and UUID paths", async t => {
  const { request, json } = await fixture(t);
  const { checkin } = await json("POST", route, draft, 201);
  for (const invalid of [
    { x: -901 }, { x: 901 }, { y: -21 }, { y: 261 }, { z: -901 }, { z: 901 },
    { x: "1" }, { y: null }, { z: undefined }, { placeName: 1 }, { placeName: "   " },
    { placeName: "字".repeat(81) }, { buildingId: "A/1" }, { buildingId: "A".repeat(81) },
    { caption: "字".repeat(281) }, { mood: "字".repeat(25) }, { caption: 1 }, { mood: true },
    { takenAt: "2025-02-29" }, { takenAt: "2024-2-9" }
  ]) {
    await json("POST", route, { ...draft, ...invalid }, 400);
  }
  const tooLarge = await json("POST", route, { ...draft, padding: " ".repeat(4 * 1024 * 1024) }, 413);
  assert.equal(tooLarge.code, "PAYLOAD_TOO_LARGE");
  const badId = "../campus-checkins.json";
  for (const [method, path, body] of [
    ["GET", route + "/photo?id=" + encodeURIComponent(badId)],
    ["DELETE", route + "?id=" + encodeURIComponent(badId)], ["DELETE", route, { id: badId }]
  ]) {
    const response = await request(method, path, body);
    assert.ok([400, 404].includes(response.status), `unexpected status ${response.status}`);
    await response.arrayBuffer();
  }
  assert.deepEqual(await json("GET"), { checkins: [checkin] });
});

test("concurrent uploads keep the newest 200 check-ins and remove the evicted photo", async t => {
  const { directory, json } = await fixture(t);
  const first = await json("POST", route, draft, 201);
  const photos = join(directory, "campus-checkins");
  const [oldFile] = await readdir(photos);
  const ids = new Set();
  for (let i = 0; i < 20; i++) {
    const batch = await Promise.all(Array.from({ length: 10 }, () => json("POST", route, draft, 201)));
    for (const { checkin } of batch) ids.add(checkin.id);
  }
  const { checkins } = await json("GET");
  assert.equal(checkins.length, 200);
  assert.deepEqual(new Set(checkins.map(checkin => checkin.id)), ids);
  const dates = checkins.map(checkin => new Date(checkin.createdAt).getTime());
  assert.deepEqual(dates, dates.toSorted((a, b) => b - a));
  assert.equal((await readdir(photos)).length, 200);
  await assert.rejects(stat(join(photos, oldFile)), { code: "ENOENT" });
  await json("GET", first.checkin.photoUrl, undefined, 404);
});
