import { ApiError } from "../server/http.mjs";
import { MAX_MATERIAL_BYTES, materialBrowserMessages } from "../server/browser-canvas-material.mjs";
import { schoolConfig } from "./school-config.mjs";

export const canvasOrigin = schoolConfig.canvasOrigin;
export const tenantOrigin = schoolConfig.tenantOrigin;
const isCanvas = origin => origin === canvasOrigin || origin === tenantOrigin;
const login = () => new ApiError(401, "CANVAS_BROWSER_LOGIN_REQUIRED", "请在 PolyFlow 中重新登录学校 Canvas 后再打开资料。");
const denied = () => new ApiError(403, "MATERIAL_NOT_ACCESSIBLE", materialBrowserMessages.MATERIAL_NOT_ACCESSIBLE);
const unsupported = () => new ApiError(409, "MATERIAL_UNSUPPORTED_ROUTE", materialBrowserMessages.MATERIAL_UNSUPPORTED_ROUTE);
const failed = () => new ApiError(502, "MATERIAL_DOWNLOAD_FAILED", materialBrowserMessages.MATERIAL_DOWNLOAD_FAILED);
const numeric = value => /^[1-9]\d{0,19}$/.test(String(value));
const redirects = [301, 302, 303, 307, 308];

function httpsUrl(raw, base) {
  if (!raw || typeof raw !== "string" || !URL.canParse(raw, base)) throw unsupported();
  const url = new URL(raw, base);
  if (url.protocol !== "https:" || url.port || url.username || url.password) throw unsupported();
  return url;
}

function checkAccess(data) {
  if (!data || data.locked_for_user || data.locked || data.state === "locked" ||
      data.published === false || data.content_details?.locked_for_user) throw denied();
}

async function readBody(status, header, body, limit) {
  if (status !== 200) return { status, location: header("location") };
  const length = Number(header("content-length"));
  if (length > limit) return { status, tooLarge: length };
  let size = 0;
  const chunks = [];
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > limit) return { status, tooLarge: size };
    chunks.push(chunk);
  }
  const mime = (header("content-type") || "").split(";")[0].trim().toLowerCase();
  return { status, mime, binary: Buffer.concat(chunks, size) };
}

// Electron's session.fetch(redirect: "manual") cancels redirects without
// exposing Location. Stop the ClientRequest at each hop and validate its
// destination before starting another GET, with fresh credential policy.
async function get(school, url, credentials, signal, api = false) {
  signal.throwIfAborted();
  const limit = api ? 6 * 1024 * 1024 : MAX_MATERIAL_BYTES;
  const options = { method: "GET", credentials, redirect: "manual", cache: "no-store", referrerPolicy: "no-referrer" };
  const accept = api ? "application/json+canvas-string-ids" : "*/*";
  if (!process.versions.electron) {
    const res = await school.fetch(url, { ...options, headers: { accept }, signal });
    try { return await readBody(res.status, key => res.headers.get(key), res.body, limit); }
    finally { await res.body?.cancel(); }
  }

  const { net } = await import("electron");
  const req = net.request({ ...options, session: school, url });
  const abort = () => req.abort();
  try {
    return await new Promise((resolve, reject) => {
      req.on("error", reject);
      req.on("abort", () => reject(failed()));
      req.on("redirect", (status, _method, location) => {
        resolve({ status, location });
        req.abort();
      });
      req.on("response", res => {
        const header = key => [].concat(res.headers[key])[0];
        readBody(res.statusCode, header, res, limit).then(resolve, reject);
      });
      signal.addEventListener("abort", abort, { once: true });
      signal.throwIfAborted();
      req.setHeader("Accept", accept);
      req.end();
    });
  } finally {
    signal.removeEventListener("abort", abort);
    req.abort();
  }
}

function checkStatus(status, authenticated) {
  if (authenticated && [0, 401].includes(status)) throw login();
  if ([401, 403, 404, 410, 423].includes(status)) throw denied();
  if (status !== 200) throw failed();
}

function isFileHost(host) {
  // Instructure's file domains and published upload buckets. A blanket
  // *.amazonaws.com or *.instructure.com rule would include other tenants.
  return host.endsWith(".inscloudgate.net") || host.endsWith(".canvas-user-content.com") ||
    host.endsWith(".files.instructure.com") || host === "files.instructure.com" ||
    /^instructure-uploads(?:-(?:2|eu|apse1|apse2|fra|pdx|yul))?\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(host);
}

