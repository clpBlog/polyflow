// The local form has no network, executable page scripts or page bridge.
const { ipcRenderer } = require("electron");

if (window === window.top && /^polyflow:\/\/signin-card\/(zh|en)$/.test(location.href)) {
  window.addEventListener("DOMContentLoaded", () => {
    const el = id => document.getElementById(id);
    const form = el("login"), user = el("netid"), pass = el("password");
    const t = (zh, en) => document.documentElement.lang === "en" ? en : zh;
    const message = (zh, en) => { el("status").textContent = t(zh, en); };
    const notice = el("notice"), normal = notice.textContent;
    const choices = [el("once"), el("plaintext"), el("encrypted")];
    const mode = () => choices.find(option => option.checked)?.id || "once";
    let port, saved = "", savedMode = "";
    function disable(off) {
      for (const field of [el("submit"), user, pass, ...choices, el("forget")]) field.disabled = off;
    }
    function update() {
      const same = saved && user.value.trim() === saved;
      // Never put the saved password into the local DOM.
      const plain = mode() === "plaintext";
      const retype = same && plain && savedMode === "encrypted";
      pass.required = !same || retype;
      pass.placeholder = retype ? t("改用明文需重新输入密码", "Type password to switch to plain text")
        : same ? t("已保存 · 输入可更换", "Saved · type to replace") : "";
      notice.classList.toggle("warning", plain);
      if (plain) {
        notice.textContent = t("密码不加密。能读取本机文件或备份的人和程序都能看到密码。", "Anyone or any app that can read the file or a backup can see your password.");
      } else if (mode() === "encrypted") {
        notice.textContent = t("登录后由系统加密保存。加密不可用时仍可登录。", "Use system encryption. You can still sign in if encryption is unavailable.");
      } else {
        notice.textContent = saved
          ? t("登录成功后会删除本机已保存的账号密码。", "Signing in removes the saved credentials on this computer.")
          : normal;
      }
    }
    function clear() {
      saved = savedMode = "";
      form.reset();
      update();
      disable(true);
      port?.close();
      port = null;
    }
    async function memory(action, value) {
      const result = await ipcRenderer.invoke("signin-memory", action, value);
      if (result.error || !port) throw new Error();
      return result;
    }
    function failed() {
      message("无法使用已保存的密码。请手动输入后登录。", "Can't use the saved password. Type your password to sign in.");
    }
    user.addEventListener("input", () => {
      if (saved) {
        el("once").checked = true;
        message("", "");
      }
      update();
    });
    for (const choice of choices) choice.addEventListener("change", () => {
      message("", "");
      update();
    });
    el("forget").addEventListener("click", async () => {
      disable(true);
      try {
        await memory("forget");
        saved = savedMode = "";
        form.reset();
        update();
        el("forget").hidden = true;
        message("已删除保存的账号密码。", "Saved sign-in deleted.");
      } catch { message("未能删除保存的账号密码，请重试。", "Could not remove saved sign-in. Try again."); }
      finally { if (port) disable(false); }
    });
    clear();
    message("正在连接理大…", "Connecting to PolyU…");
    window.addEventListener("pagehide", clear, { once: true });
    for (const button of ["manual", "cancel"]) {
      el(button).addEventListener("click", () => {
        clear();
        ipcRenderer.send("signin-choice", button);
      });
    }
    ipcRenderer.once("signin-port", event => {
      port = event.ports[0];
      port.onmessage = async ({ data }) => {
        if (data !== "ready") return;
        port.onmessage = null;
        message("", "");
        try {
          const status = await memory("status");
          saved = status.netid || "";
          savedMode = status.mode || "";
          if (saved) {
            user.value = saved;
            el(savedMode).checked = true;
            el("forget").hidden = false;
            update();
          }
        } catch { failed(); el("forget").hidden = false; }
        if (port) disable(false);
      };
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!port || el("submit").disabled || !event.isTrusted || !navigator.userActivation.isActive) return;
      const netid = user.value.trim();
      if (!netid) { user.focus(); return; }
      const choice = mode();
      const useSaved = saved === netid && !pass.value && !(choice === "plaintext" && savedMode !== "plaintext");
      if (!useSaved && !pass.value) { pass.focus(); return; }
      disable(true);
      const fields = { netid, password: pass.value };
      try {
        if (useSaved) fields.password = (await memory("use", netid)).password;
        if (choice !== "once" && (!useSaved || choice !== savedMode)) {
          await memory(choice === "plaintext" ? "remember-plaintext" : "remember", fields);
        }
        if (choice === "once" && saved) await memory("once");
        if (!port) return;
        port.postMessage(fields);
        message("正在登录…", "Signing in…");
        ipcRenderer.send("signin-choice", "submitted");
        clear();
      } catch { if (port) { failed(); disable(false); } }
      finally { fields.password = ""; }
    });
  }, { once: true });
}
