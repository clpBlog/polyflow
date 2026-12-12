import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ApiError, readJson, sendJson } from "./http.mjs";
import { serializeWrite, writePrivateJson } from "./private-json.mjs";
import { materialCacheHash, readMaterialLearning } from "./material-learning.mjs";
import { resolveStudyCourse } from "../web/src/studyLinks.js";

const types = new Set(["goal", "preference", "note"]);
const list = x => Array.isArray(x) ? x : [];
const label = x => typeof x === "string" ? x.trim().slice(0, 320) : "";
const invalid = () => new ApiError(400, "INVALID_STUDY_MEMORY", "请检查学习记忆的内容、课程和分享选项。");

function validate(input) {
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0 || input.revision >= Number.MAX_SAFE_INTEGER ||
      typeof input.shareLearning !== "boolean" || !Array.isArray(input.items) || input.items.length > 100) throw invalid();
  const seen = new Set();
  const items = input.items.map(row => {
    if (typeof row?.id !== "string" || !/^[\w-]{1,80}$/.test(row.id) || seen.has(row.id) ||
        !types.has(row.kind) || typeof row.text !== "string" || !row.text.trim() || row.text.length > 500 ||
        typeof row.courseId !== "string" || row.courseId.length > 500 || /[\u0000-\u001f\u007f]/.test(row.courseId) ||
        typeof row.share !== "boolean") throw invalid();
    seen.add(row.id);
    return { id: row.id, kind: row.kind, text: row.text.trim(), courseId: row.courseId.trim(), share: row.share };
  });
  return { revision: input.revision, items, shareLearning: input.shareLearning };
}

// The private server has one owner. Desktop can switch Canvas identities.
// Keep an offline, disconnected desktop separate from every signed-in account.
export function studyMemoryStore(directory, desktop, canvas) {
  const space = desktop ? materialCacheHash("study-memory", canvas?.materialScope || "offline") : "";
  const file = join(directory, space ? "study-memory-" + space + ".json" : "study-memory.json");
  async function read() {
    try {
      return validate(JSON.parse(await readFile(file, "utf8")));
    } catch (error) {
      if (error.code === "ENOENT") return { revision: 0, items: [], shareLearning: false };
      throw error;
    }
  }
  async function save(input) {
    const next = validate(input);
    return serializeWrite(file, async () => {
      const current = await read();
      if ((space && space !== input.space) || current.revision !== next.revision) {
        throw new ApiError(409, "STUDY_MEMORY_CHANGED", "学习记忆或当前账号已更新，请重新载入。");
      }
      next.revision++;
      await writePrivateJson(file, next);
      return next;
    });
  }
  return { read, save, space };
}

async function learningSummary(directory, desktop, canvas, language) {
  if (desktop && !canvas?.materialScope) return [];
  const materials = list(canvas?.materials);
  const courseOf = resolveStudyCourse(list(canvas?.courses));
  const byId = new Map(materials.filter(m => m?.id).map(m => [m.id, m]));
  const rows = await readMaterialLearning({ directory, materials, materialScope: desktop ? canvas.materialScope : "", language });
  return [...rows.values()].map(row => {
    const m = byId.get(row.id);
    return { id: row.id, title: label(m.title), course: label(m.course), courseId: courseOf(m),
      wrong: row.wrong, answered: row.answered, total: row.total, hasNote: !!row.note,
      updatedAt: [row.updatedAt, row.noteUpdatedAt].sort().at(-1), language: row.language };
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function handleStudyMemory(req, res, path, { directory, desktop, privateMode, readSnapshot }) {
  const localRead = !privateMode && path === "/api/copilot/memory/read" && req.method === "POST";
  const write = req.method === "PUT";
  if (!localRead && (path !== "/api/copilot/memory" || (!write && req.method !== "GET"))) {
    throw new ApiError(405, "METHOD_NOT_ALLOWED", "不支持当前学习记忆操作。");
  }
  let canvas, language = new URL(req.url, "http://localhost").searchParams.get("lang");
  if (privateMode) canvas = await readSnapshot("canvas");
  else if (localRead) {
    const input = await readJson(req, 4 * 1024 * 1024);
    if (!Array.isArray(input?.materials) || input.materials.length > 2000) throw invalid();
    language = input.language;
    // Local reader resolves only by id. Do not accept file paths, account
    // identifiers or live-source fields from a browser.
    canvas = { materials: input.materials.map(m => ({
      id: label(m?.id), title: label(m?.title), course: label(m?.course), courseId: label(m?.courseId)
    })) };
  }
  const store = studyMemoryStore(directory, desktop, canvas);
  const state = write ? await store.save(await readJson(req, 512 * 1024)) : await store.read();
  if (store.space) state.space = store.space;
  if (!write) state.learning = await learningSummary(directory, desktop, canvas, language);
  sendJson(res, 200, state);
}
