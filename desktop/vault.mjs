import { randomBytes } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { ApiError } from "../server/http.mjs";
import { serializeWrite, writePrivateJson } from "../server/private-json.mjs";

// Never fall back to a plaintext file if the OS credential store is unavailable.
export function vault(directory, storage) {
  function requireStorage() {
    if (!storage.isEncryptionAvailable()) throw new ApiError(503, "KEYSTORE", "无法使用系统加密存储，请解锁当前电脑账户的钥匙串后重试。");
  }
  async function read(path) {
    let record;
    try { record = JSON.parse(await readFile(path, "utf8")); }
    catch (err) { if (err.code === "ENOENT") return ""; throw err; }
    requireStorage();
    return storage.decryptString(Buffer.from(record.encrypted, "base64"));
  }
  async function save(path, value) {
    requireStorage();
    await writePrivateJson(path, { encrypted: storage.encryptString(value).toString("base64") });
  }
  const keyPath = join(directory, "workspace-key.json");
  const aiPath = join(directory, "ai-key.json");
  return {
    getKey: () => serializeWrite(keyPath, async () => {
      let value = await read(keyPath);
      if (!value) {
        value = randomBytes(32).toString("base64");
        await save(keyPath, value);
      }
      return Buffer.from(value, "base64");
    }),
    readAiKey: () => read(aiPath),
    saveAiKey: value => serializeWrite(aiPath, () => value ? save(aiPath, value) : rm(aiPath, { force: true }))
  };
}
