import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canvasMemory } from "../desktop/canvas-memory.mjs";

test("remember only a verified sign-in and refuse plaintext fallback", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pf-remember-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pair = { netid: "example", password: "dummy" };
  const file = join(dir, "polyu-signin.json");
  let ready = false;
  const storage = {
    isAsyncEncryptionAvailable: async () => ready,
    encryptStringAsync: async text => {
      assert.deepEqual(JSON.parse(text), pair);
      return Buffer.from("opaque test value");
    },
    decryptStringAsync: async bytes => {
      assert.equal(bytes.toString(), "opaque test value");
      return { result: JSON.stringify(pair) };
    }
  };
  const memory = canvasMemory(dir, storage);
  assert.equal(await memory.recall(), null);
  await memory.commit(await memory.prepare(pair));
  assert.equal((await memory.status()).credentialsSaved, false);
  assert.match((await memory.status()).credentialsError, /未保存/);
  ready = true;
  const pending = await memory.prepare(pair);
  assert.equal((await memory.status()).credentialsSaved, false);
  assert.doesNotMatch(JSON.stringify(pending), /example|dummy/);
  await memory.commit(pending);
  assert.deepEqual(await memory.status(), { credentialsSaved: true, credentialsMode: "encrypted", credentialsError: "" });
  assert.doesNotMatch(await readFile(file, "utf8"), /example|dummy/);
  assert.deepEqual(await canvasMemory(dir, storage).recall(), { ...pair, mode: "encrypted" });
  ready = false;
  await assert.rejects(memory.recall(), { code: "KEYSTORE" });
  await memory.forget();
  await memory.commit(pending);
  assert.equal(await memory.recall(), null, "Forget invalidates in-flight saves");
  await writeFile(file, "not a record");
  await assert.rejects(memory.recall(), { code: "KEYSTORE" });
  assert.equal((await memory.status()).credentialsSaved, true, "allow deletion of a broken record");
  await memory.forget();
});

test("only an explicit plaintext choice works without a keychain", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pf-local-only-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "polyu-signin.json");
  const pair = { netid: "sample", password: "test only" };
  const memory = canvasMemory(dir, {});
  await assert.rejects(memory.prepare(pair, "anything else"));
  const pending = await memory.prepare(pair, "plaintext");
  assert.equal(await memory.recall(), null);
  await memory.commit("discard");
  assert.equal(await memory.recall(), null);
  await memory.commit(pending);
  assert.deepEqual(await memory.status(), { credentialsMode: "plaintext", credentialsSaved: true, credentialsError: "" });
  if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o077, 0);
  assert.deepEqual(await canvasMemory(dir, {}).recall(), { ...pair, mode: "plaintext" });
  // Revoking the choice removes the plaintext copy even if encryption is unavailable.
  await memory.commit(await memory.prepare(pair, "encrypted"));
  assert.equal(await memory.recall(), null);
  await memory.forget();
  await memory.commit(pending);
  assert.equal(await memory.recall(), null);
});
