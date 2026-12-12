import { DONOR_CARDS, DONOR_CATEGORIES } from "./src/campus/campusDonors.js";

const byId = id => document.getElementById(id);
const photoFiles = {
  M: "lks-tower.jpg", L: "library-plaza.jpg", V: "jcit-tower.jpg", EF: "university-lawn.jpg"
};
const categoryNames = new Map(DONOR_CATEGORIES.map(category => [category.id, category.label]));
const labels = [...document.querySelectorAll("[data-en]")].map(node => ({
  node, zh: node.textContent, en: node.dataset.en
}));
const url = new URL(location.href);
let lang = Number(url.searchParams.get("lang") === "en");
let card = DONOR_CARDS.find(item => item.id === url.hash.slice(1)) ?? DONOR_CARDS[0];
let collection = "all";
let filtered = DONOR_CARDS;
let campus;
let clean = false;
let scrollPosition = 0;

const local = pair => pair[lang];
const word = (zh, en) => lang ? en : zh;
const padded = n => String(n).padStart(2, "0");
const setText = (id, text) => { byId(id).textContent = text; };

function populateSelect(select, rows, selected) {
  select.replaceChildren(...rows.map(([value, label]) => new Option(label, value)));
  select.value = selected;
}

function paragraphs(id, strings, tag = "p") {
  byId(id).replaceChildren(...strings.map(text => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }));
}

function sourceLink(href, label) {
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = label;
  const item = document.createElement("li");
  item.append(link);
  return item;
}

function showSources() {
  const links = card.sources.map((href, index) =>
    sourceLink(href, word("参考资料 ", "Reference ") + (index + 1) + " · " + new URL(href).hostname.replace(/^www\./, "")));
  if (!byId("photo").hidden || campus) links.push(sourceLink("https://www.openstreetmap.org/copyright", "© OpenStreetMap contributors · ODbL"));
  byId("sources").replaceChildren(...links);
}

function traceRing(ctx, ring) {
  ctx.moveTo(ring[0], ring[1]);
  for (let i = 2; i < ring.length; i += 2) ctx.lineTo(ring[i], ring[i + 1]);
}

function drawPlan() {
  const canvas = byId("map");
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.hidden) return;
  const selected = campus?.buildings.filter(building => card.ids.includes(building.id)) ?? [];
  ctx.resetTransform();
  ctx.fillStyle = "#ebe4d4";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!selected.length) {
    ctx.fillStyle = card.accent;
    ctx.font = "italic 164px Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillText(card.monogram, canvas.width / 2, canvas.height * .6);
    setText("picture-type", word("建筑手记", "Building notes"));
    setText("cartography", "");
    return;
  }

  const xs = [], zs = [];
  for (const volume of selected) {
    volume.r[0].forEach((v, i) => (i % 2 ? zs : xs).push(v));
  }
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const width = Math.max(135, maxX - minX + 80, (maxZ - minZ + 55) * canvas.width / canvas.height);
  const scale = canvas.width / width;
  ctx.setTransform(scale, 0, 0, scale, canvas.width / 2 - cx * scale, canvas.height / 2 - cz * scale);
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#e0d7c7";
  ctx.lineWidth = .4;
  for (let d = -500; d <= 500; d += 10) {
    ctx.beginPath(); ctx.moveTo(d, -500); ctx.lineTo(d, 500); ctx.moveTo(-500, d); ctx.lineTo(500, d); ctx.stroke();
  }
  for (const road of campus.roads) {
    ctx.beginPath();
    traceRing(ctx, road.p);
    ctx.strokeStyle = "#f7f3e9";
    ctx.lineWidth = Math.max(1.5, road.w);
    ctx.stroke();
  }
  for (let i = 0; i < campus.trees.length; i += 2) {
    ctx.beginPath(); ctx.arc(campus.trees[i], campus.trees[i + 1], 1.8, 0, Math.PI * 2);
    ctx.fillStyle = "#bdc4a9"; ctx.fill();
  }
  function drawVolume(building, active) {
    ctx.beginPath();
    for (const ring of building.r) {
      traceRing(ctx, ring); ctx.closePath();
    }
    ctx.fillStyle = active ? card.accent : "#d1c5b3";
    ctx.strokeStyle = active ? "#603c39" : "#b9aa96";
    ctx.lineWidth = active ? .9 : .5;
    ctx.fill("evenodd"); ctx.stroke();
  }
  for (const building of campus.buildings) drawVolume(building, false);
  for (const building of selected) drawVolume(building, true);

  ctx.resetTransform();
  canvas.setAttribute("aria-label", local(card.building) + word("在红磡校园平面图中的位置", " on the Hung Hom campus plan"));
  setText("picture-type", word("校园平面图", "Campus plan"));
  setText("cartography", "© OpenStreetMap contributors");
}

function showPlan() {
  byId("photo").hidden = true;
  byId("map").hidden = false;
  drawPlan();
  showSources();
}

