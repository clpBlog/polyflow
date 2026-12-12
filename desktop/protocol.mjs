import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { createDesktopBackend } from "../server/desktop-context.mjs";

export const site = "polyflow://workspace";
const origin = "https://polyflow.invalid"; // Internal router identity. Never resolved or fetched.
const routes = /^\/api\/(?:desktop\/(?:canvas(?:\/saved)?|outlook|outlook-web(?:\/(?:show|locate))?|ai)|integrations\/(?:status|canvas\/calendar|outlook)|(?:canvas|outlook)\/sync|personal-(?:tasks|schedule)(?:\/[\w-]+)?|materials\/(?:inspect|file|note|quiz|summarize)|workspace-state|gradebook(?:\/sync-canvas)?|mail-reader\/(?:state|scan|crawl|current|locate|detail|read-state|priority-state|marked|summarize|translate|chat)|translations|ai\/[\w-]+|copilot\/[\w/-]+)$/;

export function isWorkspace(url) {
  try {
    const u = new URL(url);
    return u.protocol === "polyflow:" && u.host === "workspace" && !u.username && !u.password;
  } catch { return false; }
}

// Reuse the private router in-process. No workbench HTTP listener, IPC bridge
// or owner password is exposed to web pages, the network or user configuration.
export async function workspaceProtocol(options) {
  const password = randomBytes(32).toString("hex");
  const handle = await createDesktopBackend({ ...options, password, origin });
  return async request => {
    const url = new URL(request.url);
    const path = url.pathname || "/";
    const from = request.headers.get("origin");
    if (!isWorkspace(url) || (from && from !== site) || request.headers.get("sec-fetch-site") === "cross-site") {
      return new Response(null, { status: 403 });
    }
    if (path.startsWith("/api/") ? !routes.test(path)
      : !/^\/(?:index\.html|manifest\.webmanifest|(?:assets|styles|vendor|src)\/[\w./-]+)?$/.test(path)) {
      return new Response(null, { status: 404 });
    }
    const req = request.body ? Readable.fromWeb(request.body) : Readable.from([]);
    Object.assign(req, {
      method: request.method, url: path + url.search, socket: { remoteAddress: "desktop" },
      headers: { ...Object.fromEntries(request.headers), origin,
        authorization: "Basic " + Buffer.from("polyflow:" + password).toString("base64") }
    });
    const headers = new Headers();
    let status = 200, body;
    const res = Object.assign(new EventEmitter(), {
      setHeader: (key, value) => headers.set(key, value),
      writeHead(code, fields) {
        status = code;
        for (const [key, value] of Object.entries(fields || {})) headers.set(key, value);
      },
      end(content) { body = content; }
    });
    const close = () => { res.destroyed = true; res.emit("close"); };
    request.signal.addEventListener("abort", close, { once: true });
    try { await handle(req, res); }
    finally { request.signal.removeEventListener("abort", close); }
    if (body && headers.get("content-type")?.includes("text/html")) {
      const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(body.toString())?.[1] || "";
      const hash = createHash("sha256").update(map.replace(/\r\n/g, "\n")).digest("base64");
      // The existing Vue runtime compiles local templates with new Function.
      headers.set("content-security-policy", "default-src 'self'; script-src 'self' 'unsafe-eval' 'sha256-" + hash +
        "'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; font-src 'self' data: blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
    }
    return new Response(body, { status, headers });
  };
}
