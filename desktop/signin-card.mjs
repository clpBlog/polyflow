// The local view has no network resources, scripts or native form submission.
// Keep its identity and the intended destination visible before sign-in.
export function cardHtml(language = "zh") {
  const en = language === "en";
  const title = en ? "PolyFlow local autofill" : "PolyFlow 本机代填";
  return `<!doctype html>
<html lang="${en ? "en" : "zh-CN"}"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root {
    color-scheme: light dark;
    --bg:#fff; --tint:#f5f7fb; --ink:#172337; --muted:#526176;
    --edge:#a0acbd; --line:#dbe1ea; --accent:#9e1b32; --on-accent:#fff;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg:#121826; --tint:#1e293b; --ink:#f1f5f9; --muted:#bac8db;
      --edge:#66778f; --line:#35445b; --accent:#ff8ca1; --on-accent:#240b12;
    }
  }
  * { box-sizing:border-box }
  body {
    margin:0; background:var(--bg); color:var(--ink);
    font:14px/1.4 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  header, .actions { display:flex; align-items:center; flex-wrap:wrap; gap:8px }
  header {
    justify-content:space-between; padding:9px 18px; background:var(--tint);
    border-bottom:1px solid var(--line); font-weight:650;
  }
  header span { color:var(--muted); font-size:13px; font-weight:500; overflow-wrap:anywhere }
  form { display:grid; grid-template-columns:minmax(0,1fr); gap:9px; padding:12px 18px }
  label { display:grid; gap:4px; font-weight:600; font-size:13px }
  input, button { min-height:36px; border:1px solid var(--edge); border-radius:8px; font:inherit }
  input {
    min-width:0; width:100%; padding:6px 10px; background:var(--bg); color:var(--ink);
    font-size:15px; font-weight:400;
  }
  input:focus, button:focus-visible { outline:2px solid var(--accent); outline-offset:1px }
  button { padding:6px 12px; background:var(--bg); color:var(--ink); cursor:pointer }
  button:hover:not(:disabled) { background:var(--tint) }
  button:disabled, input:disabled { opacity:.65; cursor:default }
  #submit {
    flex:1; min-width:max-content; background:var(--accent); border-color:var(--accent);
    color:var(--on-accent); font-weight:650;
  }
  #submit:hover:not(:disabled) { filter:brightness(.92) }
  #cancel { color:var(--muted); border-color:transparent }
  p { margin:0; color:var(--muted); font-size:13px; overflow-wrap:anywhere }
  .save-title { display:flex; align-items:center; justify-content:space-between; font-size:13px; font-weight:600 }
  .memory { display:flex; flex-wrap:wrap; gap:6px }
  .memory label { flex:1 auto; display:flex; align-items:center; justify-content:center; gap:6px;
    padding:6px; border:1px solid var(--line); border-radius:8px; cursor:pointer; font-weight:500 }
  .memory label:has(:checked) { border-color:var(--accent); color:var(--accent); background:var(--tint) }
  .memory input { width:14px; height:14px; min-height:0; margin:0; accent-color:var(--accent) }
  #notice.warning { color:var(--accent) }
  #forget { min-height:0; padding:2px 4px; color:var(--accent); border:none; font-size:13px }
  #status:empty { display:none }
  #status { color:var(--accent) }
  @media (max-width:390px) {
    form, header { padding-inline:12px }
    button { padding-inline:8px; font-size:13px }
    .actions { gap:4px }
  }
  @media (max-width:325px) { #submit { flex-basis:100% } }
</style></head><body>
<header>${title}<span dir="ltr">→ adfs.polyu.edu.hk</span></header>
<form id="login" autocomplete="off" aria-label="${title}" aria-describedby="notice">
  <label for="netid">${en ? "NetID" : "账号（NetID）"}
    <input id="netid" type="text" maxlength="160" autocomplete="off" autocapitalize="none" spellcheck="false" required>
  </label>
  <label for="password">${en ? "Password" : "密码"}
    <input id="password" type="password" maxlength="1024" autocomplete="off" required>
  </label>
  <div class="save-title">
    <span id="save-title">${en ? "Remember NetID and password" : "记住账号和密码"}</span>
    <button id="forget" type="button" hidden>${en ? "Forget" : "忘记账号密码"}</button>
  </div>
  <div class="memory" role="radiogroup" aria-labelledby="save-title" aria-describedby="notice">
    <label><input name="saving" id="once" type="radio" checked>${en ? "Don't save" : "不保存"}</label>
    <label><input name="saving" id="plaintext" type="radio">${en ? "Plain text" : "本机明文保存"}</label>
    <label><input name="saving" id="encrypted" type="radio">${en ? "Encrypted" : "系统加密保存"}</label>
  </div>
  <p id="notice" aria-live="polite">${en ? "Sign in without saving. Recommended on a shared computer." : "直接登录即可。共用电脑请选择「不保存」。"}</p>
  <div class="actions">
    <button id="submit" type="submit" disabled>${en ? "Sign in and sync" : "登录并同步"}</button>
    <button id="manual" type="button">${en ? "Use school page" : "使用学校页面"}</button>
    <button id="cancel" type="button">${en ? "Cancel" : "取消"}</button>
  </div>
  <p id="status" role="status" aria-live="polite"></p>
</form>
</body></html>`;
}
