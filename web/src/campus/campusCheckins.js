import { computed, ref } from "vue";
import { api, dayKey, readStorage, writeStorage } from "../utils.js";

export const CHECKIN_MOODS = [
  { id: "scenery", icon: "🌸", zh: "校园风景", en: "Campus view" },
  { id: "study", icon: "📚", zh: "自习日常", en: "Study life" },
  { id: "memory", icon: "🎓", zh: "青春留念", en: "Milestone" },
  { id: "corner", icon: "☕", zh: "宝藏角落", en: "Hidden gem" }
];

export const SAMPLE_CHECKINS = [
  {
    id: "sample-lks-tower",
    sample: true,
    buildingId: "M",
    placeName: "李嘉诚楼",
    x: 26.7,
    y: 44,
    z: 37.1,
    mood: "scenery",
    takenAt: "2026-12-12",
    caption: "从草坪望过去，圆弧形的玻璃塔冠就是认路的好标记。",
    photoUrl: "./assets/checkins/lks-tower.jpg"
  },
  {
    id: "sample-jcit-tower",
    sample: true,
    buildingId: "V",
    placeName: "赛马会创新楼",
    x: -14.1,
    y: 42,
    z: -92.4,
    mood: "corner",
    takenAt: "2026-12-12",
    caption: "绕着创新楼走一圈，看看白色百叶在转角处如何弯折。",
    photoUrl: "./assets/checkins/jcit-tower.jpg"
  },
  {
    id: "sample-library-plaza",
    sample: true,
    buildingId: "L",
    placeName: "包玉刚图书馆",
    x: 53.9,
    y: 16,
    z: 106.3,
    mood: "study",
    takenAt: "2026-12-12",
    caption: "从大学广场出发，沿着红砖路找一找图书馆的入口。",
    photoUrl: "./assets/checkins/library-plaza.jpg"
  },
  {
    id: "sample-university-lawn",
    sample: true,
    buildingId: "EF",
    placeName: "大学广场草坪",
    x: 6.5,
    y: 11,
    z: 122.0,
    mood: "memory",
    takenAt: "2026-12-12",
    caption: "在草坪边停一会儿，切换四季，看看树影和草色的变化。",
    photoUrl: "./assets/checkins/university-lawn.jpg"
  }
];

const dismissedKey = "polyflow.dismissedSampleCheckins";
const dismissedSamples = ref(readStorage(dismissedKey, []));

const showOnHomeKey = "polyflow.showCheckinsOnHome";
const showInCampusKey = "polyflow.showCheckinsInCampus";
const hiddenHomeKey = "polyflow.hiddenHomeCheckins";
export const showCheckinsOnHome = ref(readStorage(showOnHomeKey, false) === true);
export const showCheckinsInCampus = ref(readStorage(showInCampusKey, true) !== false);
const hiddenFromHome = ref((() => {
  const saved = readStorage(hiddenHomeKey, []);
  return Array.isArray(saved) ? saved : [];
})());

export function setShowCheckinsOnHome(value) {
  const next = Boolean(value);
  showCheckinsOnHome.value = next;
  writeStorage(showOnHomeKey, next);
}

export function toggleShowCheckinsOnHome() {
  setShowCheckinsOnHome(!showCheckinsOnHome.value);
}

export function setShowCheckinsInCampus(visible) {
  showCheckinsInCampus.value = Boolean(visible);
  writeStorage(showInCampusKey, showCheckinsInCampus.value);
}

export function isCheckinOnHome(id) {
  return !hiddenFromHome.value.includes(id);
}

/** Group check-ins belonging to the same campus spot or building into a card-draw stack. */
export function sameCheckinSpot(a, b) {
  if (!a || !b) return false;
  const dist = Math.hypot((Number(a.x) || 0) - (Number(b.x) || 0), (Number(a.z) || 0) - (Number(b.z) || 0));
  if (dist <= 14) return true;
  const na = String(a.placeName || "").trim().toLowerCase(), nb = String(b.placeName || "").trim().toLowerCase();
  if (na && na === nb && dist <= 42) return true;
  if (a.buildingId && a.buildingId === b.buildingId && dist <= 28) return true;
  return false;
}

