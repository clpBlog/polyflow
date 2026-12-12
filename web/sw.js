// Cache the Vue shell on the first visit. Account responses stay on the network.
const CACHE_NAME = "polyflow-vue-v1.0.88";
const files = [
  "src/studyLinks.js", "src/studyMemory.js", "src/studyReminders.js",
  "src/components/StudyMemory.js", "src/components/StudyReminders.js",
  "styles/campus-sky.css", "assets/sky-clouds.webp", "src/components/CampusEnvironment.js",
  "src/campus/campusLandscape.js", "src/campus/campusViewport.js", "src/campus/campusHotel.js",
  "src/campus/campusShawAmenities.js", "src/campus/campusShawHalls.js",
  "src/campus/campusArcades.js", "src/campus/campusUGarden.js", "src/campus/campusCoreLobbies.js",
  "src/campus/campusStreet.js", "src/campus/campusStationDetails.js", "src/campus/campusCourtyard.js",
  "src/campus/campusDaylight.js", "src/campus/campusFoliage.js", "src/campus/campusInnovationGarden.js",
  "assets/checkins/lks-tower.jpg", "assets/checkins/jcit-tower.jpg",
  "assets/checkins/library-plaza.jpg", "assets/checkins/university-lawn.jpg",
  "src/campus/campusSantaMesh.js", "src/campus/campusChristmasTree.js", "src/campus/campusChristmasOrbit.js", "assets/winter/fir-sprays.png",
  "src/campus/campusPetSoftBody.js", "src/campus/campusPetFace.js", "src/campus/campusPetTail.js",
  "src/campus/campusPetFocus.js", "src/campus/campusPetHand.js", "assets/pets/petting-hand.glb", "vendor/gltf-loader.module.min.js",
  "assets/pets/resident-coats.webp", "assets/winter/campus-santa.webp",
  "assets/pets/coat-short.webp", "assets/pets/coat-double.webp",
  "assets/pets/saddle-cat.webp", "assets/pets/saddle-dog.webp",
  "index.html", "styles/app.css", "styles/dashboard.css", "styles/courses.css", "styles/account.css", "styles/mail-reader.css", "styles/grades.css", "styles/copilot.css", "styles/polish.css", "manifest.webmanifest", "assets/app-icon.svg", "assets/icon-512.png",
  "assets/icon-192.png", "assets/polyu-campus.json", "assets/pets/campus-pets.json", "vendor/vue.esm-browser.prod.js", "vendor/three.module.min.js", "src/main.js", "src/App.js", "src/i18n.js", "src/messages.js", "src/mailReader.js",
  "src/store.js", "src/utils.js", "src/demo.js", "src/personalTasks.js", "src/personalSchedule.js", "src/gradebook.js", "src/schoolLogin.js", "src/focusTimer.js", "src/icsExport.js", "src/workspaceState.js", "src/workspaceCopilot.js", "src/courseFilters.js", "src/schedule.js", "src/motion.js", "src/campus/campusState.js", "src/campus/campusModel.js", "src/campus/campusScene.js", "src/campus/campusGeometry.js", "src/campus/campusLandmarks.js", "src/campus/campusGates.js", "src/campus/campusTower.js", "src/campus/campusSquare.js", "src/campus/campusCheckins.js",
  "src/campus/campusSquareTrees.js", "src/campus/campusDrone.js", "src/campus/campusDroneControls.js",
  "src/campus/campusDroneMedia.js", "src/campus/campusDroneCamera.js", "src/campus/campusDroneAudio.js", "src/campus/campusWalk.js",
  "src/campus/campusPetAudio.js", "src/campus/campusPetGroom.js", "src/campus/campusPetFibres.js", "src/campus/campusCoatTexture.js", "src/campus/campusToys.js", "src/campus/campusPets.js", "src/campus/campusChristmas.js",
  ...["CalendarView", "CampusView", "AssignmentsView", "HomeView", "InboxView", "MailReaderView", "MaterialsView", "GradesView", "SettingsView"].map((name) => "src/views/" + name + ".js"),
  ...["AssignmentRow", "CampusHero", "DeadlineRail", "FocusTimerCapsule", "Icon", "LiveWidgets", "MaterialCard", "MaterialReaderModal", "DesktopPdf", "MilestoneBoard", "Overlays", "PersonalTasks", "PrivateConnections", "DesktopConnections", "DesktopOutlook", "OwnerAccount", "SchoolLoginCard", "TossedMetricCard", "WorkspaceCopilot", "ui"].map((name) => "src/components/" + name + ".js")
];
const assets = new Set(files.map((file) => new URL(file, self.registration.scope).href));
const entry = new URL("index.html", self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const shell = await fetch(new Request(entry, { cache: "reload", credentials: "same-origin" }));
    if (shell.ok && !shell.headers.get("cache-control")?.includes("no-store")) {
      await cache.addAll([...assets].map(url => new Request(url, { cache: "reload", credentials: "same-origin" })));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((key) => key.startsWith("polyflow-vue-") && key !== CACHE_NAME);
    await Promise.all(old.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const home = request.mode === "navigate" &&
    (url.pathname === new URL(self.registration.scope).pathname || url.pathname === new URL(entry).pathname);
  if (!home && !assets.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const key = home ? entry : url.href;
    try {
      const response = await fetch(request);
      if (response.headers.get("cache-control")?.includes("no-store")) await cache.delete(key);
      else if (response.ok && !response.redirected) await cache.put(key, response.clone()).catch(() => {});
      return response;
    } catch {
      return await cache.match(key) || Response.error();
    }
  })());
});
