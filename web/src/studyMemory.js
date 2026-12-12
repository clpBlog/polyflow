import { reactive, watch } from "vue";
import { state, privateServer } from "./store.js";
import { api } from "./utils.js";

const endpoint = "./api/copilot/memory";
const empty = () => ({ revision: -1, space: "", items: [], shareLearning: false, learning: [], busy: false, error: "" });
export const studyMemory = reactive(empty());

let account = 0, loading;
// Discard even a successful response if the Canvas connection changed in flight.
watch([
  () => state.integration.canvas.connectionId, () => state.integration.canvas.account?.id,
  () => state.integration.canvas.source, () => state.integration.canvas.configured,
  () => state.integration.canvas.baseUrl
], () => {
  account++;
  loading = null;
  Object.assign(studyMemory, empty());
}, { flush: "sync" });

async function request(path, options) {
  const current = account;
  const writing = options?.method === "PUT";
  studyMemory.busy = true;
  try {
    const data = await api(path, options);
    if (current !== account) return false;
    const space = typeof data?.space === "string" ? data.space : writing ? studyMemory.space : "";
    const changed = space !== studyMemory.space;
    if (changed && studyMemory.revision >= 0) {
      Object.assign(studyMemory, empty(), { busy: true });
      if (writing) {
        studyMemory.error = "conflict";
        return false;
      }
    }
    if (!Number.isSafeInteger(data?.revision) || data.revision < 0 || data.revision < studyMemory.revision ||
        !Array.isArray(data.items) || typeof data.shareLearning !== "boolean" || (!writing && !Array.isArray(data.learning))) {
      throw new Error("INVALID_STUDY_MEMORY");
    }
    Object.assign(studyMemory, { revision: data.revision, space, items: data.items, shareLearning: data.shareLearning, error: "" });
    if (!writing) studyMemory.learning = data.learning;
    return true;
  } catch (error) {
    if (current !== account) return false;
    studyMemory.error = error.status === 409 ? "conflict" : writing ? "save" : "load";
    return false;
  } finally {
    if (current === account) studyMemory.busy = false;
  }
}

export function loadStudyMemory() {
  if (loading) return loading;
  if (studyMemory.busy) return Promise.resolve(false);
  // Private workspaces resolve the active Canvas snapshot on the server.
  const language = state.preferences.language === "en" ? "en" : "zh";
  const read = privateServer ? request(endpoint + (language === "en" ? "?lang=en" : "")) : request(endpoint + "/read", {
    method: "POST",
    body: { language, materials: state.materials.slice(0, 2000).map(({ id, course, courseId, title }) => ({ id, course, courseId, title })) }
  });
  const current = account;
  loading = read.finally(() => { if (current === account) loading = null; });
  return loading;
}

// A failed write must leave the last confirmed values and sharing permissions intact.
export async function saveStudyMemory({ items = studyMemory.items, shareLearning = studyMemory.shareLearning }) {
  if (studyMemory.busy || studyMemory.revision < 0 || studyMemory.error === "conflict") return false;
  return request(endpoint, {
    method: "PUT",
    body: {
      revision: studyMemory.revision, ...(studyMemory.space ? { space: studyMemory.space } : {}), shareLearning,
      items: items.map(({ id, kind, text, courseId, share }) => ({ id, kind, text, courseId, share }))
    }
  });
}
