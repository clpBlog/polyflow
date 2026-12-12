import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import test from "node:test";
import { vueFixture } from "./vue-fixture.mjs";
import { campusLighting, seasonOf } from "../web/src/campus/campusModel.js";

test("the tour and workspace share Hong Kong daylight and seasonal sun positions", () => {
  // December night in Hong Kong. Daylight previews remain in the afternoon.
  const now = new Date("2026-12-11T16:48:58Z");
  assert.deepEqual(campusLighting("spring", "day", now), { date: new Date("2026-04-15T06:30Z"), night: false });
  assert.deepEqual(campusLighting("winter", "day", now), { date: new Date("2026-12-12T06:30Z"), night: false });
  assert.deepEqual(campusLighting("summer", "auto", now), { date: new Date("2026-07-14T16:48Z"), night: true });
  assert.equal(seasonOf(new Date("2026-02-28T16:01Z")), "spring");
  for (const [time, night] of [["05:59", true], ["06:00", false], ["17:59", false], ["18:00", true]]) {
    const date = new Date(`2026-09-01T${time}:00+08:00`);
    assert.deepEqual(campusLighting("autumn", "auto", date), { date, night });
    assert.equal(campusLighting("autumn", "night", date).night, true);
  }
});

test("season-specific weather and time choices validate, migrate and survive reload", async t => {
  const storage = new Map([
    ["polyflow.campusWeather", JSON.stringify({ winter: "clear", summer: "clear", autumn: "snow" })],
    ["polyflow.campusSeason", "winter"],
    ["polyflow.campusTimeMode", "night"]
  ]);
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  const reload = async () => (await vueFixture(t)).load("campus/campusState.js");
  const state = await reload();
  assert.equal(state.campusTimeMode.value, "night");
  assert.deepEqual(state.campusWeather.value, { spring: "clear", summer: "clear", autumn: "clear", winter: "clear" });

  for (const season of state.SEASONS) {
    state.setCampusSeason(season.id);
    state.setCampusWeather("rain");
    assert.equal(state.campusWeatherNow.value, "rain");
    state.setCampusWeather("snow");
    assert.equal(state.campusWeatherNow.value, season.id === "winter" ? "snow" : "rain");
    state.setCampusWeather("clear");
    assert.equal(state.campusWeatherNow.value, "clear");
    state.setCampusWeather("rain");
  }
  state.setCampusSeason("spring");
  state.setCampusSeason("invalid");
  state.setCampusTimeMode("auto");
  state.setCampusTimeMode("day");
  state.setCampusTimeMode("invalid");
  state.setCampusWeather("invalid");

  const restored = await reload();
  assert.equal(restored.campusSeason.value, "spring");
  assert.equal(restored.campusTimeMode.value, "day");
  assert.deepEqual(restored.campusWeather.value, { spring: "rain", summer: "rain", autumn: "rain", winter: "rain" });
  restored.toggleCampusWeather();
  restored.cycleCampusTimeMode();
  assert.equal(restored.campusWeatherNow.value, "clear");
  assert.equal(restored.campusTimeMode.value, "night");
  storage.clear();
  assert.deepEqual((await reload()).campusWeather.value, { spring: "clear", summer: "rain", autumn: "clear", winter: "snow" });
});

