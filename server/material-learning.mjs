import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ApiError } from "./http.mjs";
import { serializeWrite, writePrivateJson } from "./private-json.mjs";

export function materialCacheHash(id, source = "") {
  return createHash("sha256").update(`${id}\n${source}`).digest("hex");
}

export function materialKey(id, materialScope = "") {
  return materialScope ? materialCacheHash(materialScope, id) : id;
}

// A quiz is study data, not part of the evictable file cache. Persist the
// questions with the answers, separately for each material, account and language.
function quizFilename(record, scope) {
  const key = materialKey(record.id, scope);
  return materialCacheHash(key, record.live ? record.source : "") + ".json";
}

async function readMap(path) {
  try {
    const data = JSON.parse(await readFile(path, "utf8"));
    if (!data || Array.isArray(data) || typeof data !== "object") throw new Error("Invalid material data");
    return data;
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

function newQuiz(quiz) {
  return { quiz, quizRevision: randomUUID(), quizAnswers: {}, quizUpdatedAt: "" };
}

function conflict() {
  return new ApiError(409, "MATERIAL_QUIZ_CHANGED", "自测题或进度已更新，请重新载入。");
}

export function materialQuizStore(directory, record, language) {
  const file = join(directory, "material-learning", quizFilename(record, record.cacheScope));
  const lang = language === "en" ? "en" : "zh";

  async function read(cached) {
    const existing = (await readMap(file))[lang];
    if (existing) return existing;
    // Older versions stored generated questions in the material cache.
    const legacy = cached?.quizzes ? cached.quizzes[lang] : cached?.quiz;
    if (!Array.isArray(legacy) || !legacy.length) return null;
    return serializeWrite(file, async () => {
      const map = await readMap(file);
      if (!map[lang]) {
        map[lang] = newQuiz(legacy);
        await writePrivateJson(file, map);
      }
      return map[lang];
    });
  }

  function change(revision, edit) {
    return serializeWrite(file, async () => {
      const map = await readMap(file);
      if ((map[lang]?.quizRevision || "") !== revision) throw conflict();
      map[lang] = edit(map[lang]);
      await writePrivateJson(file, map);
      return map[lang];
    });
  }

  function answer({ quizRevision, questionIndex, optionIndex }, clear = false) {
    if (!quizRevision || typeof quizRevision !== "string") throw conflict();
    return change(quizRevision, current => {
      if (clear) return newQuiz(current.quiz);
      if (!Number.isInteger(questionIndex) || questionIndex < 0 || questionIndex >= current.quiz.length ||
          !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= current.quiz[questionIndex].options.length) {
        throw new ApiError(400, "INVALID_QUIZ_ANSWER", "自测题号或选项无效。");
      }
      return { ...current, quizRevision: randomUUID(), quizUpdatedAt: new Date().toISOString(),
        quizAnswers: { ...current.quizAnswers, [questionIndex]: optionIndex } };
    });
  }

  return { read, answer, replace: (quiz, revision) => change(revision, () => newQuiz(quiz)) };
}

// The caller supplies only the active workspace's authorized materials. Do not
// scan unrelated accounts or send raw answer keys and explanations to the model.
export async function readMaterialLearning({ directory, materials, materialScope = "", language = "zh" }) {
  const folder = join(directory, "material-learning");
  const [notes, files] = await Promise.all([
    readMap(join(directory, "material-notes.json")),
    readdir(folder).catch(error => { if (error.code !== "ENOENT") throw error; return []; })
  ]);
  const available = new Set(files);
  const result = new Map();
  const lang = language === "en" ? "en" : "zh";
  for (const m of materials) {
    if (!m?.id || typeof m.id !== "string") continue;
    const noteKey = materialKey(m.id, materialScope);
    const note = Object.hasOwn(notes, noteKey) ? notes[noteKey] : null;
    const file = quizFilename(m, materialScope);
    const map = available.has(file) ? await readMap(join(folder, file)) : {};
    const quiz = [map[lang], map[lang === "en" ? "zh" : "en"]].find(row => row?.quizUpdatedAt);
    if (!note?.text && !quiz) continue;
    const answers = Object.entries(quiz?.quizAnswers || {});
    const wrongQuestions = answers.filter(([index, choice]) => quiz.quiz[index].answerIndex !== choice)
      .map(([index]) => quiz.quiz[index].question);
    result.set(m.id, {
      id: m.id, total: quiz?.quiz.length || 0, answered: answers.length, wrong: wrongQuestions.length,
      wrongQuestions, updatedAt: quiz?.quizUpdatedAt || "", note: note?.text || "", noteUpdatedAt: note?.updatedAt || "",
      language: quiz ? (quiz === map.zh ? "zh" : "en") : lang
    });
  }
  return result;
}
