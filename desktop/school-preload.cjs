// This isolated world does not expose IPC or any methods to school pages.
const { ipcRenderer } = require("electron");
function approved(url) {
  return url.origin === "https://adfs.polyu.edu.hk" && url.pathname === "/adfs/ls/" &&
    !url.username && !url.password;
}
if (window === window.top && approved(new URL(location.href))) {
  // Discard a staged value if the user has to correct it on the school
  // page. Only report that the fields changed, never their contents.
  document.addEventListener("input", event => {
    if (event.isTrusted && ["userNameInput", "passwordInput"].includes(event.target?.id)) {
      ipcRenderer.send("signin-reentered");
    }
  }, true);
  function controls() {
    if (!approved(new URL(location.href))) return;
    const form = document.getElementById("loginForm");
    if (!(form instanceof HTMLFormElement) || form.method !== "post" ||
        !["", "_self"].includes(form.target) || !URL.canParse(form.action) || !approved(new URL(form.action))) return;
    const user = document.getElementById("userNameInput");
    const pass = document.getElementById("passwordInput");
    const button = document.getElementById("submitButton");
    if (![user, pass, button].every(el => el && form.contains(el) && el.getClientRects().length && !el.disabled)) return;
    if (!(user instanceof HTMLInputElement) || !(pass instanceof HTMLInputElement) ||
        user.readOnly || pass.readOnly || user.form !== form || user.name !== "UserName" || !["text", "email"].includes(user.type) ||
        pass.form !== form || pass.name !== "Password" || pass.type !== "password" ||
        !button.matches('span[role="button"],button[type="submit"]') ||
        button.matches('[formaction],[formmethod],[formtarget],[form]')) return;
    return { form, action: form.action, user, pass, button };
  }

  ipcRenderer.once("signin-port", event => {
    const endpoint = event.ports[0];
    const manual = () => ipcRenderer.send("signin-manual");
    const close = () => { endpoint.onmessage = null; endpoint.close(); };
    window.addEventListener("pagehide", close, { once: true });
    ipcRenderer.once("signin-stop", close);
    const original = controls();
    if (!original) { close(); manual(); return; }
    endpoint.onmessage = ({ data }) => {
      close(); // Never retry, forward to a later document, or handle MFA.
      const current = controls();
      if (!current || current.form !== original.form || current.action !== original.action ||
          current.user !== original.user || current.pass !== original.pass ||
          current.button !== original.button || typeof data?.netid !== "string" || !data.netid ||
          data.netid.length > 160 || typeof data.password !== "string" || !data.password ||
          data.password.length > 1024) {
        ipcRenderer.send("signin-changed");
        return;
      }
      current.user.value = data.netid;
      current.pass.value = data.password;
      data.netid = data.password = "";
      // Run the school's own sign-in action and validation, once.
      current.button.click();
    };
    endpoint.postMessage("ready");
    ipcRenderer.send("signin-ready");
  });
}
