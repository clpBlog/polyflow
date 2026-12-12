import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ApiError, readJson, sendJson } from "./http.mjs";
import { validScheduleDate } from "./personal-schedule.mjs";
import { serializeWrite, writePrivateJson } from "./private-json.mjs";

const route = "/api/campus/checkins";
const limit = 200;
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const hongKongDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Hong_Kong" });
const signatures = {
  "image/jpeg": Buffer.from("ffd8ff", "hex"),
  "image/png": Buffer.from("89504e470d0a1a0a", "hex"),
  "image/webp": Buffer.from("RIFF")
};

function validId(value) {
  if (typeof value !== "string" || !uuidPattern.test(value)) {
    throw new ApiError(400, "INVALID_ID", "打卡编号无效。");
  }
  return value.toLowerCase();
}

function checkinText(value, max, required = false) {
  if (typeof value === "string") {
    const text = value.trim();
    // A Unicode code point occupies at most two UTF-16 code units.
    if ((!required || text.length > 0) && text.length <= 2 * max && [...text].length <= max) return text;
  }
  throw new ApiError(400, "INVALID_CHECKIN", "打卡文字的类型或长度无效。");
}

function coordinate(value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new ApiError(400, "INVALID_COORDINATES", "打卡坐标无效或超出校园范围。");
  }
  return value;
}

function fields(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "INVALID_CHECKIN", "打卡格式无效。");
  }
  const { buildingId = "", caption = "", mood = "", takenAt = hongKongDate.format(new Date()) } = body;
  if (typeof buildingId !== "string" || !/^[A-Za-z0-9_-]{0,80}$/.test(buildingId)) {
    throw new ApiError(400, "INVALID_CHECKIN", "楼宇编号无效。");
  }
  if (!validScheduleDate(takenAt)) throw new ApiError(400, "INVALID_CHECKIN", "请输入有效的拍摄日期。");
  return {
    buildingId, placeName: checkinText(body.placeName, 80, true),
    x: coordinate(body.x, -900, 900), y: coordinate(body.y, -20, 260), z: coordinate(body.z, -900, 900),
    caption: checkinText(caption, 280), mood: checkinText(mood, 24), takenAt
  };
}

function decodeImage(dataUrl) {
  const invalid = () => new ApiError(400, "INVALID_IMAGE", "请上传有效的 JPG、PNG 或 WebP 照片。");
  if (typeof dataUrl !== "string") throw invalid();
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw invalid();
  const [, mime, encoded] = match;
  if (encoded.length % 4 === 1 || (encoded.endsWith("=") && encoded.length % 4 !== 0)) throw invalid();
  const bytes = Buffer.from(encoded, "base64");
  const signature = signatures[mime];
  if (bytes.length < 32 || bytes.length > 2_500_000 || !bytes.subarray(0, signature.length).equals(signature) ||
      (mime === "image/webp" && bytes.toString("latin1", 8, 12) !== "WEBP")) throw invalid();
  return { mime, bytes };
}

function newestFirst(a, b) {
  return b.createdAt.localeCompare(a.createdAt);
}

function publicCheckin(record) {
  return { ...record, photoUrl: `.${route}/photo?id=${record.id}` };
}

async function records(file) {
  try {
    const { checkins } = JSON.parse(await readFile(file, "utf8"));
    if (!Array.isArray(checkins)) throw new Error("Invalid campus check-in list");
    return checkins;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export function createCampusCheckins({ directory }) {
  const file = join(directory, "campus-checkins.json");
  const photos = join(directory, "campus-checkins");
  const imagePath = id => join(photos, validId(id));

  async function add(draft, { mime, bytes }) {
    return serializeWrite(file, async () => {
      const existing = await records(file);
      const record = { id: randomUUID(), ...draft, createdAt: new Date().toISOString(), mime };
      const all = [record, ...existing].sort(newestFirst);
      const destination = imagePath(record.id);
      const temporary = destination + ".tmp";
      await mkdir(photos, { recursive: true, mode: 0o700 });
      await chmod(photos, 0o700);
      try {
        await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
        await rename(temporary, destination);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
      try {
        await writePrivateJson(file, { checkins: all.slice(0, limit) });
      } catch (error) {
        await rm(destination, { force: true });
        throw error;
      }
      for (const removed of all.slice(limit)) await rm(imagePath(removed.id), { force: true });
      return publicCheckin(record);
    });
  }

  async function sendPhoto(res, id) {
    const missing = () => new ApiError(404, "PHOTO_NOT_FOUND", "找不到这张打卡照片。");
    const record = (await records(file)).find(item => item.id === id);
    if (!record) throw missing();
    let bytes;
    try {
      bytes = await readFile(imagePath(id));
    } catch (error) {
      if (error.code === "ENOENT") throw missing();
      throw error;
    }
    res.writeHead(200, {
      "Content-Type": record.mime,
      "Content-Length": bytes.length,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'"
    });
    res.end(bytes);
  }

  async function handle(req, res, path) {
    const url = new URL(req.url, "http://localhost");
    path ??= url.pathname;
    if (path === route + "/photo" && req.method === "GET") {
      await sendPhoto(res, validId(url.searchParams.get("id")));
    } else if (path === route && req.method === "GET") {
      sendJson(res, 200, { checkins: (await records(file)).sort(newestFirst).map(publicCheckin) });
    } else if (path === route && req.method === "POST") {
      const body = await readJson(req, 4 * 1024 * 1024);
      const checkin = await add(fields(body), decodeImage(body.imageDataUrl));
      sendJson(res, 201, { ok: true, checkin });
    } else if (path === route && req.method === "DELETE") {
      const id = validId(url.searchParams.get("id") ?? (await readJson(req))?.id);
      await serializeWrite(file, async () => {
        const existing = await records(file);
        const kept = existing.filter(record => record.id !== id);
        if (kept.length !== existing.length) await writePrivateJson(file, { checkins: kept });
        await rm(imagePath(id), { force: true });
      });
      sendJson(res, 200, { ok: true, id });
    } else if (path === route || path === route + "/photo") {
      throw new ApiError(405, "METHOD_NOT_ALLOWED", "不支持这个打卡操作。");
    } else {
      throw new ApiError(404, "NOT_FOUND", "打卡地址不存在。");
    }
  }

  return { handle };
}
