import { WebContentsView } from "electron";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

// This partition has no access to the school session or workspace APIs. Input
// is served as bytes, never as a navigable document or executable script.
const site = "polyflow://reader/";
const headers = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self' blob:; base-uri 'none'; form-action 'none'",
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"
};

export function createMaterialParser(reader, isolated) {
  const inputs = new Map();
  reader.webRequest.onBeforeRequest(({ url }, callback) => {
    callback({ cancel: !url.startsWith(site) && !url.startsWith("blob:" + site) });
  });
  reader.protocol.handle("polyflow", async request => {
    const reply = (body, type) => new Response(body, { headers: { ...headers, "Content-Type": type } });
    const url = request.url;
    if (url === site) return reply("<!doctype html><meta charset=utf-8>", "text/html");
    if (inputs.has(url)) return reply(inputs.get(url), "application/octet-stream");
    const resource = url.startsWith(site) ? url.slice(site.length) : "";
    let path;
    if (resource === "extract.mjs" || resource === "parse-doc.mjs") path = "./" + resource;
    if (/^pdfjs\/(?:pdf(?:\.worker)?\.min\.mjs|(?:cmaps|standard_fonts|wasm|iccs)\/[\w-]+\.[\w]+)$/.test(resource)) {
      path = "../web/vendor/" + resource;
    }
    if (!path) return new Response(null, { status: 404 });
    const type = path.endsWith("js") ? "text/javascript" : path.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
    return reply(await readFile(new URL(path, import.meta.url)), type);
  });

  return async function parseMaterial({ bytes, filename, html, isPdf }) {
    const url = site + "input/" + randomUUID();
    const view = new WebContentsView({ webPreferences: {
      ...isolated, session: reader, devTools: false, backgroundThrottling: false
    } });
    const page = view.webContents;
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    page.on("will-navigate", event => event.preventDefault());
    let timer;
    try {
      inputs.set(url, bytes ?? Buffer.from(html, "utf8"));
      const options = JSON.stringify({ url, filename, isHtml: typeof html === "string", isPdf });
      return await Promise.race([
        page.loadURL(site).then(() => page.executeJavaScript(
          `import("/extract.mjs").then(reader => reader.extract(${options}))`
        )),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Reader timeout")), 20_000); })
      ]);
    } finally {
      clearTimeout(timer);
      inputs.delete(url);
      if (!page.isDestroyed()) page.close();
    }
  };
}