export function groupCheckinSpots(items = []) {
  const groups = [];
  for (const item of items) {
    if (!item) continue;
    const hit = groups.find((g) => sameCheckinSpot(g.lead, item));
    if (hit) {
      hit.items.push(item);
    } else {
      groups.push({
        id: item.id,
        lead: item,
        items: [item],
        x: Number(item.x) || 0,
        y: Number(item.y) || 1.5,
        z: Number(item.z) || 0,
        placeName: item.placeName || "",
        buildingId: item.buildingId || ""
      });
    }
  }
  return groups;
}

export function setCheckinOnHome(id, visible) {
  if (!id) return;
  const set = new Set(hiddenFromHome.value);
  if (visible) set.delete(id);
  else set.add(id);
  hiddenFromHome.value = [...set];
  writeStorage(hiddenHomeKey, hiddenFromHome.value);
}

export const campusCheckins = ref([]);
export const allCampusCheckins = computed(() => {
  const hidden = new Set(Array.isArray(dismissedSamples.value) ? dismissedSamples.value : []);
  return [
    ...campusCheckins.value,
    ...SAMPLE_CHECKINS.filter((item) => !hidden.has(item.id))
  ];
});
export const homeCampusCheckins = computed(() => {
  if (!showCheckinsOnHome.value) return [];
  const hidden = new Set(hiddenFromHome.value);
  return allCampusCheckins.value.filter((item) => !hidden.has(item.id));
});
export const checkinBusy = ref(false);

const endpoint = "./api/campus/checkins";
const localKey = "polyflow.campusCheckins.local";
const maxImageBytes = 2_500_000;
const invalidImage = "请上传有效的 JPG、PNG 或 WebP 照片。";
let pending = Promise.resolve();
let pendingCount = 0;

// Keep a slow list request from overwriting a subsequent upload or deletion.
function runInOrder(operation) {
  pendingCount++;
  checkinBusy.value = true;
  const result = pending.then(operation);
  pending = result.catch(() => {});
  return result.finally(() => { checkinBusy.value = --pendingCount > 0; });
}

function localCheckins() {
  const rows = readStorage(localKey, []);
  return Array.isArray(rows) ? rows.slice(0, 12) : [];
}

function saveLocal(rows) {
  try {
    localStorage.setItem(localKey, JSON.stringify(rows));
  } catch {
    throw new Error("无法保存打卡，请检查浏览器的存储权限和剩余空间。");
  }
}

// Static hosts can serve the HTML app shell for GET and reject POST/DELETE.
async function request(path, options = {}) {
  try {
    const { data, headers } = await api(path, { ...options, withHeaders: true });
    return headers.get("content-type")?.includes("text/html") ? undefined : data;
  } catch (error) {
    const missingEndpoint = error.status === 405 || error.status === 501 ||
      (error.status === 404 && (!error.code || error.code === "NOT_FOUND"));
    const unreachable = ["PROXY_UNREACHABLE", "DESKTOP_UNREACHABLE"].includes(error.code);
    if (missingEndpoint || unreachable || (!options.method && error.status >= 500)) return undefined;
    throw error;
  }
}

export function loadCampusCheckins() {
  return runInOrder(async () => {
    const data = await request(endpoint);
    const rows = data === undefined ? localCheckins() : data?.checkins;
    if (!Array.isArray(rows)) throw new Error("服务器没有返回打卡列表。");
    campusCheckins.value = rows;
    return rows;
  });
}

