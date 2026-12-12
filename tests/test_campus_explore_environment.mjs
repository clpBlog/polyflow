import assert from "node:assert/strict";
import test from "node:test";
import { startFixture } from "./http-fixture.mjs";

test("walkers and pilots can change the live atmosphere without leaving their viewpoint", {
  skip: !process.env.POLYFLOW_TEST_CHROME
}, async t => {
  const { default: puppeteer } = await import("../deploy/private-browser/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js");
  const fixture = await startFixture({ includeWeb: true, env: {} });
  t.after(() => fixture.close());
  const browser = await puppeteer.launch({
    executablePath: process.env.POLYFLOW_TEST_CHROME, headless: true, pipe: true,
    args: process.platform === "darwin" ? ["--use-angle=metal"] : ["--enable-unsafe-swiftshader"]
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true, isLandscape: true });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  await page.goto(fixture.address + "/#campus?tab=tour&view=walk", { waitUntil: "domcontentloaded" });
  const toggle = ".campus-environment-toggle";
  await page.waitForSelector(".campus-drone-ui.is-walking", { visible: true });

  // Observe the real Three.js scene as the public controls change its atmosphere.
  await page.evaluate(async () => {
    const { CampusScene } = await import("/src/campus/campusScene.js");
    const setAtmosphere = CampusScene.prototype.setAtmosphere;
    CampusScene.prototype.setAtmosphere = function (options) {
      const view = this.droneView || this.walkView;
      if (!view) return setAtmosphere.call(this, options);
      const pose = () => [view.eye.x, view.eye.y, view.eye.z, view.yaw, view.pitch];
      const before = pose();
      setAtmosphere.call(this, options);
      window.appliedAtmosphere = {
        season: this.season, weather: this.weather, night: this.night, rain: this.rain.visible,
        mode: this.droneView ? "flight" : "walk",
        samePose: view === (this.droneView || this.walkView) && pose().every((n, i) => n === before[i])
      };
    };
  });
  async function choose(group, value) {
    const selector = `.campus-environment-panel [data-group="${group}"] [data-value="${value}"]`;
    await page.tap(selector);
    await page.waitForSelector(selector + '[aria-pressed="true"]');
  }
  async function verify(season, weather, night, mode) {
    const expected = { season, weather, night, rain: weather === "rain", mode, samePose: true };
    await page.waitForFunction(want => Object.entries(want).every(([key, value]) =>
      window.appliedAtmosphere?.[key] === value), {}, expected);
  }

  await page.tap(toggle);
  await choose("season", "spring");
  await choose("weather", "rain");
  await choose("time", "day");
  await verify("spring", "rain", false, "walk");
  await page.keyboard.press("Escape");
  await page.waitForSelector(toggle + '[aria-expanded="false"]');
  assert.ok(await page.$(".campus-drone-ui.is-walking"));

  await page.tap(".campus-drone-land");
  // The launch button follows the drone as the camera settles back on the lawn.
  await page.locator(".campus-drone-launch").click();
  await page.waitForSelector(".campus-drone-stick[data-stick=flight]", { visible: true });
  await page.tap(toggle);
  assert.ok(await page.$('[data-group="weather"] [data-value="rain"][aria-pressed="true"]'));
  await choose("season", "winter");
  await choose("weather", "snow");
  await choose("time", "night");
  await verify("winter", "snow", true, "flight");
  await choose("weather", "clear");
  await verify("winter", "clear", true, "flight");
});
