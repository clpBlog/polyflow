import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { serializeWrite, writePrivateJson } from "../server/private-json.mjs";
import { ApiError } from "../server/http.mjs";

const unavailable = "无法读取保存的账号密码。可手动输入并登录，或点「忘记账号密码」。";
const invalid = "登录时修改了学校账号或密码，本次没有保存。";
function pair(value) {
  const { netid, password } = value || {};
  if (typeof netid !== "string" || !netid.trim() || netid.length > 160 ||
      typeof password !== "string" || !password || password.length > 1024) throw new Error("Invalid sign-in");
  return { netid: netid.trim(), password };
}

// Main process only. The workspace can query the storage mode or forget
// a record, but only the isolated login card can use a saved password.
export function canvasMemory(directory, storage) {
  const path = join(directory, "polyu-signin.json");
  let error = "", generation = 0;
  async function withStorage(action) {
    // A locked credential store can leave an OS prompt pending. Don't
    // hold the sign-in card or the course sync indefinitely.
    let timer;
    try {
      return await Promise.race([
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Storage timeout")), 15_000); }),
        (async () => {
          if (!await storage.isAsyncEncryptionAvailable() ||
              (process.platform === "linux" && storage.getSelectedStorageBackend?.() === "basic_text")) {
            throw new Error("Encryption unavailable");
          }
          return action();
        })()
      ]);
    } finally { clearTimeout(timer); }
  }
  async function read() {
    let raw;
    try { raw = await readFile(path, "utf8"); }
    catch (e) { if (e.code === "ENOENT") return null; throw e; }
    const record = JSON.parse(raw);
    if (record?.mode === "plaintext") return { mode: "plaintext", ...pair(record) };
    // Releases through 1.0.7 stored only the encrypted field.
    if (typeof record?.encrypted === "string" && record.encrypted) {
      return { mode: "encrypted", encrypted: record.encrypted };
    }
    throw new Error("Invalid sign-in record");
  }
  async function forget() {
    generation++;
    try {
      await serializeWrite(path, () => rm(path, { force: true }));
      error = "";
    } catch {
      error = "未能删除已保存的账号密码，请检查本机文件权限后重试。";
      throw new ApiError(503, "KEYSTORE", error);
    }
  }
  return {
    forget,
    async status() {
      try {
        const record = await read();
        return { credentialsSaved: !!record, credentialsMode: record?.mode || "", credentialsError: error };
      } catch {
        return { credentialsSaved: true, credentialsMode: "", credentialsError: error || unavailable };
      }
    },
    async recall() {
      const id = generation;
      try {
        const record = await read();
        if (!record) return null;
        let value = record;
        if (record.mode === "encrypted") {
          const { result } = await withStorage(() => storage.decryptStringAsync(Buffer.from(record.encrypted, "base64")));
          value = { ...pair(JSON.parse(result)), mode: "encrypted" };
        }
        if (id !== generation) return null;
        error = "";
        return value;
      } catch {
        error = unavailable;
        throw new ApiError(503, "KEYSTORE", error);
      }
    },
    async prepare(value, mode = "encrypted") {
      const id = generation;
      const fields = pair(value);
      if (mode === "plaintext") return { id, record: { mode, ...fields } };
      if (mode !== "encrypted") throw new Error("Invalid storage mode");
      try {
        const encrypted = await withStorage(() => storage.encryptStringAsync(JSON.stringify(fields)));
        return { id, record: { encrypted: encrypted.toString("base64") } };
      } catch {
        // Never downgrade to plaintext or abort sign-in when encryption fails.
        return { id, unavailable: true };
      }
    },
    async commit(pending) {
      if (pending === "discard") { error = invalid; return; }
      if (pending === "forget") { await forget().catch(() => {}); return; }
      if (!pending) { error = ""; return; }
      if (pending.id !== generation) return;
      try {
        await serializeWrite(path, async () => {
          if (pending.id !== generation) return;
          if (pending.unavailable) {
            // If the user turned off plaintext storage, do not leave the
            // plaintext copy behind after a successful sign-in.
            if ((await read())?.mode === "plaintext") await rm(path, { force: true });
            error = "已登录，课程可正常同步。这台电脑暂时不能加密，本次账号密码未保存。";
          } else {
            await writePrivateJson(path, pending.record);
            error = "";
          }
        });
      } catch { error = "已登录，但未能更新本机保存的账号密码。请检查文件权限。"; }
    }
  };
}