test("walking and high-altitude flight show the new weather in place in the rendered campus", {
  skip: !process.env.POLYFLOW_TEST_CHROME
}, async t => {
  const { default: puppeteer } = await import("../deploy/private-browser/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js");
  const args = ["--enable-unsafe-swiftshader"];
  if (process.platform === "darwin") args.push("--use-angle=metal");
  const browser = await puppeteer.launch({ executablePath: process.env.POLYFLOW_TEST_CHROME, headless: true, pipe: true, args });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setViewport({ width: 880, height: 610 });
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  const mime = {
    ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".html": "text/html",
    ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".jpg": "image/jpeg"
  };
  page.on("request", async request => {
    const url = new URL(request.url());
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    if (url.origin !== "https://campus.test" || !/^\/(index\.html$|(?:src|vendor|assets|styles)\/)/.test(path)) return request.abort();
    try {
      const body = await readFile(new URL("../web" + path, import.meta.url));
      await request.respond({ contentType: mime[extname(path)] || "application/octet-stream", body });
    } catch { await request.abort(); }
  });
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem("polyflow.campusSeason", "spring");
    localStorage.setItem("polyflow.campusTimeMode", "day");
    document.addEventListener("DOMContentLoaded", async () => {
      const { CampusScene } = await import("/src/campus/campusScene.js");
      const render = CampusScene.prototype.render;
      CampusScene.prototype.render = function () {
        window.weatherScene = this;
        return render.call(this);
      };
    });
  });
  await page.goto("https://campus.test/#campus?tab=tour&view=tower-lawn", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.weatherScene?.lawnView && window.weatherScene.currentLook, { timeout: 60_000 });
  const samples = await page.evaluate(async () => {
    const scene = window.weatherScene;
    const { nextTick } = await import("vue");
    const { setCampusWeather, setCampusSeason, setCampusTimeMode } = await import("/src/campus/campusState.js");
    const copy = document.createElement("canvas");
    copy.width = 320;
    copy.height = 180;
    const context = copy.getContext("2d", { willReadFrequently: true });
    function renderPixels() {
      scene.render();
      context.drawImage(scene.canvas, 0, 0, copy.width, copy.height);
      return context.getImageData(0, 0, copy.width, copy.height).data;
    }
    function visiblePixels(mesh) {
      if (!mesh?.visible) return 0;
      const withLayer = renderPixels();
      mesh.visible = false;
      const withoutLayer = renderPixels();
      mesh.visible = true;
      let changed = 0;
      for (let i = 0; i < withLayer.length; i += 4) {
        const delta = Math.abs(withLayer[i] - withoutLayer[i]) + Math.abs(withLayer[i + 1] - withoutLayer[i + 1])
          + Math.abs(withLayer[i + 2] - withoutLayer[i + 2]);
        if (delta > 4) changed++;
      }
      return changed;
    }
    async function sample(season, weather, mode, layer) {
      const position = scene.camera.position.clone();
      const orientation = scene.camera.quaternion.clone();
      setCampusSeason(season);
      setCampusWeather(weather);
      setCampusTimeMode(mode);
      await nextTick();
      scene.step(performance.now() + 1300); // Finish the normal lighting transition at a fixed camera pose.
      scene.applyCamera();
      return {
        season: scene.season, weather: scene.weather, particleMode: scene.particleMode,
        night: scene.night, lamps: scene.lampLights.visible, rain: scene.rain.visible,
        snow: scene.snow.value, roadRoughness: scene.roadMaterial.roughness,
        cameraHeld: position.equals(scene.camera.position) && orientation.equals(scene.camera.quaternion),
        visiblePixels: visiblePixels(scene[layer])
      };
    }
    if (!scene.enterWalkView()) throw new Error("Walk did not start");
    const springRain = await sample("spring", "rain", "day", "rain");
    const autumnRain = await sample("autumn", "rain", "night", "rain");

    if (!scene.enterDroneView()) throw new Error("Flight did not start");
    const flight = scene.droneView, world = scene.flightWorld;
    flight.takingOff = false;
    flight.eye.set(world.cx + world.radius - 10, world.ceiling, world.cz);
    flight.pitch = 0;
    flight.yaw = Math.PI / 2; // Look out over the edge of the campus from the flight ceiling.
    scene.applyCamera();
    const winterRain = await sample("winter", "rain", "day", "rain");
    const winterSnow = await sample("winter", "snow", "night", "particles");
    const clear = await sample("summer", "clear", "day");
    scene.setInteraction({ reduced: true });
    const reduced = await sample("summer", "rain", "night", "rain");
    return { springRain, autumnRain, winterRain, winterSnow, clear, reduced };
  });

  const { springRain, autumnRain, winterRain, winterSnow, clear, reduced } = samples;
  for (const [name, sample] of Object.entries(samples)) {
    assert.ok(sample.cameraHeld, name + " should preserve the camera position and direction");
    assert.equal(sample.lamps, sample.night, name + " should respect the selected lighting");
  }
  for (const sample of [springRain, autumnRain, winterRain]) {
    assert.equal(sample.weather, "rain");
    assert.equal(sample.rain, true);
    assert.equal(sample.snow, 0);
    assert.ok(sample.roadRoughness < clear.roadRoughness);
    assert.ok(sample.visiblePixels > 5, sample.season + " rain should appear in the rendered frame");
  }
  assert.equal(springRain.particleMode, "petals");
  assert.equal(autumnRain.particleMode, "leaves");
  assert.equal(winterRain.particleMode, null);
  assert.equal(winterSnow.particleMode, "snow");
  assert.equal(winterSnow.rain, false);
  assert.equal(winterSnow.snow, 1);
  assert.ok(winterSnow.visiblePixels > 5, "flakes should be visible from the flight ceiling");
  assert.equal(clear.particleMode, "motes");
  assert.equal(clear.rain, false);
  assert.equal(clear.snow, 0);
  assert.equal(reduced.rain, false, "reduced motion hides animated rain");
  assert.equal(reduced.particleMode, null);
  assert.equal(reduced.roadRoughness, winterRain.roadRoughness, "reduced motion still shows wet roads");
  t.diagnostic("Changed pixels at 320 × 180 for spring rain, autumn rain, airborne winter rain and snow: "
    + [springRain, autumnRain, winterRain, winterSnow].map(sample => sample.visiblePixels).join(", "));
});