export async function compressImageFile(file, { maxEdge = 1280, quality = 0.84 } = {}) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file?.type) || !file.size) throw new Error(invalidImage);
  if (file.size > 25 * 1024 * 1024) throw new Error("原图不能超过 25 MB。");
  if (!Number.isFinite(maxEdge) || maxEdge < 1 || !Number.isFinite(quality) || quality < 0 || quality > 1) {
    throw new Error("请检查照片的缩放尺寸和压缩质量。");
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error(invalidImage));
      image.src = url;
    });
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error(invalidImage);
    const scale = Math.min(1, Math.floor(maxEdge) / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("浏览器无法处理这张照片。");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const photo = canvas.toDataURL("image/jpeg", quality);
    if (!photo.startsWith("data:image/jpeg;base64,")) throw new Error("浏览器无法导出 JPG 照片。");
    return photo;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function photoMime(dataUrl) {
  const maxLength = Math.ceil(maxImageBytes / 3) * 4 + "data:image/jpeg;base64,".length;
  if (typeof dataUrl !== "string" || dataUrl.length > maxLength) throw new Error(invalidImage);
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw new Error(invalidImage);
  let bytes;
  try { bytes = atob(match[2]); } catch { throw new Error(invalidImage); }
  if (bytes.length < 32 || bytes.length > maxImageBytes) throw new Error(invalidImage);
  const mime = match[1];
  if (mime === "image/jpeg" && bytes.startsWith("\xff\xd8\xff")) return mime;
  if (mime === "image/png" && bytes.startsWith("\x89PNG\r\n\x1a\n")) return mime;
  if (mime === "image/webp" && bytes.startsWith("RIFF") && bytes.slice(8, 12) === "WEBP") return mime;
  throw new Error(invalidImage);
}

function textField(value, limit, label) {
  if (typeof value !== "string" || [...value.trim()].length > limit) throw new Error(`请检查${label}（最多 ${limit} 字）。`);
  return value.trim();
}

function localId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // randomUUID requires HTTPS, but getRandomValues also works on a static HTTP host.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function submitCampusCheckin({ buildingId = "", placeName, x, y, z, caption = "", mood = "", takenAt = dayKey(), file, imageDataUrl }) {
  return runInOrder(async () => {
    const name = textField(placeName, 80, "地点名称");
    if (!name) throw new Error("请填写地点名称。");
    if (typeof buildingId !== "string" || !/^[A-Za-z0-9_-]{0,80}$/.test(buildingId)) throw new Error("楼宇编号无效。");
    if (![x, y, z].every(Number.isFinite) || Math.abs(x) > 900 || Math.abs(z) > 900 || y < -20 || y > 260) {
      throw new Error("打卡位置超出校园范围。");
    }
    if (typeof takenAt !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(takenAt) ||
        !Number.isFinite(Date.parse(takenAt)) || new Date(takenAt).toISOString().slice(0, 10) !== takenAt) {
      throw new Error("请填写有效的拍摄日期。");
    }
    const fields = { buildingId, placeName: name, x, y, z, caption: textField(caption, 280, "说明"),
      mood: textField(mood, 24, "心情"), takenAt };
    const photo = file ? await compressImageFile(file) : imageDataUrl;
    const mime = photoMime(photo);
    const data = await request(endpoint, { method: "POST", body: { ...fields, imageDataUrl: photo } });
    if (data === undefined) {
      const checkin = { ...fields, id: localId(), createdAt: new Date().toISOString(), mime, photoUrl: photo };
      const rows = [checkin, ...localCheckins()].slice(0, 12);
      saveLocal(rows);
      campusCheckins.value = rows;
      return checkin;
    }
    if (!data?.checkin?.id) throw new Error("服务器没有返回已保存的打卡。");
    campusCheckins.value = [data.checkin, ...campusCheckins.value].slice(0, 200);
    return data.checkin;
  });
}

export function removeCampusCheckin(id) {
  if (typeof id === "string" && id.startsWith("sample-")) {
    const cur = Array.isArray(dismissedSamples.value) ? dismissedSamples.value : [];
    if (!cur.includes(id)) {
      dismissedSamples.value = [...cur, id];
      writeStorage(dismissedKey, dismissedSamples.value);
    }
    return Promise.resolve();
  }
  return runInOrder(async () => {
    const data = await request(`${endpoint}?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (data !== undefined && (!data?.ok || data.id !== id)) throw new Error("未能删除打卡，请重试。");
    const local = localCheckins();
    if (local.some(row => row.id === id)) {
      saveLocal(local.filter(row => row.id !== id));
    } else if (data === undefined) {
      throw new Error("暂时连不上服务器，未能删除这条打卡。");
    }
    campusCheckins.value = campusCheckins.value.filter(row => row.id !== id);
  });
}
