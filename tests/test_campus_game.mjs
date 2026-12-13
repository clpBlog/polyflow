import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";

async function checkWelcomeLayout(page, artwork) {
  await page.waitForFunction(filename => {
    const image = document.querySelector("#welcome picture img");
    return image?.complete && image.naturalWidth > 0 && image.currentSrc.endsWith(filename);
  }, {}, artwork);
  const bar = await page.$eval("#progress", el => el.getBoundingClientRect().toJSON());
  const button = await page.$eval("#enter", el => el.getBoundingClientRect().toJSON());
  assert.ok(bar.height >= 2 && bar.width >= button.width * .95, "Progress track spans the entry area");
  assert.ok(bar.bottom <= button.top, "Progress is visible above the entry button");
  assert.ok(button.height >= 44 && button.left >= 0 && button.bottom <= await page.evaluate(() => innerHeight));
}

async function openTour(page, current) {
  if (page.viewport().hasTouch) await page.tap("#tour-button");
  else await page.click("#tour-button");
  assert.equal(await page.$eval("#tour-button", el => el.getAttribute("aria-expanded")), "true");
  await page.waitForSelector('#tour-panel[role="dialog"]', { visible: true });
  // Wait for the sheet to slide into place before computing pointer coordinates.
  await page.$eval("#tour-panel", async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished));
  });
  assert.deepEqual(await page.$$eval('.tour-stop[aria-current="location"]', items =>
    items.map(item => item.dataset.stop)), current ? [current] : []);
}

async function checkTourClosed(page) {
  assert.equal(await page.$eval("#tour-button", el => el.getAttribute("aria-expanded")), "false");
  assert.equal(await page.$eval("#tour-panel", el => el.hidden), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), "tour-button");
}

