import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ApiError, readJson, sendJson } from "./http.mjs";
import { serializeWrite, writePrivateJson } from "./private-json.mjs";

const scales = new Set(["polyu43", "std40"]);
const validTargets = new Set(["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D"]);

function invalid(message = "成绩算分数据格式无效。") {
  throw new ApiError(400, "INVALID_GRADEBOOK", message);
}

function cleanText(value, max, allowEmpty = true) {
  if (typeof value !== "string") invalid();
  const trimmed = value.trim();
  if ((!allowEmpty && !trimmed) || [...trimmed].length > max) invalid();
  return trimmed;
}

function cleanNumber(value, min, max, allowNull = false) {
  if (allowNull && (value === null || value === "" || value === undefined)) return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) invalid();
  return Math.round(num * 1000) / 1000;
}

function validateItem(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalid();
  const id = cleanText(raw.id, 120, false);
  const title = cleanText(raw.title, 200, false);
  const weight = cleanNumber(raw.weight ?? 0, 0, 100, false);
  const score = cleanNumber(raw.score, 0, 10000, true);
  const maxScore = cleanNumber(raw.maxScore ?? 100, 0.01, 10000, false);
  if (score !== null && score > maxScore * 1.5) invalid("单项得分超出合理满分范围。");
  return { id, title, weight, score, maxScore };
}

function validateCoursePlan(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalid();
  const courseKey = cleanText(raw.courseKey, 160, false);
  const name = cleanText(raw.name, 200, false);
  const code = cleanText(raw.code || "", 60, true);
  const credits = cleanNumber(raw.credits ?? 3, 0, 20, false);
  const includeGpa = raw.includeGpa !== false;
  const targetGrade = validTargets.has(raw.targetGrade) ? raw.targetGrade : "A";
  if (!Array.isArray(raw.items) || raw.items.length > 60) invalid("每门课最多添加 60 个评分项。");
  const seen = new Set();
  const items = raw.items.map(item => {
    const clean = validateItem(item);
    if (seen.has(clean.id)) invalid("评分项编号重复。");
    seen.add(clean.id);
    return clean;
  });
  return { courseKey, name, code, credits, includeGpa, targetGrade, items };
}

function validatePayload(body, requireRevision = false) {
  if (!body || typeof body !== "object" || Array.isArray(body)) invalid();
  if (requireRevision && (!Number.isSafeInteger(body.revision) || body.revision < 0)) {
    invalid("保存算分表时需要提供当前版本号。");
  }
  const scale = scales.has(body.scale) ? body.scale : "polyu43";
  if (!Array.isArray(body.courses) || body.courses.length > 80) invalid();
  const keys = new Set();
  const courses = body.courses.map(course => {
    const clean = validateCoursePlan(course);
    if (keys.has(clean.courseKey)) invalid("课程算分项重复。");
    keys.add(clean.courseKey);
    return clean;
  });
  return { scale, courses };
}

export function createGradebook({ directory }) {
  const file = join(directory, "gradebook.json");

  async function readState() {
    let raw;
    try {
      raw = await readFile(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return { revision: 0, scale: "polyu43", courses: [] };
      throw error;
    }
    const parsed = JSON.parse(raw);
    if (!Number.isSafeInteger(parsed?.revision) || parsed.revision < 1) {
      throw new Error("Invalid stored gradebook revision");
    }
    const clean = validatePayload(parsed, false);
    return { revision: parsed.revision, ...clean, updatedAt: parsed.updatedAt || null };
  }

  async function saveState(input) {
    const clean = validatePayload(input, true);
    return serializeWrite(file, async () => {
      const current = await readState();
      if (input.revision !== current.revision) {
        throw new ApiError(409, "GRADEBOOK_CONFLICT", "另一台设备刚刚更新了成绩算分表，已载入最新数据。");
      }
      const next = {
        revision: current.revision + 1,
        scale: clean.scale,
        courses: clean.courses,
        updatedAt: new Date().toISOString()
      };
      await writePrivateJson(file, next);
      return next;
    });
  }

  async function handle(req, res, path) {
    if (path !== "/api/gradebook") return false;
    if (req.method === "GET") {
      sendJson(res, 200, await readState());
      return true;
    }
    if (req.method === "PUT") {
      const body = await readJson(req, 2 * 1024 * 1024);
      sendJson(res, 200, await saveState(body));
      return true;
    }
    throw new ApiError(405, "METHOD_NOT_ALLOWED", "不支持此成绩算分操作。");
  }

  return { handle, readState };
}