async function download(school, endpoint, signal, info, course, source) {
  const filename = info.display_name || info.filename || `file-${info.id}`;
  const tooLarge = size => ({ kind: "too_large", filename, size, externalUrl: source });
  if (Number(info.size) > MAX_MATERIAL_BYTES) return tooLarge(Number(info.size));
  let url = httpsUrl(info.url, endpoint);
  if (isCanvas(url.origin)) url.host = new URL(endpoint).host;
  let leftCanvas = false;
  for (let hop = 0; hop <= 5; hop++) {
    const { hostname, origin, pathname } = url;
    if (schoolConfig.loginOrigins.includes(origin) || hostname === "login.microsoftonline.com" ||
        (isCanvas(origin) && /^\/(login|saml2?|oauth|auth)(\/|$)/i.test(pathname))) throw login();
    if (isCanvas(origin)) {
      const path = `/files/${info.id}/download`;
      if (leftCanvas || ![path, course + path].includes(pathname)) throw unsupported();
    } else {
      if (!isFileHost(hostname)) throw unsupported();
      leftCanvas = true;
    }
    const authenticated = origin === endpoint;
    const result = await get(school, url.href, authenticated ? "include" : "omit", signal);
    if (redirects.includes(result.status)) {
      url = httpsUrl(result.location, url);
      continue;
    }
    checkStatus(result.status, authenticated);
    if (result.tooLarge) return tooLarge(result.tooLarge);
    const { binary, mime } = result;
    const prefix = binary.toString("utf8", 0, 8192);
    if (mime === "text/html" || /^\s*<(?:!doctype html|html|form)\b/i.test(prefix)) {
      if (/SAMLRequest|NetPassword|type=["']?password\b/i.test(prefix)) throw login();
      if (info["content-type"] !== "text/html") throw failed();
    }
    return { binary, meta: { kind: "file", filename, mime: info["content-type"] || mime || "application/octet-stream", size: binary.length } };
  }
  throw failed();
}

// Only the selected, synced course record can supply a route. Ignore its
// query and use the API to ask Canvas whether this user can still access it.
export async function fetchMaterial(school, endpoint, record) {
  if (!endpoint) throw login();
  if (!isCanvas(endpoint)) throw unsupported();
  const url = httpsUrl(record?.source);
  const course = `/courses/${record.courseId}`;
  if (!isCanvas(url.origin) || !numeric(record.courseId) || !url.pathname.startsWith(course + "/")) throw unsupported();
  const source = canvasOrigin + url.pathname;
  const route = url.pathname.slice(course.length + 1).replace(/\/$/, "");
  const itemId = /^modules\/items\/(\d+)$/.exec(route)?.[1];
  let fileId = /^files\/(\d+)(?:\/download)?$/.exec(route)?.[1];
  let page = /^pages\/([^/]+)$/.exec(route)?.[1];
  let title = record.title || "";
  const signal = AbortSignal.timeout(60_000);

  async function api(path) {
    const result = await get(school, endpoint + "/api/v1" + course + path, "include", signal, true);
    if (redirects.includes(result.status)) throw login();
    checkStatus(result.status, true);
    if (result.tooLarge) throw failed();
    const json = result.binary.toString("utf8").trimStart().replace(/^while\(1\);/, "");
    if (json.startsWith("<")) throw login();
    const data = JSON.parse(json);
    checkAccess(data);
    return data;
  }

  try {
    if (itemId) {
      if (!numeric(itemId) || record.id !== `canvas-material-${record.courseId}-${itemId}`) throw unsupported();
      let { moduleId } = record;
      // Older snapshots retained only the module item ID.
      if (!moduleId) {
        const sequence = await api(`/module_item_sequence?asset_type=ModuleItem&asset_id=${itemId}`);
        const entry = sequence.items?.find(row => String(row.current?.id) === itemId);
        checkAccess(entry?.current);
        if (entry.mastery_path?.locked) throw denied();
        moduleId = entry.current.module_id;
        const module = sequence.modules?.find(row => String(row.id) === String(moduleId));
        if (module) checkAccess(module);
      }
      if (!numeric(moduleId)) throw unsupported();
      const item = await api(`/modules/${moduleId}/items/${itemId}?include[]=content_details`);
      if (String(item.id) !== itemId || (item.module_id && String(item.module_id) !== String(moduleId))) throw denied();
      title = item.title || title;
      if (item.type === "File") fileId = String(item.content_id);
      else if (item.type === "Page") page = item.page_url;
      else return { kind: "external", title, externalUrl: item.type === "ExternalUrl" ? httpsUrl(item.external_url).href : source };
    }
    if (fileId && numeric(fileId)) {
      const info = await api(`/files/${fileId}`);
      if (String(info.id) !== fileId || !info.url) throw denied();
      return await download(school, endpoint, signal, info, course, source);
    }
    if (page) {
      const slug = decodeURIComponent(page);
      if (/[/\\%?#]/.test(slug) || slug === "." || slug === "..") throw unsupported();
      const data = await api("/pages/" + encodeURIComponent(slug));
      if (typeof data.body !== "string") throw denied();
      return { kind: "html", title: data.title || title, html: data.body.slice(0, 3 * 1024 * 1024) };
    }
    if (/^external_tools\/\d+$/.test(route)) return { kind: "external", title, externalUrl: source };
    throw unsupported();
  } catch (error) {
    // Transport and JSON errors may contain signed URLs or private content.
    if (error instanceof ApiError) throw error;
    throw failed();
  }
}