test("standalone campus loads without private APIs and supports tour, walk, flight and retry", {
  skip: !process.env.POLYFLOW_TEST_CHROME, timeout: 120_000
}, async t => {
  const server = spawn("python3", ["-B", "tools/campus_game.py", "--port", "0"], { stdio: ["ignore", "pipe", "pipe"] });
  let serverError = "";
  server.stderr.on("data", chunk => { serverError += chunk; });
  t.after(() => server.kill());
  let output = "";
  const address = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Preview did not start")), 10_000);
    server.stdout.on("data", chunk => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    server.once("error", reject);
    server.once("exit", code => { clearTimeout(timer); reject(new Error(`Preview exited ${code}: ${serverError}`)); });
  });
  const { default: puppeteer } = await import("../deploy/private-browser/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js");
  const browser = await puppeteer.launch({ executablePath: process.env.POLYFLOW_TEST_CHROME,
    headless: true, pipe: true, args: process.platform === "darwin" ? ["--use-angle=metal"] : ["--enable-unsafe-swiftshader"] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const requests = [], errors = [];
  page.on("response", response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  page.on("request", request => requests.push(request.url()));
  page.on("pageerror", error => errors.push(error.message));
  // Hold a required model while the other parallel downloads advance the real progress bar.
  let releaseDownload;
  const downloadGate = new Promise(resolve => { releaseDownload = resolve; });
  await page.setRequestInterception(true);
  page.on("request", async request => {
    if (request.url().endsWith("/polyu-campus.json")) await downloadGate;
    await request.continue();
  });
  await page.goto(address, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("progress").value >= 1);
  const loading = await page.evaluate(() => ({
    value: document.getElementById("progress").value,
    percent: document.getElementById("percent").textContent,
    disabled: document.getElementById("enter").disabled
  }));
  assert.ok(loading.value > 0 && loading.value < 100);
  assert.equal(loading.percent, Math.floor(loading.value) + "%");
  assert.equal(loading.disabled, true);
  releaseDownload();
  await page.waitForFunction(() => document.getElementById("welcome").dataset.state !== "loading", { timeout: 60_000 });
  assert.equal(await page.$eval("#enter", el => el.disabled), false, await page.$eval("#loading-detail", el => el.textContent));
  assert.ok(!requests.some(url => /\/assets\/(?:winter|pets)\//.test(url)),
    "Close-up and winter details should not block the first campus view");
  assert.equal(await page.$eval("#progress", el => el.value), 100);
  assert.equal(await page.$eval("#percent", el => el.textContent), "100%");
  await checkWelcomeLayout(page, "/welcome-wide.webp");
  // Every visitor starts at the highest quality, phones included.
  assert.equal(await page.$eval("#settings", form => form.elements.quality.value), "high");
  assert.equal(await page.$eval("#welcome", el => el.dataset.state), "ready");
  assert.ok((await page.$eval("#enter", el => el.textContent)).includes("进入校园"));
  assert.equal(await page.$eval("#enter-landscape", el => el.hidden), true);
  assert.equal(await page.$eval("#welcome-sound", el => el.getAttribute("aria-pressed")), "true");
  await page.click("#welcome-sound");
  assert.equal(await page.$eval("#welcome-sound", el => el.getAttribute("aria-pressed")), "false");
  await page.click("#enter");
  await page.waitForFunction(() => document.getElementById("welcome").hidden);
  assert.equal(await page.$eval("#game", el => el.dataset.layout), "desktop");
  for (const panel of [".hud-actions", "#place", ".dock"]) {
    assert.match(await page.$eval(panel, el => getComputedStyle(el).backdropFilter), /blur\(/, panel);
  }
  await openTour(page, "overview");
  assert.equal(await page.$$eval("#stops button.tour-stop", items => items.length), 11);
  assert.match(await page.$eval("#tour-panel", el => getComputedStyle(el).backdropFilter), /blur\(/);
  await page.click('.tour-stop[data-stop="V"]');
  await checkTourClosed(page);
  assert.equal(await page.$eval("#place-title", el => el.textContent), "赛马会创新楼");
  await openTour(page, "V");
  await page.keyboard.press("Home");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.stop), "overview");
  await page.keyboard.press("End");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.stop), "hotel-icon");
  await page.keyboard.press("Enter");
  await checkTourClosed(page);
  assert.equal(await page.$eval("#place-title", el => el.textContent), "唯港荟");
  assert.equal(await page.$eval("#place-note", el => el.textContent), "酒店及旅游业管理学院");
  assert.match(await page.$eval("#place-kicker", el => el.textContent), /28 层/);
  assert.equal(await page.$eval("#game", el => el.dataset.section), "landmarks");
  assert.equal(await page.$eval("#overview", el => el.getAttribute("aria-pressed")), "false");
  await page.click("#next-stop");
  assert.equal(await page.$eval("#game", el => el.dataset.section), "overview");
  await page.click("#prev-stop");
  await openTour(page, "hotel-icon");
  await page.keyboard.press("Escape");
  await checkTourClosed(page);
  assert.ok(!requests.some(url => /\/(?:campus-pets\.json|campusSantaMesh\.js)$/.test(url)),
    "Visiting buildings does not load the lawn models");
  assert.ok(!requests.some(url => url.endsWith("campusHelicopterModel.js")), "the aircraft isn't in the overview preload");
  const petsLoaded = page.waitForResponse(r => r.url().endsWith("/campus-pets.json") && r.ok());
  await page.click("#lawn");
  await petsLoaded;
  assert.ok(!requests.some(url => url.endsWith("/campusSantaMesh.js")));
  assert.equal(await page.$eval("#game", el => el.dataset.section), "lawn");
  await openTour(page, null);
  await page.click("#tour-backdrop", { offset: { x: 4, y: 4 } });
  await checkTourClosed(page);
  await page.waitForSelector(".campus-lawn-sound", { visible: true });
  assert.equal(await page.$eval(".campus-lawn-sound", el => el.getAttribute("aria-pressed")), "false");
  assert.equal(await page.$eval(".campus-walk-start", el => el.textContent.trim()), "点击开始");
  await page.click(".campus-walk-start");
  await page.waitForSelector(".campus-drone-ui.is-walking", { visible: true });
  await page.click("#settings-button");
  await page.click("#settings-close");
  assert.equal(await page.evaluate(() => document.activeElement.id), "campus",
    "Closing settings while walking returns keyboard input to the scene");
  await page.waitForSelector('#air-board[data-state="far"]', { visible: true });
  await page.keyboard.press("KeyF");
  await page.waitForSelector('#air-board[data-state="moving"]');
  await page.keyboard.down("KeyA");
  await page.waitForSelector('#air-board[data-state="far"]');
  await page.keyboard.up("KeyA");
  await page.click(".campus-walk-fast");
  assert.ok(await page.$('.campus-walk-fast[aria-pressed="true"]'));
  await page.click(".campus-walk-jump");
  await page.waitForSelector(".campus-walk-jump.is-airborne", { visible: true });
  await page.click(".campus-drone-land");
  assert.ok(await page.$eval(".campus-walk-actions", el => el.hidden));
  await page.click(".campus-walk-start");
  assert.ok(await page.$('.campus-walk-fast[aria-pressed="false"]'));
  await page.click(".campus-drone-land");
  await page.locator(".campus-drone-launch").click();
  await page.waitForSelector('.campus-drone-ui [data-stick="flight"]', { visible: true });
  await page.click("#settings-button");
  assert.match(await page.$eval("#settings", el => getComputedStyle(el).backdropFilter), /blur\(/);
  const winterLoaded = page.waitForResponse(r => r.url().endsWith("/winter/fir-sprays.png") && r.ok());
  await page.click('#season input[value="winter"]');
  await winterLoaded;
  await page.click('#weather input[value="snow"]');
  await page.click('#time input[value="night"]');
  assert.equal(await page.$eval("#game", el => el.dataset.night), "true");
  await page.click('#quality input[value="eco"]');
  assert.equal(await page.$eval("#game", el => el.dataset.quality), "eco");
  assert.equal(await page.$eval("#settings", el => getComputedStyle(el).backdropFilter), "none");
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval("#settings", el => el.hidden), true);
  // The first Escape closes settings, the next one lands without another canvas click.
  assert.equal(await page.$eval(".dock", el => getComputedStyle(el).display), "none");
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval("#game", el => el.dataset.mode), "lawn");
  await page.click("#overview");
  assert.equal(await page.$eval("#game", el => el.dataset.lawn), "false");
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  // Changing mobile emulation reloads the page in Chrome.
  await page.waitForFunction(() => !document.getElementById("enter").disabled);
  await checkWelcomeLayout(page, "/welcome-portrait.webp");
  assert.equal(await page.$eval("#welcome-sound", el => el.getAttribute("aria-pressed")), "false");
  assert.equal(await page.$eval("#enter-landscape", el => getComputedStyle(el).display !== "none"), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.click("#enter");
  await page.waitForFunction(() => document.getElementById("welcome").hidden);
  await openTour(page, "overview");
  assert.equal(await page.$eval("#tour-panel", el => getComputedStyle(el).backdropFilter), "none");
  await page.tap('.tour-stop[data-stop="hotel-icon"]');
  assert.equal(await page.$eval("#place-title", el => el.textContent), "唯港荟");
  await openTour(page, "hotel-icon");
  assert.ok(await page.$eval("#stops", grid => {
    const panel = grid.getBoundingClientRect();
    const current = grid.querySelector('[aria-current="location"]').getBoundingClientRect();
    return current.top >= panel.top - 1 && current.bottom <= panel.bottom + 1 && grid.scrollWidth <= grid.clientWidth;
  }), "Reopening the mobile guide brings the selected landmark into view");
  await page.tap("#tour-close");
  await checkTourClosed(page);
  // The guided helicopter and the free camera have independent entries and input modes.
  assert.deepEqual(await page.$$eval(".dock button[aria-pressed] span", nodes => nodes.map(n => n.textContent)),
    ["全景", "漫步", "航行", "无人机"]);
  assert.ok(!requests.some(url => url.endsWith("/flight-title.svg")), "the lettering is lazy-loaded");
  await page.tap("#air-tour");
  await page.waitForSelector("#takeoff", { visible: true });
  await page.waitForFunction(() => !document.querySelector("#air-path").hasAttribute("hidden")
    && document.querySelector("#air-arc").getAttribute("d")?.includes("Q"));
  assert.equal(await page.$eval("#place-title", el => el.textContent), "飞越红磡");
  await page.waitForSelector("#place-title img.lettering", { visible: true });
  assert.ok(await page.$eval("#place-title img", img => {
    const title = img.getBoundingClientRect(), craft = document.querySelector("#aircraft").getBoundingClientRect();
    const dock = document.querySelector(".dock").getBoundingClientRect();
    return img.naturalWidth && title.width > 100 && title.right <= craft.left + .06*craft.width &&
      Math.max(title.bottom, craft.bottom) <= dock.top;
  }), "the brush lettering and rotor fit above the mobile controls");
  assert.equal(await page.$eval("#air-tour", el => el.getAttribute("aria-pressed")), "true");
  await page.tap("#takeoff");
  await page.waitForSelector('#game[data-mode="walk"] #air-board[data-state="near"]', { visible: true });
  assert.equal(await page.$eval("#air-hud", el => el.hidden), true);
  await page.tap("#air-board");
  await page.waitForFunction(() => document.querySelector("#air-phase").textContent === "已入座");
  assert.equal(await page.$eval("#air-progress", el => el.value), 0);
  assert.equal(await page.$eval("#air-camera", el => el.textContent), "机外视角");
  await page.tap("#air-return");
  await page.waitForFunction(() => document.querySelector("#air-progress").value > 0);
  assert.equal(await page.$eval("#game", el => el.dataset.mode), "helicopter");
  assert.equal(await page.$eval(".campus-drone-ui", el => el.hidden), true);
  assert.equal(await page.$eval("#air-sound", el => el.getAttribute("aria-pressed")), "false");
  await page.tap("#air-camera");
  assert.equal(await page.$eval("#air-camera", el => el.textContent), "舱内视角");
  await page.tap("#air-exit");
  await page.waitForFunction(() => document.querySelector("#air-phase").textContent === "已抵达草坪");
  // Reuse the aircraft after the tour. Hold two real touch contacts at once,
  // release into a hover, then land without leaving the cockpit.
  await page.tap("#air-manual");
  await page.waitForFunction(() => parseInt(document.querySelector("#air-altitude").textContent)>38);
  assert.equal(await page.$eval("#air-camera", el=>el.textContent),"机外视角");
  await page.tap("#air-panel");
  assert.equal(await page.$eval("#air-panel",el=>el.getAttribute("aria-pressed")),"true");
  const points = await page.evaluate(()=>["move","turn"].map((name,id)=>{
    const r=document.querySelector('[data-pilot="'+name+'"]').getBoundingClientRect();
    return {id,x:r.left+r.width*(id ? .85 : .5),y:r.top+r.height*(id ? .5 : .15)};
  }));
  const touch = await page.createCDPSession();
  await touch.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:points});
  await page.waitForFunction(()=>document.querySelectorAll(".pilot-stick.active").length===2 &&
    parseInt(document.querySelector("#air-speed").textContent)>12 &&
    !document.querySelector("#air-route").textContent.includes("270°"));
  await touch.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await touch.detach();
  await page.waitForFunction(()=>document.querySelectorAll(".pilot-stick.active").length===0 &&
    parseInt(document.querySelector("#air-speed").textContent)===0);
  await page.tap("#air-camera");
  await page.tap("#air-exit");
  await page.waitForFunction(()=>document.querySelector("#air-phase").textContent==="已抵达草坪");
  assert.equal(await page.$eval("#pilot-input",el=>el.hidden),true);
  await page.tap("#air-exit");
  await page.waitForSelector('#game[data-mode="walk"] #air-board[data-state="near"]', { visible: true });
  await page.tap(".campus-drone-land");
  await page.tap("#air-tour");
  await page.waitForSelector("#place-title img.lettering", { visible: true });
  await page.tap("#overview");
  assert.equal(await page.$("#place-title img"), null);
  assert.equal(await page.$eval("#place-title", el => el.textContent), "理大全景");
  await page.tap("#free-drone");
  await page.waitForSelector('.campus-drone-ui [data-stick="flight"]', { visible: true });
  assert.equal(await page.$eval("#game", el => el.dataset.mode), "flight");
  assert.equal(await page.$eval("#air-hud", el => el.hidden), true);
  await page.tap(".campus-drone-land");
  await page.click("#lawn");
  await page.waitForSelector(".campus-walk-start", { visible: true });
  assert.equal(await page.$eval(".campus-walk-start", el => el.textContent.trim()), "点击开始");
  // A visitor who stepped down keeps that choice on the device.
  assert.equal(await page.$eval("#settings", form => form.elements.quality.value), "eco");
  assert.equal(await page.$eval("#game", el => el.dataset.layout), "portrait");
  await page.tap(".campus-walk-start");
  await page.waitForSelector(".campus-drone-ui.is-walking", { visible: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // A portrait-locked phone can still play sideways: the game turns itself.
  await page.tap("#rotate");
  await page.waitForSelector("#game.campus-landscape-rotated");
  assert.equal(await page.$eval("#game", el => el.dataset.layout), "landscape");
  assert.equal(await page.$eval("#rotate", el => el.getAttribute("aria-pressed")), "true");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.tap("#rotate");
  await page.waitForFunction(() => document.getElementById("game").dataset.layout === "portrait");
  assert.equal(await page.$eval("#game", el => el.classList.contains("campus-landscape-rotated")), false);
  // The poster's 横屏 button preserves the same landmark as the workspace link.
  await page.goto(address + "/?place=V", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.getElementById("enter").disabled);
  await page.tap("#enter-landscape");
  await page.waitForSelector("#game.campus-landscape-rotated");
  assert.equal(await page.$eval("#place-title", el => el.textContent), "赛马会创新楼");
  assert.equal(await page.$eval("#game", el => el.dataset.layout), "landscape");
  await page.waitForFunction(() => document.getElementById("welcome").hidden);
  assert.equal(requests.some(url => url.includes("/api/")), false);
  assert.deepEqual(errors, []);

  // A failed critical download must expose retry instead of claiming 100% readiness.
  const failedPage = await browser.newPage();
  await failedPage.setCacheEnabled(false);
  await failedPage.setRequestInterception(true);
  let failAsset = "/polyu-campus.json";
  failedPage.on("request", request => failAsset && request.url().endsWith(failAsset)
    ? request.respond({ status: 503, body: "unavailable" }) : request.continue());
  await failedPage.goto(address, { waitUntil: "domcontentloaded" });
  await failedPage.waitForSelector("#retry", { visible: true });
  assert.equal(await failedPage.$eval("#welcome", el => el.dataset.state), "error");
  assert.equal(await failedPage.$eval("#enter", el => el.disabled), true);
  assert.ok(await failedPage.$eval("#progress", el => el.value) < 100);
  failAsset = "/assets/pets/campus-pets.json";
  await Promise.all([
    failedPage.waitForNavigation({ waitUntil: "domcontentloaded" }),
    failedPage.click("#retry")
  ]);
  await failedPage.waitForFunction(() => document.getElementById("welcome").dataset.state === "ready");
  assert.equal(await failedPage.$eval("#progress", el => el.value), 100);
  assert.equal(await failedPage.$eval("#enter", el => el.disabled), false);
  // A failed optional download leaves the scene playable, and a second visit retries it.
  await failedPage.click("#enter");
  await failedPage.waitForFunction(() => document.querySelector("#welcome").hidden);
  await failedPage.click("#lawn");
  await failedPage.waitForFunction(() => document.querySelector("#toast").textContent.includes("重试"));
  assert.match(await failedPage.$eval("#toast", el => el.textContent), /「漫步」/);
  await failedPage.click("#overview");
  const retried = failedPage.waitForResponse(r => r.url().endsWith("/campus-pets.json") && r.ok());
  failAsset = null;
  await failedPage.click("#lawn");
  await retried;
});