function updatePicture() {
  const photo = byId("photo");
  const path = photoFiles[card.id];
  if (!path) {
    photo.onerror = null;
    photo.removeAttribute("src");
    showPlan();
    return;
  }
  byId("map").hidden = true;
  photo.hidden = false;
  photo.alt = card.id === "EF" ? word("大学广场草坪", "University Square lawn") : local(card.building);
  photo.onerror = showPlan;
  photo.src = "./assets/checkins/" + path;
  setText("picture-type", word("游戏截图", "Game screenshot"));
  setText("cartography", "© OpenStreetMap contributors");
}

function paint() {
  document.documentElement.lang = lang ? "en" : "zh-CN";
  for (const { node, zh, en } of labels) node.textContent = lang ? en : zh;
  byId("language").textContent = word("English", "中文");
  byId("language").lang = word("en", "zh-CN");
  byId("language").setAttribute("aria-label", word("Switch to English", "切换到中文"));
  document.querySelector(".browse").setAttribute("aria-label", word("建筑导航", "Building navigation"));
  for (const [id, zh, en, key] of [["previous", "上一栋", "Previous building", "←"], ["next", "下一栋", "Next building", "→"]]) {
    byId(id).setAttribute("aria-label", word(zh, en));
    byId(id).title = word(zh, en) + " (" + key + ")";
  }
  byId("exit-clean").setAttribute("aria-label", word("退出纯净取景", "Exit clean view"));
  populateSelect(byId("category"), DONOR_CATEGORIES.map(item => [item.id, local(item.label)]), collection);
  populateSelect(byId("buildings"), filtered.map(item => [item.id, item.code + " · " + local(item.building)]), card.id);
  const isAll = collection === "all";
  setText("category-count", (isAll ? word("全部建筑", "All buildings") : local(categoryNames.get(collection))) +
    "  ·  " + (filtered.indexOf(card) + 1) + " / " + filtered.length);
  setText("number", padded(DONOR_CARDS.indexOf(card) + 1) + " / " + padded(DONOR_CARDS.length));
  setText("block-code", card.code);
  setText("category-name", local(categoryNames.get(card.category)));
  setText("building-name", local(card.building));
  setText("other-name", card.building[1 - lang]);
  byId("other-name").lang = lang ? "zh-CN" : "en";
  setText("tagline", local(card.tagline));
  setText("card-donor", local(card.donor));
  setText("patron", local(card.donor));
  setText("role", local(card.honorific));
  const story = lang ? card.storyEn : card.story;
  paragraphs("story", story);
  paragraphs("card-story", story);
  paragraphs("highlights", card.highlights.map(local), "span");
  updatePicture();
  showSources();
  setText("announcement", local(card.building) + " · " + byId("category-count").textContent);
  document.title = local(card.building) + word(" · 建筑与捐赠人", " · Buildings & benefactors");
}

function updateAddress() {
  const address = new URL(location.href);
  address.hash = card.id;
  if (lang) address.searchParams.set("lang", "en");
  else address.searchParams.delete("lang");
  history.replaceState(null, "", address);
}

function selectCard(nextCard) {
  card = nextCard;
  updateAddress();
  paint();
}

function move(direction) {
  selectCard(filtered[(filtered.indexOf(card) + direction + filtered.length) % filtered.length]);
}

function setClean(value) {
  if (clean === value) return;
  clean = value;
  if (clean) scrollPosition = window.scrollY;
  document.body.classList.toggle("is-clean", clean);
  byId("exit-clean").hidden = !clean;
  byId(clean ? "exit-clean" : "clean").focus({ preventScroll: true });
  window.scrollTo(0, clean ? 0 : scrollPosition);
}

byId("previous").addEventListener("click", () => move(-1));
byId("next").addEventListener("click", () => move(1));
byId("category").addEventListener("change", event => {
  collection = event.target.value;
  filtered = collection === "all" ? DONOR_CARDS : DONOR_CARDS.filter(item => item.category === collection);
  selectCard(filtered.includes(card) ? card : filtered[0]);
});
byId("buildings").addEventListener("change", event => selectCard(filtered.find(item => item.id === event.target.value)));
byId("language").addEventListener("click", () => { lang = 1 - lang; updateAddress(); paint(); });
for (const field of ["ratio", "side"]) {
  const buttons = document.querySelectorAll("button[data-" + field + "]");
  for (const button of buttons) {
    button.addEventListener("click", () => {
      byId("frame").dataset[field] = button.dataset[field];
      for (const peer of buttons) peer.setAttribute("aria-pressed", String(peer === button));
    });
  }
}
byId("clean").addEventListener("click", () => setClean(true));
byId("exit-clean").addEventListener("click", () => setClean(false));
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target.matches("input, select, textarea")) return;
  switch (event.key.toLowerCase()) {
    case "arrowright": move(1); break;
    case "arrowleft": move(-1); break;
    case "f": if (!event.repeat) setClean(!clean); break;
    case "escape": if (!clean) return; setClean(false); break;
    default: return;
  }
  event.preventDefault();
});

paint();
fetch("./assets/polyu-campus.json").then(response => {
  if (!response.ok) throw new Error("Campus plan unavailable");
  return response.json();
}).then(model => {
  campus = model;
  if (!byId("map").hidden) { drawPlan(); showSources(); }
}).catch(() => { /* Card text, screenshots and monograms remain available offline. */ });
